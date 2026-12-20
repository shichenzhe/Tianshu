// src-react/domains/ai/uitest/store/batch-run.store.ts
/**
 * 批量运行的状态（DR 批1 Task 14，规格 2026-12-19 DR23、DR69）：主进程推的
 * uitest:batchProgress 事件在这里归并成「当前跑到第几个」与四种结局的计数，
 * 用例页的进度条读 progress。放在模块级 store（不挂在组件上）：用户离开
 * 用例页运行照常进行，回到页面时进度条还在（DR23）。
 * - reduceBatchProgress 是纯函数：started 设当前用例；finished 累计状态计数；
 *   done 清进度并给出结果摘要。进度与「没跑完的记 skipped」都靠数 finished
 *   事件——done 的 index 恒等于 total（取消时被跳过的用例也算在内），不能
 *   当进度用。
 * - index === 1 的 started 是新的一批：计数从头算、stopping 复位、上一批的
 *   结果摘要作废。之后几个用例的 started 只是推进度，计数与 stopping 沿用。
 * - markStopping 只改 progress.stopping 一个标志（「跑完手里这个再停」）；
 *   没有进度时什么都不做。resetStopping 把它拨回去：「停止」没能记到主进程
 *   （runManyCancel 报错，或主进程已没有批量在跑、回 { cancelled: false }）时
 *   调——不复位的话按钮会停在「正在停止…」并禁用到整批结束，用户没法重试。
 * - 模块加载时订阅一次事件（window.ipcRenderer 不存在或没有 on 就跳过——
 *   测试环境里没有它，进度由测试直接调 onBatchProgress 驱动）；拿到摘要就
 *   弹结果提示（notifyBatchResult：被停止 toast.warning，否则有失败或异常
 *   toast.error，其余 toast.success；没跑完的写明「其余 N 个未运行」）。
 * - 已知且本批不处理：渲染进程重载后主进程的批量可能还在跑，但没有通道
 *   可查——进度条要到下一条事件才重新出现，且计数从那条事件起算，重载前
 *   跑完的在结果摘要里记成「未运行」（复杂度台账 P3-42、P3-77）。
 */
import { create } from "zustand";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import i18n from "@/i18n";
import type { UitestBatchProgress } from "../api/uitest.api";

/** 四种结局的计数（finished 事件各记各的；skipped 只在 finished 带 skipped
 *  状态时才加——主进程的 finished 不带它，没跑完的那些进结果摘要） */
export interface BatchCounts {
  passed: number;
  failed: number;
  error: number;
  skipped: number;
}

export const EMPTY_BATCH_COUNTS: BatchCounts = {
  passed: 0,
  failed: 0,
  error: 0,
  skipped: 0,
};

/** 一批的结果摘要（done 时给出）：skipped 含没轮到就结束的用例 */
export interface BatchResultSummary extends BatchCounts {
  total: number;
  cancelled: boolean;
}

/** 进度条要的：当前跑到第几个、是哪个用例、有没有点停止 */
export interface BatchProgressState {
  index: number;
  total: number;
  caseId?: number;
  phase: "started" | "finished";
  stopping: boolean;
}

/** reduceBatchProgress 的产物：下一个进度、下一个计数，以及 done 时的摘要 */
export interface BatchProgressStep {
  progress: BatchProgressState | null;
  counts: BatchCounts;
  summary: BatchResultSummary | null;
}

/** 这一批是不是新开的（index 从 1 起） */
function startsNewBatch(event: UitestBatchProgress): boolean {
  return event.phase === "started" && event.index === 1;
}

/** 点了停止的标志沿用：没有进度（不该发生）或新的一批就是没点 */
function carriedStopping(
  progress: BatchProgressState | null,
  fresh: boolean,
): boolean {
  return fresh ? false : (progress?.stopping ?? false);
}

function onStarted(
  progress: BatchProgressState | null,
  counts: BatchCounts,
  event: UitestBatchProgress,
): BatchProgressStep {
  const fresh = startsNewBatch(event);
  return {
    progress: {
      index: event.index,
      total: event.total,
      caseId: event.caseId,
      phase: "started",
      stopping: carriedStopping(progress, fresh),
    },
    counts: fresh ? EMPTY_BATCH_COUNTS : counts,
    summary: null,
  };
}

/** finished 的 status 缺失（主进程不会这样发）按异常记：计数才对得上已跑完
 *  的个数 */
function countKeyOf(status: UitestBatchProgress["status"]): keyof BatchCounts {
  return status ?? "error";
}

function onFinished(
  progress: BatchProgressState | null,
  counts: BatchCounts,
  event: UitestBatchProgress,
): BatchProgressStep {
  const key = countKeyOf(event.status);
  return {
    progress: {
      index: event.index,
      total: event.total,
      caseId: event.caseId,
      phase: "finished",
      stopping: progress?.stopping ?? false,
    },
    counts: { ...counts, [key]: counts[key] + 1 },
    summary: null,
  };
}

/** 已经跑完的用例数：四种结局都是 finished 事件记下来的 */
function finishedCount(counts: BatchCounts): number {
  return counts.passed + counts.failed + counts.error + counts.skipped;
}

/** 没跑完的记 skipped：total 减已 finished 的个数（不看 done 的 index） */
function notRunCount(counts: BatchCounts, total: number): number {
  return Math.max(total - finishedCount(counts), 0);
}

function onDone(
  counts: BatchCounts,
  event: UitestBatchProgress,
): BatchProgressStep {
  return {
    progress: null,
    counts,
    summary: {
      total: event.total,
      ...counts,
      skipped: counts.skipped + notRunCount(counts, event.total),
      cancelled: event.cancelled === true,
    },
  };
}

/** 一个进度事件之后的下一个状态（纯函数，不改入参） */
export function reduceBatchProgress(
  progress: BatchProgressState | null,
  counts: BatchCounts,
  event: UitestBatchProgress,
): BatchProgressStep {
  if (event.phase === "started") return onStarted(progress, counts, event);
  if (event.phase === "finished") return onFinished(progress, counts, event);
  return onDone(counts, event);
}

/** 一批结束的结果文案：总数与三个计数；没跑完的（skipped > 0，即被停止时
 *  跳过的那些）追加在后面——「3 个用例运行完：1 个通过」会读成 3 个都跑了 */
function resultMessage(summary: BatchResultSummary, t: TFunction): string {
  const head = t("uitest:batch.result", {
    total: summary.total,
    passed: summary.passed,
    failed: summary.failed,
    error: summary.error,
  });
  if (summary.skipped === 0) return head;
  return head + t("uitest:batch.resultSkipped", { skipped: summary.skipped });
}

/** 一批结束的结果提示：被停止 → toast.warning（停止了不算成功完成，哪怕跑
 *  完的都通过、或里面有失败）；没被停止时有失败或异常 toast.error，否则
 *  toast.success */
export function notifyBatchResult(
  summary: BatchResultSummary,
  t: TFunction,
): void {
  const message = resultMessage(summary, t);
  if (summary.cancelled) {
    toast.warning(message);
  } else if (summary.failed + summary.error > 0) {
    toast.error(message);
  } else {
    toast.success(message);
  }
}

interface BatchRunState {
  /** 当前批量跑到哪儿了；null = 没有批量在跑 */
  progress: BatchProgressState | null;
  /** 最近一批结束的结果摘要；null = 还没有，或新的一批已经开始 */
  result: BatchResultSummary | null;
  counts: BatchCounts;
  /** 收到一条进度事件：落 state，返回这批的摘要（done 之前一律 null） */
  onBatchProgress: (event: UitestBatchProgress) => BatchResultSummary | null;
  /** 点了「停止」：跑完手里这个再停（主进程的 runManyCancel 负责真的停） */
  markStopping: () => void;
  /** 「停止」没记到主进程（runManyCancel 报错 / 主进程已无批量）：把 stopping
   *  拨回去，按钮回到「停止」可重试；没有进度时什么都不做 */
  resetStopping: () => void;
  clearResult: () => void;
}

export const useBatchRunStore = create<BatchRunState>((set, get) => ({
  progress: null,
  result: null,
  counts: EMPTY_BATCH_COUNTS,
  onBatchProgress: (event) => {
    const next = reduceBatchProgress(get().progress, get().counts, event);
    set({
      progress: next.progress,
      counts: next.counts,
      // 新的一批开始：上一批的结果摘要一并作废
      result: next.summary ?? (startsNewBatch(event) ? null : get().result),
    });
    return next.summary;
  },
  markStopping: () =>
    set((state) =>
      state.progress === null || state.progress.stopping
        ? state
        : { progress: { ...state.progress, stopping: true } },
    ),
  resetStopping: () =>
    set((state) =>
      state.progress === null || !state.progress.stopping
        ? state
        : { progress: { ...state.progress, stopping: false } },
    ),
  clearResult: () => set({ result: null }),
}));

/** 主进程广播批量进度的事件名（uitest-ipc.ts 的 sendScreencastFrame 面） */
const BATCH_PROGRESS_EVENT = "uitest:batchProgress";

/** 模块加载时订阅一次；window.ipcRenderer 不存在或没有 on 就跳过 */
function subscribeBatchProgress(): void {
  const ipc = typeof window === "undefined" ? undefined : window.ipcRenderer;
  if (ipc === undefined || typeof ipc.on !== "function") return;
  ipc.on(BATCH_PROGRESS_EVENT, (_event, payload: unknown) => {
    const summary = useBatchRunStore
      .getState()
      .onBatchProgress(payload as UitestBatchProgress);
    if (summary !== null) notifyBatchResult(summary, i18n.t);
  });
}
subscribeBatchProgress();
