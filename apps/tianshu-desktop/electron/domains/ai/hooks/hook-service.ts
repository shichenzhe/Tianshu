/**
 * 生命周期 hook 门面（HK 批，spec 2026-12-19 §5）：宿主适配层——读配置
 * （hook-config-loader）、审阅过滤（hook-approvals）、载荷与执行（core
 * runHooks）、transcript hook 行 / 近期运行 / 审计 / 渲染层广播 / 退出时限 /
 * 设置页数据。fail-open：任何异常自吞不阻断主流程（同类告警只记一次）。
 * 审阅制：指纹未批准一律不执行；被拒的静默跳过；待审阅的登记并广播
 * hooks:pending（每个指纹只提示一次）。
 * hooks() 未装配时返回 no-op 实例（裁定 R15）——Application.ts 显式
 * setHookService(new HookService({ auditSink }))（构造入参 = 生产依赖的
 * 覆盖项，未给出的取 productionDeps()，裁定 R52）。
 */
import { app, BrowserWindow, shell } from "electron";
import Log from "../../../commons/Log";
import { appDataHome } from "../../../commons/paths";
import prisma from "../../../commons/prisma-client";
import {
  getAppOptionMap,
  OPTION_NAMES,
  parseBoolOption,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import type { TurnKind } from "@tianshu/core/session-transcript";
import {
  EMPTY_HOOK_DECISION,
  HOOK_SCOPE_ORDER,
  buildHookPayload,
  joinHookContributions,
  mergeHookConfigs,
  runHooks,
  selectHooksForEvent,
  type HookDecision,
  type HookDefinition,
  type HookEventName,
  type HookExecutor,
  type HookPayloadBase,
  type HookRunOutcome,
  type HookPermissionMode,
  type HookResult,
  type HookScope,
  type HookType,
  type ParsedHookFile,
} from "@tianshu/core/hooks";
import { extractAssistantText } from "../chat/assistant-text";
import { ownedWorkspaceId } from "../chat/session-record";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import {
  sessionTranscripts,
  workspaceDirectoryOf,
  type HookTranscriptInput,
} from "../chat/session-transcript";
import type { SecurityEvent } from "../../../../src-react/domains/security/model/types";
import type {
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from "../agent/tool-hooks";
import {
  createHookConfigLoader,
  hookConfigPath,
  type HookConfigLoadFn,
} from "./hook-config-loader";
import {
  listHookApprovals,
  setHookApproval,
  type HookApprovalDb,
  type HookApprovalValue,
} from "./hook-approvals";
import { createHookConfigFile } from "./hook-config-files";
import { createHookExecutors, hookChildEnv } from "./hook-executors";

/** Stop 续跑上限（每用户回合；裁定 R4：不重置） */
export const STOP_HOOK_MAX_CONTINUATIONS = 8;
export const STOP_HOOK_LIMIT_MESSAGE = `Stop hook 续跑已达本轮上限（${STOP_HOOK_MAX_CONTINUATIONS} 次），到此结束`;
/** 应用退出时 SessionEnd 的总预算（spec §9） */
export const SESSION_END_BUDGET_MS = 5_000;
/** 近期运行环形缓冲容量（spec §5.9） */
const RECENT_RUNS_LIMIT = 200;
/** transcript hook 行里 target 的截断长度 */
const TRANSCRIPT_TARGET_SLICE = 500;
/** hook 拦截而未给理由时的文案 */
const HOOK_BLOCK_FALLBACK = "已被 hook 拦截";
/** hook 未给理由时的审计摘要（审计中心不留空摘要） */
const AUDIT_SUMMARY_NO_REASON = "hook 未提供理由";
/** 「拦截」审计面只记这三个事件（hook 拦下了工具调用或用户消息，spec §5.9） */
const DENIED_AUDIT_EVENTS: ReadonlySet<string> = new Set([
  "PreToolUse",
  "PermissionRequest",
  "UserPromptSubmit",
]);
/** 提示类事件：非阻断错误经 toast 展示（裁定 R20） */
const PROMPT_EVENTS: ReadonlySet<string> = new Set([
  "SessionStart",
  "UserPromptSubmit",
]);
const STOP_BLOCKED_PREFIX =
  "上一轮回答被 Stop hook 拦下，请根据以下说明继续完成本轮任务后再结束：";
const STOP_CONTEXT_PREFIX =
  "Stop hook 为本轮追加了以下说明，请据此继续后再结束：";
/** 非阻断错误的中文说明（错误条目无输出预览时用；主进程文案，同 STOP_HOOK_LIMIT_MESSAGE 先例——裁定 R35） */
const OUTCOME_NOTE: Readonly<Record<HookRunOutcome, string>> = {
  success: "",
  blocked: "阻断",
  error: "出错",
  timeout: "超时",
  aborted: "已中止",
  invalidOutput: "输出无效",
};

export type HookStartSource = "startup" | "resume" | "compact";
type PermissionMode = HookPermissionMode;

export interface HookRunRecord {
  at: number;
  sessionId: number | null;
  event: HookEventName;
  scope: HookScope;
  hookType: HookType;
  target: string;
  description: string | null;
  outcome: HookResult["outcome"];
  exitCode: number | null;
  durationMs: number;
  decision?: string;
  /** 输出预览（stderr 优先） */
  summary: string;
}

export interface HookListItem {
  fingerprint: string;
  event: HookEventName;
  matcher: string | null;
  type: HookType;
  /** 变量展开后的命令 / URL（实际执行内容） */
  target: string;
  rawTarget: string;
  /** http 的请求头（解析期展开后的原样文本）——审阅列表须让用户看到头（裁定 R31） */
  headers: Record<string, string> | null;
  description: string | null;
  scope: HookScope;
  configPath: string;
  cwd: string;
  async: boolean;
  timeoutSec: number;
  approval: "pending" | "approved" | "rejected";
  /** 同一位置先前批准过的版本（内容变化后的对照，裁定 R14 / R19） */
  previous: {
    decision: "approved" | "rejected";
    target: string;
    decidedAt: string;
  } | null;
}

export interface HooksListView {
  enabled: boolean;
  files: ParsedHookFile[];
  hooks: HookListItem[];
  pendingCount: number;
}

export interface PromptHookVerdict {
  /** 仅本轮的 additionalContext */
  context?: string;
  /** 非空 = 本轮不发送 */
  blockReason?: string;
}

export interface HookServiceDeps {
  /** option 表（开关 + 审阅）；缺省 prisma */
  db?: HookApprovalDb & OptionPrismaLike;
  loader?: HookConfigLoadFn;
  executors?: Record<HookType, HookExecutor>;
  /** 会话运行目录（工作空间绑定目录；未绑定为 null） */
  cwdOfSession?: (sessionId: number) => Promise<string | null>;
  messageCount?: (sessionId: number) => Promise<number>;
  lastAssistantMessage?: (
    sessionId: number,
  ) => Promise<{ id: number; text: string } | null>;
  transcriptPathOf?: (sessionId: number) => Promise<string | null>;
  recordHook?: (sessionId: number, event: HookTranscriptInput) => Promise<void>;
  auditSink?: (event: SecurityEvent) => void;
  broadcast?: (channel: string, payload: unknown) => void;
  /** 工作空间归属校验（选中空间时读配置 / 审阅动作的前置，裁定 R51） */
  assertWorkspaceOwned: (workspaceId: number, userId: number) => Promise<void>;
  workspaceDirectoryOf?: (workspaceId: number) => Promise<string | null>;
  /** 「打开配置」时文件缺席则建骨架（工作空间本地档同时写 .gitignore） */
  createConfigFile?: (filePath: string, scope: HookScope) => Promise<void>;
  openPath?: (filePath: string) => Promise<string>;
  dataHome?: () => string;
  now?: () => number;
  sessionEndBudgetMs?: number;
  /** no-op 实例：一切评估短路（hooks() 未装配时的缺省，裁定 R15） */
  noop?: boolean;
}

type RequiredDeps = Required<
  Pick<
    HookServiceDeps,
    | "db"
    | "loader"
    | "executors"
    | "cwdOfSession"
    | "messageCount"
    | "lastAssistantMessage"
    | "transcriptPathOf"
    | "recordHook"
    | "broadcast"
    | "assertWorkspaceOwned"
    | "workspaceDirectoryOf"
    | "createConfigFile"
    | "openPath"
    | "dataHome"
    | "now"
    | "sessionEndBudgetMs"
  >
>;
type ResolvedDeps = RequiredDeps & Pick<HookServiceDeps, "auditSink">;

interface EmitInput {
  event: HookEventName;
  sessionId: number | null;
  /** 工具面端口逐流解析好的运行目录（缺席按会话解析） */
  cwd?: string | null;
  permissionMode?: PermissionMode;
  toolName?: string;
  fields?: Record<string, unknown>;
  subagent?: { id: string; name: string };
  signal?: AbortSignal;
}

/** 工具事件端口的会话绑定部分；成员标识与中止信号逐次经调用上下文传入（ToolHookCallContext） */
interface ToolSession {
  sessionId: number;
  cwd: string;
  permissionMode: PermissionMode;
}

function productionDeps(): ResolvedDeps {
  return {
    db: prisma.option,
    loader: createHookConfigLoader(),
    executors: createHookExecutors(),
    cwdOfSession: sessionWorkingDirectory,
    messageCount: (sessionId) => prisma.message.count({ where: { sessionId } }),
    lastAssistantMessage: async (sessionId) => {
      const rows = await prisma.message.findMany({
        where: { sessionId, role: "assistant" },
        orderBy: { id: "desc" },
        take: 1,
        select: { id: true, blocks: true },
      });
      const last = rows[0];
      return last
        ? { id: last.id, text: extractAssistantText(last.blocks) }
        : null;
    },
    transcriptPathOf: (sessionId) =>
      sessionTranscripts().existingFilePath(sessionId),
    recordHook: (sessionId, event) =>
      sessionTranscripts().recordHookEvent(sessionId, event),
    // 主窗定向（审阅 I-2 / 裁定 R65）：设置 Hook 页只挂主窗，文件窗收不到
    broadcast: sendToMainWindow,
    // 归属校验缺省：工作空间不存在或不属于该用户一律按「未绑定」拒绝——
    // 不泄漏工作空间是否存在，也不新增错误码（裁定 R51）
    assertWorkspaceOwned: async (workspaceId, userId) => {
      if ((await ownedWorkspaceId(prisma, workspaceId, userId)) === null) {
        throw new Error("HOOK_WORKSPACE_UNBOUND");
      }
    },
    workspaceDirectoryOf,
    createConfigFile: createHookConfigFile,
    openPath: (filePath) => shell.openPath(filePath),
    dataHome: appDataHome,
    now: Date.now,
    sessionEndBudgetMs: SESSION_END_BUDGET_MS,
  };
}

async function sessionWorkingDirectory(
  sessionId: number,
): Promise<string | null> {
  const row = await prisma.session.findFirst({
    where: { id: sessionId },
    select: { workspaceId: true },
  });
  return row ? hookCwdOf(await workspaceDirectoryOf(row.workspaceId)) : null;
}

/** hook 口径的工作目录：库内绑定目录经与工具面同款的规范化（指纹含 cwd——
 *  设置页 / 回合级事件 / 工具事件三处必须同形） */
function hookCwdOf(directoryPath: string | null): string | null {
  return directoryPath ? normalizeWorkspacePath(directoryPath) : null;
}

/** 主窗定向发送：设置 Hook 页只挂在主窗（文件窗无侧边栏与设置弹窗），hook
 *  事件只发主窗——主窗 = getAllWindows 首个（主窗先建不变式，与被控面 ui:*
 *  的 findMainWindow 同款取法）；主窗缺失 / 已销毁为降级态，不抛（待审阅
 *  状态仍可在 Hook 页看到）。导出仅为可测 */
export function sendToMainWindow(channel: string, payload: unknown): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

/** Stop 续跑指令（回喂模型，合成 user 轮——裁定 R2 / R3） */
function stopContinuation(
  decision: HookDecision,
): { continuation: string } | null {
  const context = joinHookContributions(decision.context);
  if (decision.decision !== "block" && !context) {
    return null;
  }
  const head =
    decision.decision === "block"
      ? [STOP_BLOCKED_PREFIX, decision.reason?.trim()]
      : [STOP_CONTEXT_PREFIX];
  return {
    continuation: [...head, context]
      .filter((part) => part?.trim())
      .join("\n\n"),
  };
}

export class HookService {
  private readonly deps: ResolvedDeps;
  private readonly noop: boolean;
  private readonly recent: HookRunRecord[] = [];
  /** 待审阅：指纹 → 定义（发现即登记，决议后移除） */
  private readonly pending = new Map<string, HookDefinition>();
  /** 本进程内触发过 SessionStart 的会话（SessionEnd 的受众） */
  private readonly startedSessions = new Set<number>();
  /** SessionStart 评估在途的会话（删除面据此标记「评估期间被删」） */
  private readonly startingSessions = new Set<number>();
  /** SessionStart 评估在途期间被删除的会话（评估结束时消费，恒短命） */
  private readonly deletedWhileStarting = new Set<number>();
  /** 压缩完成、下一回合补发 SessionStart(source=compact) 的会话 */
  private readonly compactPending = new Set<number>();
  /** 会话常驻上下文（SessionStart 的 additionalContext） */
  private readonly sessionContext = new Map<number, string>();
  /** 会话最后一次绑定的运行目录——只供会话被删除触发的 SessionEnd 回落（R62′ /
   *  R67：session_deleted 在会话行已删之后发出，回查落空时用原目录——工作空间级
   *  SessionEnd hook 才能触发；app_quit 回查落空 = 会话已解绑，与其余事件 /
   *  工具面 / 设置页同一口径回落数据根） */
  private readonly sessionCwd = new Map<number, string>();
  private readonly loggedFiles = new WeakSet<ParsedHookFile>();
  private readonly warned = new Set<string>();
  private approvals: Promise<Map<string, HookApprovalValue>> | null = null;
  /** 最近一次审阅表读取失败（fail-closed 期间不登记待审阅，修复轮 F-2） */
  private approvalsReadFailed = false;
  private enabled: boolean | null = null;
  private quitting = false;

  /** 装配入参：生产依赖的覆盖项——未给出的取 productionDeps()（归属校验等
   *  安全缺省不可经「不传」绕过，裁定 R52）；`{ noop: true }` = 未装配的
   *  no-op 实例（其归属校验恒拒，未装配期防御） */
  constructor(overrides: Partial<HookServiceDeps> = {}) {
    this.deps = { ...productionDeps(), ...overrides } as ResolvedDeps;
    this.noop = overrides.noop === true;
  }

  // ---------- 总开关 ----------

  /** option 表 hooksEnabled（缺省开）；读值缓存，settings:set 写入后失效 */
  async isEnabled(): Promise<boolean> {
    if (this.noop) {
      return false;
    }
    if (this.enabled !== null) {
      return this.enabled;
    }
    try {
      const map = await getAppOptionMap(this.db(), [OPTION_NAMES.hooksEnabled]);
      this.enabled = parseBoolOption(map.get(OPTION_NAMES.hooksEnabled), true);
    } catch (error) {
      // 读失败本次按开返回但不缓存（修复轮 F-1）：下次使用重读
      this.warnOnce("enabled", "读取 hooksEnabled 失败，按开处理", error);
      return true;
    }
    return this.enabled;
  }

  invalidateEnabled(): void {
    this.enabled = null;
  }

  // ---------- 回合级事件 ----------

  /** 回合起点：SessionStart 评估（压缩轮 / Stop 续跑轮由调用方不调）；返回会话
   *  常驻上下文（spec §5.1：本进程内后续每轮回喂）。评估随「停止」收割
   *  （spec §5.7）——被收割视同未触发（不记已 start、不写常驻上下文） */
  async onTurnStart(input: {
    sessionId: number;
    turnKind: TurnKind;
    permissionMode: PermissionMode;
    signal?: AbortSignal;
  }): Promise<string | undefined> {
    if (!(await this.isEnabled())) {
      return undefined;
    }
    return this.guard(
      "onTurnStart",
      async () => {
        const sessionId = input.sessionId;
        const afterCompact = this.compactPending.delete(sessionId);
        if (afterCompact || !this.startedSessions.has(sessionId)) {
          // 「评估在途」标记先于第一个 await（startSource 是库读）——删除面据此标记
          this.startingSessions.add(sessionId);
          let decision: HookDecision;
          // 「评估期间会话被删」标记一律在 finally 里消费（R67）：正常路径据此
          // 判定视同未触发；求值抛错的异常路径上顺手清掉，不留永不可达的标记
          let deleted: boolean;
          try {
            const source = await this.startSource(sessionId, afterCompact);
            decision = await this.emit({
              event: "SessionStart",
              sessionId,
              permissionMode: input.permissionMode,
              signal: input.signal,
              fields: { source },
            });
          } finally {
            this.startingSessions.delete(sessionId);
            deleted = this.deletedWhileStarting.delete(sessionId);
          }
          // 评估被「停止」收割、或评估期间会话被删 = 视同未触发：不记已 start、
          // 不写常驻上下文；前者把压缩补发标记复原，下一回合重新评估（R60）
          if (input.signal?.aborted || deleted) {
            if (afterCompact && !deleted) {
              this.compactPending.add(sessionId);
            }
            return this.sessionContext.get(sessionId);
          }
          this.startedSessions.add(sessionId);
          this.setSessionContext(
            sessionId,
            joinHookContributions(decision.context),
          );
        }
        return this.sessionContext.get(sessionId);
      },
      undefined,
    );
  }

  residentContext(sessionId: number): string | undefined {
    return this.sessionContext.get(sessionId);
  }

  /** 压缩摘要回填成功后调用：下一回合补发 SessionStart(source=compact) */
  noteCompact(sessionId: number): void {
    if (!this.noop) {
      this.compactPending.add(sessionId);
    }
  }

  /** 用户提交提示（落库之前）：blockReason 非空 = 本轮不发送；评估随「停止」
   *  收割（spec §5.7，signal 透传 runHooks） */
  async userPromptSubmit(input: {
    sessionId: number;
    prompt: string;
    permissionMode: PermissionMode;
    signal?: AbortSignal;
  }): Promise<PromptHookVerdict> {
    if (!(await this.isEnabled())) {
      return {};
    }
    return this.guard(
      "userPromptSubmit",
      async () => {
        const decision = await this.emit({
          event: "UserPromptSubmit",
          sessionId: input.sessionId,
          permissionMode: input.permissionMode,
          signal: input.signal,
          fields: { prompt: input.prompt },
        });
        return {
          ...(decision.decision === "block"
            ? { blockReason: decision.reason?.trim() || HOOK_BLOCK_FALLBACK }
            : {}),
          ...(decision.context.length > 0
            ? { context: joinHookContributions(decision.context) }
            : {}),
        };
      },
      {},
    );
  }

  /** 回合开始前取最后一条 assistant 消息 id（Stop 评估的「有无新输出」基准） */
  async lastAssistantId(sessionId: number): Promise<number | null> {
    if (this.noop || !(await this.isEnabled())) {
      return null;
    }
    return this.guard(
      "lastAssistantId",
      async () => (await this.deps.lastAssistantMessage(sessionId))?.id ?? null,
      null,
    );
  }

  /** 主理人回合正常完成后评估：返回续跑指令，或 null = 本轮到此结束 */
  async stop(input: {
    sessionId: number;
    /** 回合开始前的最后 assistant id；无新输出不评估 */
    before: number | null;
    stopHookActive: boolean;
    permissionMode: PermissionMode;
    signal: AbortSignal | undefined;
  }): Promise<{ continuation: string } | null> {
    if (!(await this.isEnabled())) {
      return null;
    }
    return this.guard(
      "stop",
      async () => {
        const last = await this.deps.lastAssistantMessage(input.sessionId);
        if (!last || last.id === input.before) {
          return null;
        }
        const decision = await this.emit({
          event: "Stop",
          sessionId: input.sessionId,
          permissionMode: input.permissionMode,
          signal: input.signal,
          fields: {
            stop_hook_active: input.stopHookActive,
            last_assistant_message: last.text,
          },
        });
        return stopContinuation(decision);
      },
      null,
    );
  }

  /** 压缩摘要轮之前：评估随「停止」收割（spec §5.7，signal 透传 runHooks） */
  async preCompact(input: {
    sessionId: number;
    trigger: "manual" | "auto";
    signal?: AbortSignal;
  }): Promise<void> {
    await this.emit({
      event: "PreCompact",
      sessionId: input.sessionId,
      signal: input.signal,
      fields: { trigger: input.trigger, custom_instructions: null },
    });
  }

  async subagentStart(input: {
    sessionId: number;
    memberId: string;
    memberName: string;
    task: string;
  }): Promise<void> {
    const agent = { id: input.memberId, name: input.memberName };
    await this.emit({
      event: "SubagentStart",
      sessionId: input.sessionId,
      subagent: agent,
      fields: { agent_id: agent.id, agent_type: agent.name, task: input.task },
    });
  }

  async subagentStop(input: {
    sessionId: number;
    memberId: string;
    memberName: string;
  }): Promise<void> {
    await this.emit({
      event: "SubagentStop",
      sessionId: input.sessionId,
      subagent: { id: input.memberId, name: input.memberName },
      fields: {
        agent_id: input.memberId,
        agent_type: input.memberName,
        stop_hook_active: false,
      },
    });
  }

  // ---------- 会话生命周期收尾 ----------

  /** 会话被删除：对已 start 的会话发 SessionEnd(session_deleted)；全部被删会话
   *  的会话态一并清；SessionStart 评估在途的按「评估期间被删」标记，评估结束时
   *  视同未触发（不复活已删会话） */
  async sessionDeleted(sessionIds: readonly number[]): Promise<void> {
    for (const sessionId of sessionIds) {
      if (this.startingSessions.has(sessionId)) {
        this.deletedWhileStarting.add(sessionId);
      }
      if (this.startedSessions.delete(sessionId)) {
        await this.emit({
          event: "SessionEnd",
          sessionId,
          fields: { reason: "session_deleted" },
        });
      }
      this.forgetSession(sessionId);
    }
  }

  /** 应用退出：对本进程内触发过 SessionStart 的会话发 SessionEnd(app_quit)；
   *  总预算到点中止信号（执行器随即收割），只发一次 */
  async endAllOnQuit(): Promise<void> {
    const sessionIds = [...this.startedSessions];
    this.startedSessions.clear();
    if (this.noop || sessionIds.length === 0) {
      return;
    }
    const controller = new AbortController();
    // 双保险：信号让执行器收割；race 兜住不认信号的执行器（退出不被 hook 拖住）
    let budgetTimer: NodeJS.Timeout | undefined;
    const budget = new Promise<void>((resolve) => {
      budgetTimer = setTimeout(() => {
        controller.abort();
        resolve();
      }, this.deps.sessionEndBudgetMs);
    });
    try {
      await Promise.race([
        Promise.all(
          sessionIds.map((sessionId) =>
            this.emit({
              event: "SessionEnd",
              sessionId,
              signal: controller.signal,
              fields: { reason: "app_quit" },
            }),
          ),
        ),
        budget,
      ]);
    } finally {
      // emits 先完成时收掉预算定时器（修复轮 F-3——不留悬挂 timer）
      clearTimeout(budgetTimer);
    }
  }

  /** before-quit 拦一道：有在册会话才拦（同步短路），SessionEnd 结算后放行 */
  installQuitGuard(): void {
    app.on("before-quit", (event) => {
      if (this.noop || this.quitting || this.startedSessions.size === 0) {
        return;
      }
      this.quitting = true;
      event.preventDefault();
      void this.endAllOnQuit()
        .catch(noop)
        .finally(() => {
          // 退出流程结束即复位（R67）：退出若被别的监听器取消，下一次退出仍要
          // 结算 SessionEnd。复位后紧接的 app.quit 会再次进入本守卫——
          // startedSessions 已清空 → 直接放行，不重复结算
          this.quitting = false;
          app.quit();
        });
    });
  }

  /** 给用户看的提示（Stop 续跑上限、continue:false 的说明）→ 渲染层 toast；
   *  广播包进 observe（H.2：观测面不外抛——否则 abortTurnByHook 的中止会被
   *  safeAbortTurn 连吞） */
  systemMessage(message: string, sessionId?: number): void {
    if (this.noop || message.trim() === "") {
      return;
    }
    this.observe(() =>
      this.deps.broadcast("hooks:systemMessage", { message, sessionId }),
    );
  }

  // ---------- 工具 hook 面 ----------

  /** 判定链消费的端口（ChatService.resolveAgentOptions 每流装配一次）。成员标识与
   *  流中止信号由判定链逐次经调用上下文传入（tool-hooks.ts 的 toolHookContext）——
   *  端口不绑定成员；信号交给 runHooks 收割 hook 进程（spec §5.7） */
  toolHooksFor(input: {
    sessionId: number;
    /** 工作空间绑定目录；未绑定为 null（回落数据根分组目录） */
    cwd: string | null;
    permissionMode: PermissionMode;
    abortTurn: (reason: string) => void;
  }): ToolHooksPort {
    const session: ToolSession = {
      sessionId: input.sessionId,
      cwd: input.cwd ?? this.deps.dataHome(),
      permissionMode: input.permissionMode,
    };
    const call = (ctx: ToolHookCallContext) => ({ ...session, ...ctx });
    return {
      preToolUse: async (toolName, toolInput, ctx) => {
        const decision = await this.emit({
          event: "PreToolUse",
          ...call(ctx),
          toolName,
          fields: { tool_name: toolName, tool_input: toolInput },
        });
        return toPreToolUseVerdict(decision);
      },
      permissionRequest: async (toolName, toolInput, ctx) => {
        const decision = await this.emit({
          event: "PermissionRequest",
          ...call(ctx),
          toolName,
          fields: { tool_name: toolName, tool_input: toolInput },
        });
        return decision.decision === "approve" || decision.decision === "block"
          ? {
              approved: decision.decision === "approve",
              reason: decision.reason,
            }
          : undefined;
      },
      approvalPending: (toolName, toolInput, ctx) => {
        void this.emit({
          event: "Notification",
          ...call(ctx),
          toolName,
          fields: {
            message: `${toolName} 请求审批`,
            title: "需要你的确认",
            tool_name: toolName,
            tool_input: toolInput,
          },
        }).catch(noop);
      },
      postToolUse: async (toolName, toolInput, toolResponse, failed, ctx) => {
        const decision = await this.emit({
          event: failed ? "PostToolUseFailure" : "PostToolUse",
          ...call(ctx),
          toolName,
          fields: {
            tool_name: toolName,
            tool_input: toolInput,
            tool_response: toolResponse,
            ...(failed ? { error: toolResponse } : {}),
          },
        });
        return toPostToolUseVerdict(decision);
      },
      abortTurn: input.abortTurn,
    };
  }

  // ---------- 设置页数据 ----------

  async list(
    workspaceId: number | null,
    userId: number,
  ): Promise<HooksListView> {
    const { files, base } = await this.loadScopeFiles(userId, workspaceId);
    const approvals = await this.approvalMap();
    const merged = mergeHookConfigs(files);
    this.prunePending(files, merged);
    const hooks = merged.map((def) => toListItem(def, base, approvals));
    return {
      enabled: await this.isEnabled(),
      files,
      hooks,
      pendingCount: hooks.filter((hook) => hook.approval === "pending").length,
    };
  }

  /** 待审阅计数回落（设置页载入时）：当前口径下已从配置里删掉的 hook 不再计入
   *  ——只清本口径文件里的条目（pending 是跨工作空间的全局表，别的口径的待审阅
   *  项不动）；def.configPath 与 ParsedHookFile.path 是同一字符串口径 */
  private prunePending(
    files: ParsedHookFile[],
    merged: HookDefinition[],
  ): void {
    const listedFiles = new Set(files.map((file) => file.path));
    const listed = new Set(merged.map((def) => def.fingerprint));
    for (const [fingerprint, def] of this.pending) {
      if (listedFiles.has(def.configPath) && !listed.has(fingerprint)) {
        this.pending.delete(fingerprint);
      }
    }
  }

  /** 批准（hooks:approve 通道；模型无工具可触达）。未选工作空间时只对数据根
   *  分组目录口径生效（指纹含 cwd——裁定 R1） */
  async approve(
    fingerprint: string,
    userId: number,
    workspaceId: number | null = null,
  ): Promise<void> {
    await this.decide(fingerprint, "approved", userId, workspaceId);
  }

  /** 拒绝（hooks:reject 通道） */
  async reject(
    fingerprint: string,
    userId: number,
    workspaceId: number | null = null,
  ): Promise<void> {
    await this.decide(fingerprint, "rejected", userId, workspaceId);
  }

  recentRuns(): HookRunRecord[] {
    return [...this.recent];
  }

  /** 设置页「打开配置」：校验作用域与归属 → 缺文件建骨架 → 系统打开 */
  async openConfig(
    target: HookScope,
    workspaceId: number | null,
    userId: number,
  ): Promise<string> {
    // 作用域先于任何依赖校验（修复轮 F-4）：IPC 传值不可信，非法值不得触达
    // 目录解析 / 建文件 / 打开
    if (!(HOOK_SCOPE_ORDER as readonly string[]).includes(target)) {
      throw new Error("HOOK_OPEN_FAILED: 未知的配置作用域");
    }
    const dir =
      target === "user"
        ? null
        : await this.resolveDirOrThrow(workspaceId, userId);
    const filePath = hookConfigPath(target, dir ?? this.deps.dataHome());
    try {
      await this.deps.createConfigFile(filePath, target);
    } catch (error) {
      throw new Error(
        `HOOK_OPEN_FAILED: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    const error = await this.deps
      .openPath(filePath)
      .catch(
        (openError: unknown) =>
          `打开失败：${openError instanceof Error ? openError.message : String(openError)}`,
      );
    if (error) {
      throw new Error(`HOOK_OPEN_FAILED: ${error}`);
    }
    return filePath;
  }

  // ---------- 内部 ----------

  private db(): HookApprovalDb & OptionPrismaLike {
    return this.deps.db;
  }

  private async startSource(
    sessionId: number,
    afterCompact: boolean,
  ): Promise<HookStartSource> {
    if (afterCompact) {
      return "compact";
    }
    return (await this.deps.messageCount(sessionId)) <= 1
      ? "startup"
      : "resume";
  }

  private setSessionContext(sessionId: number, context: string): void {
    if (context === "") {
      this.sessionContext.delete(sessionId);
    } else {
      this.sessionContext.set(sessionId, context);
    }
  }

  private forgetSession(sessionId: number): void {
    this.sessionContext.delete(sessionId);
    this.compactPending.delete(sessionId);
    this.sessionCwd.delete(sessionId);
  }

  /** 通用触发：fail-open，永不 reject；无已批准定义时零执行；信号已中止
   *  直接空决议（R60：不读配置、不起进程——收割语义） */
  private emit(input: EmitInput): Promise<HookDecision> {
    if (this.noop || input.signal?.aborted) {
      return Promise.resolve(EMPTY_HOOK_DECISION);
    }
    return this.guard(
      `emit:${input.event}`,
      () => this.emitWhenEnabled(input),
      EMPTY_HOOK_DECISION,
    );
  }

  /** 总开关关 = 一切短路（不读配置、不查消息） */
  private async emitWhenEnabled(input: EmitInput): Promise<HookDecision> {
    return (await this.isEnabled())
      ? this.emitApproved(input)
      : EMPTY_HOOK_DECISION;
  }

  private async emitApproved(input: EmitInput): Promise<HookDecision> {
    const sessionId = input.sessionId;
    // 运行目录：工具面端口显式给定的优先；否则按会话回查库内绑定目录。会话被
    // 删除触发的 SessionEnd 是唯一在会话行（或其绑定）已删之后发出的事件，
    // 回查落空时才用记住的原目录（R62′ / R67）——记忆不对其余事件生效（含
    // app_quit）：解绑目录后回合级 hook 必须同工具面 / 设置页一起回落数据根。
    // 只记库内真正返回过的目录，不由记忆读出的值回写
    let cwd = input.cwd ?? null;
    if (cwd === null && sessionId !== null) {
      cwd = await this.deps.cwdOfSession(sessionId);
      if (cwd !== null) {
        this.sessionCwd.set(sessionId, cwd);
      } else if (input.fields?.reason === "session_deleted") {
        // 会话行已删：按记住的原目录评估，工作空间级 SessionEnd 才触发得了
        cwd = this.sessionCwd.get(sessionId) ?? null;
      }
    }
    cwd ??= this.deps.dataHome();
    const defs = await this.activeDefs(input.event, cwd, input.toolName);
    if (defs.length === 0) {
      return EMPTY_HOOK_DECISION;
    }
    const decision = await runHooks({
      defs,
      payload: buildHookPayload(
        await this.payloadBase(input, cwd),
        input.fields ?? {},
      ),
      cwd,
      env: hookChildEnv(cwd),
      executors: this.deps.executors,
      signal: input.signal,
      onResult: (result) => this.record(sessionId, result),
    });
    this.surface(input, decision);
    return decision;
  }

  private async payloadBase(
    input: EmitInput,
    cwd: string,
  ): Promise<HookPayloadBase> {
    const transcriptPath =
      input.sessionId === null
        ? null
        : await this.deps.transcriptPathOf(input.sessionId);
    return {
      session_id: input.sessionId === null ? null : String(input.sessionId),
      ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
      cwd,
      permission_mode: input.permissionMode ?? "default",
      hook_event_name: input.event,
      ...(input.subagent
        ? { agent_id: input.subagent.id, agent_type: input.subagent.name }
        : {}),
    };
  }

  /** 三作用域并集 → 事件 / matcher 过滤 → 审阅过滤（未批准不执行） */
  private async activeDefs(
    event: HookEventName,
    cwd: string,
    toolName?: string,
  ): Promise<HookDefinition[]> {
    const files = await Promise.all(
      HOOK_SCOPE_ORDER.map((scope) => this.deps.loader(scope, cwd)),
    );
    for (const file of files) {
      this.logParseIssues(file);
    }
    const approvals = await this.approvalMap();
    const active: HookDefinition[] = [];
    for (const def of selectHooksForEvent(
      mergeHookConfigs(files),
      event,
      toolName,
    )) {
      const state = approvals.get(def.fingerprint)?.decision;
      if (state === "approved") {
        active.push(def);
      } else if (state === undefined && !this.approvalsReadFailed) {
        this.notePending(def);
      }
    }
    return active;
  }

  /** 审阅表读一次缓存；决议后失效。读失败置 fail-closed 标志（该轮不登记
   *  待审阅——修复轮 F-2：提示「有待审阅」是误导且指纹永久占用 pending） */
  private approvalMap(): Promise<Map<string, HookApprovalValue>> {
    if (!this.approvals) {
      this.approvals = listHookApprovals(this.db())
        .then((map) => {
          this.approvalsReadFailed = false;
          return map;
        })
        .catch((error: unknown) => {
          this.approvals = null;
          this.approvalsReadFailed = true;
          this.warnOnce(
            "approvals",
            "读取审阅表失败（本轮按未批准处理）",
            error,
          );
          return new Map<string, HookApprovalValue>();
        });
    }
    return this.approvals;
  }

  private notePending(def: HookDefinition): void {
    if (this.pending.has(def.fingerprint)) {
      return;
    }
    this.pending.set(def.fingerprint, def);
    this.observe(() =>
      this.deps.broadcast("hooks:pending", { count: this.pending.size }),
    );
  }

  private logParseIssues(file: ParsedHookFile): void {
    if (file.errors.length === 0 || this.loggedFiles.has(file)) {
      return;
    }
    this.loggedFiles.add(file);
    this.observe(() =>
      Log.warn(
        `[hooks] 配置解析错误（该文件整体不生效）${file.path}: ${file.errors
          .map((issue) => `${issue.path || "<根>"} ${issue.code}`)
          .join("; ")}`,
      ),
    );
  }

  /** 观测面（toast / 审计 / 解析告警 / 待审阅广播）失败只丢观测，不丢已
   *  形成的决议——fail-open 的对象是引擎故障，不是已形成的拦截（修复轮 A） */
  private observe(run: () => void): void {
    try {
      run();
    } catch {
      // 防御路径：观测面异常不外溢——hook 的 deny / block 不因 toast 或审计失败而作废
    }
  }

  /** 一次运行入近期运行与 transcript（spec §5.9） */
  private record(sessionId: number | null, result: HookResult): void {
    const { def } = result;
    this.recent.push({
      at: this.deps.now(),
      sessionId,
      event: def.event,
      scope: def.scope,
      hookType: def.type,
      target: def.target,
      description: def.description,
      outcome: result.outcome,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      ...(result.decision ? { decision: result.decision } : {}),
      summary: result.output,
    });
    if (this.recent.length > RECENT_RUNS_LIMIT) {
      this.recent.splice(0, this.recent.length - RECENT_RUNS_LIMIT);
    }
    if (sessionId !== null) {
      void this.deps
        .recordHook(sessionId, hookTranscriptInput(result))
        .catch(noop);
    }
  }

  /** 决议的可观测面：systemMessage 与提示事件的非阻断错误 → toast；拦截 /
   *  代为批准 → 审计（auditDecision） */
  private surface(input: EmitInput, decision: HookDecision): void {
    const sessionId = input.sessionId;
    for (const message of decision.systemMessages) {
      this.observe(() => this.systemMessage(message, sessionId ?? undefined));
    }
    if (PROMPT_EVENTS.has(input.event)) {
      for (const error of decision.errors) {
        this.observe(() =>
          this.systemMessage(
            `[hook ${error.label}] ${error.text || OUTCOME_NOTE[error.outcome]}`,
            sessionId ?? undefined,
          ),
        );
      }
    }
    this.auditDecision(input, decision);
  }

  /** 拦截 → 审计 hooks.denied；PermissionRequest 的 hook 批准 → 审计
   *  hooks.permissionApproved（代替用户决议——含硬线审批——须留痕：用户决议的
   *  审计桥 onApprovalResolved 对 hook 决议有意跳过，裁定 R48）。hook 未给理由时
   *  摘要给兜底文案（审计中心不留空摘要）；hooks.denied 的词条只插值 summary——
   *  摘要由这里写成「事件 工具：理由」（提示类事件没有工具名，不带）；
   *  hooks.permissionApproved 的词条已带 {{tool}} / {{event}}，摘要只有理由。
   *  两条审计各自 observe（裁定 R54）：前一条失败不连带跳过后一条 */
  private auditDecision(input: EmitInput, decision: HookDecision): void {
    const reason = decision.reason?.trim() || AUDIT_SUMMARY_NO_REASON;
    const scope =
      input.sessionId !== null ? { sessionId: input.sessionId } : {};
    const tool = input.toolName ? { tool: input.toolName } : {};
    const denied =
      decision.decision === "deny" || decision.decision === "block";
    if (denied && DENIED_AUDIT_EVENTS.has(input.event)) {
      this.observe(() =>
        this.deps.auditSink?.({
          eventType: "hooks.denied",
          decision: "blocked",
          detail: {
            event: input.event,
            ...tool,
            summary: input.toolName
              ? `${input.event} ${input.toolName}：${reason}`
              : reason,
          },
          ...scope,
        }),
      );
    }
    if (
      decision.decision === "approve" &&
      input.event === "PermissionRequest"
    ) {
      this.observe(() =>
        this.deps.auditSink?.({
          eventType: "hooks.permissionApproved",
          decision: "allowed",
          detail: { event: input.event, ...tool, summary: reason },
          ...scope,
        }),
      );
    }
  }

  private async decide(
    fingerprint: string,
    decision: "approved" | "rejected",
    userId: number,
    workspaceId: number | null,
  ): Promise<void> {
    // 审阅动作恒按所选口径回读配置定位定义（R55）：不用进程内见过的定义——
    // 那会收录本进程内任意工作空间的运行时求值结果，选中工作空间 B 时命中
    // A 的定义就能批准 A 的 hook；指纹可由公开配置算出，不是秘密。归属校验
    // 在 loadScopeFiles 里（R51）；零口径只读用户级文件（R53）
    const def = (await this.loadScopeFiles(userId, workspaceId)).files
      .flatMap((file) => file.hooks)
      .find((candidate) => candidate.fingerprint === fingerprint);
    if (!def) {
      throw new Error("HOOK_NOT_FOUND");
    }
    const value: HookApprovalValue = {
      decision,
      event: def.event,
      ...(def.matcher !== null ? { matcher: def.matcher } : {}),
      type: def.type,
      target: def.target,
      headers: def.headers,
      scopes: [def.scope],
      decidedAt: new Date(this.deps.now()).toISOString(),
      cwd: def.cwd,
      slot: def.slot,
    };
    await setHookApproval(this.db(), fingerprint, value);
    this.approvals = null;
    this.pending.delete(fingerprint);
    this.observe(() =>
      this.deps.auditSink?.({
        eventType:
          decision === "approved" ? "hooks.approved" : "hooks.rejected",
        decision,
        // http hook 连请求头一并入账（头模板原文——环境变量此刻尚未解析，裁定 R29 / R31）
        detail: {
          summary: `${def.event} ${def.target}`,
          ...(def.headers ? { headers: def.headers } : {}),
        },
      }),
    );
  }

  /** 设置页口径的配置快照：未选工作空间只看用户级（以数据根分组目录为 cwd） */
  private async loadScopeFiles(
    userId: number,
    workspaceId: number | null,
  ): Promise<{ files: ParsedHookFile[]; base: string }> {
    const dir =
      workspaceId === null
        ? null
        : await this.resolveWorkspaceDir(workspaceId, userId);
    const base = dir ?? this.deps.dataHome();
    const scopes: HookScope[] = dir === null ? ["user"] : [...HOOK_SCOPE_ORDER];
    return {
      files: await Promise.all(
        scopes.map((scope) => this.deps.loader(scope, base)),
      ),
      base,
    };
  }

  private async resolveDirOrThrow(
    workspaceId: number | null,
    userId: number,
  ): Promise<string> {
    if (workspaceId === null) {
      throw new Error("HOOK_WORKSPACE_REQUIRED");
    }
    const dir = await this.resolveWorkspaceDir(workspaceId, userId);
    if (!dir) {
      throw new Error("HOOK_WORKSPACE_UNBOUND");
    }
    return dir;
  }

  /** 归属校验：选中工作空间时，任何读配置 / 审阅动作之前都先校验（裁定 R51） */
  private async assertOwned(
    workspaceId: number | null,
    userId: number,
  ): Promise<void> {
    if (workspaceId !== null) {
      await this.deps.assertWorkspaceOwned(workspaceId, userId);
    }
  }

  /** 归属校验 → 库内绑定目录（工具面同款规范化——指纹含 cwd，H.3） */
  private async resolveWorkspaceDir(
    workspaceId: number,
    userId: number,
  ): Promise<string | null> {
    await this.assertOwned(workspaceId, userId);
    return hookCwdOf(await this.deps.workspaceDirectoryOf(workspaceId));
  }

  private async guard<T>(
    label: string,
    task: () => Promise<T>,
    fallback: T,
  ): Promise<T> {
    try {
      return await task();
    } catch (error) {
      this.warnOnce(label, `hook ${label} 失败（fail-open）`, error);
      return fallback;
    }
  }

  /** 同类告警只记一次（防每工具调用刷屏） */
  private warnOnce(key: string, message: string, error: unknown): void {
    if (this.warned.has(key)) {
      return;
    }
    this.warned.add(key);
    try {
      Log.warn(`[hooks] ${message}`, error);
    } catch {
      // 防御路径：宿主 logger 抛错不得外溢（guard 的兜底分支不能再抛——
      // 端口永不 reject，修复轮 B）
    }
  }
}

function noop(): void {
  // transcript 留痕失败不影响主流程（门面已自吞错，此为防御）
}

function toPreToolUseVerdict(decision: HookDecision): PreToolUseVerdict {
  return {
    decision:
      decision.decision === "deny" ||
      decision.decision === "ask" ||
      decision.decision === "allow"
        ? decision.decision
        : "none",
    ...(decision.reason ? { reason: decision.reason } : {}),
    ...(decision.updatedInput.present
      ? { updatedInput: decision.updatedInput.value }
      : {}),
    // 拷贝出可变数组：决议侧是 readonly（EMPTY 单例冻结），判定链类型为可变
    context: [...decision.context],
    stop: !decision.continueRun,
    ...(decision.stopReason ? { stopReason: decision.stopReason } : {}),
  };
}

/** PostToolUse / PostToolUseFailure 的映射：阻断理由（decision: block 的 reason）
 *  作为尾注回喂模型——标签是事件名 `PostToolUse`（模型看到
 *  `[hook PostToolUse] <理由>`；不带 description、也不为此扩 HookDecision 类型
 *  ——裁定 R70。PostToolUseFailure 登记表不产出 decision，无阻断理由路径） */
function toPostToolUseVerdict(decision: HookDecision): PostToolUseVerdict {
  const blocked = decision.decision === "block";
  return {
    context: [...decision.context],
    blockReasons:
      blocked && decision.reason
        ? [{ label: "PostToolUse", text: decision.reason }]
        : [],
    stop: !decision.continueRun,
    ...(decision.stopReason ? { stopReason: decision.stopReason } : {}),
  };
}

function toListItem(
  def: HookDefinition,
  cwd: string,
  approvals: Map<string, HookApprovalValue>,
): HookListItem {
  const record = approvals.get(def.fingerprint);
  const approval = record?.decision ?? "pending";
  return {
    fingerprint: def.fingerprint,
    event: def.event,
    matcher: def.matcher,
    type: def.type,
    target: def.target,
    rawTarget: def.rawTarget,
    headers: def.headers,
    description: def.description,
    scope: def.scope,
    configPath: def.configPath,
    cwd: def.cwd,
    async: def.async,
    timeoutSec: def.timeoutMs / 1000,
    approval,
    previous:
      approval === "pending" ? previousApproval(def, cwd, approvals) : null,
  };
}

/** 同一位置（slot）同作用域同目录下先前批准过的版本——内容变化后的对照
 *  （裁定 R14 / R19）。slot 不含作用域：对照另比作用域——用户级与工作空间级
 *  的同位置 hook 互不当作「先前批准的版本」；缺 scopes 的旧值 / 脏值不参与 */
function previousApproval(
  def: HookDefinition,
  cwd: string,
  approvals: Map<string, HookApprovalValue>,
): HookListItem["previous"] {
  let latest: HookApprovalValue | undefined;
  for (const [fingerprint, value] of approvals) {
    const sameSlot =
      value.slot === def.slot &&
      value.cwd === cwd &&
      value.scopes?.[0] === def.scope &&
      fingerprint !== def.fingerprint;
    if (
      sameSlot &&
      value.decision === "approved" &&
      (!latest || value.decidedAt > latest.decidedAt)
    ) {
      latest = value;
    }
  }
  return latest
    ? {
        decision: latest.decision,
        target: latest.target,
        decidedAt: latest.decidedAt,
      }
    : null;
}

function hookTranscriptInput(result: HookResult): HookTranscriptInput {
  const { def } = result;
  return {
    event: def.event,
    fingerprint: def.fingerprint,
    scope: def.scope,
    hookType: def.type,
    target: def.rawTarget.slice(0, TRANSCRIPT_TARGET_SLICE),
    outcome: result.outcome,
    ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
    durationMs: result.durationMs,
    ...(result.decision ? { decision: result.decision } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    output: result.output,
  };
}

// ---------- 进程内单例 ----------

let installed: HookService | null = null;

/** 装配（Application.ts 启动时一次）；重复装配以后到者为准 */
export function setHookService(service: HookService): void {
  installed = service;
}

const NOOP = new HookService({
  // no-op 实例一切评估短路；归属校验恒拒（未装配期的防御——设置页通道
  // 在装配后才注册，正常不可达）
  assertWorkspaceOwned: async () => {
    throw new Error("HOOK_WORKSPACE_UNBOUND");
  },
  noop: true,
});

/** 取门面：未装配返回 no-op 实例（裁定 R15） */
export function hooks(): HookService {
  return installed ?? NOOP;
}
