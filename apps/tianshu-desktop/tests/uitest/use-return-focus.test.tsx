// @vitest-environment jsdom
/**
 * useReturnFocus（DR 批4 Task 9；规格 DR55 / DR81 的可访问性面；裁定 B4-22 / 台账
 * P3-90）：没有触发器的受控对话框共用的还焦点出口。真实 Radix Dialog 跑在 jsdom 里
 * ——Radix 在 setTimeout(0) 里派发关闭事件，关框后的断言等一拍；仓库未装 jest-dom，
 * 断言直读 DOM。
 * 夹具 Harness 照域内对话框的结构：「打开」按钮控制 open，hook 在对话框组件 Panel
 * 里调，处理器交给 DialogContent 的 onCloseAutoFocus。
 * DR 批4 修复波 C2-6 / C2-9 补：打开前聚焦的不是 HTMLElement（SVG 元素）的那条
 * false 分支（记 null、关框还给 body），与回的处理器引用稳定。
 */
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "../../src-react/components/ui/dialog";
import {
  useReturnFocus,
  type ReturnFocusOptions,
} from "../../src-react/domains/ai/uitest/hooks/use-return-focus";
import { installRadixStubs, removeRadixStubs } from "./case-table-test-utils";

// Radix Dialog 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

afterEach(cleanup);

/** 夹具：opener 为假时不渲染「打开」按钮——「目标已不在文档里」那条用（对话框开着
 *  的时候把按钮卸掉，照菜单项卸载的样子）；clearOptionsOnClose 为真时照页面的写法
 *  ——请求随关框清掉，对话框在关框那一拍拿到的 options 就没了 */
function Harness({
  options,
  opener = true,
  clearOptionsOnClose = false,
}: {
  options?: ReturnFocusOptions;
  opener?: boolean;
  clearOptionsOnClose?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {opener && (
        <button type="button" onClick={() => setOpen(true)}>
          打开
        </button>
      )}
      <Panel
        open={open}
        onOpenChange={setOpen}
        options={clearOptionsOnClose && !open ? undefined : options}
      />
    </>
  );
}

/** 对话框组件本体：hook 在这里调，open 就是它的 prop */
function Panel({
  open,
  onOpenChange,
  options,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options?: ReturnFocusOptions;
}) {
  const onCloseAutoFocus = useReturnFocus(open, options);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogTitle>夹具对话框</DialogTitle>
        <button type="button" onClick={() => onOpenChange(false)}>
          取消
        </button>
      </DialogContent>
    </Dialog>
  );
}

/** 聚焦一个元素再点它（fireEvent.click 自己不移动焦点） */
function focusAndClick(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
  fireEvent.click(element);
}

/** 对话框里的「取消」：等对话框出来、焦点进了框（Radix 的焦点作用域把焦点移进来） */
async function cancelButton(): Promise<HTMLElement> {
  const dialog = await screen.findByRole("dialog");
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true),
  );
  return within(dialog).getByRole("button", { name: "取消" });
}

/** 点「取消」关框，等对话框从文档里卸掉 */
async function closeWith(cancel: HTMLElement): Promise<void> {
  fireEvent.click(cancel);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

describe("useReturnFocus（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）", () => {
  it("关框后焦点回到打开前聚焦的元素：不给 returnFocusTo，记 open 变真的那一拍聚焦的「打开」按钮", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "打开" });
    focusAndClick(opener);
    await closeWith(await cancelButton());
    // Radix 在 setTimeout(0) 里派发关闭事件，等一拍
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("returnFocusTo 回 undefined 等同于没给：用记下的元素（对话框把没给的可选 prop 原样交进来时就是这条路）", async () => {
    render(<Harness options={{ returnFocusTo: () => undefined }} />);
    const opener = screen.getByRole("button", { name: "打开" });
    focusAndClick(opener);
    await closeWith(await cancelButton());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("显式目标优先于记下的元素：returnFocusTo 回按钮乙，从「打开」按钮开框再关，焦点是乙", async () => {
    const view = render(
      <>
        <button type="button">乙</button>
        <Harness options={{ returnFocusTo: () => yi }} />
      </>,
    );
    // 回调只在关框那一刻调用，那时乙早已在文档里
    const yi = view.getByRole("button", { name: "乙" });
    focusAndClick(screen.getByRole("button", { name: "打开" }));
    await closeWith(await cancelButton());
    await waitFor(() => expect(document.activeElement).toBe(yi));
  });

  it("显式目标取开着时最后一次拿到的 options：调用方在关框那一拍把 options 清掉（请求随关框清掉的常见写法），关框后焦点仍是乙——处理器是 Radix 在关框那次渲染之后才调的", async () => {
    const view = render(
      <>
        <button type="button">乙</button>
        <Harness clearOptionsOnClose options={{ returnFocusTo: () => yi }} />
      </>,
    );
    const yi = view.getByRole("button", { name: "乙" });
    focusAndClick(screen.getByRole("button", { name: "打开" }));
    await closeWith(await cancelButton());
    await waitFor(() => expect(document.activeElement).toBe(yi));
  });

  it("目标是 ref 时取关框那一刻的值：开着期间才把 ref.current 赋成按钮乙，关框后焦点是乙", async () => {
    // 开框时 ref 还没挂上
    const ref = { current: null as HTMLElement | null };
    const view = render(
      <>
        <button type="button">乙</button>
        <Harness options={{ returnFocusTo: () => ref }} />
      </>,
    );
    const yi = view.getByRole("button", { name: "乙" });
    focusAndClick(screen.getByRole("button", { name: "打开" }));
    await cancelButton();
    ref.current = yi;
    await closeWith(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(document.activeElement).toBe(yi));
  });

  it("显式 null 是「不还」：只拦掉 Radix 的缺省、不聚焦——焦点落回 body，不还给记下的「打开」按钮", async () => {
    render(<Harness options={{ returnFocusTo: () => null }} />);
    const opener = screen.getByRole("button", { name: "打开" });
    focusAndClick(opener);
    await closeWith(await cancelButton());
    await waitFor(() => expect(document.activeElement).toBe(document.body));
  });

  it("目标已不在文档里：不抛，焦点照常落回 body（开框后把「打开」按钮从文档里卸掉再关框）", async () => {
    const { rerender } = render(<Harness />);
    focusAndClick(screen.getByRole("button", { name: "打开" }));
    const cancel = await cancelButton();
    rerender(<Harness opener={false} />);
    expect(screen.queryByRole("button", { name: "打开" })).toBeNull();
    await closeWith(cancel);
    await waitFor(() => expect(document.activeElement).toBe(document.body));
  });

  it("打开前聚焦的是 body（它也是 HTMLElement——走的是「记下元素」那条路，DR 批4 修复波 C2-6 改准用例名）：记下 body，关框还给 body，不抛", async () => {
    render(<Harness />);
    expect(document.activeElement).toBe(document.body);
    // 不聚焦任何按钮直接开框（fireEvent.click 不移动焦点）
    fireEvent.click(screen.getByRole("button", { name: "打开" }));
    await closeWith(await cancelButton());
    await waitFor(() => expect(document.activeElement).toBe(document.body));
  });

  it("打开前聚焦的不是 HTMLElement（SVG 元素）：记 null，关框还给 body、不抛（DR 批4 修复波 C2-6）", async () => {
    render(<Harness />);
    // 带 tabindex 的 SVG 元素：它自己是可聚焦的——若被错记成目标，关框那一刻会
    // 真的聚焦到它身上（没有 tabindex 的话 focus() 无效、焦点本来就在 body，看不出）
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("tabindex", "0");
    document.body.appendChild(svg);
    // 开框那一拍 document.activeElement 是 SVG 元素（instanceof HTMLElement 为假）；
    // 只在点「打开」的那一拍顶替，之后的读取回到真值（Radix 的焦点作用域也读它）
    Object.defineProperty(document, "activeElement", {
      get: () => svg,
      configurable: true,
    });
    try {
      fireEvent.click(screen.getByRole("button", { name: "打开" }));
    } finally {
      Reflect.deleteProperty(document, "activeElement");
    }
    await closeWith(await cancelButton());
    await waitFor(() => expect(document.activeElement).toBe(document.body));
    svg.remove();
  });

  it("回的处理器引用稳定（DR 批4 修复波 C2-9）：重渲染、开关对话框都不换新函数", () => {
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useReturnFocus(open),
      { initialProps: { open: false } },
    );
    const first = result.current;
    rerender({ open: true });
    rerender({ open: false });
    expect(result.current).toBe(first);
  });
});
