// src-react/domains/ai/uitest/components/case-table/duplicate-case-dialog.tsx
/**
 * 复制用例对话框（DR 批1 Task 12，规格 2026-12-19 DR24、DR26）：源用例下拉 +
 * 新名称 + 目录。复制出来的是私有行——步骤、配置、标签、描述、入口地址、
 * 凭据、优先级由主进程照抄，团队只读行也复制得出一份可本地修改的副本，所以
 * 源用例下拉列的是全部行。
 * - 源用例：调用方给当前行（source），没有就等用户在下拉里选（占位、「确定」
 *   禁用）。候选是 cases 全部行；source 不在其中时（列表还没刷新到）补在
 *   最前，选中的那一项不丢。
 * - 名称初值「原名 (副本)」，可改。换源用例时：名称还是上一个源的默认名
 *   （或为空）就换成新源的默认名，用户手改过的不动；目录一律换成新源的目录。
 * - 目录初值取源用例的目录。folderId 按「有没有改动」分支：改选了传新值
 *   （「未分组」是 null，目录是数字）；没改时源在某个目录就传那个目录（主
 *   进程会校验目录归属，比照抄略严），源在「未分组」就不传键（主进程照抄）。
 * - 提交成功：成功提示 → 失效 ["uitest","cases"] → 关对话框，留在列表页
 *   （副本就在列表里）。失败在对话框内统一 toast.error(mapIpcError(e)) 且
 *   不关；提交进行中两个按钮都禁用，防重复提交、防提交到一半关掉。
 * - 表单状态放在内层组件里，它随对话框内容一起挂载、一起卸载：每次打开都
 *   以调用方当时给的源用例为准，上一次的输入不会带进来。
 */
import { useId, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestFolderRow,
} from "../../api/uitest.api";
import { FormField, FormFooter, FolderSelect } from "./selects";

export interface DuplicateCaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 打开时选中的源用例（用例页的当前行）；null = 没有当前行，由用户在
   *  下拉里选 */
  source: UitestCaseRow | null;
  /** 当前工作空间的全部用例行（含团队只读行）——源用例下拉的候选 */
  cases: UitestCaseRow[];
  /** 当前工作空间——目录列表按它取 */
  workspaceId: number;
}

export function DuplicateCaseDialog({
  open,
  onOpenChange,
  source,
  cases,
  workspaceId,
}: DuplicateCaseDialogProps) {
  const { t } = useTranslation(["uitest"]);
  const { data: folders = [] } = useQuery({
    queryKey: ["uitest", "folders", workspaceId],
    queryFn: () => UitestApi.folderList(workspaceId),
    enabled: open,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border/50 rounded-lg shadow-lg">
        <DialogHeader>
          <DialogTitle>{t("uitest:duplicate.title")}</DialogTitle>
        </DialogHeader>
        {/* 关着就不挂载：每次打开都以调用方当时给的源用例为准 */}
        <DuplicateCaseForm
          source={source}
          cases={cases}
          folders={folders}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** 源用例下拉的候选：cases 全部行；源用例不在其中（列表还没刷新到）时补在
 *  最前——选中的那一项要有对应的选项 */
function sourceOptions(
  cases: UitestCaseRow[],
  source: UitestCaseRow | null,
): UitestCaseRow[] {
  if (source === null || cases.some((row) => row.id === source.id))
    return cases;
  return [source, ...cases];
}

/** 新用例的默认名称：「原名 (副本)」；没有源用例时是空的 */
function defaultName(t: TFunction, row: UitestCaseRow | null): string {
  return row === null
    ? ""
    : t("uitest:duplicate.defaultName", { name: row.name });
}

/** 复制时传给通道的目录键，按「目录有没有改动」分支：
 *  - 改选了：传新值——「未分组」是 null，目录是数字；
 *  - 没改：源在某个目录就传那个目录（主进程会校验目录归属，比「不传 = 照抄」
 *    略严一点）；源在「未分组」就不传键，主进程照抄——不传与 null 在这里
 *    落点相同（都是未分组），不必多发一个键 */
function folderInput(
  current: number | null,
  source: UitestCaseRow,
): { folderId?: number | null } {
  if (current !== source.folderId) return { folderId: current };
  return source.folderId === null ? {} : { folderId: source.folderId };
}

interface DuplicateCaseFormProps {
  source: UitestCaseRow | null;
  cases: UitestCaseRow[];
  folders: UitestFolderRow[];
  /** 关闭对话框（取消，或提交成功后） */
  onDone: () => void;
}

/** 表单的状态与提交；源用例下拉本身在 SourceSelect */
function DuplicateCaseForm({
  source,
  cases,
  folders,
  onDone,
}: DuplicateCaseFormProps) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const sourceFieldId = useId();
  const nameFieldId = useId();
  const folderFieldId = useId();
  const options = useMemo(() => sourceOptions(cases, source), [cases, source]);
  const [pickedId, setPickedId] = useState<number | null>(source?.id ?? null);
  const [name, setName] = useState(() => defaultName(t, source));
  const [folderId, setFolderId] = useState<number | null>(
    source?.folderId ?? null,
  );
  const [saving, setSaving] = useState(false);
  /** 此刻的源用例：下拉里选中的那一行 */
  const active = options.find((row) => row.id === pickedId) ?? null;
  const trimmedName = name.trim();
  const noSource = active === null;
  const nameBlank = trimmedName === "";

  /** 换源用例：名称还是上一个源的默认名（或为空）就换成新源的默认名，手改
   *  过的不动；目录一律换成新源的目录 */
  function pickSource(nextId: number) {
    const next = options.find((row) => row.id === nextId) ?? null;
    const nameIsDefault =
      active === null ||
      nameBlank ||
      trimmedName === defaultName(t, active).trim();
    setPickedId(nextId);
    if (nameIsDefault) setName(defaultName(t, next));
    setFolderId(next?.folderId ?? null);
  }

  async function handleSubmit() {
    if (saving || noSource || nameBlank) return;
    setSaving(true);
    try {
      await UitestApi.caseDuplicate(active.id, {
        name: trimmedName,
        ...folderInput(folderId, active),
      });
      toast.success(t("uitest:duplicate.toastCreated"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
      onDone();
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="space-y-4">
        <FormField id={sourceFieldId} label={t("uitest:duplicate.source")}>
          <SourceSelect
            id={sourceFieldId}
            options={options}
            active={active}
            onChange={pickSource}
          />
        </FormField>
        <FormField id={nameFieldId} label={t("uitest:duplicate.name")}>
          <Input
            id={nameFieldId}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField id={folderFieldId} label={t("uitest:duplicate.folder")}>
          <FolderSelect
            id={folderFieldId}
            value={folderId}
            folders={folders}
            allowUngrouped
            onChange={setFolderId}
          />
        </FormField>
      </div>
      <FormFooter
        submitting={saving}
        submitDisabled={noSource || nameBlank}
        onCancel={onDone}
        onSubmit={() => void handleSubmit()}
      />
    </>
  );
}

interface SourceSelectProps {
  /** 透传给触发器，供 <Label htmlFor={id}> 关联 */
  id: string;
  options: UitestCaseRow[];
  /** 此刻选中的源用例；null = 没有选中（触发器显示占位） */
  active: UitestCaseRow | null;
  onChange: (caseId: number) => void;
}

/** 源用例下拉：候选是当前工作空间的全部行（含团队只读行）；一行候选都没有
 *  时禁用 */
function SourceSelect({ id, options, active, onChange }: SourceSelectProps) {
  const { t } = useTranslation(["uitest"]);
  return (
    <Select
      value={active ? String(active.id) : ""}
      disabled={options.length === 0}
      onValueChange={(next) => onChange(Number(next))}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder={t("uitest:duplicate.sourcePlaceholder")}>
          {active?.name}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="border border-border/50 rounded-lg shadow-lg">
        {options.map((row) => (
          <SelectItem key={row.id} value={String(row.id)}>
            {row.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
