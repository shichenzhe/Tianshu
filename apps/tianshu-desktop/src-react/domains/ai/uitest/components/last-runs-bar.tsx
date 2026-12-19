// src-react/domains/ai/uitest/components/last-runs-bar.tsx
/**
 * 「近 10 次」小方块（DR 批1 Task 9，规格 2026-12-19 §5.1）：一行十个格子，
 * 左旧右新，statuses 右对齐填满（最新的在最右），不够的格子在左侧留灰。
 * 颜色沿用先例：通过 emerald、失败与异常 destructive、没有 secondary；
 * 运行中（类型上在场）用主题主色。
 * 整条是一个 role="img"，读屏器只读汇总；格子自身藏起来，免得读成十次
 * 「色块」。汇总同时挂 title，给分不清红绿的人一个悬停提示。
 *
 * 注意入参方向：statuses 是**旧 → 新**。主进程 caseRunStats 给的
 * statuses 是新到旧，传进来之前要先翻转（取最后十个在这里做）。
 */
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { UitestRunStatus } from "../api/uitest.api";

const CELL_COUNT = 10;

const CELL_CLASS: Record<UitestRunStatus, string> = {
  passed: "bg-emerald-500",
  failed: "bg-destructive",
  error: "bg-destructive",
  running: "bg-primary",
};

const EMPTY_CELL_CLASS = "bg-secondary";

export function LastRunsBar({ statuses }: { statuses: UitestRunStatus[] }) {
  const { t } = useTranslation(["uitest"]);
  // 只显示最近十个：超出时丢掉最旧的
  const shown = statuses.slice(-CELL_COUNT);
  const cells: Array<UitestRunStatus | null> = [
    ...Array<UitestRunStatus | null>(CELL_COUNT - shown.length).fill(null),
    ...shown,
  ];
  const summary = t("uitest:lastRuns.summary", {
    total: shown.length,
    passed: shown.filter((status) => status === "passed").length,
    failed: shown.filter((status) => status === "failed").length,
  });
  return (
    <div
      role="img"
      aria-label={summary}
      title={summary}
      className="flex items-center gap-0.5"
    >
      {cells.map((status, index) => (
        <span
          key={index}
          data-testid="last-runs-cell"
          aria-hidden="true"
          className={cn(
            "h-2.5 w-2 rounded-sm",
            status === null ? EMPTY_CELL_CLASS : CELL_CLASS[status],
          )}
        />
      ))}
    </div>
  );
}
