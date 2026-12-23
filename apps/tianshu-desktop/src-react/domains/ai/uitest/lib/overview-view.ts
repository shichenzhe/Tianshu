// src-react/domains/ai/uitest/lib/overview-view.ts
/**
 * 概览页的纯函数库（DR 批4 Task 6；规格 DR48–DR51、DR78；裁定 B4-1、B4-2、B4-7、
 * B4-10、B4-11、B4-17）：地址里的时间范围、查询键、四张指标卡的值与说明、两张图
 * 的几何、「需要关注」的徽标与说明句。零运行时依赖（只有 import type），不改入参。
 * 页面（Task 7）只拿这里的结果渲染，不再写计算；文案是键与参数，由调用方经 t() 取。
 *
 * 口径：
 * - **查询键**（B4-17）：`["uitest","cases","overview",workspaceId,days]`——比 DR78
 *   原文多一层：挂在用例列表前缀之下（批 3 裁定 B3-5 给详情键的做法），并带
 *   `workspaceId`（与域内其余键同一写法）。谁失效它，全是现成的失效、本批不新接
 *   一根线：运行结束——`uitest:runFinished` 的 `["uitest"]` 整体失效（全局已有）；
 *   用例的改名 / 删除 / 启停 / 改优先级 / 新建 / 复制 / 发布之后——各写操作本来就
 *   失效 `["uitest","cases"]` 前缀（含 `invalidateAfterCaseWrite`），顺带盖到；清理
 *   旧记录成功后 `RunsView` 也失效 `["uitest","cases"]`。`uitest:runStarted` 不失效
 *   它——开跑不改变概览上任何一个数字（「最近运行」用的是运行列表的键，已在
 *   `["uitest","runs"]` 前缀下）。
 * - **地址**（B4-11）：`?days=30`；近 7 天不写。切范围用 replace（视图开关，不该在
 *   历史里堆一层）。
 * - **指标卡**（DR49）：
 *   - 通过率：值 `formatPercent(passRate)`。与上一周期比的是**显示出来的整数个
 *     百分点之差**（否则两张都显示 60% 却写着「+0 个百分点」以外的数）；差 0 →
 *     持平；上一周期没有已完成的运行（`prevPassRate` 为 null）→ 说明「上一个 N 天
 *     没有已完成的运行」；本期没有 → 「这段时间还没有已完成的运行」。升 `good`、
 *     降 `bad`、其余 `muted`。
 *   - 运行次数：差值「多 / 少 N 次」或「持平」，恒 `muted`（跑得多不等于好）；
 *     下面一行拆分「手动 · 定时 · AI」——手动 = `replay`（手动运行与批量运行都落
 *     这个值，B4-7）、定时 = `schedule`、AI = `ai + heal`。
 *   - 失败的用例：值为 `health.failing`；0 → 「当前没有失败的用例」，否则「其中
 *     N 个连续失败 3 次以上」（N 大于 0 时 `bad`）。
 *   - 不稳定的用例：值为 `health.flaky`，说明恒「近 10 次里时过时不过」。
 * - **每天运行**（DR50）：每根柱两段——通过在下、失败与异常合一段在上，满格
 *   `BAR_AREA_HEIGHT = 96`，按各天总数的最大值归一；非零的一段至少 2px（一天里
 *   只有一次失败、而别的天有一百次时也看得见）；没有运行的日子只画一根 2px 的
 *   底线（daily-chart 画）。横轴日期取 `date.slice(5)`；最后一根恒标「今天」；
 *   30 天时每 5 根标一个。
 * - **失败原因**（DR50）：只画主进程给的非零类别（已排好序）；条长
 *   `reasonPercent(count, max)`；一个都没有 → 「这段时间没有失败的运行」。
 * - **需要关注的说明**（DR51）：连续失败到窗口上限（10）显示「连续失败 10 次
 *   以上」；没有运行记录的行（reason `neverRun`——含运行被清理光的用例，文案因此
 *   不说「从未」）未设优先级时不出「优先级」三个字。
 */
import type { TFunction } from "i18next";
import type {
  OverviewActivity,
  OverviewAttentionItem,
  OverviewDays,
  OverviewDay,
  OverviewHealth,
  UitestOverview,
} from "../api/uitest-overview.api";
import type { StatusPillStatus } from "../components/status-pill";

/** 文案键的前缀（uitest 命名空间的 overview 段） */
const KEY_PREFIX = "uitest:overview.";
/** 没有值的占位（与 version-diff-view 的 PLACEHOLDER 同一记号） */
const PLACEHOLDER = "—";

// —— 时间范围与查询键 ————————————————————————————————————————————

export const DEFAULT_OVERVIEW_DAYS: OverviewDays = 7;
export const OVERVIEW_DAYS_OPTIONS: readonly OverviewDays[] = [7, 30];

/** 概览的查询键：挂在用例列表前缀之下（用例写操作的失效顺带盖到） */
export function overviewKey(
  workspaceId: number,
  days: OverviewDays,
): readonly unknown[] {
  return ["uitest", "cases", "overview", workspaceId, days];
}

/** 地址里的 days：只认 30，其余（缺省、7、别的数、乱码）一律回落 7 */
export function parseOverviewDays(params: URLSearchParams): OverviewDays {
  return params.get("days") === "30" ? 30 : DEFAULT_OVERVIEW_DAYS;
}

/** 逆运算：等于缺省值不写（?days=30 才落键） */
export function toOverviewSearch(days: OverviewDays): URLSearchParams {
  const params = new URLSearchParams();
  if (days !== DEFAULT_OVERVIEW_DAYS) params.set("days", String(days));
  return params;
}

// —— 指标卡 ————————————————————————————————————————————————————

/** 0.6 → "60%"（四舍五入到整数个百分点）；null → "—" */
export function formatPercent(rate: number | null): string {
  return rate === null ? PLACEHOLDER : `${pointsOf(rate)}%`;
}

/** 显示出来的整数个百分点 */
function pointsOf(rate: number): number {
  return Math.round(rate * 100);
}

export type HintTone = "muted" | "good" | "bad";
export interface CardHint {
  tone: HintTone;
  key: string;
  params?: Record<string, number>;
}
export interface CardValue {
  value: string;
  hint: CardHint;
}
/** 运行次数的拆分：手动 / 定时 / AI（自愈归 AI） */
export interface TriggerSplit {
  manual: number;
  scheduled: number;
  ai: number;
}
export interface OverviewCards {
  passRate: CardValue;
  runs: CardValue & { split: TriggerSplit };
  failing: CardValue;
  flaky: CardValue;
}

/** 通过率卡的说明：本期没有已完成的运行 → 一句空话；上一周期没有 → 说明之；
 *  否则比显示出来的整数个百分点——升 good、降 bad、持平 muted */
function rateHint(activity: OverviewActivity, days: OverviewDays): CardHint {
  const { passRate, prevPassRate } = activity;
  if (passRate === null) {
    return { tone: "muted", key: `${KEY_PREFIX}passRateNoRuns` };
  }
  if (prevPassRate === null) {
    return {
      tone: "muted",
      key: `${KEY_PREFIX}passRateHintNone`,
      params: { days },
    };
  }
  const diff = pointsOf(passRate) - pointsOf(prevPassRate);
  if (diff === 0) {
    return {
      tone: "muted",
      key: `${KEY_PREFIX}passRateHintFlat`,
      params: { days },
    };
  }
  const key = diff > 0 ? "passRateHintUp" : "passRateHintDown";
  return {
    tone: diff > 0 ? "good" : "bad",
    key: `${KEY_PREFIX}${key}`,
    params: { days, points: Math.abs(diff) },
  };
}

/** 运行次数卡的说明：多 / 少 N 次或持平，恒 muted（跑得多不等于好） */
function runsHint(activity: OverviewActivity, days: OverviewDays): CardHint {
  const diff = activity.runs - activity.prevRuns;
  if (diff === 0) {
    return {
      tone: "muted",
      key: `${KEY_PREFIX}runsHintFlat`,
      params: { days },
    };
  }
  const key = diff > 0 ? "runsHintUp" : "runsHintDown";
  return {
    tone: "muted",
    key: `${KEY_PREFIX}${key}`,
    params: { days, count: Math.abs(diff) },
  };
}

/** 失败的用例卡的说明：0 → 「当前没有失败的用例」；否则「其中 N 个连续失败 3 次
 *  以上」，N 大于 0 时 bad */
function failingHint(health: OverviewHealth): CardHint {
  if (health.failing === 0) {
    return { tone: "muted", key: `${KEY_PREFIX}failingNone` };
  }
  return {
    tone: health.failingStreak3 > 0 ? "bad" : "muted",
    key: `${KEY_PREFIX}failingStreak`,
    params: { count: health.failingStreak3 },
  };
}

/** 手动 = replay（手动运行与批量运行都落这个值，B4-7）、定时 = schedule、
 *  AI = ai + heal */
function triggerSplit(byTrigger: OverviewActivity["byTrigger"]): TriggerSplit {
  return {
    manual: byTrigger.replay,
    scheduled: byTrigger.schedule,
    ai: byTrigger.ai + byTrigger.heal,
  };
}

/** 四张指标卡的值与说明（DR49） */
export function overviewCards(overview: UitestOverview): OverviewCards {
  const { activity, health, days } = overview;
  return {
    passRate: {
      value: formatPercent(activity.passRate),
      hint: rateHint(activity, days),
    },
    runs: {
      value: String(activity.runs),
      hint: runsHint(activity, days),
      split: triggerSplit(activity.byTrigger),
    },
    failing: { value: String(health.failing), hint: failingHint(health) },
    flaky: {
      value: String(health.flaky),
      hint: { tone: "muted", key: `${KEY_PREFIX}flakyHint` },
    },
  };
}

// —— 每天运行的几何（DR50）——————————————————————————————————————

/** 柱区的满格高度（px） */
export const BAR_AREA_HEIGHT = 96;
/** 非零的一段最矮的像素 */
const MIN_SEGMENT_HEIGHT = 2;
/** 30 天的横轴每隔几根标一个日期 */
const LABEL_EVERY = 5;

/** 各天总数的最大值，至少 1（归一的峰值） */
export function dailyPeak(daily: readonly OverviewDay[]): number {
  return Math.max(
    1,
    ...daily.map((day) => day.passed + day.failed + day.error),
  );
}

/** 段计数 → 像素：按峰值归一、四舍五入，非零至少 2px */
function segmentHeight(count: number, peak: number): number {
  if (count === 0) return 0;
  return Math.max(
    MIN_SEGMENT_HEIGHT,
    Math.round((count / peak) * BAR_AREA_HEIGHT),
  );
}

/** 一根柱两段的高度（px）：通过段、失败段（失败与异常合并） */
export function stackHeights(
  day: OverviewDay,
  peak: number,
): { passed: number; failed: number } {
  return {
    passed: segmentHeight(day.passed, peak),
    failed: segmentHeight(day.failed + day.error, peak),
  };
}

/** 横轴日期标不标：7 天全标；30 天每 5 根标 1；末根恒标（「今天」） */
export function showDayLabel(index: number, total: number): boolean {
  return index === total - 1 || total <= 7 || index % LABEL_EVERY === 0;
}

// —— 失败原因与「需要关注」（DR50、DR51）——————————————————————————

/** 占满格的百分比，非零至少 4 */
export function reasonPercent(count: number, max: number): number {
  if (count === 0 || max <= 0) return 0;
  return Math.max(4, Math.round((count / max) * 100));
}

/** 「需要关注」每行的状态徽标：不稳定一律 flaky、没有运行记录的行（reason
 *  `neverRun`，或最近结果三个字段已空）一律 never，其余取最新一次运行的状态 */
export function attentionPill(item: OverviewAttentionItem): StatusPillStatus {
  if (item.reason === "flaky") return "flaky";
  if (item.reason === "neverRun" || item.lastStatus === null) return "never";
  return item.lastStatus;
}

/** 连续失败的窗口上限（主进程 caseRunStats 的 FLAKE_WINDOW）：到了就显示「10 次以上」 */
const ATTENTION_STREAK_CAP = 10;

/** 「需要关注」每行的那句说明（不含时间） */
export function attentionNote(
  item: OverviewAttentionItem,
  t: TFunction,
): string {
  if (item.reason === "failing") return failingNote(item.streak ?? 0, t);
  if (item.reason === "flaky") {
    return t(`${KEY_PREFIX}attentionFlaky`, { count: item.failCount ?? 0 });
  }
  if (item.priority === null) return t(`${KEY_PREFIX}attentionNeverRunPlain`);
  return t(`${KEY_PREFIX}attentionNeverRun`, {
    priority: t(`uitest:priority.p${item.priority}`),
  });
}

/** 失败行的说明：连续失败 N 次；到窗口上限改说「10 次以上」 */
function failingNote(streak: number, t: TFunction): string {
  return streak >= ATTENTION_STREAK_CAP
    ? t(`${KEY_PREFIX}attentionFailingCap`)
    : t(`${KEY_PREFIX}attentionFailing`, { count: streak });
}
