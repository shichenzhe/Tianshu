// vector-store vec0 切换单测（B3 批 Task 3）：检索优先 vec0 KNN（id-in
// 回读非全量、距离保序）、影子表缺席/scope 空命中降级旧 JS 余弦、同步
// 失败不阻断 Prisma 写路径（fire-and-forget 降级）、deleteSourceChunks
// 影子清理、vec0 整体不可用时全链路退旧路径。注入面
// __setVectorIndexFactoryForTests 接真实 vector-index（临时库）或替身。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    vectorChunk: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async () => ({})),
      findMany: vi.fn(),
      count: vi.fn(async () => 0),
    },
    $transaction: vi.fn(async (ops) => ops),
  },
}));

import prisma from "../../electron/commons/prisma-client";
import {
  __setVectorIndexFactoryForTests,
  deleteSourceChunks,
  searchChunks,
  upsertChunks,
} from "../../electron/domains/ai/orchestration/vector-store";
import {
  closeVectorIndex,
  getVectorIndex,
  type VectorIndex,
} from "../../electron/domains/ai/orchestration/vector-index";

let dir: string;
let idx: VectorIndex;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "vec-store-"));
  idx = getVectorIndex(path.join(dir, "local.db"));
  __setVectorIndexFactoryForTests(() => idx);
});

afterEach(() => {
  __setVectorIndexFactoryForTests(null);
  closeVectorIndex();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** fire-and-forget 同步冲刷（微任务 + 宏任务各一轮） */
const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("vector-store vec0 切换（B3 Task 3）", () => {
  it("有影子数据走 vec0 KNN：findMany 仅 id-in 回读（非全量）+ 距离保序", async () => {
    idx.syncChunks({
      userId: 1,
      collection: "lib",
      sourceName: "a",
      model: "5",
      chunks: [
        { chunkId: 101, vector: [1, 0, 0, 0] },
        { chunkId: 102, vector: [0, 1, 0, 0] },
      ],
    });
    vi.mocked(prisma.vectorChunk.findMany).mockResolvedValue([
      {
        id: 102,
        sourceName: "a",
        collection: "lib",
        text: "乙",
      },
      {
        id: 101,
        sourceName: "a",
        collection: "lib",
        text: "甲",
      },
    ] as never);
    const hits = await searchChunks({
      userId: 1,
      collection: "lib",
      model: "5",
      queryVector: [1, 0, 0, 0],
      topK: 2,
    });
    // SQL 路径铁证：回读按 KNN rowid 集合收敛，不做全表 findMany
    expect(prisma.vectorChunk.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: [101, 102] },
          userId: 1,
          model: "5",
          collection: "lib",
        }),
      }),
    );
    // 保序按距离：101（同向）在前，score = 1 - distance 与余弦一致
    expect(hits.map((h) => h.chunkId)).toEqual([101, 102]);
    expect(hits[0].score).toBeCloseTo(1, 5);
    expect(hits[1].score).toBeCloseTo(0, 5);
    expect(hits[0].text).toBe("甲");
  });

  it("影子表缺席：降级旧 JS 余弦路径（全量 findMany、无 id 收敛）", async () => {
    vi.mocked(prisma.vectorChunk.findMany).mockResolvedValue([
      {
        id: 1,
        sourceName: "a",
        collection: "lib",
        text: "x",
        vector: JSON.stringify([1, 0]),
      },
      {
        id: 2,
        sourceName: "b",
        collection: "lib",
        text: "y",
        vector: JSON.stringify([0, 1]),
      },
    ] as never);
    const hits = await searchChunks({
      userId: 1,
      collection: "lib",
      model: "9",
      queryVector: [1, 0],
      topK: 5,
    });
    const where = vi.mocked(prisma.vectorChunk.findMany).mock
      .calls[0][0] as unknown as { where: Record<string, unknown> };
    expect(where.id).toBeUndefined();
    expect(hits.map((h) => h.chunkId)).toEqual([1, 2]);
    expect(hits[0].score).toBeCloseTo(1, 5);
    expect(hits[1].score).toBeCloseTo(0, 5);
  });

  it("影子表在而 scope 无行（旧库渐进迁移态）：KNN 空命中 → JS 降级", async () => {
    // 他用户同维度块建出影子表（table 存在），本 scope 无影子数据
    idx.syncChunks({
      userId: 2,
      collection: "lib",
      sourceName: "other",
      model: "9",
      chunks: [{ chunkId: 900, vector: [1, 0] }],
    });
    vi.mocked(prisma.vectorChunk.findMany).mockResolvedValue([
      {
        id: 7,
        sourceName: "legacy",
        collection: "lib",
        text: "旧块",
        vector: JSON.stringify([1, 0]),
      },
    ] as never);
    const hits = await searchChunks({
      userId: 1,
      collection: "lib",
      model: "9",
      queryVector: [1, 0],
      topK: 5,
    });
    expect(hits.map((h) => h.chunkId)).toEqual([7]);
    const where = vi.mocked(prisma.vectorChunk.findMany).mock
      .calls[0][0] as unknown as { where: Record<string, unknown> };
    expect(where.id).toBeUndefined();
  });

  it("upsert 成功后影子同步（fire-and-forget 成功臂）", async () => {
    vi.mocked(prisma.vectorChunk.findMany).mockResolvedValue([
      { id: 501, model: "5", vector: JSON.stringify([1, 0, 0, 0]) },
      { id: 502, model: "5", vector: JSON.stringify([0, 1, 0, 0]) },
    ] as never);
    await upsertChunks({
      userId: 1,
      collection: "lib",
      sourceName: "a",
      model: "5",
      chunks: [
        { seq: 0, text: "t", vector: [1, 0, 0, 0] },
        { seq: 1, text: "u", vector: [0, 1, 0, 0] },
      ],
    });
    await flush();
    const knn = idx.knnSearch({
      queryVector: [1, 0, 0, 0],
      userId: 1,
      model: "5",
      collection: "lib",
      topK: 10,
    });
    expect(knn.map((h) => h.chunkId).sort()).toEqual([501, 502]);
  });

  it("影子同步失败不阻断 upsert（写路径零变化）", async () => {
    const boom = {
      syncChunks: vi.fn(() => {
        throw new Error("vec0 down");
      }),
      deleteChunks: vi.fn(),
      knnSearch: vi.fn(() => []),
      hasShadowTable: vi.fn(() => false),
      dropAll: vi.fn(),
      close: vi.fn(),
      dbPath: "boom",
      journalMode: "wal",
    } as unknown as VectorIndex;
    __setVectorIndexFactoryForTests(() => boom);
    vi.mocked(prisma.vectorChunk.findMany).mockResolvedValue([
      { id: 601, model: "5", vector: JSON.stringify([1, 0, 0, 0]) },
    ] as never);
    await expect(
      upsertChunks({
        userId: 1,
        collection: "lib",
        sourceName: "a",
        model: "5",
        chunks: [{ seq: 0, text: "t", vector: [1, 0, 0, 0] }],
      }),
    ).resolves.toBeUndefined();
    await flush();
    expect(boom.syncChunks).toHaveBeenCalled();
  });

  it("deleteSourceChunks 影子清理挂钩", async () => {
    idx.syncChunks({
      userId: 1,
      collection: "lib",
      sourceName: "a",
      model: "5",
      chunks: [{ chunkId: 701, vector: [1, 0, 0, 0] }],
    });
    await deleteSourceChunks(1, "lib", "a");
    await flush();
    expect(
      idx.knnSearch({
        queryVector: [1, 0, 0, 0],
        userId: 1,
        model: "5",
        collection: "lib",
        topK: 10,
      }),
    ).toEqual([]);
  });

  it("KNN 全陈旧（Prisma 行已删）→ 对账清理 + 降级 JS 路径出真实结果（review 修复波）", async () => {
    // 影子表存留 3 条陈旧 id（影子 deleteChunks 异步失败等场景），
    // Prisma 侧库非空——检索不得把本可算出的活结果藏成 []
    idx.syncChunks({
      userId: 1,
      collection: "lib",
      sourceName: "a",
      model: "5",
      chunks: [
        { chunkId: 301, vector: [1, 0, 0, 0] },
        { chunkId: 302, vector: [1, 0, 0, 0] },
        { chunkId: 303, vector: [1, 0, 0, 0] },
      ],
    });
    const jsRows = [
      {
        id: 9,
        sourceName: "live",
        collection: "lib",
        text: "活块",
        vector: JSON.stringify([1, 0, 0, 0]),
      },
    ];
    vi.mocked(prisma.vectorChunk.findMany).mockImplementation((async (args: {
      where?: Record<string, unknown>;
    }) => {
      // 按 where 形态分派：vec0 回读（id-in）全空 = 陈旧；JS 全量路径返回活行
      if (args?.where && "id" in args.where) {
        return [];
      }
      return jsRows;
    }) as unknown as typeof prisma.vectorChunk.findMany);
    const hits = await searchChunks({
      userId: 1,
      collection: "lib",
      model: "5",
      queryVector: [1, 0, 0, 0],
      topK: 5,
    });
    // 降级 JS 路径返回真实结果而非 []
    expect(hits.map((h) => h.chunkId)).toEqual([9]);
    expect(hits[0].sourceName).toBe("live");
    // 对账删除（reconcile）：陈旧影子行被顺手清，不再占 KNN 位
    expect(
      idx.knnSearch({
        queryVector: [1, 0, 0, 0],
        userId: 1,
        model: "5",
        collection: "lib",
        topK: 5,
      }),
    ).toEqual([]);
  });

  it("vec0 整体不可用（factory null）：检索降级 + upsert/delete 不炸", async () => {
    __setVectorIndexFactoryForTests(() => null);
    vi.mocked(prisma.vectorChunk.findMany).mockResolvedValue([
      {
        id: 9,
        sourceName: "z",
        collection: "lib",
        text: "zz",
        vector: JSON.stringify([1, 0]),
      },
    ] as never);
    const hits = await searchChunks({
      userId: 1,
      collection: "lib",
      model: "5",
      queryVector: [1, 0],
      topK: 3,
    });
    expect(hits.map((h) => h.chunkId)).toEqual([9]);
    await expect(
      upsertChunks({
        userId: 1,
        collection: "lib",
        sourceName: "a",
        model: "5",
        chunks: [],
      }),
    ).resolves.toBeUndefined();
    await expect(deleteSourceChunks(1, "lib", "a")).resolves.toBeUndefined();
  });
});
