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

/** 聚合节点（kind:merge）：多上游输出按模板聚合为单 output。注意多入边
 * 不等齐——并行支路跳数不同时，先完成的支路就会触发本节点一次，那时
 * state.nodes 只含已完成的支路（「等所有上游分支完成」见 2026-12-24
 * 并行汇合设计，批次 2 起支持） */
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
