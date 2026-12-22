// src-react/domains/ai/uitest/lib/relative-time.ts
/**
 * 相对时间（DR 批3 Task 10；规格 DR40 信息条的「x 由 <来源> 修改」）：
 * 一个 ISO 时间相对 now 落在哪一档，回的是文案 key 与插值参数，成品文案由
 * 调用方经 t() 取（uitest:relativeTime.*）。
 * - 五档：一分钟内 justNow；不足一小时 minutesAgo；不足一天 hoursAgo；三十天
 *   内 daysAgo（N 都向下取整，插值参数是字符串 n）；再早给日期 date
 *   （本地时区的 YYYY-MM-DD，与同域 formatDateTime 的取值口径一致）。
 * - now 缺省取当前时间（测试传定值）；比 now 还晚的（时钟略偏）也按「刚刚」。
 * - 解析不了的字符串（api 边界已归一成 ISO，正常不会到这里）不抛：落到 date
 *   档、把原文放进 date 参数，界面上看得出是哪一串。
 * 纯函数、零依赖。
 */

export interface RelativeTimeText {
  /** 文案 key（uitest:relativeTime.* 之一） */
  key: string;
  /** 插值参数（n 或 date）；justNow 没有 */
  params?: Record<string, string>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAYS_LIMIT = 30;

const ago = (key: string, elapsed: number, unit: number): RelativeTimeText => ({
  key: `uitest:relativeTime.${key}`,
  params: { n: String(Math.floor(elapsed / unit)) },
});

/** 本地时区的 YYYY-MM-DD */
function localDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function relativeTimeKey(iso: string, now?: number): RelativeTimeText {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) {
    return { key: "uitest:relativeTime.date", params: { date: iso } };
  }
  const elapsed = (now ?? Date.now()) - then;
  if (elapsed < MINUTE) {
    return { key: "uitest:relativeTime.justNow" };
  }
  if (elapsed < HOUR) return ago("minutesAgo", elapsed, MINUTE);
  if (elapsed < DAY) return ago("hoursAgo", elapsed, HOUR);
  if (elapsed < DAYS_LIMIT * DAY) return ago("daysAgo", elapsed, DAY);
  return { key: "uitest:relativeTime.date", params: { date: localDate(iso) } };
}
