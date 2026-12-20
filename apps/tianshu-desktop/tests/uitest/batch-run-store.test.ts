// @vitest-environment jsdom
/**
 * 批量运行 store（DR 批1 Task 14，规格 2026-12-19 DR23、DR69）：
 * - reduceBatchProgress（纯函数）：started 设当前用例；finished 累计状态计数；
 *   done 清进度并给出结果摘要——没跑完的记 skipped，按 total 减已 finished
 *   的个数算（done 的 index 恒等于 total，不能当进度用）；index=1 的 started
 *   是新的一批，计数从头算、stopping 复位
 * - useBatchRunStore：onBatchProgress 落 state 并返回摘要；markStopping 只改
 *   标志（stopping 带进后面的事件）；resetStopping 把它拨回去（「停止」没记到
 *   主进程时调）；clearResult 清摘要
 * - notifyBatchResult：被停止 → toast.warning（不算成功完成）；否则有失败或
 *   异常 toast.error，其余 toast.success；文案带总数与三个计数，没跑完的
 *   （skipped > 0）追加「，其余 N 个未运行」
 * - 模块加载时订阅一次 uitest:batchProgress：window.ipcRenderer 不存在或
 *   没有 on 就跳过（本文件顶层 import 时 jsdom 里没有它——不抛即是覆盖）；
 *   订阅后事件到达 → 更新 store，done 弹结果提示
 * mock：sonner；真实 i18n（zh-CN）据文案断言。订阅在模块顶层、只在加载时
 * 发生一次，订阅用例经 vi.resetModules + 动态 import 重新加载模块。
 */
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import i18n from "../../src-react/i18n";
import type { UitestBatchProgress } from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import {
  EMPTY_BATCH_COUNTS,
  notifyBatchResult,
  reduceBatchProgress,
  useBatchRunStore,
  type BatchResultSummary,
} from "../../src-react/domains/ai/uitest/store/batch-run.store";

const STORE_PATH = "../../src-react/domains/ai/uitest/store/batch-run.store";

beforeEach(() => {
  useBatchRunStore.setState({
    progress: null,
    result: null,
    counts: EMPTY_BATCH_COUNTS,
  });
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
});

describe("reduceBatchProgress（纯函数）", () => {
  it("started 设当前用例；finished 累计状态计数；done 清进度并给出结果摘要（未跑完的记 skipped）", () => {
    const s1 = reduceBatchProgress(null, EMPTY_BATCH_COUNTS, {
      phase: "started",
      index: 1,
      total: 3,
      caseId: 10,
    });
    expect(s1).toEqual({
      progress: {
        index: 1,
        total: 3,
        caseId: 10,
        phase: "started",
        stopping: false,
      },
      counts: EMPTY_BATCH_COUNTS,
      summary: null,
    });
    const s2 = reduceBatchProgress(s1.progress, s1.counts, {
      phase: "finished",
      index: 1,
      total: 3,
      caseId: 10,
      status: "passed",
    });
    expect(s2.counts).toEqual({ passed: 1, failed: 0, error: 0, skipped: 0 });
    const s3 = reduceBatchProgress(s2.progress, s2.counts, {
      phase: "finished",
      index: 2,
      total: 3,
      caseId: 11,
      status: "error",
    });
    const s4 = reduceBatchProgress(s3.progress, s3.counts, {
      phase: "done",
      index: 3,
      total: 3,
      cancelled: true,
    });
    expect(s4).toEqual({
      progress: null,
      counts: { passed: 1, failed: 0, error: 1, skipped: 0 },
      summary: {
        total: 3,
        passed: 1,
        failed: 0,
        error: 1,
        skipped: 1,
        cancelled: true,
      },
    });
  });

  it("finished 的四种结局各记各的；finished 不改进度条所指的用例，只把 phase 置为 finished", () => {
    let state = reduceBatchProgress(null, EMPTY_BATCH_COUNTS, {
      phase: "started",
      index: 1,
      total: 4,
      caseId: 10,
    });
    state = reduceBatchProgress(state.progress, state.counts, {
      phase: "finished",
      index: 1,
      total: 4,
      caseId: 10,
      status: "failed",
    });
    expect(state.progress).toEqual({
      index: 1,
      total: 4,
      caseId: 10,
      phase: "finished",
      stopping: false,
    });
    state = reduceBatchProgress(state.progress, state.counts, {
      phase: "finished",
      index: 2,
      total: 4,
      caseId: 11,
      status: "passed",
    });
    state = reduceBatchProgress(state.progress, state.counts, {
      phase: "finished",
      index: 3,
      total: 4,
      caseId: 12,
      status: "skipped",
    });
    expect(state.counts).toEqual({
      passed: 1,
      failed: 1,
      error: 0,
      skipped: 1,
    });
  });

  it("不取消、全部跑完的 done：skipped 为 0、cancelled 为 false", () => {
    const counts = { passed: 2, failed: 0, error: 0, skipped: 0 };
    const done = reduceBatchProgress(
      { index: 2, total: 2, caseId: 11, phase: "finished", stopping: false },
      counts,
      { phase: "done", index: 2, total: 2, cancelled: false },
    );
    expect(done).toEqual({
      progress: null,
      counts,
      summary: {
        total: 2,
        passed: 2,
        failed: 0,
        error: 0,
        skipped: 0,
        cancelled: false,
      },
    });
  });

  it("进度与 skipped 都数 finished，不读 done 的 index：第 1 个之后被停，done 的 index 等于 total，余下两个都记 skipped", () => {
    let state = reduceBatchProgress(null, EMPTY_BATCH_COUNTS, {
      phase: "started",
      index: 1,
      total: 3,
      caseId: 10,
    });
    state = reduceBatchProgress(state.progress, state.counts, {
      phase: "finished",
      index: 1,
      total: 3,
      caseId: 10,
      status: "passed",
    });
    state = reduceBatchProgress(state.progress, state.counts, {
      phase: "done",
      index: 3,
      total: 3,
      cancelled: true,
    });
    expect(state.summary).toEqual({
      total: 3,
      passed: 1,
      failed: 0,
      error: 0,
      skipped: 2,
      cancelled: true,
    });
    expect(state.progress).toBeNull();
  });

  it("一批结束后再来 index=1 的 started：计数从头算、stopping 复位；后面几个用例的 started 沿用计数与 stopping", () => {
    const stale = { passed: 5, failed: 5, error: 0, skipped: 0 };
    const s1 = reduceBatchProgress(
      { index: 2, total: 2, caseId: 9, phase: "finished", stopping: true },
      stale,
      { phase: "started", index: 1, total: 2, caseId: 20 },
    );
    expect(s1).toEqual({
      progress: {
        index: 1,
        total: 2,
        caseId: 20,
        phase: "started",
        stopping: false,
      },
      counts: EMPTY_BATCH_COUNTS,
      summary: null,
    });
    const s2 = reduceBatchProgress(
      { ...s1.progress!, stopping: true },
      { passed: 1, failed: 0, error: 0, skipped: 0 },
      { phase: "started", index: 2, total: 2, caseId: 21 },
    );
    // 第 2 个用例的 started 不是新的一批：计数不清、点了停止的标志也还在
    expect(s2.counts).toEqual({ passed: 1, failed: 0, error: 0, skipped: 0 });
    expect(s2.progress?.stopping).toBe(true);
  });
});

describe("useBatchRunStore", () => {
  it("一批结束后再来 index=1 的 started：计数从头算", () => {
    useBatchRunStore.setState({
      progress: null,
      result: null,
      counts: { passed: 5, failed: 5, error: 0, skipped: 0 },
    });
    useBatchRunStore
      .getState()
      .onBatchProgress({ phase: "started", index: 1, total: 1, caseId: 1 });
    expect(useBatchRunStore.getState().counts).toEqual(EMPTY_BATCH_COUNTS);
  });

  it("markStopping 只改标志；clearResult 清结果摘要", () => {
    const counts = { passed: 1, failed: 0, error: 0, skipped: 0 };
    useBatchRunStore.setState({
      progress: {
        index: 2,
        total: 3,
        caseId: 11,
        phase: "started",
        stopping: false,
      },
      result: null,
      counts,
    });
    useBatchRunStore.getState().markStopping();
    expect(useBatchRunStore.getState().progress).toEqual({
      index: 2,
      total: 3,
      caseId: 11,
      phase: "started",
      stopping: true,
    });
    // 只改标志：计数原样
    expect(useBatchRunStore.getState().counts).toEqual(counts);
    useBatchRunStore.getState().onBatchProgress({
      phase: "done",
      index: 3,
      total: 3,
      cancelled: true,
    });
    expect(useBatchRunStore.getState().result).not.toBeNull();
    useBatchRunStore.getState().clearResult();
    expect(useBatchRunStore.getState().result).toBeNull();
    // 没有进度时点停止：不凭空造出进度
    useBatchRunStore.getState().markStopping();
    expect(useBatchRunStore.getState().progress).toBeNull();
  });

  it("resetStopping 把标志拨回去（runManyCancel 没记到主进程时调）；已是 false 或没有进度时原样", () => {
    const progress = {
      index: 2,
      total: 3,
      caseId: 11,
      phase: "started" as const,
      stopping: true,
    };
    useBatchRunStore.setState({
      progress,
      result: null,
      counts: EMPTY_BATCH_COUNTS,
    });
    useBatchRunStore.getState().resetStopping();
    expect(useBatchRunStore.getState().progress).toEqual({
      ...progress,
      stopping: false,
    });
    // 已经没在停：原样返回（不换新对象，订阅方不多渲染一遍）
    const settled = useBatchRunStore.getState().progress;
    useBatchRunStore.getState().resetStopping();
    expect(useBatchRunStore.getState().progress).toBe(settled);
    useBatchRunStore.setState({ progress: null });
    useBatchRunStore.getState().resetStopping();
    expect(useBatchRunStore.getState().progress).toBeNull();
  });

  it("onBatchProgress：done 之前返回 null，done 返回摘要并落 result；新的一批开始时上一批的摘要作废", () => {
    const started = useBatchRunStore
      .getState()
      .onBatchProgress({ phase: "started", index: 1, total: 1, caseId: 1 });
    expect(started).toBeNull();
    const finished = useBatchRunStore.getState().onBatchProgress({
      phase: "finished",
      index: 1,
      total: 1,
      caseId: 1,
      runId: 5,
      status: "passed",
    });
    expect(finished).toBeNull();
    expect(useBatchRunStore.getState().progress).toEqual({
      index: 1,
      total: 1,
      caseId: 1,
      phase: "finished",
      stopping: false,
    });
    const done = useBatchRunStore.getState().onBatchProgress({
      phase: "done",
      index: 1,
      total: 1,
      cancelled: false,
    });
    expect(done).toEqual({
      total: 1,
      passed: 1,
      failed: 0,
      error: 0,
      skipped: 0,
      cancelled: false,
    });
    expect(useBatchRunStore.getState().result).toEqual(done);
    expect(useBatchRunStore.getState().progress).toBeNull();
    useBatchRunStore
      .getState()
      .onBatchProgress({ phase: "started", index: 1, total: 2, caseId: 2 });
    expect(useBatchRunStore.getState().result).toBeNull();
  });
});

function summaryOf(partial: Partial<BatchResultSummary>): BatchResultSummary {
  return {
    total: 3,
    passed: 3,
    failed: 0,
    error: 0,
    skipped: 0,
    cancelled: false,
    ...partial,
  };
}

describe("notifyBatchResult", () => {
  const t: TFunction = i18n.t;

  it("全部通过：toast.success，文案带总数与三个计数", () => {
    notifyBatchResult(summaryOf({}), t);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(
      "3 个用例运行完：3 个通过、0 个失败、0 个异常",
    );
  });

  it("有失败或异常（没被停止）：toast.error", () => {
    notifyBatchResult(summaryOf({ passed: 1, failed: 1, error: 1 }), t);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      "3 个用例运行完：1 个通过、1 个失败、1 个异常",
    );
  });

  it("被停止且有没有跑完的：toast.warning，文案带「其余 N 个未运行」", () => {
    notifyBatchResult(summaryOf({ passed: 1, skipped: 2, cancelled: true }), t);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(
      "3 个用例运行完：1 个通过、0 个失败、0 个异常，其余 2 个未运行",
    );
  });

  it("被停止但全部跑完（skipped 为 0）：toast.warning，不带未运行那段", () => {
    notifyBatchResult(summaryOf({ cancelled: true }), t);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(
      "3 个用例运行完：3 个通过、0 个失败、0 个异常",
    );
  });

  it("被停止且有失败：仍是 toast.warning（停止了不算成功完成），失败数照带", () => {
    notifyBatchResult(
      summaryOf({ passed: 1, failed: 1, skipped: 1, cancelled: true }),
      t,
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(
      "3 个用例运行完：1 个通过、1 个失败、0 个异常，其余 1 个未运行",
    );
  });
});

describe("模块加载时的订阅", () => {
  type IpcListener = (event: unknown, ...args: unknown[]) => void;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("window.ipcRenderer 没有 on：加载时不订阅、不抛", async () => {
    vi.stubGlobal("ipcRenderer", { invoke: vi.fn() });
    vi.resetModules();
    const fresh = await import(STORE_PATH);
    expect(fresh.useBatchRunStore.getState().progress).toBeNull();
  });

  it("订阅一次 uitest:batchProgress；事件到达更新 store，done 弹结果提示", async () => {
    const on = vi.fn((_channel: string, _listener: IpcListener) => () => {});
    vi.stubGlobal("ipcRenderer", { on });
    vi.resetModules();
    const fresh = await import(STORE_PATH);
    // 订阅在模块加载时发生，只发生一次
    expect(on).toHaveBeenCalledTimes(1);
    expect(on.mock.calls[0]?.[0]).toBe("uitest:batchProgress");
    const listener = on.mock.calls[0]?.[1] as IpcListener;
    const emit = (payload: UitestBatchProgress) => listener({}, payload);

    emit({ phase: "started", index: 1, total: 2, caseId: 10 });
    emit({
      phase: "finished",
      index: 1,
      total: 2,
      caseId: 10,
      status: "passed",
    });
    emit({ phase: "started", index: 2, total: 2, caseId: 11 });
    expect(fresh.useBatchRunStore.getState().progress).toEqual({
      index: 2,
      total: 2,
      caseId: 11,
      phase: "started",
      stopping: false,
    });
    // 整批结束之前不弹提示
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    emit({
      phase: "finished",
      index: 2,
      total: 2,
      caseId: 11,
      status: "failed",
    });
    emit({ phase: "done", index: 2, total: 2, cancelled: false });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      "2 个用例运行完：1 个通过、1 个失败、0 个异常",
    );
    expect(fresh.useBatchRunStore.getState().progress).toBeNull();
  });
});
