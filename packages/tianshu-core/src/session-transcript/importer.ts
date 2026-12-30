/**
 * 会话记录导入解析（TR 批，spec 2026-12-19 §4.6 裁定 A7）——纯函数：
 * 记录文本 → 活链重建结果。只认 Tianshu 记录格式 v1；外来格式转换器不在
 * 本模块（非目标）。错误四态：首行非 meta / 版本不符 / 有坏行 / 无活链消息。
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  TRANSCRIPT_SCHEMA_VERSION,
  blocksToColumn,
  isMessageRecordType,
  parseTranscriptText,
  type CompactBoundaryRecord,
  type MessageRecordType,
  type MessageTranscriptRecord,
  type SessionMetaRecord,
} from "./records";
import { buildTranscriptIndex, type TranscriptIndex } from "./sync-plan";

export interface ImportedMessage {
  role: MessageRecordType;
  blocks: string;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
  /** 原 messageId（升序即活链序；压缩点映射键） */
  originalId: number;
  /** 记录文件内的 1 基行号（落库阶段判坏时报行号用） */
  line: number;
}

export interface TranscriptImport {
  title: string;
  mode: string | null;
  assistantId: number | null;
  messages: ImportedMessage[];
  summary: string | null;
  /** 压缩点的原 messageId；压缩态被丢弃时 summary 与此字段均为 null */
  compactedUpToOriginalId: number | null;
  /** 保留窗口两端的原 messageId（CH11）：末条边界带窗口、压缩态恢复且两个
   *  原 id 都是活链成员才给；否则均为 null（丢弃窗口，摘要与压缩点照常恢复） */
  compactedKeptFromOriginalId: number | null;
  compactedKeptToOriginalId: number | null;
}

export type TranscriptImportError =
  | "NOT_TRANSCRIPT"
  | "UNSUPPORTED_SCHEMA"
  | "CORRUPT_LINES"
  | "EMPTY"
  | "TOO_LARGE";

/** 导入体积上限（按 UTF-8 字节计）：桌面入口按文件字节数先行拒绝；纯函数
 *  入口按字符数兜底——字符数超过它则字节数必然超过它 */
export const TRANSCRIPT_IMPORT_MAX_BYTES = 64 * 1024 * 1024;

export type TranscriptImportResult =
  | { ok: true; value: TranscriptImport }
  | { ok: false; error: TranscriptImportError; detail?: string };

type ParsedRecords = ReturnType<typeof parseTranscriptText>["records"];
type ParsedSkips = ReturnType<typeof parseTranscriptText>["skipped"];

/** 活链消息记录及其记录文件行号 */
interface LiveMessage {
  record: MessageTranscriptRecord;
  line: number;
}

function toImported(live: LiveMessage): ImportedMessage {
  const { record, line } = live;
  return {
    role: record.type,
    blocks: blocksToColumn(record),
    assistantId: record.assistantId,
    error: record.error,
    durationMs: record.durationMs,
    createdAt: record.createdAt,
    originalId: record.messageId,
    line,
  };
}

/** 活链 = 索引里未墓碑且为最新 rev 的消息记录，按原 messageId 升序 */
function activeMessages(
  records: ParsedRecords,
  index: TranscriptIndex,
  lines: number[],
): LiveMessage[] {
  const alive: LiveMessage[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (!isMessageRecordType(record.type)) {
      continue;
    }
    // isMessageRecordType 只判别 type 字面量：行形状在此收窄（同前款 filter 谓词）
    const message = record as MessageTranscriptRecord;
    const entry = index.messages.get(message.messageId);
    if (
      entry !== undefined &&
      !entry.tombstoned &&
      entry.uuid === message.uuid
    ) {
      alive.push({ record: message, line: lines[i] });
    }
  }
  return alive.sort((a, b) => a.record.messageId - b.record.messageId);
}

type ImportCompactState = Pick<
  TranscriptImport,
  | "summary"
  | "compactedUpToOriginalId"
  | "compactedKeptFromOriginalId"
  | "compactedKeptToOriginalId"
>;

/** 末条压缩边界（文件里没有压缩边界即 undefined） */
function lastBoundaryOf(
  records: ParsedRecords,
): CompactBoundaryRecord | undefined {
  const boundaries = records.filter(
    (record): record is CompactBoundaryRecord =>
      record.type === "compact_boundary",
  );
  return boundaries[boundaries.length - 1];
}

/** 末条边界的保留窗口原 id：两个都带且都是活链成员才恢复，否则两个 null */
function keptOriginalIdsOf(
  last: CompactBoundaryRecord | undefined,
  isAlive: (id: number) => boolean,
): Pick<
  TranscriptImport,
  "compactedKeptFromOriginalId" | "compactedKeptToOriginalId"
> {
  const fromId = last?.keptFromId ?? null;
  const toId = last?.keptToId ?? null;
  return fromId !== null && toId !== null && isAlive(fromId) && isAlive(toId)
    ? { compactedKeptFromOriginalId: fromId, compactedKeptToOriginalId: toId }
    : { compactedKeptFromOriginalId: null, compactedKeptToOriginalId: null };
}

/** 末条压缩边界：压缩点仍是活链成员才恢复压缩态；保留窗口随压缩态——压缩态
 *  丢弃时窗口一并不恢复 */
function compactStateOfImport(
  records: ParsedRecords,
  messages: LiveMessage[],
): ImportCompactState {
  const last = lastBoundaryOf(records);
  const point = last?.compactedUpToId ?? null;
  const isAlive = (id: number) =>
    messages.some((live) => live.record.messageId === id);
  const restored = point !== null && isAlive(point);
  return {
    summary: restored ? (last?.summary ?? null) : null,
    compactedUpToOriginalId: restored ? point : null,
    ...keptOriginalIdsOf(restored ? last : undefined, isAlive),
  };
}

function reject(
  error: TranscriptImportError,
  detail?: string,
): TranscriptImportResult {
  return detail === undefined
    ? { ok: false, error }
    : { ok: false, error, detail };
}

/** 头部与坏行校验（四态中的前三态）：通过返回 null */
function headErrorOf(
  records: ParsedRecords,
  skipped: ParsedSkips,
): TranscriptImportResult | null {
  const first = records[0];
  if (!first || first.type !== "session_meta") {
    return reject("NOT_TRANSCRIPT");
  }
  if (
    (first as SessionMetaRecord).schemaVersion !== TRANSCRIPT_SCHEMA_VERSION
  ) {
    return reject("UNSUPPORTED_SCHEMA");
  }
  if (skipped.length > 0) {
    return reject("CORRUPT_LINES", skipped.map((skip) => skip.line).join(","));
  }
  return null;
}

function importValueOf(
  records: ParsedRecords,
  index: TranscriptIndex,
  messages: LiveMessage[],
): TranscriptImport {
  return {
    title: index.state.title,
    mode: index.state.mode,
    assistantId: index.state.assistantId,
    messages: messages.map(toImported),
    ...compactStateOfImport(records, messages),
  };
}

/** 消息记录的结构校验：blocks 须为「带字符串 type 的对象」数组。导入落库的
 *  blocks 列会被渲染层直接 JSON.parse 并按 type 分派——只有 blocksRaw 的
 *  保全行与形状不合法的块都不放行（判坏行） */
function hasConformingBlocks(message: MessageTranscriptRecord): boolean {
  return (
    Array.isArray(message.blocks) &&
    message.blocks.every(
      (block) =>
        typeof block === "object" &&
        block !== null &&
        !Array.isArray(block) &&
        typeof (block as { type?: unknown }).type === "string",
    )
  );
}

/** 结构不合规的消息记录行号（升序） */
function badMessageLines(records: ParsedRecords, lines: number[]): number[] {
  const bad: number[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (isMessageRecordType(record.type)) {
      const message = record as MessageTranscriptRecord;
      if (!hasConformingBlocks(message)) {
        bad.push(lines[i]);
      }
    }
  }
  return bad;
}

export function parseTranscriptImport(text: string): TranscriptImportResult {
  if (text.length > TRANSCRIPT_IMPORT_MAX_BYTES) {
    return reject("TOO_LARGE");
  }
  const { records, lines, skipped } = parseTranscriptText(text);
  const early = headErrorOf(records, skipped);
  if (early !== null) {
    return early;
  }
  const badLines = badMessageLines(records, lines);
  if (badLines.length > 0) {
    return reject("CORRUPT_LINES", badLines.join(","));
  }
  const index = buildTranscriptIndex(records);
  if (!index) {
    return reject("NOT_TRANSCRIPT");
  }
  const messages = activeMessages(records, index, lines);
  if (messages.length === 0) {
    return reject("EMPTY");
  }
  return { ok: true, value: importValueOf(records, index, messages) };
}
