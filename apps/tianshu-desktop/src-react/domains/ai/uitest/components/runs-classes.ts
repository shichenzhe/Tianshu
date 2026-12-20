// src-react/domains/ai/uitest/components/runs-classes.ts
/**
 * 运行记录页几个文件共用的样式常量（DR 批2 Task 8 修复轮 1：此前 RunsView /
 * runs-toolbar / prune-runs-dialog 各定义一份）。
 * - HOVER_CLASS：规范里的触发按钮悬停效果——悬停底色 / 文字 / 边框跟随主题。
 * - POPOVER_CLASS：规范里的弹出层边框——border-border/50 + rounded-lg + shadow-lg。
 * 只收运行记录页自己的这几处；uitest 域其余文件里的同款类名串是终审「悬停类名串
 * 全域收口」的事，这里不动。
 */

export const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

export const POPOVER_CLASS = "border border-border/50 rounded-lg shadow-lg";
