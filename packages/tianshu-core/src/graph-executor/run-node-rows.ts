/**
 * graphRunNode 读侧轮次收敛（C3-b，A3 批 Task 5，2026-11-25）：环图
 * 重入同 (runId, nodeId) 逐轮落新行（round 1..N）后，按 run 取节点行
 * 的既有读方（desktop graph.repo listRunNodes ↔ server
 * automation.repository listRunNodes，跨对落位的 mirror 实现）需收敛
 * 为「同 nodeId 取末行」以维持单轮 run 的旧 wire 形态——单轮恒等
 * （一行进一行出），多轮取最大 round（id 升序输入下末行即最大 round，
 * 与旧「upsert 覆盖末轮为准」的展示语义一致），并在行上透出 round
 * 供 UI ×N 徽标消费。单份居 core，双端 repo 共用（DRY）。
 */

/**
 * 同 nodeId 取最后一行（输入须按 id 升序——轮次行按执行序自增，末行
 * 即最大 round）；输出保持各节点首次出现序（单轮 run 与旧行为逐字节
 * 一致）。纯函数零依赖。
 */
export function latestRoundRows<T extends { nodeId: string }>(rows: T[]): T[] {
  const order: string[] = [];
  const latest = new Map<string, T>();
  for (const row of rows) {
    if (!latest.has(row.nodeId)) {
      order.push(row.nodeId);
    }
    latest.set(row.nodeId, row);
  }
  return order.map((nodeId) => latest.get(nodeId)!);
}
