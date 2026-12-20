/**
 * 生命周期 hook 输出解析 + 决议合并（HK 批，spec 2026-12-19 §5.5 / §5.6）。
 * 纯函数（禁 import electron / fs）：退出码 × JSON × 纯文本的语义全部读事件
 * 登记表（events.ts）。结构化输出非法 → invalidOutput，按非阻断错误处理。
 */
import { hookLabel, hookModelLabel, type HookDefinition } from "./config";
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
/** 回喂模型的文本上限（阻断理由 / 结构化 reason / stopReason，裁定 R34——
 *  与输出预览同值、语义不同：一个进运行记录，一个进上下文） */
export const HOOK_REASON_MAX_CHARS = 2000;
/** systemMessage 上限：toast 的用户面通道，执行器 1 MB 缓冲不直达界面 */
export const HOOK_SYSTEM_MESSAGE_MAX_CHARS = 500;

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
  /** 来源标签：进模型上下文的贡献（context）取进指纹的命令 / URL 预览
   *  （hookModelLabel——裁定 R70：description 不进指纹、不经审阅，不得以标签
   *  形态进入模型上下文）；错误条目只供 toast，取人读标签（hookLabel） */
  label: string;
  text: string;
}

/** 决议里的非阻断错误条目：`text` 是原始输出预览（无则空串），种类看
 *  `outcome`——文案由宿主按 outcome 给（core 不产出人读短语） */
export interface HookErrorNote extends HookContribution {
  outcome: HookRunOutcome;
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
  context: readonly HookContribution[];
  systemMessages: readonly string[];
  /** 非阻断错误（出错 / 超时 / 中止 / 输出无效 / 不当决议的阻断出口） */
  errors: readonly HookErrorNote[];
}

// 失败结果共享的单例：冻结防下游原地修改全局污染（审阅 Minor-4）
const NO_INPUT: Readonly<HookUpdatedInput> = Object.freeze({
  present: false,
  value: undefined,
});
const NO_FIELDS: Readonly<ParsedHookFields> = Object.freeze({
  continueRun: undefined,
  stopReason: undefined,
  updatedInput: NO_INPUT,
  additionalContext: undefined,
  systemMessage: undefined,
});
export const EMPTY_HOOK_DECISION: Readonly<HookDecision> = Object.freeze({
  continueRun: true,
  updatedInput: NO_INPUT,
  context: Object.freeze([]),
  systemMessages: Object.freeze([]),
  errors: Object.freeze([]),
});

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
  if (raw.outcome !== "success") {
    // 兜底（审阅 Minor-5）：日后 HookExitOutcome 扩值漏改时，未知出口
    // 不落入成功路径——按非阻断 error 结算，无决议
    return plainResult(raw, "error");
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
  // 回喂上限（裁定 R34）：执行器缓冲 1 MB，不截可单 hook 塞爆一轮上下文
  const reason = truncateHookText(
    raw.stderr.trim() || raw.stdout.trim(),
    HOOK_REASON_MAX_CHARS,
  );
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
    // PreToolUse 的阻断决议是 deny、其余阻断事件是 block——登记表未为
    // 这一区别设字段，新增 exit2Blocks 事件时注意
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
  const reasonText =
    fields.permissionDecision !== undefined
      ? fields.permissionReason
      : fields.reason;
  // 回喂上限（裁定 R34）：结构化 reason / permissionDecisionReason 同通道
  const reason =
    reasonText === undefined
      ? undefined
      : truncateHookText(reasonText, HOOK_REASON_MAX_CHARS);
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
  // stopReason 只在 continue 生效的事件有意义，否则同样只记录（Minor-3）
  if (top.stopReason !== undefined && !meta.outputs.includes("continue")) {
    ignored.push("stopReason");
  }
  const decision = readDecision(meta, top, ignored);
  if (!decision.ok) return { invalid: decision.field };
  const permission = readPermission(meta, specific, ignored);
  if (!permission.ok) return { invalid: permission.field };
  // 孤立的 reason（没有任何生效决议 accompany）不生效，记入 ignored（Minor-3）
  if (
    top.reason !== undefined &&
    decision.value === undefined &&
    permission.value.permissionDecision === undefined
  ) {
    ignored.push("reason");
  }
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
    // 孤立的 permissionDecisionReason（没有 permissionDecision）不生效（Minor-3）
    if (specific.permissionDecisionReason !== undefined) {
      ignored.push("hookSpecificOutput.permissionDecisionReason");
    }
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
    stopReason:
      meta.outputs.includes("continue") && typeof top.stopReason === "string"
        ? truncateHookText(top.stopReason, HOOK_REASON_MAX_CHARS)
        : undefined,
    updatedInput,
    additionalContext,
    systemMessage:
      meta.outputs.includes("systemMessage") &&
      typeof top.systemMessage === "string"
        ? truncateHookText(top.systemMessage, HOOK_SYSTEM_MESSAGE_MAX_CHARS)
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
    // 合并后的回喂上限（裁定 R34）：多个同档理由拼接后可能超限
    ...(reason
      ? { reason: truncateHookText(reason, HOOK_REASON_MAX_CHARS) }
      : {}),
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
    errors: errorNotes(results),
  };
}

function withStopReason(results: readonly HookResult[]): {
  stopReason?: string;
} {
  const reasons = stopReasonsOf(results);
  // 拼接后同样过回喂上限（denied 文案回喂通道，同 R34 口径）
  return reasons.length > 0
    ? {
        stopReason: truncateHookText(reasons.join("\n"), HOOK_REASON_MAX_CHARS),
      }
    : {};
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
  // 只放原始预览（裁定 R35）：无预览为空串，outcome 名不当 text——
  // 文案由宿主按 outcome 给，core 不产出人读短语
  return result.output.trim();
}

/** 错误条目不过滤空 text：outcome 本身仍是信息（裁定 R35） */
function errorNotes(results: readonly HookResult[]): HookErrorNote[] {
  return results.filter(isNonBlocking).map((result) => ({
    label: normalizeLabel(hookLabel(result.def)),
    text: nonBlockingText(result),
    outcome: result.outcome,
  }));
}

/** 标签压单行：多行 description / 直接构造的贡献不得产出跨行前缀（Minor-1） */
function normalizeLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim();
}

function contributions(
  results: readonly HookResult[],
  pick: (result: HookResult) => string | undefined,
): HookContribution[] {
  return results
    .map((result) => ({
      // 进模型上下文的标签取自进指纹的命令 / URL（R70）
      label: normalizeLabel(hookModelLabel(result.def)),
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
    .map((entry) => `[hook ${normalizeLabel(entry.label)}] ${entry.text}`)
    .join("\n\n");
  return truncateHookText(joined, HOOK_CONTEXT_MAX_CHARS);
}
