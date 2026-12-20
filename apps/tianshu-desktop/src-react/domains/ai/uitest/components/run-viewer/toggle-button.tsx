// src-react/domains/ai/uitest/components/run-viewer/toggle-button.tsx
/**
 * 小开关按钮（运行查看器与步骤清单共用）：aria-pressed，点亮用主题主色。
 * 抽成共用件之前，截图标签的模式按钮组 / 并排开关（Task 5）与步骤清单的
 * 筛选条（Task 6）各有一份逐字相同的类名串。
 */
import type { JSX, ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ToggleButtonProps {
  testId: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** 外观：点亮用主题主色；未点亮灰字，悬停跟随主题 */
const toggleClass = (pressed: boolean): string =>
  cn(
    "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors",
    pressed
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border/50 text-muted-foreground hover:border-primary/30 hover:bg-primary-subtle hover:text-primary",
  );

export function ToggleButton({
  testId,
  pressed,
  onClick,
  children,
}: ToggleButtonProps): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={pressed}
      className={toggleClass(pressed)}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
