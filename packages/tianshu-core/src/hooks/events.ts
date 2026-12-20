/**
 * 生命周期 hook 事件登记表 + 载荷构建（HK 批，spec 2026-12-19 §5.1 / §5.4）。
 * 登记表是事件的唯一声明处：触发点读 blocking / context，输出解析读生效字段
 * 与退出码语义——新增事件只改这里。纯模块（禁 import electron / fs）。
 */

export type HookEventName =
  | "PreToolUse"
  | "PostToolUse"
  | "PostToolUseFailure"
  | "PermissionRequest"
  | "UserPromptSubmit"
  | "Notification"
  | "Stop"
  | "SubagentStart"
  | "SubagentStop"
  | "PreCompact"
  | "SessionStart"
  | "SessionEnd";

/** 结构化输出里对事件生效的字段（不在表内的字段忽略并记入运行记录） */
export type HookOutputField =
  | "decision"
  | "permissionDecision"
  | "updatedInput"
  | "additionalContext"
  | "continue"
  | "systemMessage";

export interface HookEventMeta {
  name: HookEventName;
  /** 按工具名 matcher 的事件（其余事件写了 matcher 按警告忽略） */
  matcher: boolean;
  /** 输出可以拦截 / 阻断 / 中止 */
  blocking: boolean;
  context: "session" | "turn" | "tool";
  /** 缺省超时（毫秒）；配置 timeout 以秒计 */
  defaultTimeoutMs: number;
  /** 生效的结构化输出字段 */
  outputs: readonly HookOutputField[];
  /** 退出码 2 / HTTP 4xx·5xx 是否作阻断（false = 按非阻断错误处理） */
  exit2Blocks: boolean;
  /** 纯文本 stdout 是否当作 additionalContext */
  plainStdoutAsContext: boolean;
  /** Stop 类：脚本缺失降级（stdout 空白 + stderr 缺文件提示 → 降非阻断错误） */
  stopLike: boolean;
}

const CONTEXT_ONLY: readonly HookOutputField[] = [
  "additionalContext",
  "systemMessage",
];
const TOOL_TIMEOUT_MS = 60_000;
const SESSION_END_TIMEOUT_MS = 5_000;

function event(
  name: HookEventName,
  overrides: Partial<Omit<HookEventMeta, "name">> = {},
): HookEventMeta {
  return {
    name,
    matcher: false,
    blocking: false,
    context: "turn",
    defaultTimeoutMs: TOOL_TIMEOUT_MS,
    outputs: CONTEXT_ONLY,
    exit2Blocks: false,
    plainStdoutAsContext: false,
    stopLike: false,
    ...overrides,
  };
}

export const HOOK_EVENTS: readonly HookEventMeta[] = [
  event("PreToolUse", {
    matcher: true,
    blocking: true,
    context: "tool",
    outputs: [
      "permissionDecision",
      "updatedInput",
      "additionalContext",
      "continue",
      "systemMessage",
    ],
    exit2Blocks: true,
  }),
  event("PostToolUse", {
    matcher: true,
    blocking: true,
    context: "tool",
    outputs: ["decision", "additionalContext", "continue", "systemMessage"],
    exit2Blocks: true,
  }),
  event("PostToolUseFailure", { matcher: true, context: "tool" }),
  event("PermissionRequest", {
    matcher: true,
    blocking: true,
    context: "tool",
    outputs: ["decision", "systemMessage"],
  }),
  event("UserPromptSubmit", {
    blocking: true,
    outputs: ["decision", "additionalContext", "systemMessage"],
    exit2Blocks: true,
    plainStdoutAsContext: true,
  }),
  event("Notification", { outputs: ["systemMessage"] }),
  event("Stop", {
    blocking: true,
    outputs: ["decision", "additionalContext", "systemMessage"],
    exit2Blocks: true,
    stopLike: true,
  }),
  event("SubagentStart", { outputs: ["systemMessage"] }),
  event("SubagentStop", { outputs: ["systemMessage"], stopLike: true }),
  event("PreCompact", { outputs: ["systemMessage"] }),
  event("SessionStart", { context: "session", plainStdoutAsContext: true }),
  event("SessionEnd", {
    context: "session",
    defaultTimeoutMs: SESSION_END_TIMEOUT_MS,
    outputs: ["systemMessage"],
  }),
];

export const HOOK_EVENT_NAMES: readonly HookEventName[] = HOOK_EVENTS.map(
  (meta) => meta.name,
);

const EVENT_BY_NAME = new Map<string, HookEventMeta>(
  HOOK_EVENTS.map((meta) => [meta.name, meta]),
);

export function hookEventMeta(name: string): HookEventMeta | undefined {
  return EVENT_BY_NAME.get(name);
}

export function isHookEventName(value: unknown): value is HookEventName {
  return typeof value === "string" && EVENT_BY_NAME.has(value);
}

// ---------- 载荷（stdin JSON，spec §5.4） ----------

/** tool_input / tool_response / prompt / last_assistant_message 各自的截断上限 */
export const HOOK_PAYLOAD_FIELD_LIMIT = 256_000;

export type HookPermissionMode = "default" | "full";

export interface HookPayloadBase {
  session_id: string | null;
  /** 记录关闭或不可用时缺席 */
  transcript_path?: string;
  /** 工作空间绑定目录；未绑定为数据根分组目录 */
  cwd: string;
  permission_mode: HookPermissionMode;
  hook_event_name: HookEventName;
  /** 仅成员循环内的工具事件：成员 id / 名 */
  agent_id?: string;
  agent_type?: string;
}

/** 载荷构建：公共字段按 §5.4 顺序在前，事件专属字段居中（各自截
 *  HOOK_PAYLOAD_FIELD_LIMIT），成员标识殿后 */
export function buildHookPayload(
  base: HookPayloadBase,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { session_id: base.session_id };
  if (base.transcript_path !== undefined) {
    payload.transcript_path = base.transcript_path;
  }
  payload.cwd = base.cwd;
  payload.permission_mode = base.permission_mode;
  payload.hook_event_name = base.hook_event_name;
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      payload[key] = truncateHookField(value);
    }
  }
  if (base.agent_id !== undefined) {
    payload.agent_id = base.agent_id;
    payload.agent_type = base.agent_type ?? base.agent_id;
  }
  return payload;
}

/** 单字段截断：字符串直接截；不可序列化（循环引用 / BigInt）降为
 *  `{ _unserializable: true }`；对象 / 数组序列化后超限则降为
 *  `{ _truncated, preview }`——不让载荷构建抛 */
export function truncateHookField(value: unknown): unknown {
  if (typeof value === "string") {
    return truncateHookText(value, HOOK_PAYLOAD_FIELD_LIMIT);
  }
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return { _unserializable: true };
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (text === undefined || text.length <= HOOK_PAYLOAD_FIELD_LIMIT) {
    return value;
  }
  return {
    _truncated: true,
    preview: truncateHookText(text, HOOK_PAYLOAD_FIELD_LIMIT),
  };
}

/** 定长截断，尾部带被截字符数标记 */
export function truncateHookText(text: string, limit: number): string {
  return text.length > limit
    ? `${text.slice(0, limit)}\n…[truncated ${text.length - limit} chars]`
    : text;
}
