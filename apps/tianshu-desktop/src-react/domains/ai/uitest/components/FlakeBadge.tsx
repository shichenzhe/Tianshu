// src-react/domains/ai/uitest/components/FlakeBadge.tsx
/**
 * 用例抖动徽章（工程版批 6 EN15）：本地 CaseListView 与团队
 * TeamLibraryPanel 两列表共用单份（DRY）。flaky=false 零渲染（稳定失败/
 * 全通过不打扰）；flaky=true 渲染警示徽标 + tooltip 近窗失败统计——
 * retryCount===0（未配置重试）时追加「建议配置重试」联动提示（本地行经
 * configJson 解析传值，团队行经 flake-summary 端点随行附带）。
 */
import { useTranslation } from "react-i18next";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import type { FlakeSummary } from "@tianshu/core/uitest/flake-summary";

/** 近窗宽度常量复刻（批内裁定：不跨层 import 运行面——同源
 *  @tianshu/core/uitest/flake-summary FLAKE_WINDOW=10，窗口变更须双改） */
const FLAKE_WINDOW = 10;

export function FlakeBadge({
  summary,
  retryCount,
}: {
  summary: FlakeSummary;
  /** 失败重试配置（0=未配置，追加联动提示）；undefined=未知不追加 */
  retryCount?: number;
}) {
  const { t } = useTranslation(["uitest"]);
  if (!summary.flaky) return null;
  const tooltip = `${t("uitest:flakeTooltip", {
    failed: summary.failedCount,
    window: FLAKE_WINDOW,
  })}${retryCount === 0 ? ` ${t("uitest:flakeRetryHint")}` : ""}`;
  return (
    <IconTooltip label={tooltip} side="top">
      <Badge
        data-testid="flake-badge"
        className="border-0 bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
      >
        {t("uitest:flakeBadge", {
          failed: summary.failedCount,
          total: summary.total,
        })}
      </Badge>
    </IconTooltip>
  );
}
