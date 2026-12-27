/**
 * 失败转降级（2026-12-24 并行汇合与出错隔离设计，批次 1，§6.2 / §6.3）：
 * 节点配了 onError=defaultValue 且运行没被中止时，节点失败不改写成 run
 * 失败——以 errorOutput 作为节点输出继续下游。整图运行的节点包装层
 * （executor.ts wrapNodeHandler）与单节点测试（testSingleNode）共用这一
 * 份；各节点 handler 只管失败留痕并重抛。不进 index.ts 的导出面。
 */
import { type GraphRunState } from "../graph-compiler";
import { type GraphNode } from "../graph-schema";
import { graphExecutor, type TestSingleNodeResult } from "./executor";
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

/** 降级留痕：trace 条目的 fallback 与节点行 fallbackJson 同形 */
type NodeFallback = { code: string; message: string };

/**
 * 失败转降级：把失败行原地改写成成功行、摘掉刚落的失败条目、trace 记
 * 一条带 fallback 的 success，返回本节点的状态更新。条件不满足（没配
 * 默认值 / 运行已被中止）或失败行改写落库失败时返回 null，调用方照常
 * 抛出——按节点失败收尾。改写先于摘条：摘了条再落库抛错，这个节点会
 * 被收尾补成「跳过」。traceFrom 是本节点开始执行时 ctx.trace 的长度——
 * 并行时别的节点的条目会插在后面，本节点的失败条目只在这个范围里找。
 */
export async function degradeToDefault(
  node: GraphNode,
  failure: GraphNodeFailure,
  ctx: NodeContext,
  traceFrom: number,
): Promise<Partial<GraphRunState> | null> {
  if (node.onError !== "defaultValue" || ctx.abort.aborted) return null;
  const fallback = { code: failure.code, message: failure.message };
  const output = node.errorOutput ?? "";
  const startedAt = degradeStartedAt(ctx, node.id, traceFrom);
  if (!(await rewriteFailureRow(ctx, node, startedAt, output, fallback))) {
    return null;
  }
  popOwnFailure(ctx, node.id, traceFrom);
  ctx.trace.push({ ...traceSuccess(node, startedAt, { output }), fallback });
  return toNodeUpdate(node.id, { output });
}

/** 降级沿用的开始时间：失败行的定位标记是行键与开始时间的来源，先取
 *  它；没有标记（handler 没写失败行）时取本节点失败条目的——只找不摘，
 *  摘条要等改写落库成功；再没有取现在 */
function degradeStartedAt(
  ctx: NodeContext,
  nodeId: string,
  traceFrom: number,
): number {
  const mark = ctx.failureMarks.get(nodeId);
  if (mark !== undefined) return mark.startedAt;
  const at = ownFailureAt(ctx, nodeId, traceFrom);
  return at < 0 ? Date.now() : Date.parse(ctx.trace[at].startedAt);
}

/** 本节点的失败条目的下标：从 ctx.trace 末尾倒着找下标不早于 traceFrom、
 *  id 是本节点、状态 failed 的那一条；找不到返回 -1，别的节点的条目不动 */
function ownFailureAt(
  ctx: NodeContext,
  nodeId: string,
  traceFrom: number,
): number {
  for (let at = ctx.trace.length - 1; at >= traceFrom; at -= 1) {
    const entry = ctx.trace[at];
    if (entry.id === nodeId && entry.status === "failed") return at;
  }
  return -1;
}

/** 摘掉本节点的失败条目（找法见 ownFailureAt）；找不到就不摘 */
function popOwnFailure(
  ctx: NodeContext,
  nodeId: string,
  traceFrom: number,
): void {
  const at = ownFailureAt(ctx, nodeId, traceFrom);
  if (at >= 0) ctx.trace.splice(at, 1);
}

/** 失败行原地改写成成功行：有定位标记（ctx.failureMarks，取走即删）就
 *  用同一个 (runId, nodeId, round) 键覆盖刚写的失败行；handler 没写失败
 *  行时新写一行。落库抛错不外抛——记一条日志、返回 false，调用方按节点
 *  失败收尾（失败条目不摘、失败行不动，运行错误仍是节点自己的） */
async function rewriteFailureRow(
  ctx: NodeContext,
  node: GraphNode,
  startedAt: number,
  output: string,
  fallback: NodeFallback,
): Promise<boolean> {
  if (ctx.runId === null) return true; // 单节点测试即席，不落行
  const mark = ctx.failureMarks.get(node.id);
  ctx.failureMarks.delete(node.id);
  try {
    await persistDegradedRow(ctx, node, mark, startedAt, output, fallback);
    return true;
  } catch (e) {
    logRewriteFailure(ctx, node, e);
    return false;
  }
}

/** 改写落库：有定位标记就覆盖刚写的失败行，没有就新写一行 */
async function persistDegradedRow(
  ctx: NodeContext,
  node: GraphNode,
  mark: NodeFailureMark | undefined,
  startedAt: number,
  output: string,
  fallback: NodeFallback,
): Promise<void> {
  if (mark === undefined) {
    await writeNodeRecord(ctx, node, "", output, startedAt, { fallback });
    return;
  }
  await overwriteFailureRow(ctx, node, mark, startedAt, output, fallback);
}

/** 改写落库失败的日志：落库错误不能丢——随后按节点失败收尾，runGraph
 *  的 catch 记的是节点自己的错误，不是这一条 */
function logRewriteFailure(
  ctx: NodeContext,
  node: GraphNode,
  e: unknown,
): void {
  graphExecutor().log.error(
    "失败转降级时改写节点行落库失败，按节点失败收尾",
    `node=${node.id}`,
    `run=${ctx.runId}`,
    e,
  );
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
  fallback: NodeFallback,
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

/** 单节点测试的成功结果：output 取本节点的状态更新；fallback 与 truncated
 *  取 trace 末条（末条属于本节点时才带——降级只在那里留痕；带 truncated =
 *  末轮被长度上限截断，节点仍成功）；errorOutput 是循环节点 handler 返回
 *  的死信（onItemError=continue 跳过的失败项清单），有才带——与节点配置里
 *  的 errorOutput（降级用的默认值）不是一回事 */
export function singleNodeOutcome(
  nodeId: string,
  update: Partial<GraphRunState>,
  trace: TraceEntry[],
): TestSingleNodeResult {
  const output = update.nodes?.[nodeId]?.output ?? "";
  const errorOutput = update.nodes?.[nodeId]?.errorOutput;
  const own = trace[trace.length - 1];
  const last = own?.id === nodeId ? own : undefined;
  return {
    ok: true,
    output,
    ...(last?.fallback ? { fallback: last.fallback } : {}),
    ...(last?.truncated ? { truncated: true } : {}),
    ...(errorOutput !== undefined ? { errorOutput } : {}),
  };
}
