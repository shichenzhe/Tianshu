/**
 * 失败转降级（2026-12-24 并行汇合与出错隔离设计，批次 1，§6.2 / §6.3）：
 * 节点配了 onError=defaultValue 且运行没被中止时，节点失败不改写成 run
 * 失败——以 errorOutput 作为节点输出继续下游。整图运行的节点包装层
 * （executor.ts wrapNodeHandler）与单节点测试（testSingleNode）共用这一
 * 份；各节点 handler 只管失败留痕并重抛。不进 index.ts 的导出面。
 */
import { type GraphRunState } from "../graph-compiler";
import { type GraphNode } from "../graph-schema";
import type { TestSingleNodeResult } from "./executor";
import {
  nodeRecordData,
  toNodeUpdate,
  traceSuccess,
  upsertNodeRecord,
  writeNodeRecord,
  type GraphNodeFailure,
  type NodeContext,
  type NodeFailureMark,
  type TraceEntry,
} from "./node-support";

/**
 * 失败转降级：摘掉刚落的失败条目、把失败行原地改写成成功行、trace 记
 * 一条带 fallback 的 success，返回本节点的状态更新。条件不满足（没配
 * 默认值 / 运行已被中止）返回 null，调用方照常抛出。traceFrom 是本节点
 * 开始执行时 ctx.trace 的长度——并行时别的节点的条目会插在后面，本节点
 * 的失败条目只在这个范围里找。
 */
export async function degradeToDefault(
  node: GraphNode,
  failure: GraphNodeFailure,
  ctx: NodeContext,
  traceFrom: number,
): Promise<Partial<GraphRunState> | null> {
  if (node.onError !== "defaultValue" || ctx.abort.aborted) return null;
  const popped = popOwnFailure(ctx, node.id, traceFrom);
  const startedAt = popped ? Date.parse(popped.startedAt) : Date.now();
  const fallback = { code: failure.code, message: failure.message };
  const output = node.errorOutput ?? "";
  await rewriteFailureRow(ctx, node, startedAt, output, fallback);
  ctx.trace.push({ ...traceSuccess(node, startedAt, { output }), fallback });
  return toNodeUpdate(node.id, { output });
}

/** 摘掉本节点的失败条目：从 ctx.trace 末尾倒着找下标不早于 traceFrom、
 *  id 是本节点、状态 failed 的那一条，取走并返回；找不到返回 undefined，
 *  别的节点的条目不动 */
function popOwnFailure(
  ctx: NodeContext,
  nodeId: string,
  traceFrom: number,
): TraceEntry | undefined {
  for (let at = ctx.trace.length - 1; at >= traceFrom; at -= 1) {
    const entry = ctx.trace[at];
    if (entry.id === nodeId && entry.status === "failed") {
      ctx.trace.splice(at, 1);
      return entry;
    }
  }
  return undefined;
}

/** 失败行原地改写成成功行：有定位标记（ctx.failureMarks，取走即删）就
 *  用同一个 (runId, nodeId, round) 键覆盖刚写的失败行；handler 没写失败
 *  行时新写一行 */
async function rewriteFailureRow(
  ctx: NodeContext,
  node: GraphNode,
  startedAt: number,
  output: string,
  fallback: { code: string; message: string },
): Promise<void> {
  if (ctx.runId === null) return; // 单节点测试即席，不落行
  const mark = ctx.failureMarks.get(node.id);
  ctx.failureMarks.delete(node.id);
  if (mark === undefined) {
    await writeNodeRecord(ctx, node, "", output, startedAt, { fallback });
    return;
  }
  await overwriteFailureRow(ctx, node, mark, startedAt, output, fallback);
}

/** 按定位标记覆盖失败行：行数据带回失败时的输入与轮次（同一个键，所以
 *  覆盖的是刚写的那一行），并显式清空 errorJson——宿主的 upsert 对
 *  undefined 不落库 */
async function overwriteFailureRow(
  ctx: NodeContext,
  node: GraphNode,
  mark: NodeFailureMark,
  startedAt: number,
  output: string,
  fallback: { code: string; message: string },
): Promise<void> {
  const data = await nodeRecordData(
    ctx,
    node,
    "success",
    mark.input,
    output,
    startedAt,
    { fallback },
    mark.round,
  );
  await upsertNodeRecord({ ...data, errorJson: null });
}

/** 单节点测试的成功结果：output 取本节点的状态更新；fallback 取 trace
 *  末条（末条属于本节点时才带——降级只在那里留痕）；errorOutput 是循环节
 *  点 handler 返回的死信（onItemError=continue 跳过的失败项清单），有才
 *  带——与节点配置里的 errorOutput（降级用的默认值）不是一回事 */
export function singleNodeOutcome(
  nodeId: string,
  update: Partial<GraphRunState>,
  trace: TraceEntry[],
): TestSingleNodeResult {
  const output = update.nodes?.[nodeId]?.output ?? "";
  const errorOutput = update.nodes?.[nodeId]?.errorOutput;
  const last = trace[trace.length - 1];
  const fallback = last?.id === nodeId ? last.fallback : undefined;
  return {
    ok: true,
    output,
    ...(fallback ? { fallback } : {}),
    ...(errorOutput !== undefined ? { errorOutput } : {}),
  };
}
