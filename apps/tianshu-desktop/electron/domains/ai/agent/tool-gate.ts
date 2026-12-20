/** 工具调用安全门（自 chat.service 抽出解环，见 2026-10-15 spec §4.2）：
 * 命令门/文件门/批量删除预估/审批/审计全链收口，chat 与 orchestration
 * （经 langchain-tool-adapter）共用。语义与抽出前逐行为等价。 */
import type { ToolDefinition } from "./file-tools";
import { resolveSafePath } from "./file-tools";
// ChatStreamChunk 实际定义在 src-react chat.api（chunk 协议类型，叶模块），
// 与抽出前 chat.service 同源 import，不构成环
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";
import type { ToolCallBlock } from "../chat/blocks";
import {
  isToolError,
  toolError,
  toolResultText,
  type ToolResult,
  type ToolRunOutcome,
} from "@tianshu/core";
import fs from "node:fs/promises";
import Log from "../../../commons/Log";
import type { SecurityEventSink } from "../../../../src-react/domains/security/model/types";
import {
  commandGate,
  commandWatchBlacklist,
  type CommandDecision,
} from "../../security/command-gate";
import {
  assessCommandRisk,
  type CommandRisk,
} from "../../security/command-risk";
import { fileGate } from "../../security/file-gate";
import type { FileAccessDecision } from "../../security/file-policy";
import { countFilesForEstimate } from "../../security/file-history";
import type { BackupFileResult } from "../../security/file-history";
import { getSandboxRunner } from "../../security/sandbox/runner";
import {
  abortedToolOutcome,
  raceWithAbort,
  TOOL_ABORTED_OUTPUT,
} from "./abort-race";
import {
  askPermissionHook,
  HOOK_DENIED_FALLBACK,
  PERMISSION_HOOK_ABORTED,
  runToolCallWithHooks,
  TOOL_OUTPUT_SLICE,
  toolHookContext,
  type ToolHooksPort,
} from "./tool-hooks";

/** write 工具被用户拒绝时的回喂文案（spec 决策 #4：拒绝后循环继续） */
const TOOL_DENIED_OUTPUT = "用户拒绝了此操作";

/**
 * agent 上下文（P1）：工具执行与审批所需的最小注入集，
 * 由 ChatService 装配（prisma / ApprovalCoordinator），runChatStream 保持纯函数可测
 */
export interface AgentStreamOptions {
  /** 图执行无会话传 null（2026-10-28 去会话化） */
  sessionId: number | null;
  /**
   * 会话归属用户 id（专家 2.0）：透传工具 ctx，供 create/update_expert
   * 等按用户隔离落库的工具消费
   */
  userId?: number;
  /**
   * 会话绑定工作空间 id（create_schedule 落库依据）：透传工具
   * ctx；未绑定目录的会话为 undefined
   */
  workspaceId?: number;
  /**
   * 会话当前模型 id（create_schedule 任务执行模型依据）：
   * 透传工具 ctx；未选模型为 undefined
   */
  modelId?: number;
  /**
   * 绑定目录的规范化绝对路径（无尾部分隔符）；未绑定目录时为 undefined——
   * 文件五件依赖它（不注入），read_skill 与 mcp__ 工具不依赖（P2 常驻）
   */
  workspacePath?: string;
  /**
   * 会话归属项目 id（项目模块子系统 F）：plan_* 工具组的属地依据，
   * 非项目会话为 null（该工具组在 collectToolDefinitions 侧已被剔除）
   */
  projectId?: number | null;
  /**
   * 完全访问实时判定（P3 spec §2）：每次 write 工具判定与执行前查询，
   * 撤回立即生效；P4 反馈 2.1：完全访问同时豁免 MCP 写工具
   */
  fullAccess: () => boolean;
  /**
   * 工作空间级工具记忆（P4 反馈 2，参照 Claude Code allowed-tools）：
   * 命中 toolPermission 表 → 跳过审批直执行；每次 write 判定前查询。
   * 参数级审批批（security P1-3）：input 随调用透传——pattern 行经
   * matchPermissionPattern（@tianshu/core 单源）参数级匹配，无 pattern
   * 行为旧全等语义（任意参数命中）；命中行 lastUsedAt 由装配实现
   * fire-and-forget 回写（isRememberedPermission 单源）。旧签名
   * `(toolName) => boolean` 的实现/桩对新增可选参天然兼容
   */
  isToolAllowed: (toolName: string, input?: unknown) => Promise<boolean>;
  /**
   * 挂起等待渲染层审批决议；resolve false = 拒绝。
   * toolName（A1 批 Task 5）：审批挂起落库行携带工具名（重启恢复待审卡
   * 渲染与续跑指令消费）——旧实现/桩不接第三参天然兼容。
   * args（审批消费批 T1）：原始参数透传——装配实现携入 request 落库上下文，
   * 落行时经 core approvalArgsDigest 算摘要（成员稳定键）；旧实现/桩不接
   * 第四参天然兼容
   */
  requestApproval: (
    toolCallId: string,
    argSummary: string,
    toolName?: string,
    args?: unknown,
  ) => Promise<boolean>;
  /** 安全事件上报（SP1）：透传给工具 ctx（bash 拦截/cwd 回退） */
  onSecurityEvent?: SecurityEventSink;
  /** 审批决议审计（SP1）：approved/denied 由 runToolCall 决议分支回调 */
  onApprovalResolved?: (
    toolName: string,
    decision: "approved" | "denied",
    argSummary: string,
  ) => void;
  /** 命令安全判定门（SP2）：缺省走 commandGate 模块单例 */
  decideCommand?: (command: string) => CommandDecision;
  /** 文件安全判定门（SP3）：缺省走 fileGate 模块单例 */
  decideFileAccess?: (
    absPath: string,
    workspacePath: string,
  ) => FileAccessDecision;
  /** 批量删除阈值（SP4 数据安全）：rm 目录预估 ≥ 阈值强制审批；缺省 50 */
  bulkDeleteThreshold?: number;
  /** 删除保护（SP4 数据安全）：透传 rm（true=回收站）；缺省 true */
  deleteProtection?: boolean;
  /** 备份回调（SP4 数据安全）：write 覆盖前 / rm 永久删除前；缺省不备份 */
  onBackupFile?: (
    absPath: string,
    sessionId: number | null,
  ) => Promise<BackupFileResult>;
  /** 写盘后通知（文件窗口联动，spec §6.4）：write 落盘后回调；缺省不广播 */
  onFileWritten?: (absPath: string) => void;
  /**
   * 会话级路径授权清单（文件窗口 spec §6.4）：闭包实时读内存缓存
   * （grant/revoke IPC 原地更新）——resolveFileGate/resolveBulkDelete 与
   * 工具 ctx 消费；缺席（非文件窗口会话/测试）无清单，越界照旧拒绝
   */
  grantedPaths?: () => string[];
  /** 无人值守流（automation，SP2）：ask 命中强制拒绝而非挂起审批 */
  unattended?: boolean;
  /** 监控埋点（token/工具监控 spec §4.1 #3）：终态工具事件回调；
   *  缺席（单测）不采集；durationMs 仅执行路径有（denied 无计时） */
  toolStats?: (event: {
    toolName: string;
    state: "done" | "denied" | "error";
    durationMs?: number;
  }) => void;
  /** 面板联动（web 工具 browse）：sender 销毁安全；sessionId 由装配闭包补进 payload */
  emitPanel?: (
    event: "detailPanel:openBrowser",
    payload: { url: string },
  ) => void;
  /**
   * HK 批：生命周期 hook 面——仅 ChatService.resolveAgentOptions 装配注入；
   * 无人值守链路（automation / 编排图 / UI 测试）不注，判定链零变化
   */
  hooks?: ToolHooksPort;
  /**
   * HK 批：成员循环标识（经 toolHookContext 进端口调用上下文 → 载荷
   * agent_id / agent_type）；主对话缺席
   */
  subagent?: { id: string; name: string };
}

/** 审批横幅直显的参数摘要：bash 取命令前 60 字符（spec §6），
 * 其余优先路径，否则 JSON 截断 */
function summarizeArgs(toolName: string, input: unknown): string {
  const record = (
    typeof input === "object" && input !== null ? input : {}
  ) as Record<string, unknown>;
  if (
    toolName === "bash" &&
    typeof record.command === "string" &&
    record.command
  ) {
    return `${toolName} → ${record.command.slice(0, 60)}`;
  }
  if (typeof record.path === "string" && record.path) {
    return `${toolName} → ${record.path}`;
  }
  try {
    return JSON.stringify(input).slice(0, 100);
  } catch {
    return toolName;
  }
}

/** 挂起等待审批：推 awaiting-approval 与 approval-request 两 chunk 后等待决议 */
async function requestToolApproval(
  def: ToolDefinition,
  toolCallId: string,
  input: unknown,
  agent: AgentStreamOptions,
  onChunk?: (chunk: ChatStreamChunk) => void,
): Promise<boolean> {
  const argSummary = summarizeArgs(def.name, input);
  onChunk?.({
    type: "tool-update",
    toolCallId,
    toolName: def.name,
    state: "awaiting-approval",
  });
  onChunk?.({
    type: "approval-request",
    toolCallId,
    toolName: def.name,
    argSummary,
  });
  return agent.requestApproval(toolCallId, argSummary, def.name, input);
}

/** 工具执行异常兜底：转结构化错误臂回喂（gate 统一 toolResultText 文案化），
 *  避免 tool-error 打断流 */
async function executeToolSafe(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  input: unknown,
  abortSignal: AbortSignal | undefined,
): Promise<ToolResult> {
  try {
    return await def.execute(
      // 未绑定工作空间时无路径（文件工具不会注入；mcp/read_skill 不读 ctx）；
      // fullAccess 供文件五件边界放开与 bash cwd 放开（P3 spec §6）；
      // projectId 供 plan_* 工具属地校验（子系统 F，非项目会话 null）；
      // onSecurityEvent 供 bash 拦截/cwd 回退上报（SP1 审计）；
      // userId 供 create/update_expert 按用户隔离落库（专家 2.0）；
      // workspaceId/modelId 供 create_schedule 落库（防模型幻觉填参）
      {
        workspacePath: agent.workspacePath ?? "",
        sessionId: agent.sessionId,
        userId: agent.userId,
        workspaceId: agent.workspaceId,
        modelId: agent.modelId,
        fullAccess: agent.fullAccess(),
        projectId: agent.projectId ?? null,
        onSecurityEvent: agent.onSecurityEvent,
        // SP2 子进程黑名单（会话与 automation 统一监控；win32 在 child-monitor 内 no-op）
        commandWatchBlacklist: commandWatchBlacklist(),
        // OS 级沙箱包装（OS 沙箱 spec §5）：单点注入覆盖 chat/automation/
        // graph 三路——enabled×available×非 full 在 runner 内逐命令合成，
        // 未安装 fail-open 透传（判定链零改动）
        osSandbox: getSandboxRunner(),
        // 流中止信号（spec §4.5）：bash 结算收割进程组用
        abortSignal,
        // SP4 数据安全：删除保护与备份回调（装配快照，每流一次）
        deleteProtection: agent.deleteProtection,
        onBackupFile: agent.onBackupFile,
        // 文件窗口联动（spec §6.4）：write 写盘后广播 fileChanged
        onFileWritten: agent.onFileWritten,
        // 会话级路径授权清单（spec §6.4）：read/list 越界放行；write 已
        // 免审直执行（权限放宽 spec §4.4），delete 审批横幅仍走（闭包实时
        // 读，未授权会话 undefined=无清单）
        grantedPaths: agent.grantedPaths?.(),
        // 面板联动（web 工具 browse）：executeToolSafe 透传装配闭包
        emitPanel: agent.emitPanel,
      },
      input,
    );
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
}

/** 审批决议类型：aborted 与用户拒绝区分（前者落 error 终态） */
type ApprovalDecision = "approved" | "denied" | "aborted";

function toApprovalDecision(approved: boolean): ApprovalDecision {
  return approved ? "approved" : "denied";
}

/** 审批决议（含中止竞速）：等待用户决议或中止信号先到 */
async function awaitApproval(
  def: ToolDefinition,
  toolCallId: string,
  input: unknown,
  agent: AgentStreamOptions,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
): Promise<ApprovalDecision> {
  return raceWithAbort(
    requestToolApproval(def, toolCallId, input, agent, onChunk).then(
      toApprovalDecision,
    ),
    abortSignal,
    () => "aborted",
  );
}

/** 挂起审批（HK 批）：先发 Notification（审批即将挂起需用户关注），再等用户决议 */
async function suspendForApproval(
  def: ToolDefinition,
  toolCallId: string,
  input: unknown,
  agent: AgentStreamOptions,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
): Promise<ApprovalDecision> {
  // 已中止不再发 Notification（「停止」之后不触发任何 hook）；无 hook 路径不受影响；
  // 无人值守纵深防御（R45 / R72）：误注入 hooks 也不发
  if (!abortSignal?.aborted && !agent.unattended) {
    agent.hooks?.approvalPending(
      def.name,
      input,
      toolHookContext(agent, abortSignal),
    );
  }
  return awaitApproval(def, toolCallId, input, agent, abortSignal, onChunk);
}

export const COMMAND_BLOCKED_OUTPUT =
  "错误: 该命令被命令安全策略禁止（程序黑名单）";
export const COMMAND_UNATTENDED_OUTPUT =
  "错误: 无人值守任务不可执行询问名单命令，请从询问名单移除或改为人工会话执行";

/** bash 判定门：非 bash 或无命令返回 null */
function resolveCommandGate(
  agent: AgentStreamOptions,
  toolName: string,
  input: unknown,
): CommandDecision | null {
  if (toolName !== "bash") return null;
  const command = (input as { command?: unknown } | null)?.command;
  if (typeof command !== "string" || command === "") return null;
  return (agent.decideCommand ?? commandGate)(command);
}

/** 命令判定门审计事件（detail 带 command 截断 + 附加字段） */
function emitCommandEvent(
  agent: AgentStreamOptions,
  input: unknown,
  eventType: string,
  decision: "blocked" | "rejected" | "info" | "allowed",
  extra: Record<string, unknown>,
): void {
  const command = String(
    (input as { command?: unknown } | null)?.command ?? "",
  );
  agent.onSecurityEvent?.({
    eventType,
    decision,
    detail: { command: command.slice(0, 200), ...extra },
    commandPreview: command.slice(0, 100),
    sessionId: agent.sessionId,
  });
}

const FILE_UNATTENDED_OUTPUT =
  "错误: 无人值守任务不可访问黑名单路径，请调整名单或改为人工会话执行";
const FILE_GATE_TOOLS = new Set(["read", "write", "ls", "rm"]);

/** 批量删除 unattended 强拒文案（SP4） */
const BULK_UNATTENDED_OUTPUT =
  "错误: 无人值守任务不可执行批量删除，请调整安全中心阈值或改为人工会话执行";
/** 批量删除阈值缺省（SP4）：与安全中心默认配置一致（bulkDeleteThreshold）；
 * chat.service 装配侧（dataSafety 缺席回落）共用同一缺省 */
export const BULK_DELETE_THRESHOLD_DEFAULT = 50;

/** 批量删除预估（SP4）：rm 且目录预估 ≥ 阈值 → 估值；不涉及返回 null */
async function resolveBulkDelete(
  agent: AgentStreamOptions,
  toolName: string,
  input: unknown,
): Promise<number | null> {
  if (toolName !== "rm" || !agent.workspacePath) return null;
  const rel = (input as { path?: unknown } | null)?.path;
  if (typeof rel !== "string" || rel === "") return null;
  try {
    const abs = resolveSafePath(
      agent.workspacePath,
      rel,
      agent.fullAccess(),
      agent.grantedPaths?.(),
    );
    const stat = await fs.stat(abs).catch(() => null);
    if (!stat?.isDirectory()) return null;
    const threshold =
      agent.bulkDeleteThreshold ?? BULK_DELETE_THRESHOLD_DEFAULT;
    const count = await countFilesForEstimate(abs);
    return count >= threshold ? count : null;
  } catch (e) {
    Log.error(`批量删除预估失败 toolName=${toolName} path=${rel}`, e);
    return null;
  }
}

/** 文件判定门：非文件工具/无 path/解析失败（越界等）返回 null */
function resolveFileGate(
  agent: AgentStreamOptions,
  toolName: string,
  input: unknown,
): FileAccessDecision | null {
  if (!FILE_GATE_TOOLS.has(toolName) || !agent.workspacePath) return null;
  const rel = (input as { path?: unknown } | null)?.path;
  if (typeof rel !== "string" || rel === "") return null;
  try {
    const abs = resolveSafePath(
      agent.workspacePath,
      rel,
      agent.fullAccess(),
      agent.grantedPaths?.(),
    );
    return (agent.decideFileAccess ?? fileGate)(abs, agent.workspacePath);
  } catch {
    return null;
  }
}

/** 文件门审计事件（detail.path 截 200 + 附加字段） */
function emitFileEvent(
  agent: AgentStreamOptions,
  input: unknown,
  eventType: string,
  decision: "rejected" | "info" | "allowed",
  extra: Record<string, unknown>,
): void {
  const p = String((input as { path?: unknown } | null)?.path ?? "");
  agent.onSecurityEvent?.({
    eventType,
    decision,
    detail: { path: p.slice(0, 200), ...extra },
    sessionId: agent.sessionId,
  });
}

/**
 * DB 写低风险免审集（权限放宽 spec §4.4）：落库无文件系统风险；
 * read 类工具本就不审批，此处只列 kind=write 的业务工具
 */
const AUTO_EXEMPT_WRITE_TOOLS = new Set([
  // plan 组坍缩二件（2026-10-29 改名批次；老名历史调用经别名归一
  // 落到新名后同享免审）
  "todo_write",
  "create_skill",
  "create_expert",
  "update_expert",
]);

/**
 * 网络域工具集（免审面，2026-10-24 裁定——无单独授权必要，任何档位均
 * 直执行）：web 双工具 + browser 四件 + mcp__ 连接器前缀（注入本就来自
 * enabled server——「已启用的连接器」语义天然成立）
 */
const NETWORK_TOOL_NAMES = new Set([
  "fetch",
  "browse",
  "browser_snapshot",
  "browser_navigate",
  "browser_click",
  "browser_type",
]);

const MCP_TOOL_PREFIX = "mcp__";

function isNetworkTool(toolName: string): boolean {
  return (
    NETWORK_TOOL_NAMES.has(toolName) || toolName.startsWith(MCP_TOOL_PREFIX)
  );
}

/** bash 危险分级判定（spec §4.1/§4.5）：非 bash/无命令返回 null */
function resolveCommandRisk(toolName: string, input: unknown): CommandRisk {
  if (toolName !== "bash") return null;
  const command = (input as { command?: unknown } | null)?.command;
  if (typeof command !== "string" || command === "") return null;
  return assessCommandRisk(command);
}

/**
 * 工具调用全流程（包装注册表工具的 execute，供单测导出）：
 * 命令判定门（SP2）：bash 先经 gate——block 拒 / ask 审批
 * （unattended 强拒；full 豁免）/ allow 跳审批 / default 回落既有链路；
 * 危险分级线（权限放宽 2026-10-24 spec §4.5）：HIGH/CRITICAL 危险命令
 * default/full 两档均审批（对齐 WorkBuddy bypass），unattended 强拒；
 * 文件判定门（SP3，SP4 增 rm）：文件五件先经 gate——block 审批
 * （unattended 强拒；full 豁免）/ allow 跳审批 / default 回落既有链路（与命令门互斥，default 时链路不变）；
 * 批量删除预估门（SP4）：rm 目录预估 ≥ 阈值 → 无条件强制审批
 * （unattended 强拒；full 豁免——2026-10-23 三档递进裁定推翻 SP4 旧不豁免
 * 裁定，回收站/备份保护不依赖审批照常兜底）；
 * write 审批判定（P4 反馈）——完全访问直执行（含 MCP）；
 * 工作空间已记忆（toolPermission 表，参照 Claude Code allowed-tools）直执行
 * （参数级审批批 security P1-3：ask 级来源 cmdAsk/文件门 block 同受记忆
 * 抑制——pattern 行参数级匹配；硬线危险分级/批量删除/黑名单永不受抑）；
 * 权限放宽（2026-10-24 spec §4.4）：default 档审批面收窄为「高危询问」——
 * 普通命令（bash 兜底移除）/write 工作空间内/DB 写
 * （AUTO_EXEMPT_WRITE_TOOLS）直执行，其余 write 未记忆挂起审批；
 * full 档=用户显式免责+内置硬线（程序黑名单/危险分级），其余询问全豁免；
 * 拒绝以文案回喂（循环继续）；中止竞速防流悬挂；
 * HK 批：注入 hooks 且非无人值守时经包装层（tool-hooks.ts）——PreToolUse /
 * PermissionRequest / PostToolUse 与流中止信号竞速
 */
export async function runToolCall(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
  finalStates?: Map<string, ToolCallBlock["state"]>,
): Promise<ToolRunOutcome> {
  // HK 批：内置硬线先行——黑名单命中不经 hook（交判定链原路拒绝，hook 无从改写）；
  // 无人值守链路同样不评估 hook（强拒先于 PreToolUse——spec §5.6）
  if (
    !agent.hooks ||
    agent.unattended ||
    resolveCommandGate(agent, def.name, input) === "block"
  ) {
    return runToolCallCore(
      def,
      agent,
      toolCallId,
      input,
      abortSignal,
      onChunk,
      finalStates,
    );
  }
  return runToolCallWithHooks({
    hooks: agent.hooks,
    def,
    agent,
    toolCallId,
    input,
    abortSignal,
    onChunk,
    finalStates,
    runCore: runToolCallCore,
  });
}

/** 判定核（HK 批拆分）：hookPermission = PreToolUse 的 allow / ask 预决议——
 *  allow 与工作空间工具记忆同位（只跳过询问级审批）；ask 强制审批、full 亦审 */
async function runToolCallCore(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
  finalStates?: Map<string, ToolCallBlock["state"]>,
  hookPermission?: "allow" | "ask",
): Promise<ToolRunOutcome> {
  const gate = resolveCommandGate(agent, def.name, input);
  if (gate === "block") {
    finalStates?.set(toolCallId, "denied");
    // 监控埋点（spec §4.1 #3）：安全门拒绝也是终态，与审批拒绝同口径计 denied
    agent.toolStats?.({ toolName: def.name, state: "denied" });
    onChunk?.({
      type: "tool-update",
      toolCallId,
      toolName: def.name,
      state: "denied",
      output: COMMAND_BLOCKED_OUTPUT,
    });
    emitCommandEvent(agent, input, "command-safety.blocked", "blocked", {
      source: "blacklist",
    });
    return { text: COMMAND_BLOCKED_OUTPUT, error: true };
  }
  // 危险分级（2026-10-24 权限放宽 spec §4.5）：HIGH/CRITICAL 两档均审批
  // （full 亦不豁免，对齐 WorkBuddy bypass "requires confirmation every
  // time"）；unattended 强拒（与 cmdAsk 强拒同语义）
  const commandRisk = resolveCommandRisk(def.name, input);
  if (commandRisk && agent.unattended) {
    finalStates?.set(toolCallId, "denied");
    agent.toolStats?.({ toolName: def.name, state: "denied" });
    onChunk?.({
      type: "tool-update",
      toolCallId,
      toolName: def.name,
      state: "denied",
      output: COMMAND_UNATTENDED_OUTPUT,
    });
    emitCommandEvent(agent, input, "command-safety.rejected", "rejected", {
      reason: "unattended",
      risk: commandRisk,
    });
    return { text: COMMAND_UNATTENDED_OUTPUT, error: true };
  }
  if (commandRisk) {
    emitCommandEvent(agent, input, "command-safety.needs-approval", "info", {
      source: "risk-table",
      risk: commandRisk,
    });
  }
  if (gate === "ask" && agent.unattended) {
    finalStates?.set(toolCallId, "denied");
    agent.toolStats?.({ toolName: def.name, state: "denied" });
    onChunk?.({
      type: "tool-update",
      toolCallId,
      toolName: def.name,
      state: "denied",
      output: COMMAND_UNATTENDED_OUTPUT,
    });
    emitCommandEvent(agent, input, "command-safety.rejected", "rejected", {
      reason: "unattended",
    });
    return { text: COMMAND_UNATTENDED_OUTPUT, error: true };
  }
  if (gate === "ask") {
    emitCommandEvent(agent, input, "command-safety.needs-approval", "info", {});
  }
  if (gate === "allow") {
    emitCommandEvent(
      agent,
      input,
      "command-safety.allow-listed",
      "allowed",
      {},
    );
  }
  const fileGateDecision = resolveFileGate(agent, def.name, input);
  if (fileGateDecision === "block" && agent.unattended) {
    finalStates?.set(toolCallId, "denied");
    agent.toolStats?.({ toolName: def.name, state: "denied" });
    onChunk?.({
      type: "tool-update",
      toolCallId,
      toolName: def.name,
      state: "denied",
      output: FILE_UNATTENDED_OUTPUT,
    });
    emitFileEvent(agent, input, "file-safety.rejected", "rejected", {
      reason: "unattended",
    });
    return { text: FILE_UNATTENDED_OUTPUT, error: true };
  }
  if (fileGateDecision === "block") {
    emitFileEvent(agent, input, "file-safety.needs-approval", "info", {
      source: "blocklist",
    });
  }
  if (fileGateDecision === "allow") {
    emitFileEvent(agent, input, "file-safety.allow-listed", "allowed", {});
  }
  const bulkEstimate = await resolveBulkDelete(agent, def.name, input);
  if (bulkEstimate !== null && agent.unattended) {
    finalStates?.set(toolCallId, "denied");
    agent.toolStats?.({ toolName: def.name, state: "denied" });
    onChunk?.({
      type: "tool-update",
      toolCallId,
      toolName: def.name,
      state: "denied",
      output: BULK_UNATTENDED_OUTPUT,
    });
    emitFileEvent(
      agent,
      input,
      "data-safety.bulk-delete-rejected",
      "rejected",
      {
        estimated: bulkEstimate,
        reason: "unattended",
      },
    );
    return { text: BULK_UNATTENDED_OUTPUT, error: true };
  }
  if (bulkEstimate !== null) {
    emitFileEvent(
      agent,
      input,
      "data-safety.bulk-delete-needs-approval",
      "info",
      { estimated: bulkEstimate },
    );
  }
  // write 直执行时的决策留痕（spec §4.7；full 档全放行不发——语义噪音）
  const writeAutoAllowed =
    !agent.fullAccess() &&
    def.name === "write" &&
    fileGateDecision !== "block" &&
    gate === null;
  if (writeAutoAllowed) {
    emitFileEvent(agent, input, "file-safety.auto-allowed", "info", {
      reason: "workspace-write",
    });
  }
  // write 兜底收窄（权限放宽 spec §4.4）：普通命令/write/DB 写免审，
  // 只剩其余 write（mcp__ 写类等）的记忆或审批；展开为独立布尔值避免
  // 深嵌套括号（brief 原稿末层括号失衡，语义不变）
  const writeFallbackBase =
    gate !== "allow" &&
    fileGateDecision !== "allow" &&
    def.kind === "write" &&
    // 网络域免审（2026-10-24 裁定重落）：任何档位直执行
    !isNetworkTool(def.name) &&
    // DB 写低风险免审（spec §4.4）
    !AUTO_EXEMPT_WRITE_TOOLS.has(def.name) &&
    // write 工作空间内免审（spec §4.4）：审批面只剩文件门 block
    def.name !== "write" &&
    // bash 兜底审批移除（spec §4.4）：危险面已由分级表前置
    // 捕获，gate 为 allow/default 直执行——审批面只剩 ask 源
    def.name !== "bash";
  // 记忆查表点（参数级审批批 security P1-3）：write 兜底面与 ask 级
  // 来源（cmdAsk 命令门 ask / 文件门 block）共用的单次懒查询——命中
  // 工作空间记忆（pattern 行参数级匹配，无 pattern 行旧全等语义）即
  // 免审；硬线（危险分级/批量删除/程序黑名单）永不被记忆抑制（对齐
  // WorkBuddy bypass「requires confirmation every time」——commandRisk
  // 与 bulkEstimate 在 remembered 之外取或）。查询保持懒：无 ask 来源
  // 且 write 兜底面不成立时不触表（热路径零额外查询）
  //
  // 子不变量（2026-11-05 终审注记）：pattern 行永远够不到内置敏感清单——
  // 内置清单条目全为 ~/ 绝对路径（defaults.ts BUILTIN_FILE_BLOCKLIST_ALL，
  // 经 normalizeRulePath 归一后落在工作空间之外），而 pattern 匹配的
  // normalizeRelativePath（@tianshu/core）对绝对路径与 .. 逃逸段一律
  // 返回 null 不命中——两条件合一，参数级记忆对内置敏感路径必然落空、
  // block 面审批照挂。因此内置清单必须保持全绝对路径；加入工作空间内
  // 相对条目前须先收紧 pattern 匹配（拒命中清单的相对目标），否则记忆
  // 抑制面会静默扩到内置保护路径。整工具行（无 pattern）的全参数抑制
  // 是上方已声明设计，不受本不变量约束。钉死测试：tests/security/
  // permission-pattern-gate.test.ts「内置敏感路径 × 记忆行」describe
  const askLevelActive =
    def.kind === "write" && (gate === "ask" || fileGateDecision === "block");
  const remembered =
    hookPermission === "allow" ||
    ((writeFallbackBase || askLevelActive) &&
      (await agent.isToolAllowed(def.name, input)));
  const writeFallbackNeedsApproval = writeFallbackBase && !remembered;
  const needsApproval =
    // 危险分级（spec §4.5）：先于 fullAccess 短路——full 也审
    commandRisk !== null ||
    // HK 批：PreToolUse ask 强制审批（与危险分级同语义，full 亦审）
    hookPermission === "ask" ||
    // full（bypass，2026-10-23 三档递进裁定）：一切询问消失——程序黑名单
    // 与危险分级硬拒/审批已前置，此处只剩询问面；推翻 SP4「批量删除
    // fullAccess 不豁免」旧裁定：回收站/备份保护不依赖审批照常生效
    (!agent.fullAccess() &&
      (bulkEstimate !== null ||
        (!remembered &&
          (gate === "ask" ||
            fileGateDecision === "block" ||
            writeFallbackNeedsApproval))));
  if (needsApproval) {
    // HK 批：PermissionRequest——挂起之前评估；决议代替用户决议（退出码 2 不当
    // 决议——无决议时才推 Notification 并挂起）。hook 决议不走 onApprovalResolved
    // （那是用户决议的审计面；hook 拦截由门面记 hooks.denied）。等待与流中止信号
    // 竞速：中止 = 无决议且不挂起（spec §5.7「停止」不被 hook 拖住）。
    // 无人值守纵深防御（R45 / R72）：入口预判只挡住 Pre / Post，走到审批的
    // 误注入同样不评估——判定核不经 hook 改写
    const hookDecision =
      agent.hooks && !agent.unattended
        ? await askPermissionHook(agent, def.name, input, abortSignal)
        : undefined;
    if (hookDecision === PERMISSION_HOOK_ABORTED) {
      return abortedToolOutcome(toolCallId, finalStates);
    }
    const decision: ApprovalDecision = hookDecision
      ? hookDecision.approved
        ? "approved"
        : "denied"
      : await suspendForApproval(
          def,
          toolCallId,
          input,
          agent,
          abortSignal,
          onChunk,
        );
    // hook 拒绝不归因用户：无理由时用 hook 专用兜底
    const deniedOutput =
      hookDecision?.reason?.trim() ||
      (hookDecision ? HOOK_DENIED_FALLBACK : TOOL_DENIED_OUTPUT);
    if (decision === "aborted") {
      return abortedToolOutcome(toolCallId, finalStates);
    }
    if (decision === "denied") {
      finalStates?.set(toolCallId, "denied");
      agent.toolStats?.({ toolName: def.name, state: "denied" });
      onChunk?.({
        type: "tool-update",
        toolCallId,
        toolName: def.name,
        state: "denied",
        output: deniedOutput.slice(0, TOOL_OUTPUT_SLICE),
      });
      if (!hookDecision) {
        agent.onApprovalResolved?.(
          def.name,
          decision,
          summarizeArgs(def.name, input),
        );
      }
      return { text: deniedOutput, error: true };
    }
    // aborted/denied 均已 return，此处必为 approved（SP1 审计：批准决议）
    if (!hookDecision) {
      agent.onApprovalResolved?.(
        def.name,
        decision,
        summarizeArgs(def.name, input),
      );
    }
  }
  // 监控埋点（spec §4.1 #3）：执行路径计时起点（denied 无执行不计时长）
  const toolStartedAt = Date.now();
  onChunk?.({
    type: "tool-update",
    toolCallId,
    toolName: def.name,
    state: "running",
  });
  const output = await raceWithAbort(
    executeToolSafe(def, agent, input, abortSignal),
    abortSignal,
    () => {
      finalStates?.set(toolCallId, "error");
      return TOOL_ABORTED_OUTPUT;
    },
  );
  // 错误判定走结构化协议（C1 批 Task 2）：错误臂 → error 终态，回喂
  // 模型/进 chunk 的文案由 toolResultText 统一收口（错误臂补「错误:」前缀）
  const error = isToolError(output);
  const text = toolResultText(output);
  // 错误终态登记（C1 批 Task 3）：错误臂显式落 finalStates——最终块
  // state=error 从此有显式记录来源，不再依赖 chunk 文案回放推断；
  // 置于中止早退之前，竞速双输（执行报错 × 流中止）也不丢登记
  if (error) {
    finalStates?.set(toolCallId, "error");
  }
  if (abortSignal?.aborted) {
    // 执行中止早退（C1 fix r1）：流中止收场一律 error: true——onAbort
    // 竞速胜出的「已中断」与中止前后落地的结果串同口径（统一不变量：
    // 非成功终态 error:true）；text 保持原文（「已中断」不加前缀）
    return { text, error: true };
  }
  const state = error ? "error" : "done";
  onChunk?.({
    type: "tool-update",
    toolCallId,
    toolName: def.name,
    state,
    output: text.slice(0, TOOL_OUTPUT_SLICE),
  });
  // 监控埋点（spec §4.1 #3）：终态计时上报（中止提前返回处不计，spec §4.2）
  agent.toolStats?.({
    toolName: def.name,
    state,
    durationMs: Date.now() - toolStartedAt,
  });
  return { text, error };
}
