// src-react/domains/ai/uitest/components/case-table/move-to-dialog.tsx
/**
 * 「移动到…」对话框（DR 批1 Task 13，规格 2026-12-19 DR13、DR18、DR22）：
 * 行菜单与批量条共用——把一批用例（行菜单一个、批量条多个）移到某个目录
 * 或「未分组」。团队只读行也能移（目录是本地字段，DR70；主进程兜底）。
 * - 目录下拉是 FolderSelect（allowUngrouped：「未分组」是第一项）。初值是
 *   「还没选」：触发器显示占位、「确定」禁用，免得一打开就确认成「移到未
 *   分组」。FolderSelect 里 null 就是「未分组」，所以拿一个不可能出现在目录
 *   列表里的数（UNCHOSEN）表示「还没选」——值不在列表里时它显示占位。
 * - 确认调 caseSetFolder（选「未分组」传 folderId: null），成功提示
 *   folder.toastMoved（带实际更新数）并失效用例列表与运行列表
 *   （invalidateAfterCaseWrite——运行记录页第二行的目录名 JOIN 的是用例行当前的
 *   目录；用例列表键是不带 workspaceId 的前缀，新旧列表查询都命中），调 onMoved
 *   （批量条借此清空已选；行菜单不用），关对话框。
 * - 失败在对话框内统一 toast.error(mapIpcError(e)) 且不关；提交进行中两个
 *   按钮都禁用，防重复提交、防提交到一半关掉。
 * - 表单状态放在内层组件里，随对话框内容一起挂载、一起卸载：每次打开都是
 *   「还没选」。
 * - 关框后焦点还给打开它的入口（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：经
 *   hooks/use-return-focus 接 onCloseAutoFocus。行菜单的「移动到…」是菜单项，入口
 *   马上卸载，行菜单把「⋯」触发器经 returnFocusTo 传进来；批量条的「移动到…」是
 *   普通按钮，走缺省。
 */
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestFolderRow } from "../../api/uitest.api";
import { invalidateAfterCaseWrite } from "../../hooks/invalidate-after-case-write";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "../../hooks/use-return-focus";
import { POPOVER_CLASS } from "../ui-classes";
import { FolderSelect, FormField, FormFooter } from "./selects";

export interface MoveToDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 关框后焦点还给谁；不给就还给 open 变真的那一拍聚焦的元素（经菜单项打开时
   *  调用方要把触发器传进来——hooks/use-return-focus） */
  returnFocusTo?: ReturnFocusTarget;
  /** 当前工作空间——caseSetFolder 的入参 */
  workspaceId: number;
  /** 当前工作空间的目录行（下拉的选项） */
  folders: UitestFolderRow[];
  /** 要移动的用例 id（行菜单给一个；批量条给选中的多个） */
  caseIds: number[];
  /** 移动成功之后（批量条借此清空已选——移走的行可能已不在当前目录范围
   *  里）；行菜单不用 */
  onMoved?: () => void;
}

/** 「还没选」在 FolderSelect 里的值：目录 id 恒为正数，-1 不在列表里 → 占位 */
const UNCHOSEN = -1;

export function MoveToDialog({
  open,
  onOpenChange,
  returnFocusTo,
  workspaceId,
  folders,
  caseIds,
  onMoved,
}: MoveToDialogProps) {
  const { t } = useTranslation(["uitest"]);
  const onCloseAutoFocus = useReturnFocus(open, {
    returnFocusTo: () => returnFocusTo,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={POPOVER_CLASS}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>
            {t("uitest:folder.moveToTitle", { count: caseIds.length })}
          </DialogTitle>
        </DialogHeader>
        {/* 关着就不挂载：每次打开都是「还没选」 */}
        <MoveToForm
          workspaceId={workspaceId}
          folders={folders}
          caseIds={caseIds}
          onMoved={onMoved}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

interface MoveToFormProps {
  workspaceId: number;
  folders: UitestFolderRow[];
  caseIds: number[];
  /** 移动成功之后 */
  onMoved?: () => void;
  /** 关闭对话框（取消，或提交成功后） */
  onDone: () => void;
}

/** 表单的状态与提交；picked 是 UNCHOSEN（还没选）、目录 id 或 null（未分组） */
function MoveToForm({
  workspaceId,
  folders,
  caseIds,
  onMoved,
  onDone,
}: MoveToFormProps) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const folderFieldId = useId();
  const [picked, setPicked] = useState<number | null>(UNCHOSEN);
  const [saving, setSaving] = useState(false);
  const chosen = picked !== UNCHOSEN;

  async function handleSubmit() {
    if (saving || !chosen) return;
    setSaving(true);
    try {
      const { updated } = await UitestApi.caseSetFolder({
        workspaceId,
        caseIds,
        folderId: picked,
      });
      toast.success(t("uitest:folder.toastMoved", { count: updated }));
      await invalidateAfterCaseWrite(queryClient);
      onMoved?.();
      onDone();
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <FormField id={folderFieldId} label={t("uitest:table.columnFolder")}>
        <FolderSelect
          id={folderFieldId}
          value={picked}
          folders={folders}
          allowUngrouped
          onChange={setPicked}
        />
      </FormField>
      <FormFooter
        submitting={saving}
        submitDisabled={!chosen}
        onCancel={onDone}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
}
