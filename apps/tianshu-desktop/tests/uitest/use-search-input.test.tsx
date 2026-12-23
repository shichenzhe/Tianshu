// @vitest-environment jsdom
/**
 * useSearchInput（DR 批4 Task 12；裁定 B4-31 / 台账 P3-80）：用例页搜索框的受控输入
 * + 输入法合成门控，不防抖——每击一键即写地址。合成期间不写，合成结束以输入框此刻
 * 的值补写；地址上的搜索词外来的变化（清除筛选、后退、深链接）输入框跟过去，合成
 * 中途来的不覆盖输入框、不打断合成。
 * 夹具 Harness 照 SearchBox 的结构：hook 的处理器交给一个 <input>，
 * compositionend / blur 带元素此刻的值，reset 挂在一个按钮上；另渲染写回次数
 * （write 每被调一次加一）。write 是替身、地址不跟着变——合成结束那一拍「拿外来的
 * 旧值去比」的话，刚上屏的词会被它盖掉，在这里看得见。仓库未装 jest-dom，断言直读 DOM。
 */
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSearchInput } from "../../src-react/domains/ai/uitest/hooks/use-search-input";

const write = vi.fn<(search: string) => void>();

beforeEach(() => {
  write.mockClear();
});

afterEach(cleanup);

function Harness({ search }: { search: string }) {
  const [writes, setWrites] = useState(0);
  const state = useSearchInput(search, (value) => {
    write(value);
    setWrites((count) => count + 1);
  });
  return (
    <>
      <input
        aria-label="搜索"
        value={state.text}
        onChange={(event) => state.onChange(event.target.value)}
        onCompositionStart={state.onCompositionStart}
        onCompositionEnd={(event) =>
          state.onCompositionEnd(event.currentTarget.value)
        }
        onBlur={(event) => state.onBlur(event.currentTarget.value)}
      />
      <button type="button" onClick={state.reset}>
        reset
      </button>
      <output data-testid="writes">{writes}</output>
    </>
  );
}

function input(): HTMLInputElement {
  return screen.getByLabelText("搜索") as HTMLInputElement;
}

/** 写回次数（夹具渲染出来的） */
function writeCount(): number {
  return Number(screen.getByTestId("writes").textContent);
}

describe("useSearchInput（DR 批4 Task 12，裁定 B4-31 / 台账 P3-80）", () => {
  it("每击一键立刻写、文字立刻上屏", () => {
    render(<Harness search="" />);
    fireEvent.change(input(), { target: { value: "登" } });
    expect(input().value).toBe("登");
    expect(writeCount()).toBe(1);
    expect(write).toHaveBeenCalledExactlyOnceWith("登");
  });

  it("输入法合成期间不写，结束时补写一次：compositionstart → change「n」→ change「你」→ 上屏「你好」→ compositionend", () => {
    render(<Harness search="" />);
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: "n" } });
    fireEvent.change(input(), { target: { value: "你" } });
    // 拼音 / 中间态照常上屏，地址不动
    expect(input().value).toBe("你");
    expect(writeCount()).toBe(0);
    // 上屏的词是最后一个 input 落下的——还在合成里，照旧不写
    fireEvent.change(input(), { target: { value: "你好" } });
    expect(writeCount()).toBe(0);
    fireEvent.compositionEnd(input());
    expect(input().value).toBe("你好");
    expect(writeCount()).toBe(1);
    expect(write).toHaveBeenCalledExactlyOnceWith("你好");
  });

  it("地址上的搜索词从外面变了，输入框跟过去", () => {
    const { rerender } = render(<Harness search="" />);
    fireEvent.change(input(), { target: { value: "旧词" } });
    rerender(<Harness search="订单" />);
    expect(input().value).toBe("订单");
  });

  it("地址上是输入框文字去空格后的样子时不打字：输入「登 」之后地址是「登」——末尾空格不被吃掉、write 没有多调", () => {
    const { rerender } = render(<Harness search="" />);
    fireEvent.change(input(), { target: { value: "登 " } });
    expect(writeCount()).toBe(1);
    // 写回落定：地址上的 q 去了首尾空格
    rerender(<Harness search="登" />);
    expect(input().value).toBe("登 ");
    expect(writeCount()).toBe(1);
  });

  it("合成中途地址变了：不打断合成——输入框不被覆盖，合成结束时以输入框的值补写，合成出来的词赢", () => {
    const { rerender } = render(<Harness search="" />);
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: "n" } });
    // 合成中途清除筛选 / 后退：地址上的搜索词外来的变化
    rerender(<Harness search="订单" />);
    expect(input().value).toBe("n");
    expect(writeCount()).toBe(0);
    fireEvent.change(input(), { target: { value: "你好" } });
    fireEvent.compositionEnd(input());
    expect(input().value).toBe("你好");
    expect(write).toHaveBeenCalledExactlyOnceWith("你好");
    // 地址没跟着这一次写回变（替身）：输入框仍是合成出来的词，没有被外来的旧值盖掉
    rerender(<Harness search="订单" />);
    expect(input().value).toBe("你好");
    expect(writeCount()).toBe(1);
  });

  it("合成没等到 compositionend 就失焦（兜底，DR 批4 修复波 C1-7）：blur 清掉合成标记、按输入框此刻的值补写；之后的击键照常立刻写", () => {
    render(<Harness search="" />);
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: "ni" } });
    expect(writeCount()).toBe(0);
    fireEvent.blur(input());
    expect(write).toHaveBeenCalledExactlyOnceWith("ni");
    expect(input().value).toBe("ni");
    // 标记已清：之后的击键立刻写（不必再等一次 compositionend）
    fireEvent.change(input(), { target: { value: "你好" } });
    expect(write).toHaveBeenLastCalledWith("你好");
    expect(writeCount()).toBe(2);
  });

  it("不在合成中时 blur 不写", () => {
    render(<Harness search="" />);
    fireEvent.change(input(), { target: { value: "登" } });
    fireEvent.blur(input());
    expect(write).toHaveBeenCalledExactlyOnceWith("登");
  });

  it("blur 兜底不动「合成结束以输入框的值补写」那条：先 compositionend 再 blur（Chromium 失焦时 compositionend 先到）只写一次、写的是输入框的值", () => {
    render(<Harness search="" />);
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: "你好" } });
    fireEvent.compositionEnd(input());
    fireEvent.blur(input());
    expect(write).toHaveBeenCalledExactlyOnceWith("你好");
    expect(input().value).toBe("你好");
  });

  it("reset（DR 批4 修复波 C1-4）：输入框清空、合成标记清掉——合成中途 reset 之后再击键照常立刻写", () => {
    render(<Harness search="" />);
    // 只有空白：地址上去空格后仍是空串，输入框跟着地址的效应不会动它
    fireEvent.change(input(), { target: { value: "   " } });
    expect(write).toHaveBeenCalledExactlyOnceWith("   ");
    fireEvent.click(screen.getByRole("button", { name: "reset" }));
    expect(input().value).toBe("");
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: "n" } });
    expect(writeCount()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "reset" }));
    expect(input().value).toBe("");
    expect(writeCount()).toBe(1);
    // 合成标记已清：这一击不在合成里了，立刻写
    fireEvent.change(input(), { target: { value: "你" } });
    expect(write).toHaveBeenLastCalledWith("你");
    expect(writeCount()).toBe(2);
  });
});
