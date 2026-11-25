// electron/domains/ai/orchestration/vector-store.ts
/**
 * 向量存储 v1（SQLite BLOB/JSON + 内存余弦）→ B3 升级 vec0 影子索引：
 * vectorChunk 行仍由 Prisma 独家写入（写路径零变化——upsertChunks/
 * deleteSourceChunks 的 Prisma transaction 原样），vector-index 维护同库
 * vec0 影子表并在 searchChunks 里优先 KNN。影子同步 fire-and-forget，
 * 失败只降级（记日志，检索走本文件旧 JS 余弦路径）不阻断写入；无影子
 * 数据（旧库/同步失败/KNN 空命中）同样降级——渐进迁移，不强制全量重建。
 * 维度混用防线：块携带 embedding 模型 id，检索按同模型过滤（不同模型
 * 维度不同，余弦无意义）。
 */
import path from "node:path";
import { rankBm25, chunkText, type FusedHit } from "@tianshu/core";
import prisma from "../../../commons/prisma-client";
import { databaseDir } from "../../../commons/paths";
import { getVectorIndex, type VectorIndex } from "./vector-index";

export interface VectorChunkRow {
  seq: number;
  text: string;
  vector: number[];
}

export interface VectorHit {
  chunkId: number;
  sourceName: string;
  collection: string;
  text: string;
  score: number;
}

export class VectorStoreError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "VectorStoreError";
  }
}

/** 文本分块：递归字符切分（批2 升级，@tianshu/core 单份——分隔符层级
 *  回退 + 整段子块重叠；graph-executor/资料库向量化消费再导出） */
export { chunkText };

/** 余弦相似度（零向量防除零） */
export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** 条目级 upsert：同 collection+sourceName 先删后插（重跑幂等） */
export async function upsertChunks(params: {
  userId: number;
  collection: string;
  sourceName: string;
  model: string;
  chunks: VectorChunkRow[];
}): Promise<void> {
  await prisma.$transaction([
    prisma.vectorChunk.deleteMany({
      where: {
        userId: params.userId,
        collection: params.collection,
        sourceName: params.sourceName,
      },
    }),
    ...params.chunks.map((chunk) =>
      prisma.vectorChunk.create({
        data: {
          userId: params.userId,
          collection: params.collection,
          sourceName: params.sourceName,
          seq: chunk.seq,
          text: chunk.text,
          vector: JSON.stringify(chunk.vector),
          model: params.model,
        },
      }),
    ),
  ]);
  scheduleShadowSync("upsertChunks", () =>
    syncUpsertScope({
      userId: params.userId,
      collection: params.collection,
      sourceName: params.sourceName,
    }),
  );
}

/** 影子同步（成功臂）：事务提交后回读 scope 现行行（写路径保持
 *  $transaction 数组形态零变化，id 经回读获得）——空行=纯删，否则按
 *  现行 model 整批入影子表 */
async function syncUpsertScope(scope: {
  userId: number;
  collection: string;
  sourceName: string;
}): Promise<void> {
  const idx = resolveVectorIndex();
  if (idx === null) {
    return;
  }
  const rows = await prisma.vectorChunk.findMany({
    where: {
      userId: scope.userId,
      collection: scope.collection,
      sourceName: scope.sourceName,
    },
    select: { id: true, vector: true, model: true },
  });
  if (rows.length === 0) {
    idx.deleteChunks(scope);
    return;
  }
  idx.syncChunks({
    ...scope,
    model: rows[0].model,
    chunks: rows.map((row) => ({
      chunkId: row.id,
      vector: JSON.parse(row.vector) as number[],
    })),
  });
}

/** fire-and-forget 影子同步：失败降级记日志（懒加载 Log——纯 Node 测试
 *  上下文 electron 模块可能不完整），绝不阻断 Prisma 写路径 */
function scheduleShadowSync(label: string, task: () => Promise<void>): void {
  void Promise.resolve()
    .then(task)
    .catch(async (e: unknown) => {
      try {
        const { default: Log } = await import("../../../commons/Log");
        Log.warn(`vec0 影子同步失败（降级 JS 检索路径）:${label}`, e);
      } catch {
        // 日志面不可用（测试上下文）——静默降级
      }
    });
}

/* ---------- vec0 影子索引解析（注入面 + 不可用粘滞降级） ---------- */

type VectorIndexFactory = () => VectorIndex | null;

/** 打开失败（扩展缺失/库损坏）粘滞降级：本次运行不再重试，恒走 JS 路径 */
let vec0Unavailable = false;

const defaultVectorIndexFactory: VectorIndexFactory = () => {
  if (vec0Unavailable) {
    return null;
  }
  try {
    return getVectorIndex(path.join(databaseDir(), "local.db"));
  } catch {
    vec0Unavailable = true;
    return null;
  }
};

let vectorIndexFactory: VectorIndexFactory = defaultVectorIndexFactory;

/** 测试注入面：null 恢复缺省（并清粘滞标记） */
export function __setVectorIndexFactoryForTests(
  factory: VectorIndexFactory | null,
): void {
  vectorIndexFactory = factory ?? defaultVectorIndexFactory;
  vec0Unavailable = false;
}

function resolveVectorIndex(): VectorIndex | null {
  if (vec0Unavailable) {
    return null;
  }
  try {
    return vectorIndexFactory();
  } catch {
    vec0Unavailable = true;
    return null;
  }
}

/** 语义检索：vec0 KNN 优先（同模型维度影子表在且有数据），降级内存
 *  余弦（collection 空串 = 全集合）。KNN 空命中 = 影子无该 scope 数据
 *  （旧库/同步失败）→ 降级——vec0 KNN 是穷举最近邻，scope 有行必非空 */
export async function searchChunks(params: {
  userId: number;
  collection: string;
  model: string;
  queryVector: number[];
  topK: number;
}): Promise<VectorHit[]> {
  const vecHits = await searchByVec0(params);
  if (vecHits !== null) {
    return vecHits;
  }
  const rows = await prisma.vectorChunk.findMany({
    where: {
      userId: params.userId,
      model: params.model,
      ...(params.collection ? { collection: params.collection } : {}),
    },
  });
  const hits: VectorHit[] = rows.map((row) => ({
    chunkId: row.id,
    sourceName: row.sourceName,
    collection: row.collection,
    text: row.text,
    score: cosine(params.queryVector, JSON.parse(row.vector) as number[]),
  }));
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, params.topK);
}

/** vec0 KNN 检索：null = 降级信号（影子缺席/空命中/异常/KNN 全陈旧），
 *  调用方回退旧 JS 余弦路径；命中则按距离保序回读行（id-in 收敛，非
 *  全量），陈旧影子行顺手对账删除 */
async function searchByVec0(params: {
  userId: number;
  collection: string;
  model: string;
  queryVector: number[];
  topK: number;
}): Promise<VectorHit[] | null> {
  const idx = resolveVectorIndex();
  if (idx === null) {
    return null;
  }
  const dim = params.queryVector.length;
  if (!idx.hasShadowTable(dim)) {
    return null;
  }
  let knn;
  try {
    knn = idx.knnSearch({
      queryVector: params.queryVector,
      userId: params.userId,
      model: params.model,
      collection: params.collection,
      topK: params.topK,
    });
  } catch {
    return null;
  }
  if (knn.length === 0) {
    return null;
  }
  const rows = await prisma.vectorChunk.findMany({
    where: {
      userId: params.userId,
      model: params.model,
      ...(params.collection ? { collection: params.collection } : {}),
      id: { in: knn.map((hit) => hit.chunkId) },
    },
    select: { id: true, sourceName: true, collection: true, text: true },
  });
  const rowById = new Map(rows.map((row) => [row.id, row]));
  // 对账（reconcile）：回读缺席的 chunk_id = 陈旧影子行（影子删除失败
  // 等残留），顺手直删防长期占 KNN 位——best-effort，失败不碍降级
  const staleIds = knn
    .filter((hit) => !rowById.has(hit.chunkId))
    .map((hit) => hit.chunkId);
  if (staleIds.length > 0) {
    try {
      idx.deleteChunkIds(dim, staleIds);
    } catch {
      // 对账失败无碍本次检索
    }
  }
  if (rows.length === 0) {
    // KNN 全陈旧：影子数据不可信——降级 JS 路径出活结果，不得返回 []
    // 把本可算出的结果藏掉（review 修复波）
    return null;
  }
  // 距离保序；陈旧影子条目已对账清理，此处只余活行
  return knn.flatMap((hit) => {
    const row = rowById.get(hit.chunkId);
    if (row === undefined) {
      return [];
    }
    return [
      {
        chunkId: hit.chunkId,
        sourceName: row.sourceName,
        collection: row.collection,
        text: row.text,
        score: 1 - hit.distance,
      },
    ];
  });
}

/** BM25 全文检索（内存，与 searchChunks 全表余弦同构——FTS5 否决后
 * pivot，LangChain BM25Retriever 形态）：空词元短路；不过滤 model（全文
 * 与 embedding 模型无关）；万级毫秒级，与全表余弦成本同量级 */
export async function searchFts(params: {
  userId: number;
  collection: string;
  queryTokens: string[];
  limit: number;
}): Promise<FusedHit[]> {
  if (params.queryTokens.length === 0) {
    return [];
  }
  const rows = await prisma.vectorChunk.findMany({
    where: {
      userId: params.userId,
      ...(params.collection ? { collection: params.collection } : {}),
    },
    select: { id: true, collection: true, sourceName: true, text: true },
  });
  const hits = rankBm25(
    params.queryTokens,
    rows.map((row) => ({
      chunkId: row.id,
      sourceName: row.sourceName,
      collection: row.collection,
      text: row.text,
    })),
    params.limit,
  );
  return hits.map((hit, index) => ({ ...hit, rank: index + 1 }));
}

/** 集合块数清点（入库回执用） */
export async function countCollection(
  userId: number,
  collection: string,
): Promise<number> {
  return prisma.vectorChunk.count({
    where: { userId, collection },
  });
}

/** 条目级块清理（批2 资料库向量化，对齐 server 版）：library
 *  delete/rename 后清旧 sourceName 块防孤儿检索（upsert 语义只覆盖
 *  同名的写路径） */
export async function deleteSourceChunks(
  userId: number,
  collection: string,
  sourceName: string,
): Promise<void> {
  await prisma.vectorChunk.deleteMany({
    where: { userId, collection, sourceName },
  });
  scheduleShadowSync("deleteSourceChunks", async () => {
    const idx = resolveVectorIndex();
    if (idx !== null) {
      idx.deleteChunks({ userId, collection, sourceName });
    }
  });
}
