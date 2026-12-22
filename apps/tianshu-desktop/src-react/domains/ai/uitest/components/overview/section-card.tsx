// src-react/domains/ai/uitest/components/overview/section-card.tsx
/**
 * 概览页的区块卡（DR 批4 Task 6；规格 DR48）：标题行（左标题、右操作区）+ 内容。
 * 两张图、「需要关注」「最近运行」各是一张；标题是三级标题（页面标题之下）。
 * 不持状态、不取数——内容与操作区由页面给。
 */
import type { JSX, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SectionCard({
  title,
  action,
  children,
  testId,
  className,
}: {
  title: string;
  /** 标题行右侧的操作区（「查看全部」之类）；不给就不出 */
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
  className?: string;
}): JSX.Element {
  return (
    <section
      data-testid={testId}
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-border/50 p-4",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
