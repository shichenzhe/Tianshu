// src-react/domains/ai/uitest/components/case-table/busy-menu-trigger.tsx
/**
 * 「⋯」下拉菜单的触发器在途守卫（DR 批1 终审修复 / 台账 P3-87；DR 批3 Task 13 评审
 * I-1 抽成共用件）：用例表格的行菜单（case-row-menu）与用例详情页标题行
 * （case-header）各有一个「⋯」，在途（启停 / 发布 / 同步 / 删除进行中）时的可访问性
 * 语义必须一致——「看着是禁用、打不开菜单，但仍然可聚焦」。两处都经这一个组件挂
 * DropdownMenuTrigger，语义只在这一份里改。
 * - 不用原生 disabled：Radix 关菜单时把焦点还给触发器，原生禁用的按钮聚不上焦，
 *   键盘用户做完一次操作后焦点会掉到页面底部（body）。所以只用 aria-disabled +
 *   aria-busy 标记（aria-busy 另给行操作格容器 case-table.tsx 的 RowActionsCell：
 *   has-[[aria-busy=true]]:opacity-100 在途期间保持露出）。
 * - 开菜单的动作由触发器上的两个事件守卫拦掉：Radix 把传进来的处理器排在自己的
 *   之前、后者检查 defaultPrevented——pointerdown 上拦切换开合，Enter / 空格 / 方向
 *   键上拦打开；Tab 等别的键不拦，在途时焦点照常能离开。菜单根本身保持非受控。
 * - ref 经 DropdownMenuTrigger 转给 asChild 的子元素：删除确认框关框后焦点还到
 *   触发器（裁定 B3-16 / 台账 P3-90）——调用方拿它传 useCaseActions.requestDelete
 *   的 returnFocusTo。
 */
import type { ReactElement, Ref } from "react";
import type { JSX } from "react";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export interface BusyMenuTriggerProps {
  /** 在途（useCaseActions 的 busy）：看着禁用、打不开菜单，仍可聚焦 */
  busy: boolean;
  /** 触发器元素（asChild 下去的那个按钮）——删除确认框关框后焦点还给它 */
  ref?: Ref<HTMLButtonElement>;
  children: ReactElement;
}

/** 会在「⋯」触发器上打开菜单的按键：Radix 的 DropdownMenuTrigger 上 Enter / 空格
 *  打开、ArrowDown 打开（ArrowUp 一并拦——在途时触发器上不该有任何开菜单的动作）。
 *  Tab 不在其中：在途时焦点照常能离开 */
const MENU_OPEN_KEYS: readonly string[] = [
  "Enter",
  " ",
  "ArrowDown",
  "ArrowUp",
];

export function BusyMenuTrigger({
  busy,
  ref,
  children,
}: BusyMenuTriggerProps): JSX.Element {
  return (
    <DropdownMenuTrigger
      asChild
      ref={ref}
      aria-busy={busy}
      aria-disabled={busy}
      // 在途时拦掉开菜单的指针动作（Radix 的触发器在 pointerdown 上切换开合）
      onPointerDown={(event) => {
        if (busy) event.preventDefault();
      }}
      // 在途时拦掉会开菜单的键；Tab 等别的键不拦
      onKeyDown={(event) => {
        if (busy && MENU_OPEN_KEYS.includes(event.key)) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </DropdownMenuTrigger>
  );
}
