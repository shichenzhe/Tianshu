/**
 * 桌面端聊天编排门面（AR-T5 五刀拆分后 2066 行，P1-5 终态裁定不再拆——
 * 见 docs/architecture/complexity-budget.md P1-5 与 docs/design/chat-core.md）。
 *
 * 职责地图（六块）：
 *  ① IPC 注册——registerHandlers() 注册 chat:* 通道（send/regenerate/resume/compact…）
 *  ② 回合编排——send/sendRound/regenerate/editAndResend/resumeTurn 主循环
 *  ③ 压缩——compact/autoCompactIfBudgeted
 *  ④ 成本探测——probeSendCost
 *  ⑤ 模型解析——resolveAgentOptions/loadFallbackModel（生效模型兜底链）
 *  ⑥ 权限授予面——全量授权会话清单/撤销
 *
 * 五模块委托（AR-T5 迁出，本文件保留薄委托方法）：
 *  - 上下文组装   → chat-context-assembly.ts（assembleChatContext）
 *  - 辅助补全     → chat-aux-completions.ts（标题/润色/handover 摘要）
 *  - 审批恢复     → chat-approval-resume.ts（回调倒置，箭头单向下行）
 *  - 流式落库     → chat-stream-orchestrator.ts（streamAndPersist）
 *  - 工具集       → chat-toolset.ts（collectChatToolDefinitions）
 *
 * 注意：streamAndPersist 薄委托处手工组装 StreamDeps 回调（成员见该接口
 * 定义）——增改流式能力时服务与本模块两处要对齐。新链路导读见 docs/onboarding.md §5。
 */
import { BrowserWindow, type WebContents } from "electron";
import path from "node:path";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  DEFAULT_MAX_STEPS,
  classifyError,
  errorTextOf,
  exceptionVerdict,
  effectiveContextWindow as effectiveContextWindowOf,
  isRememberedPermission,
  judgeSummaryRound,
  lookupModelCatalog,
  runChatStream as runChatStreamCore,
  modelFamilyKey,
  calibrationRatio,
  countTextTokens,
  prepareCompaction as prepareCompactionOf,
  withFileLists,
  type ChatStreamOptions as ChatStreamOptionsCore,
  type ChatStreamResult,
  type CompactionPreparation,
  type CompactionRow,
  type CompactionState,
  type CompactionVerdict,
  type PrepareCompactionInput,
  type SummaryRequestInput,
  type SummaryRoundOutcome,
} from "@tianshu/core";
import prisma from "../../../commons/prisma-client";
import {
  skillsDir,
  attachmentsDir,
  libraryDir,
  appDataHome,
} from "../../../commons/paths";
import Log from "../../../commons/Log";
import { handleUser } from "../../../commons/ipc-user";
import { registerEnvIpc } from "./chat-env-ipc";
import { isExternalReadAllowed } from "./external-file-gate";
import { registerWorkspaceIpc } from "./chat-workspace-ipc";
import {
  ChatPermissionCenter,
  type FullSessionGrant,
  type RememberedToolGrant,
} from "./chat-permission-center";

// 类型 re-export 保老 import 链（载荷类型随实现迁 chat-permission-center）
export type { FullSessionGrant, RememberedToolGrant };
import { createLangChainAgentRunner } from "./agent-runner";
import { parseBlocks, serializeBlocks, type ImageBlock } from "./blocks";
import type { MessageBlock, SkillRefBlock } from "@tianshu/protocol";
import { mergeParams, type ChatModelParams } from "./param-merge";
import {
  assembleChatContext,
  type ChatAssembly,
  type ChatCompactionAssembly,
  type ChatContextView,
} from "./chat-context-assembly";
import { streamAndPersist, type TurnResult } from "./chat-stream-orchestrator";
// 自动压缩的阈值 / 冷却带常量、判定与结算（CH4）和失败提示 chunk 的形状
// 单份在策略模块；探测、压缩轮与 notice 的发送在下方压缩接线处
import {
  createCompactionPolicy,
  compactionFailureNotice,
  type CompactionProbe,
  type NoticeChunk,
} from "./compaction-policy";
import {
  AUTO_COMPACT_DIRECTIVE,
  COMPACT_DIRECTIVE,
  isCompactDirective,
  isCompactDirectiveRow,
} from "./compaction-directive";
import {
  allowExpertRecommend as allowExpertRecommendOf,
  collectChatToolDefinitions,
  memberChatModel as memberChatModelOf,
} from "./chat-toolset";
import {
  lastUserMessageId,
  respondApprovalRemember as respondApprovalRememberImpl,
  restorePendingApprovals as restorePendingApprovalsImpl,
  restoredApprovalItemOf,
  resumeRestoredApproval as resumeRestoredApprovalImpl,
} from "./chat-approval-resume";
import {
  chatHandoverSummary,
  generateChatTitle,
  polishChatText,
  titleCompletionText,
  type SessionModelCtx,
  type TitleCompletionCtx,
} from "./chat-aux-completions";
import {
  appendRequestContext,
  appendSyntheticUserTurn,
  joinContextParts,
} from "./request-context";
import {
  hooks,
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
} from "../hooks/hook-service";
import {
  estimateMessageTokens,
  estimateReserveTokens,
} from "./history-truncate";
import { trimHistoryToolOutputs } from "./tool-output-trim";
import {
  computeUsageBreakdown,
  summarizeMemberUsage,
  type ContextUsageBreakdown,
} from "./context-usage";
import { imageAttachmentBlocks, stageOutgoingImages } from "./workspace-files";
import {
  broadcastFileChangedFor,
  notifyLibraryFileWritten,
} from "../file-window/file-write-ipc";
import { grantedPathsOf, grantedSyncOf } from "../file-window/granted-paths";
import { emitChatChunk } from "../../face/chat-tap";
import { createChatModel } from "../orchestration/langchain-model-factory";
import {
  chatThreadId,
  chatThreadLastCheckpointAt,
  deleteChatThread,
  deleteChatThreadsBySession,
  latestPendingChatTurn,
  type PendingChatTurn,
} from "../orchestration/checkpoint-store";
import { openProviderSecrets } from "../provider/provider-runtime";
import { toLangChainTools } from "../orchestration/langchain-tool-adapter";
import type { HandoverModelTextFn } from "./handover-summary";
import { SessionRepository, type AppendMessageParams } from "./session.repo";
import { sessionTranscripts } from "./session-transcript";
import {
  messageIdOf,
  type TruncateInput,
  type TurnKind,
} from "@tianshu/core/session-transcript";
import { registerTools } from "../agent/tool-registry";
import {
  WORKFLOW_CREATOR_SKILL_NAME,
  type ToolGroupGate,
} from "../agent/tool-groups";
import { loadSkills, type SkillInfo } from "../agent/skill-loader";
import { makePlanTools } from "../agent/plan-tools";
import { makeWidgetTool } from "../agent/widget-tool";
import {} from "../agent/mcp-manager";
import { makeLibrarySearchTool } from "../agent/library-search-tool";
import { makeHistorySearchTool } from "../agent/history-search-tool";
import {
  makeShowChartTool,
  makeShowSummaryTool,
  makeShowTableTool,
} from "../agent/display-tools";
import { makeConfirmFormTool } from "../agent/confirm-form-tool";
import { confirmForms } from "../agent/confirm-registry";
import {} from "../agent/dispatch-member-tool";
// 成员 agent 循环装配（A2 批 Task 1）：runMemberAgent + 装配素材类型
import { type MemberAssembly } from "../agent/member-loop";
import {} from "../agent/create-expert";
import { filterDisabledSkills } from "../skill/skill-sync";
import type { ToolDefinition } from "../agent/file-tools";
import {
  ApprovalCoordinator,
  type ApprovalPendingMeta,
} from "../agent/approval";
import { createPrismaApprovalStore } from "../agent/approval-store";
import {
  BULK_DELETE_THRESHOLD_DEFAULT,
  type AgentStreamOptions,
} from "../agent/tool-gate";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import {} from "../../project/project-prompt";
import type ProjectRepository from "../../project/project.repo";
import type {
  ChatSendParams,
  ChatStatusResult,
  ChatStreamChunk,
  PolishStyle,
  // A2 批 Task 6：待审行 wire 契约单份（chat.api re-export 同型）
  RestoredApprovalItem,
} from "../../../../src-react/domains/ai/api/chat.api";
import type { SecurityEventSink } from "../../../../src-react/domains/security/model/types";
import { commandGate } from "../../security/command-gate";
import { fileGate } from "../../security/file-gate";
import type { BackupFileResult } from "../../security/file-history";
import { recordToolCall } from "../monitor/monitor-events";

/** 会话消息行（regenerate / editAndResend 定位与截断共用） */
type ChatMessageRow = Awaited<
  ReturnType<typeof prisma.message.findMany>
>[number];

/** 删尾留痕入参（TR 批）：显式 truncate（墓碑只标已录行）+ 编辑重发的
 *  改写以 rev+1 重录 + 压缩点被删时记 clear 边界（clearsCompact 由调用方
 *  单次算定——留痕判定与清摘要行为同源一值） */
export function tailTruncateInput(
  rows: ChatMessageRow[],
  keepUpToIndex: number,
  tailIds: number[],
  clearsCompact: boolean,
  turnKind: "regenerate" | "editResend",
): TruncateInput {
  const keepId = rows[keepUpToIndex]?.id ?? null;
  return {
    reason: turnKind === "editResend" ? "editAndResend" : "regenerate",
    keepUpToMessageId: keepId,
    deletedMessageIds: tailIds,
    ...(turnKind === "editResend" ? { rewrittenMessageId: keepId } : {}),
    ...(clearsCompact ? { compactTrigger: "clear" as const } : {}),
  };
}

/**
 * 用户消息的落库块（原 sendRound 内联段，随会话压缩加固批 1 的
 * persistUserTurn 拆分迁出）：skill_ref 引用块前置（组装侧 loadSkill 展开注入，
 * 消息库只存技能名不膨胀）→ file_ref 内容注入式文件引用块（内容随块——core
 * 组装侧直取展开旧前缀口径，渲染零泄漏）→ 正文 text 块 → 图片附件块
 */
function userTurnBlocks(
  params: ChatSendParams,
  imageBlocks: MessageBlock[],
): MessageBlock[] {
  return [
    ...(params.skillRefs ?? []).map((name) => ({
      type: "skill_ref" as const,
      name,
    })),
    ...(params.contentRefs ?? []).map((ref) => ({
      type: "file_ref" as const,
      path: ref.path,
      content: ref.content,
    })),
    { type: "text", text: params.content },
    ...imageBlocks,
  ];
}

// plan_* 工具组静态注册进聚合 registry（模块加载一次；create_skill 经
// SkillRepository 构造注册先例）。项目会话专属——collectToolDefinitions
// 按会话归属过滤，非项目会话剔除；三工具均 write → 走统一两级审批门禁
registerTools(makePlanTools({ prisma }));
// show_widget：聊天面板可视化组件（渲染层消费 args，无工作空间依赖）
registerTools([makeWidgetTool()]);
// library_search（2026-11-01 审查余项⑨；批2 升级语义向量版）：chat 模型
// 检索资料库（library 集合语义检索，未建索引降级文件名关键词——用户级
// 能力无工作空间依赖——无工作空间白名单成员）
registerTools([makeLibrarySearchTool()]);
// search_history（spec 2026-11-02）：chat 模型检索历史会话——三级裁剪
// 均单向有损，本工具兜底回捞（用户级能力无工作空间依赖——同白名单）
registerTools([makeHistorySearchTool(prisma)]);
// show_table/show_summary：工作流查询结果的消息流渲染卡（demo 切片
// 2026-10-28）。门控进展示组（tool-groups，与工作流组同门），未开工作流
// 语境的会话不注入；未绑定目录的会话被 collectToolDefinitions 的无工作
// 空间过滤剔除（无 run_workflow 即无查询结果可渲染）
registerTools([
  makeShowTableTool(),
  makeShowSummaryTool(),
  makeShowChartTool(),
]);
// confirm_form：写类工作流执行前的人确认卡（切片 B 2026-10-29）——确认
// 后经 registry 直调 run_workflow 执行体（免双重审批，卡即人工门）；同门
// 展示组；delegates 同 plan tools 模块级装配口径
registerTools([
  makeConfirmFormTool({
    graphDefinition: prisma.graphDefinition as never,
    session: prisma.session as never,
  }),
]);

/** 回喂副本末尾追加合成 user 轮（Stop 续跑指令，不落库——裁定 R2）；没有续跑
 *  指令原样返回同一份上下文 */
function withTrailingUserTurn<T extends { history: ChatAssembly["history"] }>(
  ctx: T,
  trailingUserTurn?: string,
): T {
  return trailingUserTurn
    ? {
        ...ctx,
        history: appendSyntheticUserTurn(ctx.history, trailingUserTurn),
      }
    : ctx;
}

/**
 * 数据安全装配（SP4）：ChatService 构造注入，闭包实时读安全中心配置
 * （运行中改配置即生效）；缺席（测试/未接线）时走缺省值
 */
export interface ChatDataSafety {
  /** 图执行无会话传 null（备份落 0/ 目录，见 FileHistoryService.backupFile） */
  backupFile: (
    absPath: string,
    sessionId: number | null,
  ) => Promise<BackupFileResult>;
  deleteProtection: () => boolean;
  bulkDeleteThreshold: () => number;
}

/**
 * 流式执行入参/出参契约：定义在 @tianshu/core（RC-T4 随 runChatStream 剥出
 * 入包，packages/tianshu-core/src/run-chat-stream.ts）；此处按 mirror 域内
 * 真身收窄泛型（toolDefinitions=agent 域 ToolDefinition、agent=
 * AgentStreamOptions）并隐藏 toTools 注入点——适配器由下方包装层固定注入，
 * 既有调用方（streamAndPersist/automation-runner/单测）签名不变
 */
export type ChatStreamOptions = Omit<
  ChatStreamOptionsCore<ToolDefinition, AgentStreamOptions>,
  "toTools"
>;

export type { ChatStreamResult };

/**
 * 流式执行核心（实现已入 @tianshu/core，RC-T4）：mirror 装配薄包装——固定
 * 注入 toLangChainTools（工具适配依赖 agent/tool-gate 的 runToolCall 安全
 * 门/审批/审计链与 zod，electron 域闭包不入包，故经参数注入）。可注入
 * model 与工具，供单测；行为与剥出前逐行等价
 */
export async function runChatStream(
  options: ChatStreamOptions,
): Promise<ChatStreamResult> {
  return runChatStreamCore({
    ...options,
    toTools: toLangChainTools,
  });
}

/** SP6 系统授权卡载荷类型已随实现迁 chat-permission-center.ts
 *  （P1-7 第二刀 2026-12-02）——FullSessionGrant/RememberedToolGrant */

/**
 * 中断可恢复轮标记（A2 批 Task 4 裁定 3）：chat:status.resumableTurn 透出
 * 形态——渲染层据此渲染「从中断处继续」（resume 原流 = checkpoint 重放）
 */
export interface ResumableTurnInfo {
  turnKey: string;
  /** 最新 checkpoint 时间 ISO（尽力估计，uuid v6 时间戳）；解析失败 null */
  interruptedAt: string | null;
}

/** 流式工具态快照（chat:status 恢复渲染层 agent 态用，与 T6 store 同构） */
export interface ToolSnapshotState {
  toolName: string;
  args?: unknown;
  state: string;
  output?: string;
  argSummary?: string;
}

interface StreamSnapshot {
  text: string;
  thinking: string;
  tools: { order: string[]; map: Record<string, ToolSnapshotState> };
}

function emptySnapshot(): StreamSnapshot {
  return { text: "", thinking: "", tools: { order: [], map: {} } };
}

type ToolStreamChunk = Extract<
  ChatStreamChunk,
  { type: "tool-update" | "approval-request" }
>;

/** 最小依赖接口：禁用名单（测试可注入 stub）+ 工作流门控三列清单
 *  （可选成员——窄 stub 缺席时 workflow-creator 视为未启用；生产实例为
 *  SkillRepository，门控与 AssistantRepository 装配共用同一实例） */
type SkillDisabledLookup = {
  getDisabledNames(): Promise<Set<string>>;
  listGateStatus?(): Promise<
    Array<{ name: string; source: string; enabled: boolean }>
  >;
};

/** Stop 评估入参（编排器在 finish 之前回调，裁定 R59） */
interface StopEvaluation {
  /** 回合开始前最后一条 assistant 消息 id；无新输出不评估 */
  before: number | null;
  /** 续跑次数已达上限（R4）：评估照跑，续跑请求改为上限提示 */
  limitReached: boolean;
  stopHookActive: boolean;
}

/** 单轮编排入参（包装层逐轮给出） */
interface TurnRequest {
  kind: TurnKind;
  /** Stop 续跑指令（合成 user 轮，不落库——裁定 R2）；非续跑轮 undefined */
  trailingUserTurn?: string;
  /** 中断恢复参数（恢复轮首轮专用；续跑轮不沿用——Important-1） */
  resume?: { threadId: string; turnKey: string };
  /** 请求级上下文（宿主语境 + UserPromptSubmit 的 additionalContext） */
  requestSystem?: string;
  /** Stop 评估入参；undefined = 本轮不评估（压缩轮） */
  stop?: StopEvaluation;
  /** 摘要请求（CH9；压缩摘要轮专用）：固定系统提示词 + 一条 user 消息，不带工具 */
  summaryInput?: SummaryRequestInput;
  /** 首步溢出暂挂（CH15）：用户发送回合的首轮置真——首步即溢出时编排器不落
   *  行、不推终态，结局经 overflowHeld 交回服务层恢复；续跑轮与其余种类不置 */
  overflowHold?: boolean;
  /** 对控制端静默（CH15）：恢复用的压缩摘要轮置真——摘要轮的增量与它自己的
   *  终态都不发给界面 / 被控面订阅方、也不进流态快照（一次发送只有一个终态）；
   *  落库、转录、钩子与中止槽位照旧 */
  muted?: boolean;
  /** 本轮自己的终态不下发（ST2）：发送前自动压缩的摘要轮置真——增量照发，
   *  它的 finish / 带 quiet 的 error 不出主进程（这次发送的终态是原回答轮的）；
   *  结算完由 autoCompactRound 发 round-end(compaction) 过界。手动 /compact 与
   *  静默轮不置 */
  suppressTerminal?: boolean;
}

/**
 * 回合发射口（ChatService.turnEmitter 的产物）：交给编排器的 emit 与扣留登记。
 * held.finish = 本轮的 finish 按 ST3 扣下了、确实没有发出去——回合包装层据此
 * 决定续跑没有发生时要不要补推（按事实判断，不从「评估要求续跑」推断）
 */
interface TurnEmitter {
  emit(sessionId: number, chunk: ChatStreamChunk): void;
  held: { finish: boolean };
}

/**
 * 发送入口选项（终审修复波 A，Ruling P-8）：failureTerminal 为 "caller" 的入口
 * **在流失败时自己发终态**（审批恢复入口的 APPROVAL_RESUME_FAILED 是它唯一的
 * 失败提示，不能反过来压掉它）。契约：带标记的入口在流拒绝时必须自己发终态
 * ——现在成立：resumeTurn 的非 RESUME_THREAD_LOST 错误上抛进调用方 catch，
 * RESUME_THREAD_LOST 只在过界前抛出并降级到 send，send 的任何拒绝同样进外层
 * catch。回合包装层与 send() 的 catch 在过界之后抛错逃逸时不替它补推静默的
 * 终态 error（ST4 b 的例外，见 closeCrossedSend），扣下 finish 之后编排器异常
 * 逃逸的兜底（closeHeldTurn）同样不发；过界之后被「停止」的补推 finish 不受
 * 影响（ST4 a）。IPC 入口与被控面入口不传
 */
interface EntryOptions {
  failureTerminal?: "caller";
}

/** 「失败终态由调用方发」的入口标记（见 EntryOptions） */
const CALLER_TERMINAL: EntryOptions = { failureTerminal: "caller" };

/** 压缩触发来源：manual = /compact 指令 / IPC；auto = send 预算检测 */
type CompactTrigger = "manual" | "auto";

/** 可发送会话（会话可发送性首检的返回行）：send 的用户消息与压缩指令行落库
 *  共用这一形状 */
type SendableSession = Awaited<
  ReturnType<ChatService["assertSessionSendable"]>
>;

/** 压缩轮结局：验收判定（CH2），或前置段判定没有可摘要的内容——skipped（不落
 *  指令行、不跑摘要轮，两条路径各自结算） */
type CompactionRoundOutcome = CompactionVerdict | { kind: "skipped" };

/** 前置段产出的 request 分支：摘要请求、保留窗口与文件清单 */
type CompactionRequest = Extract<CompactionPreparation, { kind: "request" }>;

/** 压缩轮开场之前的提前收场结局：被停止，或没有可摘要的内容 */
type CompactionEarlyExit = { kind: "aborted" } | { kind: "skipped" };

/** 压缩轮的开场输入：可发送会话 + 有计划的前置段产物 */
interface CompactionOpening {
  session: SendableSession;
  preparation: CompactionRequest;
}

/** 压缩轮的调用语境（手动 / 自动两条路径给出的入参） */
interface CompactionRun {
  sessionId: number;
  userId: number;
  sender: WebContents | undefined;
  abort: AbortController;
  trigger: CompactTrigger;
  /** 对控制端静默（CH15）：恢复用的压缩轮为真——摘要轮的增量、它自己的终态
   *  与抛错时补发的终态都不出主进程；手动 /compact 与发送前自动压缩为假 */
  muted: boolean;
  /** 发送中途的压缩轮（ST2）：发送前自动压缩为真——与 muted 并列：muted 什么
   *  都不发，inSend 发增量、不发摘要轮自己的终态（含抛错时补发的那个），结算
   *  完发一次 round-end(compaction) 过界。手动 /compact 与静默的恢复轮为假 */
  inSend: boolean;
}

/**
 * 压缩段内部传递的对象：调用语境 + 前置段产物 + 指令行 id。前置段产物是摘要
 * 请求、保留窗口与文件清单——摘要轮与成功提交各取所需；指令行 id 是失败回滚
 * 的范围（替身库不带 id 时 undefined，回滚无从定位）
 */
interface CompactionAttempt extends CompactionRun {
  preparation: CompactionRequest;
  directiveId: number | undefined;
}

/** 压缩指令的发送参数：指令即一条不带请求级上下文的 ChatSendParams（落库
 *  为指令 user 行，行 id 供失败的摘要轮回滚定位范围）；自动触发时带
 *  「[自动压缩]」前缀落库——自动触发时用户并未输入指令，前缀标明该轮来源
 *  （主进程文案不适用 i18n，中文常量风格同 COMPACT_DIRECTIVE）。指令原文只
 *  落库、不进模型历史：摘要请求里的指令是另一套（CH9），成功时指令行在压缩
 *  点之下、失败时随本轮落的行一起回滚 */
function compactionDirective(
  sessionId: number,
  trigger: CompactTrigger,
): ChatSendParams {
  return {
    sessionId,
    content: trigger === "auto" ? AUTO_COMPACT_DIRECTIVE : COMPACT_DIRECTIVE,
  };
}

/** 被停止提示（CH5）：自动压缩轮被用户停止，本会话的自动压缩已暂停 */
const AUTO_COMPACT_STOPPED_NOTICE: NoticeChunk = {
  type: "notice",
  code: "AUTO_COMPACT_STOPPED",
  level: "warning",
};

/** 压缩无效提示（CH5）：压缩后成本仍 ≥ 80% 窗口（进入无效态时提示一次） */
const AUTO_COMPACT_INEFFECTIVE_NOTICE: NoticeChunk = {
  type: "notice",
  code: "AUTO_COMPACT_INEFFECTIVE",
  level: "warning",
};

/** 无需压缩提示（CH10）：手动压缩没有可摘要的内容——全部进得了保留窗口，或
 *  上一次压缩之后没有新行 */
const COMPACT_NOT_NEEDED_NOTICE: NoticeChunk = {
  type: "notice",
  code: "COMPACT_NOT_NEEDED",
  level: "info",
};

/** 溢出已恢复提示（CH15）：首步溢出的回合压缩后已自动重跑 */
const OVERFLOW_RECOVERED_NOTICE: NoticeChunk = {
  type: "notice",
  code: "CONTEXT_OVERFLOW_RECOVERED",
  level: "info",
};

/** 溢出恢复被停止提示（CH15）：首步溢出的恢复途中用户按了「停止」——本回合
 *  没有重跑，错误也没有落行 */
const OVERFLOW_RECOVER_STOPPED_NOTICE: NoticeChunk = {
  type: "notice",
  code: "CONTEXT_OVERFLOW_RECOVER_STOPPED",
  level: "warning",
};

/** 静默的摘要轮交给编排器的发射口与快照口（CH15）：什么都不做——摘要轮的
 *  增量既不推给界面 / 被控面订阅方，也不进「切回会话恢复」的流态快照。只管
 *  chunk 与快照预览：落库 / 转录 / 钩子 / 中止槽位不经过它们，照旧 */
const ignoreChunk = (): void => {};

/** 过界 chunk 的原因（ST1）：compaction = 发送前自动压缩的摘要轮结算完（预算
 *  计划阶段判定不压缩、提前收场时也发——同一个登记点）；continuation = Stop
 *  续跑的非末轮返回之后 */
type RoundEndReason = Extract<ChatStreamChunk, { type: "round-end" }>["reason"];

/**
 * 静默终态 error（quiet：渲染层照常收尾流态、不弹通用 toast——原因由随后的
 * notice 说明，或发起端另有 IPC 拒绝）：摘要轮编排器抛错后的补发（CH1）、
 * 过界之后本流抛错逃逸的补推（ST4 b）与扣下 finish 后编排器异常逃逸的兜底
 * （closeHeldTurn，生产不可达）共用；与同一轮 notice 的详情共用一处取文本
 * （非 Error 但带字符串 message 的对象不写成 [object Object]）
 */
function quietErrorChunk(error: unknown): ChatStreamChunk {
  return {
    type: "error",
    errorCode: classifyError(error),
    message: errorTextOf(error),
    quiet: true,
  };
}

/** 首步溢出恢复的语境（CH15）：暂挂那一轮的入参（会话、请求级参数与上下文）、
 *  用户、渲染层 sender、本流的中止控制器，以及编排器交回的两个收尾出口 */
interface OverflowRecovery {
  turn: ChatSendParams;
  userId: number;
  sender: WebContents | undefined;
  abort: AbortController;
  held: NonNullable<TurnResult["overflowHeld"]>;
}

export default class ChatService {
  private aborts = new Map<number, AbortController>();
  private snapshots = new Map<number, StreamSnapshot>();
  /**
   * 审批协调器（A1 批 Task 5 增持久化）：request 落行 / 决议·超时·收尾删行 /
   * 重启扫行恢复——恢复行决议经 resumeRestoredApproval 以新输入续跑新流
   * （消息级重建折中，原 LangGraph 流不恢复）
   */
  private approvals = new ApprovalCoordinator({
    persistence: createPrismaApprovalStore(),
    onRestoredDecision: (meta, approved) =>
      void this.resumeRestoredApproval(meta, approved),
  });
  /**
   * 引擎接缝（AR-T1）：LangChain runChatStream 桥接 AgentRunner 契约
   * （@tianshu/protocol agent-runner——AsyncIterable chunk 流 + approve）。
   * streamAndPersist 已切至 runner.run() 消费（AR-T2 焊实）；换基座
   * （DeepSeek harness 等）时第二实现替换此处注入即可——chunk 协议/
   * 审批流/UI 零改动
   */
  private readonly agentRunner = createLangChainAgentRunner({
    runStream: runChatStream,
    respond: (toolCallId, approved) =>
      this.approvals.respond(toolCallId, approved),
  });
  /** P3：会话工具权限中心（运行态 + 工具记忆持久面 + permission:* IPC；
   *  P1-7 第二刀迁出，实现单份 chat-permission-center.ts——deps 经箭头
   *  闭包延迟绑定，运行时调用时构造器参数属性已就绪） */
  private readonly permissionCenter = new ChatPermissionCenter({
    assertSessionOwned: (sessionId, userId) =>
      this.sessions.assertSessionOwned(sessionId, userId),
    assertWorkspaceOwned: (workspaceId, userId) =>
      this.sessions.assertWorkspaceOwned(workspaceId, userId),
    getSession: (sessionId) => this.sessions.getSession(sessionId),
    getWorkspace: (workspaceId) => this.sessions.getWorkspace(workspaceId),
    audit: (event) => this.auditSink?.(event),
  });
  /**
   * 会话级工作流意图（spec §20 项 B 第三信号）：read_skill 读过
   * workflow-creator 的会话自此开门——「使用即意图」。进程内存态
   * （重启清零，重读技能即恢复；会话删除不清理，量级为数字键可忽略）
   */
  private readonly workflowIntentSessions = new Set<number>();
  /** CU 批会话工具权限公有面（server-face 桥消费——归属校验同 IPC 口径） */
  async getAccessMode(
    sessionId: number,
    userId: number,
  ): Promise<"default" | "full"> {
    await this.sessions.assertSessionOwned(sessionId, userId);
    return this.permissionCenter.get(sessionId);
  }

  async setAccessMode(
    sessionId: number,
    mode: "default" | "full",
    userId: number,
  ): Promise<void> {
    await this.sessions.assertSessionOwned(sessionId, userId);
    this.permissionCenter.set(sessionId, mode);
  }
  /**
   * 自动压缩策略（会话压缩加固 CH4）：每次发送前要不要压缩的判定与压缩
   * 之后的结算（冷却基线 / 失败退避 / 停止暂停 / 压缩无效已提示标记），每
   * 会话一份内存态（重启丢失可接受——丢失只是允许再压，冷却带是防抖非安全
   * 语义；ChatService 没有会话删除的单一出口，不在此清理会话态）
   */
  private readonly compactionPolicy = createCompactionPolicy();
  /**
   * 非 vision 模型图片告警会话集（B4 批 Task 2，spec Goal 6 / C4 catalog
   * vision 消费——计数口径层）：每会话只告警一次；内存态（重启丢失仅
   * 是可能再告警一次，可接受）
   */
  private visionWarnedSessions = new Set<number>();

  /**
   * 非 vision 模型含 image 块告警（计数口径层，spec 设计决定 7：发送
   * 前置拦截维持 deferred）：查 model-catalog vision 能力。告警面（fix
   * round 1 勘误后的如实表述）：
   * - 目录**完全未收录**（lookupModelCatalog 返回 undefined）→ 不告警
   *   ——「完全不知道」≠「不支持」，防误报；
   * - 已收录且 vision 显式 true → 不告警；
   * - 已收录且 vision 未显式 true（显式 false 或已收录未声明 undefined）
   *   → 会话回喂（实际发送集）含 image 块时 Log.warn 一次/会话——对
   *   目录已收录但能力缺口模型温和提示
   */
  private warnIfImagesToNonVisionModel(
    sessionId: number,
    modelId: string,
    keptMessages: Array<{ blocks: MessageBlock[] }>,
  ): void {
    if (this.visionWarnedSessions.has(sessionId)) {
      return;
    }
    const catalog = lookupModelCatalog(modelId);
    if (!catalog || catalog.vision) {
      return;
    }
    const hasImage = keptMessages.some((m) =>
      m.blocks.some((b) => b.type === "image"),
    );
    if (!hasImage) {
      return;
    }
    this.visionWarnedSessions.add(sessionId);
    Log.warn(
      `模型 ${modelId} 目录未声明视觉能力，会话回喂含 image 块——发送可能被 provider 拒绝（B4 C4 catalog vision 消费）`,
    );
  }

  /**
   * 不支持工具模型已告警会话集（B2 批 Task 3，C4 catalog tools 消费——
   * 计数口径层）：每会话只告警一次；内存态（重启丢失仅是可能再告警一次，
   * 可接受）——形态对齐 visionWarnedSessions 先例
   */
  private toolsWarnedSessions = new Set<number>();

  /**
   * 不支持工具模型告警（计数口径层，B2 批 Task 3）：catalog 显式
   * `tools === false` 的判定在 collectToolDefinitions 装配入口（谓词单源
   * @tianshu/core modelSupportsTools），本方法只管一次/会话的告警去重。
   * 图执行 sessionId null 不经本面（图面 warn 键 run 级，见 core
   * graph-executor）。告警集只抑制重复告警不阻拦注入判定——换模型后
   * catalog 判定翻转时下一轮自然恢复注入
   */
  private warnIfToolsToUnsupportedModel(
    sessionId: number | null,
    modelId: string,
  ): void {
    if (sessionId === null || this.toolsWarnedSessions.has(sessionId)) {
      return;
    }
    this.toolsWarnedSessions.add(sessionId);
    Log.warn(
      `模型 ${modelId} 目录声明不支持工具调用（catalog tools: false），本轮不注入工具组——按纯聊天执行（B2 C4 tools 路由）`,
    );
  }

  constructor(
    private sessions: SessionRepository,
    private skillRepo?: SkillDisabledLookup,
    // 项目模块一期：项目会话 base 注入项目上下文（项目指令+挂载专家）；
    // repo 缺席（测试）时回退助手 prompt，行为与非项目会话一致
    private projectRepo?: ProjectRepository,
    // 审计事件出口（SP1）：Application 注入 auditLogService.append；
    // 缺席（测试/未接线）时全部回调静默空转，行为与接入前一致
    private auditSink?: SecurityEventSink,
    // 数据安全装配（SP4）：Application 注入备份/删除保护/批量阈值闭包；
    // 缺席（测试/未接线）时走缺省值，行为与接入前一致
    private dataSafety?: ChatDataSafety,
    // 运行时工具过滤（SP6 裁定 2）：Application 注入安全配置禁用清单闭包；
    // 缺席（测试）不滤，行为与接入前一致
    private runtimeFilter?: () => string[],
    // 转办交接摘要模型补全（批 12）：缺席走真实 LangChain invoke；
    // 测试注入 stub（memory-compiler ModelTextFn 同款模式）
    private handoverModelText?: HandoverModelTextFn,
  ) {
    this.registerHandlers();
    // 环境/工作空间能力桥 IPC（P1-7 拆分批 2026-12-02 自 registerHandlers
    // 迁出——file:*/skill:openDir/widget:capture 与 workspace:* 共 16 通道，
    // 与会话流编排无概念关系；箭头包装保 this 绑定）
    registerEnvIpc({
      getWorkspace: (workspaceId) => this.sessions.getWorkspace(workspaceId),
    });
    registerWorkspaceIpc({
      updateWorkspaceBoundDirectory: (workspaceId, directoryPath, userId) =>
        this.sessions.updateWorkspaceBoundDirectory(
          workspaceId,
          directoryPath,
          userId,
        ),
      createWorkspace: (params, userId) =>
        this.sessions.createWorkspace(params, userId),
    });
    // permission:* 十通道（P1-7 第二刀迁出，实现单份 chat-permission-center）
    this.permissionCenter.registerIpc();
  }

  private registerHandlers() {
    // v12 多用户隔离：用户数据通道统一 handleUser（token → userId），
    // 归属校验在会话/空间维度（不存在与他人所有同报错）
    handleUser("chat:send", (event, userId, params: ChatSendParams) =>
      this.send(params, userId, event.sender),
    );
    handleUser("chat:compact", (event, userId, sessionId: number) =>
      this.compact(sessionId, userId, event.sender),
    );
    handleUser(
      "chat:regenerate",
      (
        event,
        userId,
        sessionId: number,
        messageId?: number,
        requestSystem?: string,
      ) =>
        this.regenerate(
          sessionId,
          userId,
          messageId,
          event.sender,
          requestSystem,
        ),
    );
    // 编辑重发：改写目标 user 消息并删除其后全部，重跑流。requestSystem
    // 同 chat:regenerate——每轮请求级上下文不落库，重发要由调用方再带一次
    handleUser(
      "chat:editAndResend",
      (
        event,
        userId,
        sessionId: number,
        messageId: number,
        content: string,
        requestSystem?: string,
      ) =>
        this.editAndResend(
          sessionId,
          userId,
          messageId,
          content,
          event.sender,
          requestSystem,
        ),
    );
    handleUser("chat:stop", async (_, userId, sessionId: number) => {
      await this.sessions.assertSessionOwned(sessionId, userId);
      this.stop(sessionId);
    });
    handleUser("chat:status", async (_, userId, sessionId: number) => {
      await this.sessions.assertSessionOwned(sessionId, userId);
      return this.status(sessionId);
    });
    // 中断恢复（A2 批 Task 4）：手动继续——resume 原流（checkpoint null
    // 重入重放）。归属校验在 resumeTurn 内（getSession + userId 对齐）；
    // RESUME_THREAD_LOST 供渲染层 toast（按钮存在性由 status 驱动，直调
    // 的陈旧 turnKey 走同错不裸崩）
    handleUser(
      "chat:resumeTurn",
      (_, userId, sessionId: number, turnKey: string) =>
        this.resumeTurn(sessionId, turnKey, userId, _.sender),
    );
    // 上下文用量拆解（输入框环形指示器数据源）
    handleUser("chat:usage", (_, userId, sessionId: number) =>
      this.getUsageBreakdown(sessionId, userId),
    );
    // 落地页润色（新建任务 spec §4.3）：一次性非流式补全，不落库不建 session
    handleUser(
      "chat:polish",
      (
        _,
        userId,
        p: { workspaceId: number; text: string; style: PolishStyle },
      ) => this.polishText(p, userId),
    );
    // 转办交接摘要（批 12）：一次性补全不落库，摘要经弹框确认后另存待办
    handleUser("chat:handoverSummary", (_, userId, sessionId: number) =>
      this.handoverSummary(sessionId, userId),
    );
    // P1 审批决议：渲染层 → 主进程，resolve 挂起的 write 工具。
    // 审批卡产生于已校验归属的会话流内（toolCallId 一次性），运行态不落库；
    // handleUser 鉴权后 userId 亦不参与（工具执行时按会话归属校验）
    handleUser(
      "agent:approve",
      (_, _userId, toolCallId: string, approved: boolean) =>
        this.approvals.respond(toolCallId, approved),
    );
    // 确认卡决议（切片 B 2026-10-29）：confirm_form 挂起 → 渲染层
    // ConfirmFormCard 确认/取消——sessionId 键控（execute 阻塞整条流，
    // 一次会话至多一张待确认卡）；handleUser 鉴权后 userId 不参与
    // （工具执行时按会话归属校验，agent:approve 同口径）
    handleUser(
      "agent:confirmRespond",
      (
        _,
        _userId,
        sessionId: number,
        decision: {
          action: "confirm" | "cancel";
          values?: Record<string, string>;
        },
      ) =>
        confirmForms.respond(
          sessionId,
          decision.action === "confirm"
            ? { action: "confirm", values: decision.values ?? {} }
            : { action: "cancel" },
        ),
    );
    // permission:* 十通道已迁 chat-permission-center.registerIpc
    // （P1-7 第二刀 2026-12-02）——构造器尾部接线
  }

  /** 粘贴截图落盘根（与资料库 library/ 平级的数据根子目录） */
  private attachmentsRoot(): string {
    return attachmentsDir();
  }

  /**
   * 发送链图片收编入口（T11 泛化——多模态图片批）：查会话绑定 workspace
   * 目录（相对路径解析基）后交 stageOutgoingImages——attachments/library
   * 白名单外的用户显式路径全量收编进 attachments 根，新路径命中
   * imageAttachmentBlocks 白名单落正常 ImageBlock。绝对路径收编收口在
   * external-file-gate 授权门（选择器/拖拽登记过的路径才收编——渲染层
   * XSS 合成的任意 absPath 维持白名单降级占位，安全语义不变）；相对
   * 路径以 workspace 绑定目录为基（绑定即授权读）；收编失败保留原路径
   * （降级占位，发送不中断）
   */
  private async stageWorkspaceImages<T extends { absPath: string }>(
    session: { workspaceId?: number | null },
    images: T[],
  ): Promise<T[]> {
    let bound: string | undefined;
    if (session.workspaceId) {
      const workspace = await this.sessions.getWorkspace(session.workspaceId);
      const dir = workspace?.directoryPath?.trim();
      bound = dir ? normalizeWorkspacePath(dir) : undefined;
    }
    return stageOutgoingImages(
      attachmentsDir(),
      [attachmentsDir(), libraryDir()],
      bound,
      images,
      isExternalReadAllowed,
    );
  }

  /* ── permission 面（P1-7 第二刀）：实现已迁 chat-permission-center，
   *     此处保留 public 薄委托——server-face permission 面桥（结构子集
   *     消费）与 respondApprovalRemember 调用面零改动 ── */

  /** full 会话总览（server-face permission 面桥消费，与 IPC 同口径） */
  async listFullGrants(): Promise<FullSessionGrant[]> {
    return this.permissionCenter.listFullGrants();
  }

  /** 一键收回 full 会话（返回收回条数——server-face 面回 {revoked}） */
  revokeAllFull(): number {
    return this.permissionCenter.revokeAllFull();
  }

  /** 工具记忆列表（v12 限定本人空间；server-face 面桥消费） */
  async listRemembered(userId: number): Promise<RememberedToolGrant[]> {
    return this.permissionCenter.listRemembered(userId);
  }

  /** 撤销单条工具记忆（不存在/非本人空间幂等 no-op） */
  async revokeRemembered(id: number, userId: number): Promise<void> {
    return this.permissionCenter.revokeRemembered(id, userId);
  }

  /** 全部撤销工具记忆（返回撤销条数） */
  async revokeAllRemembered(userId: number): Promise<number> {
    return this.permissionCenter.revokeAllRemembered(userId);
  }

  private emit(sessionId: number, chunk: ChatStreamChunk) {
    // server-face tap 点（T10）：无论渲染层在场与否都先广播，
    // 供被控面（SSE/relay）订阅
    emitChatChunk(sessionId, chunk);
    // 渲染层全窗口广播（审批横幅卡死修复 2026-10-30）：被控面（移动端经
    // face）发起的会话无渲染层 sender，原 sender 单窗推送使桌面视图零
    // chunk——审批横幅只剩 chat:status 快照恢复、移动端应答后
    // tool-update 到不了渲染层，横幅永不消失（finish 同理卡 isStreaming）。
    // 订阅按 chat:stream:<sessionId> 通道自滤，非本会话视图零影响
    for (const win of BrowserWindow.getAllWindows()) {
      // 窗口可能已销毁：跳过推送，避免异常冒泡中断持久化与终止 chunk
      if (win.webContents.isDestroyed()) continue;
      win.webContents.send(`chat:stream:${sessionId}`, chunk);
    }
  }

  /**
   * 本流的过界登记（ST4，按中止控制器——一次发送从头到尾同一个）：在册 =
   * 已向控制端发过 round-end、此后还没有终态下发。终态一经下发即清登记（见
   * turnEmitter），所以同一次发送里不会出现第二个补推的终态；本流在过界
   * 之后抛错逃逸或被「停止」时据此补推终态（closeCrossedSend / emitHeldFinish），
   * 扣下 finish 后编排器异常逃逸的兜底（closeHeldTurn）推完终态同样清它
   */
  private readonly crossings = new WeakSet<AbortController>();

  /**
   * 失败终态由调用方发的入口登记（Ruling P-8，按中止控制器——按流隔离：
   * resumeRestoredApproval 是 fire-and-forget，会与别的会话的普通发送在时间上
   * 重叠，不能是实例级布尔）：在册 = 这条流的失败终态归调用方，回合包装层与
   * send() 的 catch 过界之后不替它补推静默的终态 error（见 closeCrossedSend），
   * 扣下 finish 之后编排器异常逃逸的兜底（closeHeldTurn）也不发；只影响这两处
   * 补推 error 的地方，补推 finish 不看它
   */
  private readonly callerTerminals = new WeakSet<AbortController>();

  /** 带「失败终态由调用方发」标记的入口（见 EntryOptions）：流注册之后登记本流的
   *  控制器 */
  private markCallerTerminal(
    abort: AbortController,
    entry?: EntryOptions,
  ): void {
    if (entry?.failureTerminal === "caller") this.callerTerminals.add(abort);
  }

  /** 过界（ST2 / ST3）：登记本流已过界并推 round-end——一次发送里的一轮到头
   *  了、后面还有轮次；同一流再次过界时登记已在（WeakSet，add 幂等） */
  private emitRoundEnd(
    sessionId: number,
    abort: AbortController,
    reason: RoundEndReason,
  ): void {
    this.crossings.add(abort);
    this.emit(sessionId, { type: "round-end", reason });
  }

  /**
   * 过界之后本流抛错逃逸（ST4 b：发送前自动压缩之后的落库段、续跑轮的预检
   * 段）：没登记过界就什么都不发（首轮就抛错的形态不变——发起端由 IPC 拒绝
   * 收尾）；登记过则先清登记（终态一经下发，过界标记作废——无论终态由谁发），
   * 本流的失败终态归调用方（callerTerminals 在册，见 EntryOptions）也不发
   * ——调用方必发自己的那条（审批恢复入口的 APPROVAL_RESUME_FAILED），这里再
   * 补推就是第二个终态；否则补推一条带 quiet 的终态 error，再由调用方上抛
   * ——没发起这次发送的控制端（被控面订阅方 / 其它窗口）也能收尾；发起端
   * 同时收到 chunk 与 IPC 拒绝，quiet 让它只弹一次（ST-R4）
   */
  private closeCrossedSend(
    sessionId: number,
    abort: AbortController,
    error: unknown,
  ): void {
    if (!this.crossings.delete(abort)) return;
    if (this.callerTerminals.has(abort)) return;
    this.emit(sessionId, quietErrorChunk(error));
  }

  /**
   * 续跑意图已登记而续跑没有发生（评估后的收尾窗口里、或下一轮起跑前被
   * 「停止」——R59′ 不空跑下一轮）：编排器按 ST3 扣下的那一轮 finish 由这里
   * 补推收场，控制端收到的终态仍恰一个；终态一经下发，本流的过界登记作废。
   * 调用方只在 runTurn 交回的 finishHeld 为真时调——「这一轮的 finish 确实没
   * 有发出去」是事实判断：信号在评估之后、发射之前就已置位的轮次 finish 已
   * 照发，再补推就是第二个终态
   */
  private emitHeldFinish(sessionId: number, abort: AbortController): void {
    this.crossings.delete(abort);
    this.emit(sessionId, { type: "finish" });
  }

  /**
   * 回合发射口（ST，按序判定）：① 静默轮（CH15 恢复用）什么都不发；② 发送前
   * 自动压缩的摘要轮（suppressTerminal）不发自己的终态（ST2——这次发送的终态
   * 是原回答轮的）；③ Stop 评估要求续跑、且发射时未被「停止」的那一轮不发
   * finish（ST3——回合包装层在该轮返回之后发 round-end(continuation)，续跑轮
   * 末尾才是这次发送的终态）；④ 将要发出的终态先清掉本流的过界登记（ST4——
   * 终态一经下发，过界标记作废）；⑤ 其余照发。首步溢出暂挂轮的 stop() /
   * fail()、手动 /compact 与被拦截的发送都不带上述标记，发射方式不变（ST5）。
   * 第 ③ 步扣下 finish 时在 held 里登记——回合包装层据此（而不是从「评估要求
   * 续跑」推断）决定续跑没有发生时要不要补推 finish
   */
  private turnEmitter(
    abort: AbortController,
    request: TurnRequest,
    continuing: () => boolean,
  ): TurnEmitter {
    const held = { finish: false };
    const emit = (sessionId: number, chunk: ChatStreamChunk): void => {
      if (request.muted) return;
      const terminal = chunk.type === "finish" || chunk.type === "error";
      if (terminal && request.suppressTerminal) return;
      if (chunk.type === "finish" && !abort.signal.aborted && continuing()) {
        held.finish = true;
        return;
      }
      if (terminal) this.crossings.delete(abort);
      this.emit(sessionId, chunk);
    };
    return { emit, held };
  }

  /**
   * 面板联动装配（web 工具 browse）：组装后字段注入而非
   * resolveAgentOptions 传参——assembleContext 与用量拆解（chat:usage，
   * 无 sender 也不执行工具）共用，sender 仅会话流可得；agent 每请求新建
   * 对象，就地补字段不外溢。sender 销毁安全（与 emit 同守卫）；sessionId
   * 由闭包补进 payload
   */
  private bindEmitPanel(
    agent: AgentStreamOptions,
    sessionId: number,
    sender?: WebContents,
  ): void {
    agent.emitPanel = sender
      ? (event, payload) => {
          if (event !== "detailPanel:openBrowser") return;
          if (!sender.isDestroyed()) {
            sender.send(event, { sessionId, url: payload.url });
          }
        }
      : undefined;
  }

  /**
   * /compact 会话压缩(/compact 命令实现)：压缩轮（前置段算计划 → 摘要请求轮
   * 流式可见 → 按回合结局验收 CH2）：成功才一次写入 summary / 压缩点 / 保留
   * 窗口（压缩点 = 摘要那条 assistant 消息的 id）；失败删掉本轮落的行并经
   * notice 提示原因(CH3 / CH6)；没有可摘要的内容不落指令行、提示
   * COMPACT_NOT_NEEDED(CH10)。成功后写冷却基线——地板 ≥ 80% 的会话手动压完，
   * 下一次发送不会再立刻自动压(CH4)。判定失败不是异常：compact() 正常
   * resolve (IPC 与被控面路由契约不变)；会话校验 / 前置段装配等前置失败照旧
   * 拒绝。自动压缩不经这里（autoCompactIfBudgeted 直调 compactRound，结算另有
   * 一套）
   */
  async compact(
    sessionId: number,
    userId: number,
    sender?: WebContents,
  ): Promise<void> {
    const session = await this.sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      throw new Error("SESSION_NOT_FOUND");
    }
    // 并发检查前置：摘要轮开始前先挡（本流注册中止槽位的前提）
    if (this.aborts.has(sessionId)) {
      throw new Error("CONCURRENT_REQUEST");
    }
    const abort = new AbortController();
    this.aborts.set(sessionId, abort);
    try {
      await this.compactAndSettle(sessionId, userId, sender, abort);
    } finally {
      // 只释放本流注册（结算的 I/O 窗口内并发流可能已接管槽位）
      this.releaseAbort(sessionId, abort);
    }
  }

  /** 手动压缩主体（compact() 已校验会话、注册中止槽位）：压缩轮 → 结算。
   *  压缩轮前置段（会话校验 / 装配 / 指令行落库）的抛错原样上抛——compact()
   *  拒绝并释放槽位 */
  private async compactAndSettle(
    sessionId: number,
    userId: number,
    sender: WebContents | undefined,
    abort: AbortController,
  ): Promise<void> {
    const outcome = await this.compactRound(
      sessionId,
      userId,
      sender,
      abort,
      "manual",
    );
    await this.settleManualCompaction(sessionId, userId, outcome);
  }

  /**
   * 压缩执行体（手动 /compact 与 send 自动压缩共用；调用方已注册 abort）：
   * 会话校验 → 前置段（CH10 / CH11：summary 视图读原始行、算压缩计划）→
   * PreCompact（HK，摘要轮之前；仅记录，门面自吞错，随「停止」收割）→ 指令行
   * 落库（取行 id 供回滚）→ 摘要轮（CH9 专用请求）→ 验收 → 成功回填 / 非成功
   * 回滚。库里的压缩态在成功之前不动（CH1 原子化）。没有可摘要的内容（全部进
   * 得了保留窗口，或上一次压缩之后没有新行）在前置段就收场：返回 skipped——
   * 不触发 PreCompact、不落指令行、不跑摘要轮，结局由两条路径各自结算；前置段
   * 装配期间与 PreCompact 评估期间被「停止」同样在落指令行之前收场（返回
   * aborted：手动不提示，自动按被停止结算——不为一次不会发生的压缩触发 hook、
   * 落指令行再回滚），且中止复核先于 skipped 的判定。压缩轮期间中止槽位由本流
   * 持有：编排器的 onStreamEnd 对压缩轮不释放（见 runTurn），回填与回滚的真实
   * I/O 期间并发流进不来；摘要轮返回之后、结算之前的重注册只是防御（槽位不该
   * 空着；已被并发流接管时不覆盖），最终清理归调用方。只有前置段（会话校验 /
   * 装配 / PreCompact / 指令行落库——此时没有可回滚的行）会抛错。会话校验先于
   * PreCompact（与无头端对齐）：被拒的请求（归档 / 不属本人）与被跳过的压缩都
   * 不触发 hook；send() 同样先校验可发送性再评估 hook。muted（CH15）为真的
   * 压缩轮对控制端静默——首步溢出的恢复用：摘要轮的增量、它自己的终态与抛错
   * 时补发的终态都不出主进程（控制端把一次发送中途的第一个 finish 当作发送
   * 结束），指令行 / 摘要行落库、压缩态提交 / 回滚、转录与钩子照旧。inSend
   * （ST2）为真的压缩轮（发送前自动压缩）发增量、不发摘要轮自己的终态——
   * 过界与结算提示由 autoCompactRound 在这一轮返回之后发
   */
  private async compactRound(
    sessionId: number,
    userId: number,
    sender: WebContents | undefined,
    abort: AbortController,
    trigger: CompactTrigger,
    muted = false,
    inSend = false,
  ): Promise<CompactionRoundOutcome> {
    const opening = await this.planCompactionRound(sessionId, userId, abort);
    if ("kind" in opening) return opening;
    // 调用语境（字段与 CompactionRun 同形，openCompaction 按该类型收）
    const run = { sessionId, userId, sender, abort, trigger, muted, inSend };
    const attempt = await this.openCompaction(run, opening);
    if ("kind" in attempt) return attempt;
    const round = await this.runSummaryRound(attempt);
    this.holdAbortSlot(sessionId, abort);
    return this.settleSummaryRound(attempt, round);
  }

  /**
   * 压缩轮的前半段：会话校验 → 前置段 → 收场判定。中止复核先于「没有可摘要
   * 的内容」：前置段装配是一个 await 窗口，期间按了「停止」就按被停止交结算
   * ——计划恰是 nothing 时也一样（否则自动路径会为一次没发生的压缩按成功结算：
   * 写冷却基线、弹「压缩无效」，也不因被停止而暂停）。有计划交回开场输入
   */
  private async planCompactionRound(
    sessionId: number,
    userId: number,
    abort: AbortController,
  ): Promise<CompactionEarlyExit | CompactionOpening> {
    const session = await this.assertSessionSendable(sessionId, userId);
    const preparation = await this.prepareCompaction(sessionId, userId);
    if (abort.signal.aborted) return { kind: "aborted" };
    if (preparation.kind === "nothing") return { kind: "skipped" };
    return { session, preparation };
  }

  /**
   * 前置段（CH10 / CH11）：summary 视图装配读原始行——不按压缩点过滤，迭代式
   * 压缩的计划输入是会话的全部原始行（含上一次保留窗口里的行）；压缩指令行在
   * 这里剔除：不进摘要来源，也不进保留窗口候选。装配抛错（NO_MODEL 等）原样
   * 上抛
   */
  private async prepareCompaction(
    sessionId: number,
    userId: number,
  ): Promise<CompactionPreparation> {
    const ctx = await this.assembleContext(
      sessionId,
      userId,
      undefined,
      "summary",
    );
    return prepareCompactionOf(this.compactionPlanInputOf(ctx));
  }

  /**
   * 共享包压缩计划的入参（前置段装配的产物）。预算按生效窗口、输出上限与普通
   * 回合的系统提示词算（装配期拿不到工具集，不计工具定义的开销）；计数按生效
   * 模型族的校准比率（与发送路径的截断与探测同口径——模型引用字段照
   * chat-stream-orchestrator 的 modelFamilyKey 入参）；now 给摘要请求一行当前
   * 时间（模型没有时钟，CH12 要求关键事项的发生日期原样保留）
   */
  private compactionPlanInputOf(
    ctx: ChatCompactionAssembly,
  ): PrepareCompactionInput {
    return {
      rows: this.compactionRowsOf(ctx),
      state: this.compactionStateOf(ctx.session),
      contextWindow: this.effectiveContextWindow(ctx.modelRow, ctx.providerRow),
      maxTokens: ctx.merged.maxTokens,
      system: ctx.baseSystem,
      calibration: {
        providerType: ctx.providerRow.type,
        modelName: ctx.modelRow.modelId,
      },
      now: new Date(),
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
  private compactionStateOf(session: ChatAssembly["session"]): CompactionState {
    return {
      summary: session.summary,
      compactedUpToId: session.compactedUpToId,
      keptFromId: session.compactedKeptFromId,
      keptToId: session.compactedKeptToId,
    };
  }

  /**
   * 有计划才走到这里：PreCompact → 指令行落库（文案是落库的那套——界面稳定，
   * 也保住「压缩指令轮豁免」；发给模型的指令是另一套，只在摘要请求里）。
   * PreCompact 之后复核一次中止信号：配了 hook 时它最长 60 秒，期间按了「停止」
   * 就不为一次不会发生的压缩落指令行（否则摘要轮带着已中止的信号空跑，再回滚
   * 这一轮、多留一轮空的回合留痕）。压缩段内部传递的对象在此成形
   */
  private async openCompaction(
    run: CompactionRun,
    opening: CompactionOpening,
  ): Promise<{ kind: "aborted" } | CompactionAttempt> {
    const { sessionId, trigger, abort } = run;
    await hooks().preCompact({ sessionId, trigger, signal: abort.signal });
    if (abort.signal.aborted) return { kind: "aborted" };
    const directive = compactionDirective(sessionId, trigger);
    const directiveId = await this.persistUserTurn(
      directive,
      opening.session,
      run.userId,
    );
    return { ...run, preparation: opening.preparation, directiveId };
  }

  /** 摘要轮返回之后、结算之前的重注册（防御）：槽位不该空着；已被并发流接管
   *  （里面是别的流的控制器）时不覆盖 */
  private holdAbortSlot(sessionId: number, abort: AbortController): void {
    if (!this.aborts.has(sessionId)) {
      this.aborts.set(sessionId, abort);
    }
  }

  /**
   * 摘要轮（CH9 专用请求：不带工具、系统提示词固定、一条 user 消息——经 runTurn
   * 的 summary 视图快路径装配；流式可见、落 assistant 行、usage 埋点、转录留痕
   * 全部复用）。直接走单轮编排而不经回合包装：包装对压缩轮只是转一手（不评估
   * Stop、不续跑），中止槽位在压缩轮里全程由本流持有。吞编排器异常进 error——
   * 回滚范围取「id ≥ 指令行」，不依赖 assistant 行 id；终态 chunk 由结算处在
   * 回滚之后补发（见 emitSummaryRoundCrash）
   */
  private async runSummaryRound(
    attempt: CompactionAttempt,
  ): Promise<SummaryRoundOutcome> {
    try {
      return { result: await this.summaryTurn(attempt) };
    } catch (error) {
      return this.noteSummaryRoundCrash(attempt.sessionId, error);
    }
  }

  /** 摘要请求的单轮编排调用（不经回合包装）：交回回合结局供验收；静默的
   *  压缩轮把 muted 带给单轮编排——编排器的 emit 换成不发的发射口；发送前
   *  自动压缩的摘要轮带 suppressTerminal——增量照发、自己的终态不下发（ST2） */
  private async summaryTurn(
    attempt: CompactionAttempt,
  ): Promise<TurnResult | undefined> {
    const turn = await this.runTurn(
      attempt.sessionId,
      attempt.userId,
      attempt.abort,
      attempt.sender,
      undefined,
      DEFAULT_MAX_STEPS,
      {
        kind: "compact",
        summaryInput: attempt.preparation.input,
        muted: attempt.muted,
        suppressTerminal: attempt.inSend,
      },
    );
    return turn.result;
  }

  /**
   * 摘要轮以编排器抛错收场：记一条带原始错误的日志，交回抛错回执（终态
   * chunk 不在这里发——见 emitSummaryRoundCrash）
   */
  private noteSummaryRoundCrash(
    sessionId: number,
    error: unknown,
  ): SummaryRoundOutcome {
    Log.warn(`压缩摘要轮编排器抛错 (session ${sessionId})`, error);
    return { result: undefined, error };
  }

  /**
   * 摘要轮以编排器抛错收场时补发终态 chunk（回执带 error 才发——提交失败改判
   * 出来的 exception 已有编排器推过的终态 chunk，不能重复发）：异常逃逸路径
   * 编排器不推终态 chunk，此前有增量输出的话界面会停在流式态直到切走会话。
   * 静默 error（quiet：渲染层照常收尾流态、不弹通用 toast，原因由随后的 notice
   * 说明）。必须在回滚之后发：渲染层收到终态 error 即重拉会话状态刷新「从中
   * 断处继续」标记——回滚前发会读到还没清掉的 thread。静默的压缩轮（CH15
   * 恢复用）不发：这次发送的终态由服务层按恢复结局收尾（提示 + 重跑的
   * finish，或被停止的 finish，或暂挂轮照普通错误轮的 error）。发送前自动压缩
   * 的摘要轮（inSend，ST2）同样不发：这一轮的终态是原回答轮的，结算完由
   * autoCompactRound 发 round-end(compaction) 过界
   */
  private emitSummaryRoundCrash(run: CompactionRun, error: unknown): void {
    if (error === undefined || run.muted || run.inSend) {
      return;
    }
    this.emit(run.sessionId, quietErrorChunk(error));
  }

  /**
   * 摘要轮结算（CH2 验收 / CH3 回滚）：编排器抛错判 exception，否则按回合
   * 结局判定；成功回填（抛错改判 exception）；非成功删掉本轮落的行，之后才给
   * 以编排器抛错收场的摘要轮补发终态 chunk（次序原因见 emitSummaryRoundCrash）
   */
  private async settleSummaryRound(
    attempt: CompactionAttempt,
    round: SummaryRoundOutcome,
  ): Promise<CompactionVerdict> {
    let verdict = judgeSummaryRound(round);
    if (verdict.kind === "success") {
      verdict = await this.commitOrRejudge(
        attempt,
        verdict,
        round.result?.savedMessageId,
      );
    }
    if (verdict.kind !== "success") {
      await this.rollbackCompaction(attempt.sessionId, attempt.directiveId);
      this.emitSummaryRoundCrash(attempt, round.error);
    }
    return verdict;
  }

  /**
   * 成功判定的提交。改判（回滚）范围只有「写 summary / 压缩点 / 保留窗口」这一
   * 步：抛错判 exception 交调用方回滚；写入成功之后的留痕与通知在改判范围之外
   * （见 commitCompaction），即便抛出也不会触发回滚。判成功却拿不到摘要行 id
   * （judgeSummaryTurn 的成功前提是有 assistant 行，目前不可达）同样判 exception
   * 走回滚——不让指令行静默留在历史里
   */
  private async commitOrRejudge(
    attempt: CompactionAttempt,
    verdict: Extract<CompactionVerdict, { kind: "success" }>,
    rowId: number | undefined,
  ): Promise<CompactionVerdict> {
    if (rowId === undefined) {
      return exceptionVerdict(new Error("摘要 assistant 行 id 缺席"));
    }
    try {
      await this.commitCompaction(attempt, verdict.summaryText, rowId);
    } catch (error) {
      // 详情截到 500 字符之后，原始错误的全文只在这条日志里留
      Log.warn(`压缩态写入失败 (session ${attempt.sessionId})`, error);
      return exceptionVerdict(error);
    }
    return verdict;
  }

  /**
   * 成功回填（CH1 原子化：库里的摘要到这里才一次写入四列——摘要正文尾部带
   * 文件清单 CH12、压缩点、保留窗口两列 CH11）→ 转录 compact_boundary（CH8：一次
   * 成功压缩只有一条，trigger 为 manual / auto）→ HK noteCompact。只有第一步会
   * 抛错（交调用方改判 exception 并回滚）；后两步是留痕与通知，各自兜错——
   * 压缩态已写入，不因它们抛错而回滚
   */
  private async commitCompaction(
    attempt: CompactionAttempt,
    summaryText: string,
    summaryMessageId: number,
  ): Promise<void> {
    const { sessionId, trigger, preparation } = attempt;
    await this.sessions.updateSummary(
      sessionId,
      withFileLists(summaryText, preparation.fileLists),
      summaryMessageId,
      preparation.kept,
    );
    this.noteCompactionCommitted(sessionId, trigger);
  }

  /**
   * 压缩态写入之后的留痕与通知：转录 compact_boundary、HK noteCompact（下一
   * 回合补发 SessionStart(source=compact) 并刷新常驻上下文）。两道门面本就
   * fail-open，这里再兜一层只记日志——「压缩态写入后不再抛错」不依赖门面的
   * 实现约定
   */
  private noteCompactionCommitted(
    sessionId: number,
    trigger: CompactTrigger,
  ): void {
    try {
      void sessionTranscripts().recordCompact(sessionId, trigger);
    } catch (e) {
      Log.warn(`压缩转录留痕失败 (session ${sessionId})`, e);
    }
    try {
      hooks().noteCompact(sessionId);
    } catch (e) {
      Log.warn(`压缩完成通知失败 (session ${sessionId})`, e);
    }
  }

  /**
   * 失败回滚（CH3）：删掉本轮落的行（指令 user 行 + 摘要 assistant 行）——
   * 范围取「本会话 id ≥ 指令行」：压缩期间中止槽位由本流持有（摘要轮不经回合
   * 包装；编排器收尾对压缩轮不释放——见 runTurn，释放归调用方），没有别的流
   * 往这个会话写行，编排器抛错拿不到 assistant 行 id 时同样成立；删行成功后清
   * 本会话的残留 thread 与转录对账一次（既有规则落墓碑；对账在删行的 try 之外
   * ——它自吞错，也不会被记成「删行失败」）。删行抛错只记日志——回滚失败不炸
   * 原发送
   */
  private async rollbackCompaction(
    sessionId: number,
    directiveId: number | undefined,
  ): Promise<void> {
    if (directiveId === undefined) {
      return;
    }
    try {
      await prisma.message.deleteMany({
        where: { sessionId, id: { gte: directiveId } },
      });
    } catch (e) {
      Log.warn(`压缩回滚删行失败 (session ${sessionId})`, e);
      return;
    }
    await this.clearResidualThread(sessionId);
    void sessionTranscripts().sync(sessionId);
  }

  /**
   * 回滚后清本会话的残留 thread：摘要轮以编排器异常逃逸收场时编排器不删
   * thread，留着客户端会出「从中断处继续」、点下去续出一条没有指令行的孤儿
   * assistant 消息。best-effort，失败只记日志
   */
  private async clearResidualThread(sessionId: number): Promise<void> {
    try {
      await deleteChatThreadsBySession(sessionId);
    } catch (e) {
      Log.warn(`压缩回滚清残留 thread 失败 (session ${sessionId})`, e);
    }
  }

  /**
   * 中断恢复·手动继续（A2 批 Task 4 裁定 2/3）：resume 原流——对探测出的
   * pending thread 做引擎 null 重入（checkpoint 重放：已完成节点不重执行、
   * 已生成内容不重喂），续跑产出照常流式推送 + 落单条 assistant 消息行
   * （M-3：resume 段落单行，内容连续性来自 checkpoint）。守卫：并发流/
   * 会话归属/归档；checkpoint 缺失或幽灵（I-2：thread 早于会话行）抛
   * RESUME_THREAD_LOST（审批决议路径据此降级续新流，手动按钮路径 toast）。
   * entry（EntryOptions）：失败终态由调用方发的入口标记——审批恢复入口传
   * { failureTerminal: "caller" }，IPC 入口不传
   */
  async resumeTurn(
    sessionId: number,
    turnKey: string,
    userId: number,
    sender?: WebContents,
    entry?: EntryOptions,
  ): Promise<void> {
    if (this.aborts.has(sessionId)) {
      throw new Error("CONCURRENT_REQUEST");
    }
    const abort = new AbortController();
    this.aborts.set(sessionId, abort);
    this.markCallerTerminal(abort, entry);
    try {
      const session = await this.sessions.getSession(sessionId);
      if (!session || session.userId !== userId) {
        throw new Error("SESSION_NOT_FOUND");
      }
      // 归档会话只读（send 同口径）
      if (session.archivedAt) {
        throw new Error("ARCHIVED_SESSION");
      }
      const threadId = chatThreadId(sessionId, turnKey);
      const lastAt = await chatThreadLastCheckpointAt(threadId);
      if (
        lastAt === null ||
        // I-2 幽灵缝（直调通道同过滤）：thread 早于会话行 = id 复用孤儿，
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
            Log.warn(`chat 孤儿 thread 清扫失败 (session ${sessionId})`, e);
          }
        }
        throw new Error("RESUME_THREAD_LOST");
      }
      await this.streamAndPersist(
        sessionId,
        userId,
        abort,
        sender,
        undefined,
        undefined,
        DEFAULT_MAX_STEPS,
        { threadId, turnKey },
        "resume",
      );
    } catch (error) {
      // 早期失败清理注册（send 同口径）；streamAndPersist 的 finally 已清
      // 理时此处为幂等空操作；只释放本流注册（I/O 窗口内并发流可能已接管）
      this.releaseAbort(sessionId, abort);
      throw error;
    }
  }

  /** 发送入口（entry 见 EntryOptions：失败终态由调用方发的入口标记——审批恢复
   *  入口传 { failureTerminal: "caller" }，IPC 与被控面入口不传） */
  async send(
    params: ChatSendParams,
    userId: number,
    sender?: WebContents,
    entry?: EntryOptions,
  ): Promise<void> {
    // 并发检查必须是首条语句；AbortController 在首个 await 前注册，消除 TOCTOU 窗口
    // 业务错误 message 只传错误码（Electron invoke 拒绝时仅保留 message），渲染端映射 i18n
    if (this.aborts.has(params.sessionId)) {
      throw new Error("CONCURRENT_REQUEST");
    }
    const abort = new AbortController();
    this.aborts.set(params.sessionId, abort);
    this.markCallerTerminal(abort, entry);
    try {
      // 会话可发送性先于 hook 评估：不属本人 / 已归档的会话不评估 UserPromptSubmit
      await this.assertSessionSendable(params.sessionId, userId);
      // HK：UserPromptSubmit——自动压缩、模型切换与落库之前（拦截 = 零副作用）；
      // 评估随「停止」收割；收割后不压缩，用户消息照常落库、回合立即收尾
      //（与压缩轮内被停止同形）
      const hookContext = await this.hookPromptContext(params, abort.signal);
      if (!abort.signal.aborted) {
        // 自动压缩（spec §18 项 2）：在用户消息落库前——压缩完成后组装的
        // 历史已是「摘要+新尾部」，预算大幅释放；复用本次注册的 abort，
        // 压缩轮与原消息同生共死；失败退避 / 停止暂停并经 notice 提示
        // （CH4 / CH5），原发送照常放行（硬截兜底在包内 runChatStream 的
        // truncateHistory 环节）
        await this.autoCompactIfBudgeted(params, userId, sender, abort);
      }
      await this.sendRound(params, userId, sender, abort, "send", hookContext);
    } catch (error) {
      // 发送前自动压缩已过界（round-end 已发）而本流在这里抛错逃逸（落库段 /
      // 回合包装的兜底）：补推一条带 quiet 的终态 error 再上抛（ST4 b）——没
      // 过界则什么都不发；失败终态归调用方的入口（EntryOptions）也不发，由
      // 调用方自己发（审批恢复入口的 APPROVAL_RESUME_FAILED）
      this.closeCrossedSend(params.sessionId, abort, error);
      // 早期失败（会话不存在/未选模型等）也要清理注册，避免映射表泄漏；
      // streamAndPersist 的 finally 已清理时此处为幂等空操作；只释放本流
      // 注册（收尾 I/O 窗口内并发流可能已接管槽位）
      this.releaseAbort(params.sessionId, abort);
      throw error;
    }
  }

  /** 会话可发送性首检（send / sendRound 共用）：不属本人 → SESSION_NOT_FOUND
   *  （与他人所有同报错，不泄露存在性）；已归档 → ARCHIVED_SESSION（前端已
   *  禁入口，此处防手改直发）。返回会话行供后续装配 */
  private async assertSessionSendable(sessionId: number, userId: number) {
    const session = await this.sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      throw new Error("SESSION_NOT_FOUND");
    }
    if (session.archivedAt) {
      throw new Error("ARCHIVED_SESSION");
    }
    return session;
  }

  /**
   * 单轮发送体（send 用，调用方已注册 abort；压缩摘要轮不经这里——它自己
   * 持久化指令行取行 id）：请求级上下文拼进本轮参数、用户消息落库（见
   * persistSendTurn）→ 流式执行与持久化（streamRound）→ 首步溢出被编排器暂挂时
   * 恢复（CH15：结局带 overflowHeld 才进恢复段）
   */
  private async sendRound(
    params: ChatSendParams,
    userId: number,
    sender: WebContents | undefined,
    abort: AbortController,
    turnKind: TurnKind = "send",
    hookContext?: string,
  ): Promise<void> {
    const turn = await this.persistSendTurn(params, userId, hookContext);
    const result = await this.streamRound(
      turn,
      userId,
      abort,
      sender,
      turnKind,
    );
    const held = result?.overflowHeld;
    if (held) await this.recoverOverflow({ turn, userId, sender, abort, held });
  }

  /**
   * 发送前的装配与落库：会话校验 → 请求级模型选择 → 请求级上下文拼进本轮参数
   * （调用方 systemContext 接 hook 的 additionalContext，仅本轮——UserPromptSubmit
   * 已在 send() 评估，拦截 = 不进这里，此处只做拼接；落库轮与流式轮共用同一份）
   * → 用户消息落库。交回拼好的本轮参数供流式执行与首步溢出的恢复
   */
  private async persistSendTurn(
    params: ChatSendParams,
    userId: number,
    hookContext?: string,
  ): Promise<ChatSendParams> {
    const session = await this.assertSessionSendable(params.sessionId, userId);
    await this.applyRequestModel(params, userId);
    const turn: ChatSendParams = {
      ...params,
      systemContext: joinContextParts(params.systemContext, hookContext),
    };
    await this.persistUserTurn(turn, session, userId);
    return turn;
  }

  /** 请求级模型选择写入会话当前值（会话记住上次选择，spec §4.2） */
  private async applyRequestModel(
    params: ChatSendParams,
    userId: number,
  ): Promise<void> {
    if (params.modelId) {
      await this.sessions.setSessionModel(
        params.sessionId,
        params.modelId,
        userId,
      );
    }
  }

  /**
   * 指令 / 用户消息落库（send 的用户消息与压缩指令行共用）：图片块 →
   * appendMessage → 首条消息自动起标题。params.systemContext 须已是拼好的
   * 请求级上下文（sendRound 负责；压缩指令轮没有）。返回落库行 id——压缩轮
   * 据此定位失败回滚的范围（替身库不带 id 时 undefined，回滚无从定位）
   */
  private async persistUserTurn(
    params: ChatSendParams,
    session: SendableSession,
    userId: number,
  ): Promise<number | undefined> {
    const saved = await this.sessions.appendMessage({
      sessionId: params.sessionId,
      role: "user",
      blocks: await this.serializeUserTurn(params, session),
      assistantId: session.assistantId ?? undefined,
    } satisfies AppendMessageParams);
    const userMessageId = messageIdOf(saved);
    await this.sessions.autotitleIfDefault(
      params.sessionId,
      params.content,
      userId,
    );
    return userMessageId;
  }

  /**
   * 用户消息落库的 blocks JSON（原 sendRound 内联段迁出）：图片附件按
   * ImageBlock 存相对数据根路径（回喂时读盘转 image part；读不到的单图
   * 降级占位，不阻断整条消息）。workspace 图片先收编进 attachments（T11
   * 文件窗图片 tab：空间目录在数据根外，不收编会被白名单+防越根校验降级
   * 成「无法读取」占位）
   */
  private async serializeUserTurn(
    params: ChatSendParams,
    session: { workspaceId?: number | null },
  ): Promise<string> {
    const imageBlocks = await imageAttachmentBlocks(
      appDataHome(),
      [attachmentsDir(), libraryDir()],
      await this.stageWorkspaceImages(session, params.images ?? []),
    );
    return serializeBlocks(userTurnBlocks(params, imageBlocks));
  }

  /** 编排包装的固定参数调用点（sendRound 用；压缩摘要轮不经这里——见
   *  runSummaryRound。maxSteps / resume 缺省）：会话、请求级参数与请求级上下文
   *  （systemContext 已拼好）都取自 params；回传回合结局——首步溢出被暂挂的
   *  回合带 overflowHeld（CH15），由调用方接手恢复 */
  private async streamRound(
    params: ChatSendParams,
    userId: number,
    abort: AbortController,
    sender: WebContents | undefined,
    turnKind: TurnKind,
  ): Promise<TurnResult | undefined> {
    return this.streamAndPersist(
      params.sessionId,
      userId,
      abort,
      sender,
      params.overrides,
      params.systemContext,
      undefined,
      undefined,
      turnKind,
    );
  }

  /**
   * 首步溢出恢复（CH15）：暂挂的回合先走一次压缩轮，再按结局结算（见
   * settleOverflowRecovery）。两处提前收场：「停止」已落在暂挂轮的收尾窗口里
   * （编排器 finally 落 turn_end 的 I/O 期间）——不再校验会话、不装配压缩前置段，
   * 直接按被停止结局走；自动压缩处于暂停的会话（发送前自动压缩曾被停止，且
   * 此后没有手动压缩成功或换模型）——不自动恢复，暂挂轮照常报带建议的
   * CONTEXT_OVERFLOW（用户按「停止」就是不想压：不暂停就是每次超窗的发送都
   * 再来一遍，而压缩不可撤销）。恢复段全程持有中止槽位——首段结束时回合包装
   * 已释放，本函数头一句同步重注册（从释放到重新持有之间不插任何 await；槽位
   * 已被并发流接管时不覆盖）；重跑成功后槽位由回合包装的常规路径释放，这里的
   * finally 幂等。压缩轮走 trigger auto 但不经自动压缩结算（不记退避 / 冷却、
   * 不发失败提示）——它是这一条消息的恢复动作，不是预算探测触发的自动压缩；
   * 且对控制端静默（muted：一次发送的流里只有一个终态）
   */
  private async recoverOverflow(run: OverflowRecovery): Promise<void> {
    const { turn, abort, held } = run;
    this.holdAbortSlot(turn.sessionId, abort);
    try {
      if (abort.signal.aborted) {
        await this.settleOverflowRecovery(run, { kind: "aborted" });
      } else if (this.compactionPolicy.isPaused(turn.sessionId)) {
        await held.fail();
      } else {
        const outcome = await this.recoverCompaction(run);
        await this.settleOverflowRecovery(run, outcome);
      }
    } finally {
      this.releaseAbort(turn.sessionId, abort);
    }
  }

  /** 恢复用的压缩轮：trigger auto、对控制端静默（CH15）；压缩轮之外的抛错
   *  已折成 exception 判定（见 autoCompactRound） */
  private recoverCompaction(
    run: OverflowRecovery,
  ): Promise<CompactionRoundOutcome> {
    return this.autoCompactRound(
      run.turn,
      run.userId,
      run.sender,
      run.abort,
      true,
    );
  }

  /**
   * 恢复结局的结算：成功且未被停止 → 发恢复提示并重跑本回合；被停止（含「压缩
   * 成功但提交窗口里被停止」——压缩已经成功，压缩态保留、不回滚，但用户不要
   * 回答）→ 暂挂轮以 finish 收尾并提示，且暂停本会话之后的自动压缩（与发送前
   * 自动压缩被停止共享同一个暂停：手动压缩成功或换模型解除）；失败 / 没有可
   * 摘要的内容（skipped：用户这条消息本身就超窗时保留窗口至少保留最后一轮，
   * 没有可摘要的行）→ 照常报 CONTEXT_OVERFLOW
   */
  private async settleOverflowRecovery(
    run: OverflowRecovery,
    outcome: CompactionRoundOutcome,
  ): Promise<void> {
    const { turn, abort, held } = run;
    if (outcome.kind === "success" && !abort.signal.aborted) {
      await this.rerunAfterOverflow(run);
    } else if (outcome.kind === "aborted" || outcome.kind === "success") {
      held.stop();
      this.compactionPolicy.recordAborted(turn.sessionId);
      this.emit(turn.sessionId, OVERFLOW_RECOVER_STOPPED_NOTICE);
    } else {
      await held.fail();
    }
  }

  /** 恢复成功后的重跑：与重新生成同款——不落新输入、回合种类 regenerate、不带
   *  暂挂标记（每次用户发送至多恢复一次：重跑仍溢出就是普通错误轮）、不重评
   *  UserPromptSubmit；请求级参数与上下文沿用暂挂那一轮；先发恢复提示再起流 */
  private async rerunAfterOverflow(run: OverflowRecovery): Promise<void> {
    const { turn, abort } = run;
    this.emit(turn.sessionId, OVERFLOW_RECOVERED_NOTICE);
    await this.streamAndPersist(
      turn.sessionId,
      run.userId,
      abort,
      run.sender,
      turn.overrides,
      turn.systemContext,
      DEFAULT_MAX_STEPS,
      undefined,
      "regenerate",
    );
  }

  /** UserPromptSubmit（send() 在自动压缩与落库之前评估，R61）：block → 发
   *  HOOK_PROMPT_BLOCKED 错误 chunk 并以业务码拒绝（前缀码，渲染层
   *  mapIpcError 插值理由）；返回 additionalContext；评估随「停止」收割
   *  （spec §5.7，signal 透传门面） */
  private async hookPromptContext(
    params: ChatSendParams,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    const verdict = await hooks().userPromptSubmit({
      sessionId: params.sessionId,
      prompt: params.content,
      permissionMode: this.hookPermissionMode(params.sessionId),
      signal,
    });
    if (verdict.blockReason) {
      this.emit(params.sessionId, {
        type: "error",
        errorCode: "HOOK_PROMPT_BLOCKED",
        message: verdict.blockReason,
      });
      throw new Error(`HOOK_PROMPT_BLOCKED: ${verdict.blockReason}`);
    }
    return verdict.context;
  }

  private hookPermissionMode(sessionId: number): "default" | "full" {
    return this.permissionCenter.get(sessionId) === "full" ? "full" : "default";
  }

  /**
   * 自动压缩编排（spec §18 项 2，send 落库用户消息前调用）：预算探测 → 策略
   * 判定（CH4：不到阈值 / 可压缩正文不足 / 本会话已暂停 / 退避期内 / 冷却带
   * 内，命中即不压）→ 压缩轮 → 结算（基线、退避、暂停与 notice 提示）。
   * 压缩失败 / 被停止不挡原发送——退避与暂停记进策略，硬截兜底在包内
   * runChatStream 的 truncateHistory 环节。摘要指令轮豁免（防递归）；探测失败
   * （归档 / 未配模型 / 未配窗口）不挡原发送；探测期间被「停止」同样不压——
   * 否则仍会落指令行、触发 PreCompact、弹「已暂停」（用户按的就是不想压）
   */
  private async autoCompactIfBudgeted(
    params: ChatSendParams,
    userId: number,
    sender: WebContents | undefined,
    abort: AbortController,
  ): Promise<void> {
    const { sessionId } = params;
    if (isCompactDirective(params.content)) {
      return;
    }
    const probe = await this.probeSendCost(params, userId);
    if (!probe || abort.signal.aborted) {
      return;
    }
    if (this.compactionPolicy.decide(sessionId, probe).action !== "compact") {
      return;
    }
    const outcome = await this.autoCompactRound(params, userId, sender, abort);
    await this.settleAutoCompaction(params, userId, outcome);
  }

  /**
   * 自动压缩轮：压缩轮之外抛错（会话校验 / 前置段装配 / PreCompact / 指令行
   * 落库——此时没有可回滚的行）折成 exception 判定交结算（见
   * crashedAutoCompact），原流程继续。压缩轮期间槽位由本流持有（编排器收尾对
   * 压缩轮不释放）。只返回结局不结算——结算在调用方：预算探测的自动压缩走
   * settleAutoCompaction，首步溢出的恢复走 recoverOverflow（CH15，muted 传真：
   * 压缩轮对控制端静默）。不静默的轮（发送前自动压缩，ST2）以 inSend 进压缩
   * 轮——摘要轮的增量照发、自己的终态不下发；这一轮结算完（提交 / 回滚之后，
   * 成功 / 失败 / 被停止 / 压缩轮之外抛错四路都发——没有内容可定稿时过界
   * 无害）在 finally 里发一次 round-end(compaction)，先于调用方结算发出的任何
   * notice；静默的恢复轮不发
   */
  private async autoCompactRound(
    params: ChatSendParams,
    userId: number,
    sender: WebContents | undefined,
    abort: AbortController,
    muted = false,
  ): Promise<CompactionRoundOutcome> {
    try {
      return await this.autoCompaction(params, userId, sender, abort, muted);
    } catch (e) {
      return this.crashedAutoCompact(params.sessionId, abort, e);
    } finally {
      if (!muted) this.emitRoundEnd(params.sessionId, abort, "compaction");
    }
  }

  /**
   * 自动触发的压缩轮本体（trigger auto）：不静默的轮（发送前自动压缩）以
   * inSend 进压缩轮——摘要轮的增量照发、自己的终态不下发（ST2）；静默的恢复轮
   * muted（CH15）
   */
  private async autoCompaction(
    params: ChatSendParams,
    userId: number,
    sender: WebContents | undefined,
    abort: AbortController,
    muted: boolean,
  ): Promise<CompactionRoundOutcome> {
    return this.compactRound(
      params.sessionId,
      userId,
      sender,
      abort,
      "auto",
      muted,
      !muted,
    );
  }

  /** 自动压缩轮之外的抛错折成 exception 判定（自动压缩路径发失败提示、首步溢出
   *  的恢复路径照常报溢出错误）：重注册槽位（防御——send 原消息轮继续用同一个
   *  控制器，注册缺位则原发送期间 stop / 并发守卫失效），记一条带原始错误的
   *  日志，原流程继续 */
  private crashedAutoCompact(
    sessionId: number,
    abort: AbortController,
    error: unknown,
  ): CompactionRoundOutcome {
    this.holdAbortSlot(sessionId, abort);
    Log.warn("自动压缩轮异常,已折成失败判定交调用方结算,原流程继续", error);
    return exceptionVerdict(error);
  }

  /**
   * 自动压缩结算（CH4 / CH5）：被停止 → 暂停本会话的自动压缩并提示（用户按
   * 「停止」就是不想压，不暂停就是每次发送重来一遍）；失败 → 计退避并提示
   * 原因（不动旧基线）；成功 → 写冷却基线、压完仍超限时提示。没有可摘要的
   * 内容（skipped）按成功结算（CH10）：全部进得了保留窗口时再压也没用，不计
   * 失败；压完仍 ≥ 80% 同样提示「压缩无效」一次
   */
  private async settleAutoCompaction(
    params: ChatSendParams,
    userId: number,
    outcome: CompactionRoundOutcome,
  ): Promise<void> {
    const { sessionId } = params;
    if (outcome.kind === "aborted") {
      this.compactionPolicy.recordAborted(sessionId);
      this.emit(sessionId, AUTO_COMPACT_STOPPED_NOTICE);
      return;
    }
    if (outcome.kind === "failure") {
      this.compactionPolicy.recordFailure(sessionId, outcome.reason);
      this.emitCompactionFailure(sessionId, "AUTO_COMPACT_FAILED", outcome);
      return;
    }
    await this.settleAutoCompactionSuccess(params, userId);
  }

  /**
   * 自动压缩成功结算（CH4）：压缩后再探测一次写冷却基线（失败计数与退避
   * 清零在策略里）；压完仍 ≥ 80% 窗口即进入无效态时提示一次——不因此暂停，
   * 这种配置下周期性压缩仍比硬截（无摘要地丢最旧消息）好，提示是为了让用户
   * 知道怎么治本
   */
  private async settleAutoCompactionSuccess(
    params: ChatSendParams,
    userId: number,
  ): Promise<void> {
    const after = await this.probeSendCost(params, userId);
    const { ineffectiveNotice } = this.compactionPolicy.recordSuccess(
      params.sessionId,
      after ?? undefined,
    );
    if (ineffectiveNotice) {
      this.emit(params.sessionId, AUTO_COMPACT_INEFFECTIVE_NOTICE);
    }
  }

  /** 失败提示（CH5）：按原因发 AUTO_COMPACT_FAILED / COMPACT_FAILED notice，
   *  原始错误文本进详情行；自动与手动两条路径共用这一处，顺带记一条日志
   *  （会话 id、提示码、原因与详情） */
  private emitCompactionFailure(
    sessionId: number,
    code: "AUTO_COMPACT_FAILED" | "COMPACT_FAILED",
    verdict: Extract<CompactionVerdict, { kind: "failure" }>,
  ): void {
    const { reason, detail } = verdict;
    Log.warn(
      `会话压缩失败已提示 (session ${sessionId}, ${code}, ${reason})` +
        (detail ? `: ${detail}` : ""),
    );
    this.emit(sessionId, compactionFailureNotice(code, reason, detail));
  }

  /**
   * 手动压缩结算（CH6）：成功 → 清退避 / 暂停并写冷却基线（压缩后即时成本；
   * 不提示压缩无效）；没有可摘要的内容 → 提示 COMPACT_NOT_NEEDED，不进策略
   * （CH10）；失败 → 经 notice 说明原因；被停止不提示（用户自己的动作）。失败
   * 与被停止不进策略——退避与暂停只对自动路径计数
   */
  private async settleManualCompaction(
    sessionId: number,
    userId: number,
    outcome: CompactionRoundOutcome,
  ): Promise<void> {
    if (outcome.kind === "skipped") {
      this.emit(sessionId, COMPACT_NOT_NEEDED_NOTICE);
    } else if (outcome.kind === "success") {
      const after = await this.probeSendCost(
        { sessionId, content: "" },
        userId,
      );
      this.compactionPolicy.recordManualSuccess(sessionId, after ?? undefined);
    } else if (outcome.kind === "failure") {
      this.emitCompactionFailure(sessionId, "COMPACT_FAILED", outcome);
    }
  }

  /**
   * 预算探测（与 runChatStream 回喂同口径）：trimHistoryToolOutputs 瘦身
   * 后历史 estimateMessageTokens 求和 + 本条 content + estimateReserveTokens
   * 预留（maxTokens/system/工具定义）；contextWindow 未配置、归档会话或
   * 组装失败（NO_MODEL 等）返回 null——不检测不压缩，错误由原发送流程
   * 以同因正式报出。historyTokens（瘦身后的历史成本）与 modelKey（模型键，
   * 模型或窗口变了的识别）供压缩策略判定（CH4）
   */
  private async probeSendCost(
    params: ChatSendParams,
    userId: number,
  ): Promise<CompactionProbe | null> {
    try {
      const ctx = await this.assembleContext(
        params.sessionId,
        userId,
        params.overrides,
      );
      if (ctx.session.archivedAt) {
        return null;
      }
      // 四层兜底（provider 窗口批 2026-11-01 起三层；模型目录批 Task 9 加内置目录层，
      // effectiveContextWindow）：model > 内置目录 > provider > 131072——NULL 全空时
      // 自动压缩曾永不触发
      const contextWindow = this.effectiveContextWindow(
        ctx.modelRow,
        ctx.providerRow,
      );
      if (!contextWindow) {
        return null;
      }
      const toolDefinitions =
        ctx.mode === "ask"
          ? []
          : this.collectToolDefinitions(
              ctx.agent,
              ctx.allSkills,
              ctx.isProjectSession,
              // 估算口径与下次请求同集（getUsageBreakdown 同款：无流无中止信号）
              ctx.team,
              ctx.toolGate,
              this.allowExpertRecommend(ctx),
              // MCP 折叠自适应（§6-3）：预算线随会话窗口（与下次请求同集）
              this.effectiveContextWindow(ctx.modelRow, ctx.providerRow),
              // C4 tools 路由（B2 批 Task 3）：与下次请求同集（估算口径一致）
              ctx.modelRow.modelId,
            );
      // B4 批 Task 3（requestContext 后移）：探测口径与实际 payload 同构
      // ——请求级上下文注历史尾部参与 historyCost，system 预留只计
      // systemWithSummary（不再并 requestContext，见 streamAndPersist 同款）；
      // B4 批 Task 4：anthropic 族瘦身豁免同口径（baseline 与实际回喂一致，
      // 豁免在座按全文计）；B4 批 Task 5：预算计数乘该族 EMA 比率（校准
      // 预算面——与截断判定同源）
      const calibration = {
        providerType: ctx.providerRow.type,
        modelName: ctx.modelRow.modelId,
      };
      const ratio = calibrationRatio(
        modelFamilyKey(calibration.providerType, calibration.modelName),
      );
      const historyCost = trimHistoryToolOutputs(
        appendRequestContext(
          ctx.history,
          joinContextParts(
            params.systemContext,
            hooks().residentContext(params.sessionId),
          ),
        ),
        { skipForCache: ctx.providerRow.type === "anthropic" },
      ).reduce(
        (sum, m) => sum + estimateMessageTokens(m.blocks, calibration),
        0,
      );
      return {
        cost:
          historyCost +
          countTextTokens(params.content) * ratio +
          estimateReserveTokens(
            ctx.merged.maxTokens,
            ctx.systemWithSummary,
            toolDefinitions,
            calibration,
          ),
        contextWindow,
        historyTokens: historyCost,
        modelKey: `${ctx.providerRow.type}:${ctx.modelRow.modelId}:${contextWindow}`,
      };
    } catch {
      return null;
    }
  }

  /**
   * 重新生成(任意位置):目标 assistant 消息(缺省最后一条)→ 定位其前
   * 最后一条 user,删除该 user 之后全部(目标及其后内容被覆盖)→ 重跑流。
   * requestSystem：只对重做这一轮生效的请求级上下文(回喂副本里追加在末条
   * user 消息尾部,不落库、不进 UI)——调用方每轮注入的上下文(图 AI 指令与
   * 快照)不落库,重做时要再带一次;也可以附一句告诉模型上一条回复为什么
   * 没被采纳、要它怎么重做
   */
  async regenerate(
    sessionId: number,
    userId: number,
    messageId?: number,
    sender?: WebContents,
    requestSystem?: string,
  ): Promise<void> {
    if (this.aborts.has(sessionId)) {
      throw new Error("CONCURRENT_REQUEST");
    }
    const abort = new AbortController();
    this.aborts.set(sessionId, abort);
    try {
      const session = await this.sessions.getSession(sessionId);
      if (!session || session.userId !== userId) {
        throw new Error("SESSION_NOT_FOUND");
      }
      // 归档会话只读（前端已禁入口，此处防手改直发）
      if (session.archivedAt) {
        throw new Error("ARCHIVED_SESSION");
      }
      const rows = await prisma.message.findMany({
        where: { sessionId },
        orderBy: { id: "asc" },
      });
      let targetIdx = -1;
      if (messageId !== undefined) {
        targetIdx = rows.findIndex(
          (row) => row.id === messageId && row.role === "assistant",
        );
        if (targetIdx === -1) {
          throw new Error("MESSAGE_NOT_FOUND");
        }
      } else {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].role === "assistant") {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx === -1) {
        throw new Error("NOTHING_TO_REGENERATE");
      }
      let lastUserIdx = -1;
      for (let i = targetIdx - 1; i >= 0; i--) {
        if (rows[i].role === "user") {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx === -1) {
        throw new Error("NOTHING_TO_REGENERATE");
      }
      await this.truncateAfterAndStream(
        sessionId,
        userId,
        rows,
        lastUserIdx,
        session.compactedUpToId,
        abort,
        sender,
        "regenerate",
        requestSystem,
      );
    } catch (error) {
      // 只释放本流注册（收尾 I/O 窗口内并发流可能已接管槽位）
      this.releaseAbort(sessionId, abort);
      throw error;
    }
  }

  /**
   * 编辑重发:目标 user 消息就地改写为新内容(保留原时间戳)→ 删除其后全部
   * (原回答等内容被覆盖)→ 重跑流
   */
  async editAndResend(
    sessionId: number,
    userId: number,
    messageId: number,
    content: string,
    sender?: WebContents,
    requestSystem?: string,
  ): Promise<void> {
    // 并发检查必须是首条语句；AbortController 在首个 await 前注册，消除 TOCTOU 窗口
    if (this.aborts.has(sessionId)) {
      throw new Error("CONCURRENT_REQUEST");
    }
    const abort = new AbortController();
    this.aborts.set(sessionId, abort);
    try {
      const session = await this.sessions.getSession(sessionId);
      if (!session || session.userId !== userId) {
        throw new Error("SESSION_NOT_FOUND");
      }
      // 归档会话只读（前端已禁入口，此处防手改直发）
      if (session.archivedAt) {
        throw new Error("ARCHIVED_SESSION");
      }
      const rows = await prisma.message.findMany({
        where: { sessionId },
        orderBy: { id: "asc" },
      });
      const targetIdx = rows.findIndex(
        (row) => row.id === messageId && row.role === "user",
      );
      if (targetIdx === -1) {
        throw new Error("MESSAGE_NOT_FOUND");
      }
      // 编辑只改文本：原 skill_ref（⚡技能引用）与 image 块（多模态输入）
      // 随行保留，与 send 落库结构 [skill_ref…, text, ...images] 对齐
      // （2026-11-01 审查快修：此前 skill_ref 被静默丢弃，编辑后续轮
      // 不再展开技能正文）；thinking/usage 等畸形块随重写丢弃
      const keptBlocks = parseBlocks(rows[targetIdx].blocks).filter(
        (block): block is SkillRefBlock | ImageBlock =>
          block.type === "skill_ref" || block.type === "image",
      );
      const keptSkillRefs = keptBlocks.filter(
        (block): block is SkillRefBlock => block.type === "skill_ref",
      );
      const keptImages = keptBlocks.filter(
        (block): block is ImageBlock => block.type === "image",
      );
      await prisma.message.update({
        where: { id: messageId },
        data: {
          blocks: serializeBlocks([
            ...keptSkillRefs,
            { type: "text", text: content },
            ...keptImages,
          ]),
        },
      });
      await this.truncateAfterAndStream(
        sessionId,
        userId,
        rows,
        targetIdx,
        session.compactedUpToId,
        abort,
        sender,
        "editResend",
        requestSystem,
      );
    } catch (error) {
      // 早期失败同样清理注册(与 send 一致)；streamAndPersist 的 finally
      // 已清理时此处为幂等空操作；只释放本流注册（I/O 窗口内并发流可能已接管）
      this.releaseAbort(sessionId, abort);
      throw error;
    }
  }

  /**
   * 截断重跑(regenerate 与 editAndResend 共用):删除保留边界(含)之后全部
   * 消息 → 压缩点失效清理 → 重启流(AbortController 由调用方在首个 await
   * 前注册并传入)。requestSystem：只对重跑这一轮生效的请求级上下文
   * (回喂副本里追加在末条 user 消息尾部,不落库)——重跑从库里的消息重建
   * 上下文,调用方每轮注入的上下文(图 AI 指令与快照等)不落库,要由调用方
   * 再带一次
   */
  private async truncateAfterAndStream(
    sessionId: number,
    userId: number,
    rows: ChatMessageRow[],
    keepUpToIndex: number,
    compactedUpToId: number | null,
    abort: AbortController,
    sender?: WebContents,
    turnKind: "regenerate" | "editResend" = "regenerate",
    requestSystem?: string,
  ): Promise<void> {
    const tailIds = rows.slice(keepUpToIndex + 1).map((row) => row.id);
    // 压缩点判定单次算定（TR 修复轮 G2）：留痕入参与清摘要行为同源一值
    const clearsCompact =
      compactedUpToId != null && tailIds.includes(compactedUpToId);
    if (tailIds.length > 0) {
      await prisma.message.deleteMany({ where: { id: { in: tailIds } } });
    }
    // TR：删尾留痕——紧随 deleteMany 同步入队（显式 reason 不被并发对账
    // reconcile 抢先）；先删库后写行，中间崩溃由对账兜底
    void sessionTranscripts().recordTruncate(
      sessionId,
      tailTruncateInput(rows, keepUpToIndex, tailIds, clearsCompact, turnKind),
    );
    // 压缩点消息被删(压缩点位于被删尾部)→ 摘要随之失效:
    // 不清会让 history 过滤掉压缩点之前的全部消息 → 空上下文
    if (clearsCompact) {
      await this.sessions.updateSummary(sessionId, null, null);
      // TR（修复轮 G3）：清摘要补幂等压缩行——compact_boundary(clear) 不
      // 依赖 recordTruncate 任务读库晚于 updateSummary 的时序（差分落行）
      void sessionTranscripts().recordCompact(sessionId, "clear");
    }
    await this.streamAndPersist(
      sessionId,
      userId,
      abort,
      sender,
      undefined,
      requestSystem,
      DEFAULT_MAX_STEPS,
      undefined,
      turnKind,
    );
  }

  /**
   * agent 上下文装配（P2）：所有会话都具备——read_skill 与 mcp__ 工具不依赖
   * 工作空间（spec 决策 #3 常驻注入），mcp__ 写类审批也始终可用（决策 #1）。
   * workspacePath 仅在绑定目录后有值；fullAccess 实时查 PermissionStore
   * （P3 两级审批：workspace.writeApprovedAt 读取路径已废弃，spec R2）。
   * P4 反馈 2：isToolAllowed 查 toolPermission 表（工作空间级 allowed-tools）
   * SP1 安全中心：onSecurityEvent/onApprovalResolved 桥接 auditSink 审计出口
   */
  private async resolveAgentOptions(
    session: {
      workspaceId: number;
      projectId?: number | null;
      /** 监控埋点（token/工具监控）：事件归属列（session 行自带） */
      userId?: number | null;
    },
    sessionId: number,
    /** 会话当前模型 id（assembleContext 已解出，NO_MODEL 已挡）：
     *  create_schedule 任务执行模型依据 */
    modelId: number,
  ): Promise<AgentStreamOptions> {
    const workspace = session.workspaceId
      ? await this.sessions.getWorkspace(session.workspaceId)
      : null;
    const directoryPath = workspace?.directoryPath?.trim() || null;
    const workspaceId = workspace?.id ?? null;
    const workspaceDir = directoryPath
      ? normalizeWorkspacePath(directoryPath)
      : null;
    // 懒加载预热（fire-and-forget，失败不阻塞流）：重启后旧会话授权从
    // option 表恢复进内存缓存，下方闭包与 gate 随后即可同步读到；
    // userId 分桶（T28 多用户隔离 spec §16 项 2）
    void grantedPathsOf(sessionId, session.userId ?? null);
    return {
      sessionId,
      userId: session.userId ?? undefined,
      // create_schedule 落库依据（防模型幻觉填参）
      workspaceId: workspaceId ?? undefined,
      modelId,
      workspacePath: workspaceDir ?? undefined,
      projectId: session.projectId ?? null,
      fullAccess: () => this.permissionCenter.get(sessionId) === "full",
      isToolAllowed: async (toolName: string, input?: unknown) =>
        // 参数级审批批（security P1-3）：查表/匹配/lastUsedAt 回写单源
        // @tianshu/core isRememberedPermission（pattern 行参数级匹配，
        // 无 pattern 行旧全等语义；workspaceId 缺席恒 false）
        isRememberedPermission(prisma, workspaceId, toolName, input),
      // A1 批 Task 5：落行上下文齐备（userId/toolName/messageId——挂起时
      // 会话最后一条 user 消息，锚定消息历史）；lastUserMessageId 自吞错
      // 降级 null（落行是尽力而为的持久化面，不挡审批链）
      requestApproval: (toolCallId, argSummary, toolName, args) =>
        lastUserMessageId(sessionId).then((messageId) =>
          this.approvals.request(sessionId, toolCallId, argSummary, undefined, {
            userId: session.userId ?? null,
            toolName: toolName ?? "",
            messageId,
            args,
          }),
        ),
      // 监控埋点（spec §4.1 #3）：终态工具事件 → fire-and-forget 落库
      // （recordToolCall 自吞错，失败不影响主流程）；userId 取 session 行
      toolStats: (e) =>
        void recordToolCall(prisma, {
          ...e,
          scene: "chat",
          userId: session.userId ?? null,
          sessionId,
        }),
      // SP4 数据安全：闭包实时读配置（运行中改配置即生效）
      deleteProtection: this.dataSafety?.deleteProtection() ?? true,
      bulkDeleteThreshold:
        this.dataSafety?.bulkDeleteThreshold() ?? BULK_DELETE_THRESHOLD_DEFAULT,
      onBackupFile: this.dataSafety
        ? (absPath, sid) => this.dataSafety!.backupFile(absPath, sid)
        : undefined,
      // 文件窗口联动（spec §5.2/§6.4）：AI write 写盘后——库路径
      // （libraryDir() 下）bump 条目 updatedAt + 广播 libraryChanged
      // （T14 修复轮：library tab 基线/重载感知，挂载恒定不随空间绑定，
      // 库路径不回落空间维度——反解出跨界 relPath 无 tab 可匹配）；其余
      // 路径反解 relPath 广播 fileChanged（未绑定目录无此语义）
      onFileWritten: (absPath) => {
        void notifyLibraryFileWritten(absPath).then((libraryHandled) => {
          if (libraryHandled) return;
          if (workspaceId != null && workspaceDir != null) {
            broadcastFileChangedFor(workspaceId, workspaceDir)(absPath);
          }
        });
      },
      // 会话级路径授权清单（spec §6.4）：闭包惰性取——grant/revoke 经 IPC
      // 原地更新内存缓存，每工具调用实时读（避免组装期快照陈旧）；
      // userId 分桶（T28 多用户隔离）
      grantedPaths: () => grantedSyncOf(sessionId, session.userId ?? null),
      // SP2 命令判定门：与 automation 共享模块单例（会话流不设 unattended）
      decideCommand: commandGate,
      // SP3 文件判定门：同命令门共享模块单例
      decideFileAccess: fileGate,
      onSecurityEvent: (event) => this.auditSink?.(event),
      // HK 批：生命周期 hook 面——仅此处装配（无人值守链路不注，判定链零变化）
      hooks: hooks().toolHooksFor({
        sessionId,
        cwd: directoryPath ? (workspaceDir ?? null) : null,
        permissionMode: this.hookPermissionMode(sessionId),
        abortTurn: (reason) => this.abortTurnByHook(sessionId, reason),
      }),
      onApprovalResolved: (toolName, decision, argSummary) => {
        // 决议词汇对齐审计侧：内部 denied 记 rejected（AuditDecision 与 UI i18n 词汇）
        const audited = decision === "approved" ? "approved" : "rejected";
        const category = toolName === "bash" ? "command-safety" : "file-safety";
        this.auditSink?.({
          eventType: `${category}.${audited}`,
          decision: audited,
          detail: { tool: toolName, summary: argSummary },
          sessionId,
        });
      },
    };
  }

  /** hook 要求终止本回合（continue:false）：先中止在途流再告知用户——广播
   *  一抛会连吞中止（safeAbortTurn 的 catch），顺序不可倒（修复轮 H.2） */
  private abortTurnByHook(sessionId: number, reason: string): void {
    this.aborts.get(sessionId)?.abort();
    hooks().systemMessage(reason, sessionId);
  }

  /**
   * 注入工具集（P2 spec 决策 #3）：read_skill 常驻（未绑定目录也注入，与
   * system prompt 消费同一次 skills 扫描——项目会话传全量启用集，预设外
   * 技能会话中按需可读）；mcp__* 经 registry 透传——项目会话不做挂载
   * 硬过滤（二期 §3.7 修正：挂载集是预设软约束，见 project-prompt），
   * plan_* 为项目专属工具，仅项目会话注入（全局会话无计划上下文）；
   * create_skill 落盘到用户技能目录、不依赖工作空间，未绑定目录也放行（P-D）；
   * create/update_expert 落库不依赖工作空间（专家 2.0），未绑定目录也放行
   * recommend_expert 纯渲染消费 args、无工作空间依赖（专家 2.0），同样放行
   * dispatch 为专家团会话专属（二期 T3）：team 助手注入主理人调度
   * 工具（成员子 agent 非流式单轮补全），非 team/成员空不构造；ask 模式
   * 调用方本就传空工具集，无需特判
   * 文件五件依赖工作空间路径，仅绑定目录后注入；bash 例外——
   * 未绑定目录也注入（默认态锚点落家目录、钳制语义不变，见 command-tool
   * resolveCwd；默认权限仍逐条审批）
   * 工具分组场景门控（spec §20 项 B，WorkBuddy 窄常驻+按需挂载）：工作流
   * 六件套仅 automation/coding 场景或 workflow-creator 技能启用会话注入，
   * create/update_expert 仅专家绑定（或 experts 预留场景）会话注入——
   * filterToolsBySession 作 filterDisabledTools 之内层（场景门控先、用户
   * 禁用后两层叠加，独立于用户禁用配置）；其余工具（mcp 前缀/技能挂载/
   * 面板类等）不属门控组照旧放行
   */
  /**
   * 专家推荐工具组注入面（2026-11-01 目录出 system 批）：原 system 目录
   * 段三合一条件的会话侧输入——agent 模式且未绑专家（专家团 team 助手
   * 亦为绑定态）；ask/plan 与已绑专家会话整组缺席（工具不在=目录不在，
   * 推荐能力同生同灭）；工具禁用面由 collectToolDefinitions 外层
   * filterDisabledTools 统一收口
   */
  /**
   * 生效上下文窗口（provider 窗口批 2026-11-01 → 批5 目录层）：四层优先级
   * model 显式 > 内置目录（@tianshu/core model-catalog 按模型 id 精确回填）
   * > provider 级默认 > 全局兜底 131072——目录层先于 provider：目录值是
   * 按模型的精确知识，provider 级是整服务商粗默认（截断/压缩/面板分母同源）
   */
  private effectiveContextWindow(
    modelRow: { modelId: string; contextWindow: number | null },
    providerRow: { contextWindow: number | null } | null,
  ): number {
    return effectiveContextWindowOf(
      modelRow.modelId,
      modelRow.contextWindow,
      providerRow?.contextWindow ?? null,
    );
  }

  /**
   * 解析备用模型运行时（批5 provider-model §6 项 3；修复环 Round 1 返回
   * 完整 plan）：主模型 fallbackModelId 有值时加载该模型行与所属 provider
   * 行（归属同用户校验 + 只认 llm），**按备选自身行参数**构造备用
   * ChatModel（模型基层换备选行，assistant/overrides 上层保留——与主链
   * mergeParams 同序）并给出备选自己的 effectiveContextWindow（备选
   * attempt 的截断预算，core 侧按 plan 重算）。任一环节缺失或构造抛错
   * （comfyui 备选 provider 等——备选不可用不该毁掉主路径）返回 undefined
   * （无 fallback，主链路行为与既有完全一致）。
   */
  private async loadFallbackModel(
    modelRow: { fallbackModelId: number | null },
    userId: number,
    /** 模型行之上的参数层（assistant/overrides，与主链 mergeParams 同序） */
    upperLayers: Array<ChatModelParams | undefined>,
  ): Promise<
    | {
        chatModel: BaseChatModel;
        contextWindow: number;
        params: ChatModelParams;
        /** 备选族校准引用（B4 T5）：备选 attempt 截断按备选族校准 */
        calibrationModel: { providerType: string; modelName: string };
      }
    | undefined
  > {
    if (modelRow.fallbackModelId == null) {
      return undefined;
    }
    const fbModel = await prisma.model.findUnique({
      where: { id: modelRow.fallbackModelId },
    });
    // 备选不可用面：不存在/非 llm（embedding 等不可兜底对话）
    if (!fbModel || fbModel.type !== "llm") {
      return undefined;
    }
    const fbProvider = await prisma.provider.findUnique({
      where: { id: fbModel.providerId },
    });
    // 归属校验（v12 隔离）：跨用户备选拒绝，缺失同拒
    if (!fbProvider || fbProvider.userId !== userId) {
      return undefined;
    }
    // 备选自身采样参数：备选行为基层 + 主链同款上层（assistant/overrides）
    const params = mergeParams([
      {
        temperature: fbModel.temperature ?? undefined,
        topP: fbModel.topP ?? undefined,
        maxTokens: fbModel.maxTokens ?? undefined,
      },
      ...upperLayers,
    ]);
    const secrets = await openProviderSecrets(fbProvider);
    try {
      const chatModel = createChatModel(
        {
          type: fbProvider.type,
          baseUrl: fbProvider.baseUrl,
          apiKey: secrets.apiKey,
          extraHeaders: secrets.extraHeaders,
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
        contextWindow: this.effectiveContextWindow(fbModel, fbProvider),
        calibrationModel: {
          providerType: fbProvider.type,
          modelName: fbModel.modelId,
        },
      };
    } catch (e) {
      // 修复环 Minor 2：备选构造抛错（comfyui 备选 provider →
      // COMFYUI_NOT_CHAT 等）降级为「无 fallback」——备选不可用不该
      // 毁掉主路径的错误报告
      Log.warn(
        `fallback 备选构造失败，降级为无备选（modelId=${fbModel.modelId}）:`,
        e instanceof Error ? e.message : String(e),
      );
      return undefined;
    }
  }

  private allowExpertRecommend(ctx: {
    mode: "agent" | "ask" | "plan";
    assistantRow: unknown;
  }): boolean {
    // AR-T5 第五刀：纯函数迁 chat-toolset.allowExpertRecommend
    return allowExpertRecommendOf(ctx);
  }

  private collectToolDefinitions(
    agent: AgentStreamOptions,
    skills: SkillInfo[],
    isProjectSession: boolean,
    team: MemberAssembly | null,
    gate: ToolGroupGate,
    expertRecommend: boolean,
    modelContextWindow?: number | null,
    modelName?: string | null,
  ): ToolDefinition[] {
    // AR-T5 第五刀：实现迁 chat-toolset.collectChatToolDefinitions——
    // 流状态（意图集/快照/事件面/告警去重）经 ToolsetDeps 注入下行
    return collectChatToolDefinitions(
      {
        markWorkflowIntent: (sessionId) =>
          this.workflowIntentSessions.add(sessionId),
        runtimeFilter: () => this.runtimeFilter?.() ?? [],
        isStreaming: (sessionId) => this.aborts.has(sessionId),
        accumulateSnapshot: (sessionId, chunk) =>
          this.accumulateSnapshot(sessionId, chunk),
        emit: (sessionId, chunk) => this.emit(sessionId, chunk),
        warnToolsUnsupported: (sessionId, modelName) =>
          this.warnIfToolsToUnsupportedModel(sessionId, modelName),
      },
      agent,
      skills,
      isProjectSession,
      team,
      gate,
      expertRecommend,
      modelContextWindow,
      modelName,
    );
  }

  /**
   * 成员模型构造（A2 批 Task 1 成员循环装配面；语义详见实现侧注释）。
   * AR-T5 第五刀：实现迁 chat-toolset.memberChatModel
   */
  private memberChatModel(
    modelRow: { modelId: string },
    providerRow: {
      type: string;
      baseUrl: string;
      apiKey?: string | null;
      extraHeaders?: string | null;
    },
  ): BaseChatModel {
    return memberChatModelOf(modelRow, providerRow);
  }

  /**
   * 技能清单即时扫描（设计 spec §2）：每次 send 现算、无缓存——增删技能免重启生效；
   * 用户级目录始终加载，工作空间级仅在绑定目录时追加（数组序即优先级，同名用户级胜）
   */
  private collectSkills(workspaceDir?: string) {
    const dirs: Array<{ dir: string; source: "user" | "workspace" }> = [
      { dir: skillsDir(), source: "user" },
    ];
    if (workspaceDir) {
      dirs.push({
        dir: path.join(workspaceDir, ".tianshu", "skills"),
        source: "workspace",
      });
    }
    return loadSkills(dirs);
  }

  /**
   * 禁用即时生效（P-A spec §4.2）：user 级按 DB 启用态过滤（禁用对模型=
   * 不存在）；repo 缺席（测试）时不过滤，行为与 P2 一致
   */
  private async collectEnabledSkills(workspaceDir?: string) {
    const all = this.collectSkills(workspaceDir);
    if (!this.skillRepo) {
      return all;
    }
    const disabled = await this.skillRepo.getDisabledNames();
    return filterDisabledSkills(all, disabled);
  }

  /**
   * 工作流组挂载依据（spec §20 项 B，三信号取或）：① 会话内 read_skill
   * 读过 workflow-creator（使用即意图——内置装的技能经 f49349d7 自愈纠
   * source 后恒为 builtin，② 对只用内置版的用户为假，本信号恢复可达性）；
   * ② 技能**用户侧安装**且启用——source!=="builtin"（内置技能启动自愈
   * 安装且 enabled 默认 true，若只看启用态则 daily/design 会话恒开门、
   * 门控失效，F1 裁定；用户自己装的同名 workflow-creator，2026-12-28
   * 清欠批起记录跨重启保持用户装的形态、本信号持续可达——此前每次重启
   * 被自愈纠回 builtin、信号失效）；③ 场景信号（automation/coding，
   * filterToolsBySession 内判）。单查询（listGateStatus 三列清单）完成
   * 判定；repo/方法缺席（测试窄 stub）视为未启用（查不到=不挂载——场景
   * 门控是产品语义非安全语义）
   */
  private async resolveWorkflowCreatorEnabled(
    sessionId: number,
  ): Promise<boolean> {
    if (this.workflowIntentSessions.has(sessionId)) {
      return true;
    }
    const { skillRepo } = this;
    if (!skillRepo?.listGateStatus) {
      return false;
    }
    const row = (await skillRepo.listGateStatus()).find(
      (r) => r.name === WORKFLOW_CREATOR_SKILL_NAME,
    );
    return !!row && row.enabled && row.source !== "builtin";
  }

  /**
   * 回合编排包装（HK 批，裁定 R11 / R12 / R59）：每轮交 runTurn；Stop 评估由
   * 编排器在推 finish 之前回调（runTurn 注入 evaluateStop 依赖）——评估期间
   * 界面仍是流式态、「停止」可中断评估。一次发送一次终态（ST3 / ST4）：评估
   * 要求续跑的那一轮不推自己的 finish（发射口扣下，见 turnEmitter），该轮
   * 返回之后、下一轮起跑之前发 round-end(continuation) 过界——控制端在整段
   * 发送里保持发送态，终态只在最后一轮；续跑意图登记后收尾窗口里 / 下一轮
   * 起跑前被「停止」的那一轮由这里补推 finish 收场，过界之后本流抛错逃逸则
   * 补推带 quiet 的终态 error 再上抛（失败终态归调用方的入口除外，见
   * EntryOptions）。补推按 runTurn 交回的事实（finishHeld：
   * 这一轮的 finish 确实被扣下）判断，不从「评估要求续跑」推断——信号在评估
   * 之后、发射之前就已置位的轮次 finish 已照发，不补推。续跑 = 全新一轮
   * （turnKind=stopHook），指令以合成 user 轮交付；恢复参数不沿用（R2）、
   * 请求级上下文沿用（R57）。压缩摘要轮不经这个包装（直接走 runTurn，见
   * summaryTurn）。首步溢出的暂挂只对用户发送回合的首轮置真（CH15）：续跑轮
   * 与其余种类（重新生成 / 中断恢复）不暂挂，重跑一轮也按重新生成走——每次用户
   * 发送至多恢复一次。中止轮 / 错误终态轮不评估。返回首轮的回合结局（续跑轮
   * 不覆盖）；返回 undefined 只在编排器替身不交回结局的测试里（生产里编排器
   * 要么交回结局、要么抛错）
   */
  private async streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    sender?: WebContents,
    overrides?: ChatModelParams,
    requestSystem?: string,
    maxSteps: number = DEFAULT_MAX_STEPS,
    resume?: { threadId: string; turnKey: string },
    turnKind: TurnKind = "send",
  ): Promise<TurnResult | undefined> {
    let kind = turnKind;
    let resumeArg = resume;
    let trailing: string | undefined;
    /** 首轮的回合结局：交回调用方（续跑轮不覆盖） */
    let first: TurnResult | undefined;
    /** 上一轮的 finish 确被扣下（runTurn 交回的事实）：续跑没有发生时据此补推 */
    let heldFinish = false;
    // ST4 (b)：过界之后本流抛错逃逸（续跑轮的起点钩子 / 预检段）——补推一条
    // 带 quiet 的终态 error 再原样上抛；没过界（首轮就抛错）则什么都不发；
    // 失败终态归调用方的入口（EntryOptions）也不发，由调用方自己发
    try {
      for (let continuations = 0; ; continuations += 1) {
        const before = await hooks().lastAssistantId(sessionId);
        // 续跑轮起跑前已被「停止」：不空跑一轮（R59′——首轮不适用：首轮之前
        // 没有任何终态 chunk 可收场，必须照常进 runTurn）。能走到这里的上一轮
        // 必是「评估要求续跑、且发射时未中止」——那一轮的 finish 必已被扣下
        // （未扣下的轮次信号已中止，上面那支已返回），到达循环顶部时 heldFinish
        // 恒真，补推 finish 收场（ST4 a）；守卫只是对编排器替身的防御（生产
        // 不可达），finish 已照发的轮次没有可补的
        if (continuations > 0 && abort.signal.aborted) {
          if (heldFinish) this.emitHeldFinish(sessionId, abort);
          this.releaseAbort(sessionId, abort);
          return first;
        }
        const turn = await this.runTurn(
          sessionId,
          userId,
          abort,
          sender,
          overrides,
          maxSteps,
          {
            kind,
            trailingUserTurn: trailing,
            resume: resumeArg,
            requestSystem,
            // 首步溢出的自动恢复只对用户发送的回合（CH15）
            overflowHold: continuations === 0 && kind === "send",
            stop: {
              before,
              limitReached: continuations >= STOP_HOOK_MAX_CONTINUATIONS,
              stopHookActive: kind === "stopHook",
            },
          },
        );
        first ??= turn.result;
        if (turn.continuation === undefined || abort.signal.aborted) {
          // 续跑意图已登记（注册留给续跑轮）而评估后的收尾窗口内被「停止」：
          // 不续跑——这一轮的 finish 确被扣下才补推（ST3：照发一次、没有过界；
          // 信号在发射之前就已置位的轮次 finish 已照发，不补推）；释放本流注册
          // （身份守卫，不动并发流）——R59′
          if (turn.finishHeld) this.emitHeldFinish(sessionId, abort);
          this.releaseAbort(sessionId, abort);
          return first;
        }
        // 续跑 = 全新一轮（R2）：恢复参数不沿用；请求级上下文沿用（R57）；
        // 过界在下一轮起跑之前（ST3）；这一轮扣下的 finish 记给下一轮的顶部
        this.emitRoundEnd(sessionId, abort, "continuation");
        heldFinish = turn.finishHeld;
        kind = "stopHook";
        resumeArg = undefined;
        trailing = turn.continuation;
      }
    } catch (error) {
      this.closeCrossedSend(sessionId, abort, error);
      throw error;
    }
  }

  /** Stop 评估（编排器在 finish 之前回调，裁定 R59）：窗口内重注册中止控制器——
   *  「停止」可中断评估；槽位已被并发流接管（里面是别的流的控制器——裁定
   *  R69：评估 Stop 的轮次注册此刻仍是本流的，槽位空不算被接管）则放弃评估；
   *  不续跑或已中止即释放（只释放本流注册的那个） */
  private async evaluateStop(
    sessionId: number,
    abort: AbortController,
    input: StopEvaluation,
    onContinue: (continuation: string) => void,
  ): Promise<void> {
    const holder = this.aborts.get(sessionId);
    if (holder !== undefined && holder !== abort) {
      Log.warn(
        `chat Stop 评估跳过：会话 ${sessionId} 的中止注册已被并发流接管`,
      );
      return;
    }
    this.aborts.set(sessionId, abort);
    let continuing = false;
    try {
      const stop = await hooks().stop({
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
        hooks().systemMessage(STOP_HOOK_LIMIT_MESSAGE, sessionId);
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

  /** 只释放本流注册的中止控制器（不动并发流重新注册的那个） */
  private releaseAbort(sessionId: number, abort: AbortController): void {
    if (this.aborts.get(sessionId) === abort) {
      this.aborts.delete(sessionId);
    }
  }

  /** 回喂副本末尾追加合成 user 轮（Stop 续跑指令，不落库——裁定 R2）；没有续跑
   *  指令原样返回同一份上下文。view / summaryInput 透传上下文组装（压缩摘要轮
   *  用 summary 视图 + 摘要请求，CH1 / CH9；续跑轮不会是压缩轮，合成 user 轮
   *  不与摘要请求叠加） */
  private async assembleTurnContext(
    sessionId: number,
    userId: number,
    overrides: ChatModelParams | undefined,
    trailingUserTurn?: string,
    view: ChatContextView = "model",
    summaryInput?: SummaryRequestInput,
  ) {
    const ctx = await this.assembleContext(
      sessionId,
      userId,
      overrides,
      view,
      summaryInput,
    );
    return withTrailingUserTurn(ctx, trailingUserTurn);
  }

  /**
   * 通用编排（单轮）：解析模型/助手 → 合并参数 → 截断历史 → agent 流式执行 →
   * 持久化（AbortController 由调用方在首个 await 前注册并传入，此处负责
   * finally 清理）。resume（A2 批 Task 4）：中断轮 null 重入——thread/
   * turnKey 复用探测出的 pending 轮，收尾照常终态清理。AR-T5 第四刀：
   * 实现迁 chat-stream-orchestrator.streamAndPersist——服务核心能力经
   * StreamDeps 注入下行（成员见该接口定义：组装/工具集/fallback/快照/
   * 事件面/记录钩子等）。返回 Stop 续跑指令（评估由编排器在 finish 之前
   * 回调——R59；不评估 / 不续跑为 undefined）、本轮结局（CH2，编排器的
   * 返回值——result 为 undefined 只出现在编排器替身不交回结局的测试里，
   * 包装层按「没有结局」透传，R7）与本轮 finish 确被扣下的事实（finishHeld）。
   * 编排器的发射口经 turnEmitter（ST 五步判定）：静默轮 / 发送前自动压缩的
   * 摘要轮不发自己的终态，将续跑的轮次不发 finish——终态由回合包装层按事实
   * 收口（过界 + 按 finishHeld 补推）；编排器在 finish 被扣下之后异常逃逸
   * （生产不可达）由 catch 兜底补推带 quiet 的终态 error（见 closeHeldTurn；
   * 失败终态归调用方的入口除外）
   */
  private async runTurn(
    sessionId: number,
    userId: number,
    abort: AbortController,
    sender?: WebContents,
    overrides?: ChatModelParams,
    maxSteps: number = DEFAULT_MAX_STEPS,
    request: TurnRequest = { kind: "send" },
  ): Promise<{
    continuation: string | undefined;
    result: TurnResult | undefined;
    /** 本轮的 finish 按 ST3 扣下了、确实没有发出去——回合包装层据此补推 */
    finishHeld: boolean;
  }> {
    // HK：会话常驻上下文（SessionStart 的 additionalContext）并入请求级上下文；
    // 压缩轮不带；Stop 续跑轮沿用既有常驻（不再触发 SessionStart）；信号已
    // 中止（如 UserPromptSubmit 评估中被停止）不评估——F.3 视同未触发
    const resident =
      request.kind === "compact" || abort.signal.aborted
        ? undefined
        : request.kind === "stopHook"
          ? hooks().residentContext(sessionId)
          : await hooks().onTurnStart({
              sessionId,
              turnKind: request.kind,
              permissionMode: this.hookPermissionMode(sessionId),
              signal: abort.signal,
            });
    const effectiveSystem = joinContextParts(request.requestSystem, resident);
    // 压缩摘要轮：summary 视图带摘要请求（CH9）——history 是一条 user 消息、
    // system 固定为摘要提示词
    const view: ChatContextView =
      request.kind === "compact" ? "summary" : "model";
    let continuation: string | undefined;
    const stop = request.stop;
    // 发射口（ST 五步判定，见 turnEmitter）：静默轮与发送前自动压缩的摘要轮
    // 不发自己的终态；Stop 评估要求续跑（continuation 有值）且发射时未被
    // 「停止」的轮次不发 finish——扣下的事实经 held 交回给回合包装层；首步
    // 溢出暂挂轮的 stop() / fail() 也经这里
    const emitter = this.turnEmitter(
      abort,
      request,
      () => continuation !== undefined,
    );
    return streamAndPersist(
      {
        assembleContext: (id, uid, ov) =>
          this.assembleTurnContext(
            id,
            uid,
            ov,
            request.trailingUserTurn,
            view,
            request.summaryInput,
          ),
        effectiveContextWindow: (modelRow, providerRow) =>
          this.effectiveContextWindow(modelRow, providerRow),
        collectToolDefinitions: (...args) =>
          this.collectToolDefinitions(...args),
        allowExpertRecommend: (ctx) => this.allowExpertRecommend(ctx),
        warnIfImagesToNonVisionModel: (id, modelId, kept) =>
          this.warnIfImagesToNonVisionModel(id, modelId, kept),
        bindEmitPanel: (agent, id, snd) => this.bindEmitPanel(agent, id, snd),
        loadFallbackModel: (modelRow, uid, layers) =>
          this.loadFallbackModel(modelRow, uid, layers),
        agentRunner: this.agentRunner,
        isStreaming: (id) => this.aborts.has(id),
        onStreamEnd: (id) => {
          this.snapshots.delete(id);
          // 将评估 Stop 的轮次：中止注册留到评估之后再释放（R69）——编排器从
          // 收尾到 evaluateStop 之间有一次真实 I/O（deleteChatThread），空窗里
          // 落下的「停止」会落空。压缩轮同样不在此释放：编排器收尾之后还有
          // 转录 turnEnd / 删 thread / 推终态 chunk 等真实 I/O，摘要轮返回后
          // 才是结算（失败回滚删行）——槽位从注册到结算结束由本流持有，窗口
          // 里并发流进不来（结算期的释放归调用方：compact() 的 finally / 首步
          // 溢出恢复段的 finally / send() 的原消息轮）。不评估 Stop 的非压缩
          // 轮与信号已中止的非压缩轮照常在此释放
          if (request.kind !== "compact" && (!stop || abort.signal.aborted)) {
            this.releaseAbort(id, abort);
          }
        },
        // 静默的压缩轮（CH15 恢复用）：编排器的快照口换成不做的——摘要轮的
        // 增量不进流态快照；落库 / 转录 / 钩子不经它们，照旧
        accumulateSnapshot: request.muted
          ? ignoreChunk
          : (id, chunk) => this.accumulateSnapshot(id, chunk),
        // 发射口：上方造好的回合发射口（ST 五步判定）
        emit: emitter.emit,
        appendMessage: (p) => this.sessions.appendMessage(p),
        voidApprovals: (id) => this.approvals.voidAll(id),
        generateTitle: (id, uid, snd, titleCtx) =>
          this.generateTitleIfFirstExchange(id, uid, snd, titleCtx),
        // HK（R59）：正常完成的回合在推 finish 之前回调 Stop 评估
        evaluateStop: stop
          ? () =>
              this.evaluateStop(sessionId, abort, stop, (text) => {
                continuation = text;
              })
          : undefined,
        // 首步溢出暂挂（CH15）：只有用户发送回合的首轮置真（回合包装给定）
        overflowHold: request.overflowHold,
        // TR：会话记录回合钩子（门面自吞错；开关关 / 替身库缺委托时 no-op）
        transcript: sessionTranscripts().turnHooks(),
      },
      sessionId,
      userId,
      abort,
      sender,
      overrides,
      effectiveSystem,
      maxSteps,
      request.resume,
      request.kind,
    )
      .then((result) => ({
        continuation,
        result,
        finishHeld: emitter.held.finish,
      }))
      .catch(async (error: unknown) => {
        // TR：编排器收尾面之外的异常逃逸（预检段抛错）——未收尾回合补记
        // interrupted 后原样上抛（门面自吞错，不改既有错误传播）
        await sessionTranscripts().turnInterrupted(
          sessionId,
          error instanceof Error ? error.message : String(error),
        );
        this.closeHeldTurn(sessionId, abort, emitter.held, error);
        throw error;
      });
  }

  /**
   * 扣下 finish 之后编排器异常逃逸的兜底（ST4）：被扣的 finish 已不会有人补
   * ——回合包装层的 catch 只对已登记的过界动手，此时还没发 round-end（首轮）
   * ——不补就是零终态。生产不可达（编排器发射之后只剩 void generateTitle 与
   * 自吞错的 turnEnd），但「过界之后一定有终态」的不变量不依赖这一点：扣留
   * 在册就补推一条带 quiet 的终态 error 并复位扣留登记；终态一经下发，本流的
   * 过界登记作废（上一轮已过界的续跑轮走到这里时，包装层的 catch 不再补推
   * 第二个）。本流的失败终态归调用方（callerTerminals 在册，见 EntryOptions）
   * 则什么都不发——调用方必发自己的那条（审批恢复入口的
   * APPROVAL_RESUME_FAILED），与过界之后抛错逃逸的补推同判（closeCrossedSend）。
   * 没扣下也不发——形态不变
   */
  private closeHeldTurn(
    sessionId: number,
    abort: AbortController,
    held: { finish: boolean },
    error: unknown,
  ): void {
    if (!held.finish || this.callerTerminals.has(abort)) return;
    held.finish = false;
    this.crossings.delete(abort);
    this.emit(sessionId, quietErrorChunk(error));
  }

  /**
   * 上下文组装（send 与用量拆解共用）：会话/模型/助手 → 参数合并 →
   * 压缩态过滤历史 → agent/模式/技能 → system（含压缩摘要）。view 缺省
   * model；压缩摘要轮由 runTurn 闭包带入 summary + 摘要请求（CH1 / CH9），
   * 压缩前置段带 summary 不带请求（读原始行算计划）——只有这一种调用形状的
   * 返回类型收窄为 ChatCompactionAssembly（原始行必在场），前置段据此不设兜底
   */
  private assembleContext(
    sessionId: number,
    userId: number,
    overrides?: ChatModelParams,
  ): Promise<ChatAssembly>;
  /** summary 视图不带摘要请求（压缩前置段）：原始行必在场 */
  private assembleContext(
    sessionId: number,
    userId: number,
    overrides: ChatModelParams | undefined,
    view: "summary",
  ): Promise<ChatCompactionAssembly>;
  /** 其它形状（视图与摘要请求随变量透传）：原始行不在场 */
  private assembleContext(
    sessionId: number,
    userId: number,
    overrides?: ChatModelParams,
    view?: ChatContextView,
    summaryInput?: SummaryRequestInput,
  ): Promise<ChatAssembly>;
  private async assembleContext(
    sessionId: number,
    userId: number,
    overrides?: ChatModelParams,
    view: ChatContextView = "model",
    summaryInput?: SummaryRequestInput,
  ): Promise<ChatAssembly> {
    // AR-T5 首刀：实现整体迁 chat-context-assembly.ts（行为逐行等价，
    // this 依赖经 ChatAssemblyDeps 显式注入面注入）；本薄委托保留四
    // 调用点（sendRound/streamAndPersist/probeSendCost/getUsageBreakdown）
    // 签名不变
    return assembleChatContext(
      {
        getSession: (id) => this.sessions.getSession(id),
        getEffectiveModelId: (id) => this.sessions.getEffectiveModelId(id),
        // 原可选链语义保真：测试窄 stub 的 sessions 可能不带该成员
        // （缺席=未启用，undefined 而非 throw）
        getRunFollowupContext:
          this.sessions.getRunFollowupContext &&
          ((id: number) => this.sessions.getRunFollowupContext(id)),
        resolveAgentOptions: (session, id, modelId) =>
          this.resolveAgentOptions(session, id, modelId),
        resolveWorkflowCreatorEnabled: (id) =>
          this.resolveWorkflowCreatorEnabled(id),
        collectEnabledSkills: (dir) => this.collectEnabledSkills(dir),
        collectSkills: (dir) => this.collectSkills(dir),
        getProjectPromptContext: async (projectId) =>
          (await this.projectRepo?.getPromptContext(projectId)) ?? null,
        runtimeFilter: () => this.runtimeFilter?.() ?? [],
        effectiveContextWindow: (modelRow, providerRow) =>
          this.effectiveContextWindow(modelRow, providerRow),
        memberChatModel: (modelRow, providerRow) =>
          this.memberChatModel(modelRow, providerRow),
        respondApproval: (toolCallId, approved) =>
          this.approvals.respond(toolCallId, approved),
      },
      sessionId,
      userId,
      overrides,
      view,
      summaryInput,
    );
  }

  /**
   * 上下文用量拆解（chat:usage）：与下次请求同口径组装并按五类估算
   * token 占比；会话缺失/未配模型返回 null（前端灰态）。
   * 可观测性批（2026-11-05）：truncated 截断标志透出（已裁早期上下文
   * 提示）；member 为成员调度累计（llmCallEvent meta 行——真实发生量，
   * 独立于五类估算，无成员调用的会话不携带）
   */
  async getUsageBreakdown(
    sessionId: number,
    userId: number,
  ): Promise<ContextUsageBreakdown | null> {
    try {
      const ctx = await this.assembleContext(sessionId, userId);
      const toolDefinitions =
        ctx.mode === "ask"
          ? []
          : this.collectToolDefinitions(
              ctx.agent,
              ctx.allSkills,
              ctx.isProjectSession,
              // 二期 T3：估算口径与下次请求同集；无中止信号（未发起流）
              ctx.team,
              ctx.toolGate,
              this.allowExpertRecommend(ctx),
              // MCP 折叠自适应（§6-3）：与下次请求同口径
              this.effectiveContextWindow(ctx.modelRow, ctx.providerRow),
              // C4 tools 路由（B2 批 Task 3）：与下次请求同集（估算口径一致）
              ctx.modelRow.modelId,
            );
      // 成员调度累计：meta 非空行即成员补全埋点（当前唯一 meta 写入面）
      const memberRows = await prisma.llmCallEvent.findMany({
        where: { scene: "chat", sessionId, meta: { not: null } },
        select: { inputTokens: true, outputTokens: true },
      });
      return {
        ...computeUsageBreakdown({
          systemWithSummary: ctx.systemWithSummary,
          skills: ctx.skills,
          toolDefinitions,
          history: ctx.history,
          // 三层生效值（provider 窗口批）：截断按它执行，面板显示同源
          contextWindow: this.effectiveContextWindow(
            ctx.modelRow,
            ctx.providerRow,
          ),
          params: ctx.merged,
          // B4 批 Task 4：anthropic 族瘦身豁免同口径（与下次请求实际
          // 回喂一致——豁免在座按全文计）；B4 批 Task 5：计数乘该族
          // EMA 比率（面板展示与截断判定同源校准口径）
          skipForCache: ctx.providerRow.type === "anthropic",
          calibration: {
            providerType: ctx.providerRow.type,
            modelName: ctx.modelRow.modelId,
          },
        }),
        ...(memberRows.length > 0
          ? { member: summarizeMemberUsage(memberRows) }
          : {}),
        // 记忆占用（批9 P6）：个性化段注入 token（含于 system，拆解透出）
        ...(ctx.personalizationTokens > 0
          ? { memory: ctx.personalizationTokens }
          : {}),
      };
    } catch {
      return null;
    }
  }

  /** chunk 累积进主进程快照（text/thinking 追加，工具事件保序合入） */
  private accumulateSnapshot(sessionId: number, chunk: ChatStreamChunk): void {
    const snap = this.snapshots.get(sessionId) ?? emptySnapshot();
    if (chunk.type === "text-delta") {
      snap.text += chunk.text;
    } else if (chunk.type === "reasoning-delta") {
      snap.thinking += chunk.text;
    } else if (
      chunk.type === "tool-update" ||
      chunk.type === "approval-request"
    ) {
      this.applyToolChunk(snap, chunk);
    }
    this.snapshots.set(sessionId, snap);
  }

  /** 工具 chunk 合入快照：新 toolCallId 追加 order，浅合并状态字段 */
  private applyToolChunk(snap: StreamSnapshot, chunk: ToolStreamChunk): void {
    const existing = snap.tools.map[chunk.toolCallId];
    if (!existing) {
      snap.tools.order.push(chunk.toolCallId);
    }
    const state = existing ?? { toolName: chunk.toolName, state: "" };
    state.toolName = chunk.toolName;
    if (chunk.type === "tool-update") {
      state.state = chunk.state;
      if (chunk.args !== undefined) {
        state.args = chunk.args;
      }
      if (chunk.output !== undefined) {
        state.output = chunk.output;
      }
    } else {
      state.argSummary = chunk.argSummary;
    }
    snap.tools.map[chunk.toolCallId] = state;
  }

  /**
   * 查询会话流状态（切回会话时恢复 UI 用，spec §4；P1 增含 tools 态，
   * P3 增含 accessMode 供权限胶囊恢复）。A1 批 Task 5：增 pendingApprovals
   * ——重启恢复的待审行（消息级重建待审卡渲染源；活流挂起横幅仍由 tools
   * 流态渲染，两源不重叠）。A2 批 Task 4：增 resumableTurn——最新 pending
   * 聊天轮（「从中断处继续」渲染源；在飞轮/孤儿幽灵不透）
   */
  async status(sessionId: number): Promise<ChatStatusResult> {
    const snap = this.snapshots.get(sessionId);
    // 可恢复轮探测（失败不阻塞 status 主体——探测面自吞，恒 null 降级）
    let resumableTurn: ResumableTurnInfo | null = null;
    try {
      const session = await this.sessions.getSession(sessionId);
      if (session) {
        resumableTurn = await this.findResumableTurn(session);
      }
    } catch {
      // 会话行缺席/读失败：无恢复标记
    }
    return {
      streaming: this.aborts.has(sessionId),
      accessMode: this.permissionCenter.get(sessionId),
      text: snap?.text ?? "",
      thinking: snap?.thinking ?? "",
      tools: snap?.tools ?? { order: [], map: {} },
      pendingApprovals: this.approvals
        .listRestored(sessionId)
        .map(restoredApprovalItemOf),
      resumableTurn,
    };
  }

  /**
   * 被控面待审清单数据源（A2 批 Task 6，A1 deferred 清偿）：重启恢复的
   * 挂起行列表——server-face session/status 端点桥（chat:status.
   * pendingApprovals 同源同形；活流挂起由 approval-request chunk 流态
   * 渲染不进本清单）。归属校验在路由层（会话 owner 门），行级不滤
   */
  listPendingApprovals(sessionId: number): RestoredApprovalItem[] {
    return this.approvals.listRestored(sessionId).map(restoredApprovalItemOf);
  }

  /**
   * 会话可恢复轮判定（A2 批 Task 4 裁定 3 + I-2 幽灵缝）：在飞轮非恢复态
   * （aborts 门——流式中不渲染按钮）；最新 pending 轮存在且 thread 时间晚
   * 于会话行 createdAt 才可恢复——早于即孤儿（会话删除批清失败后 id 复用
   * 的幽灵 thread），探测面就地清扫后按不可恢复处理
   */
  private async findResumableTurn(session: {
    id: number;
    createdAt?: Date | string | null;
  }): Promise<ResumableTurnInfo | null> {
    if (this.aborts.has(session.id)) {
      return null;
    }
    const turn: PendingChatTurn | null = latestPendingChatTurn(session.id);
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
        Log.warn(`chat 孤儿 thread 清扫失败 (session ${session.id})`, e);
      }
      return null;
    }
    return { turnKey: turn.turnKey, interruptedAt: turn.interruptedAt };
  }

  /**
   * 标题模型调用（独立可注入点，测试覆写；默认真实调用当前会话模型）——
   * AR-T5 第二刀：默认实现迁 chat-aux-completions.titleCompletionText，
   * 本方法保留公开签名与实例覆写契约（generateChatTitle 经调用期分发）
   */
  async titleModelText(ctx: TitleCompletionCtx): Promise<string> {
    return titleCompletionText(ctx);
  }

  /**
   * 首轮问答完成后 AI 起标题（fire-and-forget；失败静默降级仅记日志，spec
   * §6）——AR-T5 第二刀：实现迁 chat-aux-completions.generateChatTitle
   */
  private async generateTitleIfFirstExchange(
    sessionId: number,
    userId: number,
    sender: WebContents | undefined,
    ctx: SessionModelCtx,
  ): Promise<void> {
    return generateChatTitle(
      {
        titleModel: (c) => this.titleModelText(c),
        getSession: (id) => this.sessions.getSession(id),
        renameSession: (id, title, uid) =>
          this.sessions.renameSession(id, title, uid),
        emit: (id, chunk) => this.emit(id, chunk),
      },
      sessionId,
      userId,
      ctx,
    );
  }

  /**
   * 落地页润色：一次性非流式补全，不落库不建 session（新建任务 spec §4.3
   * ——模型解析与 assembleContext 同口径）。AR-T5 第二刀：实现迁
   * chat-aux-completions.polishChatText
   */
  private async polishText(
    p: {
      workspaceId: number;
      text: string;
      style: PolishStyle;
    },
    userId: number,
  ): Promise<{ text: string }> {
    return polishChatText(
      { getWorkspace: (id) => this.sessions.getWorkspace(id) },
      p,
      userId,
    );
  }

  /**
   * 被控面桥（A9 批）：公开包装 polishText——server-face routes 经
   * ServerFaceChat 结构子集调用（polishText 保持私有，IPC chat:polish
   * 接线不变）
   */
  async polish(
    p: { workspaceId: number; text: string; style: PolishStyle },
    userId: number,
  ): Promise<{ text: string }> {
    return this.polishText(p, userId);
  }

  /**
   * 会话转办交接摘要（批 12）：归属校验 → 读会话消息生成五段式 markdown
   * （模型=会话当前模型，回落默认候选序，见 handover-summary.ts）。
   * 公开方法（与 send/status 同口径）：无消息/无模型/调用失败抛中文错误，
   * 前端 toast 直显。AR-T5 第二刀：实现迁 chat-aux-completions
   * .chatHandoverSummary
   */
  async handoverSummary(sessionId: number, userId: number): Promise<string> {
    return chatHandoverSummary(
      {
        assertSessionOwned: (id, uid) =>
          this.sessions.assertSessionOwned(id, uid),
        getSession: (id) => this.sessions.getSession(id),
        modelText: this.handoverModelText,
      },
      sessionId,
      userId,
    );
  }

  /**
   * 重启恢复入口（A1 批 Task 5）：Application 启动时扫 approvalPending
   * 未决行重建内存表（ensureApprovalPendingTable 之后调用——建表先行，
   * 否则 list 查询 no such table）。恢复行无活流等待者，待审卡经
   * chat:status.pendingApprovals 透出渲染。AR-T5 第三刀：实现迁
   * chat-approval-resume.restorePendingApprovals
   */
  async restorePendingApprovals(): Promise<void> {
    return restorePendingApprovalsImpl({
      restore: () => this.approvals.restore(),
    });
  }

  /**
   * 恢复行决议续跑（A2 批 Task 4 切换：决议即 resume 原流；先试 resume、
   * RESUME_THREAD_LOST 降级续新流——语义详见实现侧注释）。AR-T5 第三刀：
   * 实现迁 chat-approval-resume.resumeRestoredApproval——回调倒置面，
   * send/resumeTurn/findResumableTurn/emit 经 deps 注入下行。两个流入口都带
   * { failureTerminal: "caller" }（Ruling P-8）：这条入口在流失败时必发自己的
   * 终态 error（APPROVAL_RESUME_FAILED，是它唯一的失败提示），回合包装层与
   * send() 的 catch 过界之后不再替它补推静默的终态——此前过界后抛错会连发
   * 两个终态，违反 ST1「一次发送恰好一个终态」
   */
  private async resumeRestoredApproval(
    meta: ApprovalPendingMeta,
    approved: boolean,
  ): Promise<void> {
    return resumeRestoredApprovalImpl(
      {
        getSession: (id) => this.sessions.getSession(id),
        findResumableTurn: (session) => this.findResumableTurn(session),
        preseedDecision: (toolCallId, approvedFlag, sessionId, secondary) =>
          this.approvals.preseedDecision(
            toolCallId,
            approvedFlag,
            sessionId,
            secondary,
          ),
        resumeTurn: (sessionId, turnKey, userId) =>
          this.resumeTurn(
            sessionId,
            turnKey,
            userId,
            undefined,
            CALLER_TERMINAL,
          ),
        send: (params, userId) =>
          this.send(params, userId, undefined, CALLER_TERMINAL),
        emit: (sessionId, chunk) => this.emit(sessionId, chunk),
      },
      meta,
      approved,
    );
  }

  stop(sessionId: number): void {
    this.aborts.get(sessionId)?.abort();
  }

  /** 远控审批应答（server-face session/approve 转发；不匹配 pending 返 false） */
  respondApproval(toolCallId: string, approved: boolean): boolean {
    return this.approvals.respond(toolCallId, approved);
  }

  /** 工作空间级工具记忆写（薄委托 chat-permission-center——P1-7 第二刀
   *  迁出；IPC 与远控 remember 共用语义/幂等/审计见实现侧注释，
   *  respondApprovalRemember 调用面签名不变） */
  async rememberTool(
    workspaceId: number,
    toolName: string,
    userId: number,
    pattern?: string | null,
  ): Promise<void> {
    return this.permissionCenter.rememberTool(
      workspaceId,
      toolName,
      userId,
      pattern,
    );
  }

  /** 远控审批应答（可选记住——审批记住批；语义详见实现侧注释）。
   *  AR-T5 第三刀：实现迁 chat-approval-resume.respondApprovalRemember */
  async respondApprovalRemember(
    sessionId: number,
    toolCallId: string,
    approved: boolean,
    userId: number,
    remember: boolean,
    toolName: string | null,
    pattern?: string | null,
  ): Promise<{ hit: boolean; remembered: boolean }> {
    return respondApprovalRememberImpl(
      {
        assertSessionOwned: (id, uid) =>
          this.sessions.assertSessionOwned(id, uid),
        getSession: (id) => this.sessions.getSession(id),
        rememberTool: (workspaceId, name, uid, pat) =>
          this.rememberTool(workspaceId, name, uid, pat),
        respond: (callId, flag) => this.approvals.respond(callId, flag),
      },
      {
        sessionId,
        toolCallId,
        approved,
        userId,
        remember,
        toolName,
        pattern,
      },
    );
  }
}
