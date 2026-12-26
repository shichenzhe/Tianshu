/**
 * 试运行的运行 id 通路（工作流列表第 2 批）：trackedRunId 的兑现 / 拒绝，以及「调用方
 * 不读返回值」时拒绝不会变成 unhandledRejection（run_workflow 工具的发射口不接
 * launchTestRun 的返回值）。
 */
import { describe, expect, it } from "vitest";
import { trackedRunId } from "../../electron/domains/ai/orchestration/graph-inflight";

/** 等 unhandledRejection 的派发时机过去（Node 在本轮微队列排空后派发） */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("trackedRunId", () => {
  it("执行核回调 onRunId 后兑现成那个 runId", async () => {
    const tracked = trackedRunId();
    tracked.resolve(42);
    await expect(tracked.promise).resolves.toBe(42);
  });

  it("运行行创建之前失败：以那个原因拒绝，接了它的调用方拿得到", async () => {
    const tracked = trackedRunId();
    const boom = new Error("db locked");
    tracked.reject(boom);
    await expect(tracked.promise).rejects.toBe(boom);
  });

  it("调用方不读返回值时，拒绝不变成 unhandledRejection", async () => {
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      trackedRunId().reject(new Error("db locked"));
      await tick();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(seen).toEqual([]);
  });
});
