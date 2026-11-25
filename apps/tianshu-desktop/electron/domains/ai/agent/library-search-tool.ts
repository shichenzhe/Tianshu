/**
 * library_search 内置工具——语义向量版（批2，docs/design/library-rag.md
 * §6 P0-1；2026-11-01 审查余项⑨的文件名版保留为降级）：library 集合
 * （写侧向量化批起有写入方）有块时按 server 形态检索——最新块定
 * embedding 模型（块 model 列 = 索引时 String(modelId)）→ embedTexts
 * (query) → vector-store searchChunks 同模型余弦 topK（同模型过滤是
 * 维度混用防线）→ libraryItem 精确名回联条目号。降级两径：无块（未配
 * embedding 模型或尚无文本写入）/语义零命中 → 文件名关键词版（初版
 * 形态，检索形态与 UI search 同款）。纯 Node 实现（禁止 import
 * electron），deps 注入面（db/embed/search）供 vitest 替身。
 */
import { z } from "zod";
import {
  LIBRARY_VECTOR_COLLECTION,
  rankBm25,
  rerankDocuments,
  rrfFuse,
  tokenize,
  type EmbedTexts,
  type FusedHit,
} from "@tianshu/core";
import prisma from "../../../commons/prisma-client";
import { searchChunks, type VectorHit } from "../orchestration/vector-store";
import {
  readConfiguredLibraryEmbeddingModel,
  type LibraryOptionPrisma,
} from "../library/library-embedding-binding";
import { fail, type ToolDefinition } from "./file-tools";

export const LIBRARY_SEARCH_TOOL_NAME = "library_search";

/** 默认返回条数（server 版 DEFAULT_TOP_K 同值；graph vectorSearch 5 同源） */
const DEFAULT_TOP_K = 5;

/** 空结果文案（导出供测试断言；语义如实不炸不伪造） */
export const LIBRARY_SEARCH_EMPTY = "资料库无命中条目";

/** 缺省 embedding 超时（server 版 EMBED_TIMEOUT_MS 同值——工具步内上限） */
const EMBED_TIMEOUT_MS = 60_000;

/** 混合检索候选池（B3 批 Task 5）：graph hybridSearch 节点同源公式
 *  max(50, topK×5)——融合参数不另立一套（Review Focus 5） */
const hybridPoolSize = (topK: number): number => Math.max(50, topK * 5);

/** 重排超时（工具步内上限，EMBED_TIMEOUT_MS 同量级） */
const RERANK_TIMEOUT_MS = 60_000;

const argsSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe("检索问题或关键词（语义匹配文件内容，未建索引时降级匹配文件名）"),
  topK: z.number().int().min(1).max(20).optional().describe("返回条数，缺省 5"),
});

export type LibrarySearchArgs = z.infer<typeof argsSchema>;

/** 检索面最小 prisma 结构（真实客户端/测试 stub 均可注入；server
 *  LibraryToolPrismaLike 先例）——vectorChunk 取最新块定模型，option 为
 *  embedding 显式绑定读取面（可选，B3 批 Task 4），libraryItem 文件名
 *  降级与命中回联 */
interface LibraryToolDb extends LibraryOptionPrisma {
  vectorChunk: {
    findFirst(args: {
      where: { userId: number; collection: string };
      orderBy: { id: "desc" };
      select: { model: true };
    }): Promise<{ model: string } | null>;
    /** 旧模型块计数（换模型提示行；注入 stub 缺面时静默跳过提示） */
    count?(args: {
      where: {
        userId: number;
        collection: string;
        model: { not: string };
      };
    }): Promise<number>;
    /** 混合检索 BM25 片段路面（B3 批 Task 5；注入 stub 缺面时跳过 BM25
     *  两路，退纯向量） */
    findMany?(args: {
      where: { userId: number; collection: string };
      select: { id: true; sourceName: true; collection: true; text: true };
    }): Promise<
      Array<{
        id: number;
        sourceName: string;
        collection: string;
        text: string;
      }>
    >;
  };
  /** reranker 模型面（B3 批 Task 5；缺面/未配置 → 跳过重排） */
  model?: {
    findFirst(args: {
      where: { enabled: boolean; type: string };
      orderBy: { id: "asc" };
      select: { id: true; providerId: true; modelId: true };
    }): Promise<{ id: number; providerId: number; modelId: string } | null>;
  };
  provider?: {
    findUnique(args: { where: { id: number } }): Promise<{
      baseUrl: string;
      apiKey: string | null;
      extraHeaders: string | null;
    } | null>;
  };
  libraryItem: {
    findMany(args: {
      where: {
        kind: string;
        userId: number;
        name?: { contains?: string; in?: string[] };
      };
      orderBy?: { updatedAt: "desc" };
      take?: number;
    }): Promise<LibraryItemRow[]>;
  };
}

interface LibraryItemRow {
  id: number;
  name: string;
  mimeType?: string | null;
  size?: number | null;
  updatedAt: Date;
}

export interface LibrarySearchToolDeps {
  db?: LibraryToolDb;
  embed?: EmbedTexts;
  search?: typeof searchChunks;
  /** 重排 fetch 注入面（B3 批 Task 5；缺省全局 fetch——测试替身直测
   *  重排生效/失败跳过两臂） */
  rerankFetch?: typeof fetch;
}

const defaultEmbed: EmbedTexts = async (modelId, texts, signal) => {
  const { embedTexts } = await import("../orchestration/graph-executor");
  return embedTexts(
    modelId,
    texts,
    signal ?? AbortSignal.timeout(EMBED_TIMEOUT_MS),
  );
};

/** 文件名关键词降级版（2026-11-01 初版形态）：library 集合无块或语义
 *  零命中时的保底检索 */
async function searchByFilename(
  db: LibraryToolDb,
  userId: number,
  keyword: string,
  limit: number,
): Promise<string> {
  const rows = await db.libraryItem.findMany({
    where: {
      kind: "file",
      name: { contains: keyword },
      userId,
    },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  if (rows.length === 0) {
    return LIBRARY_SEARCH_EMPTY;
  }
  const lines = rows.map(
    (row) =>
      `- 条目 #${row.id}｜${row.name}（${row.mimeType ?? "未知类型"}${
        row.size != null
          ? `，${Math.max(1, Math.round(row.size / 1024))}KB`
          : ""
      }，更新于 ${row.updatedAt.toISOString().slice(0, 10)}）`,
  );
  return `资料库命中 ${rows.length} 条：\n${lines.join("\n")}`;
}

/** 展示命中：score null = 非相似度量纲命中（BM25-only 进融合，RRF 贡献
 *  分 ~0.02 与 cosine 混排展示误导消费方——review 修复波），抑制「相似
 *  度」段退化为【名（条目 #id）】片段 */
interface DisplayHit {
  sourceName: string;
  text: string;
  score: number | null;
}

/** 命中 →「【名（条目 #id）｜相似度 x.xx】片段」回喂文本（server
 *  library-tools formatHits 同形；孤儿块无 libraryItem 行时回退纯
 *  sourceName，不因回联缺行丢命中） */
function formatHits(
  hits: readonly DisplayHit[],
  entryIdByName: ReadonlyMap<string, number>,
): string {
  return hits
    .map((hit) => {
      const entryId = entryIdByName.get(hit.sourceName);
      const title =
        entryId === undefined
          ? hit.sourceName
          : `${hit.sourceName}（条目 #${entryId}）`;
      const scoreSegment =
        hit.score === null ? "" : `｜相似度 ${hit.score.toFixed(2)}`;
      return `【${title}${scoreSegment}】${hit.text}`;
    })
    .join("\n\n");
}

/** 旧模型块计数（换模型提示行口径）：同用户 library 集合内 model ≠
 *  本次检索模型的块——换模型不静默作废旧块的可见性保障；count 面缺
 *  失（注入 stub）返回 0 静默跳过提示 */
async function countStaleModelChunks(
  db: LibraryToolDb,
  userId: number,
  searchModel: string,
): Promise<number> {
  if (typeof db.vectorChunk.count !== "function") {
    return 0;
  }
  try {
    return await db.vectorChunk.count({
      where: {
        userId,
        collection: LIBRARY_VECTOR_COLLECTION,
        model: { not: searchModel },
      },
    });
  } catch {
    return 0;
  }
}

/** BM25 两路候选（B3 批 Task 5）：片段路（块全文）+ 文件名路（每文件
 *  一文档，chunkId 取该文件首块——文件名命中提升其代表块，融合键与
 *  向量块同一空间）。findMany 面缺失/失败 → 空列表（退纯向量） */
async function collectBm25Candidates(
  db: LibraryToolDb,
  userId: number,
  queryTokens: string[],
  poolSize: number,
): Promise<{ chunkHits: FusedHit[]; nameHits: FusedHit[] }> {
  const empty = { chunkHits: [] as FusedHit[], nameHits: [] as FusedHit[] };
  if (
    queryTokens.length === 0 ||
    typeof db.vectorChunk.findMany !== "function"
  ) {
    return empty;
  }
  let rows: Array<{
    id: number;
    sourceName: string;
    collection: string;
    text: string;
  }>;
  try {
    rows = await db.vectorChunk.findMany({
      where: { userId, collection: LIBRARY_VECTOR_COLLECTION },
      select: { id: true, sourceName: true, collection: true, text: true },
    });
  } catch {
    return empty;
  }
  if (rows.length === 0) {
    return empty;
  }
  // 每文件首块（最小 id）为文件名路代表块，text 回挂首块内容
  const firstChunkByName = new Map<string, { id: number; text: string }>();
  for (const row of [...rows].sort((a, b) => a.id - b.id)) {
    if (!firstChunkByName.has(row.sourceName)) {
      firstChunkByName.set(row.sourceName, { id: row.id, text: row.text });
    }
  }
  const toFused = (hits: Array<Omit<FusedHit, "rank">>): FusedHit[] =>
    hits.map((h, i) => ({ ...h, rank: i + 1 }));
  return {
    chunkHits: toFused(
      rankBm25(
        queryTokens,
        rows.map((row) => ({
          chunkId: row.id,
          sourceName: row.sourceName,
          collection: row.collection,
          text: row.text,
        })),
        poolSize,
      ),
    ),
    nameHits: toFused(
      rankBm25(
        queryTokens,
        [...firstChunkByName.entries()].map(([sourceName, first]) => ({
          chunkId: first.id,
          sourceName,
          collection: LIBRARY_VECTOR_COLLECTION,
          text: sourceName,
        })),
        poolSize,
      ).map((hit) => ({
        ...hit,
        text: firstChunkByName.get(hit.sourceName)?.text ?? hit.text,
      })),
    ),
  };
}

/** 混合融合（Review Focus 5）：rrfFuse 单份 k=60——向量候选池 + BM25
 *  片段/文件名两路 zip 合入单一 fts 列表（两路各自已按分排序，交替
 *  占位防系统性压后）→ 融合切 topK */
function hybridFuse(
  vecHits: VectorHit[],
  chunkHits: FusedHit[],
  nameHits: FusedHit[],
  topK: number,
): FusedHit[] {
  const ftsHits: FusedHit[] = [];
  const len = Math.max(chunkHits.length, nameHits.length);
  for (let i = 0; i < len; i += 1) {
    if (chunkHits[i]) {
      ftsHits.push(chunkHits[i]);
    }
    if (nameHits[i]) {
      ftsHits.push(nameHits[i]);
    }
  }
  const vecFused: FusedHit[] = vecHits.map((hit, i) => ({
    chunkId: hit.chunkId,
    sourceName: hit.sourceName,
    collection: hit.collection,
    text: hit.text,
    score: hit.score,
    rank: i + 1,
  }));
  return rrfFuse(vecFused, ftsHits).slice(0, topK);
}

/** 可选重排（B3 批 Task 5）：启用 reranker 模型时对融合 topK 候选调
 *  rerankDocuments（HTTP 形态同 graph rerank 节点），失败/未配置/空结果
 *  静默跳过（回落融合序） */
async function rerankHits(
  db: LibraryToolDb,
  deps: LibrarySearchToolDeps,
  query: string,
  fused: FusedHit[],
): Promise<FusedHit[] | null> {
  if (
    fused.length === 0 ||
    db.model === undefined ||
    db.provider === undefined
  ) {
    return null;
  }
  try {
    const reranker = await db.model.findFirst({
      where: { enabled: true, type: "reranker" },
      orderBy: { id: "asc" },
      select: { id: true, providerId: true, modelId: true },
    });
    if (!reranker) {
      return null;
    }
    const provider = await db.provider.findUnique({
      where: { id: reranker.providerId },
    });
    if (!provider) {
      return null;
    }
    const results = await rerankDocuments(
      {
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        model: reranker.modelId,
        query,
        documents: fused.map((hit) => hit.text.slice(0, 2000)),
        topN: fused.length,
        extraHeaders: parseExtraHeaderJson(provider.extraHeaders),
        signal: AbortSignal.timeout(RERANK_TIMEOUT_MS),
      },
      deps.rerankFetch,
    );
    if (results.length === 0) {
      return null;
    }
    return results.map((entry) => ({
      ...fused[entry.index],
      score: entry.score,
    }));
  } catch {
    return null; // 重排是增强非依赖——静默跳过
  }
}

/** provider.extraHeaders JSON 串 → 头记录（graph 侧 parseExtraHeaders
 *  同语义的最小内联——本文件纯 Node 契约不引 provider-runtime 的
 *  electron 依赖链） */
function parseExtraHeaderJson(json: string | null): Record<string, string> {
  if (!json) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

export function makeLibrarySearchTool(
  deps: LibrarySearchToolDeps = {},
): ToolDefinition<LibrarySearchArgs> {
  return {
    name: LIBRARY_SEARCH_TOOL_NAME,
    description:
      "检索用户资料库（语义向量检索文件内容，返回命中文件条目与内容" +
      "片段；资料库未建语义索引时降级为文件名关键词匹配）；命中后如需" +
      "读取文件内容，请提示用户在输入框 @ 该文件引用（引用将注入文件全文）",
    parameters: argsSchema,
    kind: "read",
    execute: async (ctx, { query, topK }) => {
      const userId = ctx.userId ?? 0;
      const trimmed = query.trim().slice(0, 100);
      if (!trimmed) {
        return LIBRARY_SEARCH_EMPTY;
      }
      const limit = topK ?? DEFAULT_TOP_K;
      const db = deps.db ?? prisma;
      // 空库短路：无资料库块即无语义索引（不发起向量化）→ 降级文件名版
      const latest = await db.vectorChunk.findFirst({
        where: { userId, collection: LIBRARY_VECTOR_COLLECTION },
        orderBy: { id: "desc" },
        select: { model: true },
      });
      if (!latest) {
        return searchByFilename(db, userId, trimmed, limit);
      }
      // embedding 模型解析（B3 批 Task 4）：显式绑定配置位优先，未配置
      // 回退最新块模型推断（现状）
      const configured = await readConfiguredLibraryEmbeddingModel(db, userId);
      const modelId = configured ?? Number(latest.model);
      if (!Number.isInteger(modelId) || modelId <= 0) {
        return fail(`资料库向量块模型标识异常: ${latest.model}`);
      }
      const searchModel = String(modelId);
      let vectors: number[][];
      try {
        vectors = await (deps.embed ?? defaultEmbed)(modelId, [trimmed]);
      } catch (e) {
        return fail(
          `检索向量化失败: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const queryVector = vectors[0];
      if (!Array.isArray(queryVector) || queryVector.length === 0) {
        return fail("检索向量化返回空向量");
      }
      // 混合检索（B3 批 Task 5）：向量 KNN 候选池 ×5（graph hybridSearch
      // poolSize 同源公式）+ BM25 片段/文件名两路 → rrfFuse（k=60 单份）
      const poolSize = hybridPoolSize(limit);
      const vecHits = await (deps.search ?? searchChunks)({
        userId,
        collection: LIBRARY_VECTOR_COLLECTION,
        model: searchModel,
        queryVector,
        topK: poolSize,
      });
      const { chunkHits, nameHits } = await collectBm25Candidates(
        db,
        userId,
        tokenize(trimmed),
        poolSize,
      );
      const fused = hybridFuse(vecHits, chunkHits, nameHits, limit);
      if (fused.length === 0) {
        // 语义零命中兜底：精确文件名场景再捞一轮
        return searchByFilename(db, userId, trimmed, limit);
      }
      // 可选重排：reranker 模型在配时按 relevance 重排（失败静默跳过）
      const reranked = await rerankHits(db, deps, trimmed, fused);
      // 显示分（review 修复波）：重排生效用 relevance；纯融合序用向量
      // 余弦——BM25-only 命中无余弦可比，RRF 贡献分量纲不同不可冒充
      // 相似度，置 null 抑制分数段（不误导消费 LLM）
      const cosineByChunkId = new Map(
        vecHits.map((hit) => [hit.chunkId, hit.score]),
      );
      const finalHits: DisplayHit[] = (reranked ?? fused).map((hit) => {
        if (reranked !== null) {
          return {
            sourceName: hit.sourceName,
            text: hit.text,
            score: hit.score,
          };
        }
        const cosine = cosineByChunkId.get(hit.chunkId);
        return {
          sourceName: hit.sourceName,
          text: hit.text,
          score: cosine !== undefined ? cosine : null,
        };
      });
      // 命中块回联条目（精确名批量读；folder/他用户行天然排除）
      const entries = await db.libraryItem.findMany({
        where: {
          kind: "file",
          name: { in: finalHits.map((hit) => hit.sourceName) },
          userId,
        },
      });
      let output = formatHits(
        finalHits,
        new Map(entries.map((row) => [row.name, row.id])),
      );
      // 换模型不静默作废旧块：检索模型外的旧模型块计数提示（B3 Task 4）
      const staleCount = await countStaleModelChunks(db, userId, searchModel);
      if (staleCount > 0) {
        output += `\n\n（另有 ${staleCount} 条旧模型块未纳入）`;
      }
      return output;
    },
  };
}
