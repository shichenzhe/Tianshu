/**
 * 概览测试的共用夹具（DR 批4 Task 6；Task 7 的页面测试也用）：概览出参
 * （api/uitest-overview.api 的 UitestOverview——日期已是 ISO 字符串的渲染层形状）
 * 与「需要关注」行的构造器。数字与主进程单测（tests/uitest/overview.test.ts）
 * 的夹具同值：近 7 天、5 次运行、通过 3 失败 2、通过率 0.6、上一周期 2 次全败；
 * 健康面十个用例、失败的 6、其中连续失败 3 次以上的 2、不稳定的 1。
 * 「需要关注」按渲染层验证渲染要用的三行给（10 号连续失败 3 次、5 号不稳定、
 * 6 号从未运行且 P0）——这里只验证显示，不验证计算，不与主进程那份夹具算出
 * 的逐行对齐。`.ts` 不在类型门内——字段照样写全类型。
 */
import type {
  OverviewActivity,
  OverviewAttentionItem,
  OverviewDays,
  OverviewHealth,
  UitestOverview,
} from "../../src-react/domains/ai/uitest/api/uitest-overview.api";

/** 与主进程单测同一份口径的「现在」：2026-12-22 10:30（本地时间） */
export const OVERVIEW_NOW = new Date(2026, 11, 22, 10, 30);

/** 「需要关注」的一行：缺省是 ① 段的失败行——用例名「用例<id>」、failing、连续
 *  2 次、最新一次 failed、lastRunId = id * 100、最近运行 2026-12-22T02:00Z；
 *  ② flaky / ③ neverRun 的行由调用方给 reason 与各自的字段 */
export function makeAttention(
  caseId: number,
  patch: Partial<OverviewAttentionItem> = {},
): OverviewAttentionItem {
  return {
    caseId,
    reason: "failing",
    name: `用例${caseId}`,
    streak: 2,
    failCount: null,
    priority: null,
    lastRunId: caseId * 100,
    lastRunAt: "2026-12-22T02:00:00.000Z",
    lastStatus: "failed",
    ...patch,
  };
}

/** 活动面的缺省：当前周期 5 次（手动 2、定时 1、AI 1、自愈 1）、通过 3 失败 2；
 *  上一周期 2 次全败；每天一格——12-16 通过 1 失败 1、12-17 通过 1、12-20 失败 1、
 *  12-22 通过 1、其余全 0；失败原因选择器未命中 1、未知原因 1 */
const ACTIVITY: OverviewActivity = {
  runs: 5,
  prevRuns: 2,
  byTrigger: { replay: 2, ai: 1, heal: 1, schedule: 1 },
  passed: 3,
  failed: 2,
  error: 0,
  passRate: 0.6,
  prevPassRate: 0,
  daily: [
    { date: "2026-12-16", passed: 1, failed: 1, error: 0 },
    { date: "2026-12-17", passed: 1, failed: 0, error: 0 },
    { date: "2026-12-18", passed: 0, failed: 0, error: 0 },
    { date: "2026-12-19", passed: 0, failed: 0, error: 0 },
    { date: "2026-12-20", passed: 0, failed: 1, error: 0 },
    { date: "2026-12-21", passed: 0, failed: 0, error: 0 },
    { date: "2026-12-22", passed: 1, failed: 0, error: 0 },
  ],
  reasons: [
    { category: "selector", count: 1 },
    { category: "unknown", count: 1 },
  ],
};

/** 健康面的缺省：十个用例、失败的 6、其中连续失败 3 次以上的 2、不稳定的 1；
 *  「需要关注」三行——10 号连续失败 3 次、5 号不稳定（近 10 次 1 次失败，最新
 *  一次通过）、6 号从未运行且 P0 */
const HEALTH: OverviewHealth = {
  caseCount: 10,
  failing: 6,
  failingStreak3: 2,
  flaky: 1,
  attention: [
    makeAttention(10, { streak: 3 }),
    makeAttention(5, { reason: "flaky", failCount: 1, lastStatus: "passed" }),
    makeAttention(6, {
      reason: "neverRun",
      priority: 0,
      lastRunId: null,
      lastRunAt: null,
      lastStatus: null,
    }),
  ],
};

/** 概览出参：缺省是近 7 天（窗口取 OVERVIEW_NOW 那一天——起点 12-16 零点、终点
 *  OVERVIEW_NOW、上一周期起点 12-09 零点的 ISO 字符串）。三段各可整体覆盖；
 *  days 只改出参上的天数，不重算窗口与每天那七格（30 天的 daily 由调用方给） */
export function makeOverview(
  patch: {
    days?: OverviewDays;
    activity?: Partial<OverviewActivity>;
    health?: Partial<OverviewHealth>;
  } = {},
): UitestOverview {
  const { days = 7, activity = {}, health = {} } = patch;
  return {
    days,
    from: new Date(2026, 11, 16).toISOString(),
    to: OVERVIEW_NOW.toISOString(),
    prevFrom: new Date(2026, 11, 9).toISOString(),
    activity: { ...ACTIVITY, ...activity },
    health: { ...HEALTH, ...health },
  };
}
