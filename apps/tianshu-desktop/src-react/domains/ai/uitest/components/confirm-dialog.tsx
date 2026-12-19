// src-react/domains/ai/uitest/components/confirm-dialog.tsx
/**
 * Promise 式确认框（DR 批1 Task 9，规格 2026-12-19 §5.1）：替换各处各写的
 * 「标题 + 说明 + 两个按钮」的 AlertDialog。
 *
 *   const { confirm, dialog } = useConfirm();
 *   if (await confirm({ title, description, destructive: true })) { … }
 *   // 渲染处放上 {dialog}
 *
 * 确定 resolve true；取消、Esc、其它关闭方式 resolve false。前一个还没答复
 * 又来一个时，先把前一个按「取消」结掉——调用方各自走取消分支，不会有
 * Promise 悬着不落定。
 * 基件是 alert-dialog；弹出层样式照规范（border-border/50、rounded-lg、
 * shadow-lg），destructive 时确定按钮是红色（各处 AlertDialogAction 的
 * 现成写法）。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 确认按钮用红色——破坏性操作 */
  destructive?: boolean;
}

/** 一次待决的确认：选项和它的 resolve */
interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (confirmed: boolean) => void;
}

export function useConfirm(): {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  dialog: ReactNode;
} {
  // 待决项同时放 ref：confirm 要在同一轮里看到「上一个还没结」才能先把它
  // 结掉——state 的更新是异步的，只看 state 会读到旧值
  const pendingRef = useRef<PendingConfirm | null>(null);
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    const current = pendingRef.current;
    if (current === null) return;
    pendingRef.current = null;
    setPending(null);
    current.resolve(confirmed);
  }, []);

  // 持有者卸载时框跟着消失：待决的那一个按「取消」结掉，不让调用方的
  // await 永远悬着（路由脏守卫卡住就是这种后果）
  useEffect(() => {
    return () => {
      const current = pendingRef.current;
      pendingRef.current = null;
      current?.resolve(false);
    };
  }, []);

  const confirm = useCallback(
    (options: ConfirmOptions): Promise<boolean> => {
      settle(false);
      return new Promise<boolean>((resolve) => {
        const next = { options, resolve };
        pendingRef.current = next;
        setPending(next);
      });
    },
    [settle],
  );

  const dialog =
    pending === null ? null : (
      <ConfirmDialog pending={pending} onSettle={settle} />
    );
  return { confirm, dialog };
}

function ConfirmDialog({
  pending,
  onSettle,
}: {
  pending: PendingConfirm;
  onSettle: (confirmed: boolean) => void;
}) {
  const { t } = useTranslation(["common"]);
  const { title, description, confirmLabel, cancelLabel, destructive } =
    pending.options;
  // 按钮上阻止 Radix 自己的关闭：结果只由这里的两个 onClick 结定
  const settleWith = (confirmed: boolean) => (event: MouseEvent) => {
    event.preventDefault();
    onSettle(confirmed);
  };
  // 没有说明文字时不让读屏器去找一个不存在的说明（Radix 也会为此告警）
  const descriptionProps =
    description === undefined ? { "aria-describedby": undefined } : {};
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onSettle(false);
      }}
    >
      <AlertDialogContent
        className="rounded-lg border-border/50 shadow-lg"
        {...descriptionProps}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description !== undefined && (
            <AlertDialogDescription>{description}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={settleWith(false)}>
            {cancelLabel ?? t("common:cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={settleWith(true)}
            className={
              destructive
                ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                : undefined
            }
          >
            {confirmLabel ?? t("common:confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
