// @vitest-environment jsdom
/**
 * 标签栏基件 useRovingTabs / TabBar（DR 批4 Task 13；裁定 B4-33；台账 P3-104 /
 * B3-16）：域内三处标签栏共用——运行查看器与用例详情页是按钮式的（TabBar，自动
 * 激活），模块壳的标签是链接（只接 useRovingTabs，手动激活）。这里核基件本身：
 * - roving tabindex：选中的 0、其余 -1；
 * - → 下一个、← 上一个（首尾环绕）、Home 第一个、End 最后一个——只移焦点，
 *   给了 onActivate 才选中（自动激活）；不给只移焦点（手动激活）；
 * - 只处理这四个键：别的键（Tab）不拦——defaultPrevented 为 false、焦点不动；带
 *   修饰键的方向键（Alt+→ 之类）同样不拦；
 * - 与面板关联（panelId → 每个 tab 的 aria-controls）、tablist 的可访问名（label）；
 * - 两种样式（胶囊 / 下划线）的类名逐字照两处现款；
 * - 计数由调用方拼进 label：可访问名是「运行记录 12」整串。
 * label 是调用方翻译好的文字，不需要 i18n；仓库未装 jest-dom，断言直读 DOM。
 */
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TabBar,
  useRovingTabs,
  type TabBarVariant,
  type TabItem,
} from "../../src-react/domains/ai/uitest/components/tab-bar";

afterEach(cleanup);

type TestKey = "a" | "b" | "c";

const ITEMS: ReadonlyArray<TabItem<TestKey>> = [
  { key: "a", label: "甲", id: "tab-a" },
  { key: "b", label: "乙", id: "tab-b" },
  { key: "c", label: "丙", id: "tab-c" },
];

/** 按 id 取标签（hook 就是按 id 找元素聚焦的） */
const tab = (key: TestKey): HTMLElement =>
  document.getElementById(`tab-${key}`) as HTMLElement;

const focusOf = (): Element | null => document.activeElement;

interface HarnessOptions {
  active?: TestKey;
  variant?: TabBarVariant;
  items?: ReadonlyArray<TabItem<TestKey>>;
  panelId?: string;
  label?: string;
}

/** 夹具：渲染一个 TabBar（缺省胶囊式、选中 a），外面记 onSelect 的调用 */
function harness(options: HarnessOptions = {}) {
  const onSelect = vi.fn<(key: TestKey) => void>();
  render(
    <TabBar<TestKey>
      items={options.items ?? ITEMS}
      active={options.active ?? "a"}
      onSelect={onSelect}
      variant={options.variant ?? "pill"}
      listClassName="list"
      panelId={options.panelId}
      label={options.label}
    />,
  );
  return { onSelect };
}

/** 手动激活的夹具：照模块壳的做法——链接式的标签只接 hook，不给 onActivate */
function LinkTabs() {
  const { tabIndexOf, onKeyDown } = useRovingTabs({
    items: ITEMS,
    active: "a",
  });
  return (
    <div role="tablist" onKeyDown={onKeyDown}>
      {ITEMS.map(({ key, label, id }) => (
        <a
          key={key}
          id={id}
          role="tab"
          href={`#/${key}`}
          tabIndex={tabIndexOf(key)}
        >
          {label}
        </a>
      ))}
    </div>
  );
}

describe("useRovingTabs / TabBar", () => {
  it("roving tabindex：选中的 0、其余 -1", () => {
    harness({ active: "b" });
    expect([tab("a"), tab("b"), tab("c")].map((el) => el.tabIndex)).toEqual([
      -1, 0, -1,
    ]);
  });

  it("→ 移到下一个并选中（自动激活）", () => {
    const { onSelect } = harness();
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowRight" });
    expect(focusOf()).toBe(tab("b"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  it("首尾环绕：最后一个按 → 回到第一个；第一个按 ← 到最后一个", () => {
    harness();
    tab("c").focus();
    fireEvent.keyDown(tab("c"), { key: "ArrowRight" });
    expect(focusOf()).toBe(tab("a"));
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowLeft" });
    expect(focusOf()).toBe(tab("c"));
  });

  it("Home 到第一个、End 到最后一个", () => {
    harness();
    tab("b").focus();
    fireEvent.keyDown(tab("b"), { key: "Home" });
    expect(focusOf()).toBe(tab("a"));
    tab("b").focus();
    fireEvent.keyDown(tab("b"), { key: "End" });
    expect(focusOf()).toBe(tab("c"));
  });

  it("别的键不拦：Tab 的 defaultPrevented 为 false、焦点不动（方向键才拦）", () => {
    harness();
    tab("a").focus();
    const tabKey = createEvent.keyDown(tab("a"), { key: "Tab" });
    fireEvent(tab("a"), tabKey);
    expect(tabKey.defaultPrevented).toBe(false);
    expect(focusOf()).toBe(tab("a"));
    // 对照：方向键的事件被拦（页面不跟着滚动）
    const right = createEvent.keyDown(tab("a"), { key: "ArrowRight" });
    fireEvent(tab("a"), right);
    expect(right.defaultPrevented).toBe(true);
  });

  it("带修饰键的方向键不拦（DR 批4 修复波 C1-9）：Alt+→ 的 defaultPrevented 为 false、焦点不动、不选中；Ctrl / Meta 同理", () => {
    const { onSelect } = harness();
    tab("a").focus();
    const altRight = createEvent.keyDown(tab("a"), {
      key: "ArrowRight",
      altKey: true,
    });
    fireEvent(tab("a"), altRight);
    expect(altRight.defaultPrevented).toBe(false);
    expect(focusOf()).toBe(tab("a"));
    expect(onSelect).not.toHaveBeenCalled();
    for (const modifier of ["ctrlKey", "metaKey"] as const) {
      const event = createEvent.keyDown(tab("a"), {
        key: "Home",
        [modifier]: true,
      });
      fireEvent(tab("a"), event);
      expect(event.defaultPrevented, modifier).toBe(false);
      expect(focusOf(), modifier).toBe(tab("a"));
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("手动激活（不给 onActivate）：方向键只移焦点，不选中", () => {
    render(<LinkTabs />);
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowRight" });
    expect(focusOf()).toBe(tab("b"));
    // 选中没动：tabindex 仍按 active 算（a 是 0、b 是 -1）
    expect(tab("a").tabIndex).toBe(0);
    expect(tab("b").tabIndex).toBe(-1);
  });

  it("与面板关联、带可访问名：每个 tab 的 aria-controls 指向 panelId，tablist 叫 label", () => {
    harness({ panelId: "panel-x", label: "查看器" });
    for (const key of ["a", "b", "c"] as const) {
      expect(tab(key).getAttribute("aria-controls"), key).toBe("panel-x");
    }
    expect(screen.getByRole("tablist", { name: "查看器" })).toBeTruthy();
    // 不给 label / panelId 就不出这两个属性
    cleanup();
    harness();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBeNull();
    expect(tab("a").getAttribute("aria-controls")).toBeNull();
  });

  it("两种样式的类名：胶囊式与下划线式各照现款（选中 / 未选中，逐字）", () => {
    harness({ variant: "pill" });
    expect(tab("a").className).toBe(
      "cursor-pointer rounded-md px-2.5 py-1 transition-colors bg-primary text-primary-foreground",
    );
    expect(tab("b").className).toBe(
      "cursor-pointer rounded-md px-2.5 py-1 transition-colors text-muted-foreground hover:text-primary",
    );
    cleanup();
    harness({ variant: "underline" });
    expect(tab("a").className).toBe(
      "flex items-center border-b-2 px-3 py-2 text-sm tabular-nums transition-colors border-primary text-primary",
    );
    expect(tab("b").className).toBe(
      "flex items-center border-b-2 px-3 py-2 text-sm tabular-nums transition-colors border-transparent text-muted-foreground hover:text-primary",
    );
  });

  it("计数在标签文字里：可访问名是「运行记录 12」整串（不被拆开）", () => {
    harness({
      items: [{ key: "a", label: "运行记录 12", id: "tab-a" }],
    });
    expect(screen.getByRole("tab", { name: "运行记录 12" })).toBeTruthy();
  });
});
