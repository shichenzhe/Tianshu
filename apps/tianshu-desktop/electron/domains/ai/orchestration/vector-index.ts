// electron/domains/ai/orchestration/vector-index.ts
/**
 * vec0 影子索引原生连接层（B3 向量检索升级）：与 Prisma 写连接同库文件
 * 的第二条 better-sqlite3 连接，专管 sqlite-vec vec0 虚拟表——vectorChunk
 * 行仍由 Prisma 独家写入（写路径零变化），本层只做影子同步与 KNN 检索。
 *
 * 表设计（Review Focus 2）：按维度分表 vec_chunks_{dim}，chunk_id 为显式
 * integer primary key（严格对齐 vectorChunk.id——不依赖隐式 rowid，规避
 * SQLite 删除后 rowid 复用漂移）；user_id/collection/model 三列 partition
 * key（KNN 原生 scope 谓词，多用户/多模型/多集合互不串扰；collection
 * 省略即全集合）；source_name 辅助列（upsert/delete 的 scope 清理）；
 * distance_metric=cosine（与旧 JS 余弦路径同度量，1 - cosine 相似度，
 * 排序与分数语义可平替）。
 *
 * 并发语义（Review Focus 1）：Prisma 打开时即落 PRAGMA journal_mode=WAL
 * （持久化库文件头）。本连接后开，读得 wal 即共存；非 wal（异常时序）
 * 时主动 SET——SET 会短暂锁库，失败容忍（busy_timeout 下靠读写串行），
 * 不阻断。所有同步失败向上抛错，由 vector-store 捕获降级（旧 JS 余弦
 * 路径兜底），绝不阻断 Prisma 写路径。
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getLoadablePath } from "sqlite-vec";

export class VectorIndexError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "VectorIndexError";
  }
}

/** 影子同步块（chunkId = vectorChunk.id） */
export interface VecSyncChunk {
  chunkId: number;
  vector: number[];
}

/** 条目级影子 upsert（与 vector-store upsertChunks 同 scope 语义） */
export interface VecUpsertParams {
  userId: number;
  collection: string;
  sourceName: string;
  model: string;
  chunks: VecSyncChunk[];
}

/** 条目级影子删除（与 vector-store deleteSourceChunks 同 scope） */
export interface VecDeleteParams {
  userId: number;
  collection: string;
  sourceName: string;
}

export interface VecKnnParams {
  queryVector: number[];
  userId: number;
  model: string;
  /** 空串/缺省 = 全集合（searchChunks 空串语义） */
  collection?: string;
  topK: number;
}

export interface VecKnnHit {
  chunkId: number;
  /** cosine 距离 = 1 - 余弦相似度 */
  distance: number;
}

export interface VectorIndex {
  readonly dbPath: string;
  /** 打开连接时实测的 journal mode（Review Focus 1 报告面） */
  readonly journalMode: string;
  /** 条目级影子 upsert：scope 旧块全清 + 新块全插（单事务） */
  syncChunks(params: VecUpsertParams): void;
  /** 条目级影子删除 */
  deleteChunks(params: VecDeleteParams): void;
  /** 对账删除（检索回读发现的陈旧 chunk_id 直删；返回删除数） */
  deleteChunkIds(dim: number, chunkIds: number[]): number;
  /** 维度 KNN：影子表不存在返回 []（降级信号），其余异常向上抛 */
  knnSearch(params: VecKnnParams): VecKnnHit[];
  /** 影子表是否已建（该维度是否有数据面） */
  hasShadowTable(dim: number): boolean;
  /** 清全部影子表（测试钩子） */
  dropAll(): void;
  close(): void;
}

/**
 * 打包态路径改写（Review Focus 4）：getLoadablePath() 经 require.resolve
 * 解析到 asar 内虚拟路径，sqlite3_loadExtension 只认实体文件——含
 * app.asar 段时改写为 app.asar.unpacked 实体路径（electron-builder
 * asarUnpack 已落盘），实体缺失按原路径返回（加载报错由调用方降级）。
 * 导出供单测钉住。
 */
export function toUnpackedIfPresent(loadablePath: string): string {
  if (!loadablePath.includes("app.asar")) {
    return loadablePath;
  }
  const unpacked = loadablePath.replace("app.asar", "app.asar.unpacked");
  return fs.existsSync(unpacked) ? unpacked : loadablePath;
}

/** 维度合法性（兼表名安全：dim 为正整数才拼进 DDL） */
function assertDim(dim: number): void {
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new VectorIndexError(
      "vec_index_bad_dim",
      `向量维度非法: ${dim}（须为正整数）`,
    );
  }
}

const tableNameOf = (dim: number): string => `vec_chunks_${dim}`;

class VectorIndexImpl implements VectorIndex {
  readonly dbPath: string;
  readonly journalMode: string;
  private readonly db: Database.Database;
  private closed = false;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    // timeout = busy_timeout（写锁竞争时等待而非立刻 SQLITE_BUSY）
    this.db = new Database(dbPath, { timeout: 5000 });
    try {
      this.db.loadExtension(toUnpackedIfPresent(getLoadablePath()));
    } catch (e) {
      this.db.close();
      throw new VectorIndexError(
        "vec_index_extension_load_failed",
        `sqlite-vec 扩展加载失败: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    this.journalMode = this.ensureJournalMode();
    try {
      this.db.pragma("synchronous = NORMAL");
    } catch {
      // synchronous 调优失败不阻断（性能项非正确性项）
    }
  }

  /** WAL 核查/采纳（Review Focus 1）：非 wal 时主动 SET，失败容忍 */
  private ensureJournalMode(): string {
    const probe = (): string =>
      String(this.db.pragma("journal_mode", { simple: true }));
    let mode = probe();
    if (mode.toLowerCase() !== "wal") {
      try {
        // SET 短暂锁库：Prisma 写事务在飞时可能 SQLITE_BUSY——容忍失败，
        // 保留原模式（busy_timeout 兜底读写串行）
        mode = String(this.db.pragma("journal_mode = WAL", { simple: true }));
      } catch {
        // 维持 probe 值
      }
    }
    return mode;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new VectorIndexError(
        "vec_index_closed",
        `向量索引连接已关闭: ${this.dbPath}`,
      );
    }
  }

  /** 按维度幂等建 vec0 影子表（partition key 三列 + source_name 辅助列） */
  private ensureTable(dim: number): string {
    assertDim(dim);
    const table = tableNameOf(dim);
    this.db
      .prepare(
        `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING vec0(
           chunk_id integer primary key,
           embedding float[${dim}] distance_metric=cosine,
           user_id integer partition key,
           collection text partition key,
           model text partition key,
           +source_name text
         )`,
      )
      .run();
    return table;
  }

  hasShadowTable(dim: number): boolean {
    assertDim(dim);
    this.assertOpen();
    const row = this.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(tableNameOf(dim)) as { name: string } | undefined;
    return row !== undefined;
  }

  syncChunks(params: VecUpsertParams): void {
    this.assertOpen();
    if (params.chunks.length === 0) {
      this.deleteChunks(params);
      return;
    }
    const dim = params.chunks[0].vector.length;
    assertDim(dim);
    if (params.chunks.some((chunk) => chunk.vector.length !== dim)) {
      throw new VectorIndexError(
        "vec_index_dim_mismatch",
        "同一批次块向量维度不一致",
      );
    }
    const table = this.ensureTable(dim);
    const insert = this.db.prepare(
      `INSERT INTO ${table}
         (chunk_id, embedding, user_id, collection, model, source_name)
       VALUES (CAST(? AS INTEGER), ?, CAST(? AS INTEGER), ?, ?, ?)`,
    );
    this.db.transaction(() => {
      this.deleteByScope(table, {
        userId: params.userId,
        collection: params.collection,
        sourceName: params.sourceName,
      });
      for (const chunk of params.chunks) {
        insert.run(
          chunk.chunkId,
          new Float32Array(chunk.vector),
          params.userId,
          params.collection,
          params.model,
          params.sourceName,
        );
      }
    })();
  }

  deleteChunks(params: VecDeleteParams): void {
    this.assertOpen();
    const tables = this.shadowTables();
    this.db.transaction(() => {
      for (const table of tables) {
        this.deleteByScope(table, params);
      }
    })();
  }

  private deleteByScope(table: string, params: VecDeleteParams): void {
    this.db
      .prepare(
        `DELETE FROM ${table}
          WHERE user_id = CAST(? AS INTEGER)
            AND collection = ?
            AND source_name = ?`,
      )
      .run(params.userId, params.collection, params.sourceName);
  }

  /** 全部 vec_chunks_* 影子表名（仅虚拟表本体——vec0 的 _info/_rowids/
   *  _vector_chunks* 内部影子表不可直接修改，须排除） */
  private shadowTables(): string[] {
    return (
      this.db
        .prepare(
          `SELECT name FROM sqlite_master
            WHERE type = 'table'
              AND name LIKE 'vec_chunks_%'
              AND sql LIKE 'CREATE VIRTUAL TABLE%'`,
        )
        .all() as Array<{ name: string }>
    ).map((row) => row.name);
  }

  /** 对账删除：按 chunk_id 直删陈旧影子行（检索回读发现的悬空 id——
   *  影子 deleteChunks 失败等残留）。影子表缺席/空集返回 0 */
  deleteChunkIds(dim: number, chunkIds: number[]): number {
    this.assertOpen();
    assertDim(dim);
    if (chunkIds.length === 0 || !this.hasShadowTable(dim)) {
      return 0;
    }
    const del = this.db.prepare(
      `DELETE FROM ${tableNameOf(dim)} WHERE chunk_id = CAST(? AS INTEGER)`,
    );
    let removed = 0;
    this.db.transaction(() => {
      for (const chunkId of chunkIds) {
        removed += del.run(chunkId).changes;
      }
    })();
    return removed;
  }

  knnSearch(params: VecKnnParams): VecKnnHit[] {
    this.assertOpen();
    const dim = params.queryVector.length;
    assertDim(dim);
    const table = tableNameOf(dim);
    if (!this.hasShadowTable(dim)) {
      return [];
    }
    const collectionPredicate =
      params.collection && params.collection.length > 0
        ? "AND collection = ?"
        : "";
    const sql = `
      SELECT chunk_id, distance FROM ${table}
      WHERE user_id = CAST(? AS INTEGER)
        ${collectionPredicate}
        AND model = ?
        AND embedding MATCH ?
        AND k = CAST(? AS INTEGER)`;
    const args: unknown[] = [params.userId];
    if (collectionPredicate) {
      args.push(params.collection);
    }
    args.push(params.model, new Float32Array(params.queryVector), params.topK);
    try {
      const rows = this.db.prepare(sql).all(...args) as Array<{
        chunk_id: number;
        distance: number;
      }>;
      return rows.map((row) => ({
        chunkId: row.chunk_id,
        distance: row.distance,
      }));
    } catch (e) {
      throw new VectorIndexError(
        "vec_index_knn_failed",
        `vec0 KNN 查询失败: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  dropAll(): void {
    this.assertOpen();
    this.db.transaction(() => {
      for (const table of this.shadowTables()) {
        this.db.exec(`DROP TABLE ${table}`);
      }
    })();
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}

/** 模块级单例（同库文件复用连接；键为规范化绝对路径） */
const indexByPath = new Map<string, VectorIndexImpl>();

function normalizedKey(dbPath: string): string {
  return path.resolve(dbPath).replace(/\\/g, "/");
}

export function getVectorIndex(dbPath: string): VectorIndex {
  const key = normalizedKey(dbPath);
  const cached = indexByPath.get(key);
  if (cached) {
    return cached;
  }
  const created = new VectorIndexImpl(key);
  indexByPath.set(key, created);
  return created;
}

/** 关闭并移除单例（缺省全关；测试钩子与 Windows 文件锁释放） */
export function closeVectorIndex(dbPath?: string): void {
  const closeKey = (key: string): void => {
    const idx = indexByPath.get(key);
    if (idx) {
      idx.close();
      indexByPath.delete(key);
    }
  };
  if (dbPath === undefined) {
    for (const key of [...indexByPath.keys()]) {
      closeKey(key);
    }
    return;
  }
  closeKey(normalizedKey(dbPath));
}
