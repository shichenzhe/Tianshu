/** hybridSearch 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type HybridSearchNode } from "../../graph-schema";
import { rrfFuse, tokenize, type FusedHit } from "../../retrieval";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { embedTexts, graphExecutor } from "../executor";

import {
  GraphNodeFailure,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 混合检索节点 handler：三模式分路——keyword（FTS BM25）/semantic
 * （余弦）/hybrid（两路并行 RRF 融合，候选池 max(50, topK×5)）；空词元
 * FTS 路短路；hits 旁路落 state（rerank 消费）。任一路失败即节点失败
 * （不静默降级）。导出供测试（handler 级直调，先例 embedTexts） */
export function makeHybridSearchNodeHandler(
  node: HybridSearchNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const render = (text: string) =>
        renderNodePrompt(text, {
          inputs: state.inputs,
          nodes: state.nodes,
          now: ctx.now,
        });
      const query = render(node.searchQuery);
      const collection = render(node.collection ?? "");
      const needsEmbedding = node.mode !== "keyword";
      if (needsEmbedding && node.modelId === undefined) {
        throw new GraphNodeFailure(
          node.id,
          "hybrid_model_missing",
          "semantic/hybrid 模式须选择 embedding 模型（keyword 模式无需）",
        );
      }
      const signal = AbortSignal.any([
        ctx.abort,
        AbortSignal.timeout(node.timeoutMs ?? 120_000),
      ]);
      const poolSize = Math.max(50, (node.topK ?? 5) * 5);
      const queryTokens = tokenize(query);

      let ftsHits: FusedHit[] = [];
      let vecHits: FusedHit[] = [];
      if (node.mode === "keyword") {
        ftsHits = await graphExecutor().searchFts({
          userId: ctx.userId,
          collection,
          queryTokens,
          limit: node.topK ?? 5,
        });
      } else {
        // hybrid：embedding 与 FTS 两路同时发起（候选池各自取满再融合）
        const embedPromise = embedTexts(node.modelId!, [query], signal);
        const ftsPromise =
          node.mode === "hybrid"
            ? graphExecutor().searchFts({
                userId: ctx.userId,
                collection,
                queryTokens,
                limit: poolSize,
              })
            : Promise.resolve([] as FusedHit[]);
        void ftsPromise.catch(() => {}); // 先败护栏：占位 handler 防 unhandled rejection；错误仍经下方 await 抛出驱动节点失败
        const [queryVector] = await embedPromise; // 任一 reject 即节点失败
        ftsHits = await ftsPromise;
        vecHits = (
          await graphExecutor().searchChunks({
            userId: ctx.userId,
            collection,
            model: String(node.modelId!),
            queryVector,
            topK: node.mode === "hybrid" ? poolSize : (node.topK ?? 5),
          })
        ).map((hit) => ({ ...hit, chunkId: hit.chunkId, rank: 0 }));
      }

      const fused =
        node.mode === "hybrid"
          ? rrfFuse(vecHits, ftsHits).slice(0, node.topK ?? 5)
          : (node.mode === "keyword" ? ftsHits : vecHits)
              .slice(0, node.topK ?? 5)
              .map((hit, i) => ({ ...hit, rank: i + 1 }));
      const label = node.mode === "semantic" ? "相似度" : "相关度";
      const output = fused
        .map(
          (hit) =>
            `【${hit.sourceName}｜${label} ${hit.score.toFixed(2)}】${hit.text}`,
        )
        .join("\n\n");
      await writeNodeRecord(ctx, node, query, output, startedAt);
      ctx.trace.push(
        traceSuccess(node, startedAt, {
          output,
          hitsPreview: JSON.stringify(fused).slice(0, 2000),
        }),
      );
      return toNodeUpdate(node.id, { output, hits: fused });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(
        ctx,
        node,
        node.searchQuery,
        failure,
        startedAt,
      );
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
