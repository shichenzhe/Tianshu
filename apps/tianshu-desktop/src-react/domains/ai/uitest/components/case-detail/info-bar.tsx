// src-react/domains/ai/uitest/components/case-detail/info-bar.tsx
/**
 * 用例详情页的信息条 InfoBar 与信息表单 InfoForm（DR 批3 Task 10；规格 DR40、
 * DR41、DR43；裁定 B3-17）。
 * - InfoBar：标签页下面的一行——目录、优先级、入口地址、登录态凭据、标签、
 *   已启用 / 已停用、「{{相对时间}}由{{来源}}修改」，末尾「编辑信息」（canEdit
 *   为假时不出；点它与点标题行的「编辑」效果相同，由调用方的 onEdit 决定）。
 *   来源取最新一版的 source，时间取同一版的 createdAt（页面经 modifiedAt 传入；
 *   终审修复波 R-12——row.updatedAt 会被启停这类不产生版本的写入刷新，两者不同
 *   源时停用一次就显示「刚刚由 AI 修改」），相对时间走 lib/relative-time；source
 *   为 null（版本列表还没取到）时不出那一句。来源文案：human 走句内专用的
 *   detail.info.sourceHuman（R-22，英文句里要小写的 you），其余走
 *   lib/version-diff-view 的 versionSourceKey。被截断的值带 title（R-15）。
 *   各格的空值各有去处：目录看 row.folderId——null 是「未分组」，有 id 但目录
 *   名没取到（folderName null）显示「—」；优先级 null 是「未设置」；入口地址与
 *   标签为空显示「—」；没挂凭据显示「无（匿名重放）」。
 * - 说明（DR41）默认显示一行，超过一行时截断并给「展开 / 收起」。「超过一行」
 *   按实际量测判（控制器裁定）：描述元素加了单行截断（line-clamp-1）后
 *   scrollHeight > clientHeight 就是溢出；元素尺寸变了（窗口变宽变窄）重量一次
 *   （ResizeObserver——jsdom 没有这个构造器，缺失时不观察，只在挂载时量一次）。
 *   不用字符数阈值猜：中英文宽度不同、窗口可宽可窄，阈值一定有判错的时候。
 *   只在收起态量——展开着没有截断，量不出溢出；「展开 / 收起」一旦出现就不会
 *   因为展开而消失。说明变了整段重挂（key），回到收起态。
 * - InfoForm（DR43 编辑态顶部的信息表单；值是草稿的子集，改动经 onChange 回
 *   补丁）：名称、目录（FolderSelect，允许「未分组」）、优先级（PrioritySelect）、
 *   入口地址、描述、标签（逗号分隔）、登录态凭据（Select：「无（匿名重放）」+
 *   凭据名）。两个下拉的可见标签是「目录」「优先级」（B3-17，P3-44 第 7 条：
 *   复用 create.folder / create.priority，不再是「编辑目录」「编辑优先级」）。
 *   凭据下拉关着时触发器上显示的名字显式给：Radix 只在选项挂着时才把选中的
 *   那一项注入触发器，内容没展开过就是空的（FolderSelect 同一处理）。
 */
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { JSX, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type {
  UitestCaseRow,
  UitestCaseVersionSource,
  UitestCredentialRow,
  UitestFolderRow,
  UitestPriority,
} from "../../api/uitest.api";
import { parseCaseTags } from "../../lib/display";
import { relativeTimeKey } from "../../lib/relative-time";
import { versionSourceKey } from "../../lib/version-diff-view";
import { FormField, FolderSelect, PrioritySelect } from "../case-table/selects";
import { HOVER_CLASS, POPOVER_CLASS } from "../runs-classes";

/** 空值的占位（与 formatDuration 的缺省同一记号） */
const PLACEHOLDER = "—";

/** 「无（匿名重放）」在 Radix Select 里的哨兵值（value 不许是空串项） */
const NONE_VALUE = "none";

// —— InfoBar ——

export interface InfoBarProps {
  row: Pick<
    UitestCaseRow,
    | "description"
    | "baseUrl"
    | "credentialId"
    | "tagsJson"
    | "enabled"
    | "folderId"
    | "priority"
    | "updatedAt"
  >;
  /** 「x 由 … 修改」的时间（终审修复波 R-12）：页面传最新一版的 createdAt——与
   *  来源同源；row.updatedAt 会被启停 / 目录 / 优先级这些不产生版本的写入刷新，
   *  停用一次之后会显示「刚刚由 AI 修改」。null / 不传退回 row.updatedAt */
  modifiedAt?: string | null;
  /** 目录名；null = 目录列表还没取到（显示「—」）。「未分组」看的是
   *  row.folderId === null，不看这个名字 */
  folderName: string | null;
  /** null = 没挂凭据 */
  credentialName: string | null;
  /** 最新一版的来源；没取到时不出「x 由 … 修改」 */
  source: UitestCaseVersionSource | null;
  /** false = 不出「编辑信息」 */
  canEdit: boolean;
  onEdit: () => void;
}

/** 一格：灰字标签 + 值（标签与值各是一个元素，读屏分开念）；值被截断时靠
 *  title 看全文（终审修复波 R-15） */
function InfoItem({
  testId,
  label,
  value,
}: {
  testId: string;
  label: string;
  value: string;
}): JSX.Element {
  return (
    <span
      data-testid={testId}
      title={value}
      className="inline-flex min-w-0 max-w-full items-baseline gap-1.5"
    >
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-xs text-foreground">{value}</span>
    </span>
  );
}

/** 说明是否超过一行：收起态下量 scrollHeight > clientHeight，尺寸变了重量
 *  一次（ResizeObserver 缺失时只在挂载时量）。只在 collapsed 为真时量与观察
 *  ——展开着没有截断，量不出溢出；量到过溢出就保持，收起后再重量 */
function useOverflowsOneLine(
  collapsed: boolean,
): [RefObject<HTMLParagraphElement | null>, boolean] {
  const ref = useRef<HTMLParagraphElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!collapsed || element === null) return;
    const measure = () => {
      setOverflowing(element.scrollHeight > element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [collapsed]);
  return [ref, overflowing];
}

/** 说明一行（DR41）：默认单行截断，超过一行才出「展开 / 收起」。文字变了由
 *  调用方以 key 重挂（回到收起态重量） */
function DescriptionLine({ text }: { text: string }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [expanded, setExpanded] = useState(false);
  const [ref, overflowing] = useOverflowsOneLine(!expanded);
  return (
    <div className="flex min-w-0 items-start gap-2">
      <p
        ref={ref}
        data-testid="info-description"
        className={cn(
          "min-w-0 flex-1 break-words text-xs text-muted-foreground",
          !expanded && "line-clamp-1",
        )}
      >
        {text}
      </p>
      {overflowing && (
        <button
          type="button"
          data-testid="info-description-toggle"
          aria-expanded={expanded}
          className="shrink-0 text-xs text-primary hover:underline"
          onClick={() => setExpanded((value) => !value)}
        >
          {t(
            expanded
              ? "uitest:detail.info.collapse"
              : "uitest:detail.info.expand",
          )}
        </button>
      )}
    </div>
  );
}

export function InfoBar({
  row,
  modifiedAt,
  folderName,
  credentialName,
  source,
  canEdit,
  onEdit,
}: InfoBarProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const relative = relativeTimeKey(modifiedAt ?? row.updatedAt);
  const tags = parseCaseTags(row.tagsJson);
  const description = row.description ?? "";
  /** 「x 由 … 修改」里的来源：human 走句内专用的 detail.info.sourceHuman（终审
   *  修复波 R-22——versionSource.human 的英文是独立的 "You"，版本历史表里独立成列、
   *  text-transform: capitalize 会把 "AI fix" / "Team sync" 也带偏，所以不能把它改成
   *  小写；进到 "Modified … by {{source}}" 里要用小写的 you）；其余来源照
   *  versionSource.* */
  const sourceText =
    source === null
      ? null
      : source === "human"
        ? t("uitest:detail.info.sourceHuman")
        : t(versionSourceKey(source));
  return (
    <div data-testid="case-info-bar" className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <InfoItem
          testId="info-folder"
          label={t("uitest:create.folder")}
          value={
            row.folderId === null
              ? t("uitest:folder.ungrouped")
              : (folderName ?? PLACEHOLDER)
          }
        />
        <InfoItem
          testId="info-priority"
          label={t("uitest:create.priority")}
          value={
            row.priority === null
              ? t("uitest:priority.none")
              : t(`uitest:priority.p${row.priority}`)
          }
        />
        <InfoItem
          testId="info-base-url"
          label={t("uitest:detail.baseUrl")}
          value={row.baseUrl ?? PLACEHOLDER}
        />
        <InfoItem
          testId="info-credential"
          label={t("uitest:detail.credential")}
          value={
            row.credentialId === null
              ? t("uitest:detail.credentialNone")
              : (credentialName ?? PLACEHOLDER)
          }
        />
        <InfoItem
          testId="info-tags"
          label={t("uitest:detail.info.tags")}
          value={tags.length > 0 ? tags.join(", ") : PLACEHOLDER}
        />
        <span
          data-testid="info-enabled"
          className="text-xs text-muted-foreground"
        >
          {t(
            row.enabled
              ? "uitest:detail.info.enabled"
              : "uitest:detail.info.disabled",
          )}
        </span>
        {source !== null && (
          <span
            data-testid="info-modified"
            className="text-xs text-muted-foreground"
          >
            {t("uitest:detail.info.modified", {
              time: t(relative.key, relative.params),
              source: sourceText ?? "",
            })}
          </span>
        )}
        {canEdit && (
          <Button
            variant="ghost"
            size="sm"
            data-testid="info-edit"
            className={`ml-auto h-7 ${HOVER_CLASS}`}
            onClick={onEdit}
          >
            {t("uitest:detail.editCase")}
          </Button>
        )}
      </div>
      {description.length > 0 && (
        <DescriptionLine key={description} text={description} />
      )}
    </div>
  );
}

// —— InfoForm ——

/** 信息表单的值——CaseEditDraft 的一个子集（Task 13 把整份草稿传进来） */
export interface InfoFormValue {
  name: string;
  baseUrl: string;
  description: string;
  tags: string;
  credentialId: number | null;
  folderId: number | null;
  priority: UitestPriority | null;
}

export interface InfoFormProps {
  value: InfoFormValue;
  folders: UitestFolderRow[];
  credentials: UitestCredentialRow[];
  onChange: (patch: Partial<InfoFormValue>) => void;
}

export function InfoForm({
  value,
  folders,
  credentials,
  onChange,
}: InfoFormProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const baseId = useId();
  const fieldId = (field: string) => `${baseId}-${field}`;
  // 触发器上显示的名字显式给（见头注）：选中的凭据不在列表里（已删 / 还没
  // 取到）显示「—」
  const credential =
    credentials.find((item) => item.id === value.credentialId) ?? null;
  const credentialLabel =
    value.credentialId === null
      ? t("uitest:detail.credentialNone")
      : (credential?.name ?? PLACEHOLDER);
  return (
    <div data-testid="case-info-form" className="grid gap-3 sm:grid-cols-2">
      <FormField id={fieldId("name")} label={t("uitest:create.name")}>
        <Input
          id={fieldId("name")}
          value={value.name}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </FormField>
      <FormField id={fieldId("folder")} label={t("uitest:create.folder")}>
        <FolderSelect
          id={fieldId("folder")}
          value={value.folderId}
          folders={folders}
          allowUngrouped
          onChange={(folderId) => onChange({ folderId })}
        />
      </FormField>
      <FormField id={fieldId("priority")} label={t("uitest:create.priority")}>
        <PrioritySelect
          id={fieldId("priority")}
          value={value.priority}
          onChange={(priority) => onChange({ priority })}
        />
      </FormField>
      <FormField id={fieldId("base-url")} label={t("uitest:detail.baseUrl")}>
        <Input
          id={fieldId("base-url")}
          value={value.baseUrl}
          onChange={(event) => onChange({ baseUrl: event.target.value })}
        />
      </FormField>
      <FormField
        id={fieldId("description")}
        label={t("uitest:detail.description")}
      >
        <Textarea
          id={fieldId("description")}
          className="min-h-16"
          value={value.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </FormField>
      <FormField id={fieldId("tags")} label={t("uitest:detail.tags")}>
        <Input
          id={fieldId("tags")}
          value={value.tags}
          onChange={(event) => onChange({ tags: event.target.value })}
        />
      </FormField>
      <FormField
        id={fieldId("credential")}
        label={t("uitest:detail.credential")}
      >
        <Select
          value={
            value.credentialId === null
              ? NONE_VALUE
              : String(value.credentialId)
          }
          onValueChange={(next) =>
            onChange({
              credentialId: next === NONE_VALUE ? null : Number(next),
            })
          }
        >
          <SelectTrigger id={fieldId("credential")} className="w-full">
            <SelectValue>{credentialLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent className={POPOVER_CLASS}>
            <SelectItem value={NONE_VALUE}>
              {t("uitest:detail.credentialNone")}
            </SelectItem>
            {credentials.map((item) => (
              <SelectItem key={item.id} value={String(item.id)}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
}
