/**
 * 会话编排服务（OM 批 S4 五刀拆分后 967 行编排门面——mirror desktop
 * chat.service.ts AR-T5 同构五模块在 src/core/chat/ 同名对照）。
 *
 * 职责地图（门面持有）：
 *  ① 回合编排主循环——run/regenerate/editAndResend/compact/stop/resumeTurn
 *    /findResumableTurn（aborts 表与 checkpointer 解析在此）
 *  ② 运行态持有——aborts Map / ApprovalCoordinator / PermissionStore
 *  ③ IPC/端点面——polish/getUsageBreakdown/approve 族公有薄委托
 *  ④ ChatRunnerDeps 注入（modelFactory/config/onContinuationChunk）
 *
 * 五模块委托（OM-S4b..f，deps 显式注入+回调倒置，模块不反向 import 本服务）：
 *  - 上下文组装   → chat/chat-context-assembly.ts（assembleChatContext）
 *  - 辅助补全     → chat/chat-aux-completions.ts（polish/标题/运行摘要/用量）
 *  - 审批恢复     → chat/chat-approval-resume.ts（restore/resume/决议/记忆）
 *  - 流式落库     → chat/chat-stream-orchestrator.ts（streamAndPersist/
 *    loadFallbackModel/runChatStream 包装——服务 re-export 保 API 面）
 *  - 工具集       → chat/chat-toolset.ts（collectChatToolDefinitions）
 *
 * 历史注记：本文件自 mirror chat.service.ts 移植为无头版（DB 走本仓
 * Prisma SessionRecord/MessageRecord）；RC-T5 起 chat 纯逻辑经 @tianshu/core
 * 消费。无头端裁剪明细见 README 移植来源表：自动压缩策略/标题 AI 生成/专家团
 * 推荐/项目上下文 prompt 不移植（truncateHistory 硬截兜底、压缩态读取
 * 保留）；首步溢出的自动恢复（CH15）在座——与桌面同形的暂挂、压缩、重跑；
 * 个性化注入 PL-1 起在座；toolPermission 工作空间记忆在座。
 *
 */
import {
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  Inject,
} from '@nestjs/common';
import path from 'node:path';
import fs from 'node:fs';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Prisma, SessionRecord } from '@prisma/client';
// 值导入（非 import type）：Nest DI 按 emitDecoratorMetadata 解析构造参数，
// type-only 导入会退化为 Function 导致 ChatCoreModule 装配失败
import { PrismaService } from 'src/commons/database/prisma.service';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
// 纯逻辑实现自 @tianshu/core 包消费（RC-T5 接入，mirror 为准——原
// src/core/chat/ 本地副本已删）；块类型契约在 @tianshu/protocol；摘要轮验收
// 判定（judgeSummaryRound / judgeSummaryTurn / exceptionVerdict）与压缩前置段
// （prepareCompaction）、文件清单（withFileLists）单份在共享包，两端同源
import {
  classifyError,
  DEFAULT_CONTEXT_WINDOW,
  errorTextOf,
  exceptionVerdict,
  joinContextParts,
  judgeSummaryRound,
  prepareCompaction as prepareCompactionOf,
  serializeBlocks,
  withFileLists,
  type CompactionPreparation,
  type CompactionRow,
  type CompactionState,
  type CompactionVerdict,
  type SummaryRequestInput,
  type SummaryRoundOutcome,
  type TokenModelRef,
} from '@tianshu/core';
import {
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
  type HookPermissionMode,
} from '@tianshu/core/dist/hooks';
import type {
  ChatStreamChunk,
  MessageBlock,
  ResumableTurnInfo,
  RestoredApprovalItem,
} from '@tianshu/protocol';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { loadCalibrationStateFromDb } from './calibration-store';
// 聊天面 checkpoint 面（resumeTurn 远程化批 Task 1，desktop streamAndPersist
// mirror）：thread 命名/探测/清理六符号取自 graph 域 checkpoint-store（共库
// 隔离——chat-{sessionId}-turn- 前缀 GLOB，graph run thread 不受波及）
import {
  chatThreadId,
  chatThreadLastCheckpointAt,
  deleteChatThread,
  deleteChatThreadsBySession,
  getCheckpointSaver,
  latestPendingChatTurn,
} from './graph/checkpoint-store';
import type { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import {
  createChatModel,
  type ModelCallOptions,
  type ProviderRuntimeInfo,
} from './provider/model-factory';
import type { ToolDefinition } from './tools/tool-definition';
// 工具实例经零依赖 toolbox 取用——chat-runner 顶部直接 import registry
// 会补全既有静态环②（见 workflow-toolbox 头注释），registry 不在此引
import { ApprovalCoordinator } from './tools/approval';
import { createPrismaApprovalStore } from './tools/approval-store';
import { PermissionStore, type AccessMode } from './tools/permission-mode';
import {
  assembleChatContext,
  hookPermissionModeOf,
  type AssembledContext,
  type ChatCompactionAssembly,
  type ChatContextAssemblyDeps,
  type ChatContextView,
  type ToolHooksInput,
} from './chat/chat-context-assembly';
import { HookService } from './hooks/hook.service';
import {
  autotitleChatSession,
  chatRunFollowupContext,
  polishChatText,
  usageBreakdown,
  type ChatAuxDeps,
} from './chat/chat-aux-completions';
import {
  approveApproval,
  approveRemember,
  lastUserMessageId as lastUserMessageIdOf,
  listFullGrantSessionIds,
  listPendingApprovals,
  restorePendingApprovals,
  revokeAllFullGrants,
  resumeRestoredApproval,
  type ChatApprovalResumeDeps,
} from './chat/chat-approval-resume';
export {
  runChatStream,
  type ChatStreamOptions,
} from './chat/chat-stream-orchestrator';
import { collectChatToolDefinitions } from './chat/chat-toolset';
import {
  AUTO_COMPACT_DIRECTIVE,
  COMPACT_DIRECTIVE,
  isCompactDirectiveRow,
} from './chat/compaction-directive';
export type { ChatStreamResult } from './chat/chat-stream-orchestrator';
import {
  IMAGE_MIME_OF,
  loadFallbackModel,
  streamAndPersist,
  type ChatStreamDeps,
  type TurnResult,
} from './chat/chat-stream-orchestrator';
import type { ChatAccessMode } from '../commons/config/tianshu-config.entity';
import { resolveDataRoot } from '../commons/util/path.util';
import { SessionTranscriptService } from './session-transcript.service';
import {
  type TruncateInput,
  type TurnKind,
} from '@tianshu/core/dist/session-transcript';
// 终审修复波（A3）：数据根解析的单源在 commons/util/path.util（files / backup /
// transcript / team 等面同款）；既有导入方（chat-core.module / automation 面 /
// graph executor-runtime / session.service）沿用本出口
export { resolveDataRoot };

/** run 入参（T7 send 端点调用面） */
export interface ChatRunnerRunOptions {
  sessionId: number;
  content: string;
  /** 图片附件（FA-T1）：被控端数据根相对路径（files/uploadImage 返回值，
   *  须 attachments/ 前缀——越界拒 FILES_IMAGE_PATH_INVALID）；落
   *  ImageBlock，引擎回喂走现有 loadImage 数据根读盘链 */
  images?: string[];
  /** 技能引用名单（skill_ref 批）：落 SkillRefBlock 前置于 text——
   *  消息库不存全文，组装侧 loadSkill 展开注入（控制端省「拉全文再
   *  上行」双程流量） */
  skillRefs?: string[];
  /** 内容注入式文件引用（file_ref 批）：path+内容随块落库（组装侧直取
   *  展开旧前缀口径，渲染零泄漏） */
  contentRefs?: Array<{ path: string; content: string }>;
  /** 请求级助手覆盖（写进会话当前值，会话记住上次选择） */
  assistantId?: number;
  /** 请求级模型覆盖（写进会话当前值，会话记住上次选择——mirror setSessionModel 同语义） */
  modelId?: number;
  /** 伴生用户缺省 COMPANION_USER_ID */
  userId?: number;
  /** 流式 chunk 出口（relay message.chunk 载荷） */
  onChunk?: (chunk: ChatStreamChunk) => void;
}

/** images → ImageBlock 数组（FA-T1）：attachments/ 前缀校验 + mime 派生 */
function imageBlocksOf(images: string[]): MessageBlock[] {
  return images.map((imagePath) => {
    if (!imagePath.startsWith('attachments/')) {
      throw new BusinessException(
        '图片路径须为 attachments/ 相对路径',
        'FILES_IMAGE_PATH_INVALID',
      );
    }
    const ext = imagePath.slice(imagePath.lastIndexOf('.')).toLowerCase();
    const name = imagePath.slice(imagePath.lastIndexOf('/') + 1);
    return {
      type: 'image',
      imagePath,
      mime: IMAGE_MIME_OF[ext] ?? 'application/octet-stream',
      name,
    } satisfies MessageBlock;
  });
}

/** 运行配置（config.yml tianshu 段的最小消费集） */
export interface ChatRunnerConfig {
  dataRoot: string;
  allowDangerousTools: boolean;
  /** 删除保护（T6 复审 M3）：true=rm 移入回收目录；缺省 true */
  deleteProtection: boolean;
  /** 工具审批模式：default=自动拒绝；auto-approve=静默放行；manual=挂起
   *  等远程应答（session/approve 决议，超时自动 deny） */
  accessMode: ChatAccessMode;
  /** 审批挂起上限（manual 模式，毫秒）：缺省 300_000（5 分钟） */
  approvalTimeoutMs?: number;
}

/** 可注入依赖（测试替身注入面；生产走 chat-core.module 工厂装配） */
export interface ChatRunnerDeps {
  /** 模型工厂（缺省 createChatModel；测试注 scripted 假模型） */
  modelFactory?: (
    provider: ProviderRuntimeInfo,
    modelId: string,
    options?: ModelCallOptions,
  ) => BaseChatModel;
  /** 配置读取（缺省 TIANSHU_DATA_ROOT > ~/.tianshu-server，危险工具关） */
  config?: () => ChatRunnerConfig;
  /**
   * 恢复审批决议续跑的 chunk 出口（A1 批 Task 5）：chat-core.module 装配
   * EventBus message.chunk 发布——决议续跑的新流对在线控制端可见；
   * 缺席（测试）续跑静默执行（消息照常落库，历史拉取可见）
   */
  onContinuationChunk?: (sessionId: number, chunk: ChatStreamChunk) => void;
}

/** Stop 评估入参（编排器在 finish 之前回调，裁定 R59） */
interface StopEvaluation {
  /** 回合开始前最后一条 assistant 消息 id；无新输出不评估 */
  before: number | null;
  /** 续跑已达本轮上限（到限只提示不续跑，裁定 R4） */
  limitReached: boolean;
  stopHookActive: boolean;
}

/** 单轮请求（回合包装层 → runTurn） */
interface TurnRequest {
  kind: TurnKind;
  /** Stop 续跑指令（合成 user 轮，不落库） */
  trailingUserTurn?: string;
  resume?: { threadId: string; turnKey: string };
  /** 请求级上下文（UserPromptSubmit 的 additionalContext） */
  requestSystem?: string;
  /** 在场 = 本轮正常完成后评估 Stop */
  stop?: StopEvaluation;
  /** 摘要请求（CH9；压缩摘要轮专用）：固定系统提示词 + 一条 user 消息，不带工具 */
  summaryInput?: SummaryRequestInput;
  /** 首步溢出暂挂（CH15）：用户发送回合的首轮置真——首步即溢出时编排器不落
   *  行、不推终态，结局经 overflowHeld 交回服务层恢复；续跑轮与其余种类不置 */
  overflowHold?: boolean;
}

/**
 * 回合发射口（ChatRunnerService.turnEmitter 的产物）：交给编排器的 chunk 出口
 * 与扣留登记。held.finish = 本轮的 finish 按 ST3 扣下了、确实没有发出去——回合
 * 包装层据此决定续跑没有发生时要不要补推（按事实判断，不从「评估要求续跑」
 * 推断）
 */
interface TurnEmitter {
  emit: (chunk: ChatStreamChunk) => void;
  held: { finish: boolean };
}

/** 压缩触发来源：manual = session/compact 端点；auto = 首步溢出的恢复（CH15） */
type CompactionTrigger = 'manual' | 'auto';

/** 压缩轮结局：验收判定（CH2），或前置段判定没有可摘要的内容——skipped（不落
 *  指令行、不跑摘要轮） */
type CompactionRoundOutcome = CompactionVerdict | { kind: 'skipped' };

/** 开场（PreCompact / 指令行落库）之前就收场的两种结局：被停止 / 没有可摘要的
 *  内容 */
type PreRoundSettlement = Extract<
  CompactionRoundOutcome,
  { kind: 'aborted' | 'skipped' }
>;

/** 前置段产出的 request 分支：摘要请求、保留窗口与文件清单 */
type CompactionRequest = Extract<CompactionPreparation, { kind: 'request' }>;

/**
 * 压缩段内部传递的对象：前置段产物 + 指令行 id + 触发来源。前置段产物是摘要
 * 请求、保留窗口与文件清单——摘要轮与成功提交各取所需；指令行 id 是失败回滚
 * 的范围（替身库不带 id 时 undefined，回滚无从定位）；触发来源决定 PreCompact
 * 载荷、指令行文案与转录 compact_boundary 的 trigger
 */
interface CompactionAttempt {
  sessionId: number;
  userId: number;
  abort: AbortController;
  preparation: CompactionRequest;
  directiveId: number | undefined;
  trigger: CompactionTrigger;
}

/** 压缩轮的开场输入（有计划才走到开场）：CompactionAttempt 去掉指令行 id——
 *  PreCompact 与指令行落库之后补上它成为 CompactionAttempt */
type CompactionOpening = Omit<CompactionAttempt, 'directiveId'>;

/** 流式 chunk 出口（run 入参与压缩结算的 notice 提示共用） */
type OnChunk = (chunk: ChatStreamChunk) => void;

/** 无需压缩提示（CH10）：手动压缩没有可摘要的内容——全部进得了保留窗口，或
 *  上一次压缩之后没有新行 */
const COMPACT_NOT_NEEDED_NOTICE: ChatStreamChunk = {
  type: 'notice',
  code: 'COMPACT_NOT_NEEDED',
  level: 'info',
};

/** 溢出已恢复提示（CH15）：首步溢出的回合压缩后已自动重跑 */
const OVERFLOW_RECOVERED_NOTICE: ChatStreamChunk = {
  type: 'notice',
  code: 'CONTEXT_OVERFLOW_RECOVERED',
  level: 'info',
};

/** 溢出恢复被停止提示（CH15）：首步溢出的恢复途中用户按了「停止」——本回合
 *  没有重跑，错误也没有落行 */
const OVERFLOW_RECOVER_STOPPED_NOTICE: ChatStreamChunk = {
  type: 'notice',
  code: 'CONTEXT_OVERFLOW_RECOVER_STOPPED',
  level: 'warning',
};

/** 过界 chunk 的原因（ST1）：无头端只会推 continuation（Stop 续跑的非末轮返回
 *  之后）；compaction 是桌面发送前自动压缩的过界（ST2），无头端没有那一段 */
type RoundEndReason = Extract<ChatStreamChunk, { type: 'round-end' }>['reason'];

/**
 * 静默终态 error（quiet：控制端照常收尾流态、不弹通用错误——原因由随后的
 * notice 说明，或发起端另有 session.error）：摘要轮编排器抛错后的补发（CH1）、
 * 过界之后本流抛错逃逸的补推（ST4 b）与扣下 finish 后编排器异常逃逸的兜底
 * （closeHeldTurn，生产不可达）共用；与同一轮 notice 的详情共用一处取文本
 * （非 Error 但带字符串 message 的对象不写成 [object Object]）
 */
function quietErrorChunk(error: unknown): ChatStreamChunk {
  return {
    type: 'error',
    errorCode: classifyError(error),
    message: errorTextOf(error),
    quiet: true,
  };
}

/** 首步溢出恢复的语境（CH15）：暂挂那一轮的入参（会话、请求级参数与 chunk
 *  出口、请求级上下文）、用户、本流的中止控制器，以及编排器交回的两个收尾出口 */
interface OverflowRecovery {
  sessionId: number;
  userId: number;
  abort: AbortController;
  options: ChatRunnerRunOptions;
  requestSystem?: string;
  held: NonNullable<TurnResult['overflowHeld']>;
}

/** 删尾是否覆盖压缩点（PD1-1，桌面 truncateAfterAndStream 的 clearsCompact
 *  同义）：压缩点在、且落在被删的行里才清压缩态——删尾在压缩点之后时摘要、
 *  压缩点、保留窗口都不动 */
function clearsCompaction(
  compactedUpToId: number | null,
  deletedIds: readonly number[],
): boolean {
  return compactedUpToId !== null && deletedIds.includes(compactedUpToId);
}

/** Nest 注入 token（缺席时构造缺省依赖，直连单测无需装配） */
export const CHAT_RUNNER_DEPS = Symbol('CHAT_RUNNER_DEPS');

@Injectable()
export class ChatRunnerService implements OnModuleInit {
  private readonly logger = new Logger(ChatRunnerService.name);
  private aborts = new Map<number, AbortController>();
  /**
   * 审批协调器（A1 批 Task 5 增持久化）：request 落行 / 决议·超时·收尾
   * 删行 / 重启扫行恢复——恢复行决议经 resumeRestoredApproval 以新输入
   * 续跑新流（消息级重建折中，原 LangGraph 流不恢复）。构造体内装配
   * （this.prisma 参数属性先于本字段可用——原生类字段初始化序不可依赖）
   */
  private readonly approvals: ApprovalCoordinator;
  private permissions = new PermissionStore();
  private readonly deps: Required<Pick<ChatRunnerDeps, 'modelFactory'>> & {
    config: () => ChatRunnerConfig;
    /** 恢复审批决议续跑 chunk 出口（A1 批 Task 5；缺席测试静默） */
    onContinuationChunk?: ChatRunnerDeps['onContinuationChunk'];
  };

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(CHAT_RUNNER_DEPS)
    deps: ChatRunnerDeps = {},
    // TR：会话记录门面（ChatCoreModule 提供；测试直构可缺省——记录面零介入）
    @Optional()
    private readonly transcripts?: SessionTranscriptService,
    // HK：hook 门面（ChatCoreModule 导出；测试直构可缺省——hook 面零介入）
    @Optional()
    private readonly hooks?: HookService,
  ) {
    this.deps = {
      modelFactory: deps.modelFactory ?? createChatModel,
      config:
        deps.config ??
        (() => ({
          dataRoot: resolveDataRoot('~/.tianshu-server'),
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        })),
      onContinuationChunk: deps.onContinuationChunk,
    };
    this.approvals = new ApprovalCoordinator({
      persistence: createPrismaApprovalStore(this.prisma),
      onRestoredDecision: (meta, approved) =>
        void resumeRestoredApproval(meta, approved, this.approvalDeps()),
    });
  }

  /** 运行配置（每次 run 实时读——改配置即生效） */
  private config(): ChatRunnerConfig {
    return this.deps.config();
  }

  /** 用户级技能目录（数据根 skills/） */
  private skillsDir(): string {
    return path.join(this.config().dataRoot, 'skills');
  }

  /** 服务端回收目录（rm 保护分支落点） */
  private trashRoot(): string {
    return path.join(this.config().dataRoot, 'trash');
  }

  /**
   * 发送一轮消息（T7 send 端点入口）：用户消息落库 → 流式执行 →
   * assistant 消息落库。并发守卫与 mirror send 同款（TOCTOU 消除：
   * AbortController 在首个 await 前注册）。第二参 entry 是入口标记
   * （failureTerminal: "caller"——调用方承诺在本流拒绝时自己发终态 chunk，
   * 见 callerTerminals）：审批恢复续跑经 approvalDeps 的 run 回调带入，
   * send 端点不带
   */
  async run(
    options: ChatRunnerRunOptions,
    entry?: { failureTerminal?: 'caller' },
  ): Promise<void> {
    const userId = options.userId ?? COMPANION_USER_ID;
    if (this.aborts.has(options.sessionId)) {
      throw new Error('CONCURRENT_REQUEST');
    }
    const abort = new AbortController();
    this.aborts.set(options.sessionId, abort);
    this.noteCallerTerminal(abort, entry);
    try {
      this.ensureDataRoot();
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: options.sessionId, userId },
      });
      if (!session) {
        throw new Error('SESSION_NOT_FOUND');
      }
      if (session.archivedAt) {
        throw new Error('ARCHIVED_SESSION');
      }
      // HK 批 3（裁定 R79）：UserPromptSubmit——用户消息落库与请求级模型写回之前
      // 评估；拦截 = 本轮不发送、不落库，以 HOOK_PROMPT_BLOCKED 前缀码抛出（发送面
      // describeSendError 拆出 reason 作 message，不另发 error chunk）。评估随
      // 「停止」收割（signal 透传门面）
      const promptVerdict = await this.hooks?.userPromptSubmit({
        sessionId: options.sessionId,
        prompt: options.content,
        permissionMode: this.hookPermissionMode(options.sessionId),
        signal: abort.signal,
      });
      if (promptVerdict?.blockReason) {
        throw new Error(`HOOK_PROMPT_BLOCKED: ${promptVerdict.blockReason}`);
      }
      // 请求级模型覆盖写回前校验存在性（mirror session.repo assertModelOwned
      // 语义）：无效 modelId 在用户消息落库前干净失败，脏值不进会话当前值
      // （错误口径与 assembleContext 既有 MODEL_OR_PROVIDER_MISSING 一致）
      if (options.modelId != null) {
        const modelRow = await this.prisma.model.findUnique({
          where: { id: options.modelId },
          select: { id: true },
        });
        if (!modelRow) {
          throw new Error('MODEL_OR_PROVIDER_MISSING');
        }
      }
      // 请求级助手/模型选择写入会话当前值（会话记住上次选择；assembleContext
      // 重读会话行——请求级模型即优先于会话当前值生效，assistantId 同层）
      if (options.assistantId != null || options.modelId != null) {
        await this.prisma.sessionRecord.update({
          where: { id: options.sessionId },
          data: {
            ...(options.assistantId != null
              ? { assistantId: options.assistantId }
              : {}),
            ...(options.modelId != null
              ? { currentModelId: options.modelId }
              : {}),
          },
        });
      }
      // 用户消息立即落库（FA-T1 起 images 落 ImageBlock——控制端经
      // files/uploadImage 上传后的数据根相对路径，回喂走 loadImage 链；
      // skill_ref 批：引用块前置，组装侧 loadSkill 展开；file_ref 批：
      // 内容注入式文件引用块化，内容随块组装侧直取）
      await this.appendMessage({
        sessionId: options.sessionId,
        role: 'user',
        blocks: serializeBlocks([
          ...(options.skillRefs ?? []).map((name): MessageBlock => ({
            type: 'skill_ref',
            name,
          })),
          ...(options.contentRefs ?? []).map((ref): MessageBlock => ({
            type: 'file_ref',
            path: ref.path,
            content: ref.content,
          })),
          { type: 'text', text: options.content },
          ...(options.images?.length ? imageBlocksOf(options.images) : []),
        ]),
        assistantId: options.assistantId ?? session.assistantId ?? undefined,
      });
      await autotitleChatSession(
        options.sessionId,
        options.content,
        this.auxDeps(),
      );
      const result = await this.streamAndPersist(
        options.sessionId,
        userId,
        abort,
        options,
        undefined,
        'send',
        promptVerdict?.context,
      );
      // 首步溢出被编排器暂挂（CH15）：结局带 overflowHeld 才进恢复段
      const held = result?.overflowHeld;
      if (held) {
        await this.recoverFromFirstStepOverflow({
          sessionId: options.sessionId,
          userId,
          abort,
          options,
          requestSystem: promptVerdict?.context,
          held,
        });
      }
    } catch (error) {
      // 早期失败（会话不存在/未选模型等）也要清理注册，避免映射表泄漏；
      // streamAndPersist 的 finally 已清理时此处为幂等空操作
      this.releaseAbort(options.sessionId, abort);
      throw error;
    }
  }

  /**
   * 首步溢出恢复（CH15）：暂挂的回合先走一次压缩轮，再按结局结算——成功 → 发
   * 提示并重跑本回合；被停止 → 暂挂轮以 finish 收尾并提示（不重跑）；失败 /
   * 没有可摘要的内容（skipped：用户这条消息本身就超窗时保留窗口至少保留最后
   * 一轮，没有可摘要的行）→ 照常报 CONTEXT_OVERFLOW。「停止」落在摘要完成之后、
   * 提交压缩态的窗口里时压缩已经成功（压缩态保留、不回滚），但用户不要回答
   * ——同样按被停止收尾，不发恢复提示、不重跑。恢复段全程持有中止槽位——首段
   * 结束时回合包装已释放，本函数头一句同步重注册（从释放到重新持有之间不插
   * 任何 await；槽位已被并发流接管时不覆盖）；重跑成功后槽位由回合包装的常规
   * 路径释放，这里的 finally 幂等。压缩轮走 trigger auto 但不经手动压缩的结算
   * （不发 COMPACT_FAILED / COMPACT_NOT_NEEDED）——它是这一条消息的恢复动作，
   * 对控制端静默（见 overflowRecoveryRound）：一次发送的 chunk 流里只有一个终态
   */
  private async recoverFromFirstStepOverflow(
    run: OverflowRecovery,
  ): Promise<void> {
    this.reclaimAbortSlot(run.sessionId, run.abort);
    try {
      await this.settleOverflowRecovery(run);
    } finally {
      this.releaseAbort(run.sessionId, run.abort);
    }
  }

  /** 恢复结算（CH15）：按压缩轮结局分三条——成功且未中止 → 发提示并重跑；
   *  被停止、或压缩成功但提交窗口里被停止 → finish + 被停止提示，不重跑；
   *  失败 / 没有可摘要的内容 → 照普通错误轮收尾 */
  private async settleOverflowRecovery(run: OverflowRecovery): Promise<void> {
    const { abort, held, options } = run;
    // 恢复入口先看中止信号：暂挂轮收尾的窗口里已经落下的「停止」不再白跑一遍
    // 压缩前置段（读全量行 + 文本化 + 分词），直接按被停止结局走
    const outcome: CompactionRoundOutcome = abort.signal.aborted
      ? { kind: 'aborted' }
      : await this.overflowRecoveryRound(run);
    if (outcome.kind === 'success' && !abort.signal.aborted) {
      await this.rerunAfterOverflow(run);
    } else if (outcome.kind === 'aborted' || outcome.kind === 'success') {
      // 压缩轮被停止，或压缩成功但提交窗口里被停止：finish + 被停止提示
      held.stop();
      options.onChunk?.(OVERFLOW_RECOVER_STOPPED_NOTICE);
    } else {
      await held.fail();
    }
  }

  /**
   * 恢复用的压缩轮（CH15）：trigger auto、不经手动压缩的结算；压缩轮之外抛错
   * （前置段装配 / PreCompact / 指令行落库——此时没有可回滚的行）折成 exception
   * 判定交结算（照常报溢出错误），不外抛。压缩轮期间槽位由本流持有（恢复段
   * 进来时已重注册），catch 里的重注册只是防御。对控制端静默——不交 chunk 出口：
   * 摘要轮的增量、它自己的终态（finish / 静默 error）与编排器抛错后结算处补发
   * 的静默 error 都不外发，控制端不会把一次发送中途的 finish 当作发送结束；
   * 指令行、摘要行、压缩态、转录、钩子与手动压缩同形
   */
  private async overflowRecoveryRound(
    run: OverflowRecovery,
  ): Promise<CompactionRoundOutcome> {
    try {
      return await this.compactRound(
        run.sessionId,
        run.userId,
        run.abort,
        undefined, // chunk 出口有意缺席：静默
        'auto',
      );
    } catch (e) {
      this.reclaimAbortSlot(run.sessionId, run.abort);
      this.logger.warn(
        `自动压缩轮异常,已折成失败判定交调用方结算,原发送继续 (session ${run.sessionId})`,
        e instanceof Error ? e.stack : String(e),
      );
      return exceptionVerdict(e);
    }
  }

  /** 恢复成功后的重跑：与重新生成同款——不落新输入、回合种类 regenerate、不带
   *  暂挂标记（每次用户发送至多恢复一次：重跑仍溢出就是普通错误轮）、不重评
   *  UserPromptSubmit；请求级参数与上下文沿用暂挂那一轮；先发恢复提示再起流
   *  （压缩轮静默，这条提示是控制端在一次发送里看到的第一个 chunk） */
  private async rerunAfterOverflow(run: OverflowRecovery): Promise<void> {
    run.options.onChunk?.(OVERFLOW_RECOVERED_NOTICE);
    await this.streamAndPersist(
      run.sessionId,
      run.userId,
      run.abort,
      run.options,
      undefined,
      'regenerate',
      run.requestSystem,
    );
  }

  /**
   * 重新生成（mirror ChatService.regenerate 无头版）：定位目标 assistant
   * 消息（messageId 缺省=最后一条）→ 删除其自身及之后全部 → 原位重跑
   * （streamAndPersist 直接吃库内历史——不新增 user 行，与本地语义一致：
   * 删除保留边界(含)之后全部，重跑其前最近一轮 user 输入）。被删的尾部连
   * 压缩点一起删掉时清压缩态（PD1，桌面 truncateAfterAndStream 同构）
   */
  async regenerate(options: {
    sessionId: number;
    messageId?: number;
    userId?: number;
    onChunk?: (chunk: ChatStreamChunk) => void;
  }): Promise<void> {
    const userId = options.userId ?? COMPANION_USER_ID;
    if (this.aborts.has(options.sessionId)) {
      throw new Error('CONCURRENT_REQUEST');
    }
    const abort = new AbortController();
    this.aborts.set(options.sessionId, abort);
    try {
      this.ensureDataRoot();
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: options.sessionId, userId },
      });
      if (!session) {
        throw new Error('SESSION_NOT_FOUND');
      }
      if (session.archivedAt) {
        throw new Error('ARCHIVED_SESSION');
      }
      // id 升序 = 发生序（findMessages 同口径）：定位目标 assistant 行
      const rows = await this.prisma.messageRecord.findMany({
        where: { sessionId: options.sessionId },
        orderBy: { id: 'asc' },
        select: { id: true, role: true },
      });
      let targetId: number | null = null;
      if (options.messageId != null) {
        const hit = rows.find(
          (row) => row.id === options.messageId && row.role === 'assistant',
        );
        if (!hit) {
          throw new Error('MESSAGE_NOT_FOUND');
        }
        targetId = hit.id;
      } else {
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (rows[i].role === 'assistant') {
            targetId = rows[i].id;
            break;
          }
        }
      }
      if (targetId == null) {
        throw new Error('NOTHING_TO_REGENERATE');
      }
      // 被删的尾部（id ≥ 目标行）；压缩点落在其中才清压缩态（PD1-1，判定
      // 单次算定——留痕入参与清态行为同源一值）
      const deletedIds = rows
        .filter((row) => row.id >= targetId)
        .map((row) => row.id);
      const clears = clearsCompaction(session.compactedUpToId, deletedIds);
      // 删行与清态同一个事务（PD1-3）：删行成功、清态之前崩溃不会留下
      // 「压缩点指向已删行」
      await this.prisma.$transaction([
        this.prisma.messageRecord.deleteMany({
          where: { sessionId: options.sessionId, id: { gte: targetId } },
        }),
        ...(clears ? [this.clearCompaction(options.sessionId)] : []),
      ]);
      // TR：删尾留痕——显式 truncate（保留边界 = 目标 assistant 之前最近一条 user）
      this.recordTailTruncate(
        options.sessionId,
        {
          reason: 'regenerate',
          keepUpToMessageId:
            rows
              .filter((row) => row.id < targetId && row.role === 'user')
              .map((row) => row.id)
              .pop() ?? null,
          deletedMessageIds: deletedIds,
        },
        clears,
      );
      // content 不参与（streamAndPersist 仅消费库内历史）；onChunk 透传
      await this.streamAndPersist(
        options.sessionId,
        userId,
        abort,
        {
          sessionId: options.sessionId,
          content: '',
          onChunk: options.onChunk,
        },
        undefined,
        'regenerate',
      );
    } catch (error) {
      this.releaseAbort(options.sessionId, abort);
      throw error;
    }
  }

  /**
   * 编辑重发（mirror ChatService.editAndResend 无头版）：定位目标 user
   * 消息 → 改写其 blocks 为新文本 → 删除其后全部 → 原位重跑（历史已含
   * 改写后的 user 行，streamAndPersist 直接消费，不新增行）。被删的尾部连
   * 压缩点一起删掉时清压缩态（PD1，桌面 truncateAfterAndStream 同构）
   */
  async editAndResend(options: {
    sessionId: number;
    messageId: number;
    content: string;
    userId?: number;
    onChunk?: (chunk: ChatStreamChunk) => void;
  }): Promise<void> {
    const userId = options.userId ?? COMPANION_USER_ID;
    if (this.aborts.has(options.sessionId)) {
      throw new Error('CONCURRENT_REQUEST');
    }
    const abort = new AbortController();
    this.aborts.set(options.sessionId, abort);
    try {
      this.ensureDataRoot();
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: options.sessionId, userId },
      });
      if (!session) {
        throw new Error('SESSION_NOT_FOUND');
      }
      if (session.archivedAt) {
        throw new Error('ARCHIVED_SESSION');
      }
      const target = await this.prisma.messageRecord.findFirst({
        where: {
          id: options.messageId,
          sessionId: options.sessionId,
          role: 'user',
        },
      });
      if (!target) {
        throw new Error('MESSAGE_NOT_FOUND');
      }
      // TR：被删尾部的消息 id（显式 truncate 墓碑需要；对账兜底之外的精确留痕）
      const deletedIds = (
        await this.prisma.messageRecord.findMany({
          where: { sessionId: options.sessionId, id: { gt: target.id } },
          select: { id: true },
        })
      ).map((row) => row.id);
      // 压缩点落在被删尾部才清压缩态（PD1-1，判定单次算定——留痕入参与清态
      // 行为同源一值）
      const clears = clearsCompaction(session.compactedUpToId, deletedIds);
      // 改写 user 行 + 截断其后（id 升序边界，regenerate 同口径）+ 清态——
      // 同一个事务（PD1-3）：删行成功、清态之前崩溃不会留下「压缩点指向已删行」
      await this.prisma.$transaction([
        this.prisma.messageRecord.update({
          where: { id: target.id },
          data: {
            blocks: serializeBlocks([{ type: 'text', text: options.content }]),
          },
        }),
        this.prisma.messageRecord.deleteMany({
          where: {
            sessionId: options.sessionId,
            id: { gt: target.id },
          },
        }),
        ...(clears ? [this.clearCompaction(options.sessionId)] : []),
      ]);
      // TR：删尾留痕——显式 truncate + 改写的 user 行以 rev+1 重录
      this.recordTailTruncate(
        options.sessionId,
        {
          reason: 'editAndResend',
          keepUpToMessageId: target.id,
          deletedMessageIds: deletedIds,
          rewrittenMessageId: target.id,
        },
        clears,
      );
      await this.streamAndPersist(
        options.sessionId,
        userId,
        abort,
        {
          sessionId: options.sessionId,
          content: '',
          onChunk: options.onChunk,
        },
        undefined,
        'editResend',
      );
    } catch (error) {
      this.releaseAbort(options.sessionId, abort);
      throw error;
    }
  }

  /**
   * 清压缩态（PD1-2）：会话行四列一次置空——摘要、压缩点、保留窗口两端
   * （保留窗口只引用压缩点之前的行，压缩点被删时窗口随之失效，一起清）。
   * 只构造并返回 PrismaPromise、不在这里 await——放进事务数组里用（PD1-3）
   */
  private clearCompaction(
    sessionId: number,
  ): Prisma.PrismaPromise<SessionRecord> {
    return this.prisma.sessionRecord.update({
      where: { id: sessionId },
      data: {
        summary: null,
        compactedUpToId: null,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      },
    });
  }

  /**
   * 删尾留痕（PD1-4，regenerate / editAndResend 共用；桌面 truncateAfterAndStream
   * 的留痕段同形）：显式 truncate——不清态时入参原样交给门面；清态时入参多一项
   * compactTrigger，并紧随补一条幂等的压缩边界（不依赖 recordTruncate 任务读库
   * 晚于清态的时序——边界按状态差分落行，两次同步只落一条）。两步都
   * fire-and-forget，投影器自吞错
   */
  private recordTailTruncate(
    sessionId: number,
    input: TruncateInput,
    clears: boolean,
  ): void {
    void this.transcripts?.recordTruncate(
      sessionId,
      clears ? { ...input, compactTrigger: 'clear' } : input,
    );
    if (clears) {
      void this.transcripts?.recordCompact(sessionId, 'clear');
    }
  }

  /**
   * 会话压缩（mirror ChatService.compact 无头版）：压缩轮（前置段算计划 → 摘要
   * 请求轮流式可见 → 按回合结局验收 CH2）：成功才一次写入 summary / 压缩点 /
   * 保留窗口（压缩点 = 摘要那条 assistant 消息的 id）；失败删掉本轮落的行并经
   * notice 提示原因（CH3 / CH6）；没有可摘要的内容不落指令行、提示
   * COMPACT_NOT_NEEDED（CH10）。判定失败不是异常：compact() 正常 resolve
   * （dispatchCompact 的 session.updated 收尾不变）；只有前置段（会话校验 /
   * 前置段装配 / PreCompact / 指令行落库——此时没有可回滚的行）的抛错照旧上抛
   * （session.error 路径不变）。并发检查先于一切、会话校验先于 PreCompact：被拒
   * 的请求与被跳过的压缩都不触发 hook。无头端不移植自动压缩策略，预算探测的
   * 自动压缩不经这里；首步溢出的恢复（CH15）走 compactRound 的 auto 分支，同样
   * 不经这里（结算在恢复段）
   */
  async compact(options: {
    sessionId: number;
    userId?: number;
    onChunk?: OnChunk;
  }): Promise<void> {
    const userId = options.userId ?? COMPANION_USER_ID;
    if (this.aborts.has(options.sessionId)) {
      throw new Error('CONCURRENT_REQUEST');
    }
    const abort = new AbortController();
    this.aborts.set(options.sessionId, abort);
    try {
      this.ensureDataRoot();
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: options.sessionId, userId },
      });
      if (!session) {
        throw new Error('SESSION_NOT_FOUND');
      }
      if (session.archivedAt) {
        throw new Error('ARCHIVED_SESSION');
      }
      await this.compactAndSettle(
        options.sessionId,
        userId,
        abort,
        options.onChunk,
      );
    } finally {
      this.releaseAbort(options.sessionId, abort);
    }
  }

  /** 手动压缩主体（compact() 已校验会话、注册中止槽位）：压缩轮 → 结算。
   *  压缩轮前置段（装配 / PreCompact / 指令行落库）的抛错原样上抛——compact()
   *  拒绝并释放槽位 */
  private async compactAndSettle(
    sessionId: number,
    userId: number,
    abort: AbortController,
    onChunk: OnChunk | undefined,
  ): Promise<void> {
    const outcome = await this.compactRound(sessionId, userId, abort, onChunk);
    this.settleManualCompaction(sessionId, outcome, onChunk);
  }

  /**
   * 压缩轮主体（compact() 已校验会话、注册中止槽位）：前置段（CH10 / CH11：
   * summary 视图读原始行、算压缩计划）→ PreCompact（HK，摘要轮之前；门面自吞
   * 错，随「停止」收割）→ 指令行落库（取行 id 供回滚）→ 摘要轮（CH9 专用请求）
   * → 验收 → 成功回填 / 非成功回滚。库里的压缩态在成功之前不动（CH1 原子化）。
   * 没有可摘要的内容（全部进得了保留窗口，或上一次压缩之后没有新行）在前置段
   * 就收场：返回 skipped——不触发 PreCompact、不落指令行、不跑摘要轮；前置段
   * 装配期间与 PreCompact 评估期间被「停止」同样在落指令行之前收场（返回
   * aborted：不为一次不会发生的压缩落指令行再回滚）。压缩轮期间中止槽位由本流
   * 持有：编排器的 onStreamEnd 对压缩轮不释放（见 runTurn），回填与回滚的真实
   * I/O 期间并发流进不来；摘要轮返回之后、结算之前的重注册只是防御（槽位不该
   * 空着；已被并发流接管时不覆盖）。只有前置段（装配 / PreCompact / 指令行
   * 落库——此时没有可回滚的行）会抛错。触发来源跟随调用方：手动压缩 manual
   * （缺省），首步溢出的恢复 auto（CH15）——PreCompact 载荷、指令行文案与转录
   * compact_boundary 的 trigger 都按它记；两条路径的压缩轮本体相同，结算各异
   */
  private async compactRound(
    sessionId: number,
    userId: number,
    abort: AbortController,
    onChunk: OnChunk | undefined,
    trigger: CompactionTrigger = 'manual',
  ): Promise<CompactionRoundOutcome> {
    const plan = await this.prepareOrSettle(sessionId, userId, abort);
    if (plan.kind !== 'request') return plan;
    const opening = { sessionId, userId, abort, preparation: plan, trigger };
    const attempt = await this.openCompaction(opening);
    if (attempt === null) return { kind: 'aborted' };
    const round = await this.runSummaryRound(attempt, onChunk);
    this.reclaimAbortSlot(sessionId, abort);
    return this.settleSummaryRound(attempt, round, onChunk);
  }

  /**
   * 前置段 → 开场前的收场判定：中止复核在跳过判定之前——装配的 await 窗口里
   * 被「停止」时，即便计划恰是 nothing 也按被停止交结算（跳过按成功结算并提示
   * 「不需要压缩」，不该发生在被停止的流上）。有计划交回 request 分支供开场
   */
  private async prepareOrSettle(
    sessionId: number,
    userId: number,
    abort: AbortController,
  ): Promise<CompactionRequest | PreRoundSettlement> {
    const preparation = await this.prepareCompaction(sessionId, userId);
    if (abort.signal.aborted) return { kind: 'aborted' };
    if (preparation.kind === 'nothing') return { kind: 'skipped' };
    return preparation;
  }

  /**
   * 前置段（CH10 / CH11）：summary 视图装配读原始行——不按压缩点过滤，迭代式
   * 压缩的计划输入是会话的全部原始行（含上一次保留窗口里的行）；压缩指令行在
   * 这里剔除：不进摘要来源，也不进保留窗口候选。预算按生效窗口、输出上限与
   * 普通回合的系统提示词算（装配期拿不到工具集，不计工具定义的开销），计数
   * 按生效模型族的校准比率（与发送路径同口径）；摘要请求带当前时间（模型没有
   * 时钟，摘要要知道今天几号）。装配抛错（NO_MODEL 等）原样上抛
   */
  private async prepareCompaction(
    sessionId: number,
    userId: number,
  ): Promise<CompactionPreparation> {
    const ctx = await this.assembleContext(sessionId, userId, false, 'summary');
    return prepareCompactionOf({
      rows: this.compactionRowsOf(ctx),
      state: this.compactionStateOf(ctx.session),
      contextWindow: ctx.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
      maxTokens: ctx.merged.maxTokens,
      system: ctx.baseSystem,
      calibration: this.calibrationOf(ctx),
      now: new Date(),
    });
  }

  /** 生效模型的校准引用（providerType / modelName——与发送路径的模型族键同
   *  取法）：摘要预算与保留窗口的计数按该族 EMA 校准比率计 */
  private calibrationOf(ctx: ChatCompactionAssembly): TokenModelRef {
    return {
      providerType: ctx.providerRow.type,
      modelName: ctx.modelRow.modelId,
    };
  }

  /** 前置段的原始行：summary 视图（不带摘要请求）的装配必带——类型上就带着
   *  （assembleContext 对这一调用形状的返回类型收窄为 ChatCompactionAssembly），
   *  不设兜底：视图传错在编译期就报，不会静默当成没有可压缩的内容。装配已
   *  剔除系统行与带 error 的行（半截摘要），这里再剔除压缩指令行（批 1 之前
   *  失败的压缩会在历史里留下） */
  private compactionRowsOf(ctx: ChatCompactionAssembly): CompactionRow[] {
    return ctx.compactionRows.filter((row) => !isCompactDirectiveRow(row));
  }

  /** 会话行的压缩态（摘要 + 压缩点 + 保留窗口两列） */
  private compactionStateOf(
    session: AssembledContext['session'],
  ): CompactionState {
    return {
      summary: session.summary,
      compactedUpToId: session.compactedUpToId,
      keptFromId: session.compactedKeptFromId,
      keptToId: session.compactedKeptToId,
    };
  }

  /**
   * 有计划才走到这里：PreCompact（载荷 trigger 跟随触发来源）→ 指令行落库（文案
   * 按触发来源取手动 / 自动两种，是落库的那套——界面稳定；发给模型的指令是另一
   * 套，只在摘要请求里）。PreCompact 之后再复核一次中止信号：评估期间（配了
   * hook 时这段 await 最长到事件超时）被「停止」就不落指令行、交回 null——不白
   * 写白删一行指令行、不多一轮空的回合留痕。压缩段内部传递的对象在此成形
   */
  private async openCompaction(
    opening: CompactionOpening,
  ): Promise<CompactionAttempt | null> {
    const { sessionId, abort, trigger } = opening;
    await this.hooks?.preCompact({
      sessionId,
      trigger,
      signal: abort.signal,
    });
    if (abort.signal.aborted) {
      return null;
    }
    const directiveId = await this.persistCompactDirective(sessionId, trigger);
    return { ...opening, directiveId };
  }

  /**
   * 压缩指令落 user 行（界面稳定，也保住指令行的识别；自动触发的压缩带
   * 「[自动压缩]」前缀——两种原文都认指令行）；发给模型的指令是另一套，只在
   * 摘要请求里。返回的行 id 是失败回滚范围「本会话 id ≥ 指令行」的下界
   */
  private persistCompactDirective(
    sessionId: number,
    trigger: CompactionTrigger,
  ): Promise<number | undefined> {
    const directive =
      trigger === 'auto' ? AUTO_COMPACT_DIRECTIVE : COMPACT_DIRECTIVE;
    return this.appendMessage({
      sessionId,
      role: 'user',
      blocks: serializeBlocks([{ type: 'text', text: directive }]),
    });
  }

  /**
   * 摘要轮（CH9 专用请求：不带工具、系统提示词固定、一条 user 消息——经 runTurn
   * 的 summary 视图快路径装配；流式可见、落 assistant 行、usage 埋点、转录留痕
   * 全部复用）。直接走单轮编排而不经回合包装：包装对压缩轮只是转一手（不评估
   * Stop、不续跑），中止槽位在压缩轮里全程由本流持有。吞编排器异常进 error——
   * 回滚范围取「id ≥ 指令行」，不依赖 assistant 行 id（编排器抛错时拿不到）；
   * 终态 chunk 由结算处在回滚之后补发（见 emitSummaryRoundCrash）
   */
  private async runSummaryRound(
    attempt: CompactionAttempt,
    onChunk: OnChunk | undefined,
  ): Promise<SummaryRoundOutcome> {
    try {
      return { result: await this.summaryTurn(attempt, onChunk) };
    } catch (error) {
      return this.noteSummaryRoundCrash(attempt.sessionId, error);
    }
  }

  /** 摘要请求的单轮编排调用（不经回合包装）：交回回合结局供验收 */
  private async summaryTurn(
    attempt: CompactionAttempt,
    onChunk: OnChunk | undefined,
  ): Promise<TurnResult | undefined> {
    const { sessionId, userId, abort } = attempt;
    const options = { sessionId, content: COMPACT_DIRECTIVE, onChunk };
    const turn = await this.runTurn(sessionId, userId, abort, options, {
      kind: 'compact',
      summaryInput: attempt.preparation.input,
    });
    return turn.result;
  }

  /**
   * 摘要轮以编排器抛错收场：记一条带原始错误堆栈的日志，交回抛错回执（终态
   * chunk 不在这里发——见 emitSummaryRoundCrash）
   */
  private noteSummaryRoundCrash(
    sessionId: number,
    error: unknown,
  ): SummaryRoundOutcome {
    this.logger.warn(
      `压缩摘要轮编排器抛错 (session ${sessionId})`,
      error instanceof Error ? error.stack : String(error),
    );
    return { result: undefined, error };
  }

  /**
   * 摘要轮以编排器抛错收场时补发终态 chunk（回执带 error 才发——提交失败改判
   * 出来的 exception 已有编排器推过的终态 chunk，不能重复发）：异常逃逸路径
   * 编排器不推终态 chunk，此前有增量输出的话控制端会停在流式态直到切走会话。
   * 静默 error（quiet：控制端照常收尾流态、不弹通用错误，原因由随后的 notice
   * 说明）。必须在回滚之后发：控制端收到终态 error 即重拉会话状态刷新「从中
   * 断处继续」标记——回滚前发会读到还没清掉的 thread
   */
  private emitSummaryRoundCrash(
    sessionId: number,
    error: unknown,
    onChunk: OnChunk | undefined,
  ): void {
    // 回执不带 error（非编排器抛错收场）不发
    if (error === undefined) {
      return;
    }
    onChunk?.(quietErrorChunk(error));
  }

  /** 重注册中止槽位——防御性：压缩轮期间槽位本就由本流持有（编排器收尾对压缩
   *  轮不释放），摘要轮返回后、结算之前槽位空着才注册；首步溢出的恢复段（CH15）
   *  入口同样用它：回合包装收尾已释放槽位，头一句同步重注册（到压缩轮起跑之间
   *  不插任何 await）。已被并发流接管时不覆盖，最终清理归调用方的 finally */
  private reclaimAbortSlot(sessionId: number, abort: AbortController): void {
    if (!this.aborts.has(sessionId)) {
      this.aborts.set(sessionId, abort);
    }
  }

  /**
   * 手动压缩结算（CH6）：没有可摘要的内容 → 提示 COMPACT_NOT_NEEDED（CH10）；
   * 失败经 notice 说明原因；被停止不提示（用户自己的动作）；成功不提示
   */
  private settleManualCompaction(
    sessionId: number,
    outcome: CompactionRoundOutcome,
    onChunk: OnChunk | undefined,
  ): void {
    if (outcome.kind === 'skipped') {
      onChunk?.(COMPACT_NOT_NEEDED_NOTICE);
    } else if (outcome.kind === 'failure') {
      this.emitCompactionFailure(sessionId, outcome, onChunk);
    }
  }

  /**
   * 摘要轮结算（CH2 验收 / CH3 回滚）：编排器抛错判 exception，否则按回合结局
   * 判定；成功回填（抛错改判 exception）；非成功删掉本轮落的行，之后才给以编排
   * 器抛错收场的摘要轮补发终态 chunk（次序原因见 emitSummaryRoundCrash）
   */
  private async settleSummaryRound(
    attempt: CompactionAttempt,
    round: SummaryRoundOutcome,
    onChunk: OnChunk | undefined,
  ): Promise<CompactionVerdict> {
    let verdict = judgeSummaryRound(round);
    const rowId = round.result?.savedMessageId;
    if (verdict.kind === 'success') {
      verdict =
        rowId === undefined
          ? exceptionVerdict(new Error('摘要 assistant 行 id 缺席'))
          : await this.commitOrRejudge(attempt, verdict, rowId);
    }
    if (verdict.kind !== 'success') {
      await this.rollbackCompaction(attempt.sessionId, attempt.directiveId);
      this.emitSummaryRoundCrash(attempt.sessionId, round.error, onChunk);
    }
    return verdict;
  }

  /**
   * 成功判定的提交。改判（回滚）范围只有「写 summary / 压缩点 / 保留窗口」这一
   * 步：抛错判 exception 交调用方回滚；写入成功之后的留痕与通知在改判范围之外
   * （见 commitCompaction），即便抛出也不会触发回滚。判成功却拿不到摘要行 id
   * 同样判 exception 走回滚——不让指令行静默留在历史里
   */
  private async commitOrRejudge(
    attempt: CompactionAttempt,
    verdict: Extract<CompactionVerdict, { kind: 'success' }>,
    rowId: number,
  ): Promise<CompactionVerdict> {
    try {
      await this.commitCompaction(attempt, verdict.summaryText, rowId);
    } catch (error) {
      // 详情截到 500 字符之后，原始错误的全文只在这条日志里留
      this.logger.warn(
        `压缩态写入失败 (session ${attempt.sessionId})`,
        error instanceof Error ? error.stack : String(error),
      );
      return exceptionVerdict(error);
    }
    return verdict;
  }

  /**
   * 成功回填（CH1 原子化：库里的摘要到这里才一次写入四列——摘要正文尾部带
   * 文件清单 CH12、压缩点、保留窗口两列 CH11）→ 转录 compact_boundary（CH8：一次
   * 成功压缩只有一条，trigger 跟随触发来源）→ HK noteCompact。只有第一步会抛错
   * （交调用方改判 exception 并回滚）；后两步是留痕与通知，各自兜错——压缩态
   * 已写入，不因它们抛错而回滚
   */
  private async commitCompaction(
    attempt: CompactionAttempt,
    summaryText: string,
    summaryMessageId: number,
  ): Promise<void> {
    const { sessionId, preparation } = attempt;
    await this.prisma.sessionRecord.update({
      where: { id: sessionId },
      data: {
        summary: withFileLists(summaryText, preparation.fileLists),
        compactedUpToId: summaryMessageId,
        compactedKeptFromId: preparation.kept.fromId,
        compactedKeptToId: preparation.kept.toId,
      },
    });
    this.noteCompactionCommitted(sessionId, attempt.trigger);
  }

  /**
   * 压缩态写入之后的留痕与通知：转录 compact_boundary（每次成功压缩恰一条，
   * trigger 按触发来源记 manual / auto）、HK noteCompact（下一回合补发
   * SessionStart(source=compact)）。两道门面本就 fail-open，这里再兜一层只记
   * 日志——「压缩态写入后不再抛错」不依赖门面的实现约定
   */
  private noteCompactionCommitted(
    sessionId: number,
    trigger: CompactionTrigger,
  ): void {
    // TR：压缩回填留痕（fire-and-forget，投影器自吞错）
    this.noteCompactionStep(sessionId, '压缩转录留痕失败', () => {
      void this.transcripts?.recordCompact(sessionId, trigger);
    });
    this.noteCompactionStep(sessionId, '压缩完成通知失败', () => {
      this.hooks?.noteCompact(sessionId);
    });
  }

  /** 压缩态写入之后的一步留痕 / 通知：失败只记日志（带原始错误堆栈），不外抛 */
  private noteCompactionStep(
    sessionId: number,
    failure: string,
    step: () => void,
  ): void {
    try {
      step();
    } catch (e) {
      this.logger.warn(
        `${failure} (session ${sessionId})`,
        e instanceof Error ? e.stack : String(e),
      );
    }
  }

  /**
   * 失败回滚：删掉本轮落的行（指令 user 行 + 摘要 assistant 行）——范围取
   * 「本会话 id ≥ 指令行」：压缩期间中止槽位由本流持有（编排器收尾对压缩轮
   * 不释放——见 runTurn），没有别的流往这个会话写行，编排器抛错拿不到
   * assistant 行 id 时同样成立；删行成功后清本会话的残留 thread 与转录
   * 对账一次（既有规则落墓碑；对账在删行的 try 之外——它自吞错，也不会被记成
   * 「删行失败」）。删行抛错只记日志——回滚失败不炸调用方
   */
  private async rollbackCompaction(
    sessionId: number,
    directiveId: number | undefined,
  ): Promise<void> {
    if (
      directiveId === undefined ||
      !(await this.deleteRoundRows(sessionId, directiveId))
    ) {
      return;
    }
    await this.clearResidualThread(sessionId);
    void this.transcripts?.sync(sessionId);
  }

  /** 删掉本轮落的行（本会话 id ≥ 指令行）；删行抛错只记日志并返回 false——
   *  回滚失败不炸调用方 */
  private async deleteRoundRows(
    sessionId: number,
    directiveId: number,
  ): Promise<boolean> {
    try {
      await this.prisma.messageRecord.deleteMany({
        where: { sessionId, id: { gte: directiveId } },
      });
      return true;
    } catch (e) {
      this.logger.warn(
        `压缩回滚删行失败 (session ${sessionId})`,
        e instanceof Error ? e.stack : String(e),
      );
      return false;
    }
  }

  /**
   * 回滚后清本会话的残留 thread：摘要轮以编排器异常逃逸收场时编排器不删
   * thread，留着控制端会出「从中断处继续」、点下去续出一条没有指令行的孤儿
   * assistant 消息。best-effort，失败只记日志（清理面自身吞错，这里再兜一层）
   */
  private async clearResidualThread(sessionId: number): Promise<void> {
    try {
      await deleteChatThreadsBySession(sessionId);
    } catch (e) {
      this.logger.warn(
        `压缩回滚清残留 thread 失败 (session ${sessionId})`,
        e instanceof Error ? e.stack : String(e),
      );
    }
  }

  /**
   * 失败提示：按原因发 COMPACT_FAILED notice（原始错误文本进详情行），顺带记
   * 一条日志（会话 id、提示码、原因与详情）；被停止不是失败，调用方不发
   */
  private emitCompactionFailure(
    sessionId: number,
    verdict: Extract<CompactionVerdict, { kind: 'failure' }>,
    onChunk: OnChunk | undefined,
  ): void {
    const { reason, detail } = verdict;
    this.logger.warn(
      `会话压缩失败已提示 (session ${sessionId}, COMPACT_FAILED, ${reason})` +
        (detail ? `: ${detail}` : ''),
    );
    onChunk?.({
      type: 'notice',
      code: 'COMPACT_FAILED',
      level: 'error',
      reason,
      ...(detail ? { detail } : {}),
    });
  }

  async polish(options: {
    workspaceId?: number;
    text: string;
    style: string;
    userId?: number;
  }): Promise<{ text: string }> {
    return polishChatText(options, this.auxDeps());
  }

  async getUsageBreakdown(
    sessionId: number,
    userId?: number,
  ): Promise<Awaited<ReturnType<typeof usageBreakdown>>> {
    return usageBreakdown(sessionId, userId, this.auxDeps());
  }

  /** 二刀（OM-S4c）依赖面：迁出模块经此窄面访问服务组装与工具集 */
  private auxDeps(): ChatAuxDeps {
    return {
      prisma: this.prisma,
      modelFactory: this.deps.modelFactory,
      assembleContext: (sessionId, userId) =>
        this.assembleContext(sessionId, userId),
      collectToolDefinitions: (ctx) => this.collectToolDefinitions(ctx),
    };
  }

  /** 中止会话当前流（未决审批一并作废），返回是否存在进行中的流 */
  stop(sessionId: number): boolean {
    const abort = this.aborts.get(sessionId);
    if (!abort) {
      return false;
    }
    abort.abort();
    return true;
  }

  /**
   * 会话可恢复轮判定（resumeTurn 远程化批 Task 2，desktop chat.service.ts
   * :3124 findResumableTurn 形态照抄）：在飞轮非恢复态（aborts 门——流式
   * 中不渲染按钮）；最新 pending 轮存在且 thread 时间晚于会话行 createdAt
   * 才可恢复——早于即孤儿（会话删除批清失败后 id 复用的幽灵 thread），
   * 探测面就地清扫后按不可恢复处理。session/status 扩形 resumableTurn
   * 的数据源（探测失败由调用面自吞降级 null——desktop status 同口径）
   */
  async findResumableTurn(session: {
    id: number;
    createdAt?: Date | string | null;
  }): Promise<ResumableTurnInfo | null> {
    if (this.aborts.has(session.id)) {
      return null;
    }
    const turn = latestPendingChatTurn(session.id);
    if (!turn) {
      return null;
    }
    const turnMs = turn.interruptedAt
      ? new Date(turn.interruptedAt).getTime()
      : NaN;
    const createdMs = session.createdAt
      ? new Date(session.createdAt).getTime()
      : NaN;
    if (
      !Number.isNaN(turnMs) &&
      !Number.isNaN(createdMs) &&
      turnMs < createdMs
    ) {
      try {
        await deleteChatThread(turn.threadId);
      } catch (e) {
        this.logger.warn(
          `chat 孤儿 thread 清扫失败 (session ${session.id})`,
          e instanceof Error ? e.stack : String(e),
        );
      }
      return null;
    }
    return { turnKey: turn.turnKey, interruptedAt: turn.interruptedAt };
  }

  /**
   * 中断恢复·手动继续公开面（resumeTurn 远程化批 Task 2，desktop
   * chat.service.ts :1376 resumeTurn 形态照抄）：resume 原流——对探测出的
   * pending thread 做引擎 null 重入（checkpoint 重放：已完成节点不重执行、
   * 已生成内容不重喂），续跑产出经 onChunk 透传（端点侧即 EventBus
   * message.chunk）+ 落单条 assistant 消息行（M-3）。守卫：并发流/会话
   * 归属/归档；checkpoint 缺失或幽灵（I-2：thread 早于会话行）抛
   * RESUME_THREAD_LOST。与 desktop 的语义差（HTTP 面）：错误以 Error code
   * 抛出由调用面（session/resumeTurn 端点）转 session.error 事件帧必达
   * 客户端——desktop 为 IPC invoke 拒绝 + 渲染层 toast，错误码同源
   */
  async resumeTurn(
    sessionId: number,
    turnKey: string,
    userId: number,
    onChunk?: (chunk: ChatStreamChunk) => void,
  ): Promise<void> {
    if (this.aborts.has(sessionId)) {
      throw new Error('CONCURRENT_REQUEST');
    }
    const abort = new AbortController();
    this.aborts.set(sessionId, abort);
    try {
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: sessionId, userId },
      });
      if (!session) {
        throw new Error('SESSION_NOT_FOUND');
      }
      // 归档会话只读（send 同口径）
      if (session.archivedAt) {
        throw new Error('ARCHIVED_SESSION');
      }
      const threadId = chatThreadId(sessionId, turnKey);
      const lastAt = await chatThreadLastCheckpointAt(threadId);
      if (
        lastAt === null ||
        // I-2 幽灵缝（探测通道同过滤）：thread 早于会话行 = id 复用孤儿，
        // 清扫后按丢失处理
        (() => {
          const createdMs = session.createdAt
            ? new Date(session.createdAt).getTime()
            : NaN;
          const turnMs = new Date(lastAt).getTime();
          return (
            !Number.isNaN(createdMs) &&
            !Number.isNaN(turnMs) &&
            turnMs < createdMs
          );
        })()
      ) {
        if (lastAt !== null) {
          try {
            await deleteChatThread(threadId);
          } catch (e) {
            this.logger.warn(
              `chat 孤儿 thread 清扫失败 (session ${sessionId})`,
              e instanceof Error ? e.stack : String(e),
            );
          }
        }
        throw new Error('RESUME_THREAD_LOST');
      }
      await this.streamAndPersist(
        sessionId,
        userId,
        abort,
        { sessionId, content: '', onChunk },
        { threadId, turnKey },
        'resume',
      );
    } catch (error) {
      // 早期失败清理注册（run 同口径）；streamAndPersist 的 finally 已清
      // 理时此处为幂等空操作
      this.releaseAbort(sessionId, abort);
      throw error;
    }
  }

  listFullGrantSessionIds(): number[] {
    return listFullGrantSessionIds(this.approvalDeps());
  }

  revokeAllFullGrants(): number {
    return revokeAllFullGrants(this.approvalDeps());
  }

  approve(toolCallId: string, approved: boolean): boolean {
    return approveApproval(toolCallId, approved, this.approvalDeps());
  }

  async restorePendingApprovals(): Promise<void> {
    return restorePendingApprovals(this.approvalDeps());
  }

  listPendingApprovals(sessionId: number): RestoredApprovalItem[] {
    return listPendingApprovals(sessionId, this.approvalDeps());
  }

  async approveRemember(
    sessionId: number,
    toolCallId: string,
    approved: boolean,
    remember: boolean,
    toolName: string | null,
    pattern?: string | null,
  ): Promise<{ hit: boolean; remembered: boolean }> {
    return approveRemember(
      sessionId,
      toolCallId,
      approved,
      remember,
      toolName,
      pattern,
      this.approvalDeps(),
    );
  }

  /** 三刀（OM-S4d）依赖面：运行态窄面 + this.run 续跑回调（入口标记
   *  failureTerminal: "caller"——审批恢复续跑的流拒绝时调用方必发
   *  APPROVAL_RESUME_FAILED，过界之后的补推与扣下 finish 之后的兜底都不推
   *  quiet error，见 callerTerminals） */
  private approvalDeps(): ChatApprovalResumeDeps {
    return {
      prisma: this.prisma,
      logger: this.logger,
      permissions: this.permissions,
      approvals: this.approvals,
      run: (params) => this.run(params, { failureTerminal: 'caller' }),
      onContinuationChunk: (sessionId, chunk) =>
        this.deps.onContinuationChunk?.(sessionId, chunk),
    };
  }

  /** 重启恢复入口（A1 批 Task 5）：PrismaService onModuleInit 建表之后 */
  async onModuleInit(): Promise<void> {
    await this.restorePendingApprovals();
    // 校准 EMA 状态重启回灌（校准持久化批 Task 3）：llmCalibration 表由
    // PrismaService onModuleInit 的 ensureLlmCalibrationTable 先建（Nest
    // init 依赖序——approvalPending 先例同款时序）；fire-and-forget 失败
    // 仅日志不阻断启动（desktop Application 启动链同款），回灌缺席只是
    // 重启首会话校准从零收敛（下轮采样即写恢复）
    void loadCalibrationStateFromDb(this.prisma).catch((e) =>
      this.logger.warn(`校准状态回灌失败（不影响主链路）: ${String(e)}`),
    );
  }

  /** 会话工具权限模式（full=静默放行 write）；未设置缺省 default */
  /** 会话当前权限模式（session/accessMode 查询面；未设缺省 default） */
  getAccessMode(sessionId: number): AccessMode {
    return this.permissions.get(sessionId);
  }

  setAccessMode(sessionId: number, mode: AccessMode): void {
    this.permissions.set(sessionId, mode);
  }

  /** chat 面 checkpointer 解析（resumeTurn 远程化批 Task 1）：desktop
   *  streamAndPersist :2505 getCheckpointSaver() 直注同款——server 侧增
   *  运行时在座守卫（desktop 无此分叉，差异披露 task-1-report）：graph 域
   *  运行时未装（graphExecutorRuntime 未安装即抛——测试直构 runner 等 chat
   *  独立形态）注 undefined，runChatStream 缺席路径零变化；ABI 降级由
   *  checkpoint-store 内部 sticky 降级 undefined 同承接。warn 一次防刷屏 */
  private chatCheckpointerWarned = false;

  /** 四刀迁出后的薄委托（loadFallbackModel 在 chat-stream-orchestrator；测试直调此面） */
  private loadFallbackModel(
    modelRow: { fallbackModelId: number | null },
    userId: number,
    upperLayers: Array<
      { temperature?: number; topP?: number; maxTokens?: number } | undefined
    >,
  ) {
    return loadFallbackModel(modelRow, userId, upperLayers, this.streamDeps());
  }

  private resolveChatCheckpointer(): SqliteSaver | undefined {
    try {
      return getCheckpointSaver();
    } catch (e) {
      if (!this.chatCheckpointerWarned) {
        this.chatCheckpointerWarned = true;
        this.logger.warn(
          `chat checkpoint 面未接（graph executor 运行时未装配——恢复面停用）: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
      return undefined;
    }
  }

  /**
   * 本流的过界登记（ST4，按中止控制器——一次发送从头到尾同一个）：在册 =
   * 已向控制端推过 round-end、此后还没有终态下发。终态一经下发即清登记（见
   * turnEmitter），所以同一次发送里不会出现第二个补推的终态；本流在过界之后
   * 抛错逃逸或被「停止」时据此补推终态（closeCrossedSend / emitHeldFinish），
   * 扣下 finish 后编排器异常逃逸的兜底（closeHeldTurn）推完终态同样清它
   */
  private readonly crossings = new WeakSet<AbortController>();

  /**
   * 调用方自己必发终态的入口登记（终审修复波 B1，裁定 P-8；与 crossings 同键
   * 但不并进去——crossings 在终态一经下发即清，本登记跟控制器走、不随终态
   * 清除）：审批恢复续跑经 deps.run 进 run，流拒绝时调用方
   * （resumeRestoredApproval）必发 APPROVAL_RESUME_FAILED——它是这条入口唯一的
   * 失败提示（不经 SessionService、没有 session.error；压掉它等于失败静默）。
   * 登记过的流不补推 quiet error——过界之后抛错逃逸的补推（closeCrossedSend）
   * 与扣下 finish 之后编排器异常逃逸的兜底（closeHeldTurn）同判：补推就是
   * 两个终态（ST1）。被「停止」的 finish 补推（emitHeldFinish）不看标记——
   * 那条终态调用方不发
   */
  private readonly callerTerminals = new WeakSet<AbortController>();

  /** 入口登记（run 创建中止控制器之后调用）：只有带标记的入口登记 */
  private noteCallerTerminal(
    abort: AbortController,
    entry: { failureTerminal?: 'caller' } | undefined,
  ): void {
    if (entry?.failureTerminal === 'caller') {
      this.callerTerminals.add(abort);
    }
  }

  /** 过界（ST3）：登记本流已过界并推 round-end——一次发送里的一轮到头了、
   *  后面还有轮次；同一流再次过界时登记已在（WeakSet，add 幂等） */
  private emitRoundEnd(
    abort: AbortController,
    onChunk: OnChunk | undefined,
    reason: RoundEndReason,
  ): void {
    this.crossings.add(abort);
    onChunk?.({ type: 'round-end', reason });
  }

  /**
   * 过界之后本流抛错逃逸（ST4 b：续跑轮的预检段——装配 / 模型构造抛错）：没
   * 登记过界就什么都不发（首轮就抛错的形态不变——发起端由 session.error 收
   * 尾）；登记过则清登记并补推一条带 quiet 的终态 error，再由调用方上抛——
   * 没发起这次发送的控制端（其它在线控制端）也能收尾；发起端同时收到 chunk
   * 与 session.error，quiet 让它只弹一次（ST-R4）。例外（终审修复波 B1，
   * 裁定 P-8）：带「调用方自己必发终态」标记的入口（审批恢复续跑，见
   * callerTerminals）只清登记、不补推——调用方在流拒绝时必发
   * APPROVAL_RESUME_FAILED，补推就是两个终态；登记照清，所以同一次发送
   * 里也不会再有第二个补推的终态。没过界的失败不经这里——扣下 finish 之后
   * 编排器异常逃逸的兜底见 closeHeldTurn（对标记同判）
   */
  private closeCrossedSend(
    abort: AbortController,
    onChunk: OnChunk | undefined,
    error: unknown,
  ): void {
    if (!this.crossings.delete(abort)) return;
    if (this.callerTerminals.has(abort)) return;
    onChunk?.(quietErrorChunk(error));
  }

  /**
   * 续跑意图已登记而续跑没有发生（评估后的收尾窗口里、或下一轮起跑前被
   * 「停止」——不空跑下一轮）：编排器按 ST3 扣下的那一轮 finish 由这里补推
   * 收场，控制端收到的终态仍恰一个；终态一经下发，本流的过界登记作废。调用
   * 方只在 runTurn 交回的 finishHeld 为真时调——「这一轮的 finish 确实没有发
   * 出去」是事实判断：信号在评估之后、发射之前就已置位的轮次 finish 已照发，
   * 再补推就是第二个终态
   */
  private emitHeldFinish(
    abort: AbortController,
    onChunk: OnChunk | undefined,
  ): void {
    this.crossings.delete(abort);
    onChunk?.({ type: 'finish' });
  }

  /**
   * 回合发射口（ST，按序判定）：① chunk 出口缺席的静默轮（CH15 首步溢出恢复
   * 用的压缩轮）什么都不发；② Stop 评估要求续跑、且发射时未被「停止」的那一
   * 轮不发 finish（ST3——回合包装层在该轮返回之后推 round-end(continuation)，
   * 续跑轮末尾才是这次发送的终态）；③ 将要发出的终态先清掉本流的过界登记
   * （ST4——终态一经下发，过界标记作废）；④ 其余照发。桌面在 ① 与 ② 之间
   * 另有「发送前自动压缩的摘要轮不发自己的终态」一步（ST2）——无头端没有那
   * 一段。首步溢出暂挂轮的 stop() / fail()、手动压缩与被拦截的发送都不带上述
   * 标记，发射方式不变（ST5）。扣下 finish 时在 held 里登记——回合包装层据此
   * （而不是从「评估要求续跑」推断）决定续跑没有发生时要不要补推 finish
   */
  private turnEmitter(
    abort: AbortController,
    options: ChatRunnerRunOptions,
    continuing: () => boolean,
  ): TurnEmitter {
    const held = { finish: false };
    const emit = (chunk: ChatStreamChunk): void => {
      if (!options.onChunk) return;
      const terminal = chunk.type === 'finish' || chunk.type === 'error';
      if (chunk.type === 'finish' && !abort.signal.aborted && continuing()) {
        held.finish = true;
        return;
      }
      if (terminal) this.crossings.delete(abort);
      options.onChunk(chunk);
    };
    return { emit, held };
  }

  /**
   * 回合编排包装（HK 批 3：桌面 chat.service 回合包装层的无头同构，裁定 R11 /
   * R12 / R59）：每轮交 runTurn；Stop 评估由编排器在推 finish 之前回调——评估
   * 期间「停止」可中断评估。一次发送一次终态（ST3 / ST4）：评估要求续跑的
   * 那一轮不推自己的 finish（发射口扣下，见 turnEmitter），该轮返回之后、
   * 下一轮起跑之前推 round-end(continuation) 过界——控制端在整段发送里保持
   * 发送态，终态只在最后一轮；续跑意图登记后收尾窗口里 / 下一轮起跑前被
   * 「停止」的那一轮由这里补推 finish 收场，过界之后本流抛错逃逸则补推带
   * quiet 的终态 error 再上抛。补推按 runTurn 交回的事实（finishHeld：这一轮
   * 的 finish 确实被扣下）判断，不从「评估要求续跑」推断——信号在评估之后、
   * 发射之前就已置位的轮次 finish 已照发，不补推。续跑 = 全新一轮
   * （turnKind=stopHook），指令以合成 user 轮交付；恢复参数不沿用（R2）、请求
   * 级上下文沿用（R57）。中止轮 / 错误终态轮不评估。hook 门面未装配（测试
   * 直构）时等价于改动前的单轮委托。返回首轮的回合结局（续跑轮不覆盖）；
   * 返回 undefined 只在编排器替身不交回结局的测试里。首步溢出的暂挂只对用户
   * 发送回合的首轮置真（CH15）：续跑轮与其余种类（重新生成 / 编辑重发 /
   * 中断恢复）不暂挂，重跑一轮也按重新生成走——每次用户发送至多恢复一次。
   * 压缩摘要轮不经这里的回合包装（CH9 起直接走 runTurn，见 summaryTurn——
   * 不评估 Stop、不续跑，中止槽位由压缩轮自己持有）
   */
  private async streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    resume?: { threadId: string; turnKey: string },
    turnKind: TurnKind = 'send',
    requestSystem?: string,
  ): Promise<TurnResult | undefined> {
    let kind = turnKind;
    let resumeArg = resume;
    let trailing: string | undefined;
    /** 首轮的回合结局 */
    let first: TurnResult | undefined;
    /** 上一轮的 finish 确被扣下（runTurn 交回的事实）：续跑没有发生时据此补推 */
    let heldFinish = false;
    // ST4 (b)：过界之后本流抛错逃逸（续跑轮的预检段——装配 / 模型构造）——补推
    // 一条带 quiet 的终态 error 再原样上抛；没过界（首轮就抛错）则什么都不发。
    // 抛错的这一轮若有被扣下未补的 finish，已由 runTurn 的 catch 兜底
    // （closeHeldTurn）——兜底推完终态即清过界登记，这里不会再补推第二个
    try {
      for (let continuations = 0; ; continuations += 1) {
        const stop = this.hooks
          ? {
              before: await this.hooks.lastAssistantId(sessionId),
              limitReached: continuations >= STOP_HOOK_MAX_CONTINUATIONS,
              stopHookActive: kind === 'stopHook',
            }
          : undefined;
        // 续跑轮起跑前已被「停止」：不空跑一轮（首轮不适用——首轮之前没有任何
        // 终态 chunk 可收场，必须照常进 runTurn）；上一轮的 finish 确被扣下时
        // 补推 finish 收场（ST4 a）。生产里走到这里时 heldFinish 恒为真：上一轮
        // 的 finish 若没被扣下（发射时信号已中止——照发），包装层在上一轮的收尾
        // 处就已返回，到不了续跑轮；所以可达的情形只有一种——过界之后、「停止」
        // 落在 round-end 到这次检查之间（lastAssistantId 的 DB 读窗口）。
        // heldFinish 守卫只为不经发射口推 finish 的编排器替身留着。检查排在
        // lastAssistantId 的 DB 读之后（桌面同序——读窗口里落下的「停止」也不空跑）
        if (continuations > 0 && abort.signal.aborted) {
          if (heldFinish) this.emitHeldFinish(abort, options.onChunk);
          this.releaseAbort(sessionId, abort);
          return first;
        }
        const turn = await this.runTurn(sessionId, userId, abort, options, {
          kind,
          trailingUserTurn: trailing,
          resume: resumeArg,
          requestSystem,
          // 首步溢出的自动恢复只对用户发送的回合（CH15）
          overflowHold: continuations === 0 && kind === 'send',
          stop,
        });
        first ??= turn.result;
        if (turn.continuation === undefined || abort.signal.aborted) {
          // 续跑意图已登记（注册留给续跑轮）而评估后的收尾窗口内被「停止」：
          // 不续跑——这一轮的 finish 确被扣下才补推（ST3：照发一次、没有过界；
          // 信号在发射之前就已置位的轮次 finish 已照发，不补推）；释放本流注册
          // （身份守卫，不动并发流）
          if (turn.finishHeld) this.emitHeldFinish(abort, options.onChunk);
          this.releaseAbort(sessionId, abort);
          return first;
        }
        // 续跑 = 全新一轮（R2）：恢复参数不沿用；请求级上下文沿用（R57）；过界
        // 在下一轮起跑之前（ST3）；这一轮扣下的 finish 记给下一轮的顶部
        this.emitRoundEnd(abort, options.onChunk, 'continuation');
        heldFinish = turn.finishHeld;
        kind = 'stopHook';
        resumeArg = undefined;
        trailing = turn.continuation;
      }
    } catch (error) {
      this.closeCrossedSend(abort, options.onChunk, error);
      throw error;
    }
  }

  /** Stop 评估（编排器在 finish 之前回调，裁定 R59）：窗口内重注册中止控制器——
   *  「停止」可中断评估；槽位已被并发流接管（里面是别的流的控制器——裁定 R69：
   *  槽位空不算被接管）则放弃评估；不续跑或已中止即释放（只释放本流注册的） */
  private async evaluateStop(
    sessionId: number,
    abort: AbortController,
    input: StopEvaluation,
    onContinue: (continuation: string) => void,
  ): Promise<void> {
    const hooks = this.hooks;
    if (!hooks) {
      return;
    }
    const holder = this.aborts.get(sessionId);
    if (holder !== undefined && holder !== abort) {
      this.logger.warn(
        `chat Stop 评估跳过：会话 ${sessionId} 的中止注册已被并发流接管`,
      );
      return;
    }
    this.aborts.set(sessionId, abort);
    let continuing = false;
    try {
      const stop = await hooks.stop({
        sessionId,
        before: input.before,
        stopHookActive: input.stopHookActive,
        permissionMode: this.hookPermissionMode(sessionId),
        signal: abort.signal,
      });
      // 评估期间被「停止」：不续跑
      if (!stop || abort.signal.aborted) {
        return;
      }
      if (input.limitReached) {
        hooks.systemMessage(STOP_HOOK_LIMIT_MESSAGE, sessionId);
        return;
      }
      onContinue(stop.continuation);
      continuing = true;
    } finally {
      if (!continuing || abort.signal.aborted) {
        this.releaseAbort(sessionId, abort);
      }
    }
  }

  /** 只释放本流注册的中止控制器（不动并发流重新注册的那个；裁定 R85） */
  private releaseAbort(sessionId: number, abort: AbortController): void {
    if (this.aborts.get(sessionId) === abort) {
      this.aborts.delete(sessionId);
    }
  }

  /** hook 载荷的权限档位（单源 hookPermissionModeOf——组装面同款） */
  private hookPermissionMode(sessionId: number): HookPermissionMode {
    return hookPermissionModeOf(this.permissions, sessionId);
  }

  /** hook 要求终止回合（continue:false）：中止本流并提示用户（桌面 abortTurnByHook
   *  同构） */
  private abortTurnByHook(sessionId: number, reason: string): void {
    this.aborts.get(sessionId)?.abort();
    this.hooks?.systemMessage(reason, sessionId);
  }

  /**
   * 单轮编排（HK 批 3：桌面 runTurn 无头同构）：SessionStart / 常驻上下文 →
   * 编排器 streamAndPersist → 返回 Stop 续跑指令（评估由编排器在 finish 之前
   * 回调；不评估 / 不续跑为 undefined）、本轮结局（编排器的返回值——result
   * 为 undefined 只出现在编排器替身不交回结局的测试里）与本轮 finish 确被
   * 扣下的事实（finishHeld）。编排器的 chunk 出口是包过一层的 turnEmitter
   * （ST 判定）：静默轮什么都不发，将续跑的轮次不发 finish——终态由回合包装
   * 层按事实收口（过界 + 按 finishHeld 补推）；编排器在 finish 被扣下之后异常
   * 逃逸（生产不可达）由 catch 兜底补推带 quiet 的终态 error（见 closeHeldTurn，
   * 失败终态归调用方的入口除外）。压缩摘要轮用 summary 视图的快路径（带摘要
   * 请求，CH9）
   */
  private async runTurn(
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    request: TurnRequest,
  ): Promise<{
    continuation: string | undefined;
    result: TurnResult | undefined;
    /** 本轮的 finish 按 ST3 扣下了、确实没有发出去——回合包装层据此补推 */
    finishHeld: boolean;
  }> {
    // HK：会话常驻上下文（SessionStart 的 additionalContext）并入请求级上下文；
    // 压缩轮不带；Stop 续跑轮沿用既有常驻（不再触发 SessionStart）；信号已中止
    // （如 UserPromptSubmit 评估中被停止）不评估——视同未触发
    const resident =
      !this.hooks || request.kind === 'compact' || abort.signal.aborted
        ? undefined
        : request.kind === 'stopHook'
          ? this.hooks.residentContext(sessionId)
          : await this.hooks.onTurnStart({
              sessionId,
              turnKind: request.kind,
              permissionMode: this.hookPermissionMode(sessionId),
              signal: abort.signal,
            });
    // 请求级上下文 = UserPromptSubmit 的 additionalContext 在前、SessionStart 常驻
    // 上下文在后（spec §5.8）——编排器把它注在最后一条 user 消息尾部（R103）
    const requestContext = joinContextParts(request.requestSystem, resident);
    let continuation: string | undefined;
    const stop = request.stop;
    // 发射口（ST 判定，见 turnEmitter）：Stop 评估要求续跑（continuation 有值）
    // 且发射时未被「停止」的轮次不发 finish——扣下的事实经 held 交回给回合包装
    // 层；首步溢出暂挂轮的 stop() / fail() 也经这里。扣下只发生在编排器 finally
    // 的最后一条语句（推终态 chunk）——其后只有 return，所以生产里 finish 一旦
    // 扣下，本函数只会 resolve、交回 finishHeld；编排器在那之后异常逃逸（生产
    // 不可达）由 catch 兜底（closeHeldTurn），不变量不依赖这一点
    const emitter = this.turnEmitter(
      abort,
      options,
      () => continuation !== undefined,
    );
    return streamAndPersist(
      sessionId,
      userId,
      abort,
      { ...options, onChunk: emitter.emit },
      request.resume,
      {
        ...this.streamDeps(),
        // 首步溢出暂挂（CH15）：只有用户发送回合的首轮置真（回合包装给定）
        overflowHold: request.overflowHold,
        onStreamEnd: (id) => {
          // 将评估 Stop 的轮次：中止注册留到评估之后再释放——评估期间「停止」须
          // 可达（R69；注册在 evaluateStop 的 finally 或包装层收尾处按身份守卫释放）。
          // 压缩轮同样不在此释放：编排器收尾之后还有回合留痕 turnEnd / 删 thread /
          // 推终态 chunk 等真实 I/O，摘要轮返回后才是结算（失败回滚删行）——槽位
          // 从注册到结算结束由本流持有，窗口里并发流进不来（结算期的释放归调用方
          // 的 finally：手动压缩是 compact()，首步溢出的恢复是恢复段的 finally）。
          // 首步溢出的暂挂轮在生产装配下同样带 Stop 评估、未中止，不在此释放——
          // 真正释放点是回合包装末尾，恢复段头一句重新持有。不评估 Stop 的非压缩轮
          // 与信号已中止的非压缩轮照常在此释放
          if (request.kind !== 'compact' && (!stop || abort.signal.aborted)) {
            this.releaseAbort(id, abort);
          }
        },
        // HK（R59）：正常完成的回合在推 finish 之前回调 Stop 评估
        evaluateStop: stop
          ? () =>
              this.evaluateStop(sessionId, abort, stop, (text) => {
                continuation = text;
              })
          : undefined,
      },
      request.kind,
      {
        requestSystem: requestContext,
        trailingUserTurn: request.trailingUserTurn,
        // 压缩摘要轮：summary 视图带摘要请求（CH9）——history 是一条 user 消息、
        // system 固定为摘要提示词；其余回合为现状
        view: request.kind === 'compact' ? 'summary' : 'model',
        summaryInput: request.summaryInput,
      },
    )
      .then((result) => ({
        continuation,
        result,
        finishHeld: emitter.held.finish,
      }))
      .catch(async (error: unknown) => {
        // TR：编排器收尾面之外的异常逃逸（预检段抛错）——未收尾回合补记
        // interrupted 后原样上抛（门面自吞错，不改既有错误传播）
        await this.transcripts?.turnInterrupted(
          sessionId,
          error instanceof Error ? error.message : String(error),
        );
        this.closeHeldTurn(abort, options.onChunk, emitter.held, error);
        throw error;
      });
  }

  /**
   * 扣下 finish 之后编排器异常逃逸的兜底（ST4，桌面 chat.service 同名同义）：
   * 被扣的 finish 已不会有人补——回合包装层的 catch 只对已登记的过界动手，
   * 首轮走到这里时还没发过 round-end——不补就是零终态。生产不可达（编排器
   * 推完终态 chunk 之后只剩 return），但「过界之后一定有终态」的不变量不依赖
   * 这一点：扣留在册就补推一条带 quiet 的终态 error 并复位扣留登记；终态一经
   * 下发，本流的过界登记作废（上一轮已过界的续跑轮走到这里时，包装层的 catch
   * 不再补推第二个）。本流的失败终态归调用方（callerTerminals 在册）则什么都
   * 不发——调用方必发自己的那条（审批恢复续跑的 APPROVAL_RESUME_FAILED），与
   * 过界之后抛错逃逸的补推同判（closeCrossedSend）。没扣下也不发——形态不变
   */
  private closeHeldTurn(
    abort: AbortController,
    onChunk: OnChunk | undefined,
    held: { finish: boolean },
    error: unknown,
  ): void {
    if (!held.finish || this.callerTerminals.has(abort)) return;
    held.finish = false;
    this.crossings.delete(abort);
    onChunk?.(quietErrorChunk(error));
  }

  /** 四刀（OM-S4e）依赖面：组装/工具集/落库回调 + aborts/approvals 运行态窄面。
   *  onStreamEnd 不在此提供（M2 修复轮）：完整依赖面只能在 runTurn 里由显式的
   *  身份守卫版本补齐——无条件删注册与 R85/R98 相悖 */
  private streamDeps(): Omit<ChatStreamDeps, 'onStreamEnd'> {
    return {
      prisma: this.prisma,
      logger: this.logger,
      modelFactory: this.deps.modelFactory,
      config: () => this.config(),
      assembleContext: (sessionId, userId, view, summaryInput) =>
        this.assembleContext(sessionId, userId, true, view, summaryInput),
      collectToolDefinitions: (ctx) => this.collectToolDefinitions(ctx),
      // TR 挂账清偿批 2：回合留痕取落库行 id——编排器按「行对象」经
      // messageIdOf 取 id（mirror 同形），适配层把 appendMessage 返回的
      // 新建行 id 装箱为行形
      appendMessage: async (params) => ({
        id: await this.appendMessage(params),
      }),
      resolveChatCheckpointer: () => this.resolveChatCheckpointer(),
      voidApprovals: (sessionId) => this.approvals.voidAll(sessionId),
      // TR：回合起止钩子（门面缺席 = 测试直构，记录面零介入）
      ...(this.transcripts ? { transcript: this.transcripts.turnHooks() } : {}),
    };
  }

  /** 采样参数经构造注入（终审 T9c 口径：不随请求下发模型） */

  /**
   * 上下文组装（mirror assembleContext 无头版）：会话/模型/助手 → 参数
   * 合并 → 压缩态过滤历史（+时间行注入；view=summary 时不过滤、system 不带
   * 摘要）→ agent/模式/技能 → system。view 缺省 model；压缩摘要轮由 runTurn
   * 闭包带入 summary + 摘要请求（CH1 / CH9），压缩前置段带 summary 不带请求
   * （读原始行算计划）——只有这一种调用形状的返回类型收窄为
   * ChatCompactionAssembly（原始行必在场），前置段据此不设兜底
   */
  private assembleContext(
    sessionId: number,
    userId: number,
    streaming: boolean | undefined,
    view: 'summary',
  ): Promise<ChatCompactionAssembly>;
  /** 其它形状（视图与摘要请求随变量透传）：原始行不在场 */
  private assembleContext(
    sessionId: number,
    userId: number,
    streaming?: boolean,
    view?: ChatContextView,
    summaryInput?: SummaryRequestInput,
  ): Promise<AssembledContext>;
  private assembleContext(
    sessionId: number,
    userId: number,
    streaming = false,
    view: ChatContextView = 'model',
    summaryInput?: SummaryRequestInput,
  ): Promise<AssembledContext> {
    return assembleChatContext(
      sessionId,
      userId,
      this.assemblyDeps(streaming),
      view,
      summaryInput,
    );
  }

  /** 首刀（OM-S4b）依赖面：回调倒置——迁出模块经此窄面访问服务运行态。
   *  streaming = 聊天流（true 时才提供工具 hook 端口装配）；用量拆解 / 标题 /
   *  润色等旁路面与无人值守链路不走 hook（端口缺席，判定链零变化） */
  private assemblyDeps(streaming: boolean): ChatContextAssemblyDeps {
    const hooks = this.hooks;
    return {
      prisma: this.prisma,
      config: () => this.config(),
      skillsDir: () => this.skillsDir(),
      trashRoot: () => this.trashRoot(),
      permissions: this.permissions,
      approvals: this.approvals,
      lastUserMessageId: (sessionId) =>
        lastUserMessageIdOf(sessionId, { prisma: this.prisma }),
      runFollowupContext: (sessionId, userId) =>
        chatRunFollowupContext(sessionId, userId, this.auxDeps()),
      // HK 批 3：工具 hook 端口——仅聊天流且门面已装配时提供
      ...(streaming && hooks
        ? {
            toolHooksFor: (input: ToolHooksInput) =>
              hooks.toolHooksFor({
                sessionId: input.sessionId,
                cwd: input.cwd,
                permissionMode: input.permissionMode,
                abortTurn: (reason: string) =>
                  this.abortTurnByHook(input.sessionId, reason),
              }),
          }
        : {}),
    };
  }

  private collectToolDefinitions(ctx: AssembledContext): ToolDefinition[] {
    return collectChatToolDefinitions(ctx, {
      prisma: this.prisma,
      logger: this.logger,
      skillsDir: () => this.skillsDir(),
    });
  }

  /** 追加消息并刷新会话时间戳（mirror SessionRepository.appendMessage 同构）；
   *  返回新建消息行的 id（回合留痕 turn_end.assistantMessageId 用） */
  private async appendMessage(message: {
    sessionId: number;
    role: 'user' | 'assistant';
    blocks: string;
    modelId?: number;
    assistantId?: number;
    error?: string;
    durationMs?: number;
  }): Promise<number | undefined> {
    const row = await this.prisma.messageRecord.create({
      data: {
        sessionId: message.sessionId,
        role: message.role,
        blocks: message.blocks,
        modelId: message.modelId,
        assistantId: message.assistantId,
        error: message.error,
        durationMs: message.durationMs,
      },
    });
    await this.prisma.sessionRecord.update({
      where: { id: message.sessionId },
      data: { lastMessageAt: new Date(), updatedAt: new Date() },
    });
    // TR：会话记录投影（fire-and-forget，投影器自吞错）——文件已在才追加
    void this.transcripts?.touch(message.sessionId);
    return row.id;
  }

  /** 数据根就绪（技能/回收目录懒建；失败只影响对应工具的落盘，不挡 run） */
  ensureDataRoot(): void {
    try {
      fs.mkdirSync(this.skillsDir(), { recursive: true });
      fs.mkdirSync(this.trashRoot(), { recursive: true });
    } catch (e) {
      this.logger.warn(
        `数据根目录创建失败: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
