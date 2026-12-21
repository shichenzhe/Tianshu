// @vitest-environment jsdom
/**
 * 运行结果页 RunView（DR 批2 Task 7；路由 /module/ai/uitest/runs/:runId；规格
 * DR2、DR5、DR23、DR29、DR32、DR33、DR34，裁定 R-9、R-10、R-16 至 R-19）：
 * - 四态：读取中 / 读取出错（重试重新取数）/ 不存在（runGet 回 null、路由参数
 *   不合法；来路 state.caseId 是数字才给「打开用例」，恒给「返回运行记录」）/
 *   就绪；
 * - 标题行：用例名 › 运行 #id、状态、触发方式、数据集与重试徽标、步数摘要、
 *   开始时间 · 耗时；返回（站内来过就后退，直接落在本页去运行记录页）；
 *   重新运行（调 runCase、发起失败 toast 不切页、运行中与发起中禁用）；⋯ 菜单
 *   （复制运行编号、打开用例）；「让 AI 修复」（prompt 写 sessionStorage 后跳
 *   新任务页；标题行与错误摘要卡两处入口同一个动作）；
 * - 选中与筛选（R-10）：?step=N、没给时默认第一条失败或异常的步、点一步把
 *   step 写进 URL（replace）；
 * - 跟随新运行（Review Focus 4）：runStarted（同一用例）replace 切到新运行、
 *   新运行异常收口不挂实时区、旧运行的帧不采纳；运行结束后全局失效刷新成终态；
 * - 截图空态与「每步截图」开关（DR31 / DR73；DR 批3 Task 14）：用例没开时
 *   「打开配置」落在用例详情页的配置标签页，开了就只有「打开用例」；用例查询
 *   没落定（挂起 / 读取失败）或用例已不存在时不知道开关——不劝开（号召性的
 *   提示不先出再撤）。
 * 标「迁自 N」的用例来自 run-detail.test.tsx 第 N 行（旧详情页）：断言尽量
 * 不变、testid 换成本页的——改动过的在 task-7-report.md 逐条写明。
 * 路由壳照 case-detail-view.test 的 renderCaseView：createMemoryRouter +
 * RouterProvider，其余路径渲染显示 pathname + search 的探针；UitestApi 整体
 * 替身；sonner 替身；ipc 事件桩照 run-detail.test；真实 i18n（zh-CN）据成品
 * 文案断言；jsdom 无原生 clipboard，桩在 beforeEach；Radix 交互桩见
 * case-table-test-utils；仓库未装 jest-dom，断言直读 DOM。
 */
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
import {
  createMemoryRouter,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { toast } from "sonner";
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
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestRunDetail,
  UitestRunSummary,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import {
  deferred,
  installRadixStubs,
  removeRadixStubs,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    runGet: vi.fn(),
    caseGet: vi.fn(),
    readTrace: vi.fn(),
    readScreenshot: vi.fn(),
    setBaseline: vi.fn(),
    runCase: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import RunView from "../../src-react/domains/ai/uitest/views/RunView";

// —— ipc 事件桩：数组注册表（run-detail.test 先例） ——
type Handler = (event: unknown, ...args: unknown[]) => void;
const listeners = new Map<string, Handler[]>();
const offSpies: Array<ReturnType<typeof vi.fn>> = [];

vi.stubGlobal("ipcRenderer", {
  on: (channel: string, handler: Handler) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(handler);
    listeners.set(channel, arr);
    const off = vi.fn(() => {
      const cur = listeners.get(channel) ?? [];
      listeners.set(
        channel,
        cur.filter((h) => h !== handler),
      );
    });
    offSpies.push(off);
    return off as () => void;
  },
});

/** 触发主进程事件广播（payload 取 args[0]，与帧/事件消费口径一致） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

// —— 夹具（run-detail.test.tsx 原样搬；errorDetail() 来自 credential-panel.test） ——

const STEPS_JSON = JSON.stringify([
  { kind: "goto", url: "/login" },
  {
    kind: "act",
    action: "click",
    locators: [{ by: "role", role: "button", name: "登录" }],
  },
  {
    kind: "expect",
    matcher: "visible",
    locators: [{ by: "text", text: "欢迎" }],
  },
]);

const CASE_ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson: STEPS_JSON,
  configJson: null,
  credentialId: null,
  centralId: null,
  tagsJson: null,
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

function stepRow(
  p: Partial<UitestStepRow> & Pick<UitestStepRow, "stepIndex" | "status">,
): UitestStepRow {
  return {
    id: p.stepIndex + 1,
    runId: 1,
    stepKind: "act",
    action: null,
    detail: null,
    durationMs: 120,
    screenshotPath: null,
    diffImageRelPath: null,
    startedAt: "2026-11-26T00:00:00.000Z",
    ...p,
  };
}

/** failed run 三态步骤：passed / failed（带截图）/ skipped */
function failedDetail(): UitestRunDetail {
  return {
    run: {
      id: 1,
      caseId: 12,
      triggerType: "replay",
      status: "failed",
      passedSteps: 1,
      failedSteps: 1,
      totalSteps: 3,
      durationMs: 1200,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: "元素未找到：登录按钮",
      startedAt: "2026-11-26T00:00:00.000Z",
      finishedAt: "2026-11-26T00:00:01.200Z",
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({
        stepIndex: 1,
        status: "failed",
        stepKind: "act",
        action: "click",
        detail: "元素未找到：登录按钮",
        durationMs: 300,
        screenshotPath: "uitest/runs/1/step-1.png",
      }),
      stepRow({
        stepIndex: 2,
        status: "skipped",
        stepKind: "expect",
        durationMs: 0,
      }),
    ],
  };
}

function passedDetail(): UitestRunDetail {
  return {
    run: {
      id: 2,
      caseId: 12,
      triggerType: "replay",
      status: "passed",
      passedSteps: 3,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: 800,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: null,
      startedAt: "2026-11-26T01:00:00.000Z",
      finishedAt: "2026-11-26T01:00:00.800Z",
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({ stepIndex: 1, status: "passed", stepKind: "act" }),
      stepRow({ stepIndex: 2, status: "passed", stepKind: "expect" }),
    ],
  };
}

/** running run 详情（重放进行中——实时区「运行中」态的合法载体） */
function runningDetail(): UitestRunDetail {
  return {
    run: {
      id: 1,
      caseId: 12,
      triggerType: "replay",
      status: "running",
      passedSteps: 0,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: null,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: null,
      startedAt: "2026-11-26T02:00:00.000Z",
      finishedAt: null,
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [],
  };
}

/** 异常收口的运行（浏览器没起来：运行级错误、没有步骤结果行） */
function errorDetail(): UitestRunDetail {
  return {
    run: {
      id: 3,
      caseId: 12,
      triggerType: "replay",
      status: "error",
      passedSteps: 0,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: 2100,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: "重放中断: launch timeout",
      startedAt: "2026-11-26T03:00:00.000Z",
      finishedAt: "2026-11-26T03:00:02.100Z",
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [],
  };
}

/** 换个 id 的同一份详情（新开的那次运行） */
function withId(id: number, detail: UitestRunDetail): UitestRunDetail {
  return { ...detail, run: { ...detail.run, id } };
}

// —— 路由壳 ——

/** 其余路径的替身：显示当前 pathname + search（导航落点靠它钉） */
function Probe() {
  const { pathname, search } = useLocation();
  return <div data-testid="probe">{`${pathname}${search}`}</div>;
}

// 「让 AI 修复」跳的是新建任务页 /module/ai/new（简报 Step 1 把探针路径写成
// /module/ai/uitest/new，与它自己「页面行为」一节的跳转目标不一致——按后者）
const ROUTES = [
  { path: "/module/ai/uitest/runs/:runId", element: <RunView /> },
  { path: "/module/ai/uitest/runs", element: <Probe /> },
  { path: "/module/ai/uitest/case/:id", element: <Probe /> },
  { path: "/module/ai/new", element: <Probe /> },
];

/** 本次渲染用的 QueryClient（renderRunView 每次新建一个记在这里——用例要
 *  亲手做全局失效时拿它） */
let queryClient: QueryClient;

/** 挂页面：entry 缺省是第 1 号运行页（直接落在运行页——历史里没有前一项）；
 *  给 { pathname, state } 模拟「从用例页的运行行点进来」的来路。先导到目标
 *  路径再挂 RouterProvider（与 uitest-routes.test 的 open 同款） */
function renderRunView(
  entry:
    string | { pathname: string; state?: unknown } = "/module/ai/uitest/runs/1",
) {
  const router = createMemoryRouter(ROUTES, { initialEntries: [entry] });
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router };
}

const probeText = () => screen.getByTestId("probe").textContent;

const header = () => screen.getByTestId("run-view-header");

/** 标题行随运行一到就出；用例名那一段等用例查到才出——依赖用例的断言先等它 */
const caseLoaded = () => screen.findByTestId("run-view-case-link");

/** 左栏的全部父行（run-step-row） */
const rows = (): HTMLElement[] => screen.getAllByTestId("run-step-row");

/** 序号为 stepIndex 的父行本体按钮 */
function rowButton(stepIndex: number): HTMLButtonElement {
  const row = rows().find(
    (candidate) =>
      candidate.getAttribute("data-step-index") === String(stepIndex),
  );
  const button = row?.querySelector("button");
  if (button === null || button === undefined) {
    throw new Error(`没有第 ${stepIndex} 步的父行按钮`);
  }
  return button;
}

/** 此刻选中的步（父行按钮带 aria-current="true" 的序号） */
function currentSteps(): Array<string | null> {
  return rows()
    .filter(
      (row) =>
        row.querySelector("button")?.getAttribute("aria-current") === "true",
    )
    .map((row) => row.getAttribute("data-step-index"));
}

/** 打开标题行的「⋯」菜单（pointerDown 展开再补一个 click，照行菜单先例） */
async function openRunMenu(): Promise<void> {
  const trigger = screen.getByTestId("run-view-menu");
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  await screen.findByRole("menu");
}

// Radix DropdownMenu 在 jsdom 的交互桩（popper 的 ResizeObserver 等）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

beforeEach(() => {
  sessionStorage.clear();
  listeners.clear();
  offSpies.length = 0;
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  // 运行 1 失败、2 通过、9 是新开的那次（运行中）；其余 id 不存在
  vi.mocked(UitestApi.runGet)
    .mockReset()
    .mockImplementation(async (id) => {
      if (id === 1) return failedDetail();
      if (id === 2) return passedDetail();
      if (id === 9) return withId(9, runningDetail());
      return null;
    });
  vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(CASE_ROW);
  vi.mocked(UitestApi.readTrace).mockReset().mockResolvedValue({ trace: null });
  vi.mocked(UitestApi.readScreenshot).mockReset().mockResolvedValue("QUJD");
  vi.mocked(UitestApi.setBaseline).mockReset().mockResolvedValue({ ok: true });
  vi.mocked(UitestApi.runCase).mockReset().mockResolvedValue({
    id: 9,
    status: "passed",
    passedSteps: 3,
    failedSteps: 0,
    totalSteps: 3,
    error: null,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  // 「返回」判据会读 window.history.state.idx（浏览器 / hash 历史的栈内下标；
  // 内存路由不读它）——摆过的用例之间还原成 jsdom 的初始值
  window.history.replaceState(null, "");
});

describe("RunView 四态与空态（DR34；Review Focus 5）", () => {
  it("四态：读取中 / 读取出错（重试按钮重新取数）/ 不存在 / 就绪（DR34；Review Focus 5）", async () => {
    // 读取中：runGet 未决——转圈 + 文案，标题行与清单都不出
    const pending = deferred<UitestRunDetail | null>();
    vi.mocked(UitestApi.runGet).mockReturnValue(pending.promise);
    const first = renderRunView();
    expect(screen.getByTestId("run-view-loading").textContent).toContain(
      "正在读取这次运行…",
    );
    expect(screen.queryByTestId("run-view-header")).toBeNull();
    expect(screen.queryByTestId("run-step-row")).toBeNull();
    expect(UitestApi.runGet).toHaveBeenCalledTimes(1);
    expect(UitestApi.runGet).toHaveBeenCalledWith(1);
    // 就绪：runGet 落定 → 标题行出现，读取态退场
    await act(async () => {
      pending.resolve(failedDetail());
    });
    expect(
      (await screen.findByTestId("run-view-header")).textContent,
    ).toContain("运行 #1");
    expect(screen.queryByTestId("run-view-loading")).toBeNull();
    first.unmount();

    // 读取出错：标题 + 原因 + 「重试」；点重试重新取数，取到就进就绪态
    vi.mocked(UitestApi.runGet).mockRejectedValue(new Error("数据库已关闭"));
    renderRunView();
    const error = await screen.findByTestId("run-view-error");
    expect(error.textContent).toContain("这次运行读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("run-view-header")).toBeNull();
    vi.mocked(UitestApi.runGet).mockResolvedValue(passedDetail());
    fireEvent.click(within(error).getByTestId("run-view-retry"));
    expect(
      (await screen.findByTestId("run-view-header")).textContent,
    ).toContain("运行 #2");
    expect(UitestApi.runGet).toHaveBeenCalledTimes(3);
    cleanup();

    // 不存在：runGet 回 null——空态给「返回运行记录」；来路没带 caseId 就没有「打开用例」
    vi.mocked(UitestApi.runGet).mockResolvedValue(null);
    renderRunView();
    expect(await screen.findByText("这次运行不存在或已被清理")).toBeTruthy();
    expect(screen.queryByTestId("run-view-loading")).toBeNull();
    const back = screen.getByTestId("run-view-back-to-runs");
    expect(back.tagName).toBe("A");
    expect(back.getAttribute("href")).toBe("/module/ai/uitest/runs");
    expect(back.textContent).toBe("返回运行记录");
    expect(screen.queryByTestId("run-view-open-case-missing")).toBeNull();
  });

  it("路由参数不是纯数字：按「不存在」处理，不发 runGet", async () => {
    renderRunView("/module/ai/uitest/runs/latest");
    expect(await screen.findByText("这次运行不存在或已被清理")).toBeTruthy();
    expect(screen.getByTestId("run-view-back-to-runs")).toBeTruthy();
    expect(UitestApi.runGet).not.toHaveBeenCalled();
  });

  it("不存在且来路带 caseId：出「打开用例」；不带就不出（R-18）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(null);
    // 来路（用例页的运行行）带了用例 id：能回用例
    const { router } = renderRunView({
      pathname: "/module/ai/uitest/runs/1",
      state: { caseId: 12 },
    });
    const open = await screen.findByTestId("run-view-open-case-missing");
    expect(open.tagName).toBe("A");
    expect(open.getAttribute("href")).toBe("/module/ai/uitest/case/12");
    expect(open.textContent).toBe("打开用例");
    fireEvent.click(open);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12"),
    );
    expect(probeText()).toBe("/module/ai/uitest/case/12");
    cleanup();

    // 不带来路：只有「返回运行记录」
    renderRunView("/module/ai/uitest/runs/1");
    await screen.findByText("这次运行不存在或已被清理");
    expect(screen.queryByTestId("run-view-open-case-missing")).toBeNull();
    expect(screen.getByTestId("run-view-back-to-runs")).toBeTruthy();
    cleanup();

    // 带了但不是数字：同不带
    renderRunView({
      pathname: "/module/ai/uitest/runs/1",
      state: { caseId: "12" },
    });
    await screen.findByText("这次运行不存在或已被清理");
    expect(screen.queryByTestId("run-view-open-case-missing")).toBeNull();
  });

  it("用例读取失败：提示一次原因；标题不出用例名、也不说「已删除」，修复与「打开用例」不出", async () => {
    vi.mocked(UitestApi.caseGet).mockRejectedValue(new Error("数据库已关闭"));
    renderRunView();
    await screen.findByTestId("run-view-header");
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(
      "用例加载失败：数据库已关闭",
    );
    expect(header().textContent).not.toContain("登录冒烟");
    expect(header().textContent).not.toContain("用例已删除");
    expect(header().textContent).toContain("运行 #1");
    expect(screen.queryByTestId("run-view-case-link")).toBeNull();
    expect(screen.queryByTestId("run-view-heal")).toBeNull();
    await openRunMenu();
    expect(screen.queryByRole("menuitem", { name: "打开用例" })).toBeNull();
  });
});

describe("RunView 标题行", () => {
  it("头部：状态 / 触发方式 / 步数摘要 / 耗时（迁自 273）", async () => {
    renderRunView();
    await caseLoaded();
    expect(header().textContent).toContain("1/3 步通过");
    expect(within(header()).getByText("失败")).toBeTruthy();
    expect(within(header()).getByText("重放")).toBeTruthy();
    // 开始时间 · 耗时（时间按本机时区格式化——与页面的 formatDateTime 同算）
    expect(within(header()).getByTestId("run-view-time").textContent).toBe(
      `${formatDateTime("2026-11-26T00:00:00.000Z")} · 1.2s`,
    );
    // 标题：用例名链到用例页 › 运行 #1
    const link = within(header()).getByTestId("run-view-case-link");
    expect(link.tagName).toBe("A");
    expect(link.textContent).toBe("登录冒烟");
    expect(link.getAttribute("href")).toBe("/module/ai/uitest/case/12");
    // 名字被截断出省略号时全名靠 title 读（B2-M7）
    expect(link.getAttribute("title")).toBe("登录冒烟");
    expect(header().textContent).toContain("运行 #1");
    // 没有数据集 / 重试：两个徽标都不出
    expect(screen.queryByTestId("run-view-dataset")).toBeNull();
    expect(screen.queryByTestId("run-view-attempt")).toBeNull();
    // 错误原文同时出现在错误摘要卡与失败步骤的原因行
    expect(screen.getAllByText("元素未找到：登录按钮").length).toBeGreaterThan(
      0,
    );
  });

  it("返回：站内来过就后退；直接落在运行页（没有历史）就去运行记录页（R-17）", async () => {
    // 站内来过：从用例页点进运行页，返回回到用例页
    const { router } = renderRunView("/module/ai/uitest/case/12");
    await act(async () => {
      await router.navigate("/module/ai/uitest/runs/1");
    });
    const back = await screen.findByTestId("run-view-back");
    expect(back.tagName).toBe("BUTTON");
    expect(back.textContent).toContain("返回");
    fireEvent.click(back);
    await waitFor(() => expect(probeText()).toBe("/module/ai/uitest/case/12"));
    cleanup();

    // 直接落在运行页：历史里没有前一项（location.key 为 default）→ 去运行记录页
    renderRunView("/module/ai/uitest/runs/1");
    fireEvent.click(await screen.findByTestId("run-view-back"));
    await waitFor(() => expect(probeText()).toBe("/module/ai/uitest/runs"));
  });

  it("返回（R-17 边界）：直接落在运行页、点过某一步（key 已被换掉）之后再点返回——历史下标是首项，仍去运行记录页", async () => {
    // 浏览器 / hash 历史把栈内下标放在 window.history.state.idx（首项 0；replace
    // 换 key 不换下标）。内存路由不读它，这里摆成首项只是给判据读
    window.history.replaceState({ idx: 0 }, "");
    const { router } = renderRunView("/module/ai/uitest/runs/1");
    await screen.findByTestId("run-view-case-link");
    fireEvent.click(rowButton(1));
    await waitFor(() => expect(router.state.location.search).toBe("?step=1"));
    // 只看 key 在这一拍会误判成「站内来过」
    expect(router.state.location.key).not.toBe("default");
    const navigateSpy = vi.spyOn(router, "navigate");
    fireEvent.click(screen.getByTestId("run-view-back"));
    await waitFor(() => expect(probeText()).toBe("/module/ai/uitest/runs"));
    expect(navigateSpy.mock.calls.map((call) => call[0])).toEqual([
      "/module/ai/uitest/runs",
    ]);
  });

  it("返回（R-17 边界）：历史下标大于 0 → 后退（站内来过、key 非 default 落回来处；刷新落在栈中间、key 是 default 也请求后退）", async () => {
    window.history.replaceState({ idx: 2 }, "");
    // 站内来过：从用例页点进运行页，返回回到用例页
    const { router } = renderRunView("/module/ai/uitest/case/12");
    await act(async () => {
      await router.navigate("/module/ai/uitest/runs/1");
    });
    const navigateSpy = vi.spyOn(router, "navigate");
    fireEvent.click(await screen.findByTestId("run-view-back"));
    await waitFor(() => expect(probeText()).toBe("/module/ai/uitest/case/12"));
    expect(navigateSpy.mock.calls.map((call) => call[0])).toEqual([-1]);
    navigateSpy.mockRestore();
    cleanup();

    // 刷新落在栈中间：hash 历史的 key 读回 default，但下标说明站内有前一项——
    // 仍请求后退（内存路由没有前一项可退，只断言请求）
    window.history.replaceState({ idx: 2 }, "");
    const fresh = renderRunView("/module/ai/uitest/runs/1");
    expect(fresh.router.state.location.key).toBe("default");
    const freshSpy = vi.spyOn(fresh.router, "navigate");
    fireEvent.click(await screen.findByTestId("run-view-back"));
    await waitFor(() => expect(freshSpy).toHaveBeenCalledWith(-1));
    expect(freshSpy.mock.calls.map((call) => call[0])).toEqual([-1]);
  });

  it("数据集与重试徽标：第 2 组、第 3 次尝试；attempt 为 1 时不显示（R-16）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue({
      ...failedDetail(),
      run: { ...failedDetail().run, datasetIndex: 2, attempt: 3 },
    });
    renderRunView();
    await screen.findByTestId("run-view-header");
    expect(within(header()).getByTestId("run-view-dataset").textContent).toBe(
      "第 2 组",
    );
    expect(within(header()).getByTestId("run-view-attempt").textContent).toBe(
      "第 3 次尝试",
    );
    cleanup();

    // attempt 为 1、没配数据集：两个徽标都不出
    vi.mocked(UitestApi.runGet).mockResolvedValue({
      ...failedDetail(),
      run: { ...failedDetail().run, datasetIndex: null, attempt: 1 },
    });
    renderRunView();
    await screen.findByTestId("run-view-header");
    expect(screen.queryByTestId("run-view-dataset")).toBeNull();
    expect(screen.queryByTestId("run-view-attempt")).toBeNull();
  });

  it("用例还在查 / 读取失败时「重新运行」照常可点（只有查到 null 才不出）", async () => {
    // 用例读取失败（caseId 为 null 但不是 caseMissing）：运行主体在，重新运行照常
    vi.mocked(UitestApi.caseGet).mockRejectedValue(new Error("数据库已关闭"));
    renderRunView();
    await screen.findByTestId("run-view-header");
    expect(screen.getByTestId("run-view-rerun")).toBeTruthy();
  });

  it("⋯ 菜单：复制运行编号写 clipboard；「打开用例」链到用例页", async () => {
    const { router } = renderRunView();
    await caseLoaded();
    // 触发器是带名字的按钮
    expect(within(header()).getByRole("button", { name: "更多操作" })).toBe(
      screen.getByTestId("run-view-menu"),
    );
    await openRunMenu();
    const copy = screen.getByRole("menuitem", { name: "复制运行编号" });
    expect(copy.getAttribute("data-testid")).toBe("run-view-copy-id");
    fireEvent.click(copy);
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("1"),
    );
    expect(toast.success).toHaveBeenCalledWith("已复制");
    // 选中后菜单收起；1.5 秒内重开，这一项的文案是「已复制」
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await openRunMenu();
    expect(screen.getByRole("menuitem", { name: "已复制" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 「打开用例」是 Link：点了进用例页
    await openRunMenu();
    const open = screen.getByRole("menuitem", { name: "打开用例" });
    expect(open.tagName).toBe("A");
    expect(open.getAttribute("data-testid")).toBe("run-view-open-case");
    fireEvent.click(open);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12"),
    );
    expect(probeText()).toBe("/module/ai/uitest/case/12");
  });

  it("用例已删除：标题是占位文案、不是链接；不出修复按钮、「打开用例」与「重新运行」（DR34；B2-M3）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(null);
    renderRunView();
    await screen.findByTestId("run-view-case-missing");
    expect(header().textContent).toContain("用例已删除");
    expect(header().textContent).toContain("运行 #1");
    expect(screen.queryByTestId("run-view-case-link")).toBeNull();
    expect(screen.queryByRole("link", { name: "用例已删除" })).toBeNull();
    expect(screen.queryByTestId("run-view-heal")).toBeNull();
    // 三个要用到用例的动作同一口径：用例没了就不出——「重新运行」点了也只会
    // 得到「用例不存在或无权访问」
    expect(screen.queryByTestId("run-view-rerun")).toBeNull();
    // 错误摘要卡上同样没有「让 AI 修复」与「在编辑器里看这一步」（Task 6 的门）
    expect(screen.queryByTestId("run-heal")).toBeNull();
    expect(screen.queryByTestId("run-open-in-editor")).toBeNull();
    await openRunMenu();
    expect(screen.queryByRole("menuitem", { name: "打开用例" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "复制运行编号" })).toBeTruthy();
  });
});

describe("RunView 重新运行与让 AI 修复", () => {
  it("重新运行：调 runCase(用例 id)；发起失败 toast 报错、不切页；运行中按钮禁用（DR23、R-19）", async () => {
    renderRunView();
    await screen.findByTestId("run-view-header");
    fireEvent.click(screen.getByTestId("run-view-rerun"));
    await waitFor(() => expect(UitestApi.runCase).toHaveBeenCalledTimes(1));
    expect(UitestApi.runCase).toHaveBeenCalledWith(12);
    expect(toast.error).not.toHaveBeenCalled();
    cleanup();

    // 发起失败（主进程拒绝：已有运行在跑）：toast 报错、留在本页、按钮恢复可点
    vi.mocked(UitestApi.runCase).mockRejectedValue(new Error("已有运行在跑"));
    const { router } = renderRunView();
    fireEvent.click(await screen.findByTestId("run-view-rerun"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(
      "操作失败：已有运行在跑",
    );
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/1");
    expect(header().textContent).toContain("运行 #1");
    await waitFor(() =>
      expect(
        screen.getByTestId("run-view-rerun").hasAttribute("disabled"),
      ).toBe(false),
    );
    cleanup();

    // 运行中：按钮禁用（同一时间一个用例只跑一次）
    vi.mocked(UitestApi.runGet).mockResolvedValue(runningDetail());
    renderRunView();
    expect(
      (await screen.findByTestId("run-view-rerun")).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("重新运行：正在发起时按钮禁用，发起落定后恢复（R-19）", async () => {
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase).mockReturnValue(pending.promise);
    renderRunView();
    const rerun = await screen.findByTestId("run-view-rerun");
    expect(rerun.hasAttribute("disabled")).toBe(false);
    fireEvent.click(rerun);
    expect(rerun.hasAttribute("disabled")).toBe(true);
    await act(async () => {
      pending.resolve({
        id: 9,
        status: "passed",
        passedSteps: 3,
        failedSteps: 0,
        totalSteps: 3,
        error: null,
      });
    });
    await waitFor(() => expect(rerun.hasAttribute("disabled")).toBe(false));
  });

  it("让 AI 修复：失败的运行点击写 sessionStorage 并跳新任务页（迁自 372）", async () => {
    renderRunView();
    await screen.findByTestId("run-view-heal");
    // 标题行与错误摘要卡两处入口是同一个动作
    const entries = ["run-view-heal", "run-heal"];
    for (const [round, testId] of entries.entries()) {
      if (round > 0) {
        cleanup();
        renderRunView();
        await screen.findByTestId("run-view-heal");
      }
      fireEvent.click(screen.getByTestId(testId));
      const prompt = sessionStorage.getItem("uitest-heal-prompt");
      expect(prompt).not.toBeNull();
      expect(prompt).toContain("登录冒烟");
      expect(prompt).toContain("caseId=12");
      expect(prompt).toContain("元素未找到：登录按钮");
      expect(prompt).toContain("uitest/runs/1/step-1.png");
      expect(prompt).toContain("uitest_save_case");
      await waitFor(() => expect(probeText()).toBe("/module/ai/new"));
    }
  });

  it("通过的运行不显示修复按钮（迁自 385）", async () => {
    renderRunView("/module/ai/uitest/runs/2");
    await screen.findByTestId("run-view-header");
    expect(screen.queryByRole("button", { name: "让 AI 修复" })).toBeNull();
    expect(screen.queryByTestId("run-view-heal")).toBeNull();
    expect(screen.queryByTestId("run-heal")).toBeNull();
  });

  it("步骤快照过长：prompt 收作失败步窗口并注明省略（迁自 390）", async () => {
    const longSteps = Array.from({ length: 30 }, (_, i) => ({
      kind: "goto",
      url: `/page-${i}-${"x".repeat(80)}`,
    }));
    const detail = failedDetail();
    detail.run.stepsSnapshotJson = JSON.stringify(longSteps);
    detail.steps = [
      stepRow({ stepIndex: 10, status: "failed", stepKind: "goto" }),
    ];
    vi.mocked(UitestApi.runGet).mockResolvedValue(detail);
    renderRunView();
    fireEvent.click(await screen.findByTestId("run-view-heal"));
    const prompt = sessionStorage.getItem("uitest-heal-prompt") ?? "";
    expect(prompt).toContain("仅展示");
    expect(prompt.length).toBeLessThan(1900);
    // 跳新任务页（等导航落定——真实 router 的导航是异步的）
    await waitFor(() => expect(probeText()).toBe("/module/ai/new"));
  });

  it("快照里的上传内容被省略成哨兵，prompt 带回填说明（迁自 407）", async () => {
    const detail = failedDetail();
    detail.run.stepsSnapshotJson = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "act",
        action: "upload",
        locators: [{ by: "css", selector: "#files" }],
        files: [{ name: "a.csv", content: "L".repeat(201) }],
      },
    ]);
    detail.steps = [
      stepRow({ stepIndex: 1, status: "failed", stepKind: "act" }),
    ];
    vi.mocked(UitestApi.runGet).mockResolvedValue(detail);
    renderRunView();
    fireEvent.click(await screen.findByTestId("run-view-heal"));
    const prompt = sessionStorage.getItem("uitest-heal-prompt") ?? "";
    expect(prompt).toContain("<<content-omitted>>");
    expect(prompt).not.toContain("L".repeat(201));
    expect(prompt).toContain("已替换成 <<content-omitted>>");
    await waitFor(() => expect(probeText()).toBe("/module/ai/new"));
  });
});

describe("RunView 选中与筛选（R-10）", () => {
  it("?step=N 选中第 N 步；没给时默认选中第一条失败或异常的步；点某一步把 step 写进 URL（R-10）", async () => {
    const { router } = renderRunView();
    await screen.findByTestId("run-view-header");
    // 没给 step：默认选中第一条失败的步（序号 1）；右栏看的就是它——读它的截图
    expect(currentSteps()).toEqual(["1"]);
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      1,
      "uitest/runs/1/step-1.png",
    );
    // 点第 1 步：step=0 写进 URL，是 replace（不往历史里塞一步）
    fireEvent.click(rowButton(0));
    await waitFor(() => expect(router.state.location.search).toBe("?step=0"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(currentSteps()).toEqual(["0"]);
    cleanup();

    // ?step=N：选中第 N 步（序号从 0 起）
    renderRunView("/module/ai/uitest/runs/1?step=2");
    await screen.findByTestId("run-view-header");
    expect(currentSteps()).toEqual(["2"]);
    cleanup();

    // ?step 不是数字：当没给
    renderRunView("/module/ai/uitest/runs/1?step=first");
    await screen.findByTestId("run-view-header");
    expect(currentSteps()).toEqual(["1"]);
  });

  it("筛选藏掉选中的步：选中落到可见的第一行，URL 不动；点可见的步才写 URL（R-11）", async () => {
    const { router } = renderRunView();
    await screen.findByTestId("run-view-header");
    fireEvent.click(screen.getByTestId("run-steps-filter-skipped"));
    await waitFor(() => expect(currentSteps()).toEqual(["2"]));
    expect(router.state.location.search).toBe("");
    fireEvent.click(rowButton(2));
    await waitFor(() => expect(router.state.location.search).toBe("?step=2"));
  });

  it("?step=N 的写入保留来路的 state：带 state.caseId 进来、点某一步之后 location.state 仍是 { caseId }（B2-M2）", async () => {
    // 来路带了用例 id（用例页的运行行）：运行被清理后结果页靠它给「打开用例」
    const { router } = renderRunView({
      pathname: "/module/ai/uitest/runs/1",
      state: { caseId: 12 },
    });
    await screen.findByTestId("run-view-header");
    expect(router.state.location.state).toEqual({ caseId: 12 });
    fireEvent.click(rowButton(0));
    await waitFor(() => expect(router.state.location.search).toBe("?step=0"));
    // 点过一步（replace 写入）之后来路的 state 还在
    expect(router.state.location.state).toEqual({ caseId: 12 });
  });
});

describe("RunView 实时区与跟随新运行（Review Focus 4）", () => {
  it("运行中的运行：实时区挂载并显示等待帧（迁自 481）；左栏清单说「运行中」、进度条照出（此刻 0）（B2-M5；DR 批3 Task 14）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(runningDetail());
    renderRunView();
    await screen.findByTestId("run-view-header");
    expect(screen.getByTestId("run-observe")).toBeTruthy();
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
    expect(screen.getByText("等待帧…")).toBeTruthy();
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
    // 第一条结果还没出：清单空态不说「没有步骤结果」，进度条照出（数据没到时是 0）
    expect(screen.getByTestId("run-steps-empty").textContent).toBe(
      "运行中——步骤结果会陆续出现",
    );
    const bar = screen.getByTestId("run-steps-progress");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
  });

  it("运行中逐步到位（DR30 / DR33；DR 批3 Task 14）：全局失效那一个运行键（uitest:stepFinished 合并后做的事）→ 左栏出现已出结果的步、进度条跟着走；运行中的步没有截图——用例没开「每步截图」的通过步跑完也不会有图，截图标签不空许诺「结束后可看」（终审修复波 V-05）", async () => {
    // 跟到一个刚开始的运行：主进程内存表还空
    let live: UitestRunDetail = withId(1, runningDetail());
    vi.mocked(UitestApi.runGet).mockImplementation(async () => live);
    renderRunView();
    await screen.findByTestId("run-view-header");
    expect(
      screen.getByTestId("run-steps-progress").getAttribute("aria-valuenow"),
    ).toBe("0");
    // 第 1 步出结果：内存行（id 是序号 1..n、没有截图）
    live = {
      ...live,
      steps: [stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" })],
    };
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "run", 1] });
    });
    await screen.findByTestId("run-step-row");
    expect(rows()).toHaveLength(1);
    expect(currentSteps()).toEqual(["0"]);
    expect(screen.queryByTestId("run-steps-empty")).toBeNull();
    expect(
      screen.getByTestId("run-steps-progress").getAttribute("aria-valuenow"),
    ).toBe("33");
    // 运行中的行没有截图、用例没开「每步截图」（CASE_ROW 的 configJson 为 null）：
    // 这一步是通过步，跑完也不会有图——不说「结束后可看」，直接出劝开的那种空态；
    // 不读图
    const empty = screen.getByTestId("run-view-no-screenshot").textContent;
    expect(empty).not.toContain("运行结束后可以查看这一步的截图");
    expect(empty).toContain("这一步没有截图");
    expect(empty).toContain("每步截图");
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
  });

  it("runStarted（同一用例）→ 切到新运行的结果页（replace，state 带用例 id）；新运行在跑 → 实时区在场（迁自 481 / 500）", async () => {
    const { router } = renderRunView("/module/ai/uitest/case/12");
    await act(async () => {
      await router.navigate("/module/ai/uitest/runs/1");
    });
    await screen.findByTestId("run-view-header");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByText("运行 #9");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/9");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(router.state.location.state).toEqual({ caseId: 12 });
    expect(UitestApi.runGet).toHaveBeenCalledWith(9);
    // 新运行在跑：实时区在场（等帧）
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
    expect(screen.getByText("等待帧…")).toBeTruthy();
    // replace：历史里没有旧运行这一项——后退回到来处的用例页
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(probeText()).toBe("/module/ai/uitest/case/12"));
  });

  it("切过去的新运行已异常收口（浏览器没起来）→ 不挂实时区（迁自 492；Review Focus 4）", async () => {
    vi.mocked(UitestApi.runGet).mockImplementation(async (id) =>
      id === 9 ? withId(9, errorDetail()) : runningDetail(),
    );
    renderRunView();
    await screen.findByTestId("run-view-header");
    // 旧运行在跑：实时区在
    expect(screen.getByTestId("run-observe-live")).toBeTruthy();
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByText("运行 #9");
    expect(screen.queryByTestId("run-observe")).toBeNull();
    expect(screen.queryByTestId("run-observe-live")).toBeNull();
    expect(screen.queryByText("等待帧…")).toBeNull();
    // 新运行的帧照样可看（末帧留着），但不出「运行中」与等待文案
    act(() => emit("uitest:screencastFrame", { runId: 9, jpegBase64: "RUN9" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN9",
    );
    expect(screen.queryByTestId("run-observe-live")).toBeNull();
  });

  it("同一用例连续两次 runStarted（相邻两条只隔几毫秒——数据集 / 重试的快速失败）→ 依次跟随、停在最后一条（B2-M1）", async () => {
    // 新运行 9、10 的 runGet 都悬着：跟到 9 之后页面停在读取态，直到放行
    const pending = new Map<
      number,
      ReturnType<typeof deferred<UitestRunDetail | null>>
    >();
    for (const id of [9, 10]) {
      pending.set(id, deferred<UitestRunDetail | null>());
    }
    vi.mocked(UitestApi.runGet).mockImplementation(async (id) => {
      const d = pending.get(id);
      return d === undefined ? withId(1, runningDetail()) : d.promise;
    });
    const { router } = renderRunView();
    await screen.findByTestId("run-view-header");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    // 跟到 9：新运行的 runGet 未落定 → 读取态。按旧结构（订阅挂在以 run.id
    // 为 key 的 RunPage 里）此刻 RunPage 已卸载、订阅断开，下一条 runStarted
    // 会漏掉——同一个 tick 里连发两条钉不住这个空窗（导航是异步的，第二条
    // 到达时旧 RunPage 还没卸载），所以等读取态出现再发第二条
    await screen.findByTestId("run-view-loading");
    act(() => emit("uitest:runStarted", { runId: 10, caseId: 12 }));
    await act(async () => {
      pending.get(9)!.resolve(withId(9, errorDetail()));
      pending.get(10)!.resolve(withId(10, errorDetail()));
    });
    await screen.findByText("运行 #10");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/10");
    expect(screen.queryByText("运行 #9")).toBeNull();
  });

  it("直接落在运行页、数据未到时（来路也没带用例 id）来的 runStarted 不跟随——没有要跟的用例；拿到运行后同一用例的 runStarted 照常跟随", async () => {
    const pending = deferred<UitestRunDetail | null>();
    vi.mocked(UitestApi.runGet).mockImplementation((id) =>
      id === 1 ? pending.promise : Promise.resolve(withId(9, runningDetail())),
    );
    const { router } = renderRunView();
    await screen.findByTestId("run-view-loading");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/1");
    expect(screen.queryByText("运行 #9")).toBeNull();
    await act(async () => {
      pending.resolve(withId(1, runningDetail()));
    });
    await screen.findByTestId("run-view-header");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByText("运行 #9");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/9");
  });

  it("caseId 不匹配的 runStarted 忽略，不切页（迁自 511）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(runningDetail());
    const { router } = renderRunView();
    await screen.findByTestId("run-view-header");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 999 }));
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/1");
    expect(header().textContent).toContain("运行 #1");
    expect(UitestApi.runGet).toHaveBeenCalledTimes(1);
    // 帧目标未切换：runId 9（他 case 的 run）帧不采纳——实时区还在等自己的帧
    act(() => emit("uitest:screencastFrame", { runId: 9, jpegBase64: "X" }));
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
    expect(screen.getByText("等待帧…")).toBeTruthy();
  });

  it("切过去之后旧运行的帧不采纳，新运行的帧渲染（迁自 500 / 520；Review Focus 4）", async () => {
    vi.mocked(UitestApi.runGet).mockImplementation(async (id) =>
      id === 9 ? withId(9, runningDetail()) : runningDetail(),
    );
    renderRunView();
    await screen.findByTestId("run-view-header");
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN1",
    );
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByText("运行 #9");
    // 换 run 的那一拍旧帧就清空，不串到新 run 名下
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
    act(() => emit("uitest:screencastFrame", { runId: 9, jpegBase64: "RUN9" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN9",
    );
    // 旧 run 的帧不再采纳
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN9",
    );
    // 运行中徽标仍在
    expect(screen.getByTestId("run-observe-live")).toBeTruthy();
  });

  it("卸载退订：screencastFrame / runStarted 两通道监听器移除（迁自 530）", async () => {
    const { unmount } = renderRunView();
    await screen.findByTestId("run-view-header");
    expect(listeners.get("uitest:screencastFrame")).toHaveLength(1);
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    // 页面不订阅 runFinished——终态刷新靠全局失效（R-25）
    expect(listeners.get("uitest:runFinished")).toBeUndefined();
    unmount();
    expect((listeners.get("uitest:screencastFrame") ?? []).length).toBe(0);
    expect((listeners.get("uitest:runStarted") ?? []).length).toBe(0);
    expect(offSpies).toHaveLength(2);
    for (const off of offSpies) expect(off).toHaveBeenCalled();
  });

  it("运行结束：全局失效之后页面刷新成终态、实时区消失（接替被删的旧详情页 runFinished 用例）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(runningDetail());
    renderRunView();
    await screen.findByTestId("run-view-header");
    expect(within(header()).getByText("运行中")).toBeTruthy();
    // 运行中：trace 不拉（拉了会把 {trace:null} 落进缓存）
    expect(UitestApi.readTrace).not.toHaveBeenCalled();
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
    // 全局失效做的事（query-invalidate-events 对 ["uitest"] 前缀）：这里直接做
    vi.mocked(UitestApi.runGet).mockResolvedValue(withId(1, passedDetail()));
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest"] });
    });
    await waitFor(() =>
      expect(screen.queryByTestId("run-observe-live")).toBeNull(),
    );
    expect(within(header()).getByText("通过")).toBeTruthy();
    expect(header().textContent).toContain("3/3 步通过");
    // 时间换成终态那次的开始时间 · 耗时
    expect(screen.getByTestId("run-view-time").textContent).toBe(
      `${formatDateTime("2026-11-26T01:00:00.000Z")} · 800ms`,
    );
    // 末帧留着（LiveFrame 的规则：运行结束只收徽标与等待文案，不藏画面）
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN1",
    );
    // 终态了才拉 trace
    expect(UitestApi.readTrace).toHaveBeenCalledWith(1);
  });
});

describe("RunView 截图空态与「每步截图」开关（DR31 / DR73；DR 批3 Task 14）", () => {
  it("链接去处：用例配置没开「每步截图」→ 截图空态的「打开配置」落在用例详情页的配置标签页；开了就不劝，只有「打开用例」", async () => {
    // 通过的运行（没有失败截图）：选中的第 0 步没有图。用例 9 没开每步截图
    const passed = passedDetail();
    vi.mocked(UitestApi.runGet).mockResolvedValue({
      ...passed,
      run: { ...passed.run, id: 1, caseId: 9 },
    });
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...CASE_ROW,
      id: 9,
      configJson: null,
    });
    renderRunView();
    await caseLoaded();
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).toContain("每步截图");
    const openConfig = within(empty).getByRole("link", { name: "打开配置" });
    expect(openConfig.getAttribute("href")).toBe(
      "/module/ai/uitest/case/9?tab=config",
    );
    cleanup();

    // 开了每步截图（configJson 落 stepScreenshots:true）：这一步本来就没有图——
    // 不劝开，链接回「打开用例」
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...CASE_ROW,
      id: 9,
      configJson: '{"stepScreenshots":true}',
    });
    renderRunView();
    await caseLoaded();
    const emptyOn = screen.getByTestId("run-view-no-screenshot");
    expect(emptyOn.textContent).toContain("这一步没有截图");
    expect(emptyOn.textContent).not.toContain("每步截图");
    expect(
      within(emptyOn).queryByRole("link", { name: "打开配置" }),
    ).toBeNull();
    expect(
      within(emptyOn)
        .getByRole("link", { name: "打开用例" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/9");
  });

  it("用例查询没落定（挂起 / 读取失败）时不知道开关——不出「劝开」，空态同批 2；落定且没开之后才出", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(passedDetail());
    // 挂起：运行到了、用例还没到——这时不知道开关，不能先劝再撤
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseGet).mockReturnValue(pending.promise);
    renderRunView();
    const empty = await screen.findByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    expect(within(empty).queryByRole("link", { name: "打开配置" })).toBeNull();
    expect(
      within(empty)
        .getByRole("link", { name: "打开用例" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/12");
    // 落定且没开：这时才劝
    await act(async () => {
      pending.resolve({ ...CASE_ROW, configJson: null });
    });
    const settled = screen.getByTestId("run-view-no-screenshot");
    expect(
      await within(settled).findByRole("link", { name: "打开配置" }),
    ).toBeTruthy();
    expect(settled.textContent).toContain("每步截图");
    cleanup();

    // 读取失败：同不知道——不劝（提示一次原因照旧）
    vi.mocked(UitestApi.caseGet).mockRejectedValue(new Error("数据库已关闭"));
    renderRunView();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    const failed = screen.getByTestId("run-view-no-screenshot");
    expect(failed.textContent).toContain("这一步没有截图");
    expect(failed.textContent).not.toContain("每步截图");
    expect(within(failed).queryByRole("link", { name: "打开配置" })).toBeNull();
  });

  it("用例已不存在：不知道开关——不出「劝开」，也不出指向已删页面的「打开配置」；空态里连「打开用例」也不出——两个去处都是死链（终审修复波 V-07）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(passedDetail());
    vi.mocked(UitestApi.caseGet).mockResolvedValue(null);
    renderRunView();
    // 用例查到 null：标题说「已删除」（同 RunHeader 的 caseMissing 判据）
    await screen.findByTestId("run-view-case-missing");
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    expect(within(empty).queryByRole("link")).toBeNull();
  });

  it("团队只读行（已发布 / 已拉取，centralId 非空）也收到「劝开」：开关照配置算，但只读行改不了配置——不劝开、不给「打开配置」（终审修复波 V-08；复审补修 S-3）；用例还在，「打开用例」照出", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(passedDetail());
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...CASE_ROW,
      centralId: "c-1",
      configJson: null,
    });
    renderRunView();
    await caseLoaded();
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    expect(within(empty).queryByRole("link", { name: "打开配置" })).toBeNull();
    expect(
      within(empty)
        .getByRole("link", { name: "打开用例" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/12");
  });

  it("团队只读行 + 配置里 stepScreenshots: true（复审补修 S-3）：开关照配置算——运行中通过的非视觉步照说「结束后可看」，不说成「没有截图」", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue({
      ...runningDetail(),
      steps: [stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" })],
    });
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...CASE_ROW,
      centralId: "c-1",
      configJson: '{"stepScreenshots":true}',
    });
    renderRunView();
    await caseLoaded();
    await screen.findByTestId("run-view-no-screenshot");
    const empty = screen.getByTestId("run-view-no-screenshot").textContent;
    expect(empty).toContain("运行结束后可以查看这一步的截图");
    expect(empty).not.toContain("这一步没有截图");
    expect(empty).not.toContain("每步截图");
  });

  it("用例查询出错但缓存里有行（重取失败）：开关按手里的行算——没开就劝开（终审修复波 V-08 顺手）", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValue(passedDetail());
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...CASE_ROW,
      configJson: null,
    });
    renderRunView();
    await caseLoaded();
    vi.mocked(UitestApi.caseGet).mockRejectedValue(new Error("数据库已关闭"));
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases", "detail", 12],
      });
    });
    // React Query 的订阅通知经 setTimeout(0) 批量派发：等一个宏任务让页面跟上
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      queryClient.getQueryState(["uitest", "cases", "detail", 12])?.status,
    ).toBe("error");
    // 手里的行没变：不先劝再撤——仍按没开劝开
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("每步截图");
    expect(
      within(empty)
        .getByRole("link", { name: "打开配置" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/12?tab=config");
  });
});
