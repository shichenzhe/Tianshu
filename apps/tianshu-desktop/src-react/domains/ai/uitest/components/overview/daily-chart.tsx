// src-react/domains/ai/uitest/components/overview/daily-chart.tsx
/**
 * 「每天运行」堆叠柱（DR 批4 Task 6；规格 DR50）：手写 CSS、不引图表库。布局照
 * MonitorTrendChart——flex items-end gap-2，每根是一个竖排的 flex-1 列（柱区
 * BAR_AREA_HEIGHT + 日期标签）。每根柱两段：通过在下（emerald）、失败与异常合成
 * 一段在上（destructive），高度取 lib/overview-view 的 stackHeights；没有运行的
 * 日子只有一根 2px 的底线（secondary）。横轴日期取 MM-DD，最后一根恒标「今天」，
 * 30 天每 5 根标一个——不标的格子也留一行高的空位，各列柱区才齐平。
 * 整张图是一个 role="img"，读屏器只读汇总句（同 LastRunsBar 的做法）；柱子
 * aria-hidden、每根带 title 给悬停提示。窗口里一次运行都没有 → 一句「这段时间
 * 还没有运行」，不出空坐标（汇总句仍在）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { OverviewDay, OverviewDays } from "../../api/uitest-overview.api";
import {
  BAR_AREA_HEIGHT,
  dailyPeak,
  showDayLabel,
  stackHeights,
} from "../../lib/overview-view";

/** 没有运行的日子那根底线的像素 */
const EMPTY_HEIGHT = 2;
/** 日期标签一行的高度（text-[10px] leading-none）——不标的格子也占着 */
const LABEL_HEIGHT = "h-[10px]";
const SEGMENT_CLASS = "w-full rounded-sm";

function DayColumn({
  day,
  index,
  total,
  peak,
}: {
  day: OverviewDay;
  index: number;
  total: number;
  peak: number;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const date = day.date.slice(5);
  const { passed, failed } = stackHeights(day, peak);
  const ran = day.passed + day.failed + day.error > 0;
  const label = !showDayLabel(index, total)
    ? null
    : index === total - 1
      ? t("uitest:overview.today")
      : date;
  return (
    <div
      data-testid="overview-day-bar"
      className="flex min-w-0 flex-1 flex-col items-center gap-1"
      title={t("uitest:overview.dailyBarTitle", {
        date,
        passed: day.passed,
        failed: day.failed,
        error: day.error,
      })}
      aria-hidden="true"
    >
      <div
        className="flex w-full flex-col justify-end"
        style={{ height: BAR_AREA_HEIGHT }}
      >
        {!ran ? (
          <div
            data-testid="overview-day-empty"
            className={`${SEGMENT_CLASS} bg-secondary`}
            style={{ height: EMPTY_HEIGHT }}
          />
        ) : (
          <>
            {failed > 0 ? (
              <div
                data-testid="overview-seg-failed"
                className={`${SEGMENT_CLASS} bg-destructive`}
                style={{ height: failed }}
              />
            ) : null}
            {passed > 0 ? (
              <div
                data-testid="overview-seg-passed"
                className={`${SEGMENT_CLASS} bg-emerald-500`}
                style={{ height: passed }}
              />
            ) : null}
          </>
        )}
      </div>
      <span
        data-testid={label === null ? undefined : "overview-day-label"}
        className={`${LABEL_HEIGHT} text-[10px] leading-none text-muted-foreground`}
      >
        {label ?? ""}
      </span>
    </div>
  );
}

export function DailyChart({
  daily,
  days,
}: {
  daily: readonly OverviewDay[];
  days: OverviewDays;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const totals = daily.reduce(
    (acc, day) => ({
      passed: acc.passed + day.passed,
      failed: acc.failed + day.failed,
      error: acc.error + day.error,
    }),
    { passed: 0, failed: 0, error: 0 },
  );
  const total = totals.passed + totals.failed + totals.error;
  const peak = dailyPeak(daily);
  return (
    <div
      role="img"
      aria-label={t("uitest:overview.dailySummary", { days, total, ...totals })}
      className="flex flex-col gap-2"
    >
      {total === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("uitest:overview.dailyEmpty")}
        </p>
      ) : (
        <div className="flex items-end gap-2">
          {daily.map((day, index) => (
            <DayColumn
              key={day.date}
              day={day}
              index={index}
              total={daily.length}
              peak={peak}
            />
          ))}
        </div>
      )}
    </div>
  );
}
