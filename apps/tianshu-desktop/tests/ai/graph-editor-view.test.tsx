// tests/ai/graph-editor-view.test.tsx
// @vitest-environment jsdom
/**
 * 图编辑器静态冒烟（画布主模式，Task 3）：new 态默认画布模式（画布工具
 * 钮 + 右侧图级属性面板 + 校验清单收起为摘要行、保存钮不再因校验禁用）、添加 AI 节点出 node-2 且
 * 自动选中（属性面板出现节点字段）、点画布节点切换面板选中、canvas⇄json
 * 切换双向同步；另守护 create 保存时序——缓存失效（重拉）完成后才
 * navigate，防路由切换瞬间列表缓存无新行闪现「图不存在」错误态。重依赖
 * mock 掉（先例 tests/ai/new-task-toolbars.test.tsx；jsdom 缺
 * ResizeObserver/DOMMatrixReadOnly，同 tests/ai/graph-canvas.test.tsx 补桩）。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  type RenderResult,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

afterEach(cleanup);

const {
  invokeMock,
  navigateMock,
  invalidateMock,
  queryDataMock,
  locationState,
  aiPanelProps,
  routeParams,
  graphsList,
  versionsDialogProps,
} = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  navigateMock: vi.fn(),
  invalidateMock: vi.fn(async () => {}),
  // 查询缓存读取替身：缺省就是列表替身当前的值（冲突后核对最新版本用）
  queryDataMock: vi.fn(),
  locationState: { current: null as unknown },
  aiPanelProps: {
    current: null as {
      graphJson?: string;
      /** 本轮会话起点：编辑器视图挂载时刻（面板重挂载不重置） */
      autoApplyAfter?: number;
      /** 「已为面板切过模式」的记录：同样由视图持有 */
      askMigratedRef?: { current: number | null };
      isNew?: boolean;
      onBindingChange?: (id: number) => void;
      onApplyOps?: (ops: never[]) => Promise<unknown>;
      onUndo?: (beforeJson: string) => Promise<unknown>;
    } | null,
  },
  // 路由参数与图列表可按用例覆写（缺省 = 新建图 + 空列表，既有用例零变化）
  routeParams: { current: "new" as string },
  graphsList: { current: [] as unknown[] },
  // GraphVersionsDialog 替身捕获到的最近一次入参（历史版本入口的接线）
  versionsDialogProps: {
    current: null as {
      graphId?: number;
      open?: boolean;
      canRestore?: boolean;
      expectedVersion?: number;
    } | null,
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/ipc", () => ({
  invoke: invokeMock,
  // T14：GraphRunHistoryDialog 双通道事件订阅（graphs/tasks-changed）
  on: () => () => {},
}));
vi.mock("@/components/layout/page-header.store", () => ({
  usePageHeader: () => {},
}));
vi.mock("@/domains/ai/orchestration/views/GraphListView", () => ({
  useGraphs: () => ({ data: graphsList.current, isLoading: false }),
}));
// GraphAiPanel 桩：视图测试只验证编辑器接线（tabs/挂载/传参），面板
// 行为有组件级单测（graph-ai-panel.test.tsx）与冒烟覆盖
vi.mock("@/domains/ai/orchestration/components/GraphAiPanel", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: {
      graphJson?: string;
      askMigratedRef?: { current: number | null };
      onBindingChange?: (id: number) => void;
      onApplyOps?: (ops: never[]) => Promise<unknown>;
      onUndo?: (beforeJson: string) => Promise<unknown>;
    }) => {
      aiPanelProps.current = props;
      return createElement(
        "div",
        { "data-testid": "graph-ai-panel" },
        "AI 编排面板",
      );
    },
  };
});
// GraphVersionsDialog 桩：视图测试只验证编辑器的接线（入口按钮 / open /
// canRestore / expectedVersion），对话框行为有组件级单测
// （graph-versions-dialog.test.tsx）
vi.mock(
  "@/domains/ai/orchestration/components/GraphVersionsDialog",
  async () => {
    const { createElement } = await import("react");
    return {
      default: (props: {
        graphId?: number;
        open?: boolean;
        canRestore?: boolean;
        expectedVersion?: number;
      }) => {
        versionsDialogProps.current = props;
        return createElement(
          "div",
          { "data-testid": "graph-versions-dialog" },
          "历史版本对话框",
        );
      },
    };
  },
);
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigateMock,
  useLocation: () => ({
    state: locationState.current,
    pathname: "/module/ai/graphs/new",
  }),
  useParams: () => ({ id: routeParams.current }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => {
    if (queryKey[0] === "providers") {
      return { data: [{ id: 1, name: "P1" }] };
    }
    if (queryKey[0] === "models") {
      return {
        data: [
          { id: 11, name: "M1", modelId: "m-1", providerId: 1, enabled: true },
        ],
      };
    }
    return { data: [] };
  },
  useQueryClient: () => ({
    invalidateQueries: invalidateMock,
    getQueryData: queryDataMock,
  }),
}));

import GraphEditorView from "@/domains/ai/orchestration/views/GraphEditorView";
import {
  clearGraphClipboard,
  serializeGraph,
} from "@/domains/ai/orchestration/lib/graph-editor-model";
import { applyGraphOps } from "@/domains/ai/orchestration/lib/graph-ai-ops";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import {
  normalizeGraph,
  validateGraph,
} from "@/domains/ai/orchestration/api/graph.schema";
import { toast } from "sonner";

/** 合法双节点模板（modelId 为真实可用值，模板预填后即可直接保存） */
const validTemplateGraph = {
  version: 1,
  inputSchema: { topic: "string" },
  nodes: [
    {
      id: "collect",
      name: "收集",
      kind: "llm",
      modelId: 1,
      prompt: "收集 {{input.topic}}",
      tools: false,
      outputMode: "text",
    },
    {
      id: "report",
      name: "成文",
      kind: "llm",
      modelId: 1,
      prompt: "成文",
      tools: false,
      outputMode: "text",
    },
  ],
  edges: [
    { from: "collect", to: "report" },
    { from: "report", to: "END" },
  ],
};

const savedRecord = {
  id: 42,
  name: "tpl.title",
  graphJson: JSON.stringify(validTemplateGraph),
  version: 1,
  enabled: true,
  createdAt: "",
  updatedAt: "",
  nodeCount: 2,
};

/** 环上勾了等齐：start → node-a → node-b → node-a，node-a 开了
 *  waitForAll → 校验报 waitForAllOnCycle（批 3 设计 §7：走现有清单） */
const loopJoinGraph = {
  version: 1,
  inputSchema: {},
  nodes: [
    { id: "start", name: "开始", kind: "start", variables: [] },
    {
      id: "node-a",
      name: "甲",
      kind: "code",
      language: "bash",
      script: "echo a",
      timeoutMs: 30000,
      outputMode: "text",
      retries: 0,
      waitForAll: true,
    },
    {
      id: "node-b",
      name: "乙",
      kind: "code",
      language: "bash",
      script: "echo b",
      timeoutMs: 30000,
      outputMode: "text",
      retries: 0,
    },
  ],
  edges: [
    { from: "start", to: "node-a" },
    { from: "node-a", to: "node-b" },
    { from: "node-b", to: "node-a" },
  ],
};

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", {
    name: "chat:orchestration.editor.save",
  }) as HTMLButtonElement;
}

beforeAll(() => {
  // React Flow 节点量测依赖（先例 tests/ai/graph-canvas.test.tsx）
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("DOMMatrixReadOnly", class {});
});

afterEach(() => {
  locationState.current = null;
  aiPanelProps.current = null;
  versionsDialogProps.current = null;
  routeParams.current = "new";
  graphsList.current = [];
  // 模板预填快照跨测试清空（readTemplatePrefill 命中即删，防串场）
  sessionStorage.removeItem("tianshu:graph-template-prefill");
  // 模块级节点剪贴板同防串场（上个用例的 Cmd+C 残留会喂给下个用例的 Cmd+V）
  clearGraphClipboard();
  // toast mock 调用记录跨用例清空（sonner mock 是模块级 vi.fn）
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.info).mockClear();
  invokeMock.mockReset();
  navigateMock.mockReset();
  invalidateMock.mockReset();
  invalidateMock.mockImplementation(async () => {});
  queryDataMock.mockReset();
  queryDataMock.mockImplementation(() => graphsList.current);
});

describe("GraphEditorView 静态冒烟（画布主模式）", () => {
  it("new 态默认画布模式：画布工具钮 + 图级属性面板 + 校验清单收起为摘要行", () => {
    render(<GraphEditorView />);
    expect(
      screen.getByText("chat:orchestration.editor.modeCanvas"),
    ).toBeTruthy();
    // 添加节点入口为 Coze 式「+」主按钮（旧快捷钮已移除）
    expect(screen.getByText("chat:orchestration.editor.addNode")).toBeTruthy();
    expect(
      screen.queryByText("chat:orchestration.editor.addLlmNode"),
    ).toBeNull();
    // 未选中 → 右侧面板图级分支（图属性/名称；输入变量编辑已迁 start 节点）
    expect(
      screen.getByText("chat:orchestration.editor.panelGraphTitle"),
    ).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.editor.nameLabel"),
    ).toBeTruthy();
    expect(
      screen.queryByText("chat:orchestration.editor.variablesLabel"),
    ).toBeNull();
    // 校验清单默认收起：仅摘要行常驻（key mock 直显，含 count 插值）；
    // 摘要行存在即证明空图的 schema 问题被检出（具体文案随清单收起）
    expect(
      screen.getByText("chat:orchestration.editor.issuesSummary"),
    ).toBeTruthy();
    expect(
      screen.queryByText("chat:orchestration.editor.issuesTitle"),
    ).toBeNull();
    // 校验问题不再禁用保存钮（点击时 toast 拦截，见下方专项用例）；
    // 空图草稿相对空基线已视为有变更 → 可点
    expect(saveButton().disabled).toBe(false);
  });

  it("画布添加 AI 节点出 node-2 并自动选中：面板出现节点字段；点 node-1 切换选中", () => {
    render(<GraphEditorView />);
    // 打开 Coze 式添加面板 → 点「AI」节点项（kind 名文案定位）
    fireEvent.click(screen.getByText("chat:orchestration.editor.addNode"));
    fireEvent.click(screen.getByText("chat:orchestration.editor.kindLlm"));
    // 自动选中新节点 → 面板节点分支（id Badge + 名称/提示词等字段标签）
    expect(screen.getByText("node-2")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.editor.nodeName")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.editor.prompt")).toBeTruthy();

    // 点画布上的 node-1 卡片（RF 节点壳 data-id）→ 面板切到该节点
    const nodeCard = document.querySelector('[data-id="node-1"]');
    expect(nodeCard).toBeTruthy();
    fireEvent.click(nodeCard as HTMLElement);
    expect(screen.getByText("node-1")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.editor.nodeName")).toBeTruthy();
  });

  it("选中节点 Cmd+C / Cmd+V 粘贴副本（id 避让 + 入撤销栈）", () => {
    render(<GraphEditorView />);
    // 添加 llm 节点（node-2，name 空——副本后缀语义归 model 层测试）并自动选中
    fireEvent.click(screen.getByText("chat:orchestration.editor.addNode"));
    fireEvent.click(screen.getByText("chat:orchestration.editor.kindLlm"));
    expect(document.querySelector('[data-id="node-2"]')).toBeTruthy();
    // 复制 → 粘贴 → 副本 node-3 落画布
    fireEvent.keyDown(window, { metaKey: true, key: "c" });
    fireEvent.keyDown(window, { metaKey: true, key: "v" });
    expect(document.querySelector('[data-id="node-3"]')).toBeTruthy();
    // 撤销一步：副本消失（粘贴进撤销栈），源节点保留
    fireEvent.keyDown(window, { metaKey: true, key: "z" });
    expect(document.querySelector('[data-id="node-3"]')).toBeNull();
    expect(document.querySelector('[data-id="node-2"]')).toBeTruthy();
  });

  it("选中 start 时 Cmd+C 拒绝复制（toast 提示），剪贴板保持空", () => {
    render(<GraphEditorView />);
    // 空图 start 节点 id 固定 "start"（node-1 是 llm 占位节点）
    const startCard = document.querySelector('[data-id="start"]');
    expect(startCard).toBeTruthy();
    fireEvent.click(startCard as HTMLElement);
    fireEvent.keyDown(window, { metaKey: true, key: "c" });
    expect(toast.error).toHaveBeenCalledWith(
      "chat:orchestration.editor.copyStartBlocked",
    );
    // 剪贴板空 → Cmd+V 无动作（画布不冒出副本）
    fireEvent.keyDown(window, { metaKey: true, key: "v" });
    expect(document.querySelector('[data-id="node-2"]')).toBeNull();
  });

  it("无选中 Cmd+C 不 toast；空剪贴板 Cmd+V 不粘贴", () => {
    render(<GraphEditorView />);
    fireEvent.keyDown(window, { metaKey: true, key: "c" });
    fireEvent.keyDown(window, { metaKey: true, key: "v" });
    expect(document.querySelector('[data-id="node-2"]')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("普通点击切换选中后多选集合重置：复制只带新焦点节点（不残留旧选中）", () => {
    render(<GraphEditorView />);
    // 添加 node-2（自动选中）→ 点 node-1 切换焦点 → 复制粘贴只出 1 个副本
    fireEvent.click(screen.getByText("chat:orchestration.editor.addNode"));
    fireEvent.click(screen.getByText("chat:orchestration.editor.kindLlm"));
    const node1 = document.querySelector('[data-id="node-1"]');
    fireEvent.click(node1 as HTMLElement);
    fireEvent.keyDown(window, { metaKey: true, key: "c" });
    fireEvent.keyDown(window, { metaKey: true, key: "v" });
    // 恰一个副本（node-3）；若 node-2 残留选中会贴出 node-3+node-4 两个
    expect(document.querySelector('[data-id="node-3"]')).toBeTruthy();
    expect(document.querySelector('[data-id="node-4"]')).toBeNull();
  });

  it("canvas⇄json 切换双向同步：新增节点序列化进源码；合法图往返切回画布", () => {
    // 其一：画布新增节点经切换序列化进 JSON 源码
    const { unmount } = render(<GraphEditorView />);
    fireEvent.click(screen.getByText("chat:orchestration.editor.addNode"));
    fireEvent.click(screen.getByText("chat:orchestration.editor.kindLlm"));
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeJson"));
    const jsonBox = screen
      .getAllByRole("textbox")
      .find((el) => (el as HTMLTextAreaElement).value.includes('"node-1"'));
    expect(jsonBox).toBeTruthy();
    expect((jsonBox as HTMLTextAreaElement).value).toContain('"node-2"');
    unmount();

    // 其二：合法图（模板预填）json → canvas 往返。空名节点按 parseOrKeep
    // 门禁禁切回（JSON 须过图 schema——既有语义，见 modeJson 切换钮禁用）
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    render(<GraphEditorView />);
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeJson"));
    const templateBox = screen
      .getAllByRole("textbox")
      .find((el) => (el as HTMLTextAreaElement).value.includes('"collect"'));
    expect(templateBox).toBeTruthy();
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeCanvas"));
    // 切回画布：添加节点主按钮回归，未选中态图级面板可见
    expect(screen.getByText("chat:orchestration.editor.addNode")).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.editor.panelGraphTitle"),
    ).toBeTruthy();
  });
});

describe("GraphEditorView 属性面板三态", () => {
  it("默认浮动态；收缩 → 把手常驻、面板隐藏；点把手回浮动", () => {
    render(<GraphEditorView />);
    // 默认 float：白底浮动卡片承载图级面板
    expect(document.querySelector('[data-panel-state="float"]')).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.editor.panelGraphTitle"),
    ).toBeTruthy();

    // 收缩：面板树常驻（hidden 显隐——useChatSend 卸载即断流，spec 5c），
    // 右缘双把手（属性 / AI 编排）常驻
    fireEvent.click(
      screen.getByRole("button", {
        name: "chat:orchestration.editor.panelCollapse",
      }),
    );
    const collapsedPanel = document.querySelector("[data-panel-state]");
    expect(collapsedPanel).toBeTruthy();
    expect(collapsedPanel?.className).toContain("hidden");
    // 面板内容仍挂载（不可见；jsdom 不计算 Tailwind，走 aria-label 精确取把手）
    expect(
      screen.getByText("chat:orchestration.editor.panelGraphTitle"),
    ).toBeTruthy();
    const propsHandle = document.querySelector(
      'button[aria-label="chat:orchestration.editor.panelSettings"]',
    );
    expect(propsHandle).toBeTruthy();
    // AI 编排把手并排常驻（新建图点击仅提示，不展开）
    expect(
      document.querySelector(
        'button[aria-label="chat:orchestration.editor.ai.tab"]',
      ),
    ).toBeTruthy();

    // 属性把手点开 → 回浮动（选中属性 tab，hidden 卸下）
    fireEvent.click(propsHandle);
    const floatedPanel = document.querySelector("[data-panel-state]");
    expect(floatedPanel?.className).not.toContain("hidden");
    expect(
      screen.getByText("chat:orchestration.editor.panelGraphTitle"),
    ).toBeTruthy();
  });

  it("新建（未保存）图可用 AI 编排：点 AI tab 直接切换且面板挂载（会话不绑定）", () => {
    render(<GraphEditorView />);
    // 头部 AI tab（新建图不再禁用——2026-11-18 用户裁定）
    fireEvent.click(
      screen.getByRole("button", {
        name: /chat:orchestration.editor.ai.tab/,
      }),
    );
    expect(screen.getByTestId("graph-ai-panel")).toBeTruthy();
    // 切回属性 tab，AI 面板仍常驻（hidden 显隐）
    fireEvent.click(
      screen.getByRole("button", {
        name: /chat:orchestration.editor.panelSettings/,
      }),
    );
    expect(screen.getByTestId("graph-ai-panel")).toBeTruthy();
  });

  it("平铺 ↔ 还原浮动：data-panel-state 随钮切换", () => {
    render(<GraphEditorView />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "chat:orchestration.editor.panelTile",
      }),
    );
    expect(document.querySelector('[data-panel-state="full"]')).toBeTruthy();
    // 平铺态仍有面板内容与收缩入口
    expect(
      screen.getByText("chat:orchestration.editor.panelGraphTitle"),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "chat:orchestration.editor.panelFloat",
      }),
    );
    expect(document.querySelector('[data-panel-state="float"]')).toBeTruthy();
  });
});

describe("GraphEditorView 校验拦截保存", () => {
  it("清单默认收起；有问题时保存可点，点击 → toast 提示并展开清单", () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    render(<GraphEditorView />);
    // 合法模板无校验问题：摘要行不出现
    expect(
      screen.queryByText("chat:orchestration.editor.issuesSummary"),
    ).toBeNull();

    // 清空名称制造 nameRequired（既有变更 → 保存钮可点）
    const nameInput = screen.getByPlaceholderText(
      "chat:orchestration.editor.namePlaceholder",
    );
    fireEvent.change(nameInput, { target: { value: "" } });
    expect(
      screen.getByText("chat:orchestration.editor.issuesSummary"),
    ).toBeTruthy();
    expect(saveButton().disabled).toBe(false);

    // 点保存被拦截：toast + 清单自动展开（issuesTitle 随展开出现）
    fireEvent.click(saveButton());
    expect(toast.error).toHaveBeenCalledWith(
      "chat:orchestration.editor.saveBlocked",
    );
    expect(
      screen.getByText("chat:orchestration.editor.issuesTitle"),
    ).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.editor.nameRequired"),
    ).toBeTruthy();
  });
  it("StrictMode 双挂载预填不丢：replace 清路由 state 后重挂载靠快照兜底", () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    // 首次挂载：预填成功（name=模板标题，画布出现模板节点）
    const { unmount } = render(<GraphEditorView />);
    const nameInput = () =>
      screen.getByPlaceholderText(
        "chat:orchestration.editor.namePlaceholder",
      ) as HTMLInputElement;
    expect(nameInput().value).toBe("tpl.title");
    expect(document.querySelector('[data-id="collect"]')).toBeTruthy();
    unmount();

    // 模拟预填消费 effect 的 navigate replace：路由 state 已清空，
    // StrictMode 重挂载的 useState 初始化器读不到 state——修复前预填
    // 丢失变空图，修复后 sessionStorage 快照兜底
    locationState.current = null;
    const second = render(<GraphEditorView />);
    expect(nameInput().value).toBe("tpl.title");
    expect(document.querySelector('[data-id="collect"]')).toBeTruthy();
    // 快照命中即删：第三次挂载（无 state 无快照）不再预填
    second.unmount();
    render(<GraphEditorView />);
    expect(nameInput().value).toBe("");
  });

  it("勾了等齐的节点在环上：校验清单报 waitForAllOnCycle", () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: loopJoinGraph,
      },
    };
    render(<GraphEditorView />);
    expect(
      screen.getByText("chat:orchestration.editor.issuesSummary"),
    ).toBeTruthy();
    fireEvent.click(saveButton());
    expect(toast.error).toHaveBeenCalledWith(
      "chat:orchestration.editor.saveBlocked",
    );
    expect(
      screen.getByText("chat:orchestration.validation.waitForAllOnCycle"),
    ).toBeTruthy();
  });
});

describe("GraphEditorView 保存时序", () => {
  it("新建保存：先等待 AI 会话绑定完成，再刷新列表并跳转（模型/历史不丢）", async () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    let finishBind: (() => void) | undefined;
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:create") {
        return Promise.resolve(savedRecord);
      }
      if (channel === "orchestration:bindAiSession") {
        return new Promise<void>((resolve) => {
          finishBind = resolve;
        });
      }
      return Promise.resolve(undefined);
    });
    render(<GraphEditorView />);
    await waitFor(() => expect(aiPanelProps.current).toBeTruthy());
    // 模拟新建期已产生 AI 会话（含已选模型与历史）
    act(() => aiPanelProps.current!.onBindingChange!(7));
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "orchestration:bindAiSession",
        42,
        7,
      ),
    );
    expect(invalidateMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalledWith(
      "/module/ai/graphs/42",
      expect.anything(),
    );
    act(() => finishBind?.());
    await waitFor(() => expect(invalidateMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/module/ai/graphs/42", {
        replace: true,
      }),
    );
  });

  it("create 保存：缓存失效完成后才 navigate（防错误态闪烁）", async () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    invokeMock.mockResolvedValue(savedRecord);
    let finishInvalidate: (() => void) | undefined;
    invalidateMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishInvalidate = resolve;
        }),
    );

    render(<GraphEditorView />);
    expect(saveButton().disabled).toBe(false);

    fireEvent.click(saveButton());
    await waitFor(() => expect(invalidateMock).toHaveBeenCalled());
    // 失效（重拉）未完成前不得导航——否则新路由 record 未就绪闪「不存在」
    expect(navigateMock).not.toHaveBeenCalledWith(
      "/module/ai/graphs/42",
      expect.anything(),
    );
    // 保存钮的保存不带来源：只有 AI 面板带 saveSource，主进程把它按手工记版本
    const createCall = invokeMock.mock.calls.find(
      ([channel]) => channel === "orchestration:create",
    );
    expect(createCall).toBeTruthy();
    expect(createCall![1]).not.toHaveProperty("saveSource");

    act(() => finishInvalidate?.());
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/module/ai/graphs/42", {
        replace: true,
      }),
    );
  });
});

/** 合法带 start 骨架的图：start 入口 + 单 llm（变量编辑即可直接保存） */
const startTemplateGraph = {
  version: 1,
  inputSchema: {},
  nodes: [
    { id: "start", name: "开始", kind: "start", variables: [] },
    {
      id: "collect",
      name: "收集",
      kind: "llm",
      modelId: 1,
      prompt: "收集",
      tools: false,
      outputMode: "text",
    },
  ],
  edges: [
    { from: "start", to: "collect" },
    { from: "collect", to: "END" },
  ],
};

describe("GraphEditorView start 节点编辑", () => {
  it("添加节点菜单 start 项：图内已有 start 时禁用（唯一入口）", () => {
    render(<GraphEditorView />); // 空图骨架自带 start 节点
    fireEvent.click(screen.getByText("chat:orchestration.editor.addNode"));
    const startItem = screen
      .getByText("chat:orchestration.editor.kindStart")
      .closest("button");
    expect(startItem).toBeTruthy();
    expect((startItem as HTMLButtonElement).disabled).toBe(true);
  });

  it("start 节点编辑变量 → 保存落库 graphJson 的 inputSchema 同步（试运行变量来源）", async () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: startTemplateGraph,
      },
    };
    invokeMock.mockResolvedValue(savedRecord);

    render(<GraphEditorView />);
    // 点画布 start 卡片 → 面板切换到开始节点字段区
    const startCard = document.querySelector('[data-id="start"]');
    expect(startCard).toBeTruthy();
    fireEvent.click(startCard as HTMLElement);
    expect(
      screen.getByText("chat:orchestration.editor.variablesLabel"),
    ).toBeTruthy();

    // StringListInput 输入 "topic,lang" 回车提交（逗号拆分提交）
    const varInput = screen.getByPlaceholderText(
      "chat:orchestration.editor.variablePlaceholder",
    );
    fireEvent.change(varInput, { target: { value: "topic,lang" } });
    fireEvent.keyDown(varInput, { key: "Enter" });

    // 保存 → 解析落库参数：inputSchema 与 start.variables 同一提交同步
    fireEvent.click(saveButton());
    await waitFor(() => expect(invalidateMock).toHaveBeenCalled());
    const createCall = invokeMock.mock.calls.find(
      ([channel]) => channel === "orchestration:create",
    );
    expect(createCall).toBeTruthy();
    const saved = JSON.parse(createCall![1].graphJson as string);
    expect(Object.keys(saved.inputSchema)).toEqual(["topic", "lang"]);
    expect(
      saved.nodes.find((node: { id: string }) => node.id === "start").variables,
    ).toEqual(["topic", "lang"]);
  });
});

describe("GraphEditorView AI 改动应用与落库", () => {
  const renamePrompt = {
    op: "updateNode",
    id: "collect",
    patch: { prompt: "改后的提示词" },
  };

  function updateCalls() {
    return invokeMock.mock.calls.filter(
      ([channel]) => channel === "orchestration:update",
    );
  }

  /** 既有图（id=42，version=1）+ 面板接线就位 */
  async function renderSavedGraph() {
    routeParams.current = "42";
    graphsList.current = [savedRecord];
    const view = render(<GraphEditorView />);
    await waitFor(() => expect(aiPanelProps.current?.onApplyOps).toBeTruthy());
    return view;
  }

  beforeEach(() => {
    invokeMock.mockImplementation(
      (channel: string, _id: number, params: { graphJson?: string }) => {
        if (channel === "orchestration:webhookStatus") {
          return Promise.resolve({ enabled: false, url: "" });
        }
        if (channel === "orchestration:update") {
          return Promise.resolve({
            ...savedRecord,
            version: 2,
            graphJson: params.graphJson,
          });
        }
        return Promise.resolve(undefined);
      },
    );
  });

  it("已有图：AI 变更单应用后自动保存——带版本号的 update", async () => {
    await renderSavedGraph();
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onApplyOps!([
        renamePrompt,
      ] as never[]);
    });
    expect(result).toEqual({ kind: "saved" });
    const [channel, id, params] = updateCalls()[0] ?? [];
    expect(channel).toBe("orchestration:update");
    expect(id).toBe(42);
    expect(params.version).toBe(1);
    // AI 面板的保存带来源 ai（只是版本历史里显示的来源标签）
    expect(params.saveSource).toBe("ai");
    const saved = JSON.parse(params.graphJson as string);
    expect(
      saved.nodes.find((node: { id: string }) => node.id === "collect").prompt,
    ).toBe("改后的提示词");
    // 保存后刷新列表（编辑器按 id:version 重载新基线）
    expect(invalidateMock).toHaveBeenCalledWith({
      queryKey: ["orchestration"],
    });
  });

  it("新建图：AI 变更单只落画布，不落库", async () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    render(<GraphEditorView />);
    await waitFor(() => expect(aiPanelProps.current?.onApplyOps).toBeTruthy());
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onApplyOps!([
        renamePrompt,
      ] as never[]);
    });
    expect(result).toEqual({ kind: "unsaved" });
    expect(updateCalls()).toHaveLength(0);
  });

  it("保存撞上版本冲突：结果标明是冲突、不谎报已保存；最新版本重载到位后才返回（回执上的「让 AI 重做」要以最新的图为基准）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:webhookStatus") {
        return Promise.resolve({ enabled: false, url: "" });
      }
      if (channel === "orchestration:update") {
        return Promise.reject(new Error("VERSION_CONFLICT"));
      }
      return Promise.resolve(undefined);
    });
    let finishReload: () => void = () => {};
    invalidateMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishReload = resolve;
        }),
    );
    await renderSavedGraph();
    let settled = false;
    const applying = aiPanelProps.current!.onApplyOps!([
      renamePrompt,
    ] as never[]).then((result) => {
      settled = true;
      return result;
    });
    await waitFor(() => expect(invalidateMock).toHaveBeenCalled());
    expect(settled).toBe(false);
    await act(async () => {
      // 重取成功：列表拿到别处改过的新版本
      graphsList.current = [{ ...savedRecord, version: 2 }];
      finishReload();
    });
    await expect(applying).resolves.toEqual({
      kind: "unsaved",
      // 冲突单独成一种原因：回执不说「画布已改、请再次保存」——画布上已经
      // 没有可保存的东西了
      reason: "conflict",
    });
    expect(toast.error).toHaveBeenCalledWith(
      "chat:orchestration.editor.ai.conflictTitle",
    );
  });

  it("撞上版本冲突但最新版本没取回：按保存出错返回——画布上还是这次改动，不说「已是最新版本」", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:webhookStatus") {
        return Promise.resolve({ enabled: false, url: "" });
      }
      if (channel === "orchestration:update") {
        return Promise.reject(new Error("VERSION_CONFLICT"));
      }
      return Promise.resolve(undefined);
    });
    await renderSavedGraph();
    // 重取失败（失效查询不抛错）：列表里的版本没有变化，画布不会重载
    queryDataMock.mockImplementation(() => [savedRecord]);
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onApplyOps!([
        renamePrompt,
      ] as never[]);
    });
    expect(result).toEqual({
      kind: "unsaved",
      reason: "error",
      message: "chat:orchestration.editor.ai.conflictReloadFailed",
    });
    expect(promptOnCanvas()).toBe("改后的提示词");
  });
  it("保存因为别的原因失败：带回原始原因（回执卡片上拼「保存失败：…」），不弹 toast", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:webhookStatus") {
        return Promise.resolve({ enabled: false, url: "" });
      }
      if (channel === "orchestration:update") {
        return Promise.reject(new Error("disk full"));
      }
      return Promise.resolve(undefined);
    });
    await renderSavedGraph();
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onApplyOps!([
        renamePrompt,
      ] as never[]);
    });
    expect(result).toEqual({
      kind: "unsaved",
      reason: "error",
      message: "disk full",
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("保存钮保存失败（非冲突）：提示带原始原因，保存钮恢复可点", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:webhookStatus") {
        return Promise.resolve({ enabled: false, url: "" });
      }
      if (channel === "orchestration:update") {
        return Promise.reject(new Error("disk full"));
      }
      return Promise.resolve(undefined);
    });
    vi.mocked(toast.error).mockClear();
    await renderSavedGraph();
    fireEvent.change(
      screen.getByPlaceholderText("chat:orchestration.editor.namePlaceholder"),
      { target: { value: "改个名" } },
    );
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("chat:orchestration.loadFailed"),
    );
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });

  it("已有图但名称被清空：回执说明缺名称，不说「工作流还没保存过」", async () => {
    await renderSavedGraph();
    fireEvent.change(
      screen.getByPlaceholderText("chat:orchestration.editor.namePlaceholder"),
      { target: { value: "" } },
    );
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onApplyOps!([
        renamePrompt,
      ] as never[]);
    });
    expect(result).toEqual({ kind: "unsaved", reason: "unnamed" });
    expect(updateCalls()).toHaveLength(0);
  });

  it("撤销时应用前的图没法落库（画布上有没配置完的节点）：画布回退但不再保存，回执说明原因", async () => {
    await renderSavedGraph();
    await act(async () => {
      await aiPanelProps.current!.onApplyOps!([renamePrompt] as never[]);
    });
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onUndo!("not json");
    });
    expect(result).toEqual({ kind: "unsaved", reason: "draft" });
    expect(updateCalls()).toHaveLength(1);
  });

  it("面板拿到的「本轮起点」在画布 ⇄ JSON 往返后不变（面板重挂载不重置，期间到达的回复回来仍算本轮）", async () => {
    await renderSavedGraph();
    const sessionStart = aiPanelProps.current?.autoApplyAfter;
    const migratedRef = aiPanelProps.current?.askMigratedRef;
    expect(typeof sessionStart).toBe("number");
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeJson"));
    expect(screen.queryByTestId("graph-ai-panel")).toBeNull();
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeCanvas"));
    expect(aiPanelProps.current?.autoApplyAfter).toBe(sessionStart);
    // 用户在面板里切走的模式同理：记录不能随面板重挂载清零
    expect(aiPanelProps.current?.askMigratedRef).toBe(migratedRef);
  });

  it("面板拿到的 isNew：新建图为 true，已有图为 false", async () => {
    render(<GraphEditorView />);
    await waitFor(() => expect(aiPanelProps.current).toBeTruthy());
    expect(aiPanelProps.current?.isNew).toBe(true);
    cleanup();
    await renderSavedGraph();
    expect(aiPanelProps.current?.isNew).toBe(false);
  });

  /** 画布上 collect 节点的提示词（经面板属性拿到的当前画布） */
  function promptOnCanvas(): string | undefined {
    const current = JSON.parse(aiPanelProps.current?.graphJson ?? "{}");
    return current.nodes?.find((node: { id: string }) => node.id === "collect")
      ?.prompt;
  }

  it("新建图上撤销：画布回退到应用前的图，不落库", async () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: validTemplateGraph,
      },
    };
    render(<GraphEditorView />);
    await waitFor(() => expect(aiPanelProps.current?.onApplyOps).toBeTruthy());
    await act(async () => {
      await aiPanelProps.current!.onApplyOps!([renamePrompt] as never[]);
    });
    expect(promptOnCanvas()).toBe("改后的提示词");
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onUndo!(
        JSON.stringify(validTemplateGraph),
      );
    });
    // 库里没有这一行，没什么可保存的——但画布必须是已经回退的
    expect(result).toEqual({ kind: "unsaved" });
    expect(promptOnCanvas()).toBe("收集 {{input.topic}}");
    expect(updateCalls()).toHaveLength(0);
  });

  it("撤销时工作流没有名称：画布照样回退，不落库", async () => {
    await renderSavedGraph();
    await act(async () => {
      await aiPanelProps.current!.onApplyOps!([renamePrompt] as never[]);
    });
    expect(promptOnCanvas()).toBe("改后的提示词");
    fireEvent.change(
      screen.getByPlaceholderText("chat:orchestration.editor.namePlaceholder"),
      { target: { value: "" } },
    );
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onUndo!(
        JSON.stringify(validTemplateGraph),
      );
    });
    expect(result).toEqual({ kind: "unsaved", reason: "unnamed" });
    expect(promptOnCanvas()).toBe("收集 {{input.topic}}");
    expect(updateCalls()).toHaveLength(1);
  });

  it("撤销时保存出错：画布照样回退，回执带原因", async () => {
    let updates = 0;
    invokeMock.mockImplementation(
      (channel: string, _id: number, params: { graphJson?: string }) => {
        if (channel === "orchestration:webhookStatus") {
          return Promise.resolve({ enabled: false, url: "" });
        }
        if (channel === "orchestration:update") {
          updates += 1;
          return updates === 1
            ? Promise.resolve({
                ...savedRecord,
                version: 2,
                graphJson: params.graphJson,
              })
            : Promise.reject(new Error("disk full"));
        }
        return Promise.resolve(undefined);
      },
    );
    await renderSavedGraph();
    await act(async () => {
      await aiPanelProps.current!.onApplyOps!([renamePrompt] as never[]);
    });
    expect(promptOnCanvas()).toBe("改后的提示词");
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onUndo!(
        JSON.stringify(validTemplateGraph),
      );
    });
    expect(result).toEqual({
      kind: "unsaved",
      reason: "error",
      message: "disk full",
    });
    expect(promptOnCanvas()).toBe("收集 {{input.topic}}");
  });
  it("撤销：画布回退到应用前的图并再次保存", async () => {
    await renderSavedGraph();
    await act(async () => {
      await aiPanelProps.current!.onApplyOps!([renamePrompt] as never[]);
    });
    await act(async () => {
      await aiPanelProps.current!.onUndo!(JSON.stringify(validTemplateGraph));
    });
    const calls = updateCalls();
    expect(calls).toHaveLength(2);
    const undone = JSON.parse(calls[1][2].graphJson as string);
    expect(
      undone.nodes.find((node: { id: string }) => node.id === "collect").prompt,
    ).toBe("收集 {{input.topic}}");
    // 库里回退了，画布也要回退（不靠「保存后重载」间接回退）
    expect(promptOnCanvas()).toBe("收集 {{input.topic}}");
  });

  it("应用并保存后列表刷新、画布按新版本重载：面板拿到的仍是应用后的图——回执卡片的撤销基准不失效", async () => {
    const view = await renderSavedGraph();
    const undoButton = () =>
      screen.getByRole("button", {
        name: "chat:orchestration.editor.undo",
      }) as HTMLButtonElement;
    await act(async () => {
      await aiPanelProps.current!.onApplyOps!([renamePrompt] as never[]);
    });
    expect(undoButton().disabled).toBe(false);
    // 列表失效重取拿到新版本记录 → 编辑器按 id:version 重载画布
    graphsList.current = [
      {
        ...savedRecord,
        version: 2,
        graphJson: updateCalls()[0][2].graphJson as string,
      },
    ];
    view.rerender(<GraphEditorView />);
    // 重载确实发生：撤销栈随之清空
    await waitFor(() => expect(undoButton().disabled).toBe(true));
    await waitFor(() =>
      expect(aiPanelProps.current!.graphJson).toContain("改后的提示词"),
    );
    // 与回执卡片记下的「应用后的图」走同一条管线：须逐字节一致，卡片上的
    // 撤销才可用
    const expected = validateGraph(
      normalizeGraph(
        applyGraphOps(validTemplateGraph, [renamePrompt] as never[]),
      ),
    );
    expect(expected.ok).toBe(true);
    if (expected.ok) {
      expect(aiPanelProps.current!.graphJson).toBe(
        serializeGraph(expected.value),
      );
    }
  });

  it("候选图不过校验：不落画布不落库，返回 rejected", async () => {
    await renderSavedGraph();
    let result: unknown;
    await act(async () => {
      result = await aiPanelProps.current!.onApplyOps!([
        {
          op: "addNode",
          node: { ...validTemplateGraph.nodes[1], id: "orphan" },
        },
      ] as never[]);
    });
    expect(result).toEqual({ kind: "rejected" });
    expect(updateCalls()).toHaveLength(0);
    expect(toast.error).toHaveBeenCalledWith(
      "chat:orchestration.editor.ai.applyBlocked",
    );
  });
});

describe("GraphEditorView 历史版本入口", () => {
  const versionsButtonName = "chat:orchestration.versions.open";
  const versionsButton = () =>
    screen.getByRole("button", {
      name: versionsButtonName,
    }) as HTMLButtonElement;
  /** JSON 源码模式的文本框（aria-label 与模式切换钮同一句话） */
  const jsonBox = () =>
    screen.getByRole("textbox", {
      name: "chat:orchestration.editor.modeJson",
    }) as HTMLTextAreaElement;
  const undoButton = () =>
    screen.getByRole("button", {
      name: "chat:orchestration.editor.undo",
    }) as HTMLButtonElement;
  const nameInput = () =>
    screen.getByPlaceholderText(
      "chat:orchestration.editor.namePlaceholder",
    ) as HTMLInputElement;

  /** 既有图（id=42，version=1）打开编辑器，等记录装载完（名称到位） */
  async function renderSavedGraph(): Promise<RenderResult> {
    routeParams.current = "42";
    graphsList.current = [savedRecord];
    const view = render(<GraphEditorView />);
    await waitFor(() => expect(nameInput().value).toBe(savedRecord.name));
    return view;
  }

  /** 列表换成新版本的记录（图内容换成 graphJson）→ 编辑器按 id:version 重载 */
  async function reloadWith(
    view: RenderResult,
    graphJson: string,
    version: number,
  ): Promise<void> {
    graphsList.current = [{ ...savedRecord, version, graphJson }];
    view.rerender(<GraphEditorView />);
    await act(async () => {});
  }

  /** 文本框里的图改一处提示词后的 JSON 文本（两空格缩进）。从编辑器写进文本框
   *  的那一份出发改——已是规范形，重载后文本框里该是同一段文本 */
  function withCollectPrompt(source: string, prompt: string): string {
    const parsed = JSON.parse(source) as {
      nodes: Array<{ id: string; prompt?: string }>;
    };
    const collect = parsed.nodes.find((node) => node.id === "collect");
    if (!collect) {
      throw new Error("夹具里没有 collect 节点");
    }
    collect.prompt = prompt;
    return JSON.stringify(parsed, null, 2);
  }

  /** 同一份图、两空格缩进、顶层键换个次序——内容相同，文本不同 */
  function twoSpaceReordered(text: string): string {
    const { nodes, edges, inputSchema, version } = JSON.parse(text) as {
      nodes: unknown;
      edges: unknown;
      inputSchema: unknown;
      version: unknown;
    };
    return JSON.stringify({ nodes, edges, inputSchema, version }, null, 2);
  }

  beforeEach(() => {
    invokeMock.mockImplementation(
      (
        channel: string,
        _id: number,
        params: { graphJson?: string; name?: string },
      ) => {
        if (channel === "orchestration:webhookStatus") {
          return Promise.resolve({ enabled: false, url: "" });
        }
        // 保存的回包：库里存的就是送上去的那一份，版本 +1
        if (channel === "orchestration:update") {
          return Promise.resolve({
            ...savedRecord,
            name: params.name ?? savedRecord.name,
            version: 2,
            graphJson: params.graphJson,
          });
        }
        return Promise.resolve(undefined);
      },
    );
  });

  // 远程用例的断言失败、漏了在用例末切回时，不把远程态串给后面的用例
  afterEach(() => {
    useHostStore.getState().switchHost({ kind: "local" });
  });

  it("已有图出「历史版本」按钮，点开把 open 交给对话框；新建图时按钮禁用", async () => {
    const view = await renderSavedGraph();
    expect(versionsButton().disabled).toBe(false);
    expect(versionsDialogProps.current?.open).toBe(false);
    fireEvent.click(versionsButton());
    expect(versionsDialogProps.current?.open).toBe(true);
    view.unmount();
    versionsDialogProps.current = null;

    // 新建图：按钮在但禁用，对话框不挂
    routeParams.current = "new";
    graphsList.current = [];
    render(<GraphEditorView />);
    expect(versionsButton().disabled).toBe(true);
    expect(versionsDialogProps.current).toBeNull();
  });

  it("远程主机下不出这颗按钮", async () => {
    // 远程主机的 webhook 状态走 server:* 信封
    invokeMock.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === "server:webhookStatus"
          ? { body: { success: true, data: { enabled: false, url: "" } } }
          : undefined,
      ),
    );
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    await renderSavedGraph();
    expect(
      screen.queryByRole("button", { name: versionsButtonName }),
    ).toBeNull();
    // 旁边的「运行历史」照旧——只有这一颗跟着主机隐藏
    expect(
      screen.getByRole("button", { name: "chat:orchestration.runs.title" }),
    ).toBeTruthy();
    act(() => useHostStore.getState().switchHost({ kind: "local" }));
    // 切回本机：按钮回来
    expect(versionsButton().disabled).toBe(false);
  });

  it("canRestore：没有未保存的修改为真；改了名称为假；保存成功后回到真", async () => {
    await renderSavedGraph();
    expect(versionsDialogProps.current?.canRestore).toBe(true);
    fireEvent.change(nameInput(), { target: { value: "改个名" } });
    expect(versionsDialogProps.current?.canRestore).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "chat:orchestration.editor.saved",
      ),
    );
    await waitFor(() =>
      expect(versionsDialogProps.current?.canRestore).toBe(true),
    );
  });

  it("expectedVersion 是图记录的版本号", async () => {
    const view = await renderSavedGraph();
    expect(versionsDialogProps.current?.expectedVersion).toBe(1);
    await reloadWith(view, savedRecord.graphJson, 3);
    expect(versionsDialogProps.current?.expectedVersion).toBe(3);
  });

  it("JSON 模式下外部改动到来（含恢复）：文本框换成重载后的内容，保存钮回到禁用", async () => {
    const view = await renderSavedGraph();
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeJson"));
    const reloaded = withCollectPrompt(jsonBox().value, "别处改过的提示词");
    // 别处落库的图常是紧凑的 JSON（对话助手 / 导入）；文本框里换成的是它的规范形
    const stored = JSON.stringify(JSON.parse(reloaded));
    expect(stored).not.toBe(reloaded);
    await reloadWith(view, stored, 2);
    expect(jsonBox().value).toBe(reloaded);
    expect(saveButton().disabled).toBe(true);
  });

  it("JSON 模式下自己保存成功后：重载不改文本框的排版", async () => {
    const view = await renderSavedGraph();
    // 画布上先做一步进撤销栈的改动：重载会清撤销栈——用它证明重载确实发生了
    fireEvent.click(
      screen.getByRole("button", {
        name: "chat:orchestration.editor.autoLayout",
      }),
    );
    expect(undoButton().disabled).toBe(false);
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeJson"));
    fireEvent.change(jsonBox(), {
      target: { value: withCollectPrompt(jsonBox().value, "自己改的提示词") },
    });
    // 保存的回包是紧凑的 JSON
    const saved = { sent: "", response: "" };
    invokeMock.mockImplementation(
      (channel: string, _id: number, params: { graphJson?: string }) => {
        if (channel === "orchestration:update") {
          saved.sent = params.graphJson ?? "";
          saved.response = JSON.stringify(JSON.parse(saved.sent));
          return Promise.resolve({
            ...savedRecord,
            version: 2,
            graphJson: saved.response,
          });
        }
        return Promise.resolve(
          channel === "orchestration:webhookStatus"
            ? { enabled: false, url: "" }
            : undefined,
        );
      },
    );
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "chat:orchestration.editor.saved",
      ),
    );
    await act(async () => {});
    const afterSave = jsonBox().value;
    // 保存回包进了文本框——编辑器把它写成规范形（两空格缩进），不是回包的原文
    expect(afterSave).toBe(saved.sent);
    expect(afterSave).not.toBe(saved.response);

    // 随后列表重取：同一份图、两空格缩进（键序与文本框里那一份不同），版本 +1
    const listed = twoSpaceReordered(afterSave);
    expect(listed).not.toBe(afterSave);
    await reloadWith(view, listed, 2);
    expect(undoButton().disabled).toBe(true);
    expect(jsonBox().value).toBe(afterSave);
  });

  it("JSON 模式下文本框有未保存的修改时来了外部改动：文本框被换成重载后的内容", async () => {
    const view = await renderSavedGraph();
    fireEvent.click(screen.getByText("chat:orchestration.editor.modeJson"));
    const loaded = jsonBox().value;
    fireEvent.change(jsonBox(), {
      target: { value: withCollectPrompt(loaded, "没保存的改动") },
    });
    expect(saveButton().disabled).toBe(false);
    const external = withCollectPrompt(loaded, "别处改过的提示词");
    await reloadWith(view, external, 2);
    expect(jsonBox().value).toBe(external);
    // 不留下「看着能保存、一保存写回旧内容」的状态
    expect(saveButton().disabled).toBe(true);

    // 文本框解析不了时同样被换成重载后的内容
    fireEvent.change(jsonBox(), { target: { value: "不是 JSON" } });
    expect(saveButton().disabled).toBe(false);
    const externalAgain = withCollectPrompt(loaded, "别处又改了一次的提示词");
    await reloadWith(view, externalAgain, 3);
    expect(jsonBox().value).toBe(externalAgain);
    expect(saveButton().disabled).toBe(true);
  });
});
