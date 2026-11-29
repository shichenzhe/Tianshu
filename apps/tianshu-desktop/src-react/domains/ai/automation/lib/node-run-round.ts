// src-react/domains/ai/automation/lib/node-run-round.ts
/**
 * trace 条目 ↔ graphRunNode 每轮行匹配（C2 批 Task 3，2026-11-29）：
 * runNodes 全轮行放开后，多轮节点每轮全文独立钻取。trace 同 nodeId 逐
 * 执行出现，完成态条目（success/failed）序数 = graphRunNode round 口径
 * （skipped/interrupted 无节点行，不计轮不占轮）；按 (nodeId, round)
 * 精确匹配各自轮次行。单行遗留形态（A3 前老 run：单行 round=1 承载
 * 末次执行）仅末次完成态 occurrence 回落同 nodeId 行——早期轮不冒充
 * 末轮全文（设计者裁定 2026-11-23 延续）。GraphRunTraceView 与
 * node-run-dialog 共用（DRY）；入参结构化（不 import 组件类型，零环）。
 */

type TraceLike = { id: string; status: string };

/** 完成态条目（有节点行可下钻全文的 status）——skipped/interrupted 无行 */
function isDrillable(entry: TraceLike): boolean {
  return entry.status === "success" || entry.status === "failed";
}

/** 条目在同 nodeId 完成态条目中的轮次序数（1 起；非完成态/越界 0） */
export function occurrenceRound(
  trace: readonly TraceLike[],
  index: number,
): number {
  const entry = trace[index];
  if (!entry || !isDrillable(entry)) {
    return 0;
  }
  let round = 0;
  for (let i = 0; i <= index; i += 1) {
    if (trace[i].id === entry.id && isDrillable(trace[i])) {
      round += 1;
    }
  }
  return round;
}

/** 本条目是否为同 nodeId 末次完成态 occurrence（单行遗留形态的全文资格） */
export function isLastDrillableOccurrence(
  trace: readonly TraceLike[],
  index: number,
): boolean {
  const entry = trace[index];
  if (!entry || !isDrillable(entry)) {
    return false;
  }
  for (let i = index + 1; i < trace.length; i += 1) {
    if (trace[i].id === entry.id && isDrillable(trace[i])) {
      return false;
    }
  }
  return true;
}

/** 同 nodeId 完成态条目总数（多执行节点判定——早轮无行提示的门） */
export function drillableOccurrenceCount(
  trace: readonly TraceLike[],
  nodeId: string,
): number {
  let count = 0;
  for (const entry of trace) {
    if (entry.id === nodeId && isDrillable(entry)) {
      count += 1;
    }
  }
  return count;
}

/** 同 nodeId 轮数（graphRunNode 行数 = 已完成轮数）——×N 徽标口径 */
export function nodeRoundCount<Row extends { nodeId: string }>(
  rows: readonly Row[] | undefined | null,
  nodeId: string,
): number {
  return rows?.filter((row) => row.nodeId === nodeId).length ?? 0;
}

/**
 * occurrence 下标 → graphRunNode 行：多轮行按 (nodeId, round) 精确命中
 * 自己的轮次行；单行遗留（唯一行）仅末次完成态 occurrence 回落命中；
 * 多轮但 round 行缺席（gap/远端 skew 防御）末次完成态 occurrence 回落
 * 最大 round 行。其余情形 undefined（调用方回落 trace 预览）。
 */
export function matchNodeRunRow<Row extends { nodeId: string; round?: number }>(
  rows: readonly Row[] | undefined | null,
  trace: readonly TraceLike[],
  index: number,
): Row | undefined {
  const nodeId = trace[index]?.id;
  if (!rows || nodeId === undefined) {
    return undefined;
  }
  const rowsForNode = rows.filter((row) => row.nodeId === nodeId);
  if (rowsForNode.length === 0) {
    return undefined;
  }
  if (rowsForNode.length === 1) {
    // 单行：真单轮（唯一完成态 occurrence）或老 run 遗留单行——仅末次
    // 完成态 occurrence 命中，早期轮不冒充
    return isLastDrillableOccurrence(trace, index) ? rowsForNode[0] : undefined;
  }
  const round = occurrenceRound(trace, index);
  if (round === 0) {
    return undefined;
  }
  const exact = rowsForNode.find((row) => (row.round ?? 1) === round);
  if (exact) {
    return exact;
  }
  // round 行缺席防御：仅末次完成态 occurrence 回落最大 round 行
  return isLastDrillableOccurrence(trace, index)
    ? rowsForNode.reduce((max, row) =>
        (row.round ?? 1) > (max.round ?? 1) ? row : max,
      )
    : undefined;
}
