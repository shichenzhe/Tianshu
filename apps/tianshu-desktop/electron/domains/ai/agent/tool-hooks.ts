/**
 * 工具调用生命周期 hook 的判定链包装层（HK 批，spec 2026-12-19 §5.1 / §5.6 /
 * §5.8）：runToolCall 的三处插入收在此处，判定核（tool-gate.ts）只多一个
 * 「hook 预决议」入参，不膨胀。运行时单向依赖：tool-gate → 本文件；本文件对
 * tool-gate 只有类型引用。无人值守链路不注入 hooks——判定链零变化。
 * 硬线不变量：黑名单命中不经 hook（调用方预判）；hook 决议永远不触达
 * onApprovalResolved（那是用户决议的审计面）。
 */
import type { ToolRunOutcome } from "@tianshu/core";
import type { HookContribution } from "@tianshu/core/hooks";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";
import type { ToolCallBlock } from "../chat/blocks";
import type { ToolDefinition } from "./file-tools";
import type { AgentStreamOptions } from "./tool-gate";

/** 工具输出 chunk / 回喂尾注的截断上限（防超长输出撑爆渲染层与 DB） */
export const TOOL_OUTPUT_SLICE = 2000;
/** hook 拒绝而未给理由时的回喂文案 */
const HOOK_DENIED_FALLBACK = "该操作被 hook 拒绝";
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

/** 判定链消费的 hook 面：由 ChatService 经 AgentStreamOptions.hooks 注入 */
export interface ToolHooksPort {
  preToolUse(toolName: string, input: unknown): Promise<PreToolUseVerdict>;
  /** 无决议返回 undefined */
  permissionRequest(
    toolName: string,
    input: unknown,
  ): Promise<PermissionRequestVerdict | undefined>;
  /** Notification：审批即将挂起（不等待） */
  approvalPending(toolName: string, input: unknown): void;
  postToolUse(
    toolName: string,
    input: unknown,
    toolResponse: string,
    failed: boolean,
  ): Promise<PostToolUseVerdict>;
  abortTurn(reason: string): void;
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

/** PreToolUse → 判定核 → PostToolUse / PostToolUseFailure */
export async function runToolCallWithHooks(
  args: RunToolCallWithHooksArgs,
): Promise<ToolRunOutcome> {
  const pre = await args.hooks.preToolUse(args.def.name, args.input);
  if (pre.decision === "deny" || pre.stop) {
    const text = deniedText(pre);
    denyToolCall(args, text);
    if (pre.stop) {
      args.hooks.abortTurn(text);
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
  return finishWithPostHooks(args, pre, effectiveInput, outcome);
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
): Promise<ToolRunOutcome> {
  const post = await args.hooks.postToolUse(
    args.def.name,
    args.input,
    outcome.text,
    outcome.error,
  );
  const note = toolResultNote(
    pre,
    post,
    pre.updatedInput === undefined ? undefined : effectiveInput,
  );
  if (post.stop) {
    args.hooks.abortTurn(post.stopReason?.trim() || HOOK_STOP_FALLBACK);
  }
  return note ? withNote(args, outcome, note) : outcome;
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
    output: text.slice(0, TOOL_OUTPUT_SLICE),
  });
  return { text, error: outcome.error };
}
