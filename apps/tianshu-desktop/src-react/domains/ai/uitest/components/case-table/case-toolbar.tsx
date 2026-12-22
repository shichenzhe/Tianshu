// src-react/domains/ai/uitest/components/case-table/case-toolbar.tsx
/**
 * 用例表工具条（DR 批1 Task 13，规格 2026-12-19 DR15、DR24）：搜索框（输入即
 * 过滤）、三个筛选下拉、「共 N 条」、刷新，右侧「新建用例 ▾」。
 * - 优先级与标签是多选：下拉里逐项打勾（menuitemcheckbox），勾完不关菜单
 *   ——一次勾几个不用重开。标签的选项是全部用例标签的并集（DR15，
 *   useCaseTable 的 tagOptions），不随目录范围变：勾着的标签换了目录也
 *   还在下拉里、按钮上照旧带选中数。已勾而现有标签里没有的（地址上留着
 *   ?tag= 而用例都改掉了这个标签）也接在选项里（DR 批4 Task 14，台账 P3-81）
 *   ——筛选仍在生效，按钮的选中数与下拉里可取消的那一项才对得上；一个标签
 *   都没有、也没有勾着的时「标签」按钮禁用。
 * - 「其它」是两个开关项：仅团队只读、仅私有——两个「仅」按定义互斥，勾上
 *   一个自动取消另一个（都勾上必得空结果）。
 * - 有条件生效时按钮高亮并带选中数（如「优先级 2」）。
 * - 筛选条件在地址上（页面经 useCaseListView 持有、useCaseTable 透传到这里），三个
 *   下拉每次整体回传一个新的 CaseFilter；过滤本身在渲染层做（lib/case-table 的
 *   filterCases），不发请求。
 * - 搜索框是共用的 SearchBox（DR 批4 Task 12）：文字与输入法回调由页面单给
 *   （searchText / onSearch*）——搜索词每击一键就写地址、不防抖，输入法合成期间不写；
 *   filter.search 不再驱动输入框（它是去了首尾空格的地址上的值，输入框留着用户敲的
 *   原样）。
 * - 目录树收起时表格可能只显示某个目录的子集，页面上却没有任何地方写着
 *   是哪个目录：收起且范围不是「全部用例」时工具条给一枚「目录：X ✕」标签，
 *   关掉即回「全部用例」（「未分组」同理）。
 * - 「新建用例 ▾」两个菜单项：空白用例（CreateCaseDialog）、复制用例…
 *   （DuplicateCaseDialog）——对话框由页面打开。没有工作空间时禁用。
 * - 还焦点（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：两个菜单项打开的对话框
 *   关框后焦点要回到这个下拉的触发器（菜单项选中后马上卸载，记下的它还不回
 *   焦点）。页面持有两个 ref（createMenuRef / duplicateMenuRef）、拿去交给对话框；
 *   两项在同一个下拉里，两个 ref 指向同一个触发器按钮。
 */
import { useCallback, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { UitestPriority } from "../../api/uitest.api";
import { PRIORITY_OPTIONS, type CaseFilter } from "../../lib/case-table";
import { SearchBox } from "../search-box";

export interface CaseToolbarProps {
  filter: CaseFilter;
  onFilterChange: (next: CaseFilter) => void;
  /** 搜索框里的文字（受控；写回地址由页面做，每击一键即写、不防抖） */
  searchText: string;
  onSearchChange: (value: string) => void;
  /** 输入法合成开始：页面在合成期间不写回地址 */
  onSearchCompositionStart: () => void;
  /** 输入法合成结束（带输入框此刻的值）：页面据此补写 */
  onSearchCompositionEnd: (value: string) => void;
  /** 标签筛选的选项：全部用例标签的并集（不随目录范围变） */
  tagOptions: string[];
  /** 当前过滤结果的行数 */
  count: number;
  /** 有查询在途：刷新按钮转圈 */
  fetching: boolean;
  onRefresh: () => void;
  /** 有工作空间才能建用例 */
  canCreate: boolean;
  /** 「空白用例」 */
  onCreateBlank: () => void;
  /** 「复制用例…」：没有当前行，源用例在对话框里选 */
  onCreateDuplicate: () => void;
  /** 「新建用例 ▾」触发器的元素——「空白用例」对话框关框后焦点还到它（页面
   *  持有，经 openCreate 交给对话框） */
  createMenuRef: RefObject<HTMLButtonElement | null>;
  /** 同上，给「复制用例…」对话框 */
  duplicateMenuRef: RefObject<HTMLButtonElement | null>;
  /** 目录树收起时的当前范围名（目录名或「未分组」）；null = 「全部用例」
   *  或树展开着，不出范围标签 */
  scopeName?: string | null;
  /** 范围标签上的关闭：回「全部用例」 */
  onClearScope?: () => void;
}

/** 规范里的悬停效果：悬停底色 / 文字 / 边框跟随主题 */
const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";
const POPOVER_CLASS = "border border-border/50 rounded-lg shadow-lg";

/** 多选里取反一项：在就去掉，不在就加上（返回新数组） */
function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

/** 标签筛选的选项（DR 批4 Task 14，台账 P3-81）：全部用例现有的标签，接上已勾
 *  而其中没有的——地址里留着 ?tag= 而用例都改掉了这个标签时筛选仍在生效，接上
 *  这一项，按钮的选中数才对得上、下拉里才有可取消的那一项（去重，保持先后的次序） */
function tagFilterOptions(
  tagOptions: readonly string[],
  selected: readonly string[],
): string[] {
  return [...new Set([...tagOptions, ...selected])];
}

interface FilterOption<T> {
  value: T;
  label: string;
}

interface FilterMenuProps<T> {
  testId: string;
  /** 触发器与筛选的名字（优先级 / 标签 / 其它） */
  label: string;
  options: Array<FilterOption<T>>;
  selected: readonly T[];
  onToggle: (value: T) => void;
  disabled?: boolean;
}

/** 一个多选筛选：触发器 + 逐项打勾的下拉。有条件生效时按钮高亮并带选中数 */
function FilterMenu<T>({
  testId,
  label,
  options,
  selected,
  onToggle,
  disabled,
}: FilterMenuProps<T>) {
  const activeCount = options.filter((option) =>
    selected.includes(option.value),
  ).length;
  const active = activeCount > 0;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid={testId}
          disabled={disabled}
          className={cn(
            "h-7 gap-1 border-border/50",
            HOVER_CLASS,
            active && "border-primary/40 bg-primary-subtle text-primary",
          )}
        >
          {label}
          {active && (
            <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-primary-foreground tabular-nums">
              {activeCount}
            </span>
          )}
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={cn("min-w-40", POPOVER_CLASS)}
      >
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={String(option.value)}
            checked={selected.includes(option.value)}
            // 多选：勾完不关菜单
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={() => onToggle(option.value)}
          >
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 「其它」筛选的两个开关项的键 */
type OtherFilterKey = "onlyTeam" | "onlyPrivate";

const OTHER_KEYS: OtherFilterKey[] = ["onlyTeam", "onlyPrivate"];

export function CaseToolbar({
  filter,
  onFilterChange,
  searchText,
  onSearchChange,
  onSearchCompositionStart,
  onSearchCompositionEnd,
  tagOptions,
  count,
  fetching,
  onRefresh,
  canCreate,
  onCreateBlank,
  onCreateDuplicate,
  createMenuRef,
  duplicateMenuRef,
  scopeName = null,
  onClearScope,
}: CaseToolbarProps) {
  const { t } = useTranslation(["uitest"]);
  const patch = (next: Partial<CaseFilter>) =>
    onFilterChange({ ...filter, ...next });
  const searchPlaceholder = t("uitest:table.searchPlaceholder");
  // 两个「仅」互斥：勾上一个就把另一个取消；取消一个不动另一个
  const toggleOther = (key: OtherFilterKey) =>
    key === "onlyTeam"
      ? patch(
          filter.onlyTeam
            ? { onlyTeam: false }
            : { onlyTeam: true, onlyPrivate: false },
        )
      : patch(
          filter.onlyPrivate
            ? { onlyPrivate: false }
            : { onlyPrivate: true, onlyTeam: false },
        );
  // 「新建用例 ▾」触发器的元素：两个菜单项的对话框共用这一个按钮，两个 ref 都
  // 指向它（ref 放在 DropdownMenuTrigger 上——Radix 与自己内部的 triggerRef 合并
  // 后经 asChild 转给子按钮，case-row-menu 同款）
  const attachMenuRefs = useCallback(
    (node: HTMLButtonElement | null) => {
      createMenuRef.current = node;
      duplicateMenuRef.current = node;
    },
    [createMenuRef, duplicateMenuRef],
  );
  const tagItems = tagFilterOptions(tagOptions, filter.tags);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {scopeName !== null && onClearScope !== undefined && (
        <ScopeChip name={scopeName} onClear={onClearScope} />
      )}
      <SearchBox
        value={searchText}
        onChange={onSearchChange}
        placeholder={searchPlaceholder}
        label={searchPlaceholder}
        onCompositionStart={onSearchCompositionStart}
        onCompositionEnd={onSearchCompositionEnd}
      />
      <FilterMenu<UitestPriority>
        testId="filter-priority"
        label={t("uitest:table.filterPriority")}
        options={PRIORITY_OPTIONS.map((priority) => ({
          value: priority,
          label: t(`uitest:priority.p${priority}`),
        }))}
        selected={filter.priorities}
        onToggle={(priority) =>
          patch({ priorities: toggled(filter.priorities, priority) })
        }
      />
      <FilterMenu<string>
        testId="filter-tags"
        label={t("uitest:table.filterTags")}
        options={tagItems.map((tag) => ({ value: tag, label: tag }))}
        selected={filter.tags}
        onToggle={(tag) => patch({ tags: toggled(filter.tags, tag) })}
        disabled={tagItems.length === 0}
      />
      <FilterMenu<OtherFilterKey>
        testId="filter-other"
        label={t("uitest:table.filterOther")}
        options={OTHER_KEYS.map((key) => ({
          value: key,
          label: t(`uitest:table.${key}`),
        }))}
        selected={OTHER_KEYS.filter((key) => filter[key])}
        onToggle={toggleOther}
      />
      <span className="text-xs text-muted-foreground tabular-nums">
        {t("uitest:table.count", { count })}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn("h-7", HOVER_CLASS)}
          onClick={onRefresh}
        >
          <RefreshCw
            className={cn(fetching && "animate-spin")}
            aria-hidden="true"
          />
          {t("uitest:list.refreshButton")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild ref={attachMenuRefs}>
            <Button
              type="button"
              size="sm"
              className="h-7"
              disabled={!canCreate}
            >
              <Plus aria-hidden="true" />
              {t("uitest:table.newMenu")}
              <ChevronDown className="opacity-60" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={POPOVER_CLASS}>
            <DropdownMenuItem onSelect={onCreateBlank}>
              {t("uitest:table.blankCase")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onCreateDuplicate}>
              {t("uitest:table.duplicateCase")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

/** 目录树收起时的范围标签：「目录：登录 ✕」——关掉回「全部用例」。树展开时
 *  目录树自己高亮着选中项，不需要它 */
function ScopeChip({ name, onClear }: { name: string; onClear: () => void }) {
  const { t } = useTranslation(["uitest"]);
  const clearLabel = t("uitest:table.scopeChipClear");
  return (
    <span
      data-testid="scope-chip"
      className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/30 bg-primary-subtle pl-2 pr-1 text-xs text-primary"
    >
      {t("uitest:table.scopeChip", { name })}
      <button
        type="button"
        data-testid="scope-chip-clear"
        aria-label={clearLabel}
        title={clearLabel}
        onClick={onClear}
        className="rounded p-0.5 hover:bg-primary/10"
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </span>
  );
}
