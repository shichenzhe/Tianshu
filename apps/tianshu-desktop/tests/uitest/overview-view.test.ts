/**
 * lib/overview-view 纯函数单测（DR 批4 Task 6；规格 DR48–DR51、DR78，裁定 B4-7、
 * B4-10、B4-11、B4-17）：地址里的时间范围、查询键、四张指标卡的值与说明、两张图
 * 的几何、「需要关注」的徽标与说明句。`.ts` 单测不在类型门内——照样写全类型。
 * 说明句的文案键与参数在这里钉（文案本身在语言文件，两份键集合由
 * uitest-i18n-keys.test 守）：t 用把键与参数拼成字符串的替身，断言的是「取哪个
 * 键、带哪些参数」。
 */
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import type {
  OverviewActivity,
  OverviewAttentionItem,
  OverviewDay,
  OverviewHealth,
} from "../../src-react/domains/ai/uitest/api/uitest-overview.api";
import type { StatusPillStatus } from "../../src-react/domains/ai/uitest/components/status-pill";
import {
  BAR_AREA_HEIGHT,
  DEFAULT_OVERVIEW_DAYS,
  OVERVIEW_DAYS_OPTIONS,
  attentionNote,
  attentionPill,
  dailyPeak,
  formatPercent,
  overviewCards,
  overviewKey,
  parseOverviewDays,
  reasonPercent,
  showDayLabel,
  stackHeights,
  toOverviewSearch,
  type CardHint,
} from "../../src-react/domains/ai/uitest/lib/overview-view";
import { makeAttention, makeOverview } from "./overview-test-utils";

/** t 的替身：没参数回键名，有参数回「键名:JSON」 */
const t = ((key: string, params?: Record<string, unknown>) =>
  params === undefined
    ? key
    : `${key}:${JSON.stringify(params)}`) as unknown as TFunction;

const day = (date: string, passed = 0, failed = 0, error = 0): OverviewDay => ({
  date,
  passed,
  failed,
  error,
});

describe("时间范围：地址与查询键（DR48；B4-11、B4-17）", () => {
  it.each([
    ["", 7],
    ["days=30", 30],
    ["days=7", 7],
    ["days=14", 7],
    ["days=abc", 7],
  ] as const)("地址 %s 里的 days → %i", (search, expected) => {
    expect(parseOverviewDays(new URLSearchParams(search))).toBe(expected);
  });

  it("toOverviewSearch 是逆运算：等于缺省值不写，?days=30 才落键", () => {
    expect(toOverviewSearch(7).size).toBe(0);
    expect(toOverviewSearch(30).get("days")).toBe("30");
  });

  it("overviewKey 挂在用例列表前缀之下、带 workspaceId 与 days", () => {
    expect(overviewKey(7, 30)).toEqual(["uitest", "cases", "overview", 7, 30]);
  });

  it("常量：缺省近 7 天、只有 7 与 30 两个取值、柱区满格 96px", () => {
    expect(DEFAULT_OVERVIEW_DAYS).toBe(7);
    expect(OVERVIEW_DAYS_OPTIONS).toEqual([7, 30]);
    expect(BAR_AREA_HEIGHT).toBe(96);
  });
});

describe("formatPercent：四舍五入到整数个百分点；null → —", () => {
  it.each([
    [0.6, "60%"],
    [0.666, "67%"],
    [0, "0%"],
    [1, "100%"],
    [null, "—"],
  ] as const)("%s → %s", (rate, expected) => {
    expect(formatPercent(rate)).toBe(expected);
  });
});

describe("overviewCards：四张指标卡（DR49）", () => {
  it("缺省夹具：通过率 60% 较前 7 天 +60、运行 5 次多 3 次（手动 2 · 定时 1 · AI 2）、失败 6 其中 2 个连败、不稳定 1", () => {
    const cards = overviewCards(makeOverview());
    expect(cards.passRate.value).toBe("60%");
    expect(cards.passRate.hint).toEqual({
      tone: "good",
      key: "uitest:overview.passRateHintUp",
      params: { days: 7, points: 60 },
    });
    expect(cards.runs.value).toBe("5");
    expect(cards.runs.hint.key).toBe("uitest:overview.runsHintUp");
    expect(cards.runs.hint.params).toEqual({ days: 7, count: 3 });
    expect(cards.runs.hint.tone).toBe("muted");
    // 手动 = replay、定时 = schedule、AI = ai + heal（自愈归 AI）
    expect(cards.runs.split).toEqual({ manual: 2, scheduled: 1, ai: 2 });
    expect(cards.failing.value).toBe("6");
    expect(cards.failing.hint).toEqual({
      tone: "bad",
      key: "uitest:overview.failingStreak",
      params: { count: 2 },
    });
    expect(cards.flaky.value).toBe("1");
    expect(cards.flaky.hint.key).toBe("uitest:overview.flakyHint");
    expect(cards.flaky.hint.tone).toBe("muted");
  });

  const PASS_RATE_CASES: ReadonlyArray<
    [string, Partial<OverviewActivity>, string, string, CardHint["params"]]
  > = [
    [
      "本期没有已完成的运行",
      { passRate: null },
      "—",
      "uitest:overview.passRateNoRuns",
      undefined,
    ],
    [
      "上一周期没有已完成的运行",
      { prevPassRate: null },
      "60%",
      "uitest:overview.passRateHintNone",
      { days: 7 },
    ],
    [
      "降了 30 个点",
      { passRate: 0.2, prevPassRate: 0.5 },
      "20%",
      "uitest:overview.passRateHintDown",
      { days: 7, points: 30 },
    ],
    [
      "显示出来的整数个百分点相同：持平",
      { passRate: 0.6, prevPassRate: 0.604 },
      "60%",
      "uitest:overview.passRateHintFlat",
      { days: 7 },
    ],
    [
      "完全相同：持平",
      { passRate: 0.6, prevPassRate: 0.6 },
      "60%",
      "uitest:overview.passRateHintFlat",
      { days: 7 },
    ],
  ];

  it.each(PASS_RATE_CASES)(
    "通过率：%s",
    (_label, activity, value, key, params) => {
      const { passRate } = overviewCards(makeOverview({ activity }));
      expect(passRate.value).toBe(value);
      expect(passRate.hint.key).toBe(key);
      expect(passRate.hint.params).toEqual(params);
    },
  );

  it("通过率升 good、降 bad；持平与没有已完成的运行 muted", () => {
    const toneOf = (activity: Partial<OverviewActivity>) =>
      overviewCards(makeOverview({ activity })).passRate.hint.tone;
    expect(toneOf({ passRate: 0.6, prevPassRate: 0 })).toBe("good");
    expect(toneOf({ passRate: 0.2, prevPassRate: 0.5 })).toBe("bad");
    expect(toneOf({ passRate: 0.6, prevPassRate: 0.6 })).toBe("muted");
    expect(toneOf({ passRate: null })).toBe("muted");
    expect(toneOf({ prevPassRate: null })).toBe("muted");
  });

  it("比较句里的天数跟着时间范围走（近 30 天）", () => {
    const { passRate, runs } = overviewCards(makeOverview({ days: 30 }));
    expect(passRate.hint.params).toEqual({ days: 30, points: 60 });
    expect(runs.hint.params).toEqual({ days: 30, count: 3 });
  });

  const RUNS_CASES: ReadonlyArray<
    [string, Partial<OverviewActivity>, CardHint]
  > = [
    [
      "少了 3 次",
      { prevRuns: 8 },
      {
        tone: "muted",
        key: "uitest:overview.runsHintDown",
        params: { days: 7, count: 3 },
      },
    ],
    [
      "持平",
      { prevRuns: 5 },
      {
        tone: "muted",
        key: "uitest:overview.runsHintFlat",
        params: { days: 7 },
      },
    ],
  ];

  it.each(RUNS_CASES)("运行次数：%s（恒 muted）", (_label, activity, hint) => {
    expect(overviewCards(makeOverview({ activity })).runs.hint).toEqual(hint);
  });

  const FAILING_CASES: ReadonlyArray<
    [string, Partial<OverviewHealth>, string, CardHint]
  > = [
    [
      "没有失败的用例",
      { failing: 0 },
      "0",
      { tone: "muted", key: "uitest:overview.failingNone" },
    ],
    [
      "有失败的、没有连败 3 次以上的",
      { failingStreak3: 0 },
      "6",
      {
        tone: "muted",
        key: "uitest:overview.failingStreak",
        params: { count: 0 },
      },
    ],
  ];

  it.each(FAILING_CASES)("失败的用例：%s", (_label, health, value, hint) => {
    const { failing } = overviewCards(makeOverview({ health }));
    expect(failing.value).toBe(value);
    expect(failing.hint).toEqual(hint);
  });

  it("不稳定的用例：值取 health.flaky，说明恒「近 10 次里时过时不过」", () => {
    const { flaky } = overviewCards(makeOverview({ health: { flaky: 3 } }));
    expect(flaky.value).toBe("3");
    expect(flaky.hint).toEqual({
      tone: "muted",
      key: "uitest:overview.flakyHint",
    });
  });
});

describe("每天运行的几何（DR50）", () => {
  it("dailyPeak：各天总数的最大值，至少 1", () => {
    const zeros = Array.from({ length: 7 }, (_, i) => day(`2026-12-${16 + i}`));
    expect(dailyPeak(zeros)).toBe(1);
    expect(dailyPeak(makeOverview().activity.daily)).toBe(2);
  });

  it("stackHeights：按峰值归一到 96px；非零的一段至少 2px；全 0 的一天两段都是 0", () => {
    expect(stackHeights(day("2026-12-16", 5, 1), 6)).toEqual({
      passed: 80,
      failed: 16,
    });
    // 一天里只有一次失败、别的天有一百次：也看得见
    expect(stackHeights(day("2026-12-16", 0, 1), 100)).toEqual({
      passed: 0,
      failed: 2,
    });
    expect(stackHeights(day("2026-12-16"), 100)).toEqual({
      passed: 0,
      failed: 0,
    });
  });

  it("异常并进失败段", () => {
    expect(stackHeights(day("2026-12-16", 0, 0, 3), 3)).toEqual({
      passed: 0,
      failed: 96,
    });
  });

  it("showDayLabel：7 天全标；30 天每 5 根标一个、末根恒标", () => {
    expect(
      [0, 1, 2, 3, 4, 5, 6].map((index) => showDayLabel(index, 7)),
    ).toEqual([true, true, true, true, true, true, true]);
    expect([0, 4, 5, 28, 29].map((index) => showDayLabel(index, 30))).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    // 三十天恰好 7 个标签（0、5、10、15、20、25 与末根）
    expect(
      Array.from({ length: 30 }, (_, index) => showDayLabel(index, 30)).filter(
        Boolean,
      ),
    ).toHaveLength(7);
  });
});

describe("失败原因的条长（DR50）", () => {
  it.each([
    [5, 5, 100],
    [3, 5, 60],
    [1, 100, 4],
    [0, 5, 0],
  ] as const)("reasonPercent(%i, %i) → %i", (count, max, expected) => {
    expect(reasonPercent(count, max)).toBe(expected);
  });
});

describe("需要关注：徽标与说明句（DR51）", () => {
  const PILL_CASES: ReadonlyArray<
    [string, number, Partial<OverviewAttentionItem>, StatusPillStatus]
  > = [
    ["失败行取最新一次的状态", 1, {}, "failed"],
    ["异常行是 error", 2, { lastStatus: "error" }, "error"],
    ["不稳定一律 flaky", 3, { reason: "flaky" }, "flaky"],
    [
      "从未运行一律 never",
      4,
      { reason: "neverRun", lastStatus: null },
      "never",
    ],
  ];

  it.each(PILL_CASES)(
    "attentionPill：%s",
    (_label, caseId, patch, expected) => {
      expect(attentionPill(makeAttention(caseId, patch))).toBe(expected);
    },
  );

  const NOTE_CASES: ReadonlyArray<
    [string, number, Partial<OverviewAttentionItem>, string]
  > = [
    ["连续失败 2 次", 1, {}, 'uitest:overview.attentionFailing:{"count":2}'],
    [
      "到窗口上限 10 次 → 10 次以上",
      2,
      { streak: 10 },
      "uitest:overview.attentionFailingCap",
    ],
    [
      "不稳定：近 10 次里失败的次数",
      3,
      { reason: "flaky", failCount: 4 },
      'uitest:overview.attentionFlaky:{"count":4}',
    ],
    [
      "从未运行、有优先级：带优先级的文字",
      4,
      { reason: "neverRun", priority: 0 },
      'uitest:overview.attentionNeverRun:{"priority":"uitest:priority.p0"}',
    ],
    [
      "从未运行、未设优先级：不出「优先级」",
      5,
      { reason: "neverRun", priority: null },
      "uitest:overview.attentionNeverRunPlain",
    ],
  ];

  it.each(NOTE_CASES)(
    "attentionNote：%s",
    (_label, caseId, patch, expected) => {
      expect(attentionNote(makeAttention(caseId, patch), t)).toBe(expected);
    },
  );
});
