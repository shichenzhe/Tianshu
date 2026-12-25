/**
 * lastRunsByGraph（工作流列表第 1 批）：每个图的最近一次顶层运行。Prisma 用替身
 * （vitest 下跑不了真库），替身按传入的 where 在内存夹具上现算——断的是口径与
 * 归并，不是 SQL 本身（真库证据在同目录的 graph-last-run-realdb.test.ts）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RunRow {
  id: number;
  graphId: number | null;
  taskId: number | null;
  triggerType: string;
  status: string;
  startedAt: Date;
  durationMs: number | null;
  error: string | null;
  graphTrace: string | null;
}
type Where = Record<string, unknown>;

const fixture = vi.hoisted(() => ({ runs: [] as RunRow[] }));
const db = vi.hoisted(() => ({
  automationRun: { groupBy: vi.fn(), findMany: vi.fn() },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: db }));

import { lastRunsByGraph } from "../../electron/domains/ai/orchestration/graph-last-run";

/** 内存版 where 匹配：等值、`{ in }`、`{ not }`、`OR`（够本模块传的形状） */
function matches(run: RunRow, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    const actual = run[key as keyof RunRow];
    if (key === "OR") {
      return (value as Where[]).some((part) => matches(run, part));
    }
    if (value && typeof value === "object" && "in" in value) {
      return (value as { in: unknown[] }).in.includes(actual);
    }
    if (value && typeof value === "object" && "not" in value) {
      return actual !== (value as { not: unknown }).not;
    }
    return actual === value;
  });
}

const run = (over: Partial<RunRow>): RunRow => ({
  id: 1,
  graphId: 1,
  taskId: null,
  triggerType: "manual",
  status: "success",
  startedAt: new Date("2026-12-25T08:00:00.000Z"),
  durationMs: 100,
  error: null,
  graphTrace: null,
  ...over,
});

beforeEach(() => {
  // 调用记录跨用例累积（vitest 配置里没有 clearMocks）：每条用例从零数起
  vi.clearAllMocks();
  fixture.runs = [];
  db.automationRun.groupBy.mockImplementation(
    async ({ by, where }: { by: string[]; where: Where }) => {
      const latest = new Map<number, Date>();
      for (const row of fixture.runs.filter((item) => matches(item, where))) {
        const ownerId = row[by[0] as keyof RunRow] as number;
        if (!latest.has(ownerId) || row.startedAt > latest.get(ownerId)!) {
          latest.set(ownerId, row.startedAt);
        }
      }
      return [...latest].map(([ownerId, startedAt]) => ({
        [by[0]]: ownerId,
        _max: { startedAt },
      }));
    },
  );
  db.automationRun.findMany.mockImplementation(
    async ({ where }: { where: Where }) =>
      fixture.runs.filter((item) => matches(item, where)),
  );
});

describe("lastRunsByGraph", () => {
  it("每个图取最近的一次运行；字段逐个映射", async () => {
    fixture.runs = [
      run({ id: 1, startedAt: new Date("2026-12-20T08:00:00.000Z") }),
      run({ id: 2, graphId: 1, durationMs: 2500, error: null }),
      run({ id: 3, graphId: 2, status: "failed", error: "node:a x: y" }),
    ];
    const result = await lastRunsByGraph([1, 2]);
    expect(result.get(1)).toEqual({
      id: 2,
      status: "success",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 2500,
      error: null,
      degraded: false,
    });
    expect(result.get(2)).toMatchObject({ id: 3, status: "failed" });
  });

  it("子运行不算，定时任务的运行（taskId 非空）要算：两条查询只排除 subflow", async () => {
    fixture.runs = [
      run({ id: 7, graphId: 1, triggerType: "subflow" }),
      run({
        id: 6,
        graphId: 1,
        triggerType: "schedule",
        taskId: 42,
        status: "failed",
      }),
      run({ id: 5, graphId: 1 }),
    ];
    const result = await lastRunsByGraph([1, 2]);
    expect(result.get(1)).toMatchObject({ id: 6, status: "failed" });
    const expected = {
      graphId: { in: [1, 2] },
      triggerType: { not: "subflow" },
    };
    expect(db.automationRun.groupBy.mock.calls[0][0].where).toEqual(expected);
    expect(db.automationRun.findMany.mock.calls[0][0].where).toEqual({
      triggerType: { not: "subflow" },
      OR: [{ graphId: 1, startedAt: new Date("2026-12-25T08:00:00.000Z") }],
    });
  });

  it("同一时刻两条运行：取 id 大的那条", async () => {
    const at = new Date("2026-12-25T08:00:00.000Z");
    fixture.runs = [
      run({ id: 8, startedAt: at }),
      run({ id: 9, startedAt: at, status: "failed" }),
    ];
    expect((await lastRunsByGraph([1])).get(1)).toMatchObject({ id: 9 });
  });

  it("降级：轨迹里有 success + fallback 的条目 → degraded；坏轨迹 / 没有轨迹 → false", async () => {
    const entry = (extra: object) =>
      JSON.stringify([{ id: "a", name: "甲", status: "success", ...extra }]);
    fixture.runs = [
      run({
        id: 1,
        graphTrace: entry({ fallback: { code: "http_500", message: "x" } }),
      }),
      run({ id: 2, graphId: 2, graphTrace: "{not-json" }),
      run({ id: 3, graphId: 3, graphTrace: JSON.stringify([null]) }),
      run({ id: 4, graphId: 4 }),
    ];
    const result = await lastRunsByGraph([1, 2, 3, 4]);
    expect([1, 2, 3, 4].map((id) => result.get(id)?.degraded)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("没有图时不查库；有图时两条查询各一次，与图的数量无关", async () => {
    expect((await lastRunsByGraph([])).size).toBe(0);
    expect(db.automationRun.groupBy).not.toHaveBeenCalled();
    fixture.runs = [run({ id: 1 }), run({ id: 2, graphId: 2 })];
    await lastRunsByGraph([1, 2]);
    expect(db.automationRun.groupBy).toHaveBeenCalledTimes(1);
    expect(db.automationRun.findMany).toHaveBeenCalledTimes(1);
  });

  it("有图但都没有运行记录：结果为空，不取整行（空清单短路）", async () => {
    const result = await lastRunsByGraph([1, 2]);
    expect(result.size).toBe(0);
    expect(db.automationRun.groupBy).toHaveBeenCalledTimes(1);
    expect(db.automationRun.findMany).not.toHaveBeenCalled();
  });
});
