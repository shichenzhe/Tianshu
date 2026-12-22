/**
 * goto 稳定窗压缩（goto-settle-compress.ts）的契约：只把执行核在 goto 步之后的那次
 * 稳定窗等待改成立即到期——别处时长恰好相同的定时器不动，其它时长与回调实参原样
 * 下传；关掉之后换回原样，中途装过伪造计时器也一样。
 * 断言只看「压缩之后传到底层计时器的延迟与回调实参」，不量墙上时钟。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GOTO_SETTLE_MS, runTestSteps } from "@tianshu/core";
import { compressGotoSettle, restoreGotoSettle } from "./goto-settle-compress";

/** 本文件加载时的真身（此时没有任何伪造计时器，也没有压缩） */
const realSetTimeout = globalThis.setTimeout;
const noop = (): void => {};

/** 底层计时器每次收到的延迟与回调实参 */
let calls: Array<{ delay: number; args: unknown[] }>;
/** 每条用例开头的 globalThis.setTimeout：一个记录器 */
let base: typeof globalThis.setTimeout;

beforeEach(() => {
  calls = [];
  base = ((
    handler: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) => {
    calls.push({ delay: delay ?? 0, args });
    // 照实记延迟，但最多 5 毫秒后就执行回调——回放要等定时器到期才走得下去，
    // 契约测试不必真等半秒
    return realSetTimeout(handler, Math.min(delay ?? 0, 5));
  }) as typeof globalThis.setTimeout;
  globalThis.setTimeout = base;
});

afterEach(() => {
  // 与两个消费文件的收尾同序：先卸伪造计时器，再关压缩
  vi.useRealTimers();
  restoreGotoSettle();
  globalThis.setTimeout = realSetTimeout;
});

const delays = () => calls.map((call) => call.delay);

/** 真跑一次只含一个 goto 步的回放——执行核稳定窗的唯一消费点 */
function runGoto(): Promise<unknown> {
  const driver = { goto: async () => null };
  return runTestSteps(
    driver as never,
    [{ kind: "goto", url: "https://example.com/" }],
    { assertUrl: () => null } as never,
  );
}

describe("compressGotoSettle：回放类单测里把 goto 稳定窗压成立即到期", () => {
  it("goto 步之后的那次稳定窗等待，传到底层时延迟是 0", async () => {
    compressGotoSettle();
    await runGoto();
    expect(delays().at(-1)).toBe(0);
  });

  it("别处时长恰好也是稳定窗的定时器不压——比如步超时恰为 500 毫秒", () => {
    compressGotoSettle();
    setTimeout(noop, GOTO_SETTLE_MS);
    expect(delays()).toEqual([GOTO_SETTLE_MS]);
  });

  it("其它时长与回调实参原样下传——短的、长的、没传延迟的都不动", () => {
    compressGotoSettle();
    setTimeout(noop, 100, "附带的实参", 1);
    setTimeout(noop, 30_000);
    setTimeout(noop);
    expect(calls).toEqual([
      { delay: 100, args: ["附带的实参", 1] },
      { delay: 30_000, args: [] },
      { delay: 0, args: [] },
    ]);
  });

  it("关掉之后换回原样：稳定窗不再被压", async () => {
    compressGotoSettle();
    restoreGotoSettle();
    expect(globalThis.setTimeout).toBe(base);
    await runGoto();
    expect(delays().at(-1)).toBe(GOTO_SETTLE_MS);
  });

  it("压缩期间用例装了伪造计时器：计时进伪造时钟，卸掉之后压缩还在", async () => {
    compressGotoSettle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setTimeout(noop, 30);
    expect(calls).toEqual([]);
    vi.useRealTimers();
    await runGoto();
    expect(delays().at(-1)).toBe(0);
  });

  it("开着的时候再开一次不叠层：关一次就回到原样", () => {
    compressGotoSettle();
    compressGotoSettle();
    restoreGotoSettle();
    expect(globalThis.setTimeout).toBe(base);
  });

  it("用例装了伪造计时器没卸：收尾先卸伪造计时器、再关压缩，也回到原样", () => {
    compressGotoSettle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.useRealTimers();
    restoreGotoSettle();
    expect(globalThis.setTimeout).toBe(base);
  });

  it("伪造计时器还装着就关压缩：不硬拆它；之后卸掉，留下的那一层已停用", async () => {
    compressGotoSettle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    restoreGotoSettle();
    expect(vi.isFakeTimers()).toBe(true);
    setTimeout(noop, 30);
    expect(calls).toEqual([]);
    vi.useRealTimers();
    await runGoto();
    expect(delays().at(-1)).toBe(GOTO_SETTLE_MS);
  });
});
