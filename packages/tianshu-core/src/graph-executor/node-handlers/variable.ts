/** variable 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type VariableNode } from "../../graph-schema";

import {
  applyVariableTransforms,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 变量节点 handler：多变量赋值（source 渲染 + 操作链）→ JSON 对象 */
export function makeVariableNodeHandler(
  node: VariableNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    const render = (text: string) =>
      renderNodePrompt(text, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
    try {
      const result: Record<string, string | number> = {};
      for (const assignment of node.assignments) {
        result[assignment.name] = applyVariableTransforms(
          render(assignment.source),
          assignment.ops,
          ctx.now,
        );
      }
      const output = JSON.stringify(result);
      await writeNodeRecord(ctx, node, "变量赋值", output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, "变量赋值", failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
