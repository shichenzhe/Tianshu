// src-react/domains/ai/uitest/components/tab-bar.tsx
/**
 * 标签栏基件（DR 批4 Task 13；裁定 B4-33；台账 P3-104 / B3-16）：域内三处标签栏
 * 共用的键盘走位——APG tabs 的 roving tabindex：选中的标签 tabIndex 0、其余 -1
 * （Tab 键从选中的那个进出标签栏）；→ 下一个、← 上一个（首尾环绕）、Home 第一个、
 * End 最后一个在标签之间移焦点。
 * - useRovingTabs：只管走位（方向键与 tabIndex），标签长什么样由调用方画。给了
 *   onActivate 是自动激活（焦点落到哪个标签就选中哪个）；不给是手动激活（只移
 *   焦点）——链接式的标签用这一种（模块壳的顶栏标签：回车由浏览器跟随链接）。
 *   按 items 的 id 找元素聚焦（document.getElementById），不经 ref：模块壳的标签
 *   是注册到顶栏槽位的元素、由顶栏渲染，不在壳自己返回的那棵树里。
 * - TabBar：按钮式的标签栏（自动激活），胶囊 / 下划线两种样式——tab 的类名逐字
 *   沿用运行查看器与用例详情页的现款；tablist 自己的类名（尺寸、圆角、底色）由
 *   调用方给。带计数的标签由调用方把计数拼进 label（可访问名才是「运行记录 12」
 *   整串）。
 * - 只处理 → ← Home End 四个键，别的不拦（不 preventDefault，Tab 照常移出标签栏；
 *   带修饰键的——Alt+→、Ctrl+Home 之类是浏览器 / 系统的快捷键——同样不拦）。
 */
import type { JSX, KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export interface TabItem<K extends string> {
  key: K;
  /** 已翻译好的标签文字（要带计数的由调用方拼好） */
  label: string;
  /** tab 元素的 id——面板的 aria-labelledby 与别的引用都指它 */
  id: string;
  testId?: string;
}

interface RovingTabsOptions<K extends string> {
  items: ReadonlyArray<TabItem<K>>;
  active: K;
  /** 给了是自动激活：焦点落到哪个标签就选中哪个；不给是手动激活：只移焦点 */
  onActivate?: (key: K) => void;
}

/** 方向键落到哪个下标（index 是焦点所在的、last 是最后一个的下标）；不是
 *  → ← Home End 这四个键返回 null */
function keyedIndex(key: string, index: number, last: number): number | null {
  switch (key) {
    case "ArrowRight":
      return index >= last ? 0 : index + 1;
    case "ArrowLeft":
      return index <= 0 ? last : index - 1;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/** 方向键在标签之间移焦点（APG tabs 的 roving tabindex）。不给 onActivate 是手动
 *  激活：只移焦点（链接式的标签，回车由浏览器跟随）；给了是自动激活：焦点落到
 *  哪个标签就选中哪个 */
export function useRovingTabs<K extends string>(
  options: RovingTabsOptions<K>,
): {
  /** 交给每个 tab 的 tabIndex：选中的 0，其余 -1 */
  tabIndexOf: (key: K) => 0 | -1;
  /** 交给 tablist 元素的 onKeyDown：→ 下一个、← 上一个（首尾环绕）、Home 第一个、End 最后一个；
   * 只处理这四个键，别的键不拦 */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
} {
  const { items, active, onActivate } = options;
  const tabIndexOf = (key: K): 0 | -1 => (key === active ? 0 : -1);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = event.target;
    // 事件从这组标签里的哪一个上来（焦点所在的那个）；不是从元素上来的不处理
    if (!(target instanceof HTMLElement)) return;
    // 带修饰键的方向键不是给标签栏的（Alt+→ 之类是浏览器 / 系统的快捷键）：不拦
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const from = items.findIndex(({ id }) => id === target.id);
    const to = from < 0 ? null : keyedIndex(event.key, from, items.length - 1);
    if (to === null) return;
    // 这四个键由标签栏接管：页面不跟着滚动
    event.preventDefault();
    const next = items[to];
    document.getElementById(next.id)?.focus();
    onActivate?.(next.key);
  };
  return { tabIndexOf, onKeyDown };
}

export type TabBarVariant = "pill" | "underline";

/** 两种样式的 tab 类名：基础一串，选中 / 未选中各一串 */
const TAB_CLASS: Record<
  TabBarVariant,
  { base: string; selected: string; unselected: string }
> = {
  pill: {
    base: "cursor-pointer rounded-md px-2.5 py-1 transition-colors",
    selected: "bg-primary text-primary-foreground",
    unselected: "text-muted-foreground hover:text-primary",
  },
  underline: {
    base: "flex items-center border-b-2 px-3 py-2 text-sm tabular-nums transition-colors",
    selected: "border-primary text-primary",
    unselected: "border-transparent text-muted-foreground hover:text-primary",
  },
};

export interface TabBarProps<K extends string> {
  items: ReadonlyArray<TabItem<K>>;
  active: K;
  onSelect: (key: K) => void;
  variant: TabBarVariant;
  /** tablist 自己的类名（尺寸、圆角、底色由调用方给，两处的 DOM 与改前逐字相同） */
  listClassName: string;
  /** tablist 的可访问名 */
  label?: string;
  /** 给了：每个 tab 带 aria-controls 指向它，面板元素由调用方标 role="tabpanel" 与同一个 id */
  panelId?: string;
}

/** 按钮式的标签栏（自动激活） */
export function TabBar<K extends string>({
  items,
  active,
  onSelect,
  variant,
  listClassName,
  label,
  panelId,
}: TabBarProps<K>): JSX.Element {
  const { tabIndexOf, onKeyDown } = useRovingTabs({
    items,
    active,
    onActivate: onSelect,
  });
  const look = TAB_CLASS[variant];
  return (
    <div
      role="tablist"
      aria-label={label}
      className={listClassName}
      onKeyDown={onKeyDown}
    >
      {items.map(({ key, label: text, id, testId }) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={id}
          data-testid={testId}
          aria-selected={active === key}
          tabIndex={tabIndexOf(key)}
          aria-controls={panelId}
          className={cn(
            look.base,
            active === key ? look.selected : look.unselected,
          )}
          onClick={() => onSelect(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
