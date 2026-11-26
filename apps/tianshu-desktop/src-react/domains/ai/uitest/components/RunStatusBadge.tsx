// src-react/domains/ai/uitest/components/RunStatusBadge.tsx
/**
 * 运行状态徽标（T11，列表最近结果与详情页运行历史行共用）：
 * passed 绿（RunHistoryView emerald 徽标先例，主题规则只禁硬编码蓝）/
 * failed|error 红（destructive）/ running 灰（类型在场的死分支，防御映射）。
 */
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { UitestRunStatus } from "../api/uitest.api";
import { runStatusKey } from "../lib/display";

export function RunStatusBadge({ status }: { status: UitestRunStatus }) {
  const { t } = useTranslation(["uitest"]);
  if (status === "passed") {
    return (
      <Badge className="border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
        {t(runStatusKey(status))}
      </Badge>
    );
  }
  if (status === "failed" || status === "error") {
    return <Badge variant="destructive">{t(runStatusKey(status))}</Badge>;
  }
  return <Badge variant="secondary">{t(runStatusKey(status))}</Badge>;
}
