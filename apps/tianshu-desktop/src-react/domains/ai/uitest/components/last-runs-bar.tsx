// src-react/domains/ai/uitest/components/last-runs-bar.tsx
/**
 * 「近 10 次」小方块（DR 批1 Task 9，规格 2026-12-19 §5.1）：一行十个格子，
 * 左旧右新，不够的格子在左侧留灰。
 * 入参与 caseRunStats 同向：**新到旧**（最新的排第一个），
 * UitestCaseRunStat.statuses 原样传进来即可——摆放由这里负责，调用方不必
 * 先翻转。超过十个只留最近的十个。
 * 颜色沿用先例：通过 emerald、失败与异常 destructive、没有 secondary；
 * 运行中（类型上在场）用主题主色。
 * 整条是一个 role="img"，读屏器只读汇总；格子自身藏起来，免得读成十次
 * 「色块」。汇总同时挂 title，给分不清红绿的人一个悬停提示。汇总里的
 * 「N 次失败」含异常——与同页统计条「失败」同口径。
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
  // 入参新到旧：最近的在前，超出十个时丢掉末尾（最旧）的
  const shown = statuses.slice(0, CELL_COUNT);
  // 摆成左旧右新：入参倒过来就是从左到右的顺序（shown 是 slice 出来的
  // 新数组，就地翻转不动入参）
  const leftToRight: Array<UitestRunStatus | null> = [
    ...Array<UitestRunStatus | null>(CELL_COUNT - shown.length).fill(null),
    ...shown.reverse(),
  ];
  const summary = t("uitest:lastRuns.summary", {
    total: shown.length,
    passed: shown.filter((status) => status === "passed").length,
    // 失败含异常：与同页统计条「失败」同口径（两个红格不能读成「1 次失败」）
    failed: shown.filter((status) => status === "failed" || status === "error")
      .length,
  });
  return (
    <div
      role="img"
      aria-label={summary}
      title={summary}
      className="flex items-center gap-0.5"
    >
      {leftToRight.map((status, index) => (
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
