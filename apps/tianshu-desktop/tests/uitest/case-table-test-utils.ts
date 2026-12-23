/**
 * 用例表格类组件的测试共用（DR 批1 Task 13）：Radix 交互桩、Select 选项切换、
 * 手攥的 Promise、目录行夹具与行菜单的打开。此前 Radix 桩 / selectOption /
 * deferred / folder() 在 create-case-dialog.test 与 duplicate-case-dialog.test
 * 各有一份逐字相同的副本；用例页两个测试文件再要用，就收在这一份里。
 * DR 批4 Task 10 起另收「对话框点取消关框后焦点回到某处」的样板（见
 * cancelDialogExpectFocusBack）。
 * 仓库未装 jest-dom，断言一律直读 DOM。
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, vi } from "vitest";
import type { UitestFolderRow } from "../../src-react/domains/ai/uitest/api/uitest.api";

/** 夹具里的时间戳（目录行、用例行的日期字段） */
export const ISO = "2026-12-19T00:00:00.000Z";

/** 目录行夹具：parentId=0 为根；日期字段给 ISO 字符串 */
export function folder(
  id: number,
  parentId: number,
  name: string,
): UitestFolderRow {
  return {
    id,
    userId: 1,
    workspaceId: 7,
    parentId,
    name,
    createdAt: ISO,
    updatedAt: ISO,
  };
}

/** Radix Dialog / Select / DropdownMenu 在 jsdom 的交互桩（folder-tree.test /
 *  team-run-panel.test 先例）：popper 的 ResizeObserver、菜单项与下拉触发器的
 *  scrollIntoView / 指针捕获。调用方 beforeAll 装、afterAll 经
 *  removeRadixStubs 卸。 */
export function installRadixStubs(): void {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
}

/** 卸掉 installRadixStubs 装的全局桩（原型方法照先例不还原） */
export function removeRadixStubs(): void {
  vi.unstubAllGlobals();
}

/** 打开 Radix Select：mouse pointerDown（selectOption 的入参） */
export const MOUSE_POINTER_DOWN = {
  button: 0,
  ctrlKey: false,
  pointerType: "mouse",
} as const;

/** Radix Select 选项切换：mouse pointerDown 展开 + click 选中（照
 *  tests/ai/create-task-project.test.tsx 先例） */
export async function selectOption(
  trigger: HTMLElement,
  optionName: string,
): Promise<void> {
  fireEvent.pointerDown(trigger, MOUSE_POINTER_DOWN);
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

/** 手里攥着的 Promise（提交进行中、加载未决的用例用） */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** 打开一行的「⋯」菜单：pointerDown 展开，再补一个 click（照
 *  tests/ai/expert-sub-menu.test.tsx 先例）。菜单就位与否由调用方 await */
export function openRowMenu(rowId: number): void {
  const trigger = within(screen.getByTestId(`case-row-${rowId}`)).getByRole(
    "button",
    { name: "更多操作" },
  );
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
}

/** 对话框点「取消」关框后焦点回到 target（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90 的
 *  页面测试样板；此前在 case-list / case-detail-view / runs-view / team-run-panel
 *  的页面测试里逐字出现多处）。前提：对话框已经被打开（调用方点过入口）。四步——
 *  等对话框出来；等焦点进了框（Radix 的焦点作用域把焦点移进来——经菜单打开时，
 *  菜单关下想把焦点还给触发器，被对话框的焦点陷阱拦回）；点框里的「取消」；等它
 *  从文档里卸掉，再等焦点回到 target（Radix 在 setTimeout(0) 里派发关闭事件，关框
 *  后的断言要等一拍）。role 是对话框的角色：Dialog 是 "dialog"（缺省），确认框是
 *  "alertdialog" */
export async function cancelDialogExpectFocusBack(
  target: HTMLElement,
  role: "dialog" | "alertdialog" = "dialog",
): Promise<void> {
  const dialog = await screen.findByRole(role);
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true),
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole(role)).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(target));
}
