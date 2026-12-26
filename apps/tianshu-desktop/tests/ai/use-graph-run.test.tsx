// @vitest-environment jsdom
/**
 * useGraphRun（工作流列表第 2 批）：抽屉怎么跟住一次运行。API 整体替身；IPC 的 on 留一个可推送
 * 的桩（节点事件按 preload 契约收 (event, payload) 两参）。运行结束靠 app 级失效重取——测试里
 * 直接 invalidate ["automation","run"]，与 app 级处理走同一条路。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const listeners = vi.hoisted(
  () => new Map<string, (e: unknown, p: unknown) => void>(),
);
const api = vi.hoisted(() => ({
  runTest: vi.fn(),
  cancelTestRun: vi.fn(),
  resumeRun: vi.fn(),
  runs: vi.fn(),
  runNodes: vi.fn(),
  runById: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/ipc", () => ({
  invoke: vi.fn(),
  on: (channel: string, cb: (e: unknown, p: unknown) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    NODE_STATUS_EVENT: "orchestration:node-status",
    GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
    GraphApi: {
      runTest: api.runTest,
      cancelTestRun: api.cancelTestRun,
      resumeRun: api.resumeRun,
      runs: api.runs,
      runNodes: api.runNodes,
    },
  }),
);
vi.mock("../../src-react/domains/ai/automation/api/automation.api", () => ({
  AutomationApi: { runById: api.runById },
}));

import "../../src-react/i18n";
import type { AutomationRunDetail } from "@tianshu/protocol";
import { NODE_STATUS_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useGraphRun } from "../../src-react/domains/ai/orchestration/hooks/use-graph-run";

const detail = (
  over: Partial<AutomationRunDetail> = {},
): AutomationRunDetail => ({
  id: 5,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: "2026-12-26T08:00:00.000Z",
  ...over,
});

function mount(initialRunId: number | null = null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useGraphRun(7, initialRunId), {
    wrapper,
  });
  return { result, client };
}

/** 推一条本图的节点状态 */
function node(runId: number, nodeId: string) {
  listeners.get(NODE_STATUS_EVENT)?.(undefined, {
    runId,
    graphId: 7,
    nodeId,
    status: "running",
  });
}

beforeEach(() => {
  listeners.clear();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("useGraphRun", () => {
  it("跟踪中的运行：记录、运行中、能否中断都跟着运行记录走", async () => {
    api.runById.mockResolvedValue(
      detail({ triggerType: "schedule", taskId: 3 }),
    );
    api.runNodes.mockResolvedValue([]);
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.id).toBe(5));
    expect(result.current.running).toBe(true);
    expect(result.current.abortable).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(api.runById).toHaveBeenCalledWith(5);
  });

  it("点运行：不带草稿调 runTest（恰好三个实参，跑的是库内已存版本），跟踪它返回的 runId；首节点的状态事件早于回包也不丢；发起进行中再调不发第二个请求", async () => {
    let resolveRun!: (value: { runId: number }) => void;
    api.runTest.mockImplementation(
      () => new Promise<{ runId: number }>((resolve) => (resolveRun = resolve)),
    );
    api.runById.mockResolvedValue(detail({ id: 77 }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount();
    let starting!: Promise<void>;
    act(() => {
      starting = result.current.start({ q: "日报" }, 3);
    });
    await waitFor(() =>
      expect(api.runTest).toHaveBeenCalledWith(7, { q: "日报" }, 3),
    );
    expect(result.current.starting).toBe(true);
    await act(async () => {
      await result.current.start({ q: "日报" }, 3);
    });
    expect(api.runTest).toHaveBeenCalledTimes(1);
    // 回包之前，首节点的状态事件已经到了
    act(() => node(77, "a"));
    await act(async () => {
      resolveRun({ runId: 77 });
      await starting;
    });
    expect(result.current.runId).toBe(77);
    expect(result.current.starting).toBe(false);
    expect(result.current.live).toEqual({ a: "running" });
  });

  it("被拒（GRAPH_ALREADY_RUNNING）：取最新一条非子运行来跟，并提示", async () => {
    api.runTest.mockRejectedValue(new Error("GRAPH_ALREADY_RUNNING"));
    api.runs.mockResolvedValue({
      total: 2,
      items: [
        detail({ id: 9, triggerType: "subflow", status: "failed" }),
        detail({ id: 8 }),
      ],
    });
    api.runById.mockResolvedValue(detail({ id: 8 }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount();
    await act(async () => {
      await result.current.start({}, 3);
    });
    expect(api.runs).toHaveBeenCalledWith(7, 1);
    await waitFor(() => expect(result.current.runId).toBe(8));
    expect(toast.error).toHaveBeenCalledWith("该工作流正在运行中，请稍后再试");
    expect(result.current.starting).toBe(false);
  });

  it("发射失败（运行行还没建）：恢复可点、提示带原因、不跟踪任何运行", async () => {
    api.runTest.mockRejectedValue(new Error("db locked"));
    const { result } = mount();
    await act(async () => {
      await result.current.start({}, 3);
    });
    expect(result.current.starting).toBe(false);
    expect(result.current.runId).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("试运行失败：db locked");
    expect(api.runs).not.toHaveBeenCalled();
  });

  it("跟踪中的运行在等审批时，本图另一个 runId 的新运行开始 → 改跟它；跟踪中的运行已结束时不改跟", async () => {
    api.runById.mockResolvedValue(detail({ status: "interrupted" }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.status).toBe("interrupted"));
    act(() => node(6, "b"));
    expect(result.current.runId).toBe(6);
    // 正在看的是一条已经结束的运行：别的运行开始，不换
    api.runById.mockResolvedValue(detail({ id: 20, status: "success" }));
    act(() => result.current.track(20));
    await waitFor(() => expect(result.current.run?.status).toBe("success"));
    act(() => node(21, "a"));
    expect(result.current.runId).toBe(20);
  });

  it("点了历史行改跟之后、新记录到达之前（记录快照还是旧的挂起运行），别的运行的节点事件不改跟——跟踪的仍是点的那一次", async () => {
    api.runById.mockResolvedValue(detail({ status: "interrupted" }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.status).toBe("interrupted"));
    // 同一轮里：先点历史行，重渲染之前（快照仍是运行 5 的挂起记录）节点事件就到了
    await act(async () => {
      result.current.track(20);
      node(6, "b");
    });
    expect(result.current.runId).toBe(20);
  });

  it("中断：调 cancelTestRun；被拒时提示映射后的原因", async () => {
    api.runById.mockResolvedValue(detail({}));
    api.runNodes.mockResolvedValue([]);
    api.cancelTestRun.mockResolvedValue(undefined);
    const { result } = mount(5);
    await act(async () => {
      await result.current.abort();
    });
    expect(api.cancelTestRun).toHaveBeenCalledWith(7);
    expect(toast.success).toHaveBeenCalledWith(
      "已发出中断请求，状态稍后自动刷新",
    );
    api.cancelTestRun.mockRejectedValue(new Error("GRAPH_NOT_RUNNING"));
    await act(async () => {
      await result.current.abort();
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(result.current.aborting).toBe(false);
  });

  it("运行结束后节点行重取一次（运行中取到的行不完整；远程的失效面不含它）", async () => {
    let current = detail({});
    api.runById.mockImplementation(async () => current);
    api.runNodes.mockResolvedValue([]);
    const { result, client } = mount(5);
    await waitFor(() => expect(result.current.nodeRows).toEqual([]));
    expect(api.runNodes).toHaveBeenCalledTimes(1);
    current = detail({ status: "success" });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["automation", "run"] });
    });
    await waitFor(() => expect(result.current.run?.status).toBe("success"));
    await waitFor(() => expect(api.runNodes).toHaveBeenCalledTimes(2));
  });

  /** 挂载并盯住 invalidateQueries：返回「以最近运行表的键失效过几次」 */
  function mountWithSpy(initialRunId: number | null = null) {
    const mounted = mount(initialRunId);
    const invalidate = vi.spyOn(mounted.client, "invalidateQueries");
    const runsListInvalidations = () =>
      invalidate.mock.calls.filter(
        ([options]) =>
          JSON.stringify(options?.queryKey) ===
          JSON.stringify(["orchestration", "runs", 7]),
      ).length;
    return { ...mounted, invalidate, runsListInvalidations };
  }

  it("最近运行表：发起并开始跟踪新运行后失效它的键（远程的 graph.run.updated 在 app 级失效里不带它）", async () => {
    let resolveRun!: (value: { runId: number }) => void;
    api.runTest.mockImplementation(
      () => new Promise<{ runId: number }>((resolve) => (resolveRun = resolve)),
    );
    api.runById.mockResolvedValue(detail({ id: 77 }));
    api.runNodes.mockResolvedValue([]);
    const { result, invalidate, runsListInvalidations } = mountWithSpy();
    let starting!: Promise<void>;
    act(() => {
      starting = result.current.start({}, 3);
    });
    // 回包之前还没跟踪任何运行：不失效
    expect(runsListInvalidations()).toBe(0);
    await act(async () => {
      resolveRun({ runId: 77 });
      await starting;
    });
    await waitFor(() => expect(runsListInvalidations()).toBe(1));
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["orchestration", "runs", 7],
    });
    expect(result.current.runId).toBe(77);
  });

  it("最近运行表：跟踪的运行结束后再失效一次", async () => {
    let current = detail({});
    api.runById.mockImplementation(async () => current);
    api.runNodes.mockResolvedValue([]);
    const { result, client, runsListInvalidations } = mountWithSpy(5);
    await waitFor(() => expect(result.current.run?.status).toBe("running"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const beforeFinish = runsListInvalidations();
    current = detail({ status: "success" });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["automation", "run"] });
    });
    await waitFor(() => expect(result.current.run?.status).toBe("success"));
    // invalidateQueries 把变化通知给界面排在下一个宏任务
    await waitFor(() => expect(runsListInvalidations()).toBe(beforeFinish + 1));
  });

  it("最近运行表：没跟踪任何运行时不失效——发起失败（没跟踪到运行）也不失效", async () => {
    api.runTest.mockRejectedValue(new Error("db locked"));
    const { result, runsListInvalidations } = mountWithSpy();
    await act(async () => {
      await result.current.start({}, 3);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(result.current.runId).toBeNull();
    expect(runsListInvalidations()).toBe(0);
  });

  it("运行记录读取失败：loadError 是映射后的原因", async () => {
    api.runById.mockRejectedValue(new Error("没有权限"));
    const { result } = mount(5);
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.loadError).toBe("没有权限");
    expect(result.current.loading).toBe(false);
  });

  it("从断点续跑：调 resumeRun(旧 id)，成功后改为跟踪返回的新运行并提示", async () => {
    api.runById.mockResolvedValue(detail({ status: "failed", error: "x" }));
    api.runNodes.mockResolvedValue([]);
    api.resumeRun.mockResolvedValue({ runId: 9 });
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.status).toBe("failed"));
    expect(result.current.resuming).toBe(false);
    await act(async () => {
      await result.current.resume(5);
    });
    expect(api.resumeRun).toHaveBeenCalledWith(5);
    expect(result.current.resuming).toBe(false);
    expect(result.current.runId).toBe(9);
    expect(toast.success).toHaveBeenCalledWith("已发起断点续跑");
  });

  it("续跑被拒：提示原因，仍跟踪原来那一次；续跑进行中再调不发第二个请求", async () => {
    let reject!: (e: Error) => void;
    api.resumeRun.mockImplementation(
      () => new Promise<never>((_, fail) => (reject = fail)),
    );
    const { result } = mount(5);
    let first!: Promise<void>;
    act(() => {
      first = result.current.resume(5);
    });
    expect(result.current.resuming).toBe(true);
    await act(async () => {
      await result.current.resume(5);
    });
    expect(api.resumeRun).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new Error("GRAPH_ALREADY_RUNNING"));
      await first;
    });
    expect(result.current.resuming).toBe(false);
    expect(result.current.runId).toBe(5);
    expect(toast.error).toHaveBeenCalledWith("该工作流正在运行中，请稍后再试");
  });
});
