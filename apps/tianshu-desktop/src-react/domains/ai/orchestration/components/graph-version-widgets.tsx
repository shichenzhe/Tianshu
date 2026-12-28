// src-react/domains/ai/orchestration/components/graph-version-widgets.tsx
/**
 * 两个版本历史对话框共用的小部件（工作流团队共享 Task 9 从 GraphVersionsDialog 抽出）：
 * 编辑器的「历史版本」（GraphVersionsDialog，本地 50 版）与列表行菜单的「中心版本历史」
 * （graph-central-versions-dialog，团队中心库的版本链）外观一致、数据源与文案各异——
 * 这里只放不认数据源的展示件，文案与 testid 都由调用方给（本地走
 * chat:orchestration.versions.*，中心走 chat:orchestration.team.centralVersions.*）：
 * - 两栏的读取中（转圈 + 一句）/ 读取失败（原因 + 「重试」，重试按钮的 testid 是
 *   testId 加 -retry）/ 居中一句的空态占位；
 * - 「当前」徽标；列表行与恢复按钮的类名串；
 * - 恢复按钮的在途态（aria-disabled / aria-busy，不用原生 disabled——确认框关框后焦点
 *   还得还给它）与按钮里的字；
 * - 恢复的确认框（AlertDialog）：标题 / 正文 / 确认按钮的字由调用方给，「取消」取公共
 *   文案；关框后焦点还给调用方指定的目标。
 * 差异面板不在这一份里——它本来就是独立的一件（graph-version-diff-pane）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, Loader2 } from "lucide-react";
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
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "@/domains/ai/uitest/hooks/use-return-focus";
import {
  HOVER_CLASS,
  POPOVER_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";

/** 左栏三态的占位：撑满那一栏、内容居中 */
export const STATE_CLASS =
  "flex h-full items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground";

/** 列表行的外观；选中行底色更深一档（uitest 版本历史的行同款） */
export const ROW_CLASS =
  "w-full rounded-md px-2 py-1.5 text-left hover:bg-primary-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
export const ROW_SELECTED_CLASS = "bg-primary/10 hover:bg-primary/10";

/** 恢复按钮：在途时看着禁用（aria-disabled）但仍可聚焦 */
export const RESTORE_BUTTON_CLASS = cn(
  "h-7",
  HOVER_CLASS,
  "aria-disabled:pointer-events-none aria-disabled:opacity-50",
);

/** 读取失败那张图 */
const ALERT_ICON = (
  <CircleAlert className="h-10 w-10 text-destructive/60" aria-hidden="true" />
);

export function PaneLoading({
  testId,
  text,
}: {
  testId: string;
  /** 转圈旁那一句 */
  text: string;
}): JSX.Element {
  return (
    <div data-testid={testId} className={STATE_CLASS}>
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      <span>{text}</span>
    </div>
  );
}

interface PaneLoadErrorProps {
  testId: string;
  /** 带原因的那一句 */
  message: string;
  onRetry: () => void;
}

/** 读取失败：原因 + 「重试」（重试按钮的 testid 是 testId 加 -retry） */
export function PaneLoadError({
  testId,
  message,
  onRetry,
}: PaneLoadErrorProps): JSX.Element {
  return (
    <div data-testid={testId} className={cn(STATE_CLASS, "flex-col gap-3 p-6")}>
      {ALERT_ICON}
      <p className="text-sm text-destructive">{message}</p>
      <RetryButton testId={`${testId}-retry`} onRetry={onRetry} />
    </div>
  );
}

/** 「重试」：次级按钮（悬停效果走规范那一串）；可访问名取公共文案 */
function RetryButton({
  testId,
  onRetry,
}: {
  testId: string;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      type="button"
      data-testid={testId}
      variant="outline"
      className={HOVER_CLASS}
      onClick={onRetry}
    >
      {t("common:retry")}
    </Button>
  );
}

/** 「当前」徽标：span 套 badgeVariants——Badge 渲染成 div，嵌不进按钮 */
export function CurrentBadge({
  testId,
  label,
}: {
  testId: string;
  label: string;
}): JSX.Element {
  return (
    <span className={badgeVariants()} data-testid={testId}>
      {label}
    </span>
  );
}

/** 恢复按钮的禁用与在途态：有禁用原因且不在途才真禁用；在途中才挂 aria-disabled、
 *  aria-busy。不在途时这两个属性不出（给 undefined）——原生 disabled 的按钮上再挂一个
 *  aria-disabled="false" 是自相矛盾的标记，照 Core-AAM 显式属性优先，辅助技术会把
 *  一颗点不动的按钮报成可用。有禁用原因时 aria-describedby 指向旁边那一句 */
export function restoreButtonState(
  blocked: boolean,
  restoring: boolean,
  reasonId: string,
) {
  return {
    disabled: blocked && !restoring,
    "aria-disabled": restoring || undefined,
    "aria-busy": restoring || undefined,
    "aria-describedby": blocked ? reasonId : undefined,
  };
}

/** 恢复按钮里的字；在途时图标转圈 */
export function RestoreButtonLabel({
  restoring,
  label,
}: {
  restoring: boolean;
  label: string;
}): JSX.Element {
  return (
    <>
      {restoring && <Loader2 className="animate-spin" aria-hidden="true" />}
      {label}
    </>
  );
}

export interface VersionRestoreConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 标题（带版本号的那一句，调用方拼好） */
  title: string;
  /** 正文 */
  body: string;
  /** 确认按钮的字 */
  confirmLabel: string;
  /** 「确认」——点了就关框，结果由调用方的数据面提示 */
  onConfirm: () => void;
  /** 关框后焦点还给谁（两个对话框都是「恢复」按钮） */
  returnFocusTo: ReturnFocusTarget | undefined;
}

/** 恢复的确认框的壳（写法照 graph-run-preset-select 的删除确认）：开合受控、关框后焦点
 *  回到调用方给的「恢复」按钮 */
export function VersionRestoreConfirm(
  props: VersionRestoreConfirmProps,
): JSX.Element {
  const returnFocus = useReturnFocus(props.open, {
    returnFocusTo: () => props.returnFocusTo,
  });
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogContent
        className={POPOVER_CLASS}
        onCloseAutoFocus={returnFocus}
      >
        <RestoreConfirmContent {...props} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 确认框的内容层要的四样 */
type ConfirmText = Pick<
  VersionRestoreConfirmProps,
  "title" | "body" | "confirmLabel" | "onConfirm"
>;

/** 确认框的内容：标题 / 正文 / 「取消」「确认」 */
function RestoreConfirmContent(props: ConfirmText): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{props.title}</AlertDialogTitle>
        <AlertDialogDescription>{props.body}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
        <AlertDialogAction onClick={props.onConfirm}>
          {props.confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}
