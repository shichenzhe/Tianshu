// @vitest-environment jsdom
/**
 * uitest 任务前端（uitest 二期 T5）：
 * - 类型三选互斥：切 uitest 隐藏 prompt/模型区与权限警告，显用例多选 +
 *   failFast/observe 开关；切回 prompt 恢复（mock 骨架照
 *   tests/ai/create-task-project.test.tsx）
 * - 用例多选固化 caseIds 快照：勾选经 UitestApi.caseList(workspaceId) 拉
 *   的用例行，提交载荷 uitestTargetJson 为所选 id 快照
 * - min 1 拒绝（Review Focus 1 前端面，zod caseIds min 1）：零勾选确认
 *   钮禁用；validateTaskForm 纯函数同断言
 * - 远端主机门控：activeHost=remote 时 uitest 选项禁选 + 提示（server 无
 *   uitest 执行，远端创建会被 prompt 臂静默兜转——T1 concern 2）
 * - 编辑恒带全量面（T1 concern 3 钉住）：TaskDetailView uitest 任务保存
 *   载荷恒带 uitestTargetJson（updateTask 全量语义漏传会清空快照）
 */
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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

vi.mock("@/i18n", () => ({
  default: { t: (key: string) => key },
}));

const automationApiMock = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  stat: vi.fn(),
}));
vi.mock("../../src-react/domains/ai/automation/api/automation.api", () => ({
  AutomationApi: automationApiMock,
}));

vi.mock("@/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { caseList: vi.fn() },
}));

// IPC 桩：弹窗经 useGraphs 触达 invoke/on，jsdom 无 window.ipcRenderer
vi.mock("@/lib/ipc", () => ({
  invoke: vi.fn().mockResolvedValue([]),
  on: vi.fn(() => () => {}),
  send: vi.fn(),
  once: vi.fn(),
  removeAllListeners: vi.fn(),
}));

// TaskPromptInput 重交互替身：prompt 受控回写
vi.mock(
  "../../src-react/domains/ai/automation/components/TaskPromptInput",
  () => ({
    default: ({
      value,
      onChange,
    }: {
      value: string;
      onChange: (v: string) => void;
    }) => (
      <textarea
        aria-label="prompt-stub"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    ),
  }),
);

// 详情页重依赖替身：运行历史（本文件目标在左栏表单）与调度弹窗
vi.mock(
  "../../src-react/domains/ai/automation/components/RunHistoryPanel",
  () => ({ default: () => <div data-testid="run-history-stub" /> }),
);
vi.mock(
  "../../src-react/domains/ai/automation/components/ScheduleDialog",
  () => ({ ScheduleDialog: () => <div /> }),
);
vi.mock("../../src-react/domains/ai/chat/components/PermissionCapsule", () => ({
  default: () => <div data-testid="permission-stub" />,
}));

import { CreateTaskDialog } from "../../src-react/domains/ai/automation/components/CreateTaskDialog";
import TaskDetailView from "../../src-react/domains/ai/automation/views/TaskDetailView";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import type { WorkspaceRecord } from "@/domains/ai/api/workspace.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import {
  buildInitialValues,
  buildTaskParams,
  validateTaskForm,
} from "../../src-react/domains/ai/automation/lib/task-form";
import type { TaskRecord } from "../../src-react/domains/ai/automation/api/automation.api";

const CASES = [
  { id: 1, name: "登录冒烟" },
  { id: 2, name: "表单校验" },
  { id: 3, name: "下单链路" },
];

function caseRowFixture(id: number, name: string) {
  return {
    id,
    userId: 1,
    workspaceId: 30,
    name,
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    tagsJson: JSON.stringify(id === 1 ? ["冒烟", "核心"] : ["核心"]),
    enabled: true,
    storageStateRelPath: null,
    createdBySessionId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
  };
}

const WORKSPACES: WorkspaceRecord[] = [
  {
    id: 30,
    name: "研发空间",
    defaultModelId: 5,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  },
];

/** 双空间候选（Important 1 切换测试用） */
const TWO_WORKSPACES: WorkspaceRecord[] = [
  ...WORKSPACES,
  {
    id: 40,
    name: "另一空间",
    defaultModelId: null,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  },
];

/** uitest 任务夹具（detail 编辑回填用）：快照 [3,1] + failFast/observe 开 */
const UITEST_TASK = {
  id: 9,
  name: "夜间回归",
  prompt: "UI 测试回归：夜间回归",
  workspaceId: 30,
  workspaceName: "研发空间",
  source: "local" as const,
  modelId: 0,
  targetKind: "uitest" as const,
  graphId: null,
  eventJson: null,
  scheduleJson: JSON.stringify({
    mode: "periodic",
    kind: "daily",
    time: "09:00",
  }),
  scheduleText: "每天 09:00",
  missedPolicy: "skip" as const,
  catchUpLimit: 1,
  accessMode: "default" as const,
  enabled: true,
  status: "active" as const,
  projectId: null,
  uitestTargetJson: JSON.stringify({
    caseIds: [3, 1],
    failFast: true,
    observe: true,
  }),
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
} as TaskRecord;

const PROJECT = { id: 11, workspaceId: 30, workspaceName: "研发空间" };

function renderDialog(project?: typeof PROJECT) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <CreateTaskDialog open onOpenChange={() => {}} project={project} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** 详情页须带路由参数渲染（MemoryRouter + Routes 注 useParams，照
 *  tests/uitest/case-detail-view.test.tsx 先例）；HeaderHost 探针渲染
 *  usePageHeader trailing（顶栏保存钮由 store 承载，不在视图自身 DOM） */
function renderDetailAt(taskId: number) {
  function HeaderHost() {
    const slot = usePageHeaderStore((s) => s.slot);
    return <>{slot?.trailing}</>;
  }
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[`/module/ai/automation/task/${taskId}`]}>
        <Routes>
          <Route
            path="/module/ai/automation/task/:id"
            element={<TaskDetailView />}
          />
        </Routes>
        <HeaderHost />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const targetButton = (kind: string) =>
  screen.getByRole("button", {
    name: `chat:automation.create.target${kind[0].toUpperCase()}${kind.slice(1)}`,
  });

/** 工作空间 Select 触发器（combobox 可访问名） */
const getWorkspaceTrigger = () =>
  screen.getByRole("combobox", {
    name: "chat:automation.create.workspace",
  }) as HTMLButtonElement;

/** Radix Select 选项切换：mouse pointerDown 展开 + click 选中（照
 *  tests/ai/create-task-project.test.tsx 先例） */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: {
      chat: true,
      provider: true,
      session: true,
      assistant: true,
      skills: true,
      permission: true,
      usage: true,
      files: true,
      graph: true,
      runSessions: true,
      hooks: true,
    },
  });
  vi.mocked(WorkspaceApi.list).mockReset().mockResolvedValue(WORKSPACES);
  vi.mocked(UitestApi.caseList)
    .mockReset()
    .mockImplementation(async (workspaceId: number) =>
      workspaceId === 30 ? CASES.map((c) => caseRowFixture(c.id, c.name)) : [],
    );
  automationApiMock.create.mockResolvedValue({ id: 1 } as never);
  automationApiMock.stat.mockResolvedValue(undefined as never);
});

afterEach(cleanup);

describe("CreateTaskDialog 类型三选互斥", () => {
  it("切 uitest：prompt/模型区与权限警告隐藏，显用例多选 + failFast/observe", async () => {
    // 项目预设锁定空间 30：用例列表按空间拉取可即时出勾选行
    renderDialog(PROJECT);
    await screen.findByRole("dialog");
    expect(screen.getByLabelText("prompt-stub")).toBeTruthy();
    fireEvent.click(targetButton("uitest"));
    expect(screen.queryByLabelText("prompt-stub")).toBeNull();
    // 用例多选（caseList 按 workspaceId 拉取）与两开关在场
    expect(
      await screen.findByRole("checkbox", { name: "登录冒烟" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("switch", {
        name: "chat:automation.create.uitestFailFast",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("switch", {
        name: "chat:automation.create.uitestObserve",
      }),
    ).toBeTruthy();
    // 权限警告（fullAccess）该 kind 隐藏（spec §6 accessMode 无意义）
    expect(
      screen.queryByText("chat:automation.create.fullAccessWarn"),
    ).toBeNull();
    // 标签筛选辅助在场（tag 筛选）
    expect(screen.getByRole("button", { name: "冒烟" })).toBeTruthy();
    // 切回 prompt：表单互斥恢复
    fireEvent.click(targetButton("prompt"));
    expect(screen.getByLabelText("prompt-stub")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "登录冒烟" })).toBeNull();
  });

  it("远端主机门控：uitest 选项禁选 + 提示（server 无 uitest 执行）", async () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
      caps: {
        chat: true,
        provider: true,
        session: true,
        assistant: true,
        skills: true,
        permission: true,
        usage: true,
        files: false,
        graph: true,
        runSessions: false,
        hooks: false,
      },
    });
    renderDialog();
    await screen.findByRole("dialog");
    const btn = targetButton("uitest");
    expect(btn.disabled).toBe(true);
    expect(
      screen.getByText("chat:automation.create.uitestRemoteHint"),
    ).toBeTruthy();
    // prompt/graph 仍可选
    expect(targetButton("prompt").disabled).toBe(false);
    expect(targetButton("graph").disabled).toBe(false);
  });
});

describe("CreateTaskDialog 用例多选固化 caseIds", () => {
  it("勾选两用例提交：payload targetKind=uitest + uitestTargetJson 快照", async () => {
    renderDialog(PROJECT);
    await screen.findByRole("dialog");
    fireEvent.click(targetButton("uitest"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "登录冒烟" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "表单校验" }));
    fireEvent.change(
      screen.getByPlaceholderText("chat:automation.create.namePlaceholder"),
      { target: { value: "夜间回归" } },
    );
    // 标签筛选辅助：点「冒烟」后仅剩登录冒烟可见，取消筛选恢复
    fireEvent.click(screen.getByRole("button", { name: "冒烟" }));
    expect(screen.queryByRole("checkbox", { name: "表单校验" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "冒烟" }));
    expect(screen.getByRole("checkbox", { name: "表单校验" })).toBeTruthy();

    const confirm = screen.getByRole("button", {
      name: "common:confirm",
    }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(automationApiMock.create).toHaveBeenCalledTimes(1),
    );
    const params = automationApiMock.create.mock.calls[0][0];
    expect(params.targetKind).toBe("uitest");
    expect(params.uitestTargetJson).toBeTruthy();
    const target = JSON.parse(params.uitestTargetJson);
    // 选择固化为 caseIds 快照（勾选顺序）
    expect(target.caseIds).toEqual([1, 2]);
    expect(target.failFast).toBe(false);
    expect(target.observe).toBe(false);
    // R16：prompt 清空（后端落自动描述串）、modelId 哨兵 0、graphId 不带
    expect(params.prompt).toBe("");
    expect(params.modelId).toBe(0);
    expect(params.graphId).toBeUndefined();
  });

  it("min 1 拒绝（Review Focus 1）：零勾选确认禁用 + validateTaskForm 拒", async () => {
    renderDialog(PROJECT);
    await screen.findByRole("dialog");
    fireEvent.click(targetButton("uitest"));
    fireEvent.change(
      screen.getByPlaceholderText("chat:automation.create.namePlaceholder"),
      { target: { value: "夜间回归" } },
    );
    await screen.findByRole("checkbox", { name: "登录冒烟" });
    const confirm = screen.getByRole("button", {
      name: "common:confirm",
    }) as HTMLButtonElement;
    await waitFor(() => {
      expect(confirm.disabled).toBe(true);
    });
    // 纯函数同口径（zod caseIds min 1）
    const values = buildInitialValues({}, (k) => k);
    expect(
      validateTaskForm(
        {
          ...values,
          targetKind: "uitest",
          uitestTarget: { caseIds: [], failFast: false, observe: false },
        },
        undefined,
      ),
    ).toBe("uitestCaseIds");
    expect(
      validateTaskForm(
        {
          ...values,
          targetKind: "uitest",
          uitestTarget: { caseIds: [1], failFast: false, observe: false },
        },
        undefined,
      ),
    ).toBe("ok");
  });

  it("task-form：编辑回填解析 uitestTargetJson + buildParams 恒带全量面", () => {
    const values = buildInitialValues({ task: UITEST_TASK }, (k) => k);
    expect(values.targetKind).toBe("uitest");
    expect(values.uitestTarget).toEqual({
      caseIds: [3, 1],
      failFast: true,
      observe: true,
    });
    const params = buildTaskParams(values, (k) => k);
    expect(params.targetKind).toBe("uitest");
    expect(JSON.parse(params.uitestTargetJson ?? "")).toEqual({
      caseIds: [3, 1],
      failFast: true,
      observe: true,
    });
  });

  it("task-form：缺布尔的存量行（手写 DB 数据）parse 回填草稿不回落空（Minor 2）", () => {
    // 后端 parseUitestTarget 两布尔 .default(false)；前端 schema 同口径——
    // {"caseIds":[1,2]} 这类缺布尔行编辑时回填 false，不回落空草稿
    const values = buildInitialValues(
      { task: { ...UITEST_TASK, uitestTargetJson: '{"caseIds":[3,1]}' } },
      (k) => k,
    );
    expect(values.targetKind).toBe("uitest");
    expect(values.uitestTarget).toEqual({
      caseIds: [3, 1],
      failFast: false,
      observe: false,
    });
  });

  it("task-form：uitestTargetJson 携 varsOverride 编辑回填保留（EN2 调度覆盖层不因编辑静默丢失——zod strip 面钉住）", () => {
    // 编辑 UI 产生面后置（批 7），但外部来源（未来 UI/AI 产）落的
    // varsOverride 经编辑往返不得被前端 draft schema 剥键
    const values = buildInitialValues(
      {
        task: {
          ...UITEST_TASK,
          uitestTargetJson: '{"caseIds":[3,1],"varsOverride":{"env":"prod"}}',
        },
      },
      (k) => k,
    );
    expect(values.uitestTarget).toEqual({
      caseIds: [3, 1],
      failFast: false,
      observe: false,
      varsOverride: { env: "prod" },
    });
    const params = buildTaskParams(values, (k) => k);
    expect(JSON.parse(params.uitestTargetJson ?? "")).toEqual({
      caseIds: [3, 1],
      failFast: false,
      observe: false,
      varsOverride: { env: "prod" },
    });
  });
});

describe("工作空间切换清空用例草稿（Review Important 1）", () => {
  it("选用例后切空间：草稿 caseIds 清空——提交被 min 1 拦 + 错误文案可见", async () => {
    vi.mocked(WorkspaceApi.list).mockResolvedValue(TWO_WORKSPACES);
    renderDialog();
    await screen.findByRole("dialog");
    // 先选空间 30（用例列表按空间拉取）
    await selectOption(getWorkspaceTrigger(), "研发空间");
    fireEvent.click(targetButton("uitest"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "登录冒烟" }));
    fireEvent.change(
      screen.getByPlaceholderText("chat:automation.create.namePlaceholder"),
      { target: { value: "夜间回归" } },
    );
    // 切空间 40：草稿 caseIds 清空（跨空间 id 不静默携带——执行面
    // loadCase 无空间过滤，残留即静默跨空间执行）
    await selectOption(getWorkspaceTrigger(), "另一空间");
    // 用例列表换轨 caseList(40)=[]：残留勾选行不可见不可取消
    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: "登录冒烟" })).toBeNull(),
    );
    const confirm = screen.getByRole("button", {
      name: "common:confirm",
    }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(true));
    // caseIds 清空后 errUitestCaseIds 文案经 form.error 模板接线
    expect(
      screen.getByText("chat:automation.create.errUitestCaseIds"),
    ).toBeTruthy();
  });

  it("未选空间：显「请先选择工作空间」引导文案，不显空态误导文案（Minor 2）", async () => {
    renderDialog();
    // open 时 workspaces 查询发起但 workspaceId 初值 null——未选空间
    await screen.findByRole("dialog");
    fireEvent.click(targetButton("uitest"));
    expect(
      screen.getByText("chat:automation.create.uitestPickWorkspace"),
    ).toBeTruthy();
    expect(
      screen.queryByText("chat:automation.create.uitestCaseEmpty"),
    ).toBeNull();
  });

  it("空态「去创建用例」跳用例库的新地址 /module/ai/uitest/cases（DR 批1 路由改造后）", async () => {
    vi.mocked(WorkspaceApi.list).mockResolvedValue(TWO_WORKSPACES);
    function LocationProbe() {
      const { pathname } = useLocation();
      return <span data-testid="location-pathname">{pathname}</span>;
    }
    // 探针与对话框同挂在一个 MemoryRouter 下（对话框在门户里，仍是同一棵
    // React 树、同一个路由上下文）
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter initialEntries={["/module/ai/automation"]}>
          <LocationProbe />
          <CreateTaskDialog open onOpenChange={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("dialog");
    // 空间 40 的用例列表为空 → 空态
    await selectOption(getWorkspaceTrigger(), "另一空间");
    fireEvent.click(targetButton("uitest"));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "chat:automation.create.uitestGoCreate",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("location-pathname").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });
});

describe("TaskDetailView uitest 编辑", () => {
  it("编辑回填勾选态；保存恒带 uitestTargetJson 全量面（T1 concern 3）", async () => {
    automationApiMock.list.mockResolvedValue([UITEST_TASK]);
    renderDetailAt(9);
    const ariaOf = (name: string) =>
      (
        screen.getByRole("checkbox", { name }) as HTMLButtonElement
      ).getAttribute("aria-checked");
    // 回填：快照 [3,1] 对应用例勾选态（Radix Checkbox 为 button，读 aria-checked）
    expect(
      await screen.findByRole("checkbox", { name: "登录冒烟" }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(ariaOf("登录冒烟")).toBe("true");
    });
    expect(ariaOf("下单链路")).toBe("true");
    // 未选：快照 [3,1] 不含用例 2
    expect(ariaOf("表单校验")).toBe("false");
    // failFast 开关回填（observe 同快照 true，一并列断言）
    await waitFor(() => {
      expect(
        (
          screen.getByRole("switch", {
            name: "chat:automation.create.uitestFailFast",
          }) as HTMLButtonElement
        ).getAttribute("aria-checked"),
      ).toBe("true");
      expect(
        (
          screen.getByRole("switch", {
            name: "chat:automation.create.uitestObserve",
          }) as HTMLButtonElement
        ).getAttribute("aria-checked"),
      ).toBe("true");
    });
    // prompt/模型区与执行权限区该 kind 隐藏
    expect(screen.queryByLabelText("prompt-stub")).toBeNull();
    expect(screen.queryByTestId("permission-stub")).toBeNull();

    // 改动一项（勾选「表单校验」）使 isDirty，保存载荷恒带 uitestTargetJson
    fireEvent.click(screen.getByRole("checkbox", { name: "表单校验" }));
    const save = screen.getByRole("button", {
      name: "chat:automation.detail.save",
    }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() =>
      expect(automationApiMock.update).toHaveBeenCalledTimes(1),
    );
    const [id, params] = automationApiMock.update.mock.calls[0];
    expect(id).toBe(9);
    expect(params.targetKind).toBe("uitest");
    // 恒带全量面：勾选按快照 [3,1] + 新勾 2 → [3,1,2]
    expect(JSON.parse(params.uitestTargetJson).caseIds).toEqual([3, 1, 2]);
  });
});

describe("UitestTargetFields 停用用例行（Minor 3）", () => {
  it("enabled=false 行降样（opacity）+ 停用徽标，不禁选——仍可勾选进快照", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRowFixture(1, "登录冒烟"),
      { ...caseRowFixture(2, "停用用例"), enabled: false },
    ]);
    renderDialog(PROJECT);
    await screen.findByRole("dialog");
    fireEvent.click(targetButton("uitest"));
    const disabledCheckbox = await screen.findByRole("checkbox", {
      name: "停用用例",
    });
    // 停用徽标在场（t 桩返回 key 原文）
    expect(
      screen.getByText("chat:automation.create.uitestCaseDisabled"),
    ).toBeTruthy();
    // 降样：行 label 挂 opacity-60
    expect(disabledCheckbox.closest("label")?.className).toContain(
      "opacity-60",
    );
    // 不禁选：勾选生效（aria-checked 翻 true）
    fireEvent.click(disabledCheckbox);
    await waitFor(() => {
      expect(
        (
          screen.getByRole("checkbox", {
            name: "停用用例",
          }) as HTMLButtonElement
        ).getAttribute("aria-checked"),
      ).toBe("true");
    });
  });
});
