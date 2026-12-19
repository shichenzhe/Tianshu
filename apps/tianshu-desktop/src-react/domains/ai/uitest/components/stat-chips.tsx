// src-react/domains/ai/uitest/components/stat-chips.tsx
/**
 * 可点的统计条（DR 批1 Task 9，规格 2026-12-19 §5.1、DR14）：每格是「标签
 * 计数」，点亮的那格再点一次回到全部（回调 null）。显示哪几格、各格计数
 * 多少由调用方算（lib/case-table 的 summarizeCases），这里只管点。
 * 每格带 data-testid="chip-<key>"，文案是「标签 计数」。
 * 样式沿用标签筛选的先例（automation UitestTargetFields）。
 */
import { cn } from "@/lib/utils";

export interface Chip {
  key: string;
  label: string;
  count: number;
}

export function StatChips({
  chips,
  active,
  onChange,
}: {
  chips: Chip[];
  active: string | null;
  onChange: (key: string | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {chips.map((chip) => {
        const isActive = chip.key === active;
        return (
          <button
            key={chip.key}
            type="button"
            data-testid={`chip-${chip.key}`}
            aria-pressed={isActive}
            className={cn(
              "cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors",
              isActive
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border/50 text-muted-foreground hover:border-primary/30 hover:bg-primary-subtle hover:text-primary",
            )}
            onClick={() => onChange(isActive ? null : chip.key)}
          >
            {chip.label}{" "}
            <span
              className={cn("tabular-nums", !isActive && "text-foreground")}
            >
              {chip.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
