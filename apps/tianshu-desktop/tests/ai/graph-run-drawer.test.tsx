// @vitest-environment jsdom
/**
 * 运行抽屉（工作流列表第 2 批，设计 §6）：工作流列表行上的「运行」与「运行记录」打开的那个右侧
 * 抽屉。API 整体替身；节点事件订阅不接（事件转发的判定在 use-graph-run-events.test）；轨迹视图
 * 与预设下拉换成本地替身（它们自己有测试）；真实 i18n（zh-CN）据文案断言。
 */
import type { ComponentProps } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  runTest: vi.fn(),
  cancelTestRun: vi.fn(),
  resumeRun: vi.fn(),
  runs: vi.fn(),
  runNodes: vi.fn(),
  runById: vi.fn(),
  runPresetsGet: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/ipc", () => ({ invoke: vi.fn(), on: () => () => {} }));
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
      runPresetsGet: api.runPresetsGet,
    },
  }),
);
vi.mock("../../src-react/domains/ai/automation/api/automation.api", () => ({
  AutomationApi: { runById: api.runById },
}));
vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn(async () => [{ id: 3, name: "ws-a" }]) },
}));
vi.mock(
  "../../src-react/domains/ai/orchestration/components/GraphRunTraceView",
  () => ({
    default: ({ trace, runId }: { trace: unknown[]; runId?: number }) => (
      <div data-testid="trace-view">{`trace:${runId ?? "none"}:${trace.length}`}</div>
    ),
    parseTrace: (raw: string | undefined): unknown[] => {
      try {
        const parsed: unknown = JSON.parse(raw ?? "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
  }),
);
vi.mock(
  "../../src-react/domains/ai/orchestration/components/graph-run-preset-select",
  () => ({
    // 照真组件的契约：不可用（memory.visible 为假）时什么都不出
    GraphRunPresetSelect: ({
      memory,
    }: {
      memory: { visible: boolean; activeKey: string; hasLastInput: boolean };
    }) =>
      memory.visible ? (
        <div data-testid="preset-stub">{`${memory.activeKey}:${memory.hasLastInput}`}</div>
      ) : null,
  }),
);

import "../../src-react/i18n";
import type { AutomationRunDetail } from "@tianshu/protocol";
import type { GraphLastRun } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import GraphRunDrawer from "../../src-react/domains/ai/orchestration/components/graph-run-drawer";

/** 声明了一个必填变量 q 的图 */
const GRAPH = JSON.stringify({
  inputSchema: { q: { type: "string", required: true } },
  nodes: [{ id: "a", name: "取数" }],
});
/** 只声明一个必填数字变量 n 的图（webhook 行转回类型的用例用） */
const GRAPH_NUMBER = JSON.stringify({
  inputSchema: { n: { type: "number", required: true } },
  nodes: [{ id: "a", name: "取数" }],
});
const STARTED = "2026-12-26T08:00:00.000Z";

const detail = (
  over: Partial<AutomationRunDetail> = {},
): AutomationRunDetail => ({
  id: 5,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: STARTED,
  ...over,
});

const lastRun = (over: Partial<GraphLastRun> = {}): GraphLastRun => ({
  id: 5,
  status: "success",
  startedAt: STARTED,
  durationMs: 1200,
  error: null,
  degraded: false,
  ...over,
});

type Props = ComponentProps<typeof GraphRunDrawer>;

function mount(props: Partial<Props> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onOpenChange = vi.fn();
  const element = (over: Partial<Props>) => (
    <QueryClientProvider client={client}>
      <GraphRunDrawer
        graphId={7}
        graphName="日报"
        graphJson={GRAPH}
        initialSection="input"
        open
        onOpenChange={onOpenChange}
        {...over}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(element(props));
  return { rerender, element, onOpenChange, client };
}

const dialog = () => screen.getByRole("dialog", { name: "日报" });
const runButton = () =>
  within(dialog()).getByRole("button", { name: "运行" }) as HTMLButtonElement;
const queryInput = () =>
  within(dialog()).getByRole("textbox", { name: /^q/ }) as HTMLInputElement;
const workspaceBox = () =>
  within(dialog()).getByRole("combobox", { name: "工作空间" });
/** 工作空间缺省选第一个是异步的——等它选上 */
const workspaceReady = () =>
  waitFor(() => expect(workspaceBox().textContent).toContain("ws-a"));
/** 从「运行记录」打开，等跟踪的那次运行记录到达（定位类用例的共同前置） */
async function openFromHistory() {
  api.runById.mockResolvedValue(
    detail({ status: "success", durationMs: 1500 }),
  );
  const mounted = mount({ initialSection: "history", lastRun: lastRun() });
  await within(dialog()).findByText("1.5s");
  return mounted;
}

const scrollIntoView = vi.fn();

/** 假的 ResizeObserver（jsdom 没有）：记下观察中的回调与观察到的元素，disconnect 记一笔；
 *  与真观察者一致——断开之后不再回调 */
const resizeObserver = {
  callback: null as (() => void) | null,
  observed: [] as Element[],
  disconnect: vi.fn(),
};

class FakeResizeObserver {
  constructor(callback: () => void) {
    resizeObserver.callback = callback;
  }
  observe(target: Element) {
    resizeObserver.observed.push(target);
  }
  unobserve() {}
  disconnect() {
    resizeObserver.disconnect();
    resizeObserver.callback = null;
  }
}

/** 当作滚动容器里内容的高度变了：只送到还连着的观察者 */
const resizeChanged = () => resizeObserver.callback?.();

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
  globalThis.ResizeObserver =
    FakeResizeObserver as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of Object.values(api)) {
    mock.mockReset();
  }
  api.runNodes.mockResolvedValue([]);
  api.runs.mockResolvedValue({ total: 0, items: [] });
  api.runPresetsGet.mockResolvedValue({ lastInput: null, presets: [] });
  resizeObserver.callback = null;
  resizeObserver.observed = [];
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("GraphRunDrawer", () => {
  it("打开：标题是工作流名；左栏是输入表单（必填没填时运行按钮禁用、工作空间缺省选第一个），右栏是空态", async () => {
    mount();
    await workspaceReady();
    expect(within(dialog()).getByText("输入")).toBeTruthy();
    expect(within(dialog()).getByText("进度与结果")).toBeTruthy();
    expect(queryInput().value).toBe("");
    expect(runButton().disabled).toBe(true);
    expect(
      within(dialog()).getByText("发起运行后，在这里查看进度与结果"),
    ).toBeTruthy();
    expect(api.runById).not.toHaveBeenCalled();
  });

  it("点运行：带已填的值与工作空间调 runTest，不带 graphJson（跑的是库内已存版本），随后跟踪返回的 runId（节点清单与轨迹出现）", async () => {
    api.runTest.mockResolvedValue({ runId: 77 });
    api.runById.mockImplementation(async (id: number) => detail({ id }));
    mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(api.runTest).toHaveBeenCalledWith(7, { q: "早报" }, 3),
    );
    expect(await within(dialog()).findByText("取数")).toBeTruthy();
    expect(screen.getByTestId("trace-view").textContent).toBe("trace:77:0");
  });

  it("在途的是手工运行：打开即跟踪它，运行按钮禁用并提示，出「中断运行」；点了调 cancelTestRun", async () => {
    api.runById.mockResolvedValue(detail({ status: "running" }));
    mount({ lastRun: lastRun({ status: "running", durationMs: null }) });
    expect(
      await within(dialog()).findByText(
        "有一次手工运行正在进行，结束后才能再次运行",
      ),
    ).toBeTruthy();
    // 先把必填的 q 填上、等选中工作空间：这时的禁用只可能来自在途的手工运行
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    expect(runButton().disabled).toBe(true);
    api.cancelTestRun.mockResolvedValue(undefined);
    fireEvent.click(within(dialog()).getByRole("button", { name: "中断运行" }));
    await waitFor(() => expect(api.cancelTestRun).toHaveBeenCalledWith(7));
    expect(api.runTest).not.toHaveBeenCalled();
  });

  it("在途的是定时运行：跟踪它，运行按钮可点，不出「中断运行」", async () => {
    api.runById.mockResolvedValue(
      detail({ triggerType: "schedule", taskId: 3 }),
    );
    mount({ lastRun: lastRun({ status: "running", durationMs: null }) });
    await within(dialog()).findByText("定时");
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    expect(runButton().disabled).toBe(false);
    expect(
      within(dialog()).queryByRole("button", { name: "中断运行" }),
    ).toBeNull();
  });

  it("父组件重渲染（列表因别的运行开始 / 结束而重取）不丢已填的输入与工作空间", async () => {
    const { rerender, element } = mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    // 等价的 graphJson（新字符串）与新的最近运行——列表每次重取都给出新的图记录
    rerender(
      element({
        graphJson: JSON.stringify(JSON.parse(GRAPH)),
        lastRun: lastRun({ id: 6 }),
      }),
    );
    expect(queryInput().value).toBe("早报");
    expect(workspaceBox().textContent).toContain("ws-a");
  });

  it("从「运行记录」打开：跟踪最近一次运行、右栏出它的结果，「最近运行」段滚进视野", async () => {
    api.runById.mockResolvedValue(
      detail({
        status: "success",
        durationMs: 1500,
        graphTrace: JSON.stringify([
          {
            id: "a",
            name: "取数",
            status: "success",
            startedAt: STARTED,
            durationMs: 800,
            outputPreview: "ok",
          },
        ]),
      }),
    );
    mount({ initialSection: "history", lastRun: lastRun() });
    expect(await within(dialog()).findByText("1.5s")).toBeTruthy();
    expect(within(dialog()).getByText("800ms")).toBeTruthy();
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("从「运行」打开：不滚到「最近运行」段，也不观察内容的高度（定位只在从「运行记录」打开时做）", async () => {
    mount();
    await workspaceReady();
    // 等最近运行表的数据也到了：内容陆续到达期间同样不滚、不观察
    expect(await within(dialog()).findByText("暂无运行记录")).toBeTruthy();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(resizeObserver.observed).toEqual([]);
    expect(resizeObserver.disconnect).not.toHaveBeenCalled();
  });

  // —— 以下是控制器裁定补的：定位要在内容陆续到达期间生效（挂载后只滚一次等于没定位）——

  it("从「运行记录」打开后内容陆续到达：滚动容器里内容的高度一变，就把「最近运行」段再滚进视野", async () => {
    await openFromHistory();
    // 挂载时那一次；观察的是滚动容器（带 sheet-panel 的面板）的各个子元素
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(resizeObserver.observed).toEqual(Array.from(dialog().children));
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.calls[1]).toEqual([{ block: "start" }]);
    expect(
      (scrollIntoView.mock.contexts[1] as HTMLElement).textContent,
    ).toContain("最近运行");
  });

  it("用户自己动了（滚轮）之后就不再滚：尺寸再变，调用次数不变", async () => {
    await openFromHistory();
    // 自证：这之前观察是活着的
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    fireEvent.wheel(dialog());
    expect(resizeObserver.disconnect).toHaveBeenCalledTimes(1);
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("滚动键也算用户动了（之后不再滚）；别的键不算", async () => {
    await openFromHistory();
    fireEvent.keyDown(dialog(), { key: "a" });
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(dialog(), { key: "PageDown" });
    expect(resizeObserver.disconnect).toHaveBeenCalledTimes(1);
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("最多盯 2 秒：到时断开观察，之后尺寸再变也不滚", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openFromHistory();
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(resizeObserver.disconnect).toHaveBeenCalledTimes(1);
    resizeChanged();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("卸载时断开观察：关上抽屉后 disconnect 被调过", async () => {
    const { rerender, element } = await openFromHistory();
    expect(resizeObserver.disconnect).not.toHaveBeenCalled();
    rerender(element({ open: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(resizeObserver.disconnect).toHaveBeenCalledTimes(1);
  });

  // —— 顺手钉的（控制器提的）：发起中运行按钮禁用 ——

  it("发起中（runTest 还没回包）：运行按钮禁用、图标转圈；回包并取到记录后恢复", async () => {
    let resolveRun!: (value: { runId: number }) => void;
    api.runTest.mockImplementation(
      () =>
        new Promise<{ runId: number }>((resolve) => {
          resolveRun = resolve;
        }),
    );
    api.runById.mockResolvedValue(detail({ id: 77, status: "success" }));
    mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    fireEvent.click(runButton());
    await waitFor(() => expect(api.runTest).toHaveBeenCalledTimes(1));
    expect(runButton().disabled).toBe(true);
    expect(runButton().querySelector(".animate-spin")).toBeTruthy();
    await act(async () => {
      resolveRun({ runId: 77 });
    });
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it("运行失败（发射被拒）：提示原因，表单原样留着、按钮恢复可点", async () => {
    api.runTest.mockRejectedValue(new Error("db locked"));
    mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("试运行失败：db locked"),
    );
    expect(runButton().disabled).toBe(false);
    expect(queryInput().value).toBe("早报");
  });

  it("关闭：回调 onOpenChange(false)，受控关上后从文档卸载；再打开时表单回到缺省值", async () => {
    const { rerender, element, onOpenChange } = mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "关闭" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(element({ open: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(element({ open: true }));
    await workspaceReady();
    expect(queryInput().value).toBe("");
  });

  it("有上次输入：打开就带出值与工作空间，「运行」直接可点", async () => {
    api.runPresetsGet.mockResolvedValue({
      lastInput: { inputs: { q: "早报" }, workspaceId: 3 },
      presets: [],
    });
    mount();
    await workspaceReady();
    expect(queryInput().value).toBe("早报");
    expect(runButton().disabled).toBe(false);
  });

  it("输入记忆可用：左栏出预设下拉，带出之后选中项是「上次输入」", async () => {
    api.runPresetsGet.mockResolvedValue({
      lastInput: { inputs: { q: "早报" }, workspaceId: 3 },
      presets: [],
    });
    mount();
    await workspaceReady();
    expect(screen.getByTestId("preset-stub").textContent).toBe("last:true");
  });

  it("输入记忆不可用（远程主机 / 读取失败）：不出预设下拉，表单从缺省值起", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    try {
      mount();
      await workspaceReady();
      expect(screen.queryByTestId("preset-stub")).toBeNull();
      expect(api.runPresetsGet).not.toHaveBeenCalled();
    } finally {
      useHostStore.setState({ activeHost: { kind: "local" } });
    }
    cleanup();
    api.runPresetsGet.mockRejectedValue(new Error("库坏了"));
    mount();
    await workspaceReady();
    expect(screen.queryByTestId("preset-stub")).toBeNull();
    expect(queryInput().value).toBe("");
  });

  it("发起运行成功后重取输入记忆（主进程把这次输入记成了上次输入）", async () => {
    api.runTest.mockResolvedValue({ runId: 77 });
    api.runById.mockImplementation(async (id: number) => detail({ id }));
    const { client } = mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(api.runTest).toHaveBeenCalledWith(7, { q: "早报" }, 3),
    );
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["graphRunPresets", 7],
      }),
    );
  });

  it("「最近运行」里点「用相同输入再跑一次」：输入载入左栏、滚到输入段、提示一句；不发起运行", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [
        {
          id: 5,
          taskId: null,
          taskName: "日报",
          attempt: 1,
          triggerType: "manual",
          status: "success",
          durationMs: 1200,
          startedAt: STARTED,
          inputJson: '{"q":"那次的"}',
          workspaceId: 3,
        },
      ],
    });
    mount();
    await workspaceReady();
    fireEvent.click(
      await within(dialog()).findByRole("button", {
        name: "用相同输入再跑一次",
      }),
    );
    expect(queryInput().value).toBe("那次的");
    expect(toast.success).toHaveBeenCalledWith("已载入那次运行的输入");
    // 滚的是「输入」那一段
    const inputSection = within(dialog()).getByText("输入").closest("section");
    expect(scrollIntoView.mock.contexts).toContain(inputSection);
    expect(api.runTest).not.toHaveBeenCalled();
  });

  it("「最近运行」里事件触发的运行（存的输入对不上工作流的变量）没有「用相同输入再跑一次」；同一页里手工触发的运行有", async () => {
    const runRow = (id: number, triggerType: string, inputJson: string) => ({
      id,
      taskId: null,
      taskName: "日报",
      attempt: 1,
      triggerType,
      status: "success",
      durationMs: 1200,
      startedAt: STARTED,
      inputJson,
    });
    api.runs.mockResolvedValue({
      total: 2,
      items: [
        runRow(6, "event", '{"outcome":"success"}'),
        runRow(5, "manual", '{"q":"那次的"}'),
      ],
    });
    mount();
    // 运行记录是异步到的：先等那一行出来
    const manualRow = await within(dialog()).findByTestId("drawer-run-5");
    expect(
      within(manualRow).getByRole("button", { name: "用相同输入再跑一次" }),
    ).toBeTruthy();
    const eventRow = within(dialog()).getByTestId("drawer-run-6");
    expect(
      within(eventRow).queryByRole("button", { name: "用相同输入再跑一次" }),
    ).toBeNull();
  });

  it("「最近运行」里 webhook 触发的运行（存的值是 JSON 化过的字符串）出「用相同输入再跑一次」：点了左栏载入的是那次运行用的值（数字字段是数字）", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [
        {
          id: 6,
          taskId: null,
          taskName: "日报",
          attempt: 1,
          triggerType: "webhook",
          status: "success",
          durationMs: 1200,
          startedAt: STARTED,
          inputJson: '{"n":"1"}',
          workspaceId: 3,
        },
      ],
    });
    mount({ graphJson: GRAPH_NUMBER });
    await workspaceReady();
    fireEvent.click(
      await within(dialog()).findByRole("button", {
        name: "用相同输入再跑一次",
      }),
    );
    const n = within(dialog()).getByRole("spinbutton", {
      name: /^n/,
    }) as HTMLInputElement;
    expect(n.value).toBe("1");
    expect(toast.success).toHaveBeenCalledWith("已载入那次运行的输入");
    expect(api.runTest).not.toHaveBeenCalled();
  });

  it("跟踪的运行失败了：出「从断点续跑」；点了调 resumeRun(那次)，随后跟踪接着跑的那一次", async () => {
    api.runById.mockImplementation(async (id: number) =>
      detail({ id, status: id === 5 ? "failed" : "running", error: "x" }),
    );
    api.resumeRun.mockResolvedValue({ runId: 8 });
    mount({
      initialSection: "history",
      lastRun: lastRun({ status: "failed" }),
    });
    fireEvent.click(
      await within(dialog()).findByRole("button", { name: "从断点续跑" }),
    );
    await waitFor(() => expect(api.resumeRun).toHaveBeenCalledWith(5));
    expect(screen.getByTestId("trace-view").textContent).toBe("trace:8:0");
  });
});
