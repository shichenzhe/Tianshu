/**
 * graphRunNode 读侧轮次排序（C3-b/A3 批 Task 5 落每轮行存储；C2 批
 * Task 3，2026-11-29 收敛放开）：环图重入同 (runId, nodeId) 逐轮落新行
 * （round 1..N）后，按 run 取节点行通道（desktop graph.repo listRunNodes
 * ↔ server automation.repository listRunNodes，跨对落位的 mirror 实现）
 * 不再收敛为「同 nodeId 取末行」——全轮行透出（每轮全文可独立钻取），
 * 仅保证排序：每 nodeId 的最大 round 行组内居首（旧消费方 find() 仍命中
 * 末轮，relay 远端版本 skew 降级消除——同 nodeId 首行恒末轮）；各节点
 * 头行位置保持首次出现序（单轮 run 与旧 wire 形态逐字节一致），早轮行
 * 按输入序尾随。单份居 core，双端 repo 共用（DRY）。
 */

/**
 * 全轮行排序：输入须按 id 升序（轮次行按执行序自增）。每 nodeId 取
 * 最大 round 行（round 缺席视为未知——同 nodeId 末位输入行胜，id 升序
 * 下即末轮）置于该节点首次出现的位置，其余轮次行按输入序尾随。
 * 纯函数零依赖。
 */
export function allRoundsLatestFirst<
  T extends { nodeId: string; round?: number },
>(rows: T[]): T[] {
  const order: string[] = [];
  const head = new Map<string, T>();
  const headRows = new Set<T>();
  for (const row of rows) {
    const current = head.get(row.nodeId);
    if (current === undefined) {
      order.push(row.nodeId);
      head.set(row.nodeId, row);
      headRows.add(row);
    } else if ((row.round ?? -Infinity) >= (current.round ?? -Infinity)) {
      head.set(row.nodeId, row);
      headRows.delete(current);
      headRows.add(row);
    }
  }
  const heads = order.map((nodeId) => head.get(nodeId)!);
  const tails = rows.filter((row) => !headRows.has(row));
  return [...heads, ...tails];
}
