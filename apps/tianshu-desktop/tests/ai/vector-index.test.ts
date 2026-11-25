// vector-index 单测（B3 批 Task 2）：vec0 影子索引原生连接层——ensure/sync/
// knn 往返、维度多表、scope 分区隔离、upsert 语义、rowid 显式对齐、
// journal mode 核查（Review Focus 1）、dropAll 钩子、单例/释放。真实
// better-sqlite3（经 vitest alias 吃 .native-node node-ABI 副本）+ 真实
// sqlite-vec 扩展，临时库文件直跑。
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeVectorIndex,
  getVectorIndex,
  toUnpackedIfPresent,
} from "../../electron/domains/ai/orchestration/vector-index";

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "vec-idx-"));
  dbPath = path.join(dir, "local.db");
});

afterEach(() => {
  // Windows 文件锁：先关单例连接再清临时目录
  closeVectorIndex();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("vector-index vec0 影子索引（B3 Task 2）", () => {
  it("sync/knn 往返：余弦序 + 距离换算（同向不同模不降权）", () => {
    const idx = getVectorIndex(dbPath);
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "a",
      model: "5",
      chunks: [
        { chunkId: 11, vector: [1, 0, 0, 0] },
        { chunkId: 12, vector: [0, 1, 0, 0] },
        { chunkId: 13, vector: [10, 0, 0, 0] },
      ],
    });
    const hits = idx.knnSearch({
      queryVector: [1, 0, 0, 0],
      userId: 1,
      model: "5",
      collection: "library",
      topK: 3,
    });
    expect(hits).toHaveLength(3);
    const byId = new Map(hits.map((h) => [h.chunkId, h.distance]));
    // distance = 1 - cosine：同向（含放大 10 倍的 13）距离 0，正交距离 1
    expect(byId.get(11)).toBeCloseTo(0, 5);
    expect(byId.get(13)).toBeCloseTo(0, 5);
    expect(byId.get(12)).toBeCloseTo(1, 5);
    // 排序按距离升序
    expect(hits[2].chunkId).toBe(12);
  });

  it("维度多表共存：vec_chunks_{dim} 各自独立", () => {
    const idx = getVectorIndex(dbPath);
    idx.syncChunks({
      userId: 1,
      collection: "c",
      sourceName: "s4",
      model: "5",
      chunks: [{ chunkId: 41, vector: [1, 0, 0, 0] }],
    });
    idx.syncChunks({
      userId: 1,
      collection: "c",
      sourceName: "s8",
      model: "6",
      chunks: [{ chunkId: 81, vector: [1, 0, 0, 0, 0, 0, 0, 0] }],
    });
    expect(idx.hasShadowTable(4)).toBe(true);
    expect(idx.hasShadowTable(8)).toBe(true);
    expect(idx.hasShadowTable(16)).toBe(false);
    const hits4 = idx.knnSearch({
      queryVector: [1, 0, 0, 0],
      userId: 1,
      model: "5",
      collection: "c",
      topK: 5,
    });
    const hits8 = idx.knnSearch({
      queryVector: [1, 0, 0, 0, 0, 0, 0, 0],
      userId: 1,
      model: "6",
      collection: "c",
      topK: 5,
    });
    expect(hits4.map((h) => h.chunkId)).toEqual([41]);
    expect(hits8.map((h) => h.chunkId)).toEqual([81]);
  });

  it("scope 分区隔离：user/model/collection 谓词 + collection 省略全集合", () => {
    const idx = getVectorIndex(dbPath);
    const sync = (
      chunkId: number,
      userId: number,
      collection: string,
      model: string,
    ) =>
      idx.syncChunks({
        userId,
        collection,
        sourceName: `s${chunkId}`,
        model,
        chunks: [{ chunkId, vector: [1, 0, 0, 0] }],
      });
    sync(1, 1, "library", "5");
    sync(2, 2, "library", "5");
    sync(3, 1, "animals", "5");
    sync(4, 1, "library", "9");
    const ids = (...args: ReturnType<typeof idx.knnSearch>) =>
      args[0].map((h) => h.chunkId).sort();
    // user+model+collection 全限定：只命中同 scope 块
    expect(
      ids(
        idx.knnSearch({
          queryVector: [1, 0, 0, 0],
          userId: 1,
          model: "5",
          collection: "library",
          topK: 10,
        }),
      ),
    ).toEqual([1]);
    // collection 省略 = 全集合（searchChunks 空串语义）
    expect(
      ids(
        idx.knnSearch({
          queryVector: [1, 0, 0, 0],
          userId: 1,
          model: "5",
          topK: 10,
        }),
      ),
    ).toEqual([1, 3]);
    // 他用户不可见
    expect(
      ids(
        idx.knnSearch({
          queryVector: [1, 0, 0, 0],
          userId: 2,
          model: "5",
          topK: 10,
        }),
      ),
    ).toEqual([2]);
  });

  it("upsert 语义：同 scope 重同步后旧 chunkId 消失（对齐 deleteMany+create）", () => {
    const idx = getVectorIndex(dbPath);
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "a",
      model: "5",
      chunks: [
        { chunkId: 11, vector: [1, 0, 0, 0] },
        { chunkId: 12, vector: [0.9, 0.1, 0, 0] },
      ],
    });
    // Prisma upsert：deleteMany 旧块 → create 得到全新 id
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "a",
      model: "5",
      chunks: [{ chunkId: 77, vector: [0, 1, 0, 0] }],
    });
    const hits = idx.knnSearch({
      queryVector: [0, 1, 0, 0],
      userId: 1,
      model: "5",
      collection: "library",
      topK: 10,
    });
    expect(hits.map((h) => h.chunkId)).toEqual([77]);
    // 空 chunks = 纯删除（upsertChunks 空块路径）
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "a",
      model: "5",
      chunks: [],
    });
    expect(
      idx.knnSearch({
        queryVector: [0, 1, 0, 0],
        userId: 1,
        model: "5",
        collection: "library",
        topK: 10,
      }),
    ).toEqual([]);
  });

  it("deleteChunks 精确清 scope：只删目标 sourceName", () => {
    const idx = getVectorIndex(dbPath);
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "keep",
      model: "5",
      chunks: [{ chunkId: 21, vector: [1, 0, 0, 0] }],
    });
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "drop",
      model: "5",
      chunks: [{ chunkId: 22, vector: [1, 0, 0, 0] }],
    });
    idx.deleteChunks({ userId: 1, collection: "library", sourceName: "drop" });
    const hits = idx.knnSearch({
      queryVector: [1, 0, 0, 0],
      userId: 1,
      model: "5",
      collection: "library",
      topK: 10,
    });
    expect(hits.map((h) => h.chunkId)).toEqual([21]);
  });

  it("chunk_id 显式主键：id 复用（删除后再插入同 id）指向新向量", () => {
    const idx = getVectorIndex(dbPath);
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "a",
      model: "5",
      chunks: [{ chunkId: 11, vector: [1, 0, 0, 0] }],
    });
    idx.deleteChunks({ userId: 1, collection: "library", sourceName: "a" });
    // SQLite 可能复用已删除行的 id（vectorChunk 无 AUTOINCREMENT 语义时）
    // ——vec0 侧以显式 chunk_id 对齐，重插同 id 必须映射新向量
    idx.syncChunks({
      userId: 1,
      collection: "library",
      sourceName: "a",
      model: "5",
      chunks: [{ chunkId: 11, vector: [0, 1, 0, 0] }],
    });
    const nearNew = idx.knnSearch({
      queryVector: [0, 1, 0, 0],
      userId: 1,
      model: "5",
      collection: "library",
      topK: 1,
    });
    const nearOld = idx.knnSearch({
      queryVector: [1, 0, 0, 0],
      userId: 1,
      model: "5",
      collection: "library",
      topK: 1,
    });
    expect(nearNew[0].distance).toBeCloseTo(0, 5);
    expect(nearOld[0].distance).toBeCloseTo(1, 5);
  });

  it("journal mode 核查：Prisma 先设 WAL 后原生连接读得 wal（Review Focus 1）", () => {
    // 模拟生产时序：Prisma 连接先打开并落 PRAGMA journal_mode=WAL（持久
    // 化到库文件头），原生连接后开必须看到同一 WAL 模式
    const prismaLike = new Database(dbPath);
    prismaLike.pragma("journal_mode = WAL");
    prismaLike.close();
    const idx = getVectorIndex(dbPath);
    expect(idx.journalMode.toLowerCase()).toBe("wal");

    // 反向时序：原生连接先开全新库（Prisma WAL 尚未落）——自查非 WAL 时
    // 主动 SET（空闲期成功），保证双连接并发语义
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "vec-idx2-"));
    try {
      const idx2 = getVectorIndex(path.join(dir2, "local.db"));
      expect(idx2.journalMode.toLowerCase()).toBe("wal");
    } finally {
      closeVectorIndex();
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });

  it("dropAll 清全部影子表（测试钩子）", () => {
    const idx = getVectorIndex(dbPath);
    idx.syncChunks({
      userId: 1,
      collection: "c",
      sourceName: "s4",
      model: "5",
      chunks: [{ chunkId: 1, vector: [1, 0, 0, 0] }],
    });
    idx.syncChunks({
      userId: 1,
      collection: "c",
      sourceName: "s8",
      model: "6",
      chunks: [{ chunkId: 2, vector: [1, 0, 0, 0, 0, 0, 0, 0] }],
    });
    idx.dropAll();
    expect(idx.hasShadowTable(4)).toBe(false);
    expect(idx.hasShadowTable(8)).toBe(false);
  });

  it("getVectorIndex 单例；close 后重开为新实例且文件锁释放", () => {
    const a = getVectorIndex(dbPath);
    expect(getVectorIndex(dbPath)).toBe(a);
    closeVectorIndex(dbPath);
    const b = getVectorIndex(dbPath);
    expect(b).not.toBe(a);
  });

  it("toUnpackedIfPresent：asar 路径改写择优实体（Review Focus 4 运行时半）", () => {
    const asarDir = path.join(dir, "resources", "app.asar");
    const unpackedDir = path.join(dir, "resources", "app.asar.unpacked");
    const rel = path.join("node_modules", "sqlite-vec-windows-x64", "vec0.dll");
    fs.mkdirSync(path.join(asarDir, rel), { recursive: true });
    fs.mkdirSync(path.join(unpackedDir, rel), { recursive: true });
    // 双实体在位：优先 unpacked（原生 load 只认实体路径）
    expect(toUnpackedIfPresent(path.join(asarDir, rel))).toBe(
      path.join(unpackedDir, rel),
    );
    // 仅 asar 内实体（无 unpacked 落盘）——按原路径返回（调用方自然报错降级）
    const onlyAsar = path.join(asarDir, "other.dll");
    fs.mkdirSync(asarDir, { recursive: true });
    fs.writeFileSync(onlyAsar, "x");
    expect(toUnpackedIfPresent(onlyAsar)).toBe(onlyAsar);
    // dev 路径不含 app.asar：原样返回
    const devPath = path.join(dir, "vec0.dll");
    expect(toUnpackedIfPresent(devPath)).toBe(devPath);
  });
});
