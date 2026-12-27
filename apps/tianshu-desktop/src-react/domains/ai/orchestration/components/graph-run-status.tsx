/**
 * 图运行的状态徽标与降级小标记（工作流列表第 1 批从 GraphRunHistoryDialog
 * 抽出）：运行记录弹窗、工作流列表与运行抽屉（结果信息条、「最近运行」表）共用
 * 同一套样式与文案（chat:automation.runs.*），同一次运行在各处看起来是同一个
 * 样子；清欠批 2026-12-28 起自动化页的运行记录列表 RunHistoryView 也用它（原先
 * 那份内联徽标随之退役）。徽标的文案键与变体映射都在
 * automation/lib/run-display（runStatusKey / runBadgeVariant），与
 * RunStatusBadge 同一份。降级小标记的文案有两个层级：运行级缺省
 * 「含降级节点」（整次运行里有节点降级过），节点级「降级继续」（这个
 * 节点降级后继续跑了）由调用方经 label 给。
 */
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { RunStatus } from "@/domains/ai/automation/api/automation.api";
import {
  runBadgeVariant,
  runStatusKey,
} from "@/domains/ai/automation/lib/run-display";

/** 成功徽标：运行记录弹窗沿用至今的绿色（原样搬来，不是新加的硬编码色） */
const SUCCESS_BADGE_CLASS =
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border-0";

/** 挂起徽标：等人工决议，主题色描边（原样搬来） */
const INTERRUPTED_BADGE_CLASS = "border-primary-active/40 text-primary-active";

interface SuccessBadgeProps {
  label: string;
  title?: string;
}

/** 成功徽标（绿色那一枚）：文案与悬停文字由调用方给，title 不传就没有 */
function SuccessBadge({ label, title }: SuccessBadgeProps) {
  return (
    <Badge className={SUCCESS_BADGE_CLASS} title={title}>
      {label}
    </Badge>
  );
}

interface StatusBadgeProps {
  status: RunStatus;
  title?: string;
}

/** 状态徽标；title 是悬停文字（失败时的原因、挂起时的说明等），任何状态都
 *  透传，不传就没有 */
export function GraphRunStatusBadge({ status, title }: StatusBadgeProps) {
  const { t } = useTranslation(["chat"]);
  if (status === "success") {
    return <SuccessBadge label={t(runStatusKey(status))} title={title} />;
  }
  return (
    <Badge
      variant={runBadgeVariant(status)}
      className={status === "interrupted" ? INTERRUPTED_BADGE_CLASS : undefined}
      title={title}
    >
      {t(runStatusKey(status))}
    </Badge>
  );
}

interface DegradedMarkerProps {
  /** 悬停文字 */
  title: string;
  /** 已译好的文案，不传是运行级的「含降级节点」 */
  label?: string;
}

/** 降级小标记：文案有两个层级——运行级缺省「含降级节点」，节点级（轨迹行
 *  说的「降级继续」）由调用方经 label 给；悬停文字同样由调用方给（运行记录
 *  弹窗列节点与原因，节点详情是本节点的原因，列表只有一句提示） */
export function DegradedMarker({ title, label }: DegradedMarkerProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Badge
      variant="outline"
      className="border-degraded/40 bg-degraded/10 text-degraded"
      title={title}
    >
      {label ?? t("chat:orchestration.runs.degradedMarker")}
    </Badge>
  );
}
