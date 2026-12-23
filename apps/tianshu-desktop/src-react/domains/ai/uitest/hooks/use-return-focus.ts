// src-react/domains/ai/uitest/hooks/use-return-focus.ts
/**
 * 没有触发器的受控对话框共用的还焦点出口（DR 批4 Task 9；规格 DR55 / DR81 的
 * 可访问性面；裁定 B4-22；台账 P3-90）。
 * 域内的对话框都是受控的 `open`、没有 `DialogTrigger`：Radix 关框时先跑调用方的
 * `onCloseAutoFocus`，没拦下就去聚焦 trigger（这里是空的，什么都不做），并拦掉
 * FocusScope 默认的「还给打开前的元素」——焦点随按钮卸载落到 body。
 *
 *   const onCloseAutoFocus = useReturnFocus(open, options);
 *   <DialogContent onCloseAutoFocus={onCloseAutoFocus}>…</DialogContent>
 *
 * - 记目标的时机是 `open` 由假变真的那一拍、渲染期——不是关框那一刻，也不放进
 *   副作用（裁定 B4-22）：Radix 的焦点作用域在提交之后才把焦点移进对话框，渲染期
 *   确定还读得到「打开它的按钮」；放进副作用的话，子组件的副作用先于父组件跑，
 *   那时焦点可能已经被移走了——取决于 Radix 用的是布局副作用还是被动副作用、
 *   内部多晚才拿到内容节点，那是它的实现细节，不拿来当依赖。代价：条件挂载的
 *   对话框（`open` 恒真）只能记首次渲染那一拍的焦点——够用。另一处代价：被丢弃
 *   的渲染（Concurrent 渲染打断的那一帧）同样在 ref 上留痕——关框那次渲染若被
 *   丢弃，下一次 `open=true` 不再重记目标；域内开合全是同步更新（事件处理器里的
 *   setState），不触发。
 * - 经菜单项打开的对话框必须由调用点经 `options.returnFocusTo` 显式给触发器：
 *   菜单项选中那一刻聚焦的是即将卸载的菜单项，缺省记下的那个还不回去。
 * - 关框时拦掉 Radix 的缺省后聚焦目标，三种落点：没给 `returnFocusTo`、或它回
 *   `undefined`——用记下的元素；回 `null`——显式不还（只拦，不聚焦）；回元素或
 *   ref——聚焦它（ref 取关框那一刻的当前值）。目标已不在文档里（如已卸载的
 *   菜单项、真删后的行）时 `focus()` 无效，焦点照常落回 body。
 * - `options` 取开着时最后一次渲染拿到的那份，不是关框那一拍的：处理器是 Radix
 *   在关框那次渲染之后（setTimeout(0)）才调的，那一拍里调用方多半已经把请求
 *   清掉、returnFocusTo 跟着没了。
 * 回归网：tests/uitest/use-return-focus.test.tsx；接进对话框之后的集成用例在
 * case-list / case-detail-view / runs-view / team-run-panel 四个页面测试里。
 */
import { useCallback, useRef, type RefObject } from "react";

/** 关框后焦点还到哪里：元素本身，或 ref（取关框那一刻的当前值）；null = 不还 */
export type ReturnFocusTarget =
  HTMLElement | RefObject<HTMLElement | null> | null;

/** 还焦点目标里的元素：ref 取当前值，取不到（null）就不聚焦 */
export function focusTargetOf(target: ReturnFocusTarget): HTMLElement | null {
  if (target === null) return null;
  return "current" in target ? target.current : target;
}

export interface ReturnFocusOptions {
  /** 显式归还目标。经菜单项打开的对话框必须给——打开那一刻聚焦的是即将卸载的菜单项；
   *  不给就还给 open 变真的那一拍聚焦的元素。关框那一刻才调用；回 undefined 等同于
   *  没给（对话框把可选 prop 原样交进来时就是它），回 null 是显式不还 */
  returnFocusTo?: () => ReturnFocusTarget | undefined;
}

/** 没有触发器的受控对话框共用的还焦点出口（台账 P3-90）：回一个交给
 *  DialogContent / AlertDialogContent 的 onCloseAutoFocus 处理器 */
export function useReturnFocus(
  open: boolean,
  options?: ReturnFocusOptions,
): (event: Event) => void {
  // 上一次渲染时是不是开着、打开那一刻记下的元素、开着时最后一次拿到的 options。
  // 渲染期读写 ref 是有意的——为什么不放进副作用见头注释
  const wasOpenRef = useRef(false);
  const capturedRef = useRef<HTMLElement | null>(null);
  const openOptionsRef = useRef<ReturnFocusOptions | undefined>(undefined);
  if (open) {
    if (!wasOpenRef.current) {
      // 此刻聚焦的元素可能不是 HTMLElement（如 SVG 元素）：还不回去，记 null
      const active = document.activeElement;
      capturedRef.current = active instanceof HTMLElement ? active : null;
    }
    // 只记开着时的：关框那一拍的渲染里调用方多半已经把请求清掉（returnFocusTo
    // 跟着没了），而处理器是 Radix 在那之后才调的
    openOptionsRef.current = options;
  }
  wasOpenRef.current = open;

  // 处理器只读 ref，引用稳定：对话框每次重渲染不换新函数（交给 DialogContent 的
  // onCloseAutoFocus 的那个）
  return useCallback((event: Event) => {
    event.preventDefault();
    const explicit = openOptionsRef.current?.returnFocusTo?.();
    // undefined = 没给，用记下的元素；null = 显式不还；其余聚焦它（关框那一刻
    // 才调 returnFocusTo——ref 的当前值要到这时才读）
    const target = explicit === undefined ? capturedRef.current : explicit;
    focusTargetOf(target)?.focus();
  }, []);
}
