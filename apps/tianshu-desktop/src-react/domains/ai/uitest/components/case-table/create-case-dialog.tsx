// src-react/domains/ai/uitest/components/case-table/create-case-dialog.tsx
/**
 * 新建用例对话框（DR 批1 Task 12，规格 2026-12-19 DR25）：名称（必填）、目录、
 * 优先级、入口地址、描述、标签——不再要步骤 JSON，建出来的是空壳用例，步骤
 * 进详情页的编辑器里补。
 * - 目录下拉的初值是调用方给的 defaultFolderId（用例页当前选中的目录），没有
 *   就是「未分组」。目录列表走 useFolderList（与目录树、复制对话框、旧详情页
 *   同一份查询定义），对话框打开才取。
 * - 字段校验与传键：空字段不传键；标签逗号分隔、去首尾空格去空项后转数组
 *   JSON（lib/display 的 tagsToJson）。目录「未分组」与优先级「未设置」
 *   也都不传键——caseCreate 的 folderId 不收 null（主进程会拒），不传就是
 *   未分组；priority=0 是 P0，所以判的是给没给。
 * - 提交成功：成功提示 → 失效 ["uitest","cases"]（不带 workspaceId 的前缀键，
 *   新旧列表查询都命中）→ 关对话框 → 跳详情页的编辑态
 *   （toCasePath(id, { edit: true })——/module/ai/uitest/case/<id>?edit=1，详情页
 *   接这个参数）。
 * - 失败在对话框内统一 toast.error(mapIpcError(e)) 且不关——目录不存在这类
 *   原因是主进程给的中文原文，改一下就能重试，不必重填。提交进行中两个按钮
 *   都禁用，防重复提交、防提交到一半关掉。名称 / 入口地址 / 标签框里按回车
 *   即「确定」（描述框的回车是换行，不提交）。
 * - 表单状态放在内层组件里，它随对话框内容一起挂载、一起卸载：每次打开都是
 *   空表单加调用方当时给的 defaultFolderId，上一次输入不会带进来。
 * - 关框后焦点还给打开它的入口（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：经
 *   hooks/use-return-focus 接 onCloseAutoFocus；工具条「新建用例 ▾」的菜单项打开
 *   时入口马上卸载，页面把下拉触发器经 returnFocusTo 传进来，空态的「新建用例」
 *   是普通按钮、走缺省。
 */
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseCreateParams,
  type UitestFolderRow,
  type UitestPriority,
} from "../../api/uitest.api";
import { toCasePath } from "../../lib/case-detail-route";
import { tagsToJson } from "../../lib/display";
import { useFolderList } from "../../hooks/use-folder-list";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "../../hooks/use-return-focus";
import { POPOVER_CLASS } from "../ui-classes";
import {
  enterToSubmit,
  FormField,
  FormFooter,
  FolderSelect,
  PrioritySelect,
} from "./selects";

export interface CreateCaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 关框后焦点还给谁；不给就还给 open 变真的那一拍聚焦的元素（经菜单项打开时
   *  调用方要把触发器传进来——hooks/use-return-focus） */
  returnFocusTo?: ReturnFocusTarget;
  /** 落库归属空间（用例页解析的当前工作空间） */
  workspaceId: number;
  /** 目录下拉的初值：用例页当前选中的目录；null = 未分组 */
  defaultFolderId: number | null;
}

export function CreateCaseDialog({
  open,
  onOpenChange,
  returnFocusTo,
  workspaceId,
  defaultFolderId,
}: CreateCaseDialogProps) {
  const { t } = useTranslation(["uitest"]);
  const { data: folders = [] } = useFolderList(workspaceId, { enabled: open });
  const onCloseAutoFocus = useReturnFocus(open, {
    returnFocusTo: () => returnFocusTo,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`max-w-xl max-h-[85vh] overflow-y-auto ${POPOVER_CLASS}`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("uitest:create.title")}</DialogTitle>
        </DialogHeader>
        {/* 关着就不挂载：每次打开都是空表单 */}
        <CreateCaseForm
          workspaceId={workspaceId}
          defaultFolderId={defaultFolderId}
          folders={folders}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** 表单里各字段的原始输入 */
interface CaseFields {
  name: string;
  /** null = 未分组 */
  folderId: number | null;
  /** null = 未设置 */
  priority: UitestPriority | null;
  baseUrl: string;
  description: string;
  tags: string;
}

/** 创建参数：名称必给；其余字段有值才传键（展开式条件传键——空的可选键不
 *  出现）。目录「未分组」与优先级「未设置」同样不传键 */
function buildCreateParams(
  workspaceId: number,
  fields: CaseFields,
): UitestCaseCreateParams {
  const tagsJson = tagsToJson(fields.tags);
  const baseUrl = fields.baseUrl.trim();
  const description = fields.description.trim();
  return {
    workspaceId,
    name: fields.name.trim(),
    ...(fields.folderId !== null ? { folderId: fields.folderId } : {}),
    ...(fields.priority !== null ? { priority: fields.priority } : {}),
    ...(baseUrl !== "" ? { baseUrl } : {}),
    ...(description !== "" ? { description } : {}),
    ...(tagsJson !== undefined ? { tagsJson } : {}),
  };
}

interface CreateCaseFormProps {
  workspaceId: number;
  defaultFolderId: number | null;
  folders: UitestFolderRow[];
  /** 关闭对话框（取消，或提交成功后） */
  onDone: () => void;
}

/** 表单的状态与提交；字段本身在 CreateCaseFields */
function CreateCaseForm({
  workspaceId,
  defaultFolderId,
  folders,
  onDone,
}: CreateCaseFormProps) {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [fields, setFields] = useState<CaseFields>({
    name: "",
    folderId: defaultFolderId,
    priority: null,
    baseUrl: "",
    description: "",
    tags: "",
  });
  const [saving, setSaving] = useState(false);
  const patch = (next: Partial<CaseFields>) =>
    setFields((prev) => ({ ...prev, ...next }));
  const nameBlank = fields.name.trim() === "";

  async function handleSubmit() {
    if (saving || nameBlank) return;
    setSaving(true);
    try {
      const row = await UitestApi.caseCreate(
        buildCreateParams(workspaceId, fields),
      );
      toast.success(t("uitest:create.created"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
      onDone();
      // 跳详情页的编辑态（地址经 toCasePath 拼）
      navigate(toCasePath(row.id, { edit: true }));
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <CreateCaseFields
        fields={fields}
        folders={folders}
        onPatch={patch}
        onSubmit={() => void handleSubmit()}
      />
      <FormFooter
        submitting={saving}
        submitDisabled={nameBlank}
        onCancel={onDone}
        onSubmit={() => void handleSubmit()}
      />
    </>
  );
}

interface CreateCaseFieldsProps {
  fields: CaseFields;
  folders: UitestFolderRow[];
  onPatch: (next: Partial<CaseFields>) => void;
  /** 单行输入框里按回车（与底部「确定」同一个提交函数） */
  onSubmit: () => void;
}

/** 六个字段：名称；目录与优先级并排；入口地址、描述、标签 */
function CreateCaseFields({
  fields,
  folders,
  onPatch,
  onSubmit,
}: CreateCaseFieldsProps) {
  const { t } = useTranslation(["uitest"]);
  const nameFieldId = useId();
  const folderFieldId = useId();
  const priorityFieldId = useId();
  const baseUrlFieldId = useId();
  const descriptionFieldId = useId();
  const tagsFieldId = useId();
  return (
    <div className="space-y-4">
      <TextField
        id={nameFieldId}
        label={t("uitest:create.name")}
        value={fields.name}
        placeholder={t("uitest:create.namePlaceholder")}
        onChange={(name) => onPatch({ name })}
        onEnter={onSubmit}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={folderFieldId} label={t("uitest:create.folder")}>
          <FolderSelect
            id={folderFieldId}
            value={fields.folderId}
            folders={folders}
            allowUngrouped
            onChange={(folderId) => onPatch({ folderId })}
          />
        </FormField>
        <FormField id={priorityFieldId} label={t("uitest:create.priority")}>
          <PrioritySelect
            id={priorityFieldId}
            value={fields.priority}
            onChange={(priority) => onPatch({ priority })}
          />
        </FormField>
      </div>
      <TextField
        id={baseUrlFieldId}
        label={t("uitest:create.baseUrl")}
        value={fields.baseUrl}
        placeholder={t("uitest:create.baseUrlPlaceholder")}
        onChange={(baseUrl) => onPatch({ baseUrl })}
        onEnter={onSubmit}
      />
      <FormField id={descriptionFieldId} label={t("uitest:create.description")}>
        <Textarea
          id={descriptionFieldId}
          className="min-h-16"
          value={fields.description}
          placeholder={t("uitest:create.description")}
          onChange={(event) => onPatch({ description: event.target.value })}
        />
      </FormField>
      <TextField
        id={tagsFieldId}
        label={t("uitest:create.tags")}
        value={fields.tags}
        placeholder={t("uitest:create.tags")}
        onChange={(tags) => onPatch({ tags })}
        onEnter={onSubmit}
      />
    </div>
  );
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  /** 框里按回车（即「确定」）；不给就没有 */
  onEnter?: () => void;
}

/** 带标签的单行输入（名称 / 入口地址 / 标签共用） */
function TextField({
  id,
  label,
  value,
  placeholder,
  onChange,
  onEnter,
}: TextFieldProps) {
  return (
    <FormField id={id} label={label}>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onEnter === undefined ? undefined : enterToSubmit(onEnter)}
      />
    </FormField>
  );
}
