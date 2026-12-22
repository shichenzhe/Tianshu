// src-react/domains/ai/uitest/components/empty-state.tsx
/**
 * 空态（DR 批1 Task 9，规格 2026-12-19 §5.1、DR27）：图标、标题、一行说明、
 * 操作区。用在「一个用例都没有」「筛选无结果」这类整块为空的地方；样式
 * 沿用旧用例页空态（居中竖排、弱化图标与说明）。
 */
import type { ReactNode } from "react";

export function EmptyState({
  icon,
  title,
  description,
  actions,
}: {
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center text-muted-foreground/50"
      >
        {icon}
      </div>
      <p className="text-base font-medium text-foreground">{title}</p>
      {description !== undefined && (
        <div className="max-w-sm text-sm text-muted-foreground">
          {description}
        </div>
      )}
      {actions !== undefined && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
