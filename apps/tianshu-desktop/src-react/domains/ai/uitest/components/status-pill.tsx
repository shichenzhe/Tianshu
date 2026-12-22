// src-react/domains/ai/uitest/components/status-pill.tsx
/**
 * 状态徽标（DR 批1 Task 9，规格 2026-12-19 §5.1）：全模块同一种样式的状态
 * 标签——用例列表的「最近结果」、运行结果页的步骤计数等都用它。
 * 配色沿用先例（C1）：通过 emerald（原 RunStatusBadge 的写法——DR 批4 Task 11 起
 * 该件已删，运行状态徽标只剩这一份）、失败与异常 destructive、运行中主题主色并转圈、
 * 不稳定 amber（警示）、未运行与已跳过 secondary。主题色只用主题变量，不写死色系。
 */
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";

export type StatusPillStatus =
  "passed" | "failed" | "error" | "running" | "never" | "skipped" | "flaky";

/** 浅底深字的实色徽标（含 dark 变体）：通过 emerald、不稳定 amber */
const TONE_CLASS: Record<"passed" | "flaky", string> = {
  passed:
    "border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  flaky:
    "border-0 bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
};

export function StatusPill({ status }: { status: StatusPillStatus }) {
  const { t } = useTranslation(["uitest"]);
  const label = t(`uitest:status.${status}`);
  if (status === "running") {
    return (
      <Badge className="gap-1">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        {label}
      </Badge>
    );
  }
  if (status === "failed" || status === "error") {
    return <Badge variant="destructive">{label}</Badge>;
  }
  if (status === "passed" || status === "flaky") {
    return <Badge className={TONE_CLASS[status]}>{label}</Badge>;
  }
  return <Badge variant="secondary">{label}</Badge>;
}
