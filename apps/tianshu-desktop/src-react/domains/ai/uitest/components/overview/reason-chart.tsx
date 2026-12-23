// src-react/domains/ai/uitest/components/overview/reason-chart.tsx
/**
 * 「失败原因」横条（DR 批4 Task 6；规格 DR50）：手写 CSS、不引图表库。只画主
 * 进程给的非零类别（已按次数降序排好）；条长取 lib/overview-view 的
 * reasonPercent——占最大值的百分比，颜色统一 destructive。类别名走失败类别
 * 的文案键（与运行记录页的筛选、用例页的失败提示同一份）。一个都没有 → 一句
 * 「这段时间没有失败的运行」。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { OverviewReason } from "../../api/uitest-overview.api";
import { reasonPercent } from "../../lib/overview-view";

export function ReasonChart({
  reasons,
}: {
  reasons: readonly OverviewReason[];
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  if (reasons.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("uitest:overview.reasonsEmpty")}
      </p>
    );
  }
  const max = Math.max(...reasons.map((reason) => reason.count));
  return (
    <ul className="flex flex-col gap-2">
      {reasons.map((reason) => (
        <li
          key={reason.category}
          data-testid="overview-reason-row"
          className="flex items-center gap-3 text-xs"
        >
          <span className="w-24 shrink-0 truncate">
            {t(`uitest:failureHint_${reason.category}`)}
          </span>
          <span className="h-2 flex-1 overflow-hidden rounded-sm bg-muted">
            <span
              data-testid="overview-reason-fill"
              className="block h-full rounded-sm bg-destructive"
              style={{ width: `${reasonPercent(reason.count, max)}%` }}
            />
          </span>
          <span className="tabular-nums text-muted-foreground">
            {t("uitest:overview.reasonCount", { count: reason.count })}
          </span>
        </li>
      ))}
    </ul>
  );
}
