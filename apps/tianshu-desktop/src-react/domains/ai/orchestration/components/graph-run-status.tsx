/**
 * 图运行的状态徽标与「含降级节点」标记（工作流列表第 1 批从 GraphRunHistoryDialog
 * 抽出）：运行记录弹窗与工作流列表共用同一套样式与文案（chat:automation.runs.*），
 * 同一次运行在两处看起来是同一个样子。
 */
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { RunStatus } from "@/domains/ai/automation/api/automation.api";
import { runStatusKey } from "@/domains/ai/automation/lib/run-display";

/** 成功徽标：运行记录弹窗沿用至今的绿色（原样搬来，不是新加的硬编码色） */
const SUCCESS_BADGE_CLASS =
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border-0";

/** 挂起徽标：等人工决议，主题色描边（原样搬来） */
const INTERRUPTED_BADGE_CLASS = "border-primary-active/40 text-primary-active";

function badgeVariantOf(
  status: RunStatus,
): "destructive" | "secondary" | "outline" {
  if (status === "failed") {
    return "destructive";
  }
  return status === "skipped" ? "secondary" : "outline";
}

/** 成功徽标（绿色那一枚）；文案由调用方给——成功态不看 title */
function SuccessBadge({ label }: { label: string }) {
  return <Badge className={SUCCESS_BADGE_CLASS}>{label}</Badge>;
}

interface StatusBadgeProps {
  status: RunStatus;
  title?: string;
}

/** 状态徽标；title 是悬停文字（失败时的原因、挂起时的说明），不传就没有 */
export function GraphRunStatusBadge({ status, title }: StatusBadgeProps) {
  const { t } = useTranslation(["chat"]);
  if (status === "success") {
    return <SuccessBadge label={t(runStatusKey(status))} />;
  }
  return (
    <Badge
      variant={badgeVariantOf(status)}
      className={status === "interrupted" ? INTERRUPTED_BADGE_CLASS : undefined}
      title={title}
    >
      {t(runStatusKey(status))}
    </Badge>
  );
}

/** 「含降级节点」小标记；悬停文字由调用方给（弹窗列节点与原因，列表只有一句提示） */
export function DegradedMarker({ title }: { title: string }) {
  const { t } = useTranslation(["chat"]);
  return (
    <Badge
      variant="outline"
      className="border-degraded/40 bg-degraded/10 text-degraded"
      title={title}
    >
      {t("chat:orchestration.runs.degradedMarker")}
    </Badge>
  );
}
