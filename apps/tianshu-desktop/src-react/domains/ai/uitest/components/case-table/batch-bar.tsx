// src-react/domains/ai/uitest/components/case-table/batch-bar.tsx
/**
 * 批量条（DR 批1 Task 14，规格 2026-12-19 DR22）：选中不少于 1 行才出
 * （count 为 0 时不渲染）。左边「已选 N 项」，其后是六个操作按钮——运行、
 * 移动到…、优先级…、启用、停用、删除；最右「取消选择」。
 * - 选中超过 500 行（主进程各批量通道 caseIds 的上限）：六个操作按钮全部
 *   禁用并写明上限（batch.limit，数字由 BATCH_LIMIT 插值——文案里不再另写
 *   一个 500）。「取消选择」不受限——退路要留着。
 * - busy（有批量操作在途：删除逐个进行中等）时六个操作按钮同样禁用，防连点
 *   再发一批（useConfirm 一确认就关框，在途窗口里按钮就是唯一的闸）。
 * - running（已有批量在跑，或正在发起）：「运行」不可用——主进程同一时间只许
 *   一个手动批量，再点只会换来一句报错。不用原生 disabled（DR 批4 修复波
 *   C1-1）：Button 基类带 disabled:pointer-events-none，原生 disabled 的按钮
 *   悬停不出 title、键盘也到不了，说明到不了用户眼前；改成 aria-disabled +
 *   入口守卫（与行内「运行」同口径，发起那一刻聚焦它的键盘用户不失焦）。
 *   禁用要有说明（DR 批4 Task 16，台账 P3-86 (4)）：runHint 是「已有批量在
 *   跑」这个原因的文案（页面给），渲染成批量条上的一行内联文字（与超过上限
 *   的 batch.limit 同一先例，不靠悬停）；自己正在发起是另一回事，页面不给。
 * - 选中的行里有团队只读行时带一枚「团队只读」徽标（与表格行上的同一枚）：
 *   启用、停用、删除会跳过它们（执行后另有提示）；移动与优先级照常生效。
 * - 各按钮只发回调，行为全在页面（CaseListView 的 useBatchActions）。
 */
import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  Ban,
  CircleCheck,
  Flag,
  FolderInput,
  Play,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HOVER_CLASS } from "../ui-classes";

/** 一次批量操作最多的用例数（主进程 requireCaseIds 的上限，超过明确报错） */
export const BATCH_LIMIT = 500;

export interface BatchBarProps {
  /** 已选行数；0 时不渲染 */
  count: number;
  /** 选中的行里有团队只读行 */
  hasTeamRows: boolean;
  /** 有批量操作在途：六个操作按钮原生禁用 */
  busy: boolean;
  /** 已有批量在跑（或正在发起）：「运行」不可用（aria-disabled + 入口守卫） */
  running: boolean;
  /** 「运行」不可用的原因（已有批量在跑时页面给；自己正在发起不给）：给了就
   *  渲染成批量条上的一行内联文字 */
  runHint?: string | null;
  onRun: () => void;
  onMove: () => void;
  onPriority: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onDelete: () => void;
  onClear: () => void;
}

type BatchHandlers = Omit<
  BatchBarProps,
  "count" | "hasTeamRows" | "busy" | "running" | "runHint"
>;

interface ActionSpec {
  testId: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  /** 不受 locked 管、单独不可用（「运行」在已有批量在跑 / 正在发起时）：
   *  aria-disabled + 入口守卫，不是原生 disabled */
  disabled?: boolean;
  /** 破坏性操作：红字 */
  destructive?: boolean;
}

/** 六个操作按钮的文案、图标与回调（图标与行菜单里的同名项一致） */
function batchActions(
  handlers: BatchHandlers,
  running: boolean,
  t: TFunction,
): ActionSpec[] {
  return [
    {
      testId: "batch-run",
      label: t("uitest:batch.run"),
      icon: <Play aria-hidden="true" />,
      onClick: handlers.onRun,
      disabled: running,
    },
    {
      testId: "batch-move",
      label: t("uitest:batch.moveTo"),
      icon: <FolderInput aria-hidden="true" />,
      onClick: handlers.onMove,
    },
    {
      testId: "batch-priority",
      label: t("uitest:batch.priority"),
      icon: <Flag aria-hidden="true" />,
      onClick: handlers.onPriority,
    },
    {
      testId: "batch-enable",
      label: t("uitest:batch.enable"),
      icon: <CircleCheck aria-hidden="true" />,
      onClick: handlers.onEnable,
    },
    {
      testId: "batch-disable",
      label: t("uitest:batch.disable"),
      icon: <Ban aria-hidden="true" />,
      onClick: handlers.onDisable,
    },
    {
      testId: "batch-delete",
      label: t("uitest:batch.delete"),
      icon: <Trash2 aria-hidden="true" />,
      onClick: handlers.onDelete,
      destructive: true,
    },
  ];
}

/** 六个操作按钮；locked（超过上限，或有操作在途）时全部原生禁用。单独不可用
 *  的（action.disabled）只标 aria-disabled——入口守卫挡点击，按钮仍可聚焦 */
function BatchActionButton({
  action,
  locked,
}: {
  action: ActionSpec;
  locked: boolean;
}) {
  const unavailable = action.disabled === true;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-testid={action.testId}
      disabled={locked}
      aria-disabled={unavailable ? true : undefined}
      onClick={() => {
        if (locked || unavailable) return;
        action.onClick();
      }}
      className={cn(
        "h-7",
        HOVER_CLASS,
        unavailable &&
          "aria-disabled:opacity-50 aria-disabled:pointer-events-none",
        action.destructive &&
          "text-destructive hover:text-destructive hover:border-destructive/30 hover:bg-destructive/10",
      )}
    >
      {action.icon}
      {action.label}
    </Button>
  );
}

function BatchActions({
  actions,
  locked,
}: {
  actions: ActionSpec[];
  locked: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {actions.map((action) => (
        <BatchActionButton
          key={action.testId}
          action={action}
          locked={locked}
        />
      ))}
    </div>
  );
}

/** 「已选 N 项」，外加团队只读徽标、超过上限时的提示与「运行」不可用的原因。
 *  容器可折行：窄窗口下说明文字整条折到下一行，不在行里挤成多行 */
function BatchSummary({
  count,
  hasTeamRows,
  overLimit,
  runHint,
}: {
  count: number;
  hasTeamRows: boolean;
  overLimit: boolean;
  /** 「运行」不可用的原因（已有批量在跑时才有）；空 / null 不出 */
  runHint?: string | null;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-primary tabular-nums">
        {t("uitest:batch.selected", { count })}
      </span>
      {hasTeamRows && (
        <Badge
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t("uitest:list.teamReadonlyBadge")}
        </Badge>
      )}
      {overLimit && (
        <span className="text-xs text-destructive">
          {t("uitest:batch.limit", { limit: BATCH_LIMIT })}
        </span>
      )}
      {runHint && (
        <span
          data-testid="batch-run-hint"
          className="text-xs text-muted-foreground"
        >
          {runHint}
        </span>
      )}
    </div>
  );
}

export function BatchBar(props: BatchBarProps) {
  const { count, hasTeamRows, busy, running, onClear } = props;
  const { t } = useTranslation(["uitest"]);
  if (count === 0) return null;
  const overLimit = count > BATCH_LIMIT;
  return (
    <div
      data-testid="batch-bar"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-3 py-2"
    >
      <BatchSummary
        count={count}
        hasTeamRows={hasTeamRows}
        overLimit={overLimit}
        runHint={props.runHint}
      />
      <BatchActions
        actions={batchActions(props, running, t)}
        locked={busy || overLimit}
      />
      {/* 取消选择不发请求：超过上限与在途时都留着 */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid="batch-clear"
        className={cn("ml-auto h-7", HOVER_CLASS)}
        onClick={onClear}
      >
        {t("uitest:batch.clear")}
      </Button>
    </div>
  );
}
