/** approve 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type ApproveNode } from "../../graph-schema";
import { interrupt } from "@langchain/langgraph";

import {
  isGraphInterrupt,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 审批挂起节点 handler（A1 批 Task 4 HITL）：summary 模板渲染进
 * interrupt payload → interrupt() 挂起（首轮抛 GraphInterrupt 由
 * LangGraph checkpoint 接住，invoke 带 __interrupt__ 返回；恢复轮
 * handler 自顶重执行、interrupt() 调用点返回 Command resume 决议值）。
 * 决议 `=== true` 收窄（reject 哨兵/异常值一律落拒绝安全侧）→
 * route/output "true"/"false"（条件边分支语义与 condition 同构）。
 * GraphInterrupt 穿透本 handler catch（吞掉即静默直通，probe 实证） */
export function makeApproveNodeHandler(
  node: ApproveNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const summary = renderNodePrompt(node.summary, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const decision = interrupt({ nodeId: node.id, summary });
      const approved = decision === true;
      const output = approved ? "true" : "false";
      await writeNodeRecord(ctx, node, summary, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output, route: output });
    } catch (e) {
      // 穿透守卫（plan Review Focus 3）：挂起控制流先于失败归因重抛
      if (isGraphInterrupt(e)) {
        throw e;
      }
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, node.summary, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
