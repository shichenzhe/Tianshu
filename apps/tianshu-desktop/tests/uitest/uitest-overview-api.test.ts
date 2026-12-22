// @vitest-environment jsdom
/**
 * UitestOverviewApi 封装层直测（DR 批4 Task 6，规格 DR66 / DR78）：经
 * window.ipcRenderer.invoke 的桩直接驱动封装层（装配照 uitest-api-runs.test）。
 * - 通道名与入参：invoke 的实参是 ("uitest:overview", { workspaceId, days })，末尾
 *   一个是 lib/ipc 的 invoke 统一追加的登录 token（未登录缺省空串）。
 * - 日期归一：窗口三个时刻（from / to / prevFrom）与「需要关注」每行的 lastRunAt
 *   过 wire-date 的 iso()——Date 实例与字符串两种线上形状都归一成 ISO 字符串，
 *   null 保持 null。
 * - 其余字段原样透传：days、活动面的计数与两个数组、健康面的四个计数与行上
 *   的其余列一个不少、一个不改（toStrictEqual：也不许多出 undefined 键）。
 * - 通道失败原样上抛（不吞、不改写）。
 * invoke 桩照 batch-run-store.test 的写法（vi.stubGlobal("ipcRenderer", …)——
 * jsdom 环境下 window 就是全局对象）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UitestOverviewApi,
  type UitestOverview,
} from "../../src-react/domains/ai/uitest/api/uitest-overview.api";
import type { WireDate } from "../../src-react/domains/ai/uitest/api/wire-date";

const invokeMock = vi.fn();

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal("ipcRenderer", { invoke: invokeMock });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 与主进程单测同一份口径的「现在」：2026-12-22 10:30（本地时间）；窗口是近 7 天 */
const NOW = new Date(2026, 11, 22, 10, 30);
const FROM = new Date(2026, 11, 16);
const PREV_FROM = new Date(2026, 11, 9);
const LAST_RUN_AT = new Date("2026-12-22T02:00:00.000Z");

/** 线上形状：窗口三个时刻与每行的 lastRunAt 可能是 Date 实例（结构化克隆）
 *  也可能是字符串（JSON 中转）——与封装层私有的 OverviewWire 同形 */
type OverviewWire = Omit<
  UitestOverview,
  "from" | "to" | "prevFrom" | "health"
> & {
  from: WireDate;
  to: WireDate;
  prevFrom: WireDate;
  health: Omit<UitestOverview["health"], "attention"> & {
    attention: Array<
      Omit<UitestOverview["health"]["attention"][number], "lastRunAt"> & {
        lastRunAt: WireDate | null;
      }
    >;
  };
};

/** 通道回的整份概览（线上形状，日期列是 Date 实例）：数字与
 *  tests/uitest/overview-test-utils 的 makeOverview() 同值；「需要关注」两行，
 *  第一行有 lastRunAt、第二行是 null */
function wire(): OverviewWire {
  return {
    days: 7,
    from: FROM,
    to: NOW,
    prevFrom: PREV_FROM,
    activity: {
      runs: 5,
      prevRuns: 2,
      byTrigger: { replay: 2, ai: 1, heal: 1, schedule: 1 },
      passed: 3,
      failed: 2,
      error: 0,
      passRate: 0.6,
      prevPassRate: 0,
      daily: [
        { date: "2026-12-16", passed: 1, failed: 1, error: 0 },
        { date: "2026-12-17", passed: 1, failed: 0, error: 0 },
        { date: "2026-12-18", passed: 0, failed: 0, error: 0 },
        { date: "2026-12-19", passed: 0, failed: 0, error: 0 },
        { date: "2026-12-20", passed: 0, failed: 1, error: 0 },
        { date: "2026-12-21", passed: 0, failed: 0, error: 0 },
        { date: "2026-12-22", passed: 1, failed: 0, error: 0 },
      ],
      reasons: [
        { category: "selector", count: 1 },
        { category: "unknown", count: 1 },
      ],
    },
    health: {
      caseCount: 10,
      failing: 6,
      failingStreak3: 2,
      flaky: 1,
      attention: [
        {
          caseId: 10,
          name: "用例10",
          reason: "failing",
          streak: 3,
          failCount: null,
          priority: null,
          lastRunId: 1000,
          lastRunAt: LAST_RUN_AT,
          lastStatus: "failed",
        },
        {
          caseId: 6,
          name: "用例6",
          reason: "neverRun",
          streak: null,
          failCount: null,
          priority: 0,
          lastRunId: null,
          lastRunAt: null,
          lastStatus: null,
        },
      ],
    },
  };
}

/** wire() 归一之后该有的样子（日期列全是 ISO 字符串、null 不动） */
const EXPECTED: UitestOverview = {
  ...wire(),
  from: FROM.toISOString(),
  to: NOW.toISOString(),
  prevFrom: PREV_FROM.toISOString(),
  health: {
    ...wire().health,
    attention: wire().health.attention.map((row) =>
      row.lastRunAt === null
        ? { ...row, lastRunAt: null }
        : { ...row, lastRunAt: LAST_RUN_AT.toISOString() },
    ),
  },
};

/** 窗口三个时刻与通道回的 Date 实例 */
const WINDOW: ReadonlyArray<readonly ["from" | "to" | "prevFrom", Date]> = [
  ["from", FROM],
  ["to", NOW],
  ["prevFrom", PREV_FROM],
];

describe("UitestOverviewApi.overview（DR 批4 Task 6，DR66）", () => {
  it('invoke 的实参是 ("uitest:overview", { workspaceId, days })（末尾是 invoke 追加的 token）；只调一次', async () => {
    invokeMock.mockResolvedValue(wire());
    await UitestOverviewApi.overview(7, 30);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock.mock.calls[0]).toEqual([
      "uitest:overview",
      { workspaceId: 7, days: 30 },
      "",
    ]);
  });

  it("窗口三个时刻与行上的 lastRunAt 从 Date 实例归一成 ISO 字符串；null 保持 null", async () => {
    invokeMock.mockResolvedValue(wire());
    const out = await UitestOverviewApi.overview(7, 7);
    for (const [key, moment] of WINDOW) {
      expect(typeof out[key]).toBe("string");
      // 归一不挪时刻：同一瞬间的毫秒数，而且就是那个 ISO 字符串
      expect(new Date(out[key]).getTime()).toBe(moment.getTime());
      expect(out[key]).toBe(moment.toISOString());
    }
    expect(typeof out.health.attention[0].lastRunAt).toBe("string");
    expect(out.health.attention[0].lastRunAt).toBe(LAST_RUN_AT.toISOString());
    expect(out.health.attention[1].lastRunAt).toBeNull();
  });

  it("日期已经是字符串时原样归一（将来换序列化不用改）：与 Date 形状的返回值逐字段相同", async () => {
    invokeMock.mockResolvedValue(wire());
    const fromDates = await UitestOverviewApi.overview(7, 7);
    invokeMock.mockResolvedValue(EXPECTED);
    const fromStrings = await UitestOverviewApi.overview(7, 7);
    expect(fromStrings).toStrictEqual(fromDates);
  });

  it("其余字段原样透传：days、活动面的计数与两个数组、健康面的四个计数与行上的其余列", async () => {
    invokeMock.mockResolvedValue(wire());
    expect(await UitestOverviewApi.overview(7, 7)).toStrictEqual(EXPECTED);
  });

  it("通道失败原样上抛（不被封装层吞掉、不改写）", async () => {
    invokeMock.mockRejectedValue(new Error("库锁"));
    await expect(UitestOverviewApi.overview(7, 7)).rejects.toThrow("库锁");
  });
});
