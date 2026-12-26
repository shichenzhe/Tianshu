// @vitest-environment jsdom
/**
 * useGraphRunEvents（工作流列表第 2 批）：抽屉的节点事件订阅——本地订阅 orchestration:node-status
 * （只认本图、带 runId 的事件），远程订阅连接级 graph.run.updated 的 progress。桩的写法照
 * tests/ai/use-run-node-status.test.tsx：按 preload 契约注册的回调收 (event, payload) 两参。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

const listeners = new Map<string, (e: unknown, p: unknown) => void>();
vi.stubGlobal("ipcRenderer", {
  on: (channel: string, cb: (e: unknown, p: unknown) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
});
const remoteGraphApi = vi.hoisted(() => ({ onRemoteGraphEvent: vi.fn() }));
vi.mock("../../src-react/domains/ai/server/api/graph.api", () => ({
  onRemoteGraphEvent: remoteGraphApi.onRemoteGraphEvent,
}));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    NODE_STATUS_EVENT: "orchestration:node-status",
    GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
  }),
);

import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { NODE_STATUS_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useGraphRunEvents } from "../../src-react/domains/ai/orchestration/hooks/use-graph-run-events";

function emit(payload: unknown) {
  listeners.get(NODE_STATUS_EVENT)?.(undefined, payload);
}

const remoteEvent = {
  type: "graph.run.updated",
  payload: {
    runId: 9,
    graphId: 7,
    state: "running",
    progress: { nodeId: "a", nodeStatus: "running" },
  },
};

beforeEach(() => {
  listeners.clear();
  remoteGraphApi.onRemoteGraphEvent.mockReset();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("useGraphRunEvents", () => {
  it("本地：本图、带 runId 的事件转给回调；别的图、不带 runId 的忽略；卸载时退订", () => {
    const onNode = vi.fn();
    const { unmount } = renderHook(() => useGraphRunEvents(7, onNode));
    act(() => {
      emit({ runId: 42, graphId: 7, nodeId: "a", status: "running" });
      emit({ runId: 42, graphId: 8, nodeId: "z", status: "running" });
      emit({ graphId: 7, nodeId: "a", status: "success" });
    });
    expect(onNode).toHaveBeenCalledTimes(1);
    expect(onNode).toHaveBeenCalledWith({
      runId: 42,
      nodeId: "a",
      status: "running",
    });
    unmount();
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(false);
  });

  it("远程：订连接级事件，本图的 progress 转成节点事件；别的图、别的类型忽略；卸载时退订", () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
    });
    const off = vi.fn();
    remoteGraphApi.onRemoteGraphEvent.mockImplementation(() => off);
    const onNode = vi.fn();
    const { unmount } = renderHook(() => useGraphRunEvents(7, onNode));
    const listen = remoteGraphApi.onRemoteGraphEvent.mock.calls[0][1];
    act(() => {
      listen(remoteEvent);
      listen({
        ...remoteEvent,
        payload: { ...remoteEvent.payload, graphId: 8 },
      });
      listen({ type: "graph.changed", payload: { graphId: 7 } });
    });
    expect(onNode).toHaveBeenCalledTimes(1);
    expect(onNode).toHaveBeenCalledWith({
      runId: 9,
      nodeId: "a",
      status: "running",
    });
    unmount();
    expect(off).toHaveBeenCalledTimes(1);
  });
});
