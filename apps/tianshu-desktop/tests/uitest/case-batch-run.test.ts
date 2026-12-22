// DR 批1 Task 8（DR23/DR69）：批量运行的纯逻辑——按输入顺序逐个执行、每个
// 用例前后各一条事件、整批结束一条 done；单个用例抛错不拖累后面的；停止是
// 「跑完手里这个再停」；同一时间只允许一个批量。零 Electron 依赖，replay 与
// emit 都靠注入，这里只钉时序与状态机。
import { describe, expect, it } from "vitest";
import {
  cancelCaseBatch,
  isCaseBatchRunning,
  runCasesInBatch,
  type BatchProgressEvent,
  type BatchReplayResult,
} from "../../electron/domains/ai/uitest/case-batch-run";

const okRun = (id: number): BatchReplayResult => ({
  id,
  status: "passed",
  error: null,
});

describe("runCasesInBatch（DR 批1 Task 8）", () => {
  it("按输入顺序逐个执行；每个用例前后各发一条事件；结束发 done", async () => {
    const order: number[] = [];
    const events: BatchProgressEvent[] = [];
    const items = await runCasesInBatch(3, [1, 2], {
      replay: async (id) => {
        order.push(id);
        return id === 1
          ? okRun(10)
          : { id: 20, status: "failed", error: "断言失败" };
      },
      emit: (e) => events.push(e),
    });
    expect(order).toEqual([1, 2]);
    expect(items).toEqual([
      { caseId: 1, status: "passed" },
      { caseId: 2, status: "failed", error: "断言失败" },
    ]);
    expect(events).toEqual([
      { phase: "started", index: 1, total: 2, caseId: 1 },
      {
        phase: "finished",
        index: 1,
        total: 2,
        caseId: 1,
        runId: 10,
        status: "passed",
      },
      { phase: "started", index: 2, total: 2, caseId: 2 },
      {
        phase: "finished",
        index: 2,
        total: 2,
        caseId: 2,
        runId: 20,
        status: "failed",
      },
      { phase: "done", index: 2, total: 2, cancelled: false },
    ]);
  });

  it("某个用例抛错不影响后面的；结果里记 error 和原因", async () => {
    const items = await runCasesInBatch(3, [1, 2], {
      replay: async (id) => {
        if (id === 1) throw new Error("用例不存在或无权访问");
        return okRun(9);
      },
      emit: () => {},
    });
    expect(items).toEqual([
      { caseId: 1, status: "error", error: "用例不存在或无权访问" },
      { caseId: 2, status: "passed" },
    ]);
  });

  it("取消：跑完手里这个就停，余下的记 skipped，done 带 cancelled:true", async () => {
    const events: BatchProgressEvent[] = [];
    const items = await runCasesInBatch(3, [1, 2, 3], {
      replay: async () => {
        cancelCaseBatch();
        return okRun(9);
      },
      emit: (e) => events.push(e),
    });
    expect(items.map((i) => i.status)).toEqual([
      "passed",
      "skipped",
      "skipped",
    ]);
    expect(events.at(-1)).toEqual({
      phase: "done",
      index: 3,
      total: 3,
      cancelled: true,
    });
  });

  it("同一时间只允许一个批量；没有批量时取消返回 false", async () => {
    let release: () => void = () => {};
    const first = runCasesInBatch(3, [1, 2], {
      // 只有第一个用例挂起：放行后第二个立即返回（两个都挂起的话
      // release 只放行得了当前那一个，await first 会一直等下去）
      replay: (id) =>
        id === 1
          ? new Promise((resolve) => {
              release = () => resolve(okRun(9));
            })
          : Promise.resolve(okRun(9)),
      emit: () => {},
    });
    await expect(
      runCasesInBatch(3, [5], { replay: async () => okRun(1), emit: () => {} }),
    ).rejects.toThrow("已有批量运行在进行中");
    expect(isCaseBatchRunning()).toBe(true);
    release();
    await first;
    expect(isCaseBatchRunning()).toBe(false);
    expect(cancelCaseBatch()).toBe(false);
  });

  it("重复 id 去重保序", async () => {
    const seen: number[] = [];
    await runCasesInBatch(3, [1, 1, 2], {
      replay: async (id) => {
        seen.push(id);
        return okRun(9);
      },
      emit: () => {},
    });
    expect(seen).toEqual([1, 2]);
  });

  it("批量抛出（不会发生的中断）后槽位也释放", async () => {
    const emit = () => {
      throw new Error("boom");
    };
    await expect(
      runCasesInBatch(3, [1], { replay: async () => okRun(9), emit }),
    ).rejects.toThrow("boom");
    expect(isCaseBatchRunning()).toBe(false);
  });

  // —— 边界（自审补钉）———————————————————————————————————————————

  it("取消落在最后一个用例上：没有可跳过的，手里这个照常记结果，done 仍带 cancelled:true", async () => {
    const events: BatchProgressEvent[] = [];
    const items = await runCasesInBatch(3, [1], {
      replay: async () => {
        cancelCaseBatch();
        return okRun(9);
      },
      emit: (e) => events.push(e),
    });
    expect(items).toEqual([{ caseId: 1, status: "passed" }]);
    expect(events).toEqual([
      { phase: "started", index: 1, total: 1, caseId: 1 },
      {
        phase: "finished",
        index: 1,
        total: 1,
        caseId: 1,
        runId: 9,
        status: "passed",
      },
      { phase: "done", index: 1, total: 1, cancelled: true },
    ]);
  });

  it("started 之后才被停止：手里这个照跑、照发 finished，余下的连 started 都不发", async () => {
    const events: BatchProgressEvent[] = [];
    const seen: number[] = [];
    const items = await runCasesInBatch(3, [1, 2, 3], {
      replay: async (id) => {
        seen.push(id);
        return okRun(9);
      },
      emit: (e) => {
        events.push(e);
        if (e.phase === "started") cancelCaseBatch();
      },
    });
    expect(seen).toEqual([1]);
    expect(items.map((i) => i.status)).toEqual([
      "passed",
      "skipped",
      "skipped",
    ]);
    expect(events).toEqual([
      { phase: "started", index: 1, total: 3, caseId: 1 },
      {
        phase: "finished",
        index: 1,
        total: 3,
        caseId: 1,
        runId: 9,
        status: "passed",
      },
      { phase: "done", index: 3, total: 3, cancelled: true },
    ]);
  });

  it("停止只认当时在跑的那一批：上一批被停过，下一批仍从头照跑", async () => {
    await runCasesInBatch(3, [1, 2], {
      replay: async () => {
        cancelCaseBatch();
        return okRun(9);
      },
      emit: () => {},
    });
    const seen: number[] = [];
    const items = await runCasesInBatch(3, [1, 2], {
      replay: async (id) => {
        seen.push(id);
        return okRun(9);
      },
      emit: () => {},
    });
    expect(seen).toEqual([1, 2]);
    expect(items.map((i) => i.status)).toEqual(["passed", "passed"]);
  });

  it("replay 回 error 状态与抛错都记成 error：前者带 runId、文案取返回值；后者没有 runId、文案取异常消息", async () => {
    const events: BatchProgressEvent[] = [];
    const items = await runCasesInBatch(3, [1, 2, 3], {
      replay: async (id) => {
        if (id === 1) {
          return { id: 11, status: "error", error: "重放中断: launch timeout" };
        }
        if (id === 2) throw new Error("用例不存在或无权访问");
        return okRun(12);
      },
      emit: (e) => events.push(e),
    });
    expect(items).toEqual([
      { caseId: 1, status: "error", error: "重放中断: launch timeout" },
      { caseId: 2, status: "error", error: "用例不存在或无权访问" },
      { caseId: 3, status: "passed" },
    ]);
    // 通过的用例结果里不落 error 键（toEqual 放过 undefined 值，这里钉死键不存在）
    expect(items[2]).toStrictEqual({ caseId: 3, status: "passed" });
    expect(events[1]).toEqual({
      phase: "finished",
      index: 1,
      total: 3,
      caseId: 1,
      runId: 11,
      status: "error",
    });
    expect(events[3]).toEqual({
      phase: "finished",
      index: 2,
      total: 3,
      caseId: 2,
      status: "error",
    });
    expect(events[5]).toEqual({
      phase: "finished",
      index: 3,
      total: 3,
      caseId: 3,
      runId: 12,
      status: "passed",
    });
  });
});
