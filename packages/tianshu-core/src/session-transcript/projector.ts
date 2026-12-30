/**
 * 会话记录投影器（TR 批，spec 2026-12-19 §4.4 / §4.5）——宿主无关：
 * 「库为真源 + append-only 投影 + 留痕」的单份实现，桌面与无头端共用。
 * - sync：幂等（索引缓存 + 库快照 → 追加计划 → 串行落盘）；touch 仅文件
 *   已在才追加（自动化会话与存量会话不主动建文件）
 * - 每会话一条 promise 尾链串行（同步 / 事件 / 删除不交错）
 * - 事件行以同步结果把关：sync 无可用路径（关闭 / 会话不在 / 失败）即丢弃
 * - 索引只存 messageId 与标量，LRU 上限可配（缺省 200）；文件大小变化即重扫
 * - 全部公有方法永不拒绝：失败吞错并按会话限频告警
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import { randomUUID } from "node:crypto";
import {
  createTranscriptFileStore,
  type TranscriptFileStore,
} from "./file-store";
import { createTailQueue } from "./tail-queue";
import {
  buildTranscriptIndex,
  envelopeOf,
  isStaleIndex,
  planExplicitTruncate,
  planTranscriptSync,
  type TranscriptIdGen,
  type TranscriptIndex,
  type TranscriptMessageRow,
  type TranscriptSessionRow,
  type TranscriptSyncPlan,
} from "./sync-plan";
import {
  encodeRecord,
  parseTranscriptText,
  truncateErrorMessage,
  type CompactTrigger,
  type TranscriptEventInput,
  type TranscriptOrigin,
  type TranscriptRecord,
  type TranscriptTurnEndInput,
  type TranscriptTurnHooks,
  type TranscriptTurnStartInput,
  type TruncateReason,
} from "./records";

export const TRANSCRIPT_SESSION_SELECT = {
  id: true,
  title: true,
  workspaceId: true,
  projectId: true,
  mode: true,
  assistantId: true,
  pinnedAt: true,
  archivedAt: true,
  createdAt: true,
  summary: true,
  compactedUpToId: true,
  compactedKeptFromId: true,
  compactedKeptToId: true,
} as const;

/** 投影面所需消息列（TranscriptMessageRow 八列）——宿主把 Prisma findMany 的
 *  select 钉到它：message 表日后加列不读放大，无关列不进记录面 */
export const TRANSCRIPT_MESSAGE_SELECT = {
  id: true,
  role: true,
  blocks: true,
  modelId: true,
  assistantId: true,
  error: true,
  durationMs: true,
  createdAt: true,
} as const;

/** 投影器的库访问面（宿主把 Prisma 委托按形传入；两端共用同一实现） */
export interface TranscriptDb {
  session: {
    findUnique(args: {
      where: { id: number };
      select: typeof TRANSCRIPT_SESSION_SELECT;
    }): Promise<unknown>;
    findMany(args: {
      where: { id: { in: number[] } };
      select: { id: true };
    }): Promise<unknown>;
  };
  message: {
    findMany(args: {
      where: { sessionId: number; id: { in: number[] } };
      orderBy: { id: "asc" };
      /** 宿主按 TRANSCRIPT_MESSAGE_SELECT 钉列（替身库可不传） */
      select?: typeof TRANSCRIPT_MESSAGE_SELECT;
    }): Promise<unknown>;
    findIds(args: { where: { sessionId: number } }): Promise<unknown>;
  };
}

export interface TranscriptProjectorDeps {
  db: TranscriptDb;
  /** 记录目录（绝对路径） */
  dir: string;
  appVersion: () => string;
  /** 记录开关（宿主读设置项） */
  isEnabled: () => Promise<boolean>;
  /** 会话工作空间绑定目录（meta.cwd；仅重建文件时取用） */
  sessionCwd: (workspaceId: number | null) => Promise<string | null>;
  warn?: (message: string, error: unknown) => void;
  /** 时钟注入（测试确定性）；缺省系统时钟 */
  now?: () => Date;
  /** id / 时钟注入面（计划行与事件行统一取 uuid / timestamp）；缺省 randomUUID + 时钟 */
  ids?: TranscriptIdGen;
  /** 索引缓存上限（测试可控触发 LRU 淘汰）；缺省 200 */
  maxTrackedSessions?: number;
}

export type CompactRecordTrigger = Exclude<CompactTrigger, "reconcile">;
export type TruncateRecordReason = Exclude<TruncateReason, "reconcile">;

export interface SyncOptions {
  compactTrigger?: CompactTrigger;
  origin?: TranscriptOrigin;
}

export interface TruncateInput {
  reason: TruncateRecordReason;
  keepUpToMessageId: number | null;
  deletedMessageIds: readonly number[];
  /** 同一次操作里被就地改写的库行（编辑重发）：以 rev+1 重录 */
  rewrittenMessageId?: number;
  /** 同一次操作里压缩态被清（删尾清摘要） */
  compactTrigger?: CompactRecordTrigger;
}

const MAX_TRACKED_SESSIONS = 200;
const WARN_INTERVAL_MS = 60_000;
const SWEEP_CHUNK = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 按 id 集取行的单次查询上限：留在 SQLite 绑定变量上限（旧版 999）之下——
 *  超长会话全量重建时 id 集可达数万 */
const ROW_QUERY_CHUNK = 900;

interface OpenTurn {
  turnKey: string;
  startedAt: number;
}

/** 同步前事实：索引 / 库内全量 id / dirty / 需（重）录行 / 是否重建 */
interface SyncFacts {
  rebuilding: boolean;
  index: TranscriptIndex | null;
  messageIds: number[];
  dirty: Set<number> | undefined;
  rows: TranscriptMessageRow[];
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** 库行归一（替身库 / 部分列缺席时安全降级） */
function asSessionRow(row: unknown): TranscriptSessionRow | null {
  if (typeof row !== "object" || row === null) {
    return null;
  }
  const record = row as Record<string, unknown>;
  if (typeof record.id !== "number") {
    return null;
  }
  return {
    id: record.id,
    title: stringOrNull(record.title) ?? "",
    workspaceId: numberOrNull(record.workspaceId),
    projectId: numberOrNull(record.projectId),
    mode: stringOrNull(record.mode),
    assistantId: numberOrNull(record.assistantId),
    pinnedAt: (record.pinnedAt ?? null) as Date | string | null,
    archivedAt: (record.archivedAt ?? null) as Date | string | null,
    createdAt: (record.createdAt ?? new Date(0)) as Date | string,
    summary: stringOrNull(record.summary),
    compactedUpToId: numberOrNull(record.compactedUpToId),
    compactedKeptFromId: numberOrNull(record.compactedKeptFromId),
    compactedKeptToId: numberOrNull(record.compactedKeptToId),
  };
}

function asMessageRow(row: unknown): TranscriptMessageRow | null {
  if (typeof row !== "object" || row === null) {
    return null;
  }
  const record = row as Record<string, unknown>;
  if (typeof record.id !== "number" || typeof record.blocks !== "string") {
    return null;
  }
  return {
    id: record.id,
    role: stringOrNull(record.role) ?? "system",
    blocks: record.blocks,
    modelId: numberOrNull(record.modelId),
    assistantId: numberOrNull(record.assistantId),
    error: stringOrNull(record.error),
    durationMs: numberOrNull(record.durationMs),
    createdAt: (record.createdAt ?? new Date(0)) as Date | string,
  };
}

export class SessionTranscriptProjector implements TranscriptTurnHooks {
  private readonly deps: TranscriptProjectorDeps;
  private readonly store: TranscriptFileStore;
  private readonly queue = createTailQueue();
  private readonly clock: () => Date;
  private readonly maxTracked: number;
  private readonly indices = new Map<number, TranscriptIndex>();
  private readonly dirty = new Map<number, Set<number>>();
  private readonly warnAt = new Map<number, number>();
  private readonly openTurns = new Map<number, OpenTurn>();

  constructor(deps: TranscriptProjectorDeps) {
    this.deps = deps;
    this.store = createTranscriptFileStore(deps.dir);
    this.clock = deps.now ?? (() => new Date());
    this.maxTracked = deps.maxTrackedSessions ?? MAX_TRACKED_SESSIONS;
  }

  pathOf(sessionId: number): string {
    return this.store.pathOf(sessionId);
  }

  /** 幂等同步（文件不在则建）；返回记录文件绝对路径，关闭 / 会话不存在 / 失败返回 null */
  sync(sessionId: number, opts: SyncOptions = {}): Promise<string | null> {
    return this.queue.enqueue(sessionId, () =>
      this.syncUnlocked(sessionId, opts),
    );
  }

  /** 文件已在才追加（消息落库触发点：自动化会话与存量会话不主动建文件） */
  touch(sessionId: number): Promise<void> {
    return this.queue.enqueue(sessionId, () => this.touchUnlocked(sessionId));
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    return this.queue.enqueue(sessionId, () =>
      this.truncateUnlocked(sessionId, input),
    );
  }

  /**
   * 标脏（纯内存）：经该会话尾链入队、只改 dirty 表，不触碰文件层与
   * 目录，永不拒绝——宿主在开关关闭期间记下的改写待办在重开后由此
   * 补登记，其后的同步按规则 3 以 rev+1 重录
   */
  markDirty(sessionId: number, messageIds: readonly number[]): Promise<void> {
    return this.queue.enqueue(sessionId, async () => {
      if (messageIds.length === 0) {
        return;
      }
      const dirty = this.dirtyFor(sessionId);
      for (const id of messageIds) {
        dirty.add(id);
      }
    });
  }

  /** 追加型事件（成员派发 / hook 运行）：先同步再追加，保证文件与信封在位 */
  appendEvent(sessionId: number, event: TranscriptEventInput): Promise<void> {
    return this.queue.enqueue(sessionId, () =>
      this.appendEventUnlocked(sessionId, event),
    );
  }

  /** 回合起点：await 同步后追加 turn_start，并登记为该会话的未收尾回合 */
  turnStart(sessionId: number, input: TranscriptTurnStartInput): Promise<void> {
    return this.queue.enqueue(sessionId, async () => {
      this.openTurns.set(sessionId, {
        turnKey: input.turnKey,
        startedAt: this.clock().getTime(),
      });
      await this.appendEventUnlocked(sessionId, {
        ...input,
        type: "turn_start",
      });
    });
  }

  turnEnd(
    sessionId: number,
    input: TranscriptTurnEndInput & { turnKey: string },
  ): Promise<void> {
    return this.queue.enqueue(sessionId, async () => {
      this.openTurns.delete(sessionId);
      await this.appendEventUnlocked(sessionId, {
        ...input,
        type: "turn_end",
      });
    });
  }

  /** 编排器收尾面之外的异常逃逸（预检段抛错）：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.queue.enqueue(sessionId, async () => {
      const open = this.openTurns.get(sessionId);
      if (!open) {
        return;
      }
      this.openTurns.delete(sessionId);
      await this.appendEventUnlocked(sessionId, {
        type: "turn_end",
        turnKey: open.turnKey,
        status: "interrupted",
        durationMs: this.clock().getTime() - open.startedAt,
        ...(errorMessage
          ? { errorMessage: truncateErrorMessage(errorMessage) }
          : {}),
      });
    });
  }

  /** 删会话即删文件并弃内存态（best-effort）；与其他记录操作同链串行 */
  async remove(sessionIds: readonly number[]): Promise<void> {
    await Promise.all(
      sessionIds.map((sessionId) =>
        this.queue.enqueue(sessionId, () => this.removeUnlocked(sessionId)),
      ),
    );
  }

  /** 删除库里已不存在的会话的记录文件；返回删除数（分块失败保留已删数并告警） */
  async sweepOrphans(): Promise<number> {
    try {
      return await this.sweepChunks(await this.store.listSessionIds());
    } catch (error) {
      this.warn(0, "会话记录孤儿清扫失败", error);
      return 0;
    }
  }

  /** 按龄清理（RM 批，spec 2026-12-22 §4.2）：最后写入早于 retentionDays 天前的
   *  记录文件经该会话尾链删除；返回删除数。清理非写入，不受开关约束；
   *  坏参数（非整数 / 小于 1）返回 0——宁可不删 */
  async sweepExpired(retentionDays: number): Promise<number> {
    if (!Number.isInteger(retentionDays) || retentionDays < 1) {
      return 0;
    }
    const cutoff = this.clock().getTime() - retentionDays * DAY_MS;
    let candidates: number[];
    try {
      candidates = await this.listExpired(cutoff);
    } catch (error) {
      this.warn(0, "会话记录过期清扫失败", error);
      return 0;
    }
    return this.removeCandidates(candidates, cutoff);
  }

  /** 逐候选经该会话尾链删除（单个失败只告警不中断）；返回实际删除数 */
  private async removeCandidates(
    candidates: number[],
    cutoff: number,
  ): Promise<number> {
    let removed = 0;
    for (const sessionId of candidates) {
      try {
        const gone = await this.queue.enqueue(sessionId, () =>
          this.removeExpiredUnlocked(sessionId, cutoff),
        );
        removed += gone ? 1 : 0;
      } catch (error) {
        this.warn(sessionId, "会话记录过期文件删除失败", error);
      }
    }
    return removed;
  }

  /** 初筛：逐文件取 mtime，早于 cutoff 的为候选（单个 stat 失败只告警跳过） */
  private async listExpired(cutoff: number): Promise<number[]> {
    const ids = await this.store.listSessionIds();
    const expired: number[] = [];
    for (const sessionId of ids) {
      try {
        const modifiedAt = await this.store.modifiedAt(sessionId);
        if (modifiedAt >= 0 && modifiedAt < cutoff) {
          expired.push(sessionId);
        }
      } catch (error) {
        this.warn(sessionId, "会话记录文件时间读取失败", error);
      }
    }
    return expired;
  }

  /** 尾链内复核：未收尾回合让位；初筛后被写过（mtime 已不早于 cutoff）或文件
   *  已不在即跳过——返回文件是否确已删除 */
  private async removeExpiredUnlocked(
    sessionId: number,
    cutoff: number,
  ): Promise<boolean> {
    if (this.openTurns.has(sessionId)) {
      return false;
    }
    const modifiedAt = await this.store.modifiedAt(sessionId);
    if (modifiedAt < 0 || modifiedAt >= cutoff) {
      return false;
    }
    return this.removeUnlocked(sessionId);
  }

  /** 删文件并弃全部内存态；返回文件是否确已删除（失败不计入清扫数） */
  private async removeUnlocked(sessionId: number): Promise<boolean> {
    this.indices.delete(sessionId);
    this.dirty.delete(sessionId);
    this.openTurns.delete(sessionId);
    this.warnAt.delete(sessionId);
    try {
      return await this.store.remove(sessionId);
    } catch (error) {
      this.warn(sessionId, "会话记录文件删除失败", error);
      return false;
    }
  }

  private async sweepChunks(ids: number[]): Promise<number> {
    let removed = 0;
    for (let i = 0; i < ids.length; i += SWEEP_CHUNK) {
      try {
        removed += await this.sweepChunk(ids.slice(i, i + SWEEP_CHUNK));
      } catch (error) {
        this.warn(0, "会话记录孤儿清扫失败", error);
      }
    }
    return removed;
  }

  /** 单块清扫：查库存活集，孤儿经该会话尾链删除，按实际删除计数 */
  private async sweepChunk(ids: number[]): Promise<number> {
    const rows = (await this.deps.db.session.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    })) as Array<{ id?: unknown }>;
    const alive = new Set(
      rows
        .map((row) => row?.id)
        .filter((id): id is number => typeof id === "number"),
    );
    return this.removeOrphans(ids.filter((id) => !alive.has(id)));
  }

  private async removeOrphans(orphans: number[]): Promise<number> {
    let removed = 0;
    for (const id of orphans) {
      const gone = await this.queue.enqueue(id, () => this.removeUnlocked(id));
      removed += gone ? 1 : 0;
    }
    return removed;
  }

  /** 以实探文件为准：文件不在（ENOENT）即弃缓存索引返回，绝不重建 */
  private async touchUnlocked(sessionId: number): Promise<void> {
    try {
      if (!(await this.enabled())) {
        return;
      }
      const size = await this.store.sizeOf(sessionId);
      if (size < 0) {
        this.indices.delete(sessionId);
        return;
      }
      await this.syncUnlocked(sessionId, {});
    } catch (error) {
      this.warn(sessionId, "会话记录 touch 失败", error);
    }
  }

  private async enabled(): Promise<boolean> {
    return this.deps.isEnabled().catch(() => false);
  }

  /** id / 时钟注入面：deps.ids 优先（测试确定性），缺省 randomUUID + 时钟 */
  private idGen(): TranscriptIdGen {
    return (
      this.deps.ids ?? {
        uuid: randomUUID,
        now: () => this.clock().toISOString(),
      }
    );
  }

  /** 按会话限频告警（60 秒一次）；宿主 logger 自身抛错不得外溢 */
  private warn(sessionId: number, message: string, error: unknown): void {
    const now = this.clock().getTime();
    if (now - (this.warnAt.get(sessionId) ?? 0) < WARN_INTERVAL_MS) {
      return;
    }
    this.warnAt.set(sessionId, now);
    try {
      this.deps.warn?.(`[transcript] session ${sessionId} ${message}`, error);
    } catch {
      // 宿主 logger 抛错不影响「永不拒绝」
    }
  }

  private dirtyFor(sessionId: number): Set<number> {
    let set = this.dirty.get(sessionId);
    if (!set) {
      set = new Set<number>();
      this.dirty.set(sessionId, set);
    }
    return set;
  }

  /** 索引入缓存（LRU：重插即置顶，超上限淘汰最旧；dirty 不随淘汰丢弃） */
  private track(sessionId: number, index: TranscriptIndex): void {
    this.indices.delete(sessionId);
    this.indices.set(sessionId, index);
    while (this.indices.size > this.maxTracked) {
      const oldest = this.indices.keys().next();
      if (oldest.done) {
        break;
      }
      this.indices.delete(oldest.value);
    }
  }

  /** 取索引：命中缓存且文件大小未变即用；否则扫文件重建（无文件 → null） */
  private async loadIndex(sessionId: number): Promise<TranscriptIndex | null> {
    const size = await this.store.sizeOf(sessionId);
    const cached = this.indices.get(sessionId);
    if (cached && cached.byteSize === size) {
      this.track(sessionId, cached);
      return cached;
    }
    if (size < 0) {
      this.indices.delete(sessionId);
      return null;
    }
    const text = await this.store.readText(sessionId);
    const index = text
      ? buildTranscriptIndex(parseTranscriptText(text.text).records, text.size)
      : null;
    if (index) {
      this.track(sessionId, index);
    } else {
      this.indices.delete(sessionId);
    }
    return index;
  }

  private async loadSession(
    sessionId: number,
  ): Promise<TranscriptSessionRow | null> {
    return asSessionRow(
      await this.deps.db.session.findUnique({
        where: { id: sessionId },
        select: TRANSCRIPT_SESSION_SELECT,
      }),
    );
  }

  private async loadMessageIds(sessionId: number): Promise<number[]> {
    const rows = (await this.deps.db.message.findIds({
      where: { sessionId },
    })) as Array<{ id?: unknown }>;
    return rows
      .map((row) => row?.id)
      .filter((id): id is number => typeof id === "number");
  }

  /** 需（重）录的全行：重建时全量，否则仅未录 / dirty / 已墓碑仍在库三类 */
  private async loadRows(
    sessionId: number,
    messageIds: number[],
    index: TranscriptIndex | null,
    dirty: Set<number> | undefined,
    rebuilding: boolean,
  ): Promise<TranscriptMessageRow[]> {
    if (rebuilding || index === null) {
      return this.findRows(sessionId, messageIds);
    }
    const wanted = messageIds.filter((id) => {
      const entry = index.messages.get(id);
      return entry === undefined || entry.tombstoned || dirty?.has(id) === true;
    });
    return this.findRows(sessionId, wanted);
  }

  /** 按 id 集取库行并归一（空集短路，不发查询）。id 集先升序再分块查询后
   *  拼接：单条 `id IN (…)` 受 SQLite 绑定变量上限约束，约 3.2 万条消息起
   *  失败；分块后每块按 id 升序返回，块间按起始 id 升序，整体仍升序 */
  private async findRows(
    sessionId: number,
    ids: number[],
  ): Promise<TranscriptMessageRow[]> {
    if (ids.length === 0) {
      return [];
    }
    const sorted = [...ids].sort((a, b) => a - b);
    const rows: unknown[] = [];
    for (let i = 0; i < sorted.length; i += ROW_QUERY_CHUNK) {
      rows.push(
        ...((await this.deps.db.message.findMany({
          where: {
            sessionId,
            id: { in: sorted.slice(i, i + ROW_QUERY_CHUNK) },
          },
          orderBy: { id: "asc" },
        })) as unknown[]),
      );
    }
    return rows
      .map(asMessageRow)
      .filter((row): row is TranscriptMessageRow => row !== null);
  }

  /** 同步前事实收集：索引 / 全量 id / dirty / 需（重）录行 / 是否重建 */
  private async loadSyncFacts(
    sessionId: number,
    session: TranscriptSessionRow,
  ): Promise<SyncFacts> {
    const index = await this.loadIndex(sessionId);
    const rebuilding = index === null || isStaleIndex(index, session);
    const messageIds = await this.loadMessageIds(sessionId);
    const dirty = this.dirty.get(sessionId);
    const rows = await this.loadRows(
      sessionId,
      messageIds,
      index,
      dirty,
      rebuilding,
    );
    return { rebuilding, index, messageIds, dirty, rows };
  }

  private async buildPlan(
    sessionId: number,
    session: TranscriptSessionRow,
    opts: SyncOptions,
  ): Promise<TranscriptSyncPlan> {
    const facts = await this.loadSyncFacts(sessionId, session);
    return planTranscriptSync({
      index: facts.index,
      session,
      cwd: facts.rebuilding
        ? await this.deps.sessionCwd(session.workspaceId)
        : null,
      messageIds: facts.messageIds,
      rows: facts.rows,
      dirtyIds: facts.dirty ? [...facts.dirty] : [],
      ids: this.idGen(),
      appVersion: this.deps.appVersion(),
      compactTrigger: opts.compactTrigger,
      origin: opts.origin,
    });
  }

  /** 落盘并提交索引——写成功才更新内存态（写失败下次同步自愈） */
  private async commitPlan(
    sessionId: number,
    plan: TranscriptSyncPlan,
  ): Promise<void> {
    let size = plan.index.byteSize;
    if (plan.records.length > 0) {
      const lines = plan.records.map(encodeRecord).join("");
      size = plan.rebuilt
        ? await this.store.writeAll(sessionId, lines)
        : await this.store.append(sessionId, [lines]);
    }
    plan.index.byteSize = size;
    this.track(sessionId, plan.index);
    this.dirty.delete(sessionId);
    for (const id of plan.pendingDirty) {
      this.dirtyFor(sessionId).add(id);
    }
  }

  private async syncUnlocked(
    sessionId: number,
    opts: SyncOptions,
  ): Promise<string | null> {
    try {
      if (!(await this.enabled())) {
        return null;
      }
      const session = await this.loadSession(sessionId);
      if (!session) {
        return null;
      }
      await this.commitPlan(
        sessionId,
        await this.buildPlan(sessionId, session, opts),
      );
      return this.store.pathOf(sessionId);
    } catch (error) {
      this.warn(sessionId, "会话记录同步失败", error);
      return null;
    }
  }

  /** 先落显式墓碑行（写成功才提交索引）：其后的同步不再对这些行做对账 */
  private async writeTombstones(
    sessionId: number,
    index: TranscriptIndex,
    input: TruncateInput,
  ): Promise<void> {
    const plan = planExplicitTruncate(index, {
      reason: input.reason,
      keepUpToMessageId: input.keepUpToMessageId,
      deletedMessageIds: [...input.deletedMessageIds],
      ids: this.idGen(),
    });
    if (plan.record.deletedMessageIds.length === 0) {
      return;
    }
    try {
      plan.index.byteSize = await this.store.append(sessionId, [
        encodeRecord(plan.record),
      ]);
      this.track(sessionId, plan.index);
    } catch (error) {
      this.warn(sessionId, "删尾墓碑写入失败", error);
    }
  }

  /** 删尾留痕：改写待办先登记（纯内存，关态同样登记——重开后同步可重录）；
   *  其后受开关约束：显式墓碑行（写成功才提交索引）→ 同步重录改写行 */
  private async truncateUnlocked(
    sessionId: number,
    input: TruncateInput,
  ): Promise<void> {
    try {
      if (input.rewrittenMessageId !== undefined) {
        this.dirtyFor(sessionId).add(input.rewrittenMessageId);
      }
      if (!(await this.enabled())) {
        return;
      }
      const index = await this.loadIndex(sessionId);
      if (index) {
        await this.writeTombstones(sessionId, index, input);
      }
      // 无文件且无改写：不为一次删尾单独建文件
      if (index || input.rewrittenMessageId !== undefined) {
        await this.syncUnlocked(sessionId, {
          compactTrigger: input.compactTrigger,
        });
      }
    } catch (error) {
      this.warn(sessionId, "删尾留痕失败", error);
    }
  }

  /** 事件行以同步结果把关：无可用路径（关闭 / 会话不在 / 失败）即丢弃 */
  private async appendEventUnlocked(
    sessionId: number,
    event: TranscriptEventInput,
  ): Promise<void> {
    try {
      const file = await this.syncUnlocked(sessionId, {});
      if (!file) {
        return;
      }
      const index = this.indices.get(sessionId);
      if (!index) {
        return;
      }
      const record = {
        ...event,
        ...envelopeOf(index, this.idGen()),
      } as TranscriptRecord;
      index.byteSize = await this.store.append(sessionId, [
        encodeRecord(record),
      ]);
    } catch (error) {
      this.warn(sessionId, "会话记录事件追加失败", error);
    }
  }
}
