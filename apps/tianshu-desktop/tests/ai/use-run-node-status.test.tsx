// @vitest-environment jsdom
/**
 * useRunNodeStatus（并行汇合批 4）：试运行实时高亮——订阅节点状态推送、按图
 * 过滤，给出「运行中」与「降级」两组节点 id；载荷带 runId，换了 runId 即
 * 新一轮运行，上一轮的状态整组清掉。桩的写法照
 * tests/ai/file-window/use-file-changed.test.ts：@/lib/ipc 的 on 包的是
 * window.ipcRenderer.on，按 preload 契约注册的回调收 (event, payload) 两参。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const listeners = new Map<string, (e: unknown, p: unknown) => void>();
vi.stubGlobal("ipcRenderer", {
  on: (channel: string, cb: (e: unknown, p: unknown) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
});
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    NODE_STATUS_EVENT: "orchestration:node-status",
  }),
);

import { NODE_STATUS_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useRunNodeStatus } from "../../src-react/domains/ai/orchestration/hooks/use-run-node-status";

/** 推一条节点状态 */
function status(
  runId: number | undefined,
  nodeId: string,
  nodeStatus: string,
  graphId = 1,
) {
  listeners.get(NODE_STATUS_EVENT)?.(undefined, {
    runId,
    graphId,
    nodeId,
    status: nodeStatus,
  });
}

beforeEach(() => listeners.clear());
afterEach(cleanup);

describe("useRunNodeStatus", () => {
  it("按图过滤：运行中的节点进 runningNodeIds，别的图的事件不进来", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(5, "a", "running");
    await waitFor(() => expect(result.current.runningNodeIds).toEqual(["a"]));
    // 包进 act：act 之外推送后同步读到的仍是旧值，负断言会空过（任务 3 评审 Important 1）
    act(() => {
      status(5, "z", "running", 2);
      status(5, "z", "degraded", 2);
    });
    expect(result.current.runningNodeIds).toEqual(["a"]);
    expect(result.current.degradedNodeIds).toEqual([]);
  });

  it("降级的节点进 degradedNodeIds；同一轮里后到的状态覆盖先到的", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(5, "a", "running");
    status(5, "a", "degraded");
    status(5, "b", "degraded");
    await waitFor(() =>
      expect(result.current.degradedNodeIds).toEqual(["a", "b"]),
    );
    expect(result.current.runningNodeIds).toEqual([]);
    status(5, "a", "success");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["b"]));
  });

  it("换了 runId 即新一轮运行：上一轮的降级与运行中都清掉", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(5, "a", "degraded");
    status(5, "b", "running");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["a"]));
    status(6, "c", "running");
    await waitFor(() => expect(result.current.runningNodeIds).toEqual(["c"]));
    expect(result.current.degradedNodeIds).toEqual([]);
  });

  it("载荷不带 runId 的来源：当同一轮累加，不整组清空", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(undefined, "a", "degraded");
    status(undefined, "b", "running");
    await waitFor(() => expect(result.current.runningNodeIds).toEqual(["b"]));
    expect(result.current.degradedNodeIds).toEqual(["a"]);
  });

  it("enabled 为 false 不订阅；卸载即退订", () => {
    const idle = renderHook(() => useRunNodeStatus(1, false));
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(false);
    idle.unmount();
    const mounted = renderHook(() => useRunNodeStatus(1, true));
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(true);
    mounted.unmount();
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(false);
  });

  it("换图即清空：graphId 变了，上一张图的运行中与降级都不留", async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: number }) => useRunNodeStatus(id, true),
      { initialProps: { id: 1 } },
    );
    status(5, "a", "degraded");
    status(5, "b", "running");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["a"]));
    rerender({ id: 2 });
    await waitFor(() =>
      expect(result.current).toEqual({
        runningNodeIds: [],
        degradedNodeIds: [],
      }),
    );
  });

  it("停用即清空：enabled 由 true 变 false，两组高亮都不留", async () => {
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useRunNodeStatus(1, enabled),
      { initialProps: { enabled: true } },
    );
    status(5, "a", "degraded");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["a"]));
    act(() => {
      rerender({ enabled: false });
    });
    expect(result.current).toEqual({
      runningNodeIds: [],
      degradedNodeIds: [],
    });
  });

  it("上一轮的迟到事件不清掉新一轮：runId 更小的事件原样忽略", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(6, "a", "degraded");
    status(6, "b", "success");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["a"]));
    act(() => {
      status(5, "c", "failed");
    });
    expect(result.current.degradedNodeIds).toEqual(["a"]);
    expect(result.current.runningNodeIds).toEqual([]);
  });
});
