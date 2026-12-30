/**
 * 会话记录追加计划（TR 批，spec 2026-12-19 §4.4 裁定 A4）——纯函数：
 * 输入「内存索引 + 库快照」，输出「待追加的有序记录 + 新索引」。
 * 八条规则见 spec §4.4；索引只存 messageId 与少量标量（不缓存正文）。
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  TRANSCRIPT_SCHEMA_VERSION,
  decodeBlocks,
  isMessageRecordType,
  type CompactBoundaryRecord,
  type CompactTrigger,
  type MessageTranscriptRecord,
  type SessionMetaRecord,
  type SessionStateChanges,
  type SessionStateRecord,
  type TranscriptEnvelope,
  type TranscriptLine,
  type TranscriptOrigin,
  type TranscriptRecord,
  type TruncateReason,
  type TruncateRecord,
} from "./records";

/** 库消息行（投影面所需列） */
export interface TranscriptMessageRow {
  id: number;
  role: string;
  blocks: string;
  modelId: number | null;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: Date | string;
}

/** 库会话行（投影面所需列） */
export interface TranscriptSessionRow {
  id: number;
  title: string;
  workspaceId: number | null;
  projectId: number | null;
  mode: string | null;
  assistantId: number | null;
  pinnedAt: Date | string | null;
  archivedAt: Date | string | null;
  createdAt: Date | string;
  summary: string | null;
  compactedUpToId: number | null;
  /** 保留窗口两端（CH11）；旧替身没有这两列 → 视为没有保留窗口 */
  compactedKeptFromId?: number | null;
  compactedKeptToId?: number | null;
}

export interface TranscriptSessionState {
  title: string;
  pinnedAt: string | null;
  archivedAt: string | null;
  mode: string | null;
  assistantId: number | null;
  projectId: number | null;
}

export interface TranscriptCompactState {
  summary: string | null;
  compactedUpToId: number | null;
  /** 保留窗口两端（原 messageId）：没有保留窗口即两个 null */
  keptFromId: number | null;
  keptToId: number | null;
}

export interface IndexedMessage {
  uuid: string;
  rev: number;
  tombstoned: boolean;
}

/** 会话记录内存索引（进程内，每会话一份） */
export interface TranscriptIndex {
  sessionId: number;
  sessionUuid: string;
  sessionCreatedAt: string;
  origin: TranscriptOrigin;
  messages: Map<number, IndexedMessage>;
  state: TranscriptSessionState;
  compact: TranscriptCompactState;
  /** 最近一次落盘后的字节大小（外部改动探测） */
  byteSize: number;
}

/** id / 时钟注入面（生产 randomUUID + 系统时钟；测试确定性） */
export interface TranscriptIdGen {
  uuid: () => string;
  now: () => string;
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? String(value) : new Date(ms).toISOString();
}

export function sessionStateOf(
  session: TranscriptSessionRow,
): TranscriptSessionState {
  return {
    title: session.title,
    pinnedAt: toIso(session.pinnedAt),
    archivedAt: toIso(session.archivedAt),
    mode: session.mode,
    assistantId: session.assistantId,
    projectId: session.projectId,
  };
}

/** 保留窗口的记录字段（CH11）：两个都非空才算有保留窗口——任一为空即没有，
 *  与模型历史读取的口径一致（两列任一为空 = 只取压缩点之后的旧行为）；没有
 *  保留窗口返回空对象，记录上不出现这两个键 */
function keptFieldsOf(
  fromId: number | null | undefined,
  toId: number | null | undefined,
): Pick<CompactBoundaryRecord, "keptFromId" | "keptToId"> {
  return fromId != null && toId != null
    ? { keptFromId: fromId, keptToId: toId }
    : {};
}

export function compactStateOf(
  session: TranscriptSessionRow,
): TranscriptCompactState {
  return {
    summary: session.summary,
    compactedUpToId: session.compactedUpToId,
    keptFromId: null,
    keptToId: null,
    ...keptFieldsOf(session.compactedKeptFromId, session.compactedKeptToId),
  };
}

type StateFields = Pick<
  TranscriptSessionRow,
  "title" | "mode" | "assistantId" | "projectId"
>;

function stateFrom(fields: StateFields): TranscriptSessionState {
  return {
    title: fields.title,
    pinnedAt: null,
    archivedAt: null,
    mode: fields.mode,
    assistantId: fields.assistantId,
    projectId: fields.projectId,
  };
}

/** 索引身份与库行不符（会话 id 被复用）——调用方据此整文件重建并全量取行 */
export function isStaleIndex(
  index: TranscriptIndex,
  session: TranscriptSessionRow,
): boolean {
  return index.sessionCreatedAt !== (toIso(session.createdAt) ?? "");
}

function cloneIndex(index: TranscriptIndex): TranscriptIndex {
  return {
    ...index,
    messages: new Map<number, IndexedMessage>(
      [...index.messages].map(([id, entry]) => [id, { ...entry }]),
    ),
    state: { ...index.state },
    compact: { ...index.compact },
  };
}

function mergeState(
  state: TranscriptSessionState,
  changes: SessionStateChanges,
): void {
  const keys = Object.keys(changes) as Array<keyof TranscriptSessionState>;
  for (const key of keys) {
    if (changes[key] !== undefined) {
      Object.assign(state, { [key]: changes[key] });
    }
  }
}

/** 回放消息行（取最高 rev；追加序保证被接受的重录必在其墓碑之后，故清墓碑） */
function replayMessage(
  index: TranscriptIndex,
  record: MessageTranscriptRecord,
): void {
  const previous = index.messages.get(record.messageId);
  if (!previous || (record.rev ?? 1) >= previous.rev) {
    index.messages.set(record.messageId, {
      uuid: record.uuid,
      rev: record.rev ?? 1,
      tombstoned: false,
    });
  }
}

/** 给一组已录消息置墓碑（未录的 id 忽略） */
function tombstoneIds(index: TranscriptIndex, ids: number[]): void {
  for (const id of ids) {
    const entry = index.messages.get(id);
    if (entry) {
      entry.tombstoned = true;
    }
  }
}

/** 单行回放进索引（消息行取最高 rev）；字面量比较收窄不掉 Unknown 行，各分支沿用 as 断言 */
function replay(index: TranscriptIndex, record: TranscriptLine): void {
  if (record.type === "truncate") {
    tombstoneIds(index, (record as TruncateRecord).deletedMessageIds);
  } else if (record.type === "session_state") {
    mergeState(index.state, (record as SessionStateRecord).changes);
  } else if (record.type === "compact_boundary") {
    const boundary = record as CompactBoundaryRecord;
    index.compact = {
      summary: boundary.summary,
      compactedUpToId: boundary.compactedUpToId,
      keptFromId: null,
      keptToId: null,
      ...keptFieldsOf(boundary.keptFromId, boundary.keptToId),
    };
  } else if (isMessageRecordType(record.type)) {
    replayMessage(index, record as MessageTranscriptRecord);
  }
}

/** 由 meta 行建初始索引（byteSize 由调用方给定） */
function indexFromMeta(
  meta: SessionMetaRecord,
  byteSize: number,
): TranscriptIndex {
  return {
    sessionId: meta.sessionId,
    sessionUuid: meta.sessionUuid,
    sessionCreatedAt: meta.sessionCreatedAt,
    origin: meta.origin,
    messages: new Map<number, IndexedMessage>(),
    state: stateFrom(meta),
    compact: {
      summary: null,
      compactedUpToId: null,
      keptFromId: null,
      keptToId: null,
    },
    byteSize,
  };
}

/**
 * 由已落盘记录重建索引（首触扫文件一次）：meta 行定身份；truncate 行置
 * 墓碑；session_state 合并；compact_boundary 取最后一条。无 meta 行返回
 * null。结构不完整的已知类型行按未知行处理（§4.5 容错）：单行回放抛错
 * 仅跳过该行，不让整次构建失败。
 */
export function buildTranscriptIndex(
  records: TranscriptLine[],
  byteSize = 0,
): TranscriptIndex | null {
  const meta = records.find(
    (record): record is SessionMetaRecord => record.type === "session_meta",
  );
  if (!meta) {
    return null;
  }
  const index = indexFromMeta(meta, byteSize);
  for (const record of records) {
    try {
      replay(index, record);
    } catch {
      // 跳过结构不完整的已知类型行（等同未知行），索引其余部分仍有效
    }
  }
  return index;
}

export interface PlanTranscriptSyncInput {
  /** null = 无文件 */
  index: TranscriptIndex | null;
  session: TranscriptSessionRow;
  cwd: string | null;
  /** 库内全部消息 id */
  messageIds: number[];
  /** 需（重）录的全行：未录、dirty、已墓碑仍在库三类（重建时须全量） */
  rows: TranscriptMessageRow[];
  dirtyIds?: number[];
  ids: TranscriptIdGen;
  appVersion: string;
  compactTrigger?: CompactTrigger;
  /** 仅无文件时生效（导入落库后的首次同步传 import） */
  origin?: TranscriptOrigin;
}

type IndexedInput = PlanTranscriptSyncInput & { index: TranscriptIndex };

export interface TranscriptSyncPlan {
  /** true = 含 meta 行，调用方整文件重写（新文件或孤儿重建） */
  rebuilt: boolean;
  records: TranscriptRecord[];
  index: TranscriptIndex;
  /** dirty 但本次未能重录的行（库行未加载）——调用方保留待办 */
  pendingDirty: number[];
}

type Identity = Pick<TranscriptIndex, "sessionId" | "sessionUuid">;

/** 记录信封（uuid / timestamp 经注入面生成）；投影器的事件行共用同一形状 */
export function envelopeOf(
  index: Pick<TranscriptIndex, "sessionId" | "sessionUuid">,
  ids: TranscriptIdGen,
): TranscriptEnvelope {
  return {
    uuid: ids.uuid(),
    timestamp: ids.now(),
    sessionId: index.sessionId,
    sessionUuid: index.sessionUuid,
  };
}

function messageRecord(
  row: TranscriptMessageRow,
  index: Identity,
  previous: IndexedMessage | undefined,
  ids: TranscriptIdGen,
): MessageTranscriptRecord {
  const rev = (previous?.rev ?? 0) + 1;
  return {
    type: isMessageRecordType(row.role) ? row.role : "system",
    ...envelopeOf(index, ids),
    messageId: row.id,
    ...decodeBlocks(row.blocks),
    modelId: row.modelId,
    assistantId: row.assistantId,
    error: row.error,
    durationMs: row.durationMs,
    createdAt: toIso(row.createdAt) ?? ids.now(),
    ...(previous ? { rev, supersedes: previous.uuid } : {}),
  };
}

/**
 * origin 口径：孤儿重建「回到规则 1」——import 身份保留，其余按规则 1；
 * 非孤儿显式 input.origin 优先。规则 1 的「历史」= 库内不止触发回合的那条
 * 消息：交互首回合首建时，触发回合的用户消息先于同步落库（sendRound 先
 * appendMessage），单条不算历史——记 new。
 */
function originOf(
  input: PlanTranscriptSyncInput,
  stale: boolean,
): TranscriptOrigin {
  if (stale && input.index?.origin === "import") {
    return "import";
  }
  const fallback = input.messageIds.length > 1 ? "backfill" : "new";
  return stale ? fallback : (input.origin ?? fallback);
}

function metaRecord(
  input: PlanTranscriptSyncInput,
  origin: TranscriptOrigin,
  sessionCreatedAt: string,
): SessionMetaRecord {
  const { ids, session } = input;
  const sessionUuid = ids.uuid();
  return {
    type: "session_meta",
    ...envelopeOf({ sessionId: session.id, sessionUuid }, ids),
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    title: session.title,
    workspaceId: session.workspaceId,
    cwd: input.cwd,
    mode: session.mode,
    assistantId: session.assistantId,
    projectId: session.projectId,
    sessionCreatedAt,
    appVersion: input.appVersion,
    origin,
  };
}

/** 规则 1 + 2：新文件或孤儿重建——meta 行 + 全量消息与状态行 */
function planRebuild(
  input: PlanTranscriptSyncInput,
  stale: boolean,
): TranscriptSyncPlan {
  const meta = metaRecord(
    input,
    originOf(input, stale),
    toIso(input.session.createdAt) ?? "",
  );
  const index = indexFromMeta(meta, 0);
  const records: TranscriptRecord[] = [meta];
  planMissing(input, index, records);
  planSessionState(input, index, records);
  planCompact(input, index, records);
  return { rebuilt: true, records, index, pendingDirty: [] };
}

/** 规则 3 + 4 的重录目标：已录、仍在库、且 dirty 或已墓碑 */
function rerecordTargets(
  index: TranscriptIndex,
  inDb: Set<number>,
  dirty: Set<number>,
): number[] {
  return [...index.messages.keys()].filter((id) => {
    const entry = index.messages.get(id);
    return (
      entry !== undefined && inDb.has(id) && (dirty.has(id) || entry.tombstoned)
    );
  });
}

/** 重录一行：追加记录并把索引项置为新 rev / 未墓碑 */
function rerecordMessage(
  row: TranscriptMessageRow,
  index: TranscriptIndex,
  previous: IndexedMessage | undefined,
  ids: TranscriptIdGen,
  records: TranscriptRecord[],
): void {
  const record = messageRecord(row, index, previous, ids);
  records.push(record);
  index.messages.set(row.id, {
    uuid: record.uuid,
    rev: record.rev ?? 1,
    tombstoned: false,
  });
}

/** 规则 3 + 4：dirty 或已墓碑但仍在库的行重录；返回未能重录的 dirty 行 */
function planRerecords(
  input: IndexedInput,
  index: TranscriptIndex,
  inDb: Set<number>,
  records: TranscriptRecord[],
): number[] {
  const dirty = new Set(input.dirtyIds ?? []);
  const rowById = new Map<number, TranscriptMessageRow>(
    input.rows.map((row) => [row.id, row]),
  );
  const pending: number[] = [];
  for (const id of rerecordTargets(index, inDb, dirty)) {
    const row = rowById.get(id);
    if (row) {
      rerecordMessage(row, index, index.messages.get(id), input.ids, records);
    } else if (dirty.has(id)) {
      pending.push(id);
    }
  }
  return pending;
}

/** 规则 5：未墓碑但已不在库的行 → truncate(reconcile) */
function planTombstones(
  index: TranscriptIndex,
  inDb: Set<number>,
  ids: TranscriptIdGen,
  records: TranscriptRecord[],
): void {
  const vanished = [...index.messages.entries()]
    .filter(([id, entry]) => !entry.tombstoned && !inDb.has(id))
    .map(([id]) => id)
    .sort((a, b) => a - b);
  if (vanished.length === 0) {
    return;
  }
  records.push({
    type: "truncate",
    reason: "reconcile",
    keepUpToMessageId: null,
    deletedMessageIds: vanished,
    ...envelopeOf(index, ids),
  });
  tombstoneIds(index, vanished);
}

/** 规则 6：库内未记录的行追加消息记录（重建路径即全量） */
function planMissing(
  input: PlanTranscriptSyncInput,
  index: TranscriptIndex,
  records: TranscriptRecord[],
): void {
  const rows = [...input.rows].sort((a, b) => a.id - b.id);
  for (const row of rows) {
    if (index.messages.has(row.id)) {
      continue;
    }
    const record = messageRecord(row, index, undefined, input.ids);
    records.push(record);
    index.messages.set(row.id, {
      uuid: record.uuid,
      rev: 1,
      tombstoned: false,
    });
  }
}

/** 规则 7：会话态差分（只带变化字段） */
function planSessionState(
  input: PlanTranscriptSyncInput,
  index: TranscriptIndex,
  records: TranscriptRecord[],
): void {
  const next = sessionStateOf(input.session);
  const changes: SessionStateChanges = {};
  const keys = Object.keys(next) as Array<keyof TranscriptSessionState>;
  for (const key of keys) {
    if (index.state[key] !== next[key]) {
      Object.assign(changes, { [key]: next[key] });
    }
  }
  if (Object.keys(changes).length === 0) {
    return;
  }
  const record: SessionStateRecord = {
    type: "session_state",
    changes,
    ...envelopeOf(index, input.ids),
  };
  records.push(record);
  index.state = next;
}

/** 压缩态四字段逐一相等：摘要 / 压缩点 / 保留窗口两端（窗口写入、改变、
 *  清除都算变化） */
function sameCompact(
  a: TranscriptCompactState,
  b: TranscriptCompactState,
): boolean {
  return (
    a.summary === b.summary &&
    a.compactedUpToId === b.compactedUpToId &&
    a.keptFromId === b.keptFromId &&
    a.keptToId === b.keptToId
  );
}

/** 规则 8：压缩态差分（显式路径带 trigger，对账补 reconcile）；保留窗口存在
 *  才带 keptFromId / keptToId 两个字段 */
function planCompact(
  input: PlanTranscriptSyncInput,
  index: TranscriptIndex,
  records: TranscriptRecord[],
): void {
  const next = compactStateOf(input.session);
  if (sameCompact(next, index.compact)) {
    return;
  }
  records.push({
    type: "compact_boundary",
    trigger: input.compactTrigger ?? "reconcile",
    summary: next.summary,
    compactedUpToId: next.compactedUpToId,
    ...keptFieldsOf(next.keptFromId, next.keptToId),
    ...envelopeOf(index, input.ids),
  });
  index.compact = next;
}

/**
 * 追加计划（spec §4.4 八条规则）。rebuilt=true 时 records[0] 为 meta 行、
 * 其余为全量消息与状态行，调用方整文件重写。
 */
export function planTranscriptSync(
  input: PlanTranscriptSyncInput,
): TranscriptSyncPlan {
  const stale =
    input.index !== null && isStaleIndex(input.index, input.session);
  if (input.index === null || stale) {
    return planRebuild(input, stale);
  }
  const index = cloneIndex(input.index);
  const inDb = new Set(input.messageIds);
  const records: TranscriptRecord[] = [];
  const pendingDirty = planRerecords({ ...input, index }, index, inDb, records);
  planTombstones(index, inDb, input.ids, records);
  planMissing(input, index, records);
  planSessionState(input, index, records);
  planCompact(input, index, records);
  return { rebuilt: false, records, index, pendingDirty };
}

export interface ExplicitTruncateInput {
  reason: Exclude<TruncateReason, "reconcile">;
  keepUpToMessageId: number | null;
  deletedMessageIds: number[];
  ids: TranscriptIdGen;
}

/** 入参删除项中已录且未墓碑的行（墓碑只标这些） */
function recordedAlive(index: TranscriptIndex, ids: number[]): number[] {
  return ids
    .filter((id) => {
      const entry = index.messages.get(id);
      return entry !== undefined && !entry.tombstoned;
    })
    .sort((a, b) => a - b);
}

/** 删尾留痕（显式路径）：墓碑只标已录且未墓碑的行；入参索引不动 */
export function planExplicitTruncate(
  index: TranscriptIndex,
  input: ExplicitTruncateInput,
): { record: TruncateRecord; index: TranscriptIndex } {
  const next = cloneIndex(index);
  const recorded = recordedAlive(next, input.deletedMessageIds);
  tombstoneIds(next, recorded);
  return {
    record: {
      type: "truncate",
      reason: input.reason,
      keepUpToMessageId: input.keepUpToMessageId,
      deletedMessageIds: recorded,
      ...envelopeOf(next, input.ids),
    },
    index: next,
  };
}
