/** condition 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type ConditionNode } from "../../graph-schema";

import {
  evalCondition,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 条件分支节点 handler（Coze Choice 式）：分支按序评估（内含条件 AND，
 * source/value 均经模板渲染），首个命中 → route=分支名；全不中且配置
 * fallback → route=fallback；否则不写 route（条件边回落 __fallback__→
 * END）。output=命中分支名（或空），trace/消息照常 */
export function makeConditionNodeHandler(
  node: ConditionNode,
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
      let matched: string | null = null;
      for (const branch of node.branches) {
        const hit = branch.conditions.every((cond) =>
          evalCondition(
            render(cond.source),
            cond.operator,
            cond.value === undefined ? "" : render(cond.value),
          ),
        );
        if (hit) {
          matched = branch.name;
          break;
        }
      }
      if (matched === null && node.fallback) {
        matched = node.fallback;
      }
      const output = matched ?? "";
      const summary = node.branches
        .map((b) => `${b.name}: ${b.conditions.length} 条件`)
        .join("; ");
      await writeNodeRecord(
        ctx,
        node,
        `条件判断（${summary}${node.fallback ? `；兜底: ${node.fallback}` : ""}）`,
        output,
        startedAt,
      );
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return matched
        ? toNodeUpdate(node.id, { output, route: matched })
        : toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, "条件判断", failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
