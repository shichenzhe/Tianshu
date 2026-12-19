/**
 * 会话记录投影器（TR 批，spec 2026-12-19 §4.4 / §4.5）——宿主无关：
 * 「库为真源 + append-only 投影 + 留痕」的单份实现，桌面与无头端共用。
 * - sync：幂等（索引缓存 + 库快照 → 追加计划 → 串行落盘）；touch 仅文件
 *   已在才追加（自动化会话与存量会话不主动建文件）
 * - 每会话一条 promise 尾链串行（同步 / 事件 / 删除不交错）
 * - 索引只存 messageId 与标量，LRU 上限 200 个会话；文件大小变化即重扫
 * - 全部公有方法永不拒绝：失败吞错并按会话限频告警
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import { randomUUID } from "node:crypto";
import {
  createTranscriptFileStore,
  type TranscriptFileStore,
} from "./file-store";
import {
  buildTranscriptIndex,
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
const TEXT_LIMIT = 2000;

interface OpenTurn {
  turnKey: string;
  startedAt: number;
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
  private readonly clock: () => Date;
  private readonly indices = new Map<number, TranscriptIndex>();
  private readonly dirty = new Map<number, Set<number>>();
  private readonly tails = new Map<number, Promise<unknown>>();
  private readonly warnAt = new Map<number, number>();
  private readonly openTurns = new Map<number, OpenTurn>();

  constructor(deps: TranscriptProjectorDeps) {
    this.deps = deps;
    this.store = createTranscriptFileStore(deps.dir);
    this.clock = deps.now ?? (() => new Date());
  }

  pathOf(sessionId: number): string {
    return this.store.pathOf(sessionId);
  }

  /** 幂等同步（文件不在则建）；返回记录文件绝对路径，关闭 / 会话不存在 / 失败返回 null */
  sync(sessionId: number, opts: SyncOptions = {}): Promise<string | null> {
    return this.enqueue(sessionId, () => this.syncUnlocked(sessionId, opts));
  }

  /** 文件已在才追加（消息落库触发点：自动化会话与存量会话不主动建文件） */
  touch(sessionId: number): Promise<void> {
    return this.enqueue(sessionId, async () => {
      if (!(await this.enabled())) {
        return;
      }
      const cached = this.indices.get(sessionId);
      const size = await this.store.sizeOf(sessionId).catch(() => -1);
      if (!cached && size < 0) {
        return;
      }
      await this.syncUnlocked(sessionId, {});
    });
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    return this.enqueue(sessionId, () =>
      this.truncateUnlocked(sessionId, input),
    );
  }

  /** 追加型事件（成员派发 / hook 运行）：先同步再追加，保证文件与信封在位 */
  appendEvent(sessionId: number, event: TranscriptEventInput): Promise<void> {
    return this.enqueue(sessionId, () =>
      this.appendEventUnlocked(sessionId, event),
    );
  }

  /** 回合起点：await 同步后追加 turn_start，并登记为该会话的未收尾回合 */
  turnStart(sessionId: number, input: TranscriptTurnStartInput): Promise<void> {
    return this.enqueue(sessionId, async () => {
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
    return this.enqueue(sessionId, async () => {
      this.openTurns.delete(sessionId);
      await this.appendEventUnlocked(sessionId, {
        ...input,
        type: "turn_end",
      });
    });
  }

  /** 编排器收尾面之外的异常逃逸（预检段抛错）：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.enqueue(sessionId, async () => {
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
          ? { errorMessage: errorMessage.slice(0, TEXT_LIMIT) }
          : {}),
      });
    });
  }

  /** 删会话即删文件并弃索引（best-effort）；与其他记录操作同链串行 */
  async remove(sessionIds: readonly number[]): Promise<void> {
    await Promise.all(
      sessionIds.map((sessionId) =>
        this.enqueue(sessionId, () => this.removeUnlocked(sessionId)),
      ),
    );
  }

  /** 删除库里已不存在的会话的记录文件；返回删除数 */
  async sweepOrphans(): Promise<number> {
    try {
      const ids = await this.store.listSessionIds();
      let removed = 0;
      for (let i = 0; i < ids.length; i += SWEEP_CHUNK) {
        removed += await this.sweepChunk(ids.slice(i, i + SWEEP_CHUNK));
      }
      return removed;
    } catch (error) {
      this.warn(0, "会话记录孤儿清扫失败", error);
      return 0;
    }
  }

  private async removeUnlocked(sessionId: number): Promise<void> {
    this.indices.delete(sessionId);
    this.dirty.delete(sessionId);
    this.openTurns.delete(sessionId);
    try {
      await this.store.remove(sessionId);
    } catch (error) {
      this.warn(sessionId, "会话记录文件删除失败", error);
    }
  }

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
    const orphans = ids.filter((id) => !alive.has(id));
    await this.remove(orphans);
    return orphans.length;
  }

  private async enabled(): Promise<boolean> {
    return this.deps.isEnabled().catch(() => false);
  }

  private idGen(): TranscriptIdGen {
    return { uuid: randomUUID, now: () => this.clock().toISOString() };
  }

  private envelopeOf(index: TranscriptIndex) {
    return {
      uuid: randomUUID(),
      timestamp: this.clock().toISOString(),
      sessionId: index.sessionId,
      sessionUuid: index.sessionUuid,
    };
  }

  /** 每会话一条尾链：前序任务无论成败都接续，结算后自清 */
  private enqueue<T>(sessionId: number, task: () => Promise<T>): Promise<T> {
    const run = (this.tails.get(sessionId) ?? Promise.resolve()).then(
      task,
      task,
    );
    const tail = run.catch(() => undefined);
    this.tails.set(sessionId, tail);
    void tail.then(() => {
      if (this.tails.get(sessionId) === tail) {
        this.tails.delete(sessionId);
      }
    });
    return run;
  }

  /** 按会话限频告警（60 秒一次） */
  private warn(sessionId: number, message: string, error: unknown): void {
    const now = this.clock().getTime();
    if (now - (this.warnAt.get(sessionId) ?? 0) < WARN_INTERVAL_MS) {
      return;
    }
    this.warnAt.set(sessionId, now);
    this.deps.warn?.(`[transcript] session ${sessionId} ${message}`, error);
  }

  private dirtyFor(sessionId: number): Set<number> {
    let set = this.dirty.get(sessionId);
    if (!set) {
      set = new Set<number>();
      this.dirty.set(sessionId, set);
    }
    return set;
  }

  /** 索引入缓存（LRU：重插即置顶，超上限淘汰最旧） */
  private track(sessionId: number, index: TranscriptIndex): void {
    this.indices.delete(sessionId);
    this.indices.set(sessionId, index);
    while (this.indices.size > MAX_TRACKED_SESSIONS) {
      const oldest = this.indices.keys().next();
      if (oldest.done) {
        break;
      }
      this.indices.delete(oldest.value);
      this.dirty.delete(oldest.value);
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
    session: TranscriptSessionRow,
  ): Promise<TranscriptMessageRow[]> {
    const full = index === null || isStaleIndex(index, session);
    const wanted = full
      ? messageIds
      : messageIds.filter((id) => {
          const entry = index.messages.get(id);
          return (
            entry === undefined || entry.tombstoned || dirty?.has(id) === true
          );
        });
    if (wanted.length === 0) {
      return [];
    }
    const rows = (await this.deps.db.message.findMany({
      where: { sessionId, id: { in: wanted } },
      orderBy: { id: "asc" },
    })) as unknown[];
    return rows
      .map(asMessageRow)
      .filter((row): row is TranscriptMessageRow => row !== null);
  }

  /** 同步前事实收集：索引 / 库内全量 id / dirty / 需（重）录行 */
  private async loadSyncFacts(
    sessionId: number,
    session: TranscriptSessionRow,
  ): Promise<{
    index: TranscriptIndex | null;
    messageIds: number[];
    dirty: Set<number> | undefined;
    rows: TranscriptMessageRow[];
  }> {
    const index = await this.loadIndex(sessionId);
    const messageIds = await this.loadMessageIds(sessionId);
    const dirty = this.dirty.get(sessionId);
    const rows = await this.loadRows(
      sessionId,
      messageIds,
      index,
      dirty,
      session,
    );
    return { index, messageIds, dirty, rows };
  }

  private async buildPlan(
    sessionId: number,
    session: TranscriptSessionRow,
    opts: SyncOptions,
  ): Promise<TranscriptSyncPlan> {
    const facts = await this.loadSyncFacts(sessionId, session);
    const rebuilding =
      facts.index === null || isStaleIndex(facts.index, session);
    return planTranscriptSync({
      index: facts.index,
      session,
      cwd: rebuilding ? await this.deps.sessionCwd(session.workspaceId) : null,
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

  private async truncateUnlocked(
    sessionId: number,
    input: TruncateInput,
  ): Promise<void> {
    try {
      if (!(await this.enabled())) {
        return;
      }
      const index = await this.loadIndex(sessionId);
      if (index) {
        await this.writeTombstones(sessionId, index, input);
      }
      if (input.rewrittenMessageId !== undefined) {
        this.dirtyFor(sessionId).add(input.rewrittenMessageId);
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

  private async appendEventUnlocked(
    sessionId: number,
    event: TranscriptEventInput,
  ): Promise<void> {
    try {
      await this.syncUnlocked(sessionId, {});
      const index = this.indices.get(sessionId);
      if (!index) {
        return;
      }
      const record = {
        ...event,
        ...this.envelopeOf(index),
      } as TranscriptRecord;
      index.byteSize = await this.store.append(sessionId, [
        encodeRecord(record),
      ]);
    } catch (error) {
      this.warn(sessionId, "会话记录事件追加失败", error);
    }
  }
}
