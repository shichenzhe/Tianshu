/** 流中止竞速助手（HK 批 2 Task 6 修复轮：自 tool-gate.ts 抽出，结算值等价；
 *  已中止早退路径吞没迟到的 reject（R44′）） */
import { describe, expect, it, vi } from "vitest";
import {
  abortedToolOutcome,
  raceWithAbort,
  TOOL_ABORTED_OUTPUT,
} from "../../electron/domains/ai/agent/abort-race";

describe("raceWithAbort", () => {
  it("无信号：原样透传", async () => {
    expect(
      await raceWithAbort(Promise.resolve("a"), undefined, () => "b"),
    ).toBe("a");
  });

  it("信号先到：resolve onAbort 的结果（只触发一次）", async () => {
    const controller = new AbortController();
    const onAbort = vi.fn(() => "aborted");
    const pending = raceWithAbort(
      new Promise<string>(() => undefined),
      controller.signal,
      onAbort,
    );
    controller.abort();
    expect(await pending).toBe("aborted");
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it("promise 先到：监听已摘除，之后的 abort 不再触发 onAbort", async () => {
    const controller = new AbortController();
    const onAbort = vi.fn(() => "aborted");
    expect(
      await raceWithAbort(Promise.resolve("ok"), controller.signal, onAbort),
    ).toBe("ok");
    controller.abort();
    expect(onAbort).not.toHaveBeenCalled();
  });

  it("已中止的信号：立即 onAbort；底层 promise 之后 reject 不外泄", async () => {
    const controller = new AbortController();
    controller.abort();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(
        await raceWithAbort(
          Promise.reject(new Error("late")),
          controller.signal,
          () => "aborted",
        ),
      ).toBe("aborted");
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("abortedToolOutcome", () => {
  it("finalStates 落 error、回喂「已中断」error: true；无 finalStates 也可用", () => {
    const finalStates = new Map<string, "error">();
    expect(abortedToolOutcome("c1", finalStates)).toEqual({
      text: TOOL_ABORTED_OUTPUT,
      error: true,
    });
    expect(finalStates.get("c1")).toBe("error");
    expect(abortedToolOutcome("c2", undefined)).toEqual({
      text: "已中断",
      error: true,
    });
  });
});
