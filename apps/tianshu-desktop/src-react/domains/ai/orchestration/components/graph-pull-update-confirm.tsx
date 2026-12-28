// src-react/domains/ai/orchestration/components/graph-pull-update-confirm.tsx
/**
 * 「拉取更新」的确认框（工作流团队共享批 Task 8，设计 §6.5；裁定 P-52）：行菜单的
 * 「拉取更新」先过这一道。确认句看行状态——两边都改时带「本地未同步的改动会丢失」，
 * 中心有更新（本地没改）是普通一句。
 * - 确认框（AlertDialog）：「取消」只关框；「确认拉取更新」是 Radix 的 Action——点了
 *   就关框并发请求（提示与只看结果对话框由数据面 hooks/use-graph-team-pull-update 出）。
 * - 还焦点：受控的、没有触发器——关框后走 uitest 的 use-return-focus，目标由数据面经
 *   pending.returnFocusTo 显式给（经菜单项打开时是那一行的「⋯」触发器）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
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
import { useReturnFocus } from "@/domains/ai/uitest/hooks/use-return-focus";
import { POPOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import type { GraphPullUpdateRequest } from "../hooks/use-graph-team-pull-update";
import { TEAM_KEYS } from "../lib/graph-team-messages";

export interface GraphPullUpdateConfirmProps {
  /** 非空 = 确认框开着（记着哪张图、行状态、关框后焦点还给谁） */
  pending: GraphPullUpdateRequest | null;
  /** 「取消」与右上角关闭 / Esc / 点遮罩 */
  onCancel: () => void;
  /** 「确认拉取更新」 */
  onConfirm: () => void;
}

/** 行状态（没开框时按「中心有更新」占位——不渲染，取什么都不显示） */
type ConfirmState = GraphPullUpdateRequest["state"];

const PLACEHOLDER_STATE: ConfirmState = "centralAhead";

/** 确认句：两边都改带丢改动的警告，其余（中心有更新，本地没改）是普通一句 */
function confirmText(t: TFunction, state: ConfirmState): string {
  return t(
    state === "diverged"
      ? `${TEAM_KEYS}.pullUpdate.confirmDiverged`
      : `${TEAM_KEYS}.pullUpdate.confirmPlain`,
  );
}

export default function GraphPullUpdateConfirm(
  props: GraphPullUpdateConfirmProps,
): JSX.Element {
  const { pending } = props;
  const open = pending !== null;
  const returnFocus = useReturnFocus(open, {
    returnFocusTo: () => pending?.returnFocusTo,
  });
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && props.onCancel()}>
      <ConfirmBox
        returnFocus={returnFocus}
        state={pending?.state ?? PLACEHOLDER_STATE}
        onCancel={props.onCancel}
        onConfirm={props.onConfirm}
      />
    </AlertDialog>
  );
}

interface ConfirmBoxProps {
  returnFocus: (event: Event) => void;
  state: ConfirmState;
  onCancel: () => void;
  onConfirm: () => void;
}

/** 确认框的内容层：关框后还焦点 + 标题 / 确认句 + 两个按钮 */
function ConfirmBox({
  returnFocus,
  state,
  onCancel,
  onConfirm,
}: ConfirmBoxProps): JSX.Element {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <AlertDialogContent
      className={POPOVER_CLASS}
      onCloseAutoFocus={returnFocus}
    >
      <ConfirmText t={t} state={state} />
      <ConfirmFooter t={t} onCancel={onCancel} onConfirm={onConfirm} />
    </AlertDialogContent>
  );
}

/** 标题 + 确认句 */
function ConfirmText({
  t,
  state,
}: {
  t: TFunction;
  state: ConfirmState;
}): JSX.Element {
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>
        {t(`${TEAM_KEYS}.pullUpdate.confirmTitle`)}
      </AlertDialogTitle>
      <AlertDialogDescription>{confirmText(t, state)}</AlertDialogDescription>
    </AlertDialogHeader>
  );
}

/** 「取消」与「确认拉取更新」 */
function ConfirmFooter({
  t,
  onCancel,
  onConfirm,
}: {
  t: TFunction;
  onCancel: () => void;
  onConfirm: () => void;
}): JSX.Element {
  return (
    <AlertDialogFooter>
      <AlertDialogCancel onClick={onCancel}>
        {t("common:cancel")}
      </AlertDialogCancel>
      <AlertDialogAction onClick={onConfirm}>
        {t(`${TEAM_KEYS}.pullUpdate.confirmButton`)}
      </AlertDialogAction>
    </AlertDialogFooter>
  );
}
