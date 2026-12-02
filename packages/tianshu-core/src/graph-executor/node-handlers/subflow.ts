/** subflow 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { GraphInputValue } from "../../graph-inputs";
import { renderNodePrompt } from "../../graph-prompt";
import { type SubflowNode } from "../../graph-schema";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  runSubflowGraph,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 子工作流/循环节点共用的子图执行：userId 隔离加载 → 循环引用拦截 →
 * 复用完整执行管线（run 归属子图，triggerType=subflow）→ 终点
 * output；子图失败抛 subflow_failed（详情见子图自身运行记录） */
/** 异步子工作流：fire-and-forget 提交（独立 AbortController——父流程
 * 结束/中止不波及子任务），结果只落子工作流运行历史；回执不含 runId
 * （run 行创建在后台，等它返回会退化成同步等待） */
export async function launchAsyncSubflow(
  graphId: number,
  ctx: NodeContext,
  inputs: Record<string, GraphInputValue>,
): Promise<string> {
  void runSubflowGraph(
    "async",
    graphId,
    ctx,
    inputs,
    new AbortController().signal,
  ).catch((e) => {
    // runGraphToResult 已吞错落库；这里仅兜底防未处理拒绝
    graphExecutor().log.warn("异步子工作流异常（已落运行记录）", graphId, e);
  });
  return `已提交异步任务 #${graphId}（后台运行，详情见子工作流运行历史）`;
}

/** 子工作流节点 handler：inputs 键值映射（key=子图变量名，value 支持
 * 模板占位符）→ 子图执行 → 终点 output 即本节点 output */
export function makeSubflowNodeHandler(
  node: SubflowNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    const label = `子工作流 #${node.graphId}`;
    try {
      const inputs: Record<string, GraphInputValue> = {};
      for (const kv of node.inputs) {
        if (kv.key !== "") {
          inputs[kv.key] = renderNodePrompt(kv.value, {
            inputs: state.inputs,
            nodes: state.nodes,
            now: ctx.now,
          });
        }
      }
      const output = node.async
        ? await launchAsyncSubflow(node.graphId, ctx, inputs)
        : await runSubflowGraph(node.id, node.graphId, ctx, inputs);
      await writeNodeRecord(ctx, node, label, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, label, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
