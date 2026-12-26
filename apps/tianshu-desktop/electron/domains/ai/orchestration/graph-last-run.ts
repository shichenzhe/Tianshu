/**
 * 每个图的最近一次顶层运行（工作流列表第 1 批，设计 §5）：一次批量步骤、两条
 * 查询，与图的数量无关——groupBy 取每个图的最近起始时间，findMany 取整行。
 * 口径：只排除子运行（triggerType 为 subflow）；定时 / 事件 / webhook / 工具触发
 * 的运行都算——不要求 taskId 为空（那是运行入口分组的口径，会把调度器发起的
 * 运行全排除）。同一起始时间有多条时取 id 大的。降级标记读列
 * （`automationRun.degraded`，v21 起由执行核在收尾时写；轨迹被保留策略置空后
 * 仍在，v21 之前的行由迁移回填）。
 */
import prisma from "../../../commons/prisma-client";
import type { RunStatus } from "../../../../src-react/domains/ai/automation/api/automation.api";
import type { GraphLastRun } from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";

/** 某个图的最近一次起始时间（groupBy 的一行） */
interface GraphStart {
  graphId: number;
  startedAt: Date;
}

/** findMany 取回的七列 */
interface LastRunRow {
  id: number;
  graphId: number | null;
  status: string;
  startedAt: Date;
  durationMs: number | null;
  error: string | null;
  degraded: boolean;
}

/**
 * 每个图的最近一次顶层运行：键是图 id；没有运行记录的图不在 Map 里；graphIds
 * 为空时不查库
 */
export async function lastRunsByGraph(
  graphIds: number[],
): Promise<Map<number, GraphLastRun>> {
  if (graphIds.length === 0) return new Map();
  const starts = await latestStarts(graphIds);
  const rows = await latestRows(starts);
  const result = new Map<number, GraphLastRun>();
  for (const row of rows) {
    if (row.graphId === null) continue;
    const current = result.get(row.graphId);
    // 同一起始时间可能取回多条：取 id 大的（不依赖数据库的返回次序）
    if (!current || row.id > current.id) {
      result.set(row.graphId, toLastRun(row));
    }
  }
  return result;
}

/** 每个有运行记录的图的最近起始时间（graphId 为空或最大起始时间缺失的组丢掉） */
async function latestStarts(graphIds: number[]): Promise<GraphStart[]> {
  const groups = await prisma.automationRun.groupBy({
    by: ["graphId"],
    where: { graphId: { in: graphIds }, triggerType: { not: "subflow" } },
    _max: { startedAt: true },
  });
  return groups.flatMap((group) =>
    group.graphId !== null && group._max.startedAt !== null
      ? [{ graphId: group.graphId, startedAt: group._max.startedAt }]
      : [],
  );
}

/** 按起始时间等值取整行（恰好七列）；不排序——归并不依赖返回次序 */
async function latestRows(starts: GraphStart[]): Promise<LastRunRow[]> {
  if (starts.length === 0) return [];
  return prisma.automationRun.findMany({
    where: {
      triggerType: { not: "subflow" },
      OR: starts.map(({ graphId, startedAt }) => ({ graphId, startedAt })),
    },
    select: {
      id: true,
      graphId: true,
      status: true,
      startedAt: true,
      durationMs: true,
      error: true,
      degraded: true,
    },
  });
}

/** 行 → 前端记录（状态列是裸字符串，断言成 RunStatus——先例 toGraphRunRecord） */
function toLastRun(row: LastRunRow): GraphLastRun {
  return {
    id: row.id,
    status: row.status as RunStatus,
    startedAt: row.startedAt.toISOString(),
    durationMs: row.durationMs,
    error: row.error,
    degraded: row.degraded,
  };
}
