/** jsonStringify 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type JsonStringifyNode } from "../../graph-schema";

import {
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** jsonStringify 节点 handler：合法 JSON 对象/数组 → 紧凑规范化；
 * 其余（含数字/布尔/普通文本）→ JSON 字符串字面量（引号换行转义） */
export function makeJsonStringifyNodeHandler(
  node: JsonStringifyNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const source = renderNodePrompt(node.source, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      let output: string;
      try {
        const parsed: unknown = JSON.parse(source);
        output =
          parsed !== null && typeof parsed === "object"
            ? JSON.stringify(parsed)
            : JSON.stringify(source);
      } catch {
        output = JSON.stringify(source);
      }
      await writeNodeRecord(ctx, node, node.source, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, node.source, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
