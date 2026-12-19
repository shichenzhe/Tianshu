// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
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

import { registerQueryInvalidation } from "../../src-react/lib/query-invalidate-events";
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
