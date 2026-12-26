// @vitest-environment jsdom
/**
 * 试运行弹窗 json 输入（2026-11-05）：
 * - json 字段渲染多行文本域（区别于 string 单行 Input）
 * - 合法 JSON 文本提交 → 载荷 parse 为容器原生值（非字符串）
 * - required json 字段填非法 JSON → 运行按钮禁用（required 判满联动）
 * - json 容器 default 预填为紧凑 JSON 文本形态
 * 工作流列表第 2 批起另有一组：表单抽成共用件之后的护栏（缺省工作空间、
 * 错误分流、缓存已预热 / 关掉再打开 / 打开期间字段变化三种打开路径）。
 * 第 3 批另有一组：打开时带出上次输入（缓存热 / 冷、用户动过就不盖掉、
 * 关掉再打开、发起成功后重取、远程主机不取数）。
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";

vi.mock("@/i18n", () => ({
  default: { t: (key: string) => key },
}));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn(async () => [{ id: 3, name: "ws" }]) },
}));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    // runPresetsGet 缺省回「没有上次输入、没有预设」：前面两组用例不关心输入
    // 记忆，回 undefined 会被 React Query 判成取数失败、每个用例打一条 stderr
    GraphApi: {
      runTest: vi.fn(async () => ({})),
      runPresetsGet: vi.fn(async () => ({ lastInput: null, presets: [] })),
    },
  }),
);

import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import { GraphApi } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import GraphTestRunDialog from "../../src-react/domains/ai/orchestration/components/GraphTestRunDialog";
import type { NormalizedInputField } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import {
  deferred,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "../uitest/case-table-test-utils";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { runPresetsQueryKey } from "../../src-react/domains/ai/orchestration/hooks/use-run-presets";
import type { RunPresetsValue } from "../../src-react/domains/ai/orchestration/api/orchestration.api";

// 关掉再打开的用例要展开 Radix Select 手选工作空间（popper 的 ResizeObserver
// 等桩；beforeAll 装、afterAll 卸）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

/** 弹窗连同 QueryClientProvider 的元素：client 缺省新建一个（冷缓存），
 *  调用方可以给预热过的；关掉再打开的用例靠它 rerender */
function dialogElement(
  fields: NormalizedInputField[],
  open = true,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return (
    <QueryClientProvider client={client}>
      <GraphTestRunDialog
        graphId={1}
        draftJson="{}"
        fields={fields}
        open={open}
        onOpenChange={() => {}}
      />
    </QueryClientProvider>
  );
}

/** 装配 QueryClientProvider 直渲染（先例 chat-input-paste renderInput） */
function mount(fields: NormalizedInputField[], client?: QueryClient) {
  return render(dialogElement(fields, true, client));
}

function runButton(): HTMLButtonElement {
  return screen
    .getByText("chat:orchestration.testRun.button")
    .closest("button") as HTMLButtonElement;
}

/** 工作空间缓存已经预热且保持新鲜（挂载时不会再取）的 QueryClient——生产里
 *  侧边栏一直观察着 ["workspaces"]，打开弹窗时多半就是这种缓存 */
function warmClient(
  workspaces: { id: number; name: string }[] = [{ id: 3, name: "ws" }],
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  client.setQueryData(["workspaces"], workspaces);
  return client;
}

const jsonFields: NormalizedInputField[] = [
  { key: "payload", type: "json", required: true },
];

async function waitForWorkspace() {
  // workspace 下拉数据就绪（React Query 异步；模块级 mock 跨用例累积
  // 计数，不查次数）
  await waitFor(() => expect(WorkspaceApi.list).toHaveBeenCalled());
  const box = screen.getByRole("textbox");
  await waitFor(() => expect(box).toBeTruthy());
}

describe("GraphTestRunDialog json 字段", () => {
  afterEach(() => {
    cleanup();
  });

  it("json 字段渲染多行文本域", async () => {
    mount(jsonFields);
    await waitForWorkspace();
    const box = screen.getByRole("textbox");
    expect(box.tagName).toBe("TEXTAREA");
  });

  it("合法 JSON 文本提交 → 载荷 parse 为容器原生值", async () => {
    mount(jsonFields);
    await waitForWorkspace();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: '{"a":1,"list":[1,2]}' } });
    fireEvent.click(runButton());
    await waitFor(() => expect(GraphApi.runTest).toHaveBeenCalled());
    const inputs = (GraphApi.runTest as ReturnType<typeof vi.fn>).mock
      .calls[0][1];
    expect(inputs).toEqual({ payload: { a: 1, list: [1, 2] } });
  });

  it("required json 填非法 JSON → 运行按钮禁用", async () => {
    mount(jsonFields);
    await waitForWorkspace();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "{a:1}" } });
    expect(runButton().disabled).toBe(true);
  });

  it("json 容器 default 预填为紧凑 JSON 文本", async () => {
    mount([
      {
        key: "payload",
        type: "json",
        required: false,
        default: { fallback: true },
      },
    ]);
    await waitForWorkspace();
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe('{"fallback":true}');
  });
});

/** 工作空间下拉的可访问名（标签文案键——本文件的 t 回键名） */
const WORKSPACE_NAME = "chat:orchestration.testRun.workspace";

const workspaceBox = () =>
  screen.getByRole("combobox", { name: WORKSPACE_NAME });
/** 下拉触发器上显示的工作空间名（选中项的文案） */
const pickedWorkspace = () => workspaceBox().textContent?.trim();
const qInput = () =>
  screen.getByRole("textbox", { name: /^q/ }) as HTMLInputElement;

describe("GraphTestRunDialog 表单共用之后（工作流列表第 2 批）", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(GraphApi.runTest).mockReset();
    vi.mocked(GraphApi.runTest).mockResolvedValue({} as never);
  });

  it("必填字段没填 → 运行按钮禁用；填上后可点，载荷只带填了的字段与缺省工作空间", async () => {
    mount([
      { key: "q", type: "string", required: true },
      { key: "opt", type: "string", required: false },
    ]);
    // 工作空间缺省选第一个是异步的——等它选上再判按钮（本文件的 t 回键名，
    // 控件的可访问名就是标签的键）
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: WORKSPACE_NAME }).textContent,
      ).toContain("ws"),
    );
    expect(runButton().disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: /^q/ }), {
      target: { value: "日报" },
    });
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(GraphApi.runTest).toHaveBeenCalledWith(1, { q: "日报" }, 3, "{}"),
    );
  });

  it("试运行被拒（GRAPH_ALREADY_RUNNING）→ 提示那一句，弹窗不关", async () => {
    vi.mocked(GraphApi.runTest).mockRejectedValueOnce(
      new Error("GRAPH_ALREADY_RUNNING"),
    );
    mount([{ key: "q", type: "string", required: false }]);
    await screen.findByRole("combobox", { name: WORKSPACE_NAME });
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "chat:orchestration.testRun.alreadyRunning",
      ),
    );
    expect(screen.getByText("chat:orchestration.testRun.title")).toBeTruthy();
  });

  it("工作空间缓存已预热时挂载（列表页的打开方式）：照样缺省选第一个，运行按钮可点", async () => {
    // 列表页每次打开弹窗都是「缓存里已有清单、一挂就是打开态」；缓存保持新鲜
    // 时挂载不会再取——没有后来的重取来救场，缺省选中只能靠表单挂载那一轮
    const client = warmClient();
    vi.mocked(WorkspaceApi.list).mockClear();
    mount([{ key: "q", type: "string", required: false }], client);
    await waitFor(() => expect(runButton().disabled).toBe(false));
    expect(pickedWorkspace()).toBe("ws");
    expect(WorkspaceApi.list).not.toHaveBeenCalled();
  });

  it("关掉再打开（编辑器的用法）：回到缺省值，重新缺省选第一个工作空间", async () => {
    const client = warmClient([
      { id: 3, name: "ws" },
      { id: 5, name: "ws-b" },
    ]);
    const fields = [{ key: "q", type: "string" as const, required: false }];
    const view = mount(fields, client);
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.change(qInput(), { target: { value: "填过的" } });
    await selectOption(workspaceBox(), "ws-b");
    expect(pickedWorkspace()).toBe("ws-b");
    view.rerender(dialogElement(fields, false, client));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    view.rerender(dialogElement(fields, true, client));
    await waitFor(() => expect(runButton().disabled).toBe(false));
    expect(qInput().value).toBe("");
    expect(pickedWorkspace()).toBe("ws");
  });

  it("打开期间字段清单变了：已填的值重置成新清单的缺省，工作空间仍是缺省的第一个", async () => {
    const client = warmClient();
    const before = [{ key: "q", type: "string" as const, required: false }];
    const after: NormalizedInputField[] = [
      ...before,
      { key: "n", type: "number", required: false, default: 5 },
    ];
    const view = mount(before, client);
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.change(qInput(), { target: { value: "填过的" } });
    view.rerender(dialogElement(after, true, client));
    const n = (await screen.findByRole("spinbutton", {
      name: /^n/,
    })) as HTMLInputElement;
    await waitFor(() => expect(runButton().disabled).toBe(false));
    expect(qInput().value).toBe("");
    expect(n.value).toBe("5");
    expect(pickedWorkspace()).toBe("ws");
  });
});

describe("GraphTestRunDialog 带出上次输入（工作流列表第 3 批）", () => {
  const LAST = { inputs: { q: "上次" }, workspaceId: 3 };
  const fields: NormalizedInputField[] = [
    { key: "q", type: "string", required: true },
  ];

  beforeEach(() => {
    vi.mocked(GraphApi.runPresetsGet).mockReset();
    vi.mocked(GraphApi.runPresetsGet).mockResolvedValue({
      lastInput: LAST,
      presets: [],
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const queryBox = () =>
    screen.getByRole("textbox", { name: /^q/ }) as HTMLInputElement;

  it("缓存热：打开就是上次输入的值与工作空间，不是缺省值", async () => {
    // 清单的第一个不是上次输入的工作空间——没带出的话缺省选中的是 ws-a
    const client = warmClient([
      { id: 5, name: "ws-a" },
      { id: 3, name: "ws" },
    ]);
    const value: RunPresetsValue = { lastInput: LAST, presets: [] };
    client.setQueryData(runPresetsQueryKey(1), value);
    render(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("上次");
    await waitFor(() => expect(runButton().disabled).toBe(false));
    expect(pickedWorkspace()).toBe("ws");
  });

  it("缓存冷：打开后上次输入到了、用户没动过表单 → 带出", async () => {
    mount(fields);
    expect(queryBox().value).toBe("");
    await waitFor(() => expect(queryBox().value).toBe("上次"));
  });

  it("上次输入里的日期字段默认值是执行日：带出的是当天的日期，不是上一次运行那天的（终审修复）", () => {
    // 「今天」定成与存下的日期不同的另一天；只定系统时间、不开假定时器——本组其余
    // 用例靠 waitFor 等 React Query 的通知（真定时器）
    const now = new Date("2026-12-27T04:00:00Z");
    vi.setSystemTime(now);
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      "0",
    )}-${String(now.getDate()).padStart(2, "0")}`;
    const client = warmClient();
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: {
        inputs: { q: "上次", spent_at: "2026-12-25" },
        workspaceId: 3,
      },
      presets: [],
    });
    render(
      dialogElement(
        [
          ...fields,
          { key: "spent_at", type: "date", required: false, default: "today" },
        ],
        true,
        client,
      ),
    );
    expect(queryBox().value).toBe("上次");
    const dateBox = document.querySelector(
      'input[type="date"]',
    ) as HTMLInputElement;
    expect(dateBox.value).toBe(today);
  });

  it("缓存冷：表单先缺省选了工作空间、上次输入后到 → 缺省选中不算用户动过，照带", async () => {
    const gate = deferred<RunPresetsValue>();
    vi.mocked(GraphApi.runPresetsGet).mockReturnValue(gate.promise);
    vi.mocked(WorkspaceApi.list).mockResolvedValueOnce([
      { id: 3, name: "ws" },
      { id: 5, name: "ws-b" },
    ]);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(dialogElement(fields, true, client));
    await waitFor(() => expect(pickedWorkspace()).toBe("ws"));
    await act(async () => {
      gate.resolve({
        lastInput: { inputs: { q: "上次" }, workspaceId: 5 },
        presets: [],
      });
    });
    await waitFor(() => expect(queryBox().value).toBe("上次"));
    expect(pickedWorkspace()).toBe("ws-b");
  });

  it("用户先动过表单：慢到的上次输入不盖掉", async () => {
    const gate = deferred<RunPresetsValue>();
    vi.mocked(GraphApi.runPresetsGet).mockReturnValue(gate.promise);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "我的" } });
    await act(async () => {
      gate.resolve({ lastInput: LAST, presets: [] });
    });
    await waitFor(() =>
      expect(client.getQueryData(runPresetsQueryKey(1))).toBeDefined(),
    );
    // 等订阅了这份缓存的组件把这一拍渲染完
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(queryBox().value).toBe("我的");
  });

  it("弹窗开着时上次输入读不到了：不清掉已经带出的输入", async () => {
    const client = warmClient();
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: LAST,
      presets: [],
    });
    const { rerender } = render(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("上次");
    // 后台重取失败会把状态打回不可用、上次输入成了 null
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: null,
      presets: [],
    });
    // 缓存同步就变了，组件要等 React Query 的通知（setTimeout(0)）才重渲染——
    // 等一拍，再同步重渲染一次兜底
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    rerender(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("上次");
  });

  it("上次输入读不到时关掉再打开：从缺省值起", () => {
    const client = warmClient();
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: LAST,
      presets: [],
    });
    const { rerender } = render(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("上次");
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: null,
      presets: [],
    });
    rerender(dialogElement(fields, false, client));
    rerender(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("");
  });

  it("关掉再打开：带的是那时的上次输入", () => {
    const client = warmClient();
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: LAST,
      presets: [],
    });
    const { rerender } = render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "改了" } });
    // 上次输入换了（中间跑过一次，主进程记了新的）
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: { inputs: { q: "刚跑的" }, workspaceId: 3 },
      presets: [],
    });
    rerender(dialogElement(fields, false, client));
    rerender(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("刚跑的");
  });

  it("关掉再打开算新的表单：上次动过的不算数，晚到的上次输入照带", async () => {
    const gate = deferred<RunPresetsValue>();
    vi.mocked(GraphApi.runPresetsGet).mockReturnValue(gate.promise);
    const client = warmClient();
    const { rerender } = render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "动过" } });
    rerender(dialogElement(fields, false, client));
    rerender(dialogElement(fields, true, client));
    await act(async () => {
      gate.resolve({ lastInput: LAST, presets: [] });
    });
    await waitFor(() => expect(queryBox().value).toBe("上次"));
  });

  it("运行成功后重取输入记忆", async () => {
    const client = warmClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "这次" } });
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["graphRunPresets", 1],
      }),
    );
  });

  it("远程主机：没有输入记忆，表单从缺省值起、不取数", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    try {
      mount(fields);
      await waitFor(() => expect(WorkspaceApi.list).toHaveBeenCalled());
      expect(queryBox().value).toBe("");
      expect(GraphApi.runPresetsGet).not.toHaveBeenCalled();
    } finally {
      useHostStore.setState({ activeHost: { kind: "local" } });
    }
  });
});
