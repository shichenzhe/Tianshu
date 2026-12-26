// @vitest-environment jsdom
/**
 * Sheet 基件（工作流列表第 2 批，运行抽屉的外壳）：建在 Radix Dialog 上的右侧抽屉。
 * 1. 打开后 role=dialog、可访问名取自 SheetTitle、带 sheet-panel 类；点 SheetClose 回调
 *    onOpenChange(false)，受控关上后从文档卸载（jsdom 没有动画，立即卸载）。
 * 2. 滑动 / 淡入淡出的类名在样式表里有定义——本仓没装 tw-animate-css，dialog.tsx 里那串
 *    animate-in / slide-in-from-* 类名并不生成 CSS，抽屉的关键帧与状态选择器在
 *    globals.css 里自写，两边的类名要对得上。
 * 3. 渲染了 SheetDescription 时，aria-describedby 指到描述元素——关联由 Radix 自己挂，
 *    基件不传 aria-describedby 去抹它（不渲染描述时 Radix 也不挂）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";

const onOpenChange = vi.fn();

function Example() {
  const [open, setOpen] = useState(true);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange(next);
      }}
    >
      <SheetContent>
        <SheetTitle>抽屉标题</SheetTitle>
        <SheetClose asChild>
          <button type="button">关</button>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}

afterEach(() => {
  cleanup();
  onOpenChange.mockClear();
});

describe("Sheet 基件", () => {
  it("打开：右侧抽屉在文档里、可访问名取自标题；关上：回调 onOpenChange(false) 后从文档卸载", async () => {
    render(<Example />);
    const dialog = await screen.findByRole("dialog", { name: "抽屉标题" });
    expect(dialog.className).toContain("sheet-panel");
    expect(dialog.className).toContain("right-0");
    fireEvent.click(screen.getByRole("button", { name: "关" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("渲染了 SheetDescription 时，aria-describedby 指到描述元素", async () => {
    render(
      <Sheet defaultOpen>
        <SheetContent>
          <SheetTitle>标题</SheetTitle>
          <SheetDescription data-testid="desc">说明文字</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    const dialog = await screen.findByRole("dialog", { name: "标题" });
    expect(dialog.getAttribute("aria-describedby")).toBe(
      screen.getByTestId("desc").id,
    );
  });

  it("滑动 / 淡入淡出的类名在样式表里有定义", () => {
    const css = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../../src-react/styles/globals.css",
      ),
      "utf8",
    );
    for (const selector of [
      '.sheet-panel[data-state="open"]',
      '.sheet-panel[data-state="closed"]',
      '.sheet-overlay[data-state="open"]',
      '.sheet-overlay[data-state="closed"]',
    ]) {
      expect(css).toContain(`${selector} {`);
    }
  });
});
