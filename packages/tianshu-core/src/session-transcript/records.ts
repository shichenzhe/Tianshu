/**
 * 会话记录（transcript）行协议 v1——spec 2026-12-19-session-transcript-hooks
 * §4.3（裁定 A3）。纯模块（禁 import electron / fs）。
 * - 一行一个 JSON 对象、`\n` 结尾；首行必为 session_meta；每行带公共信封
 * - blocks 原样落盘（MessageBlock[]，与 message.blocks 列零翻译同形）；
 *   库列不是合法 JSON 数组时落 blocksRaw 保全原文
 * - 活链 = 消息记录 − 墓碑（truncate）覆盖的记录 − 被更高 rev 替代的记录
 * - 键 camelCase（协议惯例），判别符小写下划线；hook 行的种类键用
 *   hookType（`type` 已被信封判别符占用）
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import type { MessageBlock } from "@tianshu/protocol";

export const TRANSCRIPT_SCHEMA_VERSION = 1;
export const TRANSCRIPT_DIR_NAME = "transcripts";
export const TRANSCRIPT_FILE_EXT = ".jsonl";

export const MESSAGE_RECORD_TYPES = ["user", "assistant", "system"] as const;
export type MessageRecordType = (typeof MESSAGE_RECORD_TYPES)[number];

export type TranscriptOrigin = "new" | "backfill" | "import";
export type TruncateReason =
  "regenerate" | "editAndResend" | "cascade" | "reconcile";
export type CompactTrigger = "manual" | "auto" | "clear" | "reconcile";
export type TurnKind =
  "send" | "regenerate" | "editResend" | "compact" | "resume" | "stopHook";
export type TurnStatus = "completed" | "aborted" | "error" | "interrupted";
export type SubagentStatus = "done" | "error" | "aborted";
export type HookScope = "user" | "workspace" | "workspaceLocal";
/** hook 行的运行结果（六值；「拒绝」语义走 decision + blocked / success，
 *  没有单独的 denied——批 1 预埋过，从未被产出，2026-12-22 删除） */
export type HookOutcome =
  "success" | "blocked" | "error" | "timeout" | "aborted" | "invalidOutput";

/** 公共信封（每一行） */
export interface TranscriptEnvelope {
  uuid: string;
  timestamp: string;
  sessionId: number;
  sessionUuid: string;
}

export interface SessionStateChanges {
  title?: string;
  pinnedAt?: string | null;
  archivedAt?: string | null;
  mode?: string | null;
  assistantId?: number | null;
  projectId?: number | null;
}

export interface SessionMetaRecord extends TranscriptEnvelope {
  type: "session_meta";
  schemaVersion: number;
  title: string;
  workspaceId: number | null;
  /** 工作空间绑定目录；未绑定为 null */
  cwd: string | null;
  mode: string | null;
  assistantId: number | null;
  projectId: number | null;
  /** 库行 createdAt（ISO）；同步时与库比对，不一致即孤儿重建 */
  sessionCreatedAt: string;
  appVersion: string;
  origin: TranscriptOrigin;
}

export interface MessageTranscriptRecord extends TranscriptEnvelope {
  type: MessageRecordType;
  messageId: number;
  /** MessageBlock[] 原样；库列不是合法 JSON 数组时为 null 并落 blocksRaw */
  blocks: MessageBlock[] | null;
  blocksRaw?: string;
  modelId: number | null;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
  /** ≥2 = 改写重录 */
  rev?: number;
  /** 被替代记录的 uuid */
  supersedes?: string;
}

export interface SessionStateRecord extends TranscriptEnvelope {
  type: "session_state";
  changes: SessionStateChanges;
}

export interface TruncateRecord extends TranscriptEnvelope {
  type: "truncate";
  reason: TruncateReason;
  keepUpToMessageId: number | null;
  deletedMessageIds: number[];
}

export interface CompactBoundaryRecord extends TranscriptEnvelope {
  type: "compact_boundary";
  trigger: CompactTrigger;
  summary: string | null;
  compactedUpToId: number | null;
  /** 保留窗口两端的原 messageId（CH11）：窗口存在（两个都非空）才写——没有
   *  保留窗口的边界不带这两个键，与加字段前逐字节相同（旧文件照常可读） */
  keptFromId?: number;
  keptToId?: number;
}

export interface TurnStartRecord extends TranscriptEnvelope {
  type: "turn_start";
  turnKey: string;
  kind: TurnKind;
  resumed: boolean;
}

export interface TranscriptUsage {
  input: number;
  output: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

export interface TurnEndRecord extends TranscriptEnvelope {
  type: "turn_end";
  turnKey: string;
  status: TurnStatus;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
  usage?: TranscriptUsage;
  assistantMessageId?: number;
}

export interface SubagentRecord extends TranscriptEnvelope {
  type: "subagent";
  memberId: string;
  memberName: string;
  task: string;
  round: number;
  status: SubagentStatus;
  report?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
}

export interface HookRecord extends TranscriptEnvelope {
  type: "hook";
  event: string;
  fingerprint: string;
  scope: HookScope;
  hookType: "command" | "http";
  target: string;
  outcome: HookOutcome;
  exitCode?: number | null;
  durationMs: number;
  decision?: string;
  reason?: string;
  output?: string;
}

export type TranscriptRecord =
  | SessionMetaRecord
  | MessageTranscriptRecord
  | SessionStateRecord
  | TruncateRecord
  | CompactBoundaryRecord
  | TurnStartRecord
  | TurnEndRecord
  | SubagentRecord
  | HookRecord;

/** 未知 type 行：解析不丢（前向兼容），消费方忽略 */
export interface UnknownTranscriptRecord extends TranscriptEnvelope {
  type: string;
  [key: string]: unknown;
}

export type TranscriptLine = TranscriptRecord | UnknownTranscriptRecord;

/** 追加型事件（信封由投影器补）：回合起止 / 成员派发 / hook 运行 */
export type TranscriptEventInput =
  | Omit<TurnStartRecord, keyof TranscriptEnvelope>
  | Omit<TurnEndRecord, keyof TranscriptEnvelope>
  | Omit<SubagentRecord, keyof TranscriptEnvelope>
  | Omit<HookRecord, keyof TranscriptEnvelope>;

export type TranscriptTurnStartInput = Omit<
  TurnStartRecord,
  keyof TranscriptEnvelope | "type"
>;
export type TranscriptTurnEndInput = Omit<
  TurnEndRecord,
  keyof TranscriptEnvelope | "turnKey" | "type"
>;

/**
 * 编排器消费的回合钩子面（两端 StreamDeps 注入；core 投影器自身满足）。
 * 永不拒绝：宿主实现自吞错。
 */
export interface TranscriptTurnHooks {
  turnStart(sessionId: number, input: TranscriptTurnStartInput): Promise<void>;
  turnEnd(
    sessionId: number,
    input: TranscriptTurnEndInput & { turnKey: string },
  ): Promise<void>;
}

export function transcriptFileName(sessionId: number): string {
  return `${sessionId}${TRANSCRIPT_FILE_EXT}`;
}

const FILE_NAME_RE = /^(\d+)\.jsonl$/;

/** 目录条目名 → sessionId；非记录文件命名返回 null */
export function sessionIdOfFileName(name: string): number | null {
  const match = FILE_NAME_RE.exec(name);
  return match ? Number(match[1]) : null;
}

export function isMessageRecordType(type: string): type is MessageRecordType {
  return (MESSAGE_RECORD_TYPES as readonly string[]).includes(type);
}

/** 记录 → 单行文本（含行尾换行；JSON.stringify 保证正文换行被转义） */
export function encodeRecord(record: TranscriptRecord): string {
  return `${JSON.stringify(record)}\n`;
}

function isEnvelope(value: unknown): value is TranscriptEnvelope {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.type === "string" &&
    typeof record.uuid === "string" &&
    typeof record.timestamp === "string" &&
    typeof record.sessionId === "number" &&
    Number.isInteger(record.sessionId) &&
    typeof record.sessionUuid === "string"
  );
}

export interface ParsedTranscript {
  records: TranscriptLine[];
  /** 与 records 平行的 1 基行号（导入判坏行时报行号用） */
  lines: number[];
  skipped: Array<{ line: number; reason: string }>;
}

/** 单行分类结果：记录 / 跳过原因 / 空行（不计入 skipped） */
type LineOutcome =
  | { record: TranscriptLine }
  | { skip: "invalid-json" | "bad-envelope" }
  | { empty: true };

function classifyLine(raw: string): LineOutcome {
  if (raw === "") {
    return { empty: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { skip: "invalid-json" };
  }
  if (!isEnvelope(parsed)) {
    return { skip: "bad-envelope" };
  }
  return { record: parsed as TranscriptLine };
}

/** 容错解析：空行跳过；坏 JSON / 缺信封行计入 skipped（1 基行号），不抛 */
export function parseTranscriptText(text: string): ParsedTranscript {
  const records: TranscriptLine[] = [];
  const lines: number[] = [];
  const skipped: ParsedTranscript["skipped"] = [];
  const raw = text.split("\n");
  for (let i = 0; i < raw.length; i += 1) {
    const outcome = classifyLine(raw[i].trim());
    if ("skip" in outcome) {
      skipped.push({ line: i + 1, reason: outcome.skip });
    } else if ("record" in outcome) {
      records.push(outcome.record);
      lines.push(i + 1);
    }
  }
  return { records, lines, skipped };
}

/** message.blocks 列文本 → 记录字段：合法数组原样，否则 blocksRaw 保全 */
export function decodeBlocks(
  raw: string,
): Pick<MessageTranscriptRecord, "blocks" | "blocksRaw"> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { blocks: parsed as MessageBlock[] };
    }
  } catch {
    // 落入保全分支
  }
  return { blocks: null, blocksRaw: raw };
}

/** 记录 → message.blocks 列文本（导入用） */
export function blocksToColumn(record: MessageTranscriptRecord): string {
  return record.blocks !== null
    ? JSON.stringify(record.blocks)
    : (record.blocksRaw ?? "[]");
}

// ---------- 回合收尾与错误文案（两端编排器同形代码的单份实现） ----------

/** 记录面错误文案上限（排障够用且防单行失控） */
export const TRANSCRIPT_ERROR_MESSAGE_LIMIT = 2000;

/** 错误文案截断：超上限截到上限，未超原样 */
export function truncateErrorMessage(text: string): string {
  return text.length <= TRANSCRIPT_ERROR_MESSAGE_LIMIT
    ? text
    : text.slice(0, TRANSCRIPT_ERROR_MESSAGE_LIMIT);
}

/** 异常 → 记录用错误文案：Error 取 message、其余 String，并截到上限 */
export function transcriptErrorMessageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return truncateErrorMessage(text);
}

/** 落库返回行里的消息 id（两端编排器同形代码的单份实现：替身返回非行对象
 *  时为 undefined）——桌面与服务端编排器共用（turn_end.assistantMessageId） */
export function messageIdOf(saved: unknown): number | undefined {
  return typeof saved === "object" &&
    saved !== null &&
    "id" in saved &&
    typeof saved.id === "number"
    ? saved.id
    : undefined;
}

/**
 * 回合收尾状态（编排器 finally 的同形三元）：异常逃逸 interrupted 优先
 * （未落终态），其次用户中止 aborted、错误轮 error，其余 completed
 */
export function turnEndStatusOf(input: {
  concluded: boolean;
  aborted: boolean;
  errorTerminal: boolean;
}): TurnStatus {
  if (!input.concluded) {
    return "interrupted";
  }
  if (input.aborted) {
    return "aborted";
  }
  return input.errorTerminal ? "error" : "completed";
}
