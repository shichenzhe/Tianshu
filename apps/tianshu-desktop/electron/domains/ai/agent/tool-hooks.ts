/**
 * 工具调用生命周期 hook 的判定链包装层（HK 批，spec 2026-12-19 §5.1 / §5.6 /
 * §5.8）：runToolCall 的三处插入收在此处，判定核（tool-gate.ts）只多一个
 * 「hook 预决议」入参，不膨胀。运行时单向依赖：tool-gate → 本文件；本文件对
 * tool-gate 只有类型引用。无人值守链路不注入 hooks——判定链零变化。
 * 硬线不变量：黑名单命中不经 hook（调用方预判）；hook 决议永远不触达
 * onApprovalResolved（那是用户决议的审计面）。
 * 中止不变量（修复轮，spec §5.7）：三处 hook 等待与流中止信号竞速——中止
 * = 无决议（Pre / PermissionRequest 按未执行收场、Post 按空决议出结果），
 * 「停止」不被 hook 拖住；端口 ctx.signal 同时交门面收割 hook 进程（包装层
 * 竞速是双保险——端口是接口，不认信号的实现不得拖住流）。
 * 成员标识（修复轮，spec §5.4）：member-loop 写在 agent.subagent 的标识经
 * toolHookContext 进每次端口调用的上下文——hook 载荷 agent_id / agent_type
 * 由此而来；主对话缺席该键。
 */
import type { ToolRunOutcome } from "@tianshu/core";
import type { HookContribution } from "@tianshu/core/hooks";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";
import type { ToolCallBlock } from "../chat/blocks";
import type { ToolDefinition } from "./file-tools";
import type { AgentStreamOptions } from "./tool-gate";
import { abortedToolOutcome, raceWithAbort } from "./abort-race";

/** 工具输出 chunk / 回喂尾注的截断上限（防超长输出撑爆渲染层与 DB） */
export const TOOL_OUTPUT_SLICE = 2000;
/** hook 拒绝而未给理由时的回喂文案（Pre 路径与 PermissionRequest 路径共用） */
export const HOOK_DENIED_FALLBACK = "该操作被 hook 拒绝";
/** hook 要求终止回合而未给说明时的文案 */
const HOOK_STOP_FALLBACK = "hook 要求终止本回合";
/** 改写后参数回显上限（spec §5.8） */
const REWRITTEN_INPUT_SLICE = 2000;

export interface PreToolUseVerdict {
  decision: "allow" | "deny" | "ask" | "none";
  reason?: string;
  /** 在场 = 以改写后的输入执行 */
  updatedInput?: unknown;
  /** 追加进工具结果尾部的 additionalContext */
  context: HookContribution[];
  /** continue: false——工具不执行并中止本回合（裁定 R9） */
  stop: boolean;
  stopReason?: string;
}

export interface PermissionRequestVerdict {
  approved: boolean;
  reason?: string;
}

export interface PostToolUseVerdict {
  context: HookContribution[];
  /** decision: block 的理由——追加进工具结果尾部回喂模型 */
  blockReasons: HookContribution[];
  /** continue: false——中止本回合 */
  stop: boolean;
  stopReason?: string;
}

/** 单次工具调用的 hook 上下文：流中止信号（hook 等待随「停止」收割）与
 *  成员标识（载荷 agent_id / agent_type；主对话缺席） */
export interface ToolHookCallContext {
  signal?: AbortSignal;
  subagent?: { id: string; name: string };
}

/** 判定链消费的 hook 面：由 ChatService 经 AgentStreamOptions.hooks 注入。
 *  三个会等待的方法都与调用方的流中止信号竞速——中止 = 无决议 */
export interface ToolHooksPort {
  preToolUse(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): Promise<PreToolUseVerdict>;
  /** 无决议返回 undefined */
  permissionRequest(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): Promise<PermissionRequestVerdict | undefined>;
  /** Notification：审批即将挂起（不等待） */
  approvalPending(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): void;
  postToolUse(
    toolName: string,
    input: unknown,
    toolResponse: string,
    failed: boolean,
    ctx: ToolHookCallContext,
  ): Promise<PostToolUseVerdict>;
  abortTurn(reason: string): void;
}

/** 端口调用的上下文：流中止信号 + 成员标识（member-loop 写在 agent 上）；
 *  缺席的键不出现（测试断言与载荷构建都按「无即不带」） */
export function toolHookContext(
  agent: AgentStreamOptions,
  abortSignal: AbortSignal | undefined,
): ToolHookCallContext {
  return {
    ...(abortSignal ? { signal: abortSignal } : {}),
    ...(agent.subagent ? { subagent: agent.subagent } : {}),
  };
}

/** PermissionRequest 等待被流中止收割的哨兵 */
export const PERMISSION_HOOK_ABORTED: unique symbol = Symbol(
  "permissionHookAborted",
);

/** PermissionRequest：与流中止信号竞速——中止胜出返回哨兵（无决议、不挂起）。
 *  调用方负责「未注入 hooks 不调用」（审批点不产生等待） */
export function askPermissionHook(
  agent: AgentStreamOptions,
  toolName: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
): Promise<
  PermissionRequestVerdict | undefined | typeof PERMISSION_HOOK_ABORTED
> {
  if (!agent.hooks) {
    return Promise.resolve(undefined);
  }
  return raceWithAbort<
    PermissionRequestVerdict | undefined | typeof PERMISSION_HOOK_ABORTED
  >(
    agent.hooks.permissionRequest(
      toolName,
      input,
      toolHookContext(agent, abortSignal),
    ),
    abortSignal,
    () => PERMISSION_HOOK_ABORTED,
  );
}

/** 判定核（tool-gate.ts 的 runToolCallCore）；hookPermission = PreToolUse 的 allow / ask */
export type RunToolCallCore = (
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk: ((chunk: ChatStreamChunk) => void) | undefined,
  finalStates: Map<string, ToolCallBlock["state"]> | undefined,
  hookPermission?: "allow" | "ask",
) => Promise<ToolRunOutcome>;

export interface RunToolCallWithHooksArgs {
  hooks: ToolHooksPort;
  def: ToolDefinition;
  agent: AgentStreamOptions;
  toolCallId: string;
  input: unknown;
  abortSignal: AbortSignal | undefined;
  onChunk?: (chunk: ChatStreamChunk) => void;
  finalStates?: Map<string, ToolCallBlock["state"]>;
  runCore: RunToolCallCore;
}

/** PreToolUse 等待被流中止收割的哨兵 */
const PRE_HOOK_ABORTED: unique symbol = Symbol("preHookAborted");
/** Post 等待被流中止收割时的空决议 */
const NO_POST_VERDICT: PostToolUseVerdict = {
  context: [],
  blockReasons: [],
  stop: false,
};

/** PreToolUse → 判定核 → PostToolUse / PostToolUseFailure。
 *  三处等待都与流中止信号竞速（spec §5.7）：中止 = 无决议 */
export async function runToolCallWithHooks(
  args: RunToolCallWithHooksArgs,
): Promise<ToolRunOutcome> {
  const ctx = toolHookContext(args.agent, args.abortSignal);
  const pre = await raceWithAbort<PreToolUseVerdict | typeof PRE_HOOK_ABORTED>(
    args.hooks.preToolUse(args.def.name, args.input, ctx),
    args.abortSignal,
    () => PRE_HOOK_ABORTED,
  );
  // 中止 = 无决议且工具不执行（与执行中止同口径）
  if (pre === PRE_HOOK_ABORTED || args.abortSignal?.aborted) {
    return abortedToolOutcome(args.toolCallId, args.finalStates);
  }
  if (pre.decision === "deny" || pre.stop) {
    const text = deniedText(pre);
    denyToolCall(args, text);
    if (pre.stop) {
      safeAbortTurn(args, text);
    }
    return { text, error: true };
  }
  const executed = { value: false };
  const effectiveInput =
    pre.updatedInput === undefined ? args.input : pre.updatedInput;
  const outcome = await runCore(args, pre, effectiveInput, executed);
  // 未执行（审批 / PermissionRequest 拦下、中止）不评估 Post
  if (!executed.value || args.abortSignal?.aborted) {
    return outcome;
  }
  return finishWithPostHooks(args, pre, effectiveInput, outcome, ctx);
}

/** 中止请求不得吃掉已算出的结果（Post 路径上工具已执行） */
function safeAbortTurn(args: RunToolCallWithHooksArgs, reason: string): void {
  try {
    args.hooks.abortTurn(reason);
  } catch {
    // 防御路径：中止请求失败时结果照常返回（流由自身的收场逻辑处理）
  }
}

function deniedText(pre: PreToolUseVerdict): string {
  if (pre.stop) {
    return pre.stopReason?.trim() || pre.reason?.trim() || HOOK_STOP_FALLBACK;
  }
  return pre.reason?.trim() || HOOK_DENIED_FALLBACK;
}

function denyToolCall(args: RunToolCallWithHooksArgs, text: string): void {
  args.finalStates?.set(args.toolCallId, "denied");
  args.agent.toolStats?.({ toolName: args.def.name, state: "denied" });
  args.onChunk?.({
    type: "tool-update",
    toolCallId: args.toolCallId,
    toolName: args.def.name,
    state: "denied",
    output: text.slice(0, TOOL_OUTPUT_SLICE),
  });
}

async function runCore(
  args: RunToolCallWithHooksArgs,
  pre: PreToolUseVerdict,
  effectiveInput: unknown,
  executed: { value: boolean },
): Promise<ToolRunOutcome> {
  const observe = (chunk: ChatStreamChunk) => {
    if (
      chunk.type === "tool-update" &&
      chunk.toolCallId === args.toolCallId &&
      chunk.state === "running"
    ) {
      executed.value = true;
    }
    args.onChunk?.(chunk);
  };
  const hookPermission =
    pre.decision === "allow" || pre.decision === "ask"
      ? pre.decision
      : undefined;
  return args.runCore(
    args.def,
    args.agent,
    args.toolCallId,
    effectiveInput,
    args.abortSignal,
    observe,
    args.finalStates,
    hookPermission,
  );
}

async function finishWithPostHooks(
  args: RunToolCallWithHooksArgs,
  pre: PreToolUseVerdict,
  effectiveInput: unknown,
  outcome: ToolRunOutcome,
  ctx: ToolHookCallContext,
): Promise<ToolRunOutcome> {
  // Post 看到的是实际执行的输入（改写后——裁定 R46）
  const post = await raceWithAbort(
    args.hooks.postToolUse(
      args.def.name,
      effectiveInput,
      outcome.text,
      outcome.error,
      ctx,
    ),
    args.abortSignal,
    () => NO_POST_VERDICT,
  );
  const note = toolResultNote(
    pre,
    post,
    pre.updatedInput === undefined ? undefined : effectiveInput,
  );
  // 先出带尾注的终态结果，再请求中止回合（流随中止收场，结果不被吞）
  const result = note ? withNote(args, outcome, note) : outcome;
  if (post.stop) {
    safeAbortTurn(args, post.stopReason?.trim() || HOOK_STOP_FALLBACK);
  }
  return result;
}

/** 工具结果尾注（spec §5.8）：上下文与阻断理由带 `[hook 标签]`；改写说明附改写后参数 */
function toolResultNote(
  pre: PreToolUseVerdict,
  post: PostToolUseVerdict,
  rewritten: unknown,
): string {
  const parts = [
    ...pre.context.map(tagged),
    ...post.context.map(tagged),
    ...(rewritten === undefined
      ? []
      : [`已按 hook 改写参数执行：${previewJson(rewritten)}`]),
    ...post.blockReasons.map(tagged),
  ];
  return parts.join("\n\n");
}

const tagged = (entry: HookContribution): string =>
  `[hook ${entry.label}] ${entry.text}`;

function previewJson(value: unknown): string {
  try {
    return JSON.stringify(value).slice(0, REWRITTEN_INPUT_SLICE);
  } catch {
    return String(value);
  }
}

/** 有尾注时补发一次终态 chunk（实时卡片同步）并返回带回喂文本的结果 */
function withNote(
  args: RunToolCallWithHooksArgs,
  outcome: ToolRunOutcome,
  note: string,
): ToolRunOutcome {
  const text = `${outcome.text}\n\n${note}`;
  args.onChunk?.({
    type: "tool-update",
    toolCallId: args.toolCallId,
    toolName: args.def.name,
    state: outcome.error ? "error" : "done",
    output: previewWithNote(outcome.text, note),
  });
  return { text, error: outcome.error };
}

/** 卡片预览：先截工具输出再接尾注——长输出的尾注不被头截断吞掉；尾注过长时
 *  给工具输出保底一半（回喂模型的文本不受影响，仍是完整的尾注） */
function previewWithNote(toolText: string, note: string): string {
  const headRoom = Math.max(
    TOOL_OUTPUT_SLICE - note.length - 2,
    TOOL_OUTPUT_SLICE / 2,
  );
  const noteRoom = TOOL_OUTPUT_SLICE - headRoom - 2;
  return `${toolText.slice(0, headRoom)}\n\n${note.slice(0, noteRoom)}`;
}
