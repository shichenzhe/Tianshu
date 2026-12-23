// src-react/domains/ai/uitest/components/case-table/priority-dialog.tsx
/**
 * 「优先级…」对话框（DR 批1 Task 14 抽成共享件，规格 2026-12-19 DR18、
 * DR22、DR70）：选「未设置 / P0–P3」后调 caseSetPriority。行菜单（一个用例）
 * 与批量条（选中的多个）共用——目录与优先级走专用通道，团队只读行也能改
 * （DR70；主进程兜底）。
 * - 初值由调用方给（initial）：行菜单是这一行现在的优先级（toPriority），批量
 *   是选中各行共有的那一个。关着就不挂载表单：每次打开都按调用方此刻给的
 *   initial 重置。
 * - initial 为 undefined（批量时选中的行优先级不一致）不预选：下拉是未选
 *   状态、显示占位，「确定」禁用到用户选了一个值——预选「未设置」的话，想
 *   把它们统一设成某一级却手滑点了确定，会全部清成未设置（DR 批1 Task 14
 *   评审前修订）。
 * - 成功失效 ["uitest","cases"]（不带 workspaceId 的前缀键，新旧列表查询都
 *   命中）、关对话框，再调 onApplied（批量条借此清空已选；行菜单不用）。
 *   失败在对话框内 toast.error(mapIpcError(e)) 且不关；提交进行中两个按钮都
 *   禁用，防重复提交、防提交到一半关掉。
 * - 关框后焦点还给打开它的入口（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：经
 *   hooks/use-return-focus 接 onCloseAutoFocus。行菜单的「优先级…」是菜单项，入口
 *   马上卸载，行菜单把「⋯」触发器经 returnFocusTo 传进来；批量条的「优先级…」是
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
import { UitestApi, type UitestPriority } from "../../api/uitest.api";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "../../hooks/use-return-focus";
import { POPOVER_CLASS } from "../ui-classes";
import { FormField, FormFooter, PrioritySelect } from "./selects";

export interface PriorityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 关框后焦点还给谁；不给就还给 open 变真的那一拍聚焦的元素（经菜单项打开时
   *  调用方要把触发器传进来——hooks/use-return-focus） */
  returnFocusTo?: ReturnFocusTarget;
  /** 当前工作空间——caseSetPriority 的入参 */
  workspaceId: number;
  /** 要改的用例 id（行菜单给一个；批量条给选中的多个） */
  caseIds: number[];
  /** 下拉的初值：行是它现在的优先级；批量是选中各行共有的那一个。undefined =
   *  各行不一致——不预选（显示占位），「确定」禁用到用户选了一个值 */
  initial: UitestPriority | null | undefined;
  /** 改成功之后（批量条借此清空已选）；行菜单不用 */
  onApplied?: () => void;
}

export function PriorityDialog({
  open,
  onOpenChange,
  returnFocusTo,
  workspaceId,
  caseIds,
  initial,
  onApplied,
}: PriorityDialogProps) {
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
          <DialogTitle>{t("uitest:priority.label")}</DialogTitle>
        </DialogHeader>
        {/* 关着就不挂载：每次打开的初值都是调用方此刻给的 initial */}
        <PriorityForm
          workspaceId={workspaceId}
          caseIds={caseIds}
          initial={initial}
          onDone={() => onOpenChange(false)}
          onApplied={onApplied}
        />
      </DialogContent>
    </Dialog>
  );
}

interface PriorityFormProps {
  workspaceId: number;
  caseIds: number[];
  initial: UitestPriority | null | undefined;
  /** 关闭对话框（取消，或提交成功后） */
  onDone: () => void;
  /** 提交成功之后 */
  onApplied?: () => void;
}

/** 表单的状态与提交：成功失效用例列表、关对话框；失败 toast 原因、不关。
 *  priority 为 undefined 是「还没选」——此时「确定」禁用，不发请求 */
function PriorityForm({
  workspaceId,
  caseIds,
  initial,
  onDone,
  onApplied,
}: PriorityFormProps) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const fieldId = useId();
  const [priority, setPriority] = useState<UitestPriority | null | undefined>(
    initial,
  );
  const [saving, setSaving] = useState(false);

  async function handleSubmit() {
    if (saving || priority === undefined) return;
    setSaving(true);
    try {
      await UitestApi.caseSetPriority({
        workspaceId,
        caseIds,
        priority,
      });
      await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
      onApplied?.();
      onDone();
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <FormField id={fieldId} label={t("uitest:priority.label")}>
        <PrioritySelect
          id={fieldId}
          value={priority}
          onChange={setPriority}
          placeholder={t("uitest:batch.priorityMixed")}
        />
      </FormField>
      <FormFooter
        submitting={saving}
        submitDisabled={priority === undefined}
        onCancel={onDone}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
}
