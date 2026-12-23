// @vitest-environment jsdom
/**
 * useConfirm（DR 批1 Task 9）：Promise 式确认框——确定 / 取消 / Esc 各自的
 * 结果、红色确定按钮、缺省文案、前一个未答复又来一个时的收口。用一个探针
 * 组件调用 useConfirm，把 confirm 与 dialog 暴露给测试。真实 i18n（zh-CN）
 * 据文案断言；仓库未装 jest-dom，断言直读 DOM。
 * DR 批3 Task 10（裁定 B3-16 / 台账 P3-90）：关框后焦点还给打开确认框那一刻
 * 聚焦的元素，returnFocusTo 可指定别的目标（元素或 ref）。
 */
import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../src-react/i18n";
import {
  useConfirm,
  type ConfirmOptions,
} from "../../src-react/domains/ai/uitest/components/confirm-dialog";

// Radix Dialog 交互桩（create-case-dialog.test 先例）
beforeAll(() => {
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
});
afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(cleanup);

const exposed: {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  dialog: ReactNode;
} = { confirm: () => Promise.resolve(false), dialog: null };

/** 最近一次落定的结果（null = 还没有任何确认落定） */
let resolved: boolean | null = null;
/** 每次发起的确认各自的结果，按发起顺序（null = 未决） */
let outcomes: Array<boolean | null> = [];

/** 探针组件：调用 useConfirm，把两个产物交给测试，并渲染 children（放一个
 *  打开确认框前聚焦着的按钮）与 dialog */
function Probe({ children }: { children?: ReactNode }) {
  const { confirm, dialog } = useConfirm();
  exposed.confirm = confirm;
  exposed.dialog = dialog;
  return (
    <>
      {children}
      {dialog}
    </>
  );
}

/** 发起一次确认并记下它的结果 */
function ask(options: ConfirmOptions) {
  const slot = outcomes.push(null) - 1;
  act(() => {
    void exposed.confirm(options).then((value) => {
      outcomes[slot] = value;
      resolved = value;
    });
  });
}

beforeEach(() => {
  resolved = null;
  outcomes = [];
});

function renderProbe(children?: ReactNode) {
  return render(<Probe>{children}</Probe>);
}

describe("useConfirm", () => {
  it("点确定 resolve true，点取消 resolve false；destructive 时确定按钮是红色；文案缺省为「确定」「取消」", async () => {
    renderProbe();
    ask({ title: "删除用例", destructive: true });
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(resolved).toBe(false));
    ask({ title: "删除用例", destructive: true });
    const confirmButton = await screen.findByRole("button", { name: "确定" });
    expect(confirmButton.className).toContain("bg-destructive");
    fireEvent.click(confirmButton);
    await waitFor(() => expect(resolved).toBe(true));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("框里有标题与说明，弹出层样式照规范（border-border/50 rounded-lg shadow-lg）", async () => {
    renderProbe();
    ask({ title: "删除用例", description: "其全部运行历史将一并删除" });
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("删除用例");
    expect(dialog.textContent).toContain("其全部运行历史将一并删除");
    expect(dialog.className).toContain("border-border/50");
    expect(dialog.className).toContain("rounded-lg");
    expect(dialog.className).toContain("shadow-lg");
  });

  it("没写 destructive 时确定按钮是主题主色", async () => {
    renderProbe();
    ask({ title: "离开？" });
    const confirmButton = await screen.findByRole("button", { name: "确定" });
    expect(confirmButton.className).toContain("bg-primary");
    expect(confirmButton.className).not.toContain("bg-destructive");
  });

  it("confirmLabel / cancelLabel 覆盖缺省文案", async () => {
    renderProbe();
    ask({ title: "有未保存的修改", confirmLabel: "离开", cancelLabel: "留下" });
    expect(await screen.findByRole("button", { name: "留下" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "离开" }));
    await waitFor(() => expect(resolved).toBe(true));
  });

  it("按 Esc 关闭按「取消」结掉", async () => {
    renderProbe();
    ask({ title: "删除用例" });
    await screen.findByRole("alertdialog");
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
      code: "Escape",
    });
    await waitFor(() => expect(resolved).toBe(false));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("还没答复又来一个：前一个按「取消」结掉（false），框里换成后一个", async () => {
    renderProbe();
    ask({ title: "第一个" });
    ask({ title: "第二个" });
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("第二个");
    expect(dialog.textContent).not.toContain("第一个");
    await waitFor(() => expect(outcomes[0]).toBe(false));
    expect(outcomes[1]).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() => expect(outcomes).toEqual([false, true]));
  });

  it("没有说明文字时不产生无障碍告警（不指向不存在的说明 id）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      renderProbe();
      ask({ title: "只有标题" });
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog.getAttribute("aria-describedby")).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("持有者卸载时框消失，未答复的那一个按「取消」结掉（不悬着）", async () => {
    const { unmount } = renderProbe();
    ask({ title: "删除用例" });
    await screen.findByRole("alertdialog");
    unmount();
    await waitFor(() => expect(resolved).toBe(false));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("关框后焦点还给打开确认框那一刻聚焦的元素（DR 批3 Task 10，裁定 B3-16 / 台账 P3-90）", async () => {
    renderProbe(<button type="button">甲</button>);
    const jia = screen.getByRole("button", { name: "甲" });
    act(() => {
      jia.focus();
    });
    expect(document.activeElement).toBe(jia);
    ask({ title: "删除用例" });
    // 框开着时焦点在框里
    const cancel = await screen.findByRole("button", { name: "取消" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    await waitFor(() => expect(resolved).toBe(false));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // 关框后还给甲（Radix 在 setTimeout(0) 里派发关闭事件，等一拍）
    await waitFor(() => expect(document.activeElement).toBe(jia));
  });

  it("returnFocusTo 优先：甲聚焦时打开、传 returnFocusTo: 乙，点「取消」后是乙；给 ref 时聚焦关框那一刻的值，取不到就不聚焦", async () => {
    renderProbe(
      <>
        <button type="button">甲</button>
        <button type="button">乙</button>
      </>,
    );
    const jia = screen.getByRole("button", { name: "甲" });
    const yi = screen.getByRole("button", { name: "乙" });
    act(() => {
      jia.focus();
    });
    ask({ title: "删除用例", returnFocusTo: yi });
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(outcomes).toEqual([false]));
    await waitFor(() => expect(document.activeElement).toBe(yi));
    // ref 形态：关框那一刻读 current——还没挂上（null）就不聚焦，焦点落回 body
    const ref = { current: null as HTMLElement | null };
    ask({ title: "删除用例", returnFocusTo: ref });
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(outcomes).toEqual([false, false]));
    await waitFor(() => expect(document.activeElement).toBe(document.body));
    // 挂上了就聚焦
    ref.current = jia;
    ask({ title: "删除用例", returnFocusTo: ref });
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(outcomes).toEqual([false, false, false]));
    await waitFor(() => expect(document.activeElement).toBe(jia));
  });

  it("显式 returnFocusTo: null 是「不还」（DR 批4 修复波 C2-3，与 useReturnFocus 同一语义）：甲聚焦时打开、传 null，关框后焦点落回 body，不还给甲", async () => {
    renderProbe(<button type="button">甲</button>);
    const jia = screen.getByRole("button", { name: "甲" });
    act(() => {
      jia.focus();
    });
    expect(document.activeElement).toBe(jia);
    ask({ title: "删除用例", returnFocusTo: null });
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(outcomes).toEqual([false]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // 关框后的那一拍也看过：始终不回到甲
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(document.body);
    expect(document.activeElement).not.toBe(jia);
  });
});
