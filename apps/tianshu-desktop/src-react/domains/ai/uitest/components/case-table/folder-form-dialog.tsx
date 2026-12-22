// src-react/domains/ai/uitest/components/case-table/folder-form-dialog.tsx
/**
 * 目录名称对话框（DR 批1 Task 11，规格 2026-12-19 DR11）：新建目录与重命名
 * 目录共用——调用方给标题与初始名称，这里只管「一个名称输入框 + 确定 /
 * 取消」，回车等同「确定」。
 * - 名称去首尾空格后为空时「确定」禁用；提交的是去首尾空格后的值（主进程
 *   存的就是它）。提交进行中两个按钮都禁用，防重复提交、防提交到一半关掉。
 * - onSubmit 只做成功路径（调 API → 成功提示 → 失效查询）；成功后由这里
 *   调 onOpenChange(false) 关闭。它 reject 时这里统一 toast.error(
 *   mapIpcError(e)) 并保持打开——同层重名、超过深度、上级不存在这些都是
 *   主进程给的中文原文，用户改个名字就能重试，不必重开对话框重填。
 * - 名称状态放在内层表单组件里，它随对话框内容一起挂载、一起卸载：每次
 *   打开都是调用方给的初始名称（新建是空的），上一次输入的名字不会带进来。
 * - 关框后焦点还给目录树里的入口按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：
 *   经 hooks/use-return-focus 接 onCloseAutoFocus。调用方是条件挂载（open 恒真），
 *   记的是首次渲染那一拍的焦点——那时聚焦的还是入口按钮。
 */
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { useReturnFocus } from "../../hooks/use-return-focus";

export interface FolderFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** 打开时输入框里的初始名称（新建给空串，重命名给现名） */
  initialName: string;
  /** 成功路径：调 API → 成功提示 → 失效查询。失败就 reject——对话框 toast
   *  原文并保持打开 */
  onSubmit: (name: string) => Promise<void>;
}

export function FolderFormDialog({
  open,
  onOpenChange,
  title,
  initialName,
  onSubmit,
}: FolderFormDialogProps) {
  const onCloseAutoFocus = useReturnFocus(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="border border-border/50 rounded-lg shadow-lg"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <FolderNameForm
          initialName={initialName}
          onSubmit={onSubmit}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function FolderNameForm({
  initialName,
  onSubmit,
  onDone,
}: {
  initialName: string;
  onSubmit: (name: string) => Promise<void>;
  onDone: () => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const inputId = useId();
  const [name, setName] = useState(initialName);
  const [submitting, setSubmitting] = useState(false);
  const trimmed = name.trim();
  const canSubmit = !submitting && trimmed !== "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onSubmit(trimmed);
      onDone();
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => void handleSubmit(event)}
    >
      <div className="space-y-1.5">
        <Label htmlFor={inputId}>{t("uitest:folder.nameLabel")}</Label>
        <Input
          id={inputId}
          value={name}
          placeholder={t("uitest:folder.namePlaceholder")}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={submitting}
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={onDone}
        >
          {t("common:cancel")}
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {t("common:confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}
