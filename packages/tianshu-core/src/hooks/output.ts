/**
 * 生命周期 hook 输出解析 + 决议合并（HK 批，spec 2026-12-19 §5.5 / §5.6）。
 * 纯函数（禁 import electron / fs）：退出码 × JSON × 纯文本的语义全部读事件
 * 登记表（events.ts）。结构化输出非法 → invalidOutput，按非阻断错误处理。
 */
import { hookLabel, type HookDefinition } from "./config";
import {
  hookEventMeta,
  truncateHookText,
  type HookEventMeta,
  type HookEventName,
} from "./events";

/** 执行器结算的出口形态 */
export type HookExitOutcome =
  "success" | "blocked" | "error" | "timeout" | "aborted";

/** 运行记录口径（transcript hook 行与近期运行共用） */
export type HookRunOutcome = HookExitOutcome | "invalidOutput";

/** 决议原值：PreToolUse = deny / ask / allow；PermissionRequest = approve / block；提示与 Stop = block */
export type HookDecisionKind = "deny" | "ask" | "allow" | "approve" | "block";
export type HookPermissionDecision = "allow" | "deny" | "ask";

/** 合并后上下文上限（裁定 R6，对齐 Claude Code） */
export const HOOK_CONTEXT_MAX_CHARS = 10_000;
/** 运行记录里的输出预览长度 */
export const HOOK_OUTPUT_PREVIEW_CHARS = 2000;

/** Stop 类事件脚本缺失的 stderr 特征（大小写不敏感，裁定 R5） */
const MISSING_SCRIPT_RE = /no such file|can't open/i;
/** 决议阶梯 deny > ask > block > allow > approve（数值越大越强） */
const DECISION_RANK: Record<HookDecisionKind, number> = {
  approve: 0,
  allow: 1,
  block: 2,
  ask: 3,
  deny: 4,
};
const TOP_LEVEL_KEYS = new Set([
  "continue",
  "stopReason",
  "decision",
  "reason",
  "systemMessage",
  "suppressOutput",
  "hookSpecificOutput",
]);
const SPECIFIC_KEYS = new Set([
  "hookEventName",
  "permissionDecision",
  "permissionDecisionReason",
  "updatedInput",
  "additionalContext",
]);
const TOP_LEVEL_TYPES = [
  ["continue", "boolean"],
  ["stopReason", "string"],
  ["reason", "string"],
  ["systemMessage", "string"],
] as const;

/** 带来源标签的一段文本（上下文 / 阻断理由 / 非阻断错误） */
export interface HookContribution {
  /** hook 描述或命令 / URL 预览 */
  label: string;
  text: string;
}

export interface HookExecResult {
  outcome: HookExitOutcome;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface HookRawResult extends HookExecResult {
  def: HookDefinition;
  durationMs: number;
}

export interface HookUpdatedInput {
  present: boolean;
  value: unknown;
}

export interface ParsedHookFields {
  continueRun: boolean | undefined;
  stopReason: string | undefined;
  updatedInput: HookUpdatedInput;
  additionalContext: string | undefined;
  systemMessage: string | undefined;
}

export interface HookResult {
  def: HookDefinition;
  outcome: HookRunOutcome;
  exitCode: number | null;
  durationMs: number;
  /** 生效决议；无决议缺席 */
  decision?: HookDecisionKind;
  /** 生效决议对应的理由 */
  reason?: string;
  /** 输出预览（stderr 优先） */
  output: string;
  /** 输出里带了但对当前事件不生效的字段 */
  ignoredFields: string[];
  parsed: ParsedHookFields;
}

export interface HookDecision {
  decision?: HookDecisionKind;
  reason?: string;
  /** 任一 hook 置 false 即 false */
  continueRun: boolean;
  stopReason?: string;
  updatedInput: HookUpdatedInput;
  /** additionalContext（与纯文本上下文）按作用域序 */
  context: HookContribution[];
  systemMessages: string[];
  /** 非阻断错误（出错 / 超时 / 中止 / 输出无效 / 不当决议的阻断出口） */
  errors: HookContribution[];
}

const NO_INPUT: HookUpdatedInput = { present: false, value: undefined };
const NO_FIELDS: ParsedHookFields = {
  continueRun: undefined,
  stopReason: undefined,
  updatedInput: NO_INPUT,
  additionalContext: undefined,
  systemMessage: undefined,
};
export const EMPTY_HOOK_DECISION: HookDecision = {
  continueRun: true,
  updatedInput: NO_INPUT,
  context: [],
  systemMessages: [],
  errors: [],
};

type Decided = HookResult & { decision: HookDecisionKind };
interface PermissionFields {
  permissionDecision?: HookPermissionDecision;
  permissionReason?: string;
}
type FieldsRead =
  { fields: EffectiveFields; ignored: string[] } | { invalid: string };
type Read<T> = { ok: true; value: T } | { ok: false; field: string };
interface EffectiveFields extends ParsedHookFields, PermissionFields {
  decision?: HookDecisionKind;
  reason?: string;
}

function plainResult(raw: HookRawResult, outcome: HookRunOutcome): HookResult {
  return {
    def: raw.def,
    outcome,
    exitCode: raw.exitCode,
    durationMs: raw.durationMs,
    output: truncateHookText(
      raw.stderr.trim() || raw.stdout.trim(),
      HOOK_OUTPUT_PREVIEW_CHARS,
    ),
    ignoredFields: [],
    parsed: NO_FIELDS,
  };
}

function decidedResult(
  raw: HookRawResult,
  outcome: "success" | "blocked",
  decision: HookDecisionKind | undefined,
  reason: string | undefined,
): HookResult {
  return {
    ...plainResult(raw, outcome),
    ...(decision ? { decision } : {}),
    ...(decision && reason ? { reason } : {}),
  };
}

/** 单次运行的输出口径：出口 → 结构化 / 纯文本 → 事件语义 */
export function parseHookResult(
  event: HookEventName,
  raw: HookRawResult,
): HookResult {
  const meta = hookEventMeta(event);
  if (!meta) {
    return plainResult(raw, "error");
  }
  if (
    raw.outcome === "error" ||
    raw.outcome === "timeout" ||
    raw.outcome === "aborted"
  ) {
    return plainResult(raw, raw.outcome);
  }
  if (raw.outcome === "blocked") {
    return parseBlockedExit(meta, raw);
  }
  const read = readStructured(raw.stdout);
  if (read === "text") {
    return parsePlainText(meta, raw);
  }
  if (!read.ok) {
    return plainResult(raw, "invalidOutput");
  }
  return parseStructured(meta, raw, read.value);
}

function parseBlockedExit(meta: HookEventMeta, raw: HookRawResult): HookResult {
  const reason = raw.stderr.trim() || raw.stdout.trim();
  const missingScript =
    meta.stopLike &&
    raw.stdout.trim() === "" &&
    MISSING_SCRIPT_RE.test(raw.stderr);
  // 不把阻断出口当决议的事件（PermissionRequest 等）与缺脚本：降非阻断错误
  if (missingScript || !meta.exit2Blocks) {
    return plainResult(raw, "error");
  }
  return decidedResult(
    raw,
    "blocked",
    meta.name === "PreToolUse" ? "deny" : "block",
    reason,
  );
}

function parsePlainText(meta: HookEventMeta, raw: HookRawResult): HookResult {
  const base = plainResult(raw, "success");
  const context = raw.stdout.trim();
  return meta.plainStdoutAsContext && context !== ""
    ? { ...base, parsed: { ...NO_FIELDS, additionalContext: context } }
    : base;
}

function parseStructured(
  meta: HookEventMeta,
  raw: HookRawResult,
  top: Record<string, unknown>,
): HookResult {
  const read = readFields(meta, top);
  if ("invalid" in read) {
    return plainResult(raw, "invalidOutput");
  }
  const { fields, ignored } = read;
  const decision = fields.permissionDecision ?? fields.decision;
  const reason =
    fields.permissionDecision !== undefined
      ? fields.permissionReason
      : fields.reason;
  return {
    ...decidedResult(raw, "success", decision, reason),
    ignoredFields: ignored,
    parsed: {
      continueRun: fields.continueRun,
      stopReason: fields.stopReason,
      updatedInput: fields.updatedInput,
      additionalContext: fields.additionalContext,
      systemMessage: fields.systemMessage,
    },
  };
}

function readStructured(
  stdout: string,
): Read<Record<string, unknown>> | "text" {
  const text = stdout.trim();
  if (!(text.startsWith("{") && text.endsWith("}"))) {
    return "text";
  }
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value)
      ? { ok: true, value }
      : { ok: false, field: "stdout" };
  } catch {
    return { ok: false, field: "stdout" };
  }
}

function readFields(
  meta: HookEventMeta,
  top: Record<string, unknown>,
): FieldsRead {
  const ignored = Object.keys(top).filter(
    (key) => key === "suppressOutput" || !TOP_LEVEL_KEYS.has(key),
  );
  const specificRead = readSpecific(meta, top.hookSpecificOutput, ignored);
  if (!specificRead.ok) {
    return { invalid: specificRead.field };
  }
  const specific = specificRead.value;
  for (const [key, type] of TOP_LEVEL_TYPES) {
    if (top[key] !== undefined && typeof top[key] !== type) {
      return { invalid: key };
    }
  }
  if (top.continue !== undefined && !meta.outputs.includes("continue")) {
    ignored.push("continue");
  }
  const decision = readDecision(meta, top, ignored);
  if (!decision.ok) return { invalid: decision.field };
  const permission = readPermission(meta, specific, ignored);
  if (!permission.ok) return { invalid: permission.field };
  const context = readContext(meta, specific, ignored);
  if (!context.ok) return { invalid: context.field };
  const input = readUpdatedInput(meta, specific, ignored);
  if (!input.ok) return { invalid: input.field };
  return {
    fields: composeFields(
      meta,
      top,
      decision.value,
      permission.value,
      context.value,
      input.value,
    ),
    ignored,
  };
}

function readSpecific(
  meta: HookEventMeta,
  value: unknown,
  ignored: string[],
): Read<Record<string, unknown>> {
  if (value === undefined) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(value)) {
    return { ok: false, field: "hookSpecificOutput" };
  }
  // hookEventName 必须与触发事件一致——缺席同按无效处理（spec §5.5）
  if (value.hookEventName !== meta.name) {
    return { ok: false, field: "hookEventName" };
  }
  for (const key of Object.keys(value)) {
    if (!SPECIFIC_KEYS.has(key)) {
      ignored.push(`hookSpecificOutput.${key}`);
    }
  }
  return { ok: true, value };
}

function readDecision(
  meta: HookEventMeta,
  top: Record<string, unknown>,
  ignored: string[],
): Read<HookDecisionKind | undefined> {
  if (top.decision === undefined) {
    return { ok: true, value: undefined };
  }
  if (top.decision !== "block" && top.decision !== "approve") {
    return { ok: false, field: "decision" };
  }
  const effective =
    meta.outputs.includes("decision") &&
    (top.decision === "block" || meta.name === "PermissionRequest");
  if (!effective) {
    ignored.push("decision");
  }
  return { ok: true, value: effective ? top.decision : undefined };
}

function readPermission(
  meta: HookEventMeta,
  specific: Record<string, unknown>,
  ignored: string[],
): Read<PermissionFields> {
  const raw = specific.permissionDecision;
  if (raw === undefined) {
    return { ok: true, value: {} };
  }
  if (raw !== "allow" && raw !== "deny" && raw !== "ask") {
    return { ok: false, field: "permissionDecision" };
  }
  if (!meta.outputs.includes("permissionDecision")) {
    ignored.push("hookSpecificOutput.permissionDecision");
    return { ok: true, value: {} };
  }
  if (
    specific.permissionDecisionReason !== undefined &&
    typeof specific.permissionDecisionReason !== "string"
  ) {
    return { ok: false, field: "permissionDecisionReason" };
  }
  return {
    ok: true,
    value: {
      permissionDecision: raw,
      permissionReason:
        typeof specific.permissionDecisionReason === "string"
          ? specific.permissionDecisionReason
          : undefined,
    },
  };
}

function readContext(
  meta: HookEventMeta,
  specific: Record<string, unknown>,
  ignored: string[],
): Read<string | undefined> {
  const raw = specific.additionalContext;
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, field: "additionalContext" };
  }
  if (!meta.outputs.includes("additionalContext")) {
    ignored.push("hookSpecificOutput.additionalContext");
    return { ok: true, value: undefined };
  }
  return { ok: true, value: raw };
}

function readUpdatedInput(
  meta: HookEventMeta,
  specific: Record<string, unknown>,
  ignored: string[],
): Read<HookUpdatedInput> {
  if (!("updatedInput" in specific)) {
    return { ok: true, value: NO_INPUT };
  }
  if (!meta.outputs.includes("updatedInput")) {
    ignored.push("hookSpecificOutput.updatedInput");
    return { ok: true, value: NO_INPUT };
  }
  if (!isPlainObject(specific.updatedInput)) {
    return { ok: false, field: "updatedInput" };
  }
  return { ok: true, value: { present: true, value: specific.updatedInput } };
}

function composeFields(
  meta: HookEventMeta,
  top: Record<string, unknown>,
  decision: HookDecisionKind | undefined,
  permission: PermissionFields,
  additionalContext: string | undefined,
  updatedInput: HookUpdatedInput,
): EffectiveFields {
  return {
    continueRun: meta.outputs.includes("continue")
      ? (top.continue as boolean | undefined)
      : undefined,
    stopReason: typeof top.stopReason === "string" ? top.stopReason : undefined,
    updatedInput,
    additionalContext,
    systemMessage:
      meta.outputs.includes("systemMessage") &&
      typeof top.systemMessage === "string"
        ? top.systemMessage
        : undefined,
    ...(decision ? { decision } : {}),
    ...(decision && typeof top.reason === "string"
      ? { reason: top.reason }
      : {}),
    ...permission,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------- 决议合并（spec §5.6） ----------

/** 同事件多 hook 全部结算后合并：输入须按作用域序（用户级 → 共享 → 本地） */
export function mergeHookResults(results: readonly HookResult[]): HookDecision {
  const decided = results.filter(
    (result): result is Decided => result.decision !== undefined,
  );
  const strongest = decided.reduce<HookDecisionKind | undefined>(
    (winner, result) =>
      winner !== undefined &&
      DECISION_RANK[winner] >= DECISION_RANK[result.decision]
        ? winner
        : result.decision,
    undefined,
  );
  const reason = decided
    .filter((result) => result.decision === strongest)
    .map((result) => result.reason?.trim() ?? "")
    .filter(Boolean)
    .join("\n");
  return {
    ...(strongest ? { decision: strongest } : {}),
    ...(reason ? { reason } : {}),
    continueRun: results.every((result) => result.parsed.continueRun !== false),
    ...withStopReason(results),
    updatedInput: lastUpdatedInput(results),
    context: contributions(
      results,
      (result) => result.parsed.additionalContext,
    ),
    systemMessages: results
      .map((result) => result.parsed.systemMessage?.trim() ?? "")
      .filter(Boolean),
    errors: contributions(results.filter(isNonBlocking), nonBlockingText),
  };
}

function withStopReason(results: readonly HookResult[]): {
  stopReason?: string;
} {
  const reasons = stopReasonsOf(results);
  return reasons.length > 0 ? { stopReason: reasons.join("\n") } : {};
}

function stopReasonsOf(results: readonly HookResult[]): string[] {
  const reasons = results
    .filter((result) => result.parsed.continueRun === false)
    .map(
      (result) =>
        result.parsed.stopReason?.trim() || result.reason?.trim() || "",
    )
    .filter(Boolean);
  return reasons;
}

function lastUpdatedInput(results: readonly HookResult[]): HookUpdatedInput {
  return results.reduce<HookUpdatedInput>(
    (last, result) =>
      result.parsed.updatedInput.present ? result.parsed.updatedInput : last,
    NO_INPUT,
  );
}

function isNonBlocking(result: HookResult): boolean {
  return (
    result.outcome === "error" ||
    result.outcome === "timeout" ||
    result.outcome === "aborted" ||
    result.outcome === "invalidOutput"
  );
}

function nonBlockingText(result: HookResult): string {
  return result.output || result.outcome;
}

function contributions(
  results: readonly HookResult[],
  pick: (result: HookResult) => string | undefined,
): HookContribution[] {
  return results
    .map((result) => ({
      label: hookLabel(result.def),
      text: pick(result)?.trim() ?? "",
    }))
    .filter((contribution) => contribution.text !== "");
}

/** 上下文 / 理由定稿：每条带 `[hook 标签]` 前缀、空行分隔，合并后截
 *  HOOK_CONTEXT_MAX_CHARS */
export function joinHookContributions(
  entries: readonly HookContribution[],
): string {
  const joined = entries
    .map((entry) => `[hook ${entry.label}] ${entry.text}`)
    .join("\n\n");
  return truncateHookText(joined, HOOK_CONTEXT_MAX_CHARS);
}
