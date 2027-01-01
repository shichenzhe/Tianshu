// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";

const listeners = vi.hoisted(
  () => new Map<string, Set<(event: unknown, payload?: unknown) => void>>(),
);

vi.mock("@/lib/ipc", () => ({
  on: (
    channel: string,
    listener: (event: unknown, payload?: unknown) => void,
  ) => {
    const channelListeners = listeners.get(channel) ?? new Set();
    channelListeners.add(listener);
    listeners.set(channel, channelListeners);
    return () => channelListeners.delete(listener);
  },
}));

import {
  registerQueryInvalidation,
  subscribeStepFinishedInvalidation,
} from "../../src-react/lib/query-invalidate-events";
import { AUTOMATION_CHANGED_EVENT } from "../../src-react/domains/ai/automation/api/automation.api";
import { SESSION_CHANGED_EVENT } from "../../src-react/domains/ai/api/session.api";
import { GRAPH_CHANGED_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import {
  LOCAL_HOST_CAPS,
  useHostStore,
} from "../../src-react/domains/ai/host-routing/host.store";

const RUN_SESSION_KEYS = [
  ["automation", "runGroups"],
  ["automation", "run", 9],
  ["automation", "runSessionRuns", "graph", 3, 1],
  ["sessions", "all"],
] as const;

function emit(channel: string, payload?: unknown): void {
  for (const listener of listeners.get(channel) ?? []) {
    listener({}, payload);
  }
}

function seedRunSessionQueries(client: QueryClient): void {
  for (const key of RUN_SESSION_KEYS) {
    client.setQueryData([...key], { stale: false });
  }
}

function expectRunSessionQueriesInvalidated(client: QueryClient): void {
  for (const key of RUN_SESSION_KEYS) {
    expect(client.getQueryState([...key])?.isInvalidated).toBe(true);
  }
}

describe("registerQueryInvalidation run sessions", () => {
  beforeEach(() => {
    listeners.clear();
    useHostStore.setState({
      activeHost: { kind: "local" },
      caps: LOCAL_HOST_CAPS,
    });
  });

  it("本地 automation/session 与远程三类事件都失效分组、run 详情和会话", () => {
    const client = new QueryClient();
    registerQueryInvalidation(client);

    seedRunSessionQueries(client);
    emit(AUTOMATION_CHANGED_EVENT);
    expectRunSessionQueriesInvalidated(client);

    seedRunSessionQueries(client);
    emit(SESSION_CHANGED_EVENT);
    expectRunSessionQueriesInvalidated(client);

    useHostStore.setState({
      activeHost: { kind: "remote", connId: "conn-1" },
      caps: LOCAL_HOST_CAPS,
    });
    for (const type of [
      "automation.changed",
      "graph.run.updated",
      "session.updated",
    ]) {
      seedRunSessionQueries(client);
      emit("server:event:conn-1", { type, payload: {} });
      expectRunSessionQueriesInvalidated(client);
    }
  });

  it("本地 graph.changed 同时失效运行分组、run 详情和会话", () => {
    const client = new QueryClient();
    registerQueryInvalidation(client);
    seedRunSessionQueries(client);

    emit(GRAPH_CHANGED_EVENT);

    expectRunSessionQueriesInvalidated(client);
  });

  it("远程 graph.changed 同时失效运行分组、run 详情和会话", () => {
    const client = new QueryClient();
    registerQueryInvalidation(client);
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "conn-1" },
      caps: LOCAL_HOST_CAPS,
    });
    seedRunSessionQueries(client);

    emit("server:event:conn-1", { type: "graph.changed", payload: {} });

    expectRunSessionQueriesInvalidated(client);
  });
});

describe("registerQueryInvalidation uitest 跨域失效（P2-5）", () => {
  beforeEach(() => {
    listeners.clear();
    useHostStore.setState({
      activeHost: { kind: "local" },
      caps: LOCAL_HOST_CAPS,
    });
  });

  it("uitest:runFinished → 前缀失效 uitest 全子键（payload 不区分 caseId）", () => {
    const client = new QueryClient();
    registerQueryInvalidation(client);
    // 前缀失效覆盖面：列表/详情/lastRun/runs/团队缓存等 ["uitest", ...] 子键
    const uitestKeys = [
      ["uitest"],
      ["uitest", "cases", 7],
      ["uitest", "lastRun", 1],
      ["uitest", "runs", 1, {}],
      ["uitest", "centralCases", "c1"],
    ] as const;
    for (const key of uitestKeys) {
      client.setQueryData([...key], { stale: false });
    }

    emit("uitest:runFinished", {
      runId: 99,
      caseId: 1,
      status: "passed",
    });

    for (const key of uitestKeys) {
      expect(client.getQueryState([...key])?.isInvalidated).toBe(true);
    }
  });

  it("uitest:runStarted → 只失效 runStats 与 runs 两个前缀，不动 cases（DR68）", () => {
    const client = new QueryClient();
    registerQueryInvalidation(client);
    const keys = [
      ["uitest", "runStats", 7],
      ["uitest", "runs", 1, {}],
      ["uitest", "cases", 7],
    ] as const;
    for (const key of keys) client.setQueryData([...key], { stale: false });

    emit("uitest:runStarted", { runId: 99, caseId: 1 });

    expect(client.getQueryState(["uitest", "runStats", 7])?.isInvalidated).toBe(
      true,
    );
    expect(client.getQueryState(["uitest", "runs", 1, {}])?.isInvalidated).toBe(
      true,
    );
    expect(client.getQueryState(["uitest", "cases", 7])?.isInvalidated).toBe(
      false,
    );
  });
});

/** 盯住 client.invalidateQueries 的调用（照常执行——失效是真的做了） */
const spyInvalidate = (client: QueryClient) =>
  vi.spyOn(client, "invalidateQueries");

/** invalidateQueries 收到的查询键（按调用序；没给键的是 undefined） */
const invalidatedKeys = (
  invalidate: ReturnType<typeof spyInvalidate>,
): Array<readonly unknown[] | undefined> =>
  invalidate.mock.calls.map(([filters]) => filters?.queryKey);

describe("registerQueryInvalidation uitest 逐步结果（DR 批3 Task 14；DR30 / DR33，裁定 B3-1）", () => {
  beforeEach(() => {
    listeners.clear();
    useHostStore.setState({
      activeHost: { kind: "local" },
      caps: LOCAL_HOST_CAPS,
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uitest:stepFinished → 推进 150ms 后失效那一个运行键 ["uitest","run",runId]，没有别的键；到点之前不失效', () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    registerQueryInvalidation(client);
    client.setQueryData(["uitest", "run", 42], { stale: false });
    client.setQueryData(["uitest", "cases", 9], { stale: false });

    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    // 合并窗口内还没到点：不失效
    vi.advanceTimersByTime(149);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidatedKeys(invalidate)).toEqual([["uitest", "run", 42]]);
    expect(client.getQueryState(["uitest", "run", 42])?.isInvalidated).toBe(
      true,
    );
    // caseId 不参与失效：用例键不动
    expect(client.getQueryState(["uitest", "cases", 9])?.isInvalidated).toBe(
      false,
    );
  });

  it("合并：同一个窗口里同一个 runId 连发三条只失效一次；两个不同的 runId 各失效一次；窗口过后再来的重新计时", () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    registerQueryInvalidation(client);

    // 跳过补标的步一口气发几十条：同一个窗口只打断一次重取
    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    vi.advanceTimersByTime(150);
    expect(invalidatedKeys(invalidate)).toEqual([["uitest", "run", 42]]);

    // 两个不同的 runId 各一次（同一个 runId 的重复仍只算一次）
    emit("uitest:stepFinished", { runId: 7, caseId: 9 });
    emit("uitest:stepFinished", { runId: 8, caseId: 9 });
    emit("uitest:stepFinished", { runId: 7, caseId: 9 });
    vi.advanceTimersByTime(150);
    expect(invalidatedKeys(invalidate).slice(1)).toEqual([
      ["uitest", "run", 7],
      ["uitest", "run", 8],
    ]);

    // 窗口过后再来：重新计时、再失效一次
    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    vi.advanceTimersByTime(150);
    expect(invalidatedKeys(invalidate).slice(3)).toEqual([
      ["uitest", "run", 42],
    ]);
    expect(invalidate).toHaveBeenCalledTimes(4);
  });

  // 终审修复波 R-16（B Minor 2）：窗口从第一条起算、不随后来的条目顺延——长串
  // 连发时最多每 150ms 打断一次重取。顺延语义下 t=150 这一刻应为 0 次（要等到
  // t=250）
  it("窗口不顺延（R-16）：t=0 发一条、t=100 再发一条 → t=150 已失效 1 次，之后不再失效", () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    registerQueryInvalidation(client);

    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    vi.advanceTimersByTime(100);
    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    vi.advanceTimersByTime(50);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidatedKeys(invalidate)).toEqual([["uitest", "run", 42]]);
    // t=100 那条已随 t=150 那一拍一起失效：再过 100ms（t=250）也没有第二次
    vi.advanceTimersByTime(100);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("坏载荷：runId 不是数字（缺 / 字符串 / 载荷不是对象）→ 不排定时器、不失效", () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    registerQueryInvalidation(client);

    emit("uitest:stepFinished", { caseId: 9 });
    emit("uitest:stepFinished", { runId: "42", caseId: 9 });
    emit("uitest:stepFinished", null);
    emit("uitest:stepFinished");
    vi.advanceTimersByTime(1000);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("退订：没到点的定时器与待失效的集合一并清掉——退订后到点不失效，再发也收不到", () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    const dispose = subscribeStepFinishedInvalidation(client);

    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    dispose();
    vi.advanceTimersByTime(150);
    expect(invalidate).not.toHaveBeenCalled();

    // 监听已移除：再发也收不到
    emit("uitest:stepFinished", { runId: 42, caseId: 9 });
    vi.advanceTimersByTime(150);
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("registerQueryInvalidation uitest 视觉复核完成（AI 判定批 2，AJ16；Task 3 遗留的订阅专属测试，Task 4 补）", () => {
  beforeEach(() => {
    listeners.clear();
    useHostStore.setState({
      activeHost: { kind: "local" },
      caps: LOCAL_HOST_CAPS,
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uitest:reviewUpdated → 推进 150ms 后失效那一个运行键 ["uitest","run",runId]，没有别的键；到点之前不失效（与 stepFinished 共用的合并窗单份）', () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    registerQueryInvalidation(client);
    client.setQueryData(["uitest", "run", 42], { stale: false });
    client.setQueryData(["uitest", "cases", 9], { stale: false });

    emit("uitest:reviewUpdated", { runId: 42, caseId: 9 });
    // 合并窗口内还没到点：不失效
    vi.advanceTimersByTime(149);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidatedKeys(invalidate)).toEqual([["uitest", "run", 42]]);
    expect(client.getQueryState(["uitest", "run", 42])?.isInvalidated).toBe(
      true,
    );
    // caseId 不参与失效：用例键不动
    expect(client.getQueryState(["uitest", "cases", 9])?.isInvalidated).toBe(
      false,
    );
  });

  it("坏载荷：runId 不是数字（缺 / 字符串 / 载荷不是对象）→ 不排定时器、不失效", () => {
    const client = new QueryClient();
    const invalidate = spyInvalidate(client);
    registerQueryInvalidation(client);

    emit("uitest:reviewUpdated", { caseId: 9 });
    emit("uitest:reviewUpdated", { runId: "42", caseId: 9 });
    emit("uitest:reviewUpdated", null);
    emit("uitest:reviewUpdated");
    vi.advanceTimersByTime(1000);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
