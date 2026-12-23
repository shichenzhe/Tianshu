// src-react/domains/ai/uitest/hooks/use-search-input.ts
/**
 * 搜索框的受控输入 + 输入法合成门控（DR 批4 Task 12；裁定 B4-31 / 台账 P3-80）：
 * 不防抖——每击一键即写（write），与用例页「输入即过滤」的时序一致。输入法合成期间
 * 不写（拼音中间态不进地址，表格不再被筛空又恢复），合成结束以输入框此刻的值补写
 * ——原样提交时 React 对值未变的 input 不发 onChange，补写只能走 compositionend。
 * - 合成标记的兜底（DR 批4 修复波 C1-7）：合成没等到 compositionend 输入框就失焦
 *   （窗口失焦、页面切走等没把合成收尾的情形）时标记会一直挂着，之后的击键全被
 *   当成合成、再也不写地址。onBlur 在标记还挂着时清标记、按输入框此刻的值补写；
 *   标记没挂着时什么都不做。Chromium 失焦时 compositionend 先到、blur 后到——那种
 *   情况下补写仍是 compositionend 那一次，blur 不重复写。
 * - 地址上的搜索词外来的变化（清除筛选、后退、深链接）而与输入框去空格后的文字
 *   不同时，输入框跟过去；自己写回的那一次不算——输入框保留用户敲的原样（含首尾
 *   空格）。跟随只由「地址上的搜索词变了」触发，不把输入框的文字放进依赖：合成
 *   结束那一拍若拿外来的旧值去比，刚上屏的词会被它盖掉。
 * - 合成中途地址上的搜索词从外面变了：不覆盖输入框、不打断合成；合成结束时以输入
 *   框的值补写——合成出来的词赢。
 * - reset（DR 批4 修复波 C1-4）：输入框清空、合成标记清掉，不写地址。「清除筛选」
 *   先调它——输入框里只有空白时地址上的搜索词本来就是空串，靠「跟着地址」清不掉。
 * 与运行记录页 RunsView 私有的 useRunSearch（300 毫秒防抖、带 reset）不是一回事：
 * 那一页的写回要在地址上晚一点落定，这一页不用。
 */
import { useEffect, useRef, useState } from "react";

export interface SearchInputState {
  text: string;
  onChange: (value: string) => void;
  onCompositionStart: () => void;
  onCompositionEnd: (value: string) => void;
  /** 失焦兜底（带输入框此刻的值）：合成标记还挂着时清标记并补写；否则不做事 */
  onBlur: (value: string) => void;
  /** 输入框清空、合成标记清掉（不写地址）——「清除筛选」用 */
  reset: () => void;
}

/** @param search 地址上的搜索词（去了首尾空格的）
 *  @param write 写回：每击一键即调，输入法合成期间不调 */
export function useSearchInput(
  search: string,
  write: (search: string) => void,
): SearchInputState {
  const [text, setText] = useState(search);
  // 输入法合成中（compositionstart 到 compositionend）：合成期间的输入不写、不跟随
  const composing = useRef(false);
  // 地址上的搜索词变了才跑：与输入框去空格后的文字不同就跟过去（合成中不跟）
  useEffect(() => {
    if (composing.current) return;
    setText((current) => (current.trim() === search ? current : search));
  }, [search, composing, setText]);
  return {
    text,
    onChange: (value) => {
      setText(value);
      if (!composing.current) write(value);
    },
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (value) => {
      composing.current = false;
      setText(value);
      write(value);
    },
    onBlur: (value) => {
      if (!composing.current) return;
      composing.current = false;
      write(value);
    },
    reset: () => {
      composing.current = false;
      setText("");
    },
  };
}
