// src-react/domains/ai/orchestration/components/graph-pull-update-confirm.tsx
/**
 * 「拉取更新」的确认框（工作流团队共享批 Task 8，设计 §6.5；裁定 P-52 / P-58 / P-62）：会对
 * 本地有未同步改动的镜像动手的几条路先过这一道。确认句三选一：
 * - 本地有未同步改动（localChanged / diverged）：带「本地未同步的改动会丢失」；
 * - 中心有更新（本地没改）：普通一句；
 * - 主进程的覆盖闸点名了（裁定 P-62，pending.names）：闭包里有本机镜像带未同步改动——
 *   确认句改点名这些本机工作流（names 是本机镜像行的名字，根在前）。
 * 入口：
 * - 行菜单「拉取更新」：两边都改（diverged）带丢改动的那句，中心有更新是普通一句
 *   （localChanged 的行菜单里没有这一项）；
 * - 「从团队拉取」对话框里对某条中心条目点「拉取」（裁定 P-58）：本机已有它的镜像且本地
 *   有未同步改动（localChanged / diverged）才进框，都带丢改动的那句——不确认就拉会把
 *   本地改动悄悄盖掉（设计反目标 A1）；
 * - 冲突对话框「确认拉取更新」（裁定 P-62，第三条路）：框内那句只提了根图，通道回
 *   needOverwriteConfirm 时开这个框点名闭包成员。
 * - 确认框（AlertDialog）：「取消」与 Esc 关框，「确认拉取更新」是 Radix 的 Action——点了
 *   就关框并发请求。点遮罩是空操作（Radix 的 AlertDialogContent 对 onPointerDownOutside /
 *   onInteractOutside 一律 preventDefault——只有「取消」与 Esc 关框）。
 *   行菜单那条的提示与只看结果对话框由数据面 hooks/use-graph-team-pull-update 出；拉取
 *   对话框那条的结果仍由对话框自己的摘要 + 重绑清单呈现（数据面 hooks/use-graph-team-pull）。
 * - 还焦点：受控的、没有触发器——关框后走 uitest 的 use-return-focus，目标由数据面经
 *   pending.returnFocusTo 显式给（经菜单项打开时是那一行的「⋯」触发器；从拉取对话框
 *   进来时是那一行中心条目的「拉取」按钮）。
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
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "@/domains/ai/uitest/hooks/use-return-focus";
import { POPOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import {
  needsPullConfirm,
  type GraphTeamLibraryState,
} from "../api/graph-team-library.api";
import { joinNames, TEAM_KEYS } from "../lib/graph-team-messages";

/** 确认框用到的三样：行状态（定确认句）、主进程点名的本机镜像行（有它时确认句点名）、
 *  关框后的焦点去向。行菜单那条路给的 GraphPullUpdateRequest（多一个 graph）结构上仍可
 *  赋值，不必改 */
export interface GraphPullUpdateConfirmPending {
  state: GraphTeamLibraryState;
  /** 主进程覆盖闸点名的本机镜像行名（裁定 P-62）：有它时确认句点名这些工作流 */
  names?: string[];
  returnFocusTo?: ReturnFocusTarget;
}

export interface GraphPullUpdateConfirmProps {
  /** 非空 = 确认框开着（记着行状态、关框后焦点还给谁） */
  pending: GraphPullUpdateConfirmPending | null;
  /** 「取消」与 Esc（点遮罩是空操作，不关框） */
  onCancel: () => void;
  /** 「确认拉取更新」 */
  onConfirm: () => void;
}

/** 行状态（没开框时按「中心有更新」占位——不渲染，取什么都不显示） */
type ConfirmState = GraphPullUpdateConfirmPending["state"];

const PLACEHOLDER_STATE: ConfirmState = "centralAhead";

/** 确认句：主进程点名了（names）→ 点名这些本机工作流；本地有未同步改动（localChanged /
 *  diverged）→ 丢改动的警告；其余（中心有更新，本地没改）→ 普通一句。键名 confirmDiverged 是
 *  行菜单那时候起的，句子对两种状态都成立 */
function confirmText(t: TFunction, pending: ConfirmPending): string {
  if (pending.names !== undefined) {
    return t(`${TEAM_KEYS}.pullUpdate.confirmOverwriteNames`, {
      names: joinNames(t, pending.names),
    });
  }
  return t(
    needsPullConfirm(pending.state)
      ? `${TEAM_KEYS}.pullUpdate.confirmDiverged`
      : `${TEAM_KEYS}.pullUpdate.confirmPlain`,
  );
}

type ConfirmPending = Pick<GraphPullUpdateConfirmPending, "state" | "names">;

const PLACEHOLDER_PENDING: ConfirmPending = { state: PLACEHOLDER_STATE };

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
        pending={pending ?? PLACEHOLDER_PENDING}
        onCancel={props.onCancel}
        onConfirm={props.onConfirm}
      />
    </AlertDialog>
  );
}

interface ConfirmBoxProps {
  returnFocus: (event: Event) => void;
  pending: ConfirmPending;
  onCancel: () => void;
  onConfirm: () => void;
}

/** 确认框的内容层：关框后还焦点 + 标题 / 确认句 + 两个按钮 */
function ConfirmBox({
  returnFocus,
  pending,
  onCancel,
  onConfirm,
}: ConfirmBoxProps): JSX.Element {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <AlertDialogContent
      className={POPOVER_CLASS}
      onCloseAutoFocus={returnFocus}
    >
      <ConfirmText t={t} pending={pending} />
      <ConfirmFooter t={t} onCancel={onCancel} onConfirm={onConfirm} />
    </AlertDialogContent>
  );
}

/** 标题 + 确认句 */
function ConfirmText({
  t,
  pending,
}: {
  t: TFunction;
  pending: ConfirmPending;
}): JSX.Element {
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>
        {t(`${TEAM_KEYS}.pullUpdate.confirmTitle`)}
      </AlertDialogTitle>
      <AlertDialogDescription>{confirmText(t, pending)}</AlertDialogDescription>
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
