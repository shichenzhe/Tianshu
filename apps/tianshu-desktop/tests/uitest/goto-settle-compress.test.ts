/**
 * goto 稳定窗压缩（goto-settle-compress.ts）的契约：只把「时长等于 goto 稳定窗」的
 * 定时器改成立即到期，其它时长原样下传；关掉之后换回原样——中途装过伪造计时器
 * 也一样。断言只看「压缩之后传到底层计时器的延迟」，不量墙上时钟。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GOTO_SETTLE_MS } from "@tianshu/core";
import { compressGotoSettle, restoreGotoSettle } from "./goto-settle-compress";

/** 本文件加载时的真身（此时没有任何伪造计时器，也没有压缩） */
const realSetTimeout = globalThis.setTimeout;
const noop = (): void => {};

/** 底层计时器收到的延迟（没传延迟的记 0） */
let delays: number[];
/** 每条用例开头的 globalThis.setTimeout：一个记延迟的记录器 */
let base: typeof globalThis.setTimeout;

beforeEach(() => {
  delays = [];
  base = ((handler: (...args: unknown[]) => void, delay?: number) => {
    delays.push(delay ?? 0);
    return realSetTimeout(noop, 0);
  }) as typeof globalThis.setTimeout;
  globalThis.setTimeout = base;
});

afterEach(() => {
  // 与两个消费文件的收尾同序：先卸伪造计时器，再关压缩
  vi.useRealTimers();
  restoreGotoSettle();
  globalThis.setTimeout = realSetTimeout;
});

describe("compressGotoSettle：回放类单测里把 goto 稳定窗压成立即到期", () => {
  it("时长等于 goto 稳定窗的定时器，传到底层时延迟是 0", () => {
    compressGotoSettle();
    setTimeout(noop, GOTO_SETTLE_MS);
    expect(delays).toEqual([0]);
  });

  it("其它时长原样下传——短的、长的、没传延迟的都不动", () => {
    compressGotoSettle();
    setTimeout(noop, 100);
    setTimeout(noop, 30_000);
    setTimeout(noop);
    expect(delays).toEqual([100, 30_000, 0]);
  });

  it("关掉之后换回原样：稳定窗的时长不再被压", () => {
    compressGotoSettle();
    restoreGotoSettle();
    expect(globalThis.setTimeout).toBe(base);
    setTimeout(noop, GOTO_SETTLE_MS);
    expect(delays).toEqual([GOTO_SETTLE_MS]);
  });

  it("压缩期间用例装了伪造计时器：计时进伪造时钟，卸掉之后压缩还在", () => {
    compressGotoSettle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setTimeout(noop, GOTO_SETTLE_MS);
    expect(delays).toEqual([]);
    vi.useRealTimers();
    setTimeout(noop, GOTO_SETTLE_MS);
    expect(delays).toEqual([0]);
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

  it("伪造计时器还装着就关压缩：不硬拆它；之后卸掉，留下的那一层已停用", () => {
    compressGotoSettle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    restoreGotoSettle();
    expect(vi.isFakeTimers()).toBe(true);
    setTimeout(noop, 30);
    expect(delays).toEqual([]);
    vi.useRealTimers();
    setTimeout(noop, GOTO_SETTLE_MS);
    expect(delays).toEqual([GOTO_SETTLE_MS]);
  });
});
