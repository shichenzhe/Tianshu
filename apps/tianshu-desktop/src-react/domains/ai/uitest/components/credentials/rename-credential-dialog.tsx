// src-react/domains/ai/uitest/components/credentials/rename-credential-dialog.tsx
/**
 * 凭据重命名对话框（DR 批4 Task 10，规格 DR53；裁定 B4-24——自旧凭据面板的行内
 * 编辑改成对话框，从行菜单「⋯ → 重命名」打开）。
 * - 标题与输入框的名字都是「凭据名称」（credentials.renameTitle）；输入框预填现名。
 * - 「保存」在名字去空格后为空、或没改（去空格后仍等于现名）时禁用；输入框里回车
 *  即保存（输入法组合中的回车是在选字，不提交——enterToSubmit）。
 * - 成功：提示「凭据已重命名」→ 失效 ["uitest","credentials"] → 关框。失败：提示
 *   原因（credentials.actionFailed）、对话框留着，用户改了再存。提交进行中两个按钮
 *   都禁用，防重复提交、防提交到一半关掉。
 * - 表单放在内层组件里，随对话框内容一起挂载、一起卸载：每次打开都以调用方当时
 *   给的那一行为准（上一次的输入不会带进来；重命名成功后列表刷新，下一次打开
 *   预填的是新名）。
 * - 关框后焦点还给打开它的入口（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：经
 *   hooks/use-return-focus 接 onCloseAutoFocus。入口是菜单项——选中那一刻聚焦的是
 *   即将卸载的菜单项，缺省记下的那个还不回去，调用方把「⋯」触发器经 returnFocusTo
 *   传进来。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCredentialRow } from "../../api/uitest.api";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "../../hooks/use-return-focus";
import { enterToSubmit } from "../case-table/selects";
import { HOVER_CLASS, POPOVER_CLASS } from "../runs-classes";

export interface RenameCredentialDialogProps {
  /** 要重命名的凭据；null = 关着 */
  row: UitestCredentialRow | null;
  /** 关框：保存成功与取消都走它 */
  onClose: () => void;
  /** 关框后焦点还给谁；经行菜单打开时调用方要把「⋯」触发器传进来（hooks/use-return-focus） */
  returnFocusTo?: ReturnFocusTarget;
}

export function RenameCredentialDialog({
  row,
  onClose,
  returnFocusTo,
}: RenameCredentialDialogProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const onCloseAutoFocus = useReturnFocus(row !== null, {
    returnFocusTo: () => returnFocusTo,
  });
  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className={POPOVER_CLASS}
        // 没有说明文字，aria-describedby 显式清掉（Radix 对没有描述的对话框会告警）
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("uitest:credentials.renameTitle")}</DialogTitle>
        </DialogHeader>
        {/* 关着就不挂载：每次打开都预填当时那一行的名字 */}
        {row !== null && <RenameForm row={row} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** 表单：名字输入框 + 底部「取消」「保存」；保存落 credentialRename 后失效列表 */
function RenameForm({
  row,
  onDone,
}: {
  row: UitestCredentialRow;
  /** 关闭对话框（取消，或保存成功后） */
  onDone: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const [name, setName] = useState(row.name);
  const [saving, setSaving] = useState(false);
  const trimmedName = name.trim();
  const canSave = trimmedName !== "" && trimmedName !== row.name;

  async function handleSave() {
    if (saving || !canSave) return;
    setSaving(true);
    try {
      await UitestApi.credentialRename(row.id, trimmedName);
      toast.success(t("uitest:credentials.toastRenamed"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "credentials"],
      });
      onDone();
    } catch (e) {
      toast.error(
        t("uitest:credentials.actionFailed", { message: mapIpcError(e) }),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Input
        aria-label={t("uitest:credentials.renameTitle")}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={enterToSubmit(() => void handleSave())}
      />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          className={HOVER_CLASS}
          onClick={onDone}
        >
          {t("common:cancel")}
        </Button>
        <Button
          type="button"
          disabled={saving || !canSave}
          onClick={() => void handleSave()}
        >
          {t("common:save")}
        </Button>
      </DialogFooter>
    </>
  );
}
