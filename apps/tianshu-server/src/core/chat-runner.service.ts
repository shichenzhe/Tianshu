/**
 * 会话编排服务（自 mirror electron/domains/ai/chat/chat.service.ts 的
 * send/sendRound/streamAndPersist/assembleContext/resolveAgentOptions/
 * collectToolDefinitions 链路移植为无头版，DB 读写走本仓 Prisma
 * SessionRecord/MessageRecord）。
 * RC-T5：chat 纯逻辑（blocks/截断/参数合并/错误分类/时间行/场景 prompt/
 * runChatStream/consumeAgentStream）改经 @tianshu/core 包消费，本地副本已删
 * （context-usage/expert-catalog/skill-prompt 保留，见同目录）；本文件迁自
 * src/core/chat/ 并持有 runChatStream 薄包装（固定注入 toLangChainTools）。
 *
 * 无头端裁剪（详见 README 来源表）：
 * - 自动压缩（T32 autoCompact/compactRound/handover-summary）不移植——
 *   超窗兜底仍由 truncateHistory 硬截；压缩态**读取**（compactedUpToId/
 *   summary 过滤 + system 摘要段注入）保留，桌面端写入的压缩态可正确消费
 * - 标题自动生成 /
 *   专家目录与专家团（recommend_expert/dispatch）/ 项目上下文
 *   prompt（project-prompt）/ 监控埋点（recordLlmCall/recordToolCall）不移植
 * - 个性化 prompt 注入 PL-1 起移植：读侧 src/core/personalization.ts（option
 *   现查+异常回退默认），system 组装经 buildPersonalizedSystem 包裹
 *   modeSystem（persona 前置+行为段后置）；无头端 Profile 初始为空 =
 *   mirror 未配置时行为一致
 * - toolPermission 工作空间工具记忆表已移植（审批记忆批）：approve
 *   remember 写入 + isToolAllowed 查表免审；记忆查看/撤销端点不透出
 *   （远端记忆管理留桌面安全中心）
 * - 审批裁定（T7 起）：default 模式需审批操作经 tool-gate
 *   autoDenyApprovals 门自动拒绝（denied chunk + config 放行文案，不挂起）；
 *   auto-approve 模式等价 mirror full 模式静默放行；manual 模式挂起等
 *   session/approve 端点的远程应答（超时自动 deny，移动端 spec §4.3）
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
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import type { AutomationRun } from '@prisma/client';
// 值导入（非 import type）：Nest DI 按 emitDecoratorMetadata 解析构造参数，
// type-only 导入会退化为 Function 导致 ChatCoreModule 装配失败
import { openSecret } from 'src/commons/security/secret-field';
import { PrismaService } from 'src/commons/database/prisma.service';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
// 纯逻辑实现自 @tianshu/core 包消费（RC-T5 接入，mirror 为准——原
// src/core/chat/ 本地副本已删）；块类型契约在 @tianshu/protocol
import {
  buildPersonalizedSystem,
  buildRunFollowupContext,
  buildScenarioSystem,
  effectiveContextWindow as effectiveContextWindowOf,
  countTextTokens,
  estimateMessageTokens,
  estimateReserveTokens,
  isRememberedPermission,
  truncateHistory,
  trimHistoryToolOutputs,
  mergeParams,
  runChatStream as runChatStreamCore,
  runOwnerOf,
  serializeBlocks,
  type ChatStreamOptions as ChatStreamOptionsCore,
  type ChatStreamResult,
  withTimeBlock,
  recordLlmCall,
  recordToolCall,
  usageFromBlocks,
  requestBaselineTokens,
  recordUsageSample,
  modelFamilyKey,
  calibrationRatio,
  modelSupportsTools,
} from '@tianshu/core';
import type {
  AutomationRunDetail,
  ChatStreamChunk,
  MessageBlock,
  ResumableTurnInfo,
  RestoredApprovalItem,
} from '@tianshu/protocol';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import {
  loadCalibrationStateFromDb,
  saveCalibrationState,
  usagePairingInput,
} from './calibration-store';
import { buildSystemPrompt, type SkillSummary } from './skill-prompt';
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
import { loadSkills, type SkillInfo } from './tools/skill-loader';
import { makeReadSkillTool } from './tools/read-skill';
import { makeCreateSkillTool } from './tools/create-skill';
import { makePlanTools, PLAN_TOOL_NAMES } from './tools/plan-tools';
import { makeWebTools } from './tools/web-tools';
import { makeRunCommandTool } from './tools/command-tool';
import { FILE_TOOLS } from './tools/file-tools';
import { BROWSER_BRIDGE_TOOLS } from './tools/bridge/browser-bridge-tools';
import { makeLibrarySearchTool } from './library/library-tools';
import { makeHistorySearchTool } from './tools/history-search-tool';
import { normalizeWorkspacePath } from './tools/workspace-path';
import type { ToolDefinition } from './tools/tool-definition';
import { WORKFLOW_TOOL_NAMES } from './tools/workflow-tools';
import { DISPLAY_TOOL_NAMES } from './tools/display-tools';
// 工具实例经零依赖 toolbox 取用——chat-runner 顶部直接 import registry
// 会补全既有静态环②（见 workflow-toolbox 头注释），registry 不在此引
import { getWorkflowToolbox } from './tools/workflow-toolbox';
import type { AgentStreamOptions } from './tools/tool-gate';
import { toLangChainTools } from './tools/langchain-tool-adapter';
import { ApprovalCoordinator, approvalResumeDirective } from './tools/approval';
import { createPrismaApprovalStore } from './tools/approval-store';
import { PermissionStore, type AccessMode } from './tools/permission-mode';
import { loadPersonalization } from './personalization';
import type { ChatAccessMode } from '../commons/config/tianshu-config.entity';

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

/** ImageBlock mime 按扩展名（mirror workspace-files IMAGE_MIME 同口径） */
const IMAGE_MIME_OF: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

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

/** 图片回喂读取上限 10MB（mirror workspace-files IMAGE_READ_LIMIT 同口径） */
const IMAGE_READ_LIMIT = 10 * 1024 * 1024;

/**
 * imagePath（数据根相对）→ dataUrl：历史 ImageBlock 模型回喂读取通道
 * （mirror workspace-files.readImageAsDataUrl 纯 Node 同构）。越出数据根
 * （防 ../ 穿越）、未收录格式、超 10MB、读失败一律返回 null（core 侧
 * 降级占位文本，不抛错）。root 由调用方传 config().dataRoot——与
 * files.service uploadImage 落盘同口径（config tianshu.dataRoot 经
 * TIANSHU_DATA_ROOT 可覆盖）读写闭环
 */
async function readImageAsDataUrl(
  root: string,
  imagePath: string,
): Promise<string | null> {
  const abs = path.resolve(path.resolve(root), imagePath);
  if (!abs.startsWith(path.resolve(root) + path.sep)) {
    return null;
  }
  const mime = IMAGE_MIME_OF[path.extname(abs).toLowerCase()];
  if (!mime) {
    return null;
  }
  try {
    const stat = await fs.promises.stat(abs);
    if (!stat.isFile() || stat.size > IMAGE_READ_LIMIT) {
      return null;
    }
    const buf = await fs.promises.readFile(abs);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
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

/** Nest 注入 token（缺席时构造缺省依赖，直连单测无需装配） */
export const CHAT_RUNNER_DEPS = Symbol('CHAT_RUNNER_DEPS');

/**
 * 流式执行入参/出参契约：定义在 @tianshu/core（RC-T4 剥出入包、RC-T5
 * server 接入）；此处按 server 域真身收窄泛型（toolDefinitions=ToolDefinition、
 * agent=AgentStreamOptions）并隐藏 toTools 注入点——适配器由下方包装层固定
 * 注入，既有调用方（streamAndPersist/run-chat-stream.spec 假模型直测）签名
 * 不变（mirror chat.service 同构先例）
 */
export type ChatStreamOptions = Omit<
  ChatStreamOptionsCore<ToolDefinition, AgentStreamOptions>,
  'toTools'
>;

export type { ChatStreamResult };

/**
 * 流式执行核心薄包装（实现已入 @tianshu/core）：固定注入 toLangChainTools
 * ——工具适配依赖 tool-gate 的 runToolCall 安全门/审批/审计链与 zod（server
 * 域闭包不入包，经参数注入）；行为与接入前本地副本逐行等价
 */
export async function runChatStream(
  options: ChatStreamOptions,
): Promise<ChatStreamResult> {
  return runChatStreamCore({
    ...options,
    toTools: toLangChainTools,
  });
}

/** P3 计划模式指令段（设计 spec §4 逐字；原 run-chat-stream.ts 副本迁入） */
const PLAN_MODE_INSTRUCTION =
  '当前处于计划模式：请先分析任务并输出完整可执行的计划（步骤/涉及文件/命令），在我明确确认之前不要调用任何工具执行操作。';

/**
 * /compact 摘要指令（A9 批自 mirror chat.service.ts COMPACT_DIRECTIVE 移植，
 * 逐字对齐——两仓模型可见指令同源；压缩轮即以该指令走一次普通 send
 * 轮，末条 assistant 文本回填 summary/compactedUpToId）
 */
const COMPACT_DIRECTIVE =
  '请把以上对话压缩为一份简洁的上下文摘要,供后续对话直接引用:保留关键事实、已做的决定、未决事项、重要的文件路径/引用与代码要点,关键事项的发生日期与路径保留原样(供 search_history 检索回捞),舍弃寒暄与过程细节。直接输出摘要正文,不要任何前言。';

/** 润色补全指令（A9 批自 mirror chat.service.ts STYLE_PROMPTS 移植；给模型
 *  看，不进 i18n；未知 style 回退 professional 与桌面缺省口径一致） */
const STYLE_PROMPTS: Record<string, string> = {
  professional:
    '请将以下文本改写得更专业、正式，保留原意与结构，直接输出改写结果：',
  concise: '请将以下文本精简压缩，保留关键信息，直接输出精简结果：',
  'translate-en': '请将以下中文文本翻译成英文，直接输出译文：',
};

/** assistant blocks JSON → 纯文本（text 块拼接；解析失败返回空串——
 *  mirror chat.service extractAssistantText 无头版，compact 摘要回填用） */
function extractAssistantText(blocksJson: string): string {
  try {
    const blocks = JSON.parse(blocksJson) as Array<{
      type: string;
      text?: string;
    }>;
    return blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n');
  } catch {
    return '';
  }
}

/** LangChain AIMessage.content → 纯文本（string 直取；content block 数组拼
 *  text 块——mirror ai-content.ts aiMessageContentToText 无头版，polish 用） */
function aiMessageContentToText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === 'object' &&
        part !== null &&
        (part as { type?: unknown }).type === 'text'
          ? // text 块契约 text:string——单跳原语面收窄（运行时 String 语义
            // 零变化，no-base-to-string 清偿）
            String((part as { text?: string | number | boolean }).text ?? '')
          : '',
      )
      .join('');
  }
  // 非 string/数组余面（nullish→''、原始值按 String 语义）：unknown 单跳
  // 原语面收窄（局部显式标注收口），运行时 String 语义零变化
  const primitive = content as string | number | boolean | null | undefined;
  return String(primitive ?? '');
}

/** run 行转共享摘要输入；轨迹解析与裁剪只由 core 构建器负责。 */
function runFollowupDetail(
  row: AutomationRun,
  taskName: string,
): AutomationRunDetail {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName,
    graphId: row.graphId ?? undefined,
    workspaceId: row.workspaceId ?? undefined,
    graphTrace: row.graphTrace ?? undefined,
    sessionId: row.sessionId,
    attempt: row.attempt,
    triggerType: row.triggerType as AutomationRunDetail['triggerType'],
    status: row.status as AutomationRunDetail['status'],
    durationMs: row.durationMs ?? undefined,
    promptTokens: row.promptTokens ?? undefined,
    completionTokens: row.completionTokens ?? undefined,
    error: row.error ?? undefined,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
  };
}

/**
 * 按会话模式组装 system（P3 spec R5）：ask 仅助手原文（技能清单不注入）；
 * plan 在技能组装结果之后以空行追加计划指令段；agent 现状
 */
function buildModeSystem(
  mode: 'agent' | 'ask' | 'plan',
  base: string | undefined,
  skills: SkillSummary[],
): string | undefined {
  if (mode === 'ask') {
    return base;
  }
  const withSkills = buildSystemPrompt(base, skills);
  if (mode !== 'plan') {
    return withSkills;
  }
  return withSkills
    ? `${withSkills}\n\n${PLAN_MODE_INSTRUCTION}`
    : PLAN_MODE_INSTRUCTION;
}

/** ~ 展开（config.yml dataRoot 支持 ~ 前缀） */
function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

/** 数据根解析：TIANSHU_DATA_ROOT 环境变量 > 配置值（缺省 ~/.tianshu-server） */
export function resolveDataRoot(configured: string): string {
  return process.env.TIANSHU_DATA_ROOT
    ? process.env.TIANSHU_DATA_ROOT
    : expandHome(configured);
}

/** 上下文组装结果（assembleContext 产物，streamAndPersist 消费） */
interface AssembledContext {
  /** 模型行（modelId 字符串 = 供 SDK 的模型标识；id = 落库列；
   *  fallbackModelId = 备用模型行引用，批5 fallback 消费） */
  modelRow: { id: number; modelId: string; fallbackModelId: number | null };
  /** 会话当前助手 id（落库列；请求级覆盖已写回会话行） */
  assistantId: number | null;
  /** 助手行（修复环 Round 1：fallback 备选参数的 assistant 上层来源） */
  assistantRow: {
    temperature: number | null;
    topP: number | null;
    maxTokens: number | null;
  } | null;
  providerRow: {
    type: string;
    baseUrl: string;
    apiKey?: string | null;
    extraHeaders?: string | null;
  };
  merged: ReturnType<typeof mergeParams>;
  contextWindow: number | undefined;
  history: Array<{ role: 'user' | 'assistant'; blocks: string }>;
  systemWithSummary: string | undefined;
  agent: AgentStreamOptions;
  mode: 'agent' | 'ask' | 'plan';
  skills: SkillInfo[];
  isProjectSession: boolean;
  /** 发起场景（F1 门控消费：automation/coding 带工作流工具面——mirror
   *  tool-groups filterToolsBySession 的轻量复刻位） */
  scenario: string | null;
}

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
        void this.resumeRestoredApproval(meta, approved),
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
   * AbortController 在首个 await 前注册）
   */
  async run(options: ChatRunnerRunOptions): Promise<void> {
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
      await this.autotitleIfDefault(options.sessionId, options.content);
      await this.streamAndPersist(options.sessionId, userId, abort, options);
    } catch (error) {
      // 早期失败（会话不存在/未选模型等）也要清理注册，避免映射表泄漏；
      // streamAndPersist 的 finally 已清理时此处为幂等空操作
      this.aborts.delete(options.sessionId);
      throw error;
    }
  }

  /**
   * 重新生成（mirror ChatService.regenerate 无头版）：定位目标 assistant
   * 消息（messageId 缺省=最后一条）→ 删除其自身及之后全部 → 原位重跑
   * （streamAndPersist 直接吃库内历史——不新增 user 行，与本地语义一致：
   * 删除保留边界(含)之后全部，重跑其前最近一轮 user 输入）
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
      await this.prisma.messageRecord.deleteMany({
        where: { sessionId: options.sessionId, id: { gte: targetId } },
      });
      // content 不参与（streamAndPersist 仅消费库内历史）；onChunk 透传
      await this.streamAndPersist(options.sessionId, userId, abort, {
        sessionId: options.sessionId,
        content: '',
        onChunk: options.onChunk,
      });
    } catch (error) {
      this.aborts.delete(options.sessionId);
      throw error;
    }
  }

  /**
   * 编辑重发（mirror ChatService.editAndResend 无头版）：定位目标 user
   * 消息 → 改写其 blocks 为新文本 → 删除其后全部 → 原位重跑（历史已含
   * 改写后的 user 行，streamAndPersist 直接消费，不新增行）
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
      // 改写 user 行 + 截断其后（id 升序边界，regenerate 同口径）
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
      ]);
      await this.streamAndPersist(options.sessionId, userId, abort, {
        sessionId: options.sessionId,
        content: '',
        onChunk: options.onChunk,
      });
    } catch (error) {
      this.aborts.delete(options.sessionId);
      throw error;
    }
  }

  /**
   * 会话压缩（A9 批，mirror ChatService.compact/compactRound 无头版，
   * 行为逐行对齐桌面 golden）：
   * 并发守卫前置（旧实现经内部 send 守卫触发但清态先行，并发时白丢摘要）→
   * 清旧压缩态（保证摘要基于全量历史）→ 摘要指令走一次普通发送轮 →
   * 取末条 assistant 文本回填 summary/compactedUpToId；中止不回填（摘要轮
   * 可能是残文）。后续 send 上下文 = 摘要 + 压缩点后消息（assembleContext
   * 既有压缩态读取链零改动）
   */
  async compact(options: {
    sessionId: number;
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
      // 清旧压缩态（mirror compactRound 首步 updateSummary(null, null)）
      await this.prisma.sessionRecord.update({
        where: { id: options.sessionId },
        data: { summary: null, compactedUpToId: null },
      });
      // 摘要指令走一次普通发送轮（指令落 user 行 + 流式可见，与
      // 桌面 sendRound(COMPACT_DIRECTIVE) 同语义——无头端无自动压缩，
      // 不存在指令豁免问题）
      await this.appendMessage({
        sessionId: options.sessionId,
        role: 'user',
        blocks: serializeBlocks([{ type: 'text', text: COMPACT_DIRECTIVE }]),
      });
      await this.streamAndPersist(options.sessionId, userId, abort, {
        sessionId: options.sessionId,
        content: COMPACT_DIRECTIVE,
        onChunk: options.onChunk,
      });
      if (abort.signal.aborted) {
        return;
      }
      // 摘要轮 streamAndPersist finally 已清注册：恢复之，摘要回填写期间
      // stop/并发守卫不缺位（mirror compactRound 同款重注册）
      this.aborts.set(options.sessionId, abort);
      const rows = await this.prisma.messageRecord.findMany({
        where: { sessionId: options.sessionId, role: 'assistant' },
        orderBy: { createdAt: 'desc' },
        take: 1,
      });
      const last = rows[0];
      if (!last) {
        return;
      }
      const summaryText = extractAssistantText(last.blocks);
      if (summaryText.trim() === '') {
        return;
      }
      await this.prisma.sessionRecord.update({
        where: { id: options.sessionId },
        data: { summary: summaryText, compactedUpToId: last.id },
      });
    } finally {
      this.aborts.delete(options.sessionId);
    }
  }

  /**
   * 落地页润色（A9 批，mirror ChatService.polishText 无头版，行为逐行
   * 对齐桌面 golden）：一次性非流式补全，不落库不建会话。模型解析与
   * assembleContext 同口径：workspace.defaultModelId 优先，回退首个启用
   * provider 的 id 最小启用模型（model 与 provider 无 Prisma relation，
   * 启用集先取 provider id 再筛模型）；30s 超时（mirror M7：非流式补全
   * 必须带超时——半开连接时 HTTP 永久挂起）
   */
  async polish(options: {
    workspaceId?: number;
    text: string;
    style: string;
    userId?: number;
  }): Promise<{ text: string }> {
    const userId = options.userId ?? COMPANION_USER_ID;
    // workspaceId 缺省挂伴生用户最近空间（session.service resolveWorkspaceId
    // 同款口径；无空间不报错——按无默认模型走回退链）
    let workspace: { id: number; defaultModelId: number | null } | null = null;
    if (options.workspaceId != null) {
      workspace = await this.prisma.workspace.findFirst({
        where: { id: options.workspaceId, userId },
      });
      if (!workspace) {
        throw new Error('WORKSPACE_NOT_FOUND');
      }
    } else {
      workspace = await this.prisma.workspace.findFirst({
        where: { userId },
        orderBy: { id: 'desc' },
      });
    }
    const enabledProviderIds = (
      await this.prisma.provider.findMany({
        where: { enabled: true, userId },
        select: { id: true },
      })
    ).map((row) => row.id);
    const modelRow = workspace?.defaultModelId
      ? await this.prisma.model.findUnique({
          where: { id: workspace.defaultModelId },
        })
      : await this.prisma.model.findFirst({
          where: {
            enabled: true,
            providerId: { in: enabledProviderIds },
          },
          orderBy: { id: 'asc' },
        });
    const providerRow = modelRow
      ? await this.prisma.provider.findUnique({
          where: { id: modelRow.providerId },
        })
      : null;
    if (!modelRow || !providerRow) {
      throw new Error('NO_MODEL');
    }
    const chat = this.deps.modelFactory(
      {
        type: providerRow.type,
        baseUrl: providerRow.baseUrl,
        // 安全批 C4：凭证密文透明解密
        apiKey: openSecret('provider.apiKey', providerRow.apiKey) ?? undefined,
        extraHeaders:
          openSecret('provider.extraHeaders', providerRow.extraHeaders) ??
          undefined,
      },
      modelRow.modelId,
    );
    const aiMessage = await chat.invoke(
      [
        new SystemMessage(
          STYLE_PROMPTS[options.style] ?? STYLE_PROMPTS.professional,
        ),
        new HumanMessage(options.text),
      ],
      { signal: AbortSignal.timeout(30_000) },
    );
    return { text: aiMessageContentToText(aiMessage.content) };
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
      );
    } catch (error) {
      // 早期失败清理注册（run 同口径）；streamAndPersist 的 finally 已清
      // 理时此处为幂等空操作
      this.aborts.delete(sessionId);
      throw error;
    }
  }

  /** A10 审批记忆批：当前 full 授权会话 id 列表（permission/listFullGrants
   *  数据源——运行态内存表，全局语义与桌面被控面同口径） */
  listFullGrantSessionIds(): number[] {
    return this.permissions.listFull();
  }

  /** A10 审批记忆批：一键收回全部 full 会话（收紧权限无泄露面），返回
   *  实际收回条数（permission/revokeAllFull 回 {revoked}）；空集 0 */
  revokeAllFullGrants(): number {
    const ids = this.permissions.listFull();
    for (const id of ids) {
      this.permissions.set(id, 'default');
    }
    return ids.length;
  }

  /** 审批决议（T7 relay 转发控制端应答）；未知 id 返回 false */
  approve(toolCallId: string, approved: boolean): boolean {
    return this.approvals.respond(toolCallId, approved);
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

  /** 扫 approvalPending 未决行重建内存表（失败仅记日志不阻断启动） */
  async restorePendingApprovals(): Promise<void> {
    try {
      const restored = await this.approvals.restore();
      if (restored.length > 0) {
        this.logger.log(`审批挂起恢复 ${restored.length} 行（消息级重建待审）`);
      }
    } catch (e) {
      this.logger.warn(`审批挂起恢复失败: ${String(e)}`);
    }
  }

  /** 会话最后一条 user 消息 id（审批挂起行锚定消息历史用）；查询失败 null */
  private async lastUserMessageId(sessionId: number): Promise<number | null> {
    try {
      const row = await this.prisma.messageRecord.findFirst({
        where: { sessionId, role: 'user' },
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      return row?.id ?? null;
    } catch {
      return null;
    }
  }

  /**
   * 恢复行决议续跑（审批消费批 T3 resume-first；mirror chat.service 同构）：
   * 决议续跑走消息级重建新流（resumeRestoredApproval 不接原流 null 重入
   * ——审批挂起的原流在 server 无 sender 面挂起形态，轮次恢复执行面由 T2
   * resumeTurn 端点承接；checkpoint 面 resumeTurn 远程化批 Task 1 起在座
   * ——装配注入见 streamAndPersist）：决议先 preseedDecision 预注入（一级
   * +二级键）再续新流——流内工具重触发审批即直通（同签名成员重跑的新
   * toolCallId 走二级命中，决议跨中断传递；异参异摘要不命中照常挂起），
   * 未消费残留由流收尾 voidAll 清（防跨轮泄漏）。指令明示模型按决议继续
   * （批准时如仍需该操作由模型重新发起——预注入后同签名重触发直通，语义
   * 即决议本意）。会话已删/归档：行已在决议时删除，静默放弃续跑；chunk
   * 经 onContinuationChunk 发布（在线控制端可见续跑新流）；run 失败（并发
   * 流等）APPROVAL_RESUME_FAILED error chunk 回传
   */
  private async resumeRestoredApproval(
    meta: {
      toolCallId: string;
      sessionId: number;
      userId: number | null;
      toolName: string;
      argSummary: string;
      /** T1 落行摘要（审批消费批 T3 二级键兜底注册用；旧行 null 仅一级） */
      argsDigest: string | null;
    },
    approved: boolean,
  ): Promise<void> {
    try {
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: meta.sessionId },
        select: { archivedAt: true, userId: true },
      });
      if (!session || session.archivedAt) {
        return;
      }
      const userId = session.userId ?? meta.userId;
      if (userId == null) {
        this.logger.warn(`审批恢复续跑放弃：会话 ${meta.sessionId} 无归属用户`);
        return;
      }
      // 预注入先行（审批消费批 T3）：一级（toolCallId）+二级（签名）双注册
      // ——续流内同签名重触发直通，决议跨中断传递
      this.approvals.preseedDecision(
        meta.toolCallId,
        approved,
        meta.sessionId,
        { toolName: meta.toolName, argsDigest: meta.argsDigest },
      );
      await this.run({
        sessionId: meta.sessionId,
        content: approvalResumeDirective(meta, approved),
        userId,
        onChunk: (chunk) =>
          this.deps.onContinuationChunk?.(meta.sessionId, chunk),
      });
    } catch (e) {
      this.logger.warn(
        `审批恢复续跑失败 sessionId=${meta.sessionId}: ${String(e)}`,
      );
      this.deps.onContinuationChunk?.(meta.sessionId, {
        type: 'error',
        errorCode: 'APPROVAL_RESUME_FAILED',
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  /**
   * 被控面待审清单数据源（审批消费批 T3，session/status 端点桥）：重启
   * 恢复的挂起行列表（core listRestored 从零调用方接线；desktop
   * server-face session/status 同形）——活流挂起由 approval-request chunk
   * 流态推送不进本清单（两源不重叠）。归属校验在路由层（会话 owner 门），
   * 行级不滤
   */
  listPendingApprovals(sessionId: number): RestoredApprovalItem[] {
    return this.approvals.listRestored(sessionId).map((meta) => ({
      toolCallId: meta.toolCallId,
      toolName: meta.toolName,
      argSummary: meta.argSummary,
    }));
  }

  /** 审批决议（可选记住——审批记忆批）：remember 且批准且上送 toolName
   *  时，经会话行取 workspaceId 后先落 toolPermission 记忆（findFirst+
   *  create 幂等——复合唯一含可空 pattern，SQLite/PG NULL 互异不可用
   *  upsert；先落防竞速——本次放行后同工具再触发即命中免审），后 respond；
   *  会话归属校验由调用方（session.service approve）收口。
   *  pattern（参数级审批批批7）：控制端审批横幅下拉的参数前缀选项上送
   *  ——落参数级记忆行（ApproveParams.pattern）；缺席 = 整工具记忆 */
  async approveRemember(
    sessionId: number,
    toolCallId: string,
    approved: boolean,
    remember: boolean,
    toolName: string | null,
    pattern?: string | null,
  ): Promise<{ hit: boolean; remembered: boolean }> {
    let remembered = false;
    if (remember && approved && toolName != null && toolName !== '') {
      const session = await this.prisma.sessionRecord.findFirst({
        where: { id: sessionId },
        select: { workspaceId: true },
      });
      if (session != null) {
        const normalizedPattern =
          typeof pattern === 'string' && pattern.trim() !== ''
            ? pattern.trim()
            : null;
        const existing = await this.prisma.toolPermission.findFirst({
          where: {
            workspaceId: session.workspaceId,
            toolName,
            pattern: normalizedPattern,
          },
          select: { id: true },
        });
        if (!existing) {
          await this.prisma.toolPermission.create({
            data: {
              workspaceId: session.workspaceId,
              toolName,
              ...(normalizedPattern != null
                ? { pattern: normalizedPattern }
                : {}),
            },
          });
        }
        remembered = true;
      }
    }
    const hit = this.approvals.respond(toolCallId, approved);
    return { hit, remembered };
  }

  /** 会话工具权限模式（full=静默放行 write）；未设置缺省 default */
  /** 会话当前权限模式（session/accessMode 查询面；未设缺省 default） */
  getAccessMode(sessionId: number): AccessMode {
    return this.permissions.get(sessionId);
  }

  /**
   * 上下文用量拆解（session/usage；AL 批）：与下次请求同口径组装按类
   * 估算——mirror getUsageBreakdown 简化同构（技能清单段并入 system、
   * 无 MCP 工具面恒 0；estimate 函数 core 同源）
   */
  async getUsageBreakdown(
    sessionId: number,
    userId?: number,
  ): Promise<{
    system: number;
    tools: number;
    messages: number;
    mcp: number;
    skills: number;
    total: number;
    contextWindow: number | null;
    /** 截断丢失提示（chat-core §6 项 5，2026-11-05）：session/usage 透出 */
    truncated: boolean;
    truncatedMessages: number;
  } | null> {
    try {
      const uid = userId ?? COMPANION_USER_ID;
      const ctx = await this.assembleContext(sessionId, uid);
      // B4 批 Task 5：计数乘该族 EMA 比率（mirror getUsageBreakdown 同款
      // 校准口径——面板展示与截断判定同源）；3 样本前比率恒 1 = 现状
      const calibration = {
        providerType: ctx.providerRow.type,
        modelName: ctx.modelRow.modelId,
      };
      const ratio = calibrationRatio(
        modelFamilyKey(calibration.providerType, calibration.modelName),
      );
      const toolDefinitions =
        ctx.mode === 'ask' ? [] : this.collectToolDefinitions(ctx);
      const system = ctx.systemWithSummary
        ? Math.round(countTextTokens(ctx.systemWithSummary) * ratio)
        : 0;
      const tools =
        ctx.mode === 'ask'
          ? 0
          : Math.round(
              countTextTokens(JSON.stringify(toolDefinitions)) * ratio,
            );
      // messages 经截断+工具输出瘦身（2026-11-01 审查批补齐，与
      // computeUsageBreakdown/mirror 同口径——此前原样求和可超窗，与
      // 自家 core/context-usage.ts 的「下次请求实际占用」语义相悖）；
      // 截断丢失提示（2026-11-05）：kept 少于 trimmed 的条数即被裁消息数。
      // B2 批 Task 6（B4 批间发现补装）：anthropic 族瘦身豁免同口径
      // （skipForCache——与下次请求实际回喂一致，豁免在座按全文计）
      const trimmed = trimHistoryToolOutputs(ctx.history, {
        skipForCache: ctx.providerRow.type === 'anthropic',
      });
      const kept = truncateHistory(trimmed, ctx.contextWindow ?? undefined, {
        reserveTokens: estimateReserveTokens(
          ctx.merged.maxTokens,
          ctx.systemWithSummary,
          toolDefinitions,
          calibration,
        ),
        calibration,
      });
      const truncatedMessages = trimmed.length - kept.length;
      const messages = Math.round(
        kept.reduce(
          (sum, row) => sum + estimateMessageTokens(row.blocks, calibration),
          0,
        ),
      );
      return {
        system,
        tools,
        messages,
        mcp: 0,
        skills: 0,
        total: system + tools + messages,
        contextWindow: ctx.contextWindow ?? null,
        truncated: truncatedMessages > 0,
        truncatedMessages,
      };
    } catch {
      return null;
    }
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
   * 通用编排（mirror streamAndPersist 无头版）：解析模型/助手 → 合并参数 →
   * 截断历史 → agent 流式执行 → 持久化（finally 清理注册并作废未决审批）。
   * resume（resumeTurn 远程化批 Task 1，desktop A2 批 Task 4 mirror）：中断
   * 轮 null 重入——thread/turnKey 复用探测出的 pending 轮（不重分配、不批
   * 清、输入 null 重入），收尾照常终态清理
   */
  private async streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    resume?: { threadId: string; turnKey: string },
  ): Promise<void> {
    const startedAt = Date.now();
    // 每轮 thread（desktop A2 批 Task 3 裁定 1 mirror）：turnKey 发送时分配
    // uuid——assistant 行落库在流收尾后、行 id 无法先行承载；恢复探测与会话
    // 批清均按 chat-{sessionId}-turn- 前缀可枚举，uuid 无需落映射表。每轮
    // 独立 thread + 全量历史输入（thread 复用会因 add_messages 累积把历史
    // 双份回喂）
    const turnKey = resume?.turnKey ?? randomUUID();
    const threadId = resume?.threadId ?? chatThreadId(sessionId, turnKey);
    // pending 接管（desktop 裁定 3 mirror）：新轮启动即作废本会话残留
    // pending thread（未续的意外中断轮 + 批清失败孤儿），最新 pending 至多
    // 一个活口。resume 轮不扫（目标即残留本身）；运行时未装时静默无操作
    if (!resume) {
      await deleteChatThreadsBySession(sessionId);
    }
    // 终态闸（desktop 裁定 3 mirror）：try 体走完才算终态（正常完/主动停止
    // /审批超时拒绝——超时即 deny，流照常收敛，均在 try 内走完）；异常逃逸
    // （意外中断，含 assistant 落库失败等不落终态形态）保持 false → thread
    // 保留供恢复探测
    let turnConcluded = false;
    /** 终态 chunk（desktop A2 批 Task 4 时序裁定 mirror）：try 内算定，
     *  finally 清 thread 后再推——finish/error 后控制端 status 重拉刷新
     *  恢复标记时不得见到「终态已判、thread 未删」的残留窗口；异常逃逸
     *  路径无终态 chunk */
    let terminalChunk: ChatStreamChunk | null = null;
    const ctx = await this.assembleContext(sessionId, userId);
    // 工具定义单次装配双消费（B4 T5：基线计数与 runChatStream 同集同值
    // ——desktop 同款装配形态；ask 模式空集）
    const toolDefinitions =
      ctx.mode === 'ask' ? [] : this.collectToolDefinitions(ctx);
    // B4 批 Task 5（T2 ⚠️ 路由补全）：发送前原始基线计数（EMA baseline
    // 侧；求和恒原始口径——回灌已校准数自指收敛，recordUsageSample 契约）
    // + calibration 只影响截断选择（与 runChatStream calibrationModel 同值，
    // 比率影响「留哪些」）。B2 批 Task 6（B4 批间发现补装）：anthropic 族
    // 基线计数带瘦身豁免（skipForCache）——与 cacheControl 在座时引擎实际
    // 回喂同口径，baseline/actual 配对不因在座旧轮工具输出瘦身而错位
    const calibrationModel = {
      providerType: ctx.providerRow.type,
      modelName: ctx.modelRow.modelId,
    };
    const { baseline: calibrationBaseline } = requestBaselineTokens({
      system: ctx.systemWithSummary,
      toolDefinitions,
      history: ctx.history,
      contextWindow: ctx.contextWindow,
      maxTokens: ctx.merged.maxTokens,
      skipForCache: ctx.providerRow.type === 'anthropic',
      calibration: calibrationModel,
    });
    // 备用模型解析（批5 fallback；修复环 Round 1 完整 plan）：备选按自身
    // 行参数构造 + 自身窗口截断；未配置/不可用为 undefined，主链路行为
    // 与既有完全一致。上层参数层与主链 mergeParams 同序（assistant——
    // server 无单次请求 overrides 层），模型基层换备选行
    const fallbackPlan = await this.loadFallbackModel(ctx.modelRow, userId, [
      {
        temperature: ctx.assistantRow?.temperature ?? undefined,
        topP: ctx.assistantRow?.topP ?? undefined,
        maxTokens: ctx.assistantRow?.maxTokens ?? undefined,
      },
    ]);
    try {
      const result = await runChatStream({
        model: this.deps.modelFactory(
          {
            type: ctx.providerRow.type,
            baseUrl: ctx.providerRow.baseUrl,
            // 安全批 C4：凭证密文透明解密
            apiKey:
              openSecret('provider.apiKey', ctx.providerRow.apiKey ?? null) ??
              undefined,
            extraHeaders:
              openSecret(
                'provider.extraHeaders',
                ctx.providerRow.extraHeaders ?? null,
              ) ?? undefined,
          },
          ctx.modelRow.modelId,
          {
            temperature: ctx.merged.temperature,
            topP: ctx.merged.topP,
            maxTokens: ctx.merged.maxTokens,
          },
        ),
        // 修复环 Round 1：完整 plan——备选 attempt 截断预算与采样/预留
        // 参数按备选自身行计算（core 侧重算备选 messages）。
        // B4 批 Task 5：备选族校准引用随 plan 携带（跨族备选按备选族校准）
        ...(fallbackPlan
          ? {
              fallbackModel: {
                chatModel: fallbackPlan.chatModel,
                contextWindow: fallbackPlan.contextWindow,
                params: fallbackPlan.params,
                calibrationModel: fallbackPlan.calibrationModel,
              },
            }
          : {}),
        system: ctx.systemWithSummary,
        history: ctx.history,
        contextWindow: ctx.contextWindow,
        params: ctx.merged,
        // Anthropic 前缀缓存断点（B4 批 Task 4 mirror 补装，B2 批 Task 6
        // 批间发现修复，严格 provider.type 门控）：system 尾块覆盖
        // tools+system + conversation 最后 user turn 断点 + 旧轮工具输出
        // 瘦身豁免（core 侧 isAnthropicFamily 引擎二次门控）。
        // 非 anthropic 族不传——cacheControl 缺席 = 现状逐字节等价
        ...(ctx.providerRow.type === 'anthropic'
          ? { cacheControl: { kind: 'anthropic' } as const }
          : {}),
        abortSignal: abort.signal,
        // B4 批 Task 5（I-2 路由）：截断预算/预留计数乘该族 EMA 比率
        //（3 样本前比率恒 1 = 现状；同输入同截断不被破坏）
        calibrationModel,
        toolDefinitions,
        agent: ctx.agent,
        // 聊天面 checkpointer（resumeTurn 远程化批 Task 1；desktop
        // streamAndPersist :2505 同款）：每轮独立 thread 落 checkpoints.db
        // ——意外中断可恢复的地基；终态清理见 finally。resume 轮 null 重入
        // 既有 thread（desktop A2 Task 4 裁定 2/3：checkpoint 重放，已完成
        // 节点不重执行）。graph 运行时未装时注 undefined——缺席路径零变化
        checkpointer: this.resolveChatCheckpointer(),
        threadId,
        ...(resume ? { resumeThread: true } : {}),
        onChunk: options.onChunk,
        // 历史图片块回喂：config 数据根读盘转 dataUrl（与 files.service
        // 落盘同口径读写闭环；读不到由 core 降级占位）
        loadImage: (imagePath) =>
          readImageAsDataUrl(this.config().dataRoot, imagePath),
        // skill_ref 块展开（skill_ref 批）：ctx.skills 精确匹配读正文——
        // 护栏对齐 read_skill 工具口径（2026-11-01 审查批补齐：NUL 二进制
        // 拒读 + 字节级 256K 截断，与 mirror 同款；此前按字符截断且无 NUL
        // 防护，注释却自称对齐）；查不到/读失败返回 null 由 core 降级行
        // 注入，不阻断流
        loadSkill: async (name) => {
          const skill = ctx.skills.find((s) => s.name === name);
          if (!skill) return null;
          try {
            const buf = await fs.promises.readFile(skill.bodyPath);
            if (buf.includes(0)) return null;
            return buf.byteLength > 256 * 1024
              ? `${buf.subarray(0, 256 * 1024).toString('utf8')}\n…（已截断）`
              : buf.toString('utf8');
          } catch {
            return null;
          }
        },
      });

      // 持久化 assistant 消息（中断也保留已生成部分）
      if (result.blocks.length > 0 || result.errorCode) {
        await this.appendMessage({
          sessionId,
          role: 'assistant',
          blocks: serializeBlocks(result.blocks),
          modelId: ctx.modelRow.id,
          assistantId: options.assistantId ?? ctx.assistantId ?? undefined,
          error: result.errorMessage,
          durationMs: Date.now() - startedAt,
        });
      }
      // 监控埋点（MO 批；mirror chat.service 同位）：落库时提取 usage
      // （错误轮次/中止无 usage 块不写）；recordLlmCall 自吞错。
      // B4 批 Task 5：usage 回读校准样本——uncached 总和口径（input +
      // cacheRead + cacheCreation；缓存命中时裸 input 系统性偏小会拉低
      // 比率）；fallback 轮 usage 属备选模型不作样本（mirror 同款守卫）。
      // 校准持久化批 F-2（首步配对）：actual 取值经 usagePairingInput
      // 首步配对（首步=与 baseline 同 payload 的请求；工具循环 N≥2 步时
      // 回合累计会把比率抬高 N 倍，usage 块 firstRun*Tokens 字段在场取
      // 首步三值、缺席回退总量三值——单轮语义等价零变化）
      const usage = usageFromBlocks(result.blocks);
      if (usage) {
        if (!result.fallbackUsed) {
          const pairingInput = usagePairingInput(result.blocks);
          if (pairingInput !== null) {
            recordUsageSample(
              modelFamilyKey(ctx.providerRow.type, ctx.modelRow.modelId),
              calibrationBaseline,
              pairingInput,
            );
            // 即写（校准持久化批 Task 3 mirror）：EMA 状态族行 upsert，
            // 重启回灌存续（fire-and-forget 自吞错，失败不影响采样主链路）
            saveCalibrationState(
              this.prisma,
              ctx.providerRow.type,
              ctx.modelRow.modelId,
            );
          }
        }
        void recordLlmCall(this.prisma, {
          userId,
          scene: 'chat',
          modelId: ctx.modelRow.id,
          sessionId,
          inputTokens: usage.input,
          outputTokens: usage.output,
          // 缓存计量两列（B4 T5，迁移 9_llm_call_cache_tokens 成对）
          cacheReadTokens: usage.cacheReadTokens,
          cacheCreationTokens: usage.cacheCreationTokens,
          durationMs: Date.now() - startedAt,
        });
      }
      if (result.errorCode) {
        terminalChunk = {
          type: 'error',
          errorCode: result.errorCode,
          // fallback 全灭标注（批5，mirror 同款）：上游原文尾缀 ASCII 稳定
          // 标记（relay/SSE 透传零改动）
          message: result.fallbackUsed
            ? `${result.errorMessage ?? ''} [fallback retried]`
            : (result.errorMessage ?? ''),
        };
      } else {
        terminalChunk = { type: 'finish' };
      }
      // 终态落定（desktop A2 批 Task 3 裁定 3 mirror）：流收尾 + 落库 +
      // 埋点 + 终态 chunk 算定全部走完——finally 据此清本轮 thread 后推
      // 终态（异常路径保持 false 保留 thread，无终态 chunk）
      turnConcluded = true;
    } finally {
      this.aborts.delete(sessionId);
      // 中断/收尾：作废本会话未决审批（resolve false），释放挂起的
      // execute；会话维度隔离——他会话并发流的挂起审批不受影响
      this.approvals.voidAll(sessionId);
      // 终态清理 + 终态 chunk 后推（desktop A2 批 Task 4 时序裁定 mirror）：
      // 正常完/主动停止/审批超时拒绝 → 先删本轮 thread 再推 finish/error
      // （控制端 endStream 的 status 重拉刷新「从中断处继续」标记时不再有
      // 残留窗口）；意外中断（异常逃逸）不删不推——留供恢复探测。吞错记
      // warn：清理失败不炸发送主链（会话删除面兜底批清）
      if (turnConcluded) {
        try {
          await deleteChatThread(threadId);
        } catch (e) {
          this.logger.warn(
            `chat thread 终态清理失败 (session ${sessionId})`,
            e instanceof Error ? e.stack : String(e),
          );
        }
        if (terminalChunk) {
          options.onChunk?.(terminalChunk);
        }
      }
    }
  }

  /**
   * 解析备用模型运行时（批5 provider-model §6 项 3；修复环 Round 1 返回
   * 完整 plan，mirror loadFallbackModel 同构）：fallbackModelId 有值时加载
   * 该模型行与所属 provider 行（归属同用户校验 + 只认 llm），**按备选自身
   * 行参数**经注入的 modelFactory 构造（模型基层换备选行，assistant 上层
   * 保留）并给出备选自己的 effectiveContextWindow（备选 attempt 截断
   * 预算）。任一环节缺失或构造抛错（comfyui 备选 provider 等——备选不可
   * 用不毁主路径）返回 undefined（无 fallback）
   */
  private async loadFallbackModel(
    modelRow: { fallbackModelId: number | null },
    userId: number,
    /** 模型行之上的参数层（assistant，与主链 mergeParams 同序） */
    upperLayers: Array<
      { temperature?: number; topP?: number; maxTokens?: number } | undefined
    >,
  ): Promise<
    | {
        chatModel: BaseChatModel;
        contextWindow: number;
        params: { temperature?: number; topP?: number; maxTokens?: number };
        /** 备选族校准引用（B4 T5）：备选 attempt 截断按备选族校准 */
        calibrationModel: { providerType: string; modelName: string };
      }
    | undefined
  > {
    if (modelRow.fallbackModelId == null) {
      return undefined;
    }
    const fbModel = await this.prisma.model.findUnique({
      where: { id: modelRow.fallbackModelId },
    });
    // 备选不可用面：不存在/非 llm（embedding 等不可兜底对话）
    if (!fbModel || fbModel.type !== 'llm') {
      return undefined;
    }
    const fbProvider = await this.prisma.provider.findUnique({
      where: { id: fbModel.providerId },
    });
    // 归属校验：跨用户备选拒绝，缺失同拒
    if (!fbProvider || fbProvider.userId !== userId) {
      return undefined;
    }
    // 备选自身采样参数：备选行为基层 + 主链同款上层（assistant）
    const params = mergeParams([
      {
        temperature: fbModel.temperature ?? undefined,
        topP: fbModel.topP ?? undefined,
        maxTokens: fbModel.maxTokens ?? undefined,
      },
      ...upperLayers,
    ]);
    try {
      const chatModel = this.deps.modelFactory(
        {
          type: fbProvider.type,
          baseUrl: fbProvider.baseUrl,
          apiKey:
            openSecret('provider.apiKey', fbProvider.apiKey ?? null) ??
            undefined,
          extraHeaders:
            openSecret(
              'provider.extraHeaders',
              fbProvider.extraHeaders ?? null,
            ) ?? undefined,
        },
        fbModel.modelId,
        {
          temperature: params.temperature,
          topP: params.topP,
          maxTokens: params.maxTokens,
        },
      );
      return {
        chatModel,
        params,
        // 备选自己的窗口（server Provider 表无 contextWindow 列，provider 层缺席）
        contextWindow: effectiveContextWindowOf(
          fbModel.modelId,
          fbModel.contextWindow,
          null,
        ),
        calibrationModel: {
          providerType: fbProvider.type,
          modelName: fbModel.modelId,
        },
      };
    } catch (e) {
      // 修复环 Minor 2：备选构造抛错（comfyui 备选 provider →
      // COMFYUI_NOT_CHAT 等）降级为「无 fallback」——不毁主路径错误报告
      this.logger.warn(
        `fallback 备选构造失败，降级为无备选（modelId=${fbModel.modelId}）: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return undefined;
    }
  }

  /** 采样参数经构造注入（终审 T9c 口径：不随请求下发模型） */

  /** 用户聊天发送链专用：只读取当前会话引用的那一次运行。 */
  private async runFollowupContext(
    sessionId: number,
    userId: number,
  ): Promise<string | null> {
    const run = await this.prisma.automationRun.findUnique({
      where: { sessionId },
    });
    if (!run) return null;
    const owner = runOwnerOf({
      taskId: run.taskId,
      graphId: run.graphId ?? undefined,
    });
    if (!owner) return null;
    const name = await this.runOwnerName(owner.kind, owner.ownerId, userId);
    return name === null
      ? null
      : buildRunFollowupContext(runFollowupDetail(run, name));
  }

  private async runOwnerName(
    kind: 'task' | 'graph',
    ownerId: number,
    userId: number,
  ): Promise<string | null> {
    const row =
      kind === 'task'
        ? await this.prisma.automationTask.findFirst({
            where: { id: ownerId, userId },
            select: { name: true },
          })
        : await this.prisma.graphDefinition.findFirst({
            where: { id: ownerId, userId },
            select: { name: true },
          });
    return row?.name ?? null;
  }

  /**
   * 上下文组装（mirror assembleContext 无头版）：会话/模型/助手 → 参数
   * 合并 → 压缩态过滤历史（+时间行注入）→ agent/模式/技能 → system
   */
  private async assembleContext(
    sessionId: number,
    userId: number,
  ): Promise<AssembledContext> {
    const session = await this.prisma.sessionRecord.findFirst({
      where: { id: sessionId, userId },
    });
    if (!session) {
      throw new Error('SESSION_NOT_FOUND');
    }
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: session.workspaceId },
    });
    let modelId = session.currentModelId ?? workspace?.defaultModelId ?? null;
    if (!modelId) {
      // P1 双空兜底：远控空建会话 + fresh 库首用，取首个可用 llm 模型
      modelId = await this.firstEnabledLlmModelId(userId);
      if (!modelId) {
        throw new Error('NO_MODEL');
      }
    }
    const modelRow = await this.prisma.model.findUnique({
      where: { id: modelId },
    });
    const providerRow = modelRow
      ? await this.prisma.provider.findUnique({
          where: { id: modelRow.providerId },
        })
      : null;
    if (!modelRow || !providerRow) {
      throw new Error('MODEL_OR_PROVIDER_MISSING');
    }
    const assistantRow = session.assistantId
      ? await this.prisma.assistant.findUnique({
          where: { id: session.assistantId },
        })
      : null;

    const merged = mergeParams([
      {
        temperature: modelRow.temperature ?? undefined,
        topP: modelRow.topP ?? undefined,
        maxTokens: modelRow.maxTokens ?? undefined,
      },
      {
        temperature: assistantRow?.temperature ?? undefined,
        topP: assistantRow?.topP ?? undefined,
        maxTokens: assistantRow?.maxTokens ?? undefined,
      },
    ]);

    // /compact 压缩态：历史只取压缩点之后（摘要经 system 注入替代旧消息）；
    // 宽松判空与 mirror 同口径
    const compacted =
      session.compactedUpToId != null && session.summary != null;
    const history = (
      await this.prisma.messageRecord.findMany({
        where: {
          sessionId,
          ...(compacted ? { id: { gt: session.compactedUpToId ?? 0 } } : {}),
        },
        orderBy: { id: 'asc' },
        select: { role: true, blocks: true, error: true },
      })
    )
      .filter((row) => row.role !== 'system' && !row.error)
      .map((row) => ({
        role: row.role as 'user' | 'assistant',
        blocks: row.blocks,
      }));
    // 时间行注入（time-context）：最后一条 user 消息 blocks 头部——每次请求
    // 重拼随请求刷新；放这里而非 system 是为前缀缓存
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === 'user') {
        history[i] = {
          ...history[i],
          blocks: withTimeBlock(history[i].blocks, new Date()),
        };
        break;
      }
    }

    // 模式归一（P3 spec R5）：DB null/未识别值归一 agent；ask 零工具零技能
    const mode: 'agent' | 'ask' | 'plan' =
      session.mode === 'ask' || session.mode === 'plan'
        ? session.mode
        : 'agent';
    // 模式为 plan 的属地依据：会话关联项目即视为项目会话（plan_* 注入判定）
    const isProjectSession = session.projectId != null;

    const workspaceDir = workspace?.directoryPath?.trim()
      ? normalizeWorkspacePath(workspace.directoryPath)
      : null;
    const skills =
      mode === 'ask' ? [] : await this.collectSkills(workspaceDir ?? undefined);

    const modeSystem = buildModeSystem(
      mode,
      assistantRow?.systemPrompt,
      skills,
    );
    // 个性化段注入（PL-1，mirror chat.service assembleContext 同构）：
    // persona 前置 + 行为段（风格/身份/记忆/画像/指令）后置包裹 modeSystem，
    // 场景段仍居末；全默认（无头端 Profile 初始为空）时逐字节还原 modeSystem
    // （D8），行为与 mirror 未配置一致。每轮现查 option 不缓存
    const personalization = await loadPersonalization(this.prisma.option);
    const personalized = buildPersonalizedSystem(personalization, modeSystem);
    const baseSystem = buildScenarioSystem(session.scenario, personalized);
    const runContext = await this.runFollowupContext(sessionId, userId);
    const systemWithRun = runContext
      ? [baseSystem, runContext].filter(Boolean).join('\n\n')
      : baseSystem;
    const systemWithSummary =
      compacted && session.summary
        ? `${systemWithRun ? `${systemWithRun}\n\n` : ''}【此前对话摘要】\n${session.summary}`
        : systemWithRun;

    const config = this.config();
    return {
      modelRow,
      assistantId: session.assistantId,
      assistantRow,
      // 安全批 C4：凭证密文源头解密（ctx 消费点直接得明文）
      providerRow: {
        ...providerRow,
        apiKey: openSecret('provider.apiKey', providerRow.apiKey),
        extraHeaders: openSecret(
          'provider.extraHeaders',
          providerRow.extraHeaders,
        ),
      },
      merged,
      // 四层兜底（批5 目录层）：model 显式 > 内置目录 > DEFAULT（server
      // Provider 表无 contextWindow 列，provider 层缺席）——截断与 usage
      // 拆解两消费同源生效值
      contextWindow: effectiveContextWindowOf(
        modelRow.modelId,
        modelRow.contextWindow,
        null,
      ),
      history,
      systemWithSummary,
      agent: {
        sessionId,
        userId: session.userId ?? undefined,
        modelId,
        workspacePath: workspaceDir ?? undefined,
        projectId: session.projectId ?? null,
        allowDangerousTools: config.allowDangerousTools,
        // 监控埋点（MO 批；mirror 同位）：终态工具事件 fire-and-forget
        toolStats: (e) =>
          void recordToolCall(this.prisma, {
            ...e,
            scene: 'chat',
            userId: session.userId ?? null,
            sessionId,
          }),
        // auto-approve 配置等价会话 full 模式（mirror 语义），撤回配置即收回
        fullAccess: () =>
          this.permissions.get(sessionId) === 'full' ||
          config.accessMode === 'auto-approve',
        // 工作空间工具记忆查表（审批记忆批）：session/approve remember
        // 写入——同空间同工具 write 免审；未记忆恒审批（原安全侧语义）。
        // 参数级审批批（批7 security P1-3）：查表/匹配/lastUsedAt 回写单源
        // @tianshu/core isRememberedPermission（pattern 行参数级匹配，
        // 无 pattern 行旧全等语义；mirror chat.service 同批同源）
        isToolAllowed: async (toolName: string, input?: unknown) =>
          isRememberedPermission(
            this.prisma,
            session.workspaceId,
            toolName,
            input,
          ),
        // manual 模式挂起等远程应答（session/approve），超时自动 deny。
        // A1 批 Task 5：落行上下文齐备（userId/toolName/messageId——挂起时
        // 会话最后一条 user 消息，锚定消息历史；lastUserMessageId 自吞错
        // 降级 null，不挡审批链）
        requestApproval: (toolCallId, argSummary, toolName, args) =>
          config.accessMode === 'auto-approve'
            ? Promise.resolve(true)
            : config.accessMode === 'manual'
              ? this.lastUserMessageId(sessionId).then((messageId) =>
                  this.approvals.request(
                    sessionId,
                    toolCallId,
                    argSummary,
                    config.approvalTimeoutMs ?? 300_000,
                    {
                      userId: session.userId ?? null,
                      toolName: toolName ?? '',
                      messageId,
                      args,
                    },
                  ),
                )
              : Promise.resolve(false),
        autoDenyApprovals: !(
          config.accessMode === 'auto-approve' || config.accessMode === 'manual'
        ),
        deleteProtection: config.deleteProtection,
        trashRoot: this.trashRoot(),
      },
      mode,
      skills,
      isProjectSession,
      scenario: session.scenario ?? null,
    };
  }

  /**
   * 模型末位兜底（P1）：currentModelId 与 defaultModelId 双空时取首个启用的
   * llm 模型——type="llm" 且 model.enabled，随 provider.enabled。model 与
   * provider 无 Prisma relation（schema：关联列普通列、service 层维护），
   * 启用集先取 provider id 再筛模型（mirror polishText 同款两步查）。
   * 再无可用模型返回 null（调用方维持 NO_MODEL，文案已含配置指引）
   */
  private async firstEnabledLlmModelId(userId: number): Promise<number | null> {
    const providers = await this.prisma.provider.findMany({
      where: { enabled: true, userId },
      select: { id: true },
    });
    if (providers.length === 0) {
      return null;
    }
    const model = await this.prisma.model.findFirst({
      where: {
        type: 'llm',
        enabled: true,
        providerId: { in: providers.map((row) => row.id) },
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    return model?.id ?? null;
  }

  /**
   * 注入工具集（mirror collectToolDefinitions 无头版）：read_skill 常驻
   * （未绑定目录也注入）；create_skill 落盘用户技能目录不依赖工作空间，
   * 同样常驻；plan_* 项目专属（仅项目会话注入）；文件五件与 fetch
   * 依赖工作空间路径，仅绑定目录后注入；bash 例外——未绑定目录
   * 也注入（cwd 锚点落家目录；allowDangerousTools=false 时在门层整体拒绝）；
   * browser 四件桥版（TB-T2/R3 缺口 1，spec §2.3）常驻注入——执行体发
   * tool.request 转控制端桌面执行，不依赖本机工作空间；library_search
   * （PL-2，spec §2.2）同样常驻——用户级资料库语义检索，不依赖工作空间。
   */
  /**
   * 不支持工具模型已告警会话集（B2 批 Task 3，C4 catalog tools 消费——
   * 计数口径层，mirror desktop toolsWarnedSessions 同款）：每会话只告警
   * 一次；内存态（重启丢失仅是可能再告警一次，可接受）
   */
  private toolsWarnedSessions = new Set<number>();

  /** 不支持工具模型告警（计数口径层）：catalog 判定在装配入口已过，本方法只管一次/会话去重 */
  private warnIfToolsToUnsupportedModel(
    sessionId: number | null,
    modelId: string,
  ): void {
    if (sessionId === null || this.toolsWarnedSessions.has(sessionId)) {
      return;
    }
    this.toolsWarnedSessions.add(sessionId);
    this.logger.warn(
      `模型 ${modelId} 目录声明不支持工具调用（catalog tools: false），本轮不注入工具组——按纯聊天执行（B2 C4 tools 路由）`,
    );
  }

  private collectToolDefinitions(ctx: AssembledContext): ToolDefinition[] {
    // C4 tools 路由（B2 批 Task 3，mirror desktop collectToolDefinitions
    // 同款）：catalog 显式 tools === false → 零注入（工具数组空——模型收
    // 不到 tools，纯聊天跑）+ warn 一次/会话（键 sessionId，形态对齐
    // desktop visionWarnedSessions 先例）；undefined（已收录未声明）/未
    // 收录零拦截零变化——谓词单源 @tianshu/core modelSupportsTools
    if (!modelSupportsTools(ctx.modelRow.modelId)) {
      this.warnIfToolsToUnsupportedModel(
        ctx.agent.sessionId,
        ctx.modelRow.modelId,
      );
      return [];
    }
    const baseTools: ToolDefinition[] = [
      ...FILE_TOOLS,
      makeRunCommandTool(),
      ...makeWebTools(),
      makeCreateSkillTool({
        skillsRoot: this.skillsDir(),
        prisma: this.prisma.skillRecord,
      }),
    ];
    const workspaceScoped = ctx.agent.workspacePath
      ? baseTools
      : baseTools.filter(
          (def) => def.name === 'bash' || def.name === 'create_skill',
        );
    const injected = ctx.isProjectSession
      ? workspaceScoped
      : // plan 组项目专属：非项目会话剔除（显式名集——2026-10-29 改名
        // 批次 todo_* 坍缩后原 plan_ 前缀过滤失效，mirror 同款修正）
        workspaceScoped.filter((def) => !PLAN_TOOL_NAMES.includes(def.name));
    const planTools = ctx.isProjectSession
      ? makePlanTools({ prisma: this.prisma })
      : [];
    return [
      makeReadSkillTool(ctx.skills),
      ...planTools,
      ...injected,
      ...BROWSER_BRIDGE_TOOLS,
      // PL-2：library_search 资料库语义检索常驻（用户级资料库不依赖工作
      // 空间；显式注入本仓 prisma，不经 graph 运行时解析）
      makeLibrarySearchTool({ db: this.prisma }),
      // search_history（spec 2026-11-02 移植批）：历史会话检索常驻（用户
      // 级能力不依赖工作空间；三级裁剪兜底回捞，mirror 同批落地）
      makeHistorySearchTool({ db: this.prisma }),
      // F1/F2（2026-10-29）：工作流六件 + 展示三件——mirror
      // filterToolsBySession 展示组/工作流组同门轻量复刻（automation/
      // coding 场景，或安装了 workflow-creator 技能）；实例自聚合 registry
      // 取（装配在 GraphModule 启动工厂，run 闭包走 GraphService.run——
      // registry 缺席即测试态未挂 GraphModule，自然不注入）
      ...this.workflowTools(ctx),
    ];
  }

  /** 工作流+展示工具门控（mirror tool-groups 轻量复刻；场景值域
   *  daily/coding/design/automation 按值判定）。per-skill 工具声明批
   *  （skills-tools-mcp §6-1）：挂载技能 frontmatter `tools: workflow`
   *  声明同样开门（mirror skillDeclaredGroups 同语义轻量复刻） */
  private workflowTools(ctx: AssembledContext): ToolDefinition[] {
    const capable =
      ctx.scenario === 'automation' ||
      ctx.scenario === 'coding' ||
      ctx.skills.some(
        (skill) =>
          skill.name === 'workflow-creator' ||
          (skill.tools ?? []).includes('workflow'),
      );
    if (!capable) {
      return [];
    }
    const names = new Set<string>([
      ...WORKFLOW_TOOL_NAMES,
      ...DISPLAY_TOOL_NAMES,
    ]);
    return getWorkflowToolbox().filter((def) => names.has(def.name));
  }

  /**
   * 技能清单即时扫描（设计 spec §2）：每次 run 现算、无缓存——增删技能免
   * 重启生效；用户级目录始终加载，工作空间级仅在绑定目录时追加。
   * T6 复审 M2 / spec §13 项 4：目录扫描后按 skillRecord.enabled 过滤——
   * 禁用即时生效，禁用对模型=不存在（system 清单与 read_skill 同步剔除）；
   * 仅用户级受管（mirror filterDisabledSkills 同构：工作空间级项目本地
   * 技能不经全局启用开关）
   */
  private async collectSkills(workspaceDir?: string): Promise<SkillInfo[]> {
    const dirs: Array<{ dir: string; source: 'user' | 'workspace' }> = [
      { dir: this.skillsDir(), source: 'user' },
    ];
    if (workspaceDir) {
      dirs.push({
        dir: path.join(workspaceDir, '.tianshu', 'skills'),
        source: 'workspace',
      });
    }
    const scanned = loadSkills(dirs);
    const disabled = await this.prisma.skillRecord.findMany({
      where: { enabled: false },
      select: { name: true },
    });
    const disabledNames = new Set(disabled.map((row) => row.name));
    return scanned.filter(
      (skill) => !(skill.source === 'user' && disabledNames.has(skill.name)),
    );
  }

  /**
   * 会话标题 heuristic 兜底（2026-11-02，mirror SessionRepository
   * .autotitleIfDefault 同构）：无头端不移植 AI 标题生成，默认标题时以
   * 首条 user 消息前 20 字改写；非默认标题（手动改名）不动——哨兵即
   * 保护（mirror 双哨兵因有 AI 精修层，本仓单层单哨兵）。title-updated
   * 类 chunk 不发（ChatStreamChunk 无 title 事件，协议不为此扩型——
   * 控制端经 session 列表拉取见新标题）
   */
  private async autotitleIfDefault(
    sessionId: number,
    content: string,
  ): Promise<void> {
    const session = await this.prisma.sessionRecord.findUnique({
      where: { id: sessionId },
      select: { title: true },
    });
    if (session?.title === '新会话') {
      await this.prisma.sessionRecord.update({
        where: { id: sessionId },
        data: { title: content.slice(0, 20) },
      });
    }
  }

  /** 追加消息并刷新会话时间戳（mirror SessionRepository.appendMessage 同构） */ private async appendMessage(message: {
    sessionId: number;
    role: 'user' | 'assistant';
    blocks: string;
    modelId?: number;
    assistantId?: number;
    error?: string;
    durationMs?: number;
  }): Promise<void> {
    await this.prisma.messageRecord.create({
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
