// src-react/domains/ai/uitest/components/step-kind.tsx
/**
 * 步骤 kind → 图标（DR 批3 Task 7 / C15：自当时的步骤时间线组件原样搬出——DR 批4
 * Task 11 删掉了那个文件，本文件留下）。四个消费方共用这一份映射：步骤编辑器的
 * 「添加步骤」菜单与卡片头（editor/steps-editor）、表单头（editor/step-forms）、
 * 步骤清单（step-list，DR 批3 Task 10——用例详情页的步骤标签页与 DR 批4 Task 11 起
 * 团队面板的只读清单共用）、版本历史的差异面板（case-detail/version-diff-pane，
 * DR 批3 Task 12）。
 * EN3（工程版批 1）：loop/branch 两键编译闭合（Repeat/GitBranch）——块 kind 的
 * 完整编辑 UI 后置批 7 时只保清单可渲染。Record 的键写全才过编译：core
 * 新增 kind 时这里跟着红。
 */
import {
  Camera,
  GitBranch,
  Globe,
  MousePointerClick,
  Repeat,
  ScanText,
  SearchCheck,
  Timer,
  type LucideIcon,
} from "lucide-react";
import type { UitestStep } from "@tianshu/core/uitest/schema";

export const KIND_ICON: Record<UitestStep["kind"], LucideIcon> = {
  goto: Globe,
  act: MousePointerClick,
  extract: ScanText,
  expect: SearchCheck,
  wait: Timer,
  screenshot: Camera,
  loop: Repeat,
  branch: GitBranch,
};
