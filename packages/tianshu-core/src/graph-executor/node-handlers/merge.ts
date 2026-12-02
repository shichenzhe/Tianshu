/** merge 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type MergeNode } from "../../graph-schema";

import {
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 聚合节点 handler：多上游输出按模板聚合为单 output（多入边天然
 * 等待全部上游完成——LangGraph 拓扑同步，state.nodes 已含各上游结果） */
export function makeMergeNodeHandler(
  node: MergeNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const output = renderNodePrompt(node.template, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      await writeNodeRecord(ctx, node, "聚合", output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, "聚合", failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
