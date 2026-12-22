// src-react/domains/ai/uitest/components/runs-classes.ts
/**
 * 运行记录页与运行结果页几个文件共用的样式常量（DR 批2 Task 8 修复轮 1：此前
 * RunsView / runs-toolbar / prune-runs-dialog 各定义一份；终审修复 D-M7 起运行
 * 结果页一侧——views/RunView 与 components/run-viewer/ 下的标题行、错误摘要卡、
 * 截图 / 步骤详情标签、读图件——也从这里引，批 2 自己不再各写一份）。
 * - HOVER_CLASS：规范里的触发按钮悬停效果——悬停底色 / 文字 / 边框跟随主题。
 *   带额外修饰的（`h-7 ${HOVER_CLASS}`、`h-6 px-2 text-xs ${HOVER_CLASS}`）
 *   把修饰写在前面、常量接在后面，不另起私有常量。
 * - POPOVER_CLASS：规范里的弹出层边框——border-border/50 + rounded-lg + shadow-lg。
 * - STICKY_HEADER_CLASS（DR 批4 Task 10 加）：粘住表格表头的类名串——给裸 <table>
 *   + 表格基件的 <TableHeader> 用（粘住的表头要贴着真正的滚动容器，且配分离边框
 *   模型，边框挪到单元格；做法见 runs-table.tsx 表格处的说明）。值照 runs-table /
 *   case-table 两张既有表的表头逐字；凭据表（Task 10）起从这里引，两张既有表在
 *   Task 12 改引。
 * uitest 域其余文件里（用例页、团队面板、编辑器等）的同款类名串不在本批收
 * 编——全域的收口入复杂度台账 P3-70，这里不动（悬停串的字面量 2026-12-22 数是
 * 17 个文件 45 处，含上面这份定义本身；数字随各批改动走，以台账为准）。
 */

export const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

export const POPOVER_CLASS = "border border-border/50 rounded-lg shadow-lg";

export const STICKY_HEADER_CLASS =
  "sticky top-0 z-10 bg-background [&_tr]:border-b-0 [&_th]:border-b [&_th]:border-primary/10";
