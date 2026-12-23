/**
 * overview 纯函数单测（DR 批4 Task 2，electron/domains/ai/uitest/overview.ts；
 * 规格 DR48–DR51，裁定 B4-1 至 B4-6）：时间窗（含今天、本地日历日、跨年）、
 * 连续失败、活动面（两个周期分开数、通过率只除已收口的运行、每天一桶、
 * 失败原因的排序与归并）、健康面（四个计数、「需要关注」三段的成员、次序
 * 与行上的字段、停用不参与、运行被清理的两种情形——部分清理的不算「没有运行
 * 记录」、全部清理的按 neverRun 列出）与 computeOverview 的装配。`.ts` 单测
 * 不在类型门内——夹具照样写全类型。
 * 口径备忘：`failing` 与 `flaky` 两张卡不是互斥集合——最新一次失败、近窗里
 * 又时过时不过的用例两边都计（接口注释「已启用、最近一次已收口的运行是
 * failed 或 error」）；「需要关注」按门槛归段——连续 ≥ 2 归 ①，否则归 ②。
 */
import { flakeSummaryOf } from "@tianshu/core";
import { describe, expect, it } from "vitest";
import type {
  CaseRunStat,
  UitestRunStatus,
} from "../../electron/domains/ai/uitest/uitest.repo";
import {
  buildHealth,
  computeOverview,
  overviewWindow,
  summarizeActivity,
  trailingFailures,
  type OverviewAttentionItem,
  type OverviewCaseRow,
  type OverviewRunRow,
} from "../../electron/domains/ai/uitest/overview";

/** 2026-12-22 10:30（本地时间） */
const NOW = new Date(2026, 11, 22, 10, 30);
/** 2026 年某月某日（monthIndex 从 0 起）的本地时刻 */
const at = (m: number, d: number, h = 0, min = 0) =>
  new Date(2026, m, d, h, min);
const run = (
  startedAt: Date,
  status: OverviewRunRow["status"],
  triggerType: OverviewRunRow["triggerType"] = "replay",
  failureCategory: OverviewRunRow["failureCategory"] = null,
): OverviewRunRow => ({
  caseId: 1,
  status,
  triggerType,
  startedAt,
  failureCategory,
});
const caseRow = (
  id: number,
  overrides: Partial<OverviewCaseRow> = {},
): OverviewCaseRow => ({
  id,
  name: `用例${id}`,
  enabled: true,
  priority: null,
  lastRunId: null,
  lastRunAt: null,
  ...overrides,
});
const stat = (
  caseId: number,
  statuses: CaseRunStat["statuses"],
): CaseRunStat => ({
  caseId,
  statuses,
  lastDurationMs: null,
  flaky: flakeSummaryOf(statuses).flaky,
});
/** 同一个状态重复 n 次（新 → 旧的近窗里连着 n 次同状态） */
const times = (status: UitestRunStatus, n: number): UitestRunStatus[] =>
  Array<UitestRunStatus>(n).fill(status);

// —— 三个 describe 与 computeOverview 共用的固定夹具 ————————————————————

/** 近 7 天的运行：上一周期之前 1 条、上一周期 2 条、当前周期 5 条、进行中 1 条 */
const ROWS: OverviewRunRow[] = [
  run(at(11, 8, 23, 59), "passed"), // 上一周期之前：两边都不算
  run(at(11, 9, 8), "failed", "schedule", "assertion"), // 上一周期
  run(at(11, 15, 23, 59), "error", "replay", "timeout"), // 上一周期
  run(at(11, 16, 0), "passed"), // 当前周期第一天 00:00
  run(at(11, 16, 23, 59), "failed", "schedule", "selector"),
  run(at(11, 17, 0), "passed", "ai"),
  run(at(11, 20, 10), "failed", "heal", null), // 没有类别 → 其他
  run(at(11, 22, 9), "passed"),
  run(at(11, 22, 10), "running"), // 进行中：不进任何数字
];

/** 十个用例（caseRow 的缺省是已启用；3 号与 8 号停用） */
const CASES: OverviewCaseRow[] = [
  caseRow(1, { lastRunId: 101 }),
  caseRow(2),
  caseRow(3, { enabled: false }),
  caseRow(4),
  caseRow(5),
  caseRow(6, { priority: 0 }),
  caseRow(7),
  caseRow(8, { enabled: false }),
  caseRow(9),
  caseRow(10),
];

/** CASES 的近窗（新 → 旧） */
const STATS: CaseRunStat[] = [
  stat(1, ["failed", "failed"]),
  stat(2, ["failed"]),
  stat(3, ["failed", "failed", "failed"]),
  stat(4, ["error", "error"]),
  stat(5, ["failed", "passed", "passed"]),
  stat(6, []),
  stat(7, []),
  stat(8, []),
  stat(9, ["failed", "failed", "failed"]),
  stat(10, times("failed", 10)),
];

describe("overviewWindow（DR48）", () => {
  it("近 7 天：含今天、从今天零点往前 6 天起；上一周期再往前 7 天", () => {
    const window = overviewWindow(7, NOW);
    expect(window.from).toEqual(at(11, 16));
    expect(window.prevFrom).toEqual(at(11, 9));
    expect(window.to).toBe(NOW);
    expect(window.days).toBe(7);
  });

  it("近 30 天同理", () => {
    const window = overviewWindow(30, NOW);
    expect(window.from).toEqual(at(10, 23));
    expect(window.prevFrom).toEqual(at(9, 24));
  });

  it("跨年", () => {
    const window = overviewWindow(7, new Date(2026, 0, 3, 8));
    expect(window.from).toEqual(new Date(2025, 11, 28));
    expect(window.prevFrom).toEqual(new Date(2025, 11, 21));
  });
});

describe("trailingFailures（DR49、DR51）", () => {
  const CASE_TABLE: ReadonlyArray<
    [string, readonly UitestRunStatus[], number]
  > = [
    ["空窗", [], 0],
    ["最新一次通过", ["passed", "failed"], 0],
    ["连续两次失败", ["failed", "failed", "passed"], 2],
    ["异常也算失败", ["error", "failed", "passed"], 2],
    ["遇到通过就停", ["failed", "passed", "failed"], 1],
    // 纯函数不截断——窗口由 caseRunStats 的 SQL 管
    ["十五次失败", times("failed", 15), 15],
  ];

  it.each(CASE_TABLE)("trailingFailures：%s", (_name, statuses, expected) => {
    expect(trailingFailures(statuses)).toBe(expected);
  });
});

describe("summarizeActivity（DR49、DR50）", () => {
  const WINDOW = overviewWindow(7, NOW);

  it("两个周期分开数，边界含头", () => {
    const out = summarizeActivity(ROWS, WINDOW);
    expect(out.runs).toBe(5);
    expect(out.prevRuns).toBe(2);
    expect(out.passed).toBe(3);
    expect(out.failed).toBe(2);
    expect(out.error).toBe(0);
    expect(out.byTrigger).toEqual({ replay: 2, ai: 1, heal: 1, schedule: 1 });
  });

  it("通过率只除已收口的运行", () => {
    const out = summarizeActivity(ROWS, WINDOW);
    expect(out.passRate).toBe(0.6); // 3 / 5
    expect(out.prevPassRate).toBe(0); // 0 / 2
  });

  it("每天一桶、旧到新、空日子也占格", () => {
    const { daily } = summarizeActivity(ROWS, WINDOW);
    expect(daily.map((d) => d.date)).toEqual([
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
      "2026-12-21",
      "2026-12-22",
    ]);
    expect(daily[0]).toEqual({
      date: "2026-12-16",
      passed: 1,
      failed: 1,
      error: 0,
    });
    expect(daily[2]).toEqual({
      date: "2026-12-18",
      passed: 0,
      failed: 0,
      error: 0,
    });
    expect(daily[6]).toEqual({
      date: "2026-12-22",
      passed: 1,
      failed: 0,
      error: 0,
    });
  });

  it("失败原因：同数按类别固定序，null 归其他", () => {
    expect(summarizeActivity(ROWS, WINDOW).reasons).toEqual([
      { category: "selector", count: 1 },
      { category: "unknown", count: 1 },
    ]);
  });

  it("一条运行都没有", () => {
    const out = summarizeActivity([], WINDOW);
    expect(out.runs).toBe(0);
    expect(out.prevRuns).toBe(0);
    expect(out.byTrigger).toEqual({ replay: 0, ai: 0, heal: 0, schedule: 0 });
    expect(out.passRate).toBeNull();
    expect(out.prevPassRate).toBeNull();
    expect(out.daily).toHaveLength(7);
    for (const day of out.daily) {
      expect(day).toEqual({ date: day.date, passed: 0, failed: 0, error: 0 });
    }
    expect(out.reasons).toEqual([]);
  });

  it("上一周期零运行：prevRuns 0、prevPassRate null", () => {
    const rows = [run(at(11, 20), "passed"), run(at(11, 21), "failed")];
    const out = summarizeActivity(rows, WINDOW);
    expect(out.runs).toBe(2);
    expect([out.prevRuns, out.prevPassRate]).toEqual([0, null]);
  });

  it("近 30 天是三十格", () => {
    const { daily } = summarizeActivity(ROWS, overviewWindow(30, NOW));
    expect(daily).toHaveLength(30);
    expect(daily[0]?.date).toBe("2026-11-23");
  });

  it("异常算进通过率的分母", () => {
    const rows = [
      run(at(11, 20), "passed"),
      run(at(11, 21), "error"),
      run(at(11, 22), "error"),
    ];
    // 1 / (1 + 0 + 2)：异常不计分母的话会是 1
    expect(summarizeActivity(rows, WINDOW).passRate).toBe(1 / 3);
  });

  it("失败原因按次数降序", () => {
    const rows: OverviewRunRow[] = [
      ...Array.from({ length: 5 }, () =>
        run(at(11, 20), "error", "replay", "timeout"),
      ),
      ...Array.from({ length: 3 }, () =>
        run(at(11, 20), "failed", "replay", "assertion"),
      ),
      // 没有类别 → 其他
      ...Array.from({ length: 3 }, () => run(at(11, 20), "failed")),
      run(at(11, 20), "failed", "replay", "network"),
    ];
    expect(summarizeActivity(rows, WINDOW).reasons).toEqual([
      { category: "timeout", count: 5 },
      { category: "assertion", count: 3 },
      { category: "unknown", count: 3 },
      { category: "network", count: 1 },
    ]);
  });

  it("不在值集里的类别归其他", () => {
    const rows = [run(at(11, 20), "failed", "replay", "weird" as never)];
    expect(summarizeActivity(rows, WINDOW).reasons).toEqual([
      { category: "unknown", count: 1 },
    ]);
  });
});

describe("buildHealth（DR49、DR51）", () => {
  /** attention 里某个用例的那一行 */
  const itemOf = (
    attention: readonly OverviewAttentionItem[],
    caseId: number,
  ) => attention.find((item) => item.caseId === caseId);

  it("四个计数", () => {
    const out = buildHealth(CASES, STATS);
    expect(out.caseCount).toBe(10); // 含两个停用的
    // 1、2、4、5、9、10：最新一次已收口的运行是 failed / error 的已启用用例
    // （5 号不稳定，但最新一次失败——两张卡不互斥）
    expect(out.failing).toBe(6);
    expect(out.failingStreak3).toBe(2); // 9、10
    expect(out.flaky).toBe(1); // 5
  });

  it("「需要关注」的成员与次序", () => {
    const ids = buildHealth(CASES, STATS).attention.map((item) => [
      item.caseId,
      item.reason,
    ]);
    expect(ids).toEqual([
      [10, "failing"],
      [9, "failing"],
      [1, "failing"],
      [4, "failing"],
      [5, "flaky"],
      [6, "neverRun"],
      [7, "neverRun"],
    ]);
  });

  it("行上的字段", () => {
    const { attention } = buildHealth(CASES, STATS);
    expect(itemOf(attention, 1)).toEqual({
      caseId: 1,
      name: "用例1",
      reason: "failing",
      streak: 2,
      failCount: null,
      priority: null,
      lastRunId: 101,
      lastRunAt: null,
      lastStatus: "failed",
    });
    // 最新一次是异常，照样进「需要关注」——修不修由渲染层定
    expect(itemOf(attention, 4)?.lastStatus).toBe("error");
    expect(itemOf(attention, 5)?.failCount).toBe(1);
    expect(itemOf(attention, 6)).toEqual({
      caseId: 6,
      name: "用例6",
      reason: "neverRun",
      streak: null,
      failCount: null,
      priority: 0,
      lastRunId: null,
      lastRunAt: null,
      lastStatus: null,
    });
  });

  it("停用的用例不进健康类（连续失败、不稳定、从未运行三种都不进）", () => {
    // 12 号停用且近窗时过时不过——不稳定的计数不许带上它
    const cases = [...CASES, caseRow(12, { enabled: false })];
    const stats = [...STATS, stat(12, ["failed", "passed"])];
    const out = buildHealth(cases, stats);
    const ids = out.attention.map((item) => item.caseId);
    // 3 号连续失败 3 次、8 号从未运行、12 号不稳定——停用后都不在「需要关注」里
    expect(ids).not.toContain(3);
    expect(ids).not.toContain(8);
    expect(ids).not.toContain(12);
    expect(out.flaky).toBe(1); // 只有 5 号
    // 12 号启用即计入 flaky（停用的不计）——夹具本身够得上不稳定
    const enabled12 = cases.map((row) =>
      row.id === 12 ? { ...row, enabled: true } : row,
    );
    expect(buildHealth(enabled12, stats).flaky).toBe(2);
    // 3 号启用即计入 failing（停用的不计）
    const enabled3 = cases.map((row) =>
      row.id === 3 ? { ...row, enabled: true } : row,
    );
    expect(buildHealth(enabled3, stats).failing).toBe(out.failing + 1);
  });

  it("只失败一次不进「需要关注」", () => {
    const only = buildHealth([caseRow(2)], [stat(2, ["failed"])]);
    expect(only.failing).toBe(1);
    expect(only.failingStreak3).toBe(0);
    expect(only.attention).toEqual([]);
  });

  it("运行只清理掉一部分的不算「没有运行记录」：lastRunId 仍有值、近窗非空", () => {
    // 真库上 pruneRuns 删掉一部分运行后 recomputeLastRun 让 lastRunId 指向
    // 留下的那条——与从未运行的用例（三个字段全空）分得开
    const out = buildHealth(
      [...CASES, caseRow(11, { lastRunId: 1100 })],
      [...STATS, stat(11, ["passed", "passed"])],
    );
    expect(out.caseCount).toBe(11);
    expect(out.attention.map((item) => item.caseId)).not.toContain(11);
  });

  it("运行被清理光：lastRunId 与近窗都被清空，与从未运行不可区分——按 neverRun 列出", () => {
    // recomputeLastRun 对没有已收口运行的用例把三个「最近」字段清成 NULL，
    // 真库上产生不出「lastRunId 有值 + 近窗空」；文案因此说「没有运行记录」
    const out = buildHealth([...CASES, caseRow(11)], [...STATS, stat(11, [])]);
    expect(out.caseCount).toBe(11);
    expect(itemOf(out.attention, 11)).toEqual({
      caseId: 11,
      name: "用例11",
      reason: "neverRun",
      streak: null,
      failCount: null,
      priority: null,
      lastRunId: null,
      lastRunAt: null,
      lastStatus: null,
    });
  });

  it("既连续失败又不稳定只列一次", () => {
    const out = buildHealth(
      [...CASES, caseRow(99)],
      [...STATS, stat(99, ["failed", "failed", "passed"])],
    );
    const mine = out.attention.filter((item) => item.caseId === 99);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.reason).toBe("failing");
  });

  it("三段各自的次序：连续次数降序、近窗失败次数降序、优先级 P0 在前；同段再按最近运行时间降序（没有的排在其后）、id 升序", () => {
    const cases: OverviewCaseRow[] = [
      // ① 1 号连续 3 次；2、3 号都连续 2 次——2 号最近运行时间更晚
      caseRow(1),
      caseRow(2, { lastRunAt: at(11, 20, 8) }),
      caseRow(3, { lastRunAt: at(11, 10, 8) }),
      // ② 9 号与 4 号近窗里都是 5 次失败（9 号有最近运行时间、4 号没有）、
      //    5 号 3 次（最新一次都是通过）
      caseRow(9, { lastRunAt: at(11, 20, 8) }),
      caseRow(4),
      caseRow(5),
      // ③ 7 号 P0、6 号 P1、8 号未设置
      caseRow(6, { priority: 1 }),
      caseRow(7, { priority: 0 }),
      caseRow(8),
    ];
    const stats: CaseRunStat[] = [
      stat(1, times("failed", 3)),
      stat(2, times("failed", 2)),
      stat(3, times("failed", 2)),
      stat(9, ["passed", ...times("failed", 5), ...times("passed", 4)]),
      stat(4, ["passed", ...times("failed", 5), ...times("passed", 4)]),
      stat(5, ["passed", ...times("failed", 3), ...times("passed", 3)]),
      stat(6, []),
      stat(7, []),
      stat(8, []),
    ];
    expect(
      buildHealth(cases, stats).attention.map((item) => item.caseId),
    ).toEqual([1, 2, 3, 9, 4, 5, 7, 6, 8]);
  });
});

describe("computeOverview", () => {
  it("窗口四个字段、活动面、健康面装配成一份（同一个 now 贯穿）", () => {
    const window = overviewWindow(7, NOW);
    const out = computeOverview({
      days: 7,
      now: NOW,
      runs: ROWS,
      cases: CASES,
      stats: STATS,
    });
    expect([out.days, out.from, out.to, out.prevFrom]).toEqual([
      7,
      window.from,
      NOW,
      window.prevFrom,
    ]);
    expect(out.activity).toEqual(summarizeActivity(ROWS, window));
    expect(out.health).toEqual(buildHealth(CASES, STATS));
  });
});
