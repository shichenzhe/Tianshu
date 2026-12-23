/**
 * 概览通道单测（DR 批4 Task 3，DR66；裁定 B4-8、B4-15）：uitest:overview——
 * 入参校验与透传面。
 * - handleUser 经捕获 mock 直调 handler（uitest-ipc-runs.test 同款）；仓储
 *   整体替换——SQL 形状与绑定参数在 uitest-repo.test 钉，这里只测通道面：
 *   userId 取自 token、入参解成 workspaceId 与 days、三个仓储方法各调一次
 *   且次序固定（恒四条语句，依次执行）、仓储回的行原样喂给 computeOverview。
 * - 「当前时刻」经 deps.now 注入（固定的 2026-12-22 10:30，本地时间）：
 *   取数的起点与纯计算的时间窗由同一个时刻推出。纯计算本身（时间窗、
 *   活动面、健康面）在 overview.test，这里不重测。
 * - 坏入参在调仓储之前就被拒（文案渲染层原样 toast）；没传对象一律按
 *   「缺 workspaceId」拒；仓储抛错原样上抛，不吞成一份全零的概览。
 * - 「由 registerUitestIpc 末尾转调注册」与「300 个用例也还是四条语句」
 *   在 uitest-ipc.test 钉，这里直接调 registerUitestOverviewIpc。
 * `.ts` 单测不在类型门内——夹具照样写全类型。
 */
import { flakeSummaryOf } from "@tianshu/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeOverview,
  overviewWindow,
  type OverviewCaseRow,
  type OverviewRunRow,
} from "../../electron/domains/ai/uitest/overview";
import type { CaseRunStat } from "../../electron/domains/ai/uitest/uitest.repo";

const handleUserMock = vi.hoisted(() => vi.fn());

/** 仓储替身：uitest:overview 只消费这三个方法——仓储整体替换，通道面只看
 *  调了谁、传了什么 */
const repoStub = vi.hoisted(() => ({
  overviewRunsSince: vi.fn(),
  caseHealthRows: vi.fn(),
  caseRunStats: vi.fn(),
}));

/** 三个仓储方法的执行次序（恒四条语句、依次执行——抛错后「其后的不再
 *  执行」按这个序列断） */
const QUERY_SEQUENCE = [
  "overviewRunsSince",
  "caseHealthRows",
  "caseRunStats",
] as const;

vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: handleUserMock,
}));
vi.mock("../../electron/domains/ai/uitest/uitest.repo", () => ({
  default: repoStub,
}));

import { registerUitestOverviewIpc } from "../../electron/domains/ai/uitest/uitest-ipc-overview";

/** 测试用户 id（handleUser 剥 token 后注入） */
const UID = 3;

/** 固定的「现在」：2026-12-22 10:30（本地时间） */
const NOW = new Date(2026, 11, 22, 10, 30);

/** 2026 年 12 月 d 日 h 时（本地时间） */
const at = (d: number, h: number) => new Date(2026, 11, d, h);

const run = (
  startedAt: Date,
  status: OverviewRunRow["status"],
): OverviewRunRow => ({
  caseId: 1,
  status,
  triggerType: "replay",
  startedAt,
  failureCategory: null,
});

const caseRow = (id: number): OverviewCaseRow => ({
  id,
  name: `用例${id}`,
  enabled: true,
  priority: null,
  lastRunId: null,
  lastRunAt: null,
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

/** 近 7 天夹具的运行：上一周期 1 条、当前周期 1 条、进行中 1 条（仓储回
 *  什么就喂什么——怎么分桶在 overview.test） */
const RUNS: OverviewRunRow[] = [
  run(at(10, 8), "failed"),
  run(at(20, 8), "passed"),
  run(at(22, 9), "running"),
];
const CASES: OverviewCaseRow[] = [caseRow(1)];
const STATS: CaseRunStat[] = [stat(1, ["failed", "failed"])];

/** 取已注册的 handler（registerUitestOverviewIpc 后 handleUser 捕获） */
function handler(channel: string) {
  const call = vi
    .mocked(handleUserMock)
    .mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`handler ${channel} 未注册`);
  return call[1] as (
    event: unknown,
    userId: number,
    ...args: unknown[]
  ) => Promise<unknown>;
}

/** 三个替身都回夹具（caseRunStats 的 runningCaseIds 概览不消费，给空的） */
function stubRepo(): void {
  repoStub.overviewRunsSince.mockResolvedValue(RUNS);
  repoStub.caseHealthRows.mockResolvedValue(CASES);
  repoStub.caseRunStats.mockResolvedValue({ stats: STATS, runningCaseIds: [] });
}

/** 三个替身都没被调（坏入参在查库之前就被拒） */
function expectNoQuery(): void {
  for (const mock of Object.values(repoStub)) {
    expect(mock).not.toHaveBeenCalled();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  registerUitestOverviewIpc({ now: () => NOW });
});

describe("uitest:overview（DR 批4 Task 3，DR66）", () => {
  it("透传：三个仓储方法各调一次、次序固定；活动的起点是上一周期的起点", async () => {
    stubRepo();
    const out = await handler("uitest:overview")(null, UID, {
      workspaceId: 7,
      days: 7,
    });
    // 活动面的运行从上一周期的起点取（当前周期与上一周期一次取全）；用例
    // 属性与近窗统计只按 (userId, workspaceId)——归属在仓储的 SQL 里
    expect(repoStub.overviewRunsSince.mock.calls).toStrictEqual([
      [UID, 7, overviewWindow(7, NOW).prevFrom],
    ]);
    expect(repoStub.caseHealthRows.mock.calls).toStrictEqual([[UID, 7]]);
    expect(repoStub.caseRunStats.mock.calls).toStrictEqual([[UID, 7]]);
    // 次序固定（B4-8：依次执行，不并行）——上面已钉各恰一次，取首调序号
    const [runsAt, casesAt, statsAt] = [
      repoStub.overviewRunsSince,
      repoStub.caseHealthRows,
      repoStub.caseRunStats,
    ].map((mock) => mock.mock.invocationCallOrder[0]);
    expect(runsAt).toBeLessThan(casesAt);
    expect(casesAt).toBeLessThan(statsAt);
    // 仓储回的行原样喂给纯计算；now 与取数的起点是同一个时刻
    expect(out).toEqual(
      computeOverview({
        days: 7,
        now: NOW,
        runs: RUNS,
        cases: CASES,
        stats: STATS,
      }),
    );
  });

  it("近 30 天的起点是三十天窗口的上一周期起点", async () => {
    stubRepo();
    await handler("uitest:overview")(null, UID, { workspaceId: 7, days: 30 });
    expect(repoStub.overviewRunsSince.mock.calls[0][2]).toEqual(
      overviewWindow(30, NOW).prevFrom,
    );
  });

  it.each([null, "x", 7, true])(
    "入参不是对象（%j）→ 一律按「缺 workspaceId」拒",
    async (input) => {
      await expect(
        handler("uitest:overview")(null, UID, input),
      ).rejects.toThrow("workspaceId 必须为整数");
      expectNoQuery();
    },
  );

  it("缺 days 即拒", async () => {
    await expect(
      handler("uitest:overview")(null, UID, { workspaceId: 7 }),
    ).rejects.toThrow("days 必须为 7 / 30");
    expectNoQuery();
  });

  it.each([
    [{ workspaceId: "7", days: 7 }, "workspaceId 必须为整数"],
    [{ workspaceId: null, days: 7 }, "workspaceId 必须为整数"],
    [{ workspaceId: 1.5, days: 7 }, "workspaceId 必须为整数"],
    [{ workspaceId: 7, days: 14 }, "days 必须为 7 / 30"],
    [{ workspaceId: 7, days: "7" }, "days 必须为 7 / 30"],
    [{ workspaceId: 7, days: null }, "days 必须为 7 / 30"],
    // 7.0 本身就是整数 7（合法值）——这里钉的是非整数
    [{ workspaceId: 7, days: 7.0 + 0.5 }, "days 必须为 7 / 30"],
  ])("坏入参即拒：%o", async (input, message) => {
    await expect(handler("uitest:overview")(null, UID, input)).rejects.toThrow(
      message,
    );
    expectNoQuery();
  });

  it.each(QUERY_SEQUENCE)(
    "仓储抛错原样上抛：%s（其后的语句不再执行）",
    async (method) => {
      stubRepo();
      repoStub[method].mockRejectedValueOnce(new Error("库锁"));
      await expect(
        handler("uitest:overview")(null, UID, { workspaceId: 7, days: 7 }),
      ).rejects.toThrow("库锁");
      // 顺序 await：抛错的那条之后排在序列里的替身一次都不许被调
      const after = QUERY_SEQUENCE.slice(QUERY_SEQUENCE.indexOf(method) + 1);
      for (const later of after) {
        expect(repoStub[later]).not.toHaveBeenCalled();
      }
    },
  );
});
