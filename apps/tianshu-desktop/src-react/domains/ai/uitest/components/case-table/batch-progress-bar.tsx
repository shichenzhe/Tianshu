// src-react/domains/ai/uitest/components/case-table/batch-progress-bar.tsx
/**
 * 批量运行的进度条（DR 批1 Task 14，规格 2026-12-19 DR23、DR69）：读
 * batch-run store 的 progress，没有批量在跑时不渲染（返回 null）。
 * - 文案「1 / 3：会员积分抵扣」：名称取 cases 里对应 caseId 的那一行；用例
 *   已不在列表里（跑的过程中被删了、或列表还没拉到）就只显示序号。
 * - 「停止」是「跑完手里这个再停」：点了先把 store 的 stopping 置真——按钮
 *   变成「正在停止…」并禁用，旁边写明何时停——再调 runManyCancel；主进程
 *   报错原样 toast。没记到主进程（报错，或主进程已无批量、回
 *   { cancelled: false }）就把 stopping 拨回去，按钮回到「停止」可重试。
 *   进度条随 done 事件消失（单次重放预算上限 15 分钟，停止之后最坏也要等
 *   这么久）。
 * - 状态在模块级 store 里：用户离开用例页运行照常进行，回到页面时进度条
 *   还在（DR23）。
 */
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCaseRow } from "../../api/uitest.api";
import {
  useBatchRunStore,
  type BatchProgressState,
} from "../../store/batch-run.store";

export interface BatchProgressBarProps {
  /** 当前工作空间的全部用例（进度文案取名称用） */
  cases: UitestCaseRow[];
}

/** 规范里的悬停效果：悬停底色 / 文字 / 边框跟随主题 */
const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

/** 「1 / 3：会员积分抵扣」；用例不在列表里就只显示序号 */
function progressLabel(
  progress: BatchProgressState,
  cases: UitestCaseRow[],
  t: TFunction,
): string {
  const position = { index: progress.index, total: progress.total };
  const name = cases.find((row) => row.id === progress.caseId)?.name;
  return name === undefined
    ? t("uitest:batch.progressIndex", position)
    : t("uitest:batch.progress", { ...position, name });
}

/** 已经跑完的比例（进度条填充的百分比）：started 是 index − 1，finished
 *  是 index */
function finishedPercent(progress: BatchProgressState): number {
  if (progress.total === 0) return 0;
  const finished =
    progress.phase === "finished" ? progress.index : progress.index - 1;
  return Math.min(Math.max(finished / progress.total, 0), 1) * 100;
}

/** 「停止」：先置 stopping（按钮立刻变成「正在停止…」），再让主进程记下。
 *  没记到主进程就复位，按钮回到「停止」可重试——报错 toast 后复位；主进程
 *  已经没有批量在跑时它回 { cancelled: false }（不抛），同样复位（不复位的
 *  话按钮会停在「正在停止…」并禁用到 done 到达） */
async function stopBatch(): Promise<void> {
  const store = useBatchRunStore.getState();
  store.markStopping();
  try {
    const { cancelled } = await UitestApi.runManyCancel();
    if (!cancelled) store.resetStopping();
  } catch (e) {
    store.resetStopping();
    toast.error(mapIpcError(e));
  }
}

export function BatchProgressBar({ cases }: BatchProgressBarProps) {
  const { t } = useTranslation(["uitest"]);
  const progress = useBatchRunStore((state) => state.progress);
  if (progress === null) return null;
  return (
    <div
      data-testid="batch-progress"
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border/50 px-3 py-2"
    >
      <div
        className="h-1.5 w-32 shrink-0 overflow-hidden rounded-full bg-muted"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${finishedPercent(progress)}%` }}
        />
      </div>
      <span className="min-w-0 flex-1 truncate text-sm tabular-nums">
        {progressLabel(progress, cases, t)}
      </span>
      {progress.stopping && (
        <span className="text-xs text-muted-foreground">
          {t("uitest:batch.stoppingHint")}
        </span>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn("h-7", HOVER_CLASS)}
        disabled={progress.stopping}
        onClick={() => void stopBatch()}
      >
        {progress.stopping && (
          <Loader2 className="animate-spin" aria-hidden="true" />
        )}
        {progress.stopping
          ? t("uitest:batch.stopping")
          : t("uitest:batch.stop")}
      </Button>
    </div>
  );
}
