// src-react/domains/ai/uitest/components/search-box.tsx
/**
 * 两张列表页共用的搜索框（DR 批4 Task 12，台账 P3-92 (a)）：用例页工具条与运行记录页
 * 工具条各有一份逐字相近的，收成一个件——以运行记录页那份为准搬家。这里不持状态：
 * 文字与 onChange 都由页面给。输入法的 compositionstart / compositionend 也原样转给
 * 页面（compositionend 带上元素此刻的值）——合成期间页面不写回地址（拼音中间态不进
 * URL），上屏的词由 compositionend 自己补写：原样提交时 React 对值未变的 input 不发
 * onChange，不能指望「compositionend 之后那个 input」去写。失焦同样带上元素此刻的
 * 值转给页面（合成没等到 compositionend 就失焦的兜底）。三个回调都可选：两页都传
 * 合成与失焦回调（各自的兜底接在各自的 hook 上——用例页 useSearchInput、运行记录页
 * 私有的 useRunSearch）。
 */
import type { JSX } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

export interface SearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** 可访问名（aria-label） */
  label: string;
  testId?: string;
  /** 输入法合成开始：页面据此在合成期间不写回地址 */
  onCompositionStart?: () => void;
  /** 输入法合成结束（带输入框此刻的值）：页面据此补写 */
  onCompositionEnd?: (value: string) => void;
  /** 输入框失焦（带输入框此刻的值）：页面据此兜合成标记的底 */
  onBlur?: (value: string) => void;
}

export function SearchBox({
  value,
  onChange,
  placeholder,
  label,
  testId,
  onCompositionStart,
  onCompositionEnd,
  onBlur,
}: SearchBoxProps): JSX.Element {
  return (
    <div className="relative min-w-[200px] max-w-sm flex-1">
      <Search
        className="absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        data-testid={testId}
        className="h-7 pl-8"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={
          onCompositionEnd === undefined
            ? undefined
            : (event) => onCompositionEnd(event.currentTarget.value)
        }
        onBlur={
          onBlur === undefined
            ? undefined
            : (event) => onBlur(event.currentTarget.value)
        }
      />
    </div>
  );
}
