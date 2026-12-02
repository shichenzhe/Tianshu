/** vectorSearch 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type VectorSearchNode } from "../../graph-schema";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { embedTexts, graphExecutor } from "../executor";

import {
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 语义检索节点 handler：query → embedding → 同模型余弦 topK →
 * 「【条目名】片段」多段（对齐 librarySearch 输出形态，接 AI 节点） */
export function makeVectorSearchNodeHandler(
  node: VectorSearchNode,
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
      const embedSignal = AbortSignal.any([
        ctx.abort,
        AbortSignal.timeout(node.timeoutMs ?? 120_000),
      ]);
      const [queryVector] = await embedTexts(
        node.modelId,
        [query],
        embedSignal,
      );
      const hits = await graphExecutor().searchChunks({
        userId: ctx.userId,
        collection,
        model: String(node.modelId),
        queryVector,
        topK: node.topK ?? 5,
      });
      const output = hits
        .map(
          (hit) =>
            `【${hit.sourceName}｜相似度 ${hit.score.toFixed(2)}】${hit.text}`,
        )
        .join("\n\n");
      await writeNodeRecord(ctx, node, query, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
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
