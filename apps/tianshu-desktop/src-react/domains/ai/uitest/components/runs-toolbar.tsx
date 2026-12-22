// src-react/domains/ai/uitest/components/runs-toolbar.tsx
/**
 * 运行记录页工具条（DR 批2 Task 8，规格 DR35）：搜索框、触发方式下拉、时间范围
 * 下拉、右侧「清理旧记录…」（没有工作空间时禁用）。这里不持状态——筛选在 URL 上
 * （裁定 R-22），每次变化原样回传给页面。
 * - 搜索框是受控输入：文字与 onChange 都由页面给（输入即时上屏，写回 URL 由页面
 *   防抖）。输入法的 compositionstart / compositionend 也原样转给页面（compositionend
 *   带上元素此刻的值）——合成期间页面不排防抖计时器（拼音中间态不进 URL），上屏的
 *   词由 compositionend 自己补排：原样提交时 React 对值未变的 input 不发 onChange，
 *   不能指望「compositionend 之后那个 input」去排。
 * - 两个下拉都是 Radix Select：value 是字符串、不许空串项——「全部触发方式」用哨兵
 *   值 any，在 onValueChange 里翻回 null；时间范围的四个值就是 RunRange 本身。选项
 *   全集取 lib/run-list 导出的 TRIGGER_TYPES / RUN_RANGES（解析 URL 的白名单是同一份）。
 *   触发器上显示的文字由这里显式给（SelectValue 的 children），不靠 Radix 从选项里
 *   注入。时间范围触发器带 aria-label——「今天」单独念不出是什么的范围。有条件
 *   生效时（非「全部触发方式」/ 非「全部」）触发器高亮。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { UitestTriggerType } from "../api/uitest.api";
import { triggerTypeKey } from "../lib/display";
import { RUN_RANGES, TRIGGER_TYPES, type RunRange } from "../lib/run-list";
import { HOVER_CLASS, POPOVER_CLASS } from "./runs-classes";

export interface RunsToolbarProps {
  /** 搜索框里的文字（受控；写回 URL 由页面防抖） */
  search: string;
  onSearchChange: (value: string) => void;
  /** 输入法合成开始：页面作废还没到点的防抖——合成期间不写回 URL */
  onSearchCompositionStart: () => void;
  /** 输入法合成结束（带元素此刻的值）：页面据此补排——上屏的词到点写回 */
  onSearchCompositionEnd: (value: string) => void;
  triggerType: UitestTriggerType | null;
  onTriggerTypeChange: (value: UitestTriggerType | null) => void;
  range: RunRange;
  onRangeChange: (value: RunRange) => void;
  /** 「清理旧记录…」：对话框由页面打开 */
  onPruneClick: () => void;
  /** 「清理旧记录…」禁用（没有工作空间——对话框拿不到 workspaceId，预览必败） */
  pruneDisabled: boolean;
}

/** 「全部触发方式」在 Radix Select 里的哨兵值（value 不许是空串项） */
const ANY_TRIGGER = "any";

const RANGE_LABEL_KEY: Record<RunRange, string> = {
  today: "uitest:runs.rangeToday",
  "7d": "uitest:runs.range7d",
  "30d": "uitest:runs.range30d",
  all: "uitest:runs.rangeAll",
};

/** 下拉的 value（字符串）→ 触发方式；哨兵值与不认识的取值都是 null（不限） */
function toTriggerType(value: string): UitestTriggerType | null {
  return TRIGGER_TYPES.find((type) => type === value) ?? null;
}

function toRunRange(value: string): RunRange {
  return RUN_RANGES.find((range) => range === value) ?? "all";
}

export function RunsToolbar({
  search,
  onSearchChange,
  onSearchCompositionStart,
  onSearchCompositionEnd,
  triggerType,
  onTriggerTypeChange,
  range,
  onRangeChange,
  pruneDisabled,
  onPruneClick,
}: RunsToolbarProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox
        value={search}
        onChange={onSearchChange}
        onCompositionStart={onSearchCompositionStart}
        onCompositionEnd={onSearchCompositionEnd}
      />
      <Select
        value={triggerType ?? ANY_TRIGGER}
        onValueChange={(next) => onTriggerTypeChange(toTriggerType(next))}
      >
        <SelectTrigger
          data-testid="runs-trigger"
          className={cn(
            "h-7 w-auto min-w-[132px] gap-1 border-border/50",
            HOVER_CLASS,
            triggerType !== null &&
              "border-primary/40 bg-primary-subtle text-primary",
          )}
        >
          <SelectValue>
            {triggerType === null
              ? t("uitest:runs.triggerAny")
              : t(triggerTypeKey(triggerType))}
          </SelectValue>
        </SelectTrigger>
        <SelectContent className={POPOVER_CLASS}>
          <SelectItem value={ANY_TRIGGER}>
            {t("uitest:runs.triggerAny")}
          </SelectItem>
          {TRIGGER_TYPES.map((type) => (
            <SelectItem key={type} value={type}>
              {t(triggerTypeKey(type))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={range}
        onValueChange={(next) => onRangeChange(toRunRange(next))}
      >
        <SelectTrigger
          data-testid="runs-range"
          aria-label={t("uitest:runs.rangeLabel")}
          className={cn(
            "h-7 w-auto min-w-[104px] gap-1 border-border/50",
            HOVER_CLASS,
            range !== "all" &&
              "border-primary/40 bg-primary-subtle text-primary",
          )}
        >
          <SelectValue>{t(RANGE_LABEL_KEY[range])}</SelectValue>
        </SelectTrigger>
        <SelectContent className={POPOVER_CLASS}>
          {RUN_RANGES.map((option) => (
            <SelectItem key={option} value={option}>
              {t(RANGE_LABEL_KEY[option])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="runs-prune"
        className={cn("ml-auto h-7", HOVER_CLASS)}
        disabled={pruneDisabled}
        onClick={onPruneClick}
      >
        <Trash2 aria-hidden="true" />
        {t("uitest:runs.prune")}
      </Button>
    </div>
  );
}

function SearchBox({
  value,
  onChange,
  onCompositionStart,
  onCompositionEnd,
}: {
  value: string;
  onChange: (value: string) => void;
  onCompositionStart: () => void;
  onCompositionEnd: (value: string) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="relative min-w-[200px] max-w-sm flex-1">
      <Search
        className="absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        data-testid="runs-search"
        className="h-7 pl-8"
        value={value}
        placeholder={t("uitest:runs.searchPlaceholder")}
        aria-label={t("uitest:runs.searchLabel")}
        onChange={(event) => onChange(event.target.value)}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={(event) =>
          onCompositionEnd(event.currentTarget.value)
        }
      />
    </div>
  );
}
