// src-react/domains/ai/uitest/components/case-table/selects.tsx
/**
 * 用例表单件（DR 批1 Task 12，规格 2026-12-19 DR25、DR26）：新建 / 复制用例
 * 对话框共用的两个下拉与字段壳，详情页的编辑表单也用这两个下拉。
 * - FolderSelect：值为 number | null——null 是「未分组」。allowUngrouped 为真
 *   时「未分组」是第一项，其后是 buildFolderTree 的层序，子目录缩进一级
 *   （缩进是左边距，不掺进选项文字——触发器与读屏拿到的都是干净的目录名）。
 *   allowUngrouped 为假时没有「未分组」这一项；值为空、或值指向的目录不在
 *   列表里（还没加载到 / 已删）时触发器显示占位，一个可选项都没有时禁用。
 * - PrioritySelect：值为 UitestPriority | null——null 是「未设置」，其后是
 *   P0–P3。值为 undefined 是「还没选」：触发器显示占位 placeholder（批量改
 *   优先级时各行不一致就不预选，DR 批1 Task 14）。
 * - Radix Select 的 value 是字符串、且不许空串项：目录 id 用 String(id)，
 *   「未分组」「未设置」共用一个哨兵值，在 onValueChange 里翻译回数字或 null。
 *   触发器上显示的文字由这里显式给（SelectValue 的 children），不靠 Radix 从
 *   选项里注入——目录列表是异步到的，显式给才跟得上。
 * - id 透传给触发器：调用方用 FormField 给出 <Label htmlFor={id}> 关联
 *   （触发器是 button，同样接 htmlFor）。className 也透传给触发器（表单里
 *   与邻居控件对齐高度）。
 * - FormField / FormFooter：「标签 + 控件」的字段壳与「取消 / 确定」两个按钮，
 *   两个对话框的字段与底部一致——提交进行中两个按钮都禁用，防重复提交、防
 *   提交到一半关掉。
 */
import {
  useMemo,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { UitestFolderRow, UitestPriority } from "../../api/uitest.api";
import {
  buildFolderTree,
  PRIORITY_OPTIONS,
  type FolderNode,
} from "../../lib/case-table";

/** 「未分组」「未设置」在 Radix Select 里的哨兵值（value 不许是空串项） */
const NONE_VALUE = "none";

/** SelectItem 自带的左内边距（pl-2）；每深一级再加一档缩进 */
const BASE_INDENT_PX = 8;
const INDENT_STEP_PX = 14;

/** 规范里的悬停效果：悬停底色 / 文字 / 边框跟随主题 */
const OUTLINE_BUTTON_HOVER =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

// —— 字段壳与底部按钮 ——

/** 单行输入框里的回车即「确定」（表单的隐式提交语义；描述框的回车是换行，
 *  不用它）。输入法组合中的回车是在选字，不提交。提交条件不满足（名称为空
 *  等）由对话框自己的提交函数把关 */
export function enterToSubmit(submit: () => void) {
  return (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };
}

export interface FormFieldProps {
  /** 控件的 id，同时给标签的 htmlFor */
  id: string;
  label: string;
  children: ReactNode;
}

/** 字段壳：标签 + 控件，两者经 id / htmlFor 关联——读屏靠它把标签念给控件
 *  （Radix Select 的触发器是 button，同样接得上） */
export function FormField({ id, label, children }: FormFieldProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export interface FormFooterProps {
  /** 提交进行中：两个按钮都禁用 */
  submitting: boolean;
  /** 提交条件不满足（如名称为空）时禁用「确定」 */
  submitDisabled: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}

/** 对话框底部的「取消」「确定」 */
export function FormFooter({
  submitting,
  submitDisabled,
  onCancel,
  onSubmit,
}: FormFooterProps) {
  const { t } = useTranslation(["common"]);
  return (
    <DialogFooter>
      <Button
        type="button"
        variant="outline"
        disabled={submitting}
        className={OUTLINE_BUTTON_HOVER}
        onClick={onCancel}
      >
        {t("common:cancel")}
      </Button>
      <Button
        type="button"
        disabled={submitting || submitDisabled}
        onClick={onSubmit}
      >
        {t("common:confirm")}
      </Button>
    </DialogFooter>
  );
}

// —— 目录下拉 ——

export interface FolderSelectProps {
  /** 当前目录 id；null = 未分组 */
  value: number | null;
  onChange: (folderId: number | null) => void;
  folders: UitestFolderRow[];
  /** 列表里给不给「未分组」这一项 */
  allowUngrouped: boolean;
  /** 透传给触发器，供 <Label htmlFor={id}> 关联 */
  id?: string;
  /** 触发器的类名（如表单里与邻居控件对齐高度） */
  className?: string;
}

/** 下拉里的一个目录（层序平铺，depth 留给缩进用） */
interface FolderOption {
  id: number;
  name: string;
  depth: number;
}

/** 目录树按层序平铺：父目录在前、子目录紧跟其后 */
function flattenTree(
  nodes: FolderNode[],
  depth: number,
  out: FolderOption[],
): void {
  for (const node of nodes) {
    out.push({ id: node.folder.id, name: node.folder.name, depth });
    flattenTree(node.children, depth + 1, out);
  }
}

/** 平铺的目录行 → 下拉选项（层序与缩进深度） */
function folderOptions(folders: UitestFolderRow[]): FolderOption[] {
  const out: FolderOption[] = [];
  flattenTree(buildFolderTree(folders), 0, out);
  return out;
}

/** 子目录的左缩进：深度 0 就是 SelectItem 自带的左内边距 */
function indentStyle(depth: number): CSSProperties {
  return { paddingLeft: `${BASE_INDENT_PX + depth * INDENT_STEP_PX}px` };
}

export function FolderSelect({
  value,
  onChange,
  folders,
  allowUngrouped,
  id,
  className,
}: FolderSelectProps) {
  const { t } = useTranslation(["uitest"]);
  const options = useMemo(() => folderOptions(folders), [folders]);
  // 「未分组」被选中：值是空、且列表里有这一项
  const ungrouped = value === null && allowUngrouped;
  const selected = ungrouped
    ? null
    : (options.find((option) => option.id === value) ?? null);
  // 没有可显示的选项（值为空而列表里没有「未分组」、或值指向的目录不在列表
  // 里）时给空串——触发器显示占位，不当成「未分组」
  const selectedValue = ungrouped
    ? NONE_VALUE
    : selected !== null
      ? String(selected.id)
      : "";
  const label = ungrouped ? t("uitest:folder.ungrouped") : selected?.name;
  return (
    <Select
      value={selectedValue}
      disabled={options.length === 0 && !allowUngrouped}
      onValueChange={(next) =>
        onChange(next === NONE_VALUE ? null : Number(next))
      }
    >
      <SelectTrigger id={id} className={className}>
        <SelectValue placeholder={t("uitest:folder.selectPlaceholder")}>
          {label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="border border-border/50 rounded-lg shadow-lg">
        {allowUngrouped && (
          <SelectItem value={NONE_VALUE}>
            {t("uitest:folder.ungrouped")}
          </SelectItem>
        )}
        {options.map((option) => (
          <SelectItem
            key={option.id}
            value={String(option.id)}
            data-depth={option.depth}
            style={indentStyle(option.depth)}
          >
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// —— 优先级下拉 ——

export interface PrioritySelectProps {
  /** 当前优先级；null = 未设置；undefined = 还没选（显示占位 placeholder） */
  value: UitestPriority | null | undefined;
  onChange: (priority: UitestPriority | null) => void;
  /** 透传给触发器，供 <Label htmlFor={id}> 关联 */
  id?: string;
  /** 还没选时触发器显示的占位文案 */
  placeholder?: string;
  /** 触发器的类名（如表单里与邻居控件对齐高度） */
  className?: string;
}

function priorityLabel(t: TFunction, priority: UitestPriority | null): string {
  return priority === null
    ? t("uitest:priority.none")
    : t(`uitest:priority.p${priority}`);
}

/** 选项的 value（Radix Select 的字符串）→ 优先级：P0–P3 之外（「未设置」的
 *  哨兵值）一律是 null。行上的数字列 → 优先级是 lib/case-table 的 toPriority */
function toPriorityString(value: string): UitestPriority | null {
  return (
    PRIORITY_OPTIONS.find((priority) => String(priority) === value) ?? null
  );
}

/** 还没选时给 Radix Select 的值：空串 = 没有选中项 → 触发器显示占位 */
const UNSELECTED_VALUE = "";

export function PrioritySelect({
  value,
  onChange,
  id,
  placeholder,
  className,
}: PrioritySelectProps) {
  const { t } = useTranslation(["uitest"]);
  const selectedValue =
    value === undefined
      ? UNSELECTED_VALUE
      : value === null
        ? NONE_VALUE
        : String(value);
  return (
    <Select
      value={selectedValue}
      onValueChange={(next) => onChange(toPriorityString(next))}
    >
      <SelectTrigger id={id} className={className}>
        <SelectValue placeholder={placeholder}>
          {value === undefined ? undefined : priorityLabel(t, value)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="border border-border/50 rounded-lg shadow-lg">
        <SelectItem value={NONE_VALUE}>{priorityLabel(t, null)}</SelectItem>
        {PRIORITY_OPTIONS.map((priority) => (
          <SelectItem key={priority} value={String(priority)}>
            {priorityLabel(t, priority)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
