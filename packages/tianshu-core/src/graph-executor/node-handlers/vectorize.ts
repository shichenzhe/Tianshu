/** vectorize 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type VectorizeNode } from "../../graph-schema";
import { chunkText } from "../../retrieval";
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

/** 向量化入库节点 handler：text 渲染 → 分块 → embedding → 条目级
 * upsert（重跑幂等）→ 回执输出（块数/集合名/条目名） */
export function makeVectorizeNodeHandler(
  node: VectorizeNode,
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
      const text = render(node.text);
      const collection = render(node.collection);
      const sourceName = render(node.sourceName);
      const chunks = chunkText(
        text,
        node.chunkSize ?? 500,
        node.chunkOverlap ?? 100,
      );
      if (chunks.length === 0) {
        throw new GraphNodeFailure(
          node.id,
          "vector_empty_text",
          "入库文本为空（未解析出任何内容）",
        );
      }
      const embedSignal = AbortSignal.any([
        ctx.abort,
        AbortSignal.timeout(node.timeoutMs ?? 120_000),
      ]);
      const vectors = await embedTexts(node.modelId, chunks, embedSignal);
      const modelKey = String(node.modelId);
      await graphExecutor().upsertChunks({
        userId: ctx.userId,
        collection,
        sourceName,
        model: modelKey,
        chunks: chunks.map((chunk, index) => ({
          seq: index,
          text: chunk,
          vector: vectors[index],
        })),
      });
      const output = `已向量化入库：集合「${collection}」条目「${sourceName}」${chunks.length} 块`;
      await writeNodeRecord(ctx, node, sourceName, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(
        ctx,
        node,
        node.collection,
        failure,
        startedAt,
      );
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
