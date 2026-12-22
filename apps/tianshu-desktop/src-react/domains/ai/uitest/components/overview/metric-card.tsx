// src-react/domains/ai/uitest/components/overview/metric-card.tsx
/**
 * 概览页的指标卡（DR 批4 Task 6；规格 DR49）：标签、大数字、一行说明。四张卡
 * （通过率 / 运行次数 / 失败的用例 / 不稳定的用例）同一个样子——值与说明的文案
 * 由页面从 lib/overview-view 的 overviewCards 取好经 t() 传进来；说明的色调跟
 * 着说明走（好 emerald、坏 destructive、其余弱化），数字本身不染色。
 */
import type { JSX, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { HintTone } from "../../lib/overview-view";

/** 说明的色调（HintTone）→ 文字色；通过 emerald、坏 destructive 沿用先例 */
const HINT_TONE_CLASS: Record<HintTone, string> = {
  muted: "text-muted-foreground",
  good: "text-emerald-600 dark:text-emerald-400",
  bad: "text-destructive",
};

export function MetricCard({
  label,
  value,
  hint,
  hintTone = "muted",
  testId,
}: {
  label: string;
  value: string;
  /** 说明（可以不止一行——运行次数卡是比较句 + 拆分句） */
  hint: ReactNode;
  hintTone?: HintTone;
  testId: string;
}): JSX.Element {
  return (
    <div
      data-testid={testId}
      className="flex flex-col gap-3 rounded-lg border border-border/50 p-4"
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-foreground">
        {value}
      </span>
      <span
        data-testid="metric-hint"
        className={cn("text-xs", HINT_TONE_CLASS[hintTone])}
      >
        {hint}
      </span>
    </div>
  );
}
