/**
 * 概览的纯计算（DR 批4 Task 2，规格 DR48–DR51；裁定 B4-1 至 B4-6、B4-8）：
 * 时间窗、活动面、健康面与「需要关注」都是零 DOM、零 IO 的纯函数——通道
 * uitest:overview 把仓储取来的行（overviewRunsSince / caseHealthRows /
 * caseRunStats）喂给 computeOverview，整份结果在主进程算好再过 IPC，渲染
 * 层拿到的就是能直接显示的数字；单测直接打纯函数。本模块不 import prisma：
 * 运行时依赖只有 core 的 flakeSummaryOf（与 caseRunStats 同一份抖动判定——
 * 「需要关注」flaky 段里近窗 failed 的次数取它的 failedCount）与 ipc-args 的
 * FAILURE_HINT_VALUES；UitestRunStatus / CaseRunStat 用 import type 取自
 * ./uitest.repo（仓储再 import type 本模块的行类型——只有类型互相引用，
 * 运行时没有环）。
 *
 * 口径：
 * - **两类数字**（B4-1）：活动类（通过率、运行次数、每天运行、失败原因）
 *   只看时间范围内的运行；健康类（失败的用例、不稳定的用例、「需要关注」）
 *   看每个用例**当前**的最近几次运行，不受时间范围影响——一个用例十天前
 *   坏了之后没再跑，换到「近 7 天」不该从「需要关注」里消失。
 * - **时间窗**（B4-2）：按本地日历日、含今天。`from` = 今天零点往前
 *   `days − 1` 天的零点；`prevFrom` = 再往前 `days` 天；`to` = now。运行
 *   记在 `startedAt` 所在的本地日（键 `yyyy-MM-dd`，取法同 core
 *   `automation-stats.ts` 的 `localDateKey`——那是私有函数，这里各写一份）。
 * - **只算已收口的运行**（B4-3）：`running` 不进任何数字（SQL 里已排除；
 *   纯函数对 `status === "running"` 的行同样跳过）。「失败」= `failed` +
 *   `error`。
 * - **健康类只看已启用的用例**（B4-4）：停用 = 暂不参与；团队只读行照常
 *   参与。
 * - **连续失败**（B4-5）：从最新一次已收口的运行往前数 `failed` / `error`，
 *   遇到 `passed` 停；窗口就是 `caseRunStats` 的 10（`FLAKE_WINDOW`），所以
 *   最多是 10——渲染层把 10 显示成「10 次以上」。一次运行记录算一次（数据
 *   集每组、重试每轮各算一条，与用例页「近 10 次」同口径）。
 * - **「需要关注」**（DR51、B4-6）：
 *   - ① `failing`：最新的已收口运行是 failed / error 且连续失败 ≥ 2。按连续
 *     次数降序、再按 `lastRunAt` 降序、再按 id 升序。
 *   - ② `flaky`：`CaseRunStat.flaky` 为真且没有中 ①。按近窗里 failed 的
 *     次数降序、再按 `lastRunAt` 降序、再按 id 升序。
 *   - ③ `neverRun`：已启用、`statuses` 为空且 `lastRunId` 为空。按优先级
 *     P0 → P3 → 未设置，再按 id 升序。
 *   - 三段依次拼接；一个用例只出现一次。`failing` / `flaky` 两段的行
 *     `lastStatus` 取 `statuses[0]`，`neverRun` 恒 `null`。③ 段的「已启用、
 *     没有运行记录」里也有运行被清理光的用例（见 neverRunItemOf）。
 *   - 两张指标卡不互斥：`failing` 数的是「已启用、最新一次已收口的运行是
 *     failed / error」的用例——不稳定的用例最新一次失败时两张卡里都有它
 *     （「需要关注」里只出现一次：连续 ≥ 2 归 ①，否则归 ②）。
 * - **失败原因**：当前周期里 failed / error 的运行按 `failureCategory`
 *   计数；`null` 与不在值集里的值都归 `unknown`；同数按
 *   `FAILURE_HINT_VALUES` 的顺序。
 */
import { flakeSummaryOf, type UitestFailureHint } from "@tianshu/core";
import {
  FAILURE_HINT_VALUES,
  type OverviewDays,
  type RunListTriggerType,
} from "./ipc-args";
import type { CaseRunStat, UitestRunStatus } from "./uitest.repo";

export interface OverviewRunRow {
  caseId: number;
  status: UitestRunStatus;
  triggerType: RunListTriggerType;
  startedAt: Date;
  failureCategory: UitestFailureHint | null;
}
export interface OverviewCaseRow {
  id: number;
  name: string;
  enabled: boolean;
  priority: number | null;
  lastRunId: number | null;
  lastRunAt: Date | null;
}
export interface OverviewWindow {
  days: OverviewDays;
  /** 当前周期起点（含）：本地今天零点往前 days − 1 天 */
  from: Date;
  /** 上一周期起点（含）：再往前 days 天 */
  prevFrom: Date;
  /** 这次请求的时刻 */
  to: Date;
}
export interface OverviewDay {
  date: string;
  passed: number;
  failed: number;
  error: number;
}
export interface OverviewReason {
  category: UitestFailureHint;
  count: number;
}
export interface OverviewActivity {
  runs: number;
  prevRuns: number;
  byTrigger: Record<RunListTriggerType, number>;
  passed: number;
  failed: number;
  error: number;
  /** passed / (passed + failed + error)；没有已收口的运行为 null */
  passRate: number | null;
  prevPassRate: number | null;
  /** 长度恒等于 days，旧 → 新，没有运行的日子也占一格 */
  daily: OverviewDay[];
  /** 只含非零的类别，按次数降序、同数按类别固定序 */
  reasons: OverviewReason[];
}
export type OverviewAttentionReason = "failing" | "flaky" | "neverRun";
export interface OverviewAttentionItem {
  caseId: number;
  name: string;
  reason: OverviewAttentionReason;
  /** reason=failing：结尾连续失败的次数（上限 FLAKE_WINDOW）；其余 null */
  streak: number | null;
  /** reason=flaky：近窗里 failed 的次数（error 不计）；其余 null */
  failCount: number | null;
  priority: number | null;
  lastRunId: number | null;
  lastRunAt: Date | null;
  /** 最新一次已收口的运行的状态（渲染层据此决定出不出「AI 修复」——DR51 只给
   *  失败的，异常不出）；neverRun 为 null */
  lastStatus: UitestRunStatus | null;
}
export interface OverviewHealth {
  /** 本工作空间的用例总数（含已停用、含团队只读行）——DR3 的「一个用例都没有」看它 */
  caseCount: number;
  /** 已启用、最近一次已收口的运行是 failed 或 error */
  failing: number;
  /** 其中结尾连续失败不少于 3 次 */
  failingStreak3: number;
  /** 已启用、不稳定（core flakeSummaryOf） */
  flaky: number;
  attention: OverviewAttentionItem[];
}
export interface UitestOverview {
  days: OverviewDays;
  from: Date;
  to: Date;
  prevFrom: Date;
  activity: OverviewActivity;
  health: OverviewHealth;
}

// —— 时间窗与连续失败 ————————————————————————————————————————

export function overviewWindow(days: OverviewDays, now: Date): OverviewWindow {
  // 日历日算术走 Date 构造器（core automation-stats 同款）：按毫秒减会在
  // 夏令时切换日把零点挪走一小时
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (days - 1),
  );
  const prevFrom = new Date(
    from.getFullYear(),
    from.getMonth(),
    from.getDate() - days,
  );
  return { days, from, prevFrom, to: now };
}

export function trailingFailures(statuses: readonly UitestRunStatus[]): number {
  let streak = 0;
  for (const status of statuses) {
    if (status !== "failed" && status !== "error") break;
    streak += 1;
  }
  return streak;
}

// —— 活动面 ————————————————————————————————————————————————————

/** 已收口的状态（B4-3）：计数与分桶只认这三个 */
type SettledStatus = Exclude<UitestRunStatus, "running">;
type SettledRunRow = OverviewRunRow & { status: SettledStatus };

/** 一组已收口运行的计数（活动面的 runs / byTrigger / passed / failed / error） */
interface RunCounts {
  runs: number;
  byTrigger: Record<RunListTriggerType, number>;
  passed: number;
  failed: number;
  error: number;
}

/** 落在 [from, to) 内：起点含、终点不含——上一周期的终点就是当前周期的
 *  起点，两边不重不漏（runListWhere 的 from / to 同一约定） */
function inPeriod(startedAt: Date, from: Date, to: Date): boolean {
  const time = startedAt.getTime();
  return time >= from.getTime() && time < to.getTime();
}

/** 已收口的运行（B4-3）：running 不进任何数字 */
function isSettled(row: OverviewRunRow): row is SettledRunRow {
  return row.status !== "running";
}

function countRuns(rows: readonly SettledRunRow[]): RunCounts {
  const counts: RunCounts = {
    runs: rows.length,
    byTrigger: { replay: 0, ai: 0, heal: 0, schedule: 0 },
    passed: 0,
    failed: 0,
    error: 0,
  };
  for (const row of rows) {
    counts.byTrigger[row.triggerType] += 1;
    counts[row.status] += 1;
  }
  return counts;
}

/** passed / (passed + failed + error)——异常算进分母；没有已收口的运行为 null */
function passRateOf(counts: RunCounts): number | null {
  const settled = counts.passed + counts.failed + counts.error;
  return settled === 0 ? null : counts.passed / settled;
}

/** 本地日键 yyyy-MM-dd（设备时区，与用户直觉一致）——取法同 core
 *  automation-stats 的 localDateKey（那是私有函数，这里各写一份） */
function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 每天一桶、旧 → 新，没有运行的日子也占格（DR50「每天运行」）：先按时间
 *  窗铺出 days 个空桶，再把当前周期的运行记进 startedAt 所在的本地日 */
function dailyBuckets(
  rows: readonly SettledRunRow[],
  window: OverviewWindow,
): OverviewDay[] {
  const { days, from } = window;
  const daily: OverviewDay[] = Array.from({ length: days }, (_, i) => ({
    date: localDateKey(
      new Date(from.getFullYear(), from.getMonth(), from.getDate() + i),
    ),
    passed: 0,
    failed: 0,
    error: 0,
  }));
  const byDate = new Map(daily.map((day) => [day.date, day]));
  for (const row of rows) {
    const day = byDate.get(localDateKey(row.startedAt));
    if (day) day[row.status] += 1;
  }
  return daily;
}

/** 落库的失败类别在不在值集里（列本身是 String，脏值挡在类型之外） */
function isFailureHint(value: unknown): value is UitestFailureHint {
  return (FAILURE_HINT_VALUES as readonly unknown[]).includes(value);
}

/** 落库的失败类别在值集里就用它，否则（没有、或值集外的脏值）归 unknown */
function failureHintOf(category: UitestFailureHint | null): UitestFailureHint {
  return isFailureHint(category) ? category : "unknown";
}

/** 失败原因（DR50）：当前周期里 failed / error 的运行按 failureCategory
 *  计数。只留非零的类别，按次数降序、同数按 FAILURE_HINT_VALUES 的顺序 */
function reasonCounts(rows: readonly SettledRunRow[]): OverviewReason[] {
  const counts = new Map<UitestFailureHint, number>();
  for (const row of rows) {
    if (row.status === "passed") continue;
    const category = failureHintOf(row.failureCategory);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const orderOf = (reason: OverviewReason) =>
    FAILURE_HINT_VALUES.indexOf(reason.category);
  return [...counts]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || orderOf(a) - orderOf(b));
}

export function summarizeActivity(
  rows: readonly OverviewRunRow[],
  window: OverviewWindow,
): OverviewActivity {
  const settled = rows.filter(isSettled);
  const current = settled.filter((row) =>
    inPeriod(row.startedAt, window.from, window.to),
  );
  const previous = settled.filter((row) =>
    inPeriod(row.startedAt, window.prevFrom, window.from),
  );
  const counts = countRuns(current);
  return {
    runs: counts.runs,
    prevRuns: previous.length,
    byTrigger: counts.byTrigger,
    passed: counts.passed,
    failed: counts.failed,
    error: counts.error,
    passRate: passRateOf(counts),
    prevPassRate: passRateOf(countRuns(previous)),
    daily: dailyBuckets(current, window),
    reasons: reasonCounts(current),
  };
}

// —— 健康面 ————————————————————————————————————————————————————

/** 「需要关注」① 段的门槛：连续失败不少于 2 次（DR51） */
const ATTENTION_MIN_STREAK = 2;
/** 指标卡「其中 N 个连续失败 3 次以上」的门槛（DR49） */
const FAILING_STREAK_THRESHOLD = 3;

/** 健康面的计算单位：一个已启用的用例连同它的近窗统计（B4-4——停用的在
 *  enabledCases 里就滤掉，不进任何健康类数字）。streak 是它结尾连续失败的
 *  次数（B4-5）——≥ 1 即「最新一次已收口的运行是 failed / error」；stat
 *  理论上不会缺席（caseRunStats 每个用例占一行），缺席按零 run 处理 */
interface EnabledCase {
  row: OverviewCaseRow;
  stat: CaseRunStat | undefined;
  streak: number;
}

function enabledCases(
  cases: readonly OverviewCaseRow[],
  stats: readonly CaseRunStat[],
): EnabledCase[] {
  const byId = new Map(
    stats.map((stat): [number, CaseRunStat] => [stat.caseId, stat]),
  );
  return cases
    .filter((row) => row.enabled)
    .map((row) => {
      const stat = byId.get(row.id);
      return { row, stat, streak: trailingFailures(stat?.statuses ?? []) };
    });
}

/** 「需要关注」的一行：streak / failCount / lastStatus 三样各段自己给，
 *  其余取自用例行 */
function attentionItemOf(
  entry: EnabledCase,
  reason: OverviewAttentionReason,
  detail: Pick<OverviewAttentionItem, "streak" | "failCount" | "lastStatus">,
): OverviewAttentionItem {
  const { row } = entry;
  return {
    caseId: row.id,
    name: row.name,
    reason,
    streak: detail.streak,
    failCount: detail.failCount,
    priority: row.priority,
    lastRunId: row.lastRunId,
    lastRunAt: row.lastRunAt,
    lastStatus: detail.lastStatus,
  };
}

/** ① failing：最新一次失败或异常且连续失败不少于 2 次 */
function failingItemOf(entry: EnabledCase): OverviewAttentionItem | null {
  if (entry.streak < ATTENTION_MIN_STREAK) return null;
  return attentionItemOf(entry, "failing", {
    streak: entry.streak,
    failCount: null,
    lastStatus: entry.stat?.statuses[0] ?? null,
  });
}

/** ② flaky：不稳定且没中 ①（近窗里 failed 的次数即 flakeSummaryOf 的
 *  failedCount——error 不计） */
function flakyItemOf(entry: EnabledCase): OverviewAttentionItem | null {
  const { stat } = entry;
  if (entry.streak >= ATTENTION_MIN_STREAK || stat?.flaky !== true) {
    return null;
  }
  return attentionItemOf(entry, "flaky", {
    streak: null,
    failCount: flakeSummaryOf(stat.statuses).failedCount,
    lastStatus: stat.statuses[0] ?? null,
  });
}

/** ③ neverRun：已启用、近窗里没有已收口的运行、且 lastRunId 为空。两种
 *  用例落到这里分不开：真从没跑过的，和运行被「清理旧记录」全部删掉的
 *  （recomputeLastRun 对没有已收口运行的用例把三个「最近」字段清空，与从未
 *  运行不可区分——没有别的列可依据），所以文案说「没有运行记录」而不说
 *  「从未运行」。只清理掉一部分时 lastRunId 仍有值、近窗非空，走不到这里 */
function neverRunItemOf(entry: EnabledCase): OverviewAttentionItem | null {
  const ran =
    entry.row.lastRunId !== null || (entry.stat?.statuses.length ?? 0) > 0;
  if (ran) return null;
  return attentionItemOf(entry, "neverRun", {
    streak: null,
    failCount: null,
    lastStatus: null,
  });
}

type ItemComparer = (
  a: OverviewAttentionItem,
  b: OverviewAttentionItem,
) => number;

/** 最近运行时间降序——没有的（`lastRunAt` 为空：没有已收口的运行——从未运行，
 *  或运行被「清理旧记录」删光）排在有的之后 */
function compareLatestDesc(a: Date | null, b: Date | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b.getTime() - a.getTime();
}

/** 优先级 P0 → P3 → 未设置 */
function comparePriority(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** 「再按最近运行时间降序、再按 id 升序」——① ② 两段共用的次级排序 */
function byRecencyThenId(
  a: OverviewAttentionItem,
  b: OverviewAttentionItem,
): number {
  return compareLatestDesc(a.lastRunAt, b.lastRunAt) || a.caseId - b.caseId;
}

/** ① 段：连续次数降序 */
const BY_STREAK: ItemComparer = (a, b) =>
  (b.streak ?? 0) - (a.streak ?? 0) || byRecencyThenId(a, b);
/** ② 段：近窗里失败的次数降序 */
const BY_FAIL_COUNT: ItemComparer = (a, b) =>
  (b.failCount ?? 0) - (a.failCount ?? 0) || byRecencyThenId(a, b);
/** ③ 段：优先级 P0 在前、未设置在后 */
const BY_PRIORITY: ItemComparer = (a, b) =>
  comparePriority(a.priority, b.priority) || a.caseId - b.caseId;

function isPresent<T>(value: T | null): value is T {
  return value !== null;
}

export function buildHealth(
  cases: readonly OverviewCaseRow[],
  stats: readonly CaseRunStat[],
): OverviewHealth {
  const live = enabledCases(cases, stats);
  const failing = live.filter((entry) => entry.streak >= 1);
  return {
    caseCount: cases.length,
    failing: failing.length,
    failingStreak3: failing.filter(
      (entry) => entry.streak >= FAILING_STREAK_THRESHOLD,
    ).length,
    flaky: live.filter((entry) => entry.stat?.flaky === true).length,
    // 三段依次拼接；三段的入选条件互斥，一个用例只出现一次
    attention: [
      ...live.map(failingItemOf).filter(isPresent).sort(BY_STREAK),
      ...live.map(flakyItemOf).filter(isPresent).sort(BY_FAIL_COUNT),
      ...live.map(neverRunItemOf).filter(isPresent).sort(BY_PRIORITY),
    ],
  };
}

// —— 装配 ————————————————————————————————————————————————————

export function computeOverview(input: {
  days: OverviewDays;
  now: Date;
  runs: readonly OverviewRunRow[];
  cases: readonly OverviewCaseRow[];
  stats: readonly CaseRunStat[];
}): UitestOverview {
  const window = overviewWindow(input.days, input.now);
  return {
    days: window.days,
    from: window.from,
    to: window.to,
    prevFrom: window.prevFrom,
    activity: summarizeActivity(input.runs, window),
    health: buildHealth(input.cases, input.stats),
  };
}
