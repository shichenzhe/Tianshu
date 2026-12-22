// src-react/domains/ai/uitest/components/overview/overview-range.tsx
/**
 * 概览页的时间范围下拉（DR 批4 Task 6；规格 DR48；裁定 B4-11）：近 7 天 / 近 30 天。
 * Radix Select，写法同 runs-toolbar 的时间范围下拉——选项全集取 lib/overview-view
 * 的 OVERVIEW_DAYS_OPTIONS，value 是字符串（"7" / "30"）、回传时转回数字；触发器
 * 上显示的文字显式给（SelectValue 的 children），带 aria-label。不持状态：当前
 * 范围与切换回调由页面给（页面把它写进地址）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { OverviewDays } from "../../api/uitest-overview.api";
import {
  DEFAULT_OVERVIEW_DAYS,
  OVERVIEW_DAYS_OPTIONS,
} from "../../lib/overview-view";
import { HOVER_CLASS, POPOVER_CLASS } from "../runs-classes";

const RANGE_LABEL_KEY: Record<OverviewDays, string> = {
  7: "uitest:overview.range7",
  30: "uitest:overview.range30",
};

/** 下拉的 value（字符串）→ 天数；选项全集之外的取值回落缺省 */
function toDays(value: string): OverviewDays {
  return (
    OVERVIEW_DAYS_OPTIONS.find((days) => days === Number(value)) ??
    DEFAULT_OVERVIEW_DAYS
  );
}

export function OverviewRange({
  days,
  onChange,
}: {
  days: OverviewDays;
  onChange: (days: OverviewDays) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Select
      value={String(days)}
      onValueChange={(next) => onChange(toDays(next))}
    >
      <SelectTrigger
        data-testid="overview-range"
        aria-label={t("uitest:overview.rangeLabel")}
        className={cn(
          "h-7 w-auto min-w-[104px] gap-1 border-border/50",
          HOVER_CLASS,
        )}
      >
        <SelectValue>{t(RANGE_LABEL_KEY[days])}</SelectValue>
      </SelectTrigger>
      <SelectContent className={POPOVER_CLASS}>
        {OVERVIEW_DAYS_OPTIONS.map((option) => (
          <SelectItem key={option} value={String(option)}>
            {t(RANGE_LABEL_KEY[option])}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
