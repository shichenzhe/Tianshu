// src-react/domains/ai/uitest/components/status-pill.tsx
/**
 * 状态徽标（DR 批1 Task 9，规格 2026-12-19 §5.1）：全模块同一种样式的状态
 * 标签——用例列表的「最近结果」、运行结果页的步骤计数等都用它。
 * 配色沿用先例（C1）：通过 emerald（原 RunStatusBadge 的写法——DR 批4 Task 11 起
 * 该件已删，运行状态徽标只剩这一份）、失败与异常 destructive、运行中主题主色并转圈、
 * 不稳定 amber（警示）、未运行与已跳过 secondary。主题色只用主题变量，不写死色系。
 * - rest props 与 ref 随 ...rest 透传到徽标的 DOM（各分支都透传；DR 批4 修复波 B-1）：
 *   徽标能被直接放进 Radix 的 asChild 触发器（团队页的 IconTooltip）——Slot 把事件
 *   处理器、data-state 与 ref 合并到子元素上，不转发就整条失效。ref 在 React 19 里
 *   是普通 prop：Badge 把 ...props 铺到 div 上，React 从 props 里取 ref 挂到 DOM。
 *   调用方给的 className 排在本分支的类名之后（tailwind-merge 后者胜）；variant 由
 *   status 决定，不收。
 */
import type { ComponentProps, Ref } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusPillStatus =
  "passed" | "failed" | "error" | "running" | "never" | "skipped" | "flaky";

export type StatusPillProps = Omit<
  ComponentProps<typeof Badge>,
  "children" | "variant"
> & {
  status: StatusPillStatus;
  /** 徽标 DOM 的 ref（Radix asChild 触发器合并进来的那个——提示定位靠它） */
  ref?: Ref<HTMLDivElement>;
};

/** 浅底深字的实色徽标（含 dark 变体）：通过 emerald、不稳定 amber */
const TONE_CLASS: Record<"passed" | "flaky", string> = {
  passed:
    "border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  flaky:
    "border-0 bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
};

export function StatusPill({ status, className, ...rest }: StatusPillProps) {
  const { t } = useTranslation(["uitest"]);
  const label = t(`uitest:status.${status}`);
  if (status === "running") {
    return (
      <Badge className={cn("gap-1", className)} {...rest}>
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        {label}
      </Badge>
    );
  }
  if (status === "failed" || status === "error") {
    return (
      <Badge variant="destructive" className={className} {...rest}>
        {label}
      </Badge>
    );
  }
  if (status === "passed" || status === "flaky") {
    return (
      <Badge className={cn(TONE_CLASS[status], className)} {...rest}>
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className={className} {...rest}>
      {label}
    </Badge>
  );
}
