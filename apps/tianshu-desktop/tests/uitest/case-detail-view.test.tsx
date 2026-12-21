// @vitest-environment jsdom
/**
 * CaseDetailView 查看态（DR 批3 Task 13-A；规格 DR1、DR5、DR23、DR38–DR42、
 * DR44–DR47；裁定 B3-5、B3-9、B3-14 至 B3-16、B3-18、B3-22、B3-24）：
 * - 页面在模块壳下（路由表由 uitest-routes.test 核），自己不注册顶栏；标题行
 *   （返回 / 用例名 / 最近结果 / 操作区）、标签栏（?tab=，replace 写回，带计数）、
 *   信息条、四个标签页；
 * - 运行入口（DR23 / DR46）：「运行 ▾」→「运行」或「回放 <HAR 文件名>」；视图层
 *   订阅 uitest:runStarted——payload.caseId 匹配当前用例时失效本用例的运行记录键
 *   前缀；只有本页发起的那次才跳到该运行的结果页（压栈，来路带用例 id——定时
 *   回归、会话里的重放是后台运行，不带走页面）；
 * - 「⋯」随行型变（DR70）：复制 / 导出 spec / 发布或同步 / 启停 / 删除（useCaseActions，
 *   删除确认框把「⋯」触发器传回去还焦点——B3-16）；在途时触发器「看着禁用、打不开
 *   菜单、仍可聚焦」，指针与键盘两条路径都核（守卫在 case-table/busy-menu-trigger，
 *   与行菜单共用一份——评审修复轮 1 I-1）；
 * - 四态：读取中 / 读取失败（重试）/ 查无此用例（页内空态，不再 toast 后跳转——
 *   B3-24）/ 就绪；步骤解析不了不出清单与编辑入口，但回滚的口子留着。
 * - 入口口径（评审修复轮 1）：配置页「回放并运行」查看态随标题行（团队只读行照常，
 *   M1）；回滚不绑在可编辑上（M7）。
 * 编辑态、录制接线、离开守卫、草稿提示与 ?edit=1 是 13-B 的（用例从 git 历史取回
 * 重写）。旧用例按迁移表迁入：A1–A8、B7、B8、C8、C16–C18、D1、D2、X1–X3。
 * 路由壳：createMemoryRouter + RouterProvider（data router，13-B 的 useBlocker 要求；
 * 本文件只用到 navigate / 真实历史栈）；api mock：UitestApi + CaseStaleConflictError 同
 * mock 命名空间单实例（版本历史的 instanceof 判别成立）；发布 / 同步的目标连接
 * useTeamConnId 打桩为「没有可用连接」；ipc 事件桩照 live-frame.test（window.ipcRenderer
 * on/off 数组注册表）；Radix 交互桩用 case-table-test-utils；真实 i18n（zh-CN）。
 */
import {
  act,
  cleanup,
  createEvent,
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
import { toast, type ToastT } from "sonner";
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
  UitestCaseRunStats,
  UitestCaseVersionDetail,
  UitestCaseVersionRow,
  UitestCaseVersionSource,
  UitestHarFile,
  UitestRunDetail,
  UitestRunListPage,
  UitestRunListRow,
  UitestRunSummary,
  UitestStepStatus,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { parseStepsError } from "../../src-react/domains/ai/uitest/lib/display";
import { SPEC_HEADER_NOTE } from "../../src-react/domains/ai/uitest/lib/spec-export";
import {
  deferred,
  installRadixStubs,
  removeRadixStubs,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => {
  // 版本历史的冲突判别类：mock 命名空间单实例——视图与本测试导入同源
  class CaseStaleConflictError extends Error {}
  return {
    CaseStaleConflictError,
    UitestApi: {
      caseGet: vi.fn(),
      caseUpdate: vi.fn(),
      caseDelete: vi.fn(),
      runCase: vi.fn(),
      runGet: vi.fn(),
      runListAll: vi.fn(),
      caseVersions: vi.fn(),
      caseVersionGet: vi.fn(),
      caseRollback: vi.fn(),
      harList: vi.fn(),
      credentialList: vi.fn(),
      caseRunStats: vi.fn(),
      folderList: vi.fn(),
      exportSpec: vi.fn(),
      casePublishToTeam: vi.fn(),
      caseSyncFromTeam: vi.fn(),
      caseDuplicate: vi.fn(),
    },
  };
});

// 发布 / 同步的目标连接：本文件不测两条通道的调用，缺省「没有可用连接」
vi.mock("../../src-react/domains/ai/uitest/hooks/use-team-conn-id", () => ({
  useTeamConnId: () => null,
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import CaseDetailView from "../../src-react/domains/ai/uitest/views/CaseDetailView";

// localStorage stub（use-case-draft.test 同款）：本仓 vitest jsdom 环境下裸
// localStorage 全局为 undefined，而 i18n 语言检测读裸全局——先以内存 stub 供全文件
// 共用（13-B 的草稿用例也靠它）
vi.hoisted(() => {
  const memory = new Map<string, string>();
  const stub = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: stub,
    configurable: true,
    writable: true,
  });
});

// Radix Dialog / DropdownMenu 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

// —— ipc 事件桩：数组注册表（live-frame.test 同款） ——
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

/** 触发主进程事件广播（payload 取 args[0]） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

/** 此刻有没有标题含这段文字的 toast（本文件的 sonner 是真 toast，没打桩） */
const hasToast = (fragment: string): boolean =>
  toast.getToasts().some((x) => String((x as ToastT).title).includes(fragment));

const ISO = "2026-11-26T00:00:00.000Z";

function caseRow(overrides: Partial<UitestCaseRow> = {}): UitestCaseRow {
  return {
    id: 12,
    userId: 1,
    workspaceId: 7,
    name: "登录冒烟",
    description: null,
    baseUrl: "https://a.test",
    stepsJson: "[]",
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: ISO,
    updatedAt: ISO,
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    ...overrides,
  };
}

/** 三个步骤的 stepsJson（标签栏计数「步骤 3」） */
const THREE_STEPS_JSON = JSON.stringify([
  { kind: "goto", url: "/login" },
  { kind: "act", action: "click", locators: [{ by: "css", selector: "#go" }] },
  { kind: "goto", url: "/home" },
]);

/** 运行记录的一行（runListAll 替身） */
function listRunRow(id: number, caseId = 12): UitestRunListRow {
  return {
    id,
    caseId,
    triggerType: "replay",
    status: "passed",
    passedSteps: 1,
    failedSteps: 0,
    totalSteps: 1,
    durationMs: 120,
    error: null,
    startedAt: ISO,
    finishedAt: ISO,
    failureCategory: null,
    datasetIndex: null,
    attempt: null,
    caseName: "登录冒烟",
    folderId: null,
  };
}

/** 运行记录的一页：count 条（id 从 count 到 1，最新在前） */
function runListPage(count: number, caseId = 12): UitestRunListPage {
  return {
    rows: Array.from({ length: count }, (_, index) =>
      listRunRow(count - index, caseId),
    ),
    total: count,
    counts: { passed: count, failed: 0, error: 0, running: 0 },
  };
}

function versionRow(
  version: number,
  source: UitestCaseVersionSource = "human",
): UitestCaseVersionRow {
  return { version, source, createdAt: ISO, summary: null };
}

/** 某一版的整行（caseVersionGet 替身）：内容随意——本文件只看「回滚到这一版」
 *  出不出，差异本身由 versions-tab.test 核 */
function versionDetail(version: number): UitestCaseVersionDetail {
  return {
    version,
    source: "human",
    createdAt: ISO,
    name: "登录冒烟",
    baseUrl: "https://a.test",
    description: null,
    tagsJson: "[]",
    stepsJson: "[]",
    configJson: null,
  };
}

/** 最近一次运行的详情（runGet 替身）：结果行按 stepIndex 依次给状态 */
function runDetail(
  runId: number,
  statuses: UitestStepStatus[],
): UitestRunDetail {
  return {
    run: {
      id: runId,
      caseId: 12,
      triggerType: "replay",
      status: "failed",
      passedSteps: statuses.filter((status) => status === "passed").length,
      failedSteps: statuses.filter((status) => status === "failed").length,
      totalSteps: 3,
      durationMs: 30,
      sessionId: null,
      stepsSnapshotJson: THREE_STEPS_JSON,
      error: null,
      startedAt: ISO,
      finishedAt: ISO,
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: statuses.map((status, index) => ({
      id: index + 1,
      runId,
      stepIndex: index,
      stepKind: "goto",
      action: null,
      status,
      detail: null,
      durationMs: 10,
      screenshotPath: null,
      diffImageRelPath: null,
      startedAt: ISO,
    })),
  };
}

const RUN_DONE: UitestRunSummary = {
  id: 9,
  status: "passed",
  passedSteps: 1,
  failedSteps: 0,
  totalSteps: 1,
  error: null,
};

/** 用例运行统计替身（caseRunStats） */
function runStats(
  overrides: Partial<UitestCaseRunStats> = {},
): UitestCaseRunStats {
  return {
    stats: [{ caseId: 12, statuses: [], lastDurationMs: null, flaky: false }],
    runningCaseIds: [],
    ...overrides,
  };
}

const HAR_FILES: UitestHarFile[] = [
  { name: "a.har", size: 1024, recordedAt: ISO },
  { name: "b.har", size: 2048, recordedAt: ISO },
];

/** 导出 spec 的步骤夹具（case-detail-export.test 原样）：goto 相对地址 + act click */
const EXPORT_STEPS_JSON =
  '[{"kind":"goto","url":"/login"},{"kind":"act","action":"click","locators":[{"by":"role","role":"button","name":"登录"}]}]';

/** 旧端 schema 不认识的步骤（未知 action）：parseSteps 显式拒收——「步骤解析不了」
 *  各用例的夹具 */
const WARP_STEPS_JSON =
  '[{"kind":"act","action":"warp","locators":[{"by":"css","selector":"#go"}]}]';

/** 此刻有没有标题以这段文字开头的 toast */
const hasToastStarting = (prefix: string): boolean =>
  toast.getToasts().some((x) => String((x as ToastT).title).startsWith(prefix));

/** 列表页替身：渲染当前路径——返回类导航的落点（DR 批1 起新用例页
 *  /module/ai/uitest/cases）靠它钉 */
function ListStub() {
  const { pathname } = useLocation();
  return <div data-testid="uitest-list-stub">{pathname}</div>;
}

/** 运行结果页替身：渲染当前路径与来路 state——运行记录行点击 / runStarted 跳转的
 *  落点。内存路由的扁平路由表没有根路由，导航到未登记的路径会抛异常而不是渲染
 *  404，所以这条必须登记 */
function RunStub() {
  const { pathname, search, state } = useLocation();
  return (
    <div data-testid="uitest-run-stub">
      {pathname}
      {search}
      {JSON.stringify(state)}
    </div>
  );
}

/** 本次渲染用的 QueryClient（renderCaseView 每次新建一个并记在这里——用例
 *  要 spyOn invalidateQueries 断言失效的键时拿它） */
let queryClient: QueryClient;

/** 路由壳（data router）：列表与运行结果两条路由替身供删除、运行跳转的落点断言。
 *  path 是初始地址（缺省第 12 号用例的详情页，不带查询参数）；返回值带
 *  router——查当前地址与导航动作、在 router.navigate 上 spy 用 */
function renderCaseView(path = "/module/ai/uitest/case/12") {
  const router = createMemoryRouter(
    [
      {
        path: "/module/ai/uitest/case/:id",
        element: <CaseDetailView />,
      },
      {
        path: "/module/ai/uitest/runs/:runId",
        element: <RunStub />,
      },
      {
        path: "/module/ai/uitest/cases",
        element: <ListStub />,
      },
    ],
    { initialEntries: [path] },
  );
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

/** 「运行 ▾」触发器（在途时转圈并禁用） */
const runMenuTrigger = (): HTMLElement => screen.getByTestId("case-run-menu");

/** 「⋯」触发器——菜单开着时 Radix 给菜单外的一切加 aria-hidden，getByRole 找不到，
 *  所以先拿到再开菜单（同一个元素在用例里复用） */
const moreTrigger = (): HTMLElement =>
  screen.getByRole("button", { name: "更多操作" });

/** 打开 Radix 下拉菜单：pointerDown 展开，再补一个 click（case-table-test-utils 的
 *  openRowMenu 同款）。菜单就位与否由调用方 await */
function openMenu(trigger: HTMLElement): void {
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
}

beforeEach(() => {
  listeners.clear();
  offSpies.length = 0;
  localStorage.clear();
  toast.dismiss();
  vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(caseRow());
  vi.mocked(UitestApi.runListAll).mockReset().mockResolvedValue(runListPage(0));
  // 步骤标签页默认不叠加（用例没有 lastRunId）：runGet 只留桩，用例断言它没被调用
  vi.mocked(UitestApi.runGet).mockReset().mockResolvedValue(null);
  vi.mocked(UitestApi.caseVersions)
    .mockReset()
    .mockResolvedValue([versionRow(1)]);
  vi.mocked(UitestApi.caseRunStats).mockReset().mockResolvedValue(runStats());
  vi.mocked(UitestApi.credentialList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.harList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset().mockResolvedValue(1);
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.exportSpec)
    .mockReset()
    .mockResolvedValue("D:/out/x.spec.ts");
});

afterEach(cleanup);

/** 跟随新运行（DR 批2 Task 9，规格 DR23；裁定 R-25；终审修复 B2-I1）：视图层订阅
 *  uitest:runStarted——payload.caseId 匹配当前用例时失效本用例的运行记录键前缀；只有
 *  本页点「运行 ▾ → 运行」发起的那次才跳到该运行的结果页（/module/ai/uitest/runs/
 *  <runId>，压栈，来路带用例 id——DR23 原文「用例详情页上发起的运行」；定时回归、
 *  会话里的重放是后台运行，不带走页面）；页内不展开运行详情（RunDetail 退役，
 *  行为迁到 RunView——见 run-view.test.tsx），runFinished 不订阅（终态刷新由全局
 *  失效负责）；caseId 不匹配忽略；卸载 off。导航断言走真实内存路由：router.navigate
 *  上 spy 钉次数与实参，router.state 钉落点与压栈 */
describe("CaseDetailView 跟随新运行与运行入口（DR23 / DR46，R-25）", () => {
  it("初始：用例没有 lastRunId → 不拉运行详情（runGet 未调用），视图订阅 runStarted", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
  });

  it("「运行记录」标签页的行点击 → 进这次运行的结果页（压栈，来路带用例 id）；页内不展开运行详情", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValue({
      rows: [listRunRow(42)],
      total: 1,
      counts: { passed: 1, failed: 0, error: 0, running: 0 },
    });
    const { router } = renderCaseView("/module/ai/uitest/case/12?tab=runs");
    await screen.findByText("登录冒烟");
    const navigateSpy = vi.spyOn(router, "navigate");
    fireEvent.click(await screen.findByTestId("run-row-42"));
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy.mock.calls[0][0]).toBe("/module/ai/uitest/runs/42");
    // 第二参带 state（react-router 内部还会往里加别的键，比不了整参）；精确的来路
    // state 与「压栈」由 router.state 钉
    expect(navigateSpy.mock.calls[0][1]).toMatchObject({
      state: { caseId: 12 },
    });
    await screen.findByTestId("uitest-run-stub");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/42");
    expect(router.state.location.state).toEqual({ caseId: 12 });
    expect(router.state.historyAction).toBe("PUSH");
    // 页内没有运行详情：不拉 runGet
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
  });

  it("没点过「运行」时来一条本用例的 runStarted（定时回归 / 会话里的重放）→ 只失效运行记录，不跳转（DR23 原文；B2-I1）", async () => {
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const navigateSpy = vi.spyOn(router, "navigate");
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await act(async () => {
      await Promise.resolve();
    });
    // 后台运行不带走页面：用户正在读用例，页面自己不能走
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    expect(screen.queryByTestId("uitest-run-stub")).toBeNull();
    // 运行记录键前缀照旧失效（caseRunsKey(caseId, 页码) 的前缀）——此刻 run 行已
    // 落库 running，「运行记录」里照常出现
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "case", 12],
    });
  });

  it("caseId 不匹配的 runStarted 忽略（不跳转、不失效）", async () => {
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const navigateSpy = vi.spyOn(router, "navigate");
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    act(() => emit("uitest:runStarted", { runId: 5, caseId: 999 }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    // 运行记录也不失效（挂载时取过 1 次，不因他用例的开跑再取）
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "case", 12],
    });
    expect(vi.mocked(UitestApi.runListAll)).toHaveBeenCalledTimes(1);
  });

  it("点「运行 ▾ → 运行」→ 开跑即被带到这次运行的结果页（压栈，来路带用例 id；B2-I1）", async () => {
    // runCase 的 invoke 要等整次运行结束才返回，而主进程在 createRun 之后立刻
    // 推 runStarted——所以 runStarted 一定先于 run 的收尾到达；这里让 runCase 悬着，
    // 模拟这个时序
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase).mockReturnValue(pending.promise);
    const { router } = renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("登录冒烟");
    openMenu(runMenuTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "运行" }));
    // 详情页上的运行带实时画面（DR23：不传 observe:false）——普通运行入参形状是
    // (caseId, {})，与 runCase(caseId) 发到主进程的参数等价
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledWith(12, {}),
    );
    // 开跑：主进程推 runStarted → 页面跟到这次运行
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByTestId("uitest-run-stub");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/9");
    expect(router.state.location.state).toEqual({ caseId: 12 });
    // 压栈：结果页的「返回」回到用例页
    expect(router.state.historyAction).toBe("PUSH");
    // 跟同时运行记录键前缀照旧失效（回到本页时列表是新的）
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "case", 12],
    });
    // 不在页内展开运行详情（R-25）：不拉 runGet
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
    // 运行结束（页面已离开，收尾照做、不再有提示）
    await act(async () => {
      pending.resolve(RUN_DONE);
      await pending.promise;
    });
    expect(hasToast("重放完成")).toBe(false);
  });

  it("运行完成不再弹「重放完成」：等「运行 ▾」恢复可用（收尾全做完）再断言；跑完刷新用例行", async () => {
    vi.mocked(UitestApi.runCase).mockResolvedValue(RUN_DONE);
    renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("登录冒烟");
    const runButton = screen.getByRole("button", { name: "运行" });
    openMenu(runButton);
    fireEvent.click(await screen.findByRole("menuitem", { name: "运行" }));
    // 发起中：「运行 ▾」禁用
    await waitFor(() => expect(runButton.hasAttribute("disabled")).toBe(true));
    // 运行完成：runCase 落定 → 刷新用例行 → finally 里按钮恢复可用。等到按钮恢复再
    // 断言没有「重放完成」——收尾都在它之前做完，不靠时序运气
    await waitFor(() => expect(runButton.hasAttribute("disabled")).toBe(false));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases", "detail", 12],
    });
    expect(hasToast("重放完成")).toBe(false);
  });

  it("运行发起失败（runCase 拒绝）→ toast 报错、运行记录失效、不跳转；之后的 runStarted 也不带走页面", async () => {
    vi.mocked(UitestApi.runCase).mockRejectedValue(new Error("已有运行在跑"));
    const { router } = renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const navigateSpy = vi.spyOn(router, "navigate");
    await screen.findByText("登录冒烟");
    const runButton = screen.getByRole("button", { name: "运行" });
    openMenu(runButton);
    fireEvent.click(await screen.findByRole("menuitem", { name: "运行" }));
    await waitFor(() => expect(hasToast("操作失败：已有运行在跑")).toBe(true));
    // 失败路径后端也已收口 error run 落库：运行记录一并刷新
    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["uitest", "runs", "case", 12],
      }),
    );
    await waitFor(() => expect(runButton.hasAttribute("disabled")).toBe(false));
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    // 发起没成：「要跟这次运行」的意愿已随 finally 复位——之后别处发起的运行
    // （定时回归、会话里的重放）不带走页面
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
  });

  it("卸载 off：runStarted 监听器移除；页面不再订阅 runFinished（R-25）", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    // 页内没有运行详情了：终态刷新靠全局失效，这里不订阅 runFinished
    expect(listeners.get("uitest:runFinished")).toBeUndefined();
    unmount();
    expect((listeners.get("uitest:runStarted") ?? []).length).toBe(0);
    // 查看态只有 runStarted 一个订阅（录制的三个订阅随编辑态在 Task 13-B 接回，
    // 届时是 4 个 off）
    expect(offSpies).toHaveLength(1);
    for (const spy of offSpies) {
      expect(spy).toHaveBeenCalled();
    }
  });
});

describe("CaseDetailView 标签页、计数与步骤叠加（DR39 / DR42 / B3-14 / B3-22）", () => {
  it("标签页与地址：默认步骤；点「运行记录」→ 地址带 ?tab=runs 且不堆历史（replace）；三个计数「步骤 3」「运行记录 12」「版本历史 2」（查询没到时不显示数字）；查看态不清掉 ?step=（B3-22）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: THREE_STEPS_JSON }),
    );
    // 运行记录先悬着：计数「查询还没到时不显示数字（不显示 0）」
    const pending = deferred<UitestRunListPage>();
    vi.mocked(UitestApi.runListAll).mockReturnValue(pending.promise);
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([
      versionRow(2),
      versionRow(1),
    ]);
    const { router } = renderCaseView("/module/ai/uitest/case/12?step=1");
    // 步骤 = 解析出的步骤数；运行记录没到 → 只有名字
    expect(await screen.findByRole("tab", { name: "步骤 3" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "运行记录" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "配置" })).toBeTruthy();
    const tabs = within(
      screen.getByRole("tablist", { name: "用例详情" }),
    ).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
    pending.resolve(runListPage(12));
    // 运行记录 = 查询的 total，版本历史 = 列表长度（两条查询各自落定）
    expect(
      await screen.findByRole("tab", { name: "运行记录 12" }),
    ).toBeTruthy();
    expect(await screen.findByRole("tab", { name: "版本历史 2" })).toBeTruthy();
    // 默认是步骤标签页：三行都不可点（没有运行记录就没有 ?step=N 可去——地址上的
    // ?step=1 查看态不消费）；地址原样，不主动清掉 step（B3-22）
    expect(screen.getAllByTestId("step-row")).toHaveLength(3);
    for (const row of screen.getAllByTestId("step-row")) {
      expect(within(row).queryByRole("button")).toBeNull();
    }
    expect(router.state.location.search).toBe("?step=1");
    const navigateSpy = vi.spyOn(router, "navigate");
    fireEvent.click(screen.getByRole("tab", { name: "运行记录 12" }));
    await waitFor(() =>
      expect(router.state.location.search).toBe("?tab=runs&step=1"),
    );
    // replace：不堆历史
    expect(router.state.historyAction).toBe("REPLACE");
    expect(navigateSpy.mock.calls[0][1]).toMatchObject({ replace: true });
    expect(screen.getByTestId("case-runs-tab")).toBeTruthy();
    expect(
      screen
        .getByRole("tab", { name: "运行记录 12" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryAllByTestId("step-row")).toHaveLength(0);
  });

  it("步骤叠加：有 lastRunId → 开关默认开、runGet 被调；点第 2 行 → /runs/<id>?step=1；关掉开关 → 行里没有 button", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({
        stepsJson: THREE_STEPS_JSON,
        lastRunId: 9,
        lastRunStatus: "failed",
      }),
    );
    // 这次运行只跑到第 2 步：第 3 步没有结果行，不可点
    vi.mocked(UitestApi.runGet).mockResolvedValue(
      runDetail(9, ["passed", "failed"]),
    );
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const toggle = await screen.findByRole("switch", {
      name: "叠加最近一次运行的结果",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledWith(9);
    const rows = await screen.findAllByTestId("step-row");
    expect(rows).toHaveLength(3);
    // 叠加着：有结果行的两行是按钮（第 2 行失败，整行淡红底），第 3 行不可点
    await waitFor(() =>
      expect(within(rows[1]).getByRole("button")).toBeTruthy(),
    );
    expect(within(rows[0]).queryByRole("button")).toBeTruthy();
    expect(within(rows[2]).queryByRole("button")).toBeNull();
    expect(rows[1].getAttribute("data-status")).toBe("failed");
    // 关掉开关：清单照出，行不可点（不查运行详情）
    const callsBefore = vi.mocked(UitestApi.runGet).mock.calls.length;
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    for (const row of screen.getAllByTestId("step-row")) {
      expect(within(row).queryByRole("button")).toBeNull();
    }
    expect(vi.mocked(UitestApi.runGet).mock.calls.length).toBe(callsBefore);
    // 开回来：再点第 2 行去最近一次运行的 ?step=1（来路带用例 id）
    fireEvent.click(toggle);
    const second = await waitFor(() => {
      const row = screen.getAllByTestId("step-row")[1];
      const button = within(row).queryByRole("button");
      expect(button).not.toBeNull();
      return button as HTMLElement;
    });
    const navigateSpy = vi.spyOn(router, "navigate");
    fireEvent.click(second);
    expect(navigateSpy.mock.calls[0][0]).toBe(
      "/module/ai/uitest/runs/9?step=1",
    );
    expect(navigateSpy.mock.calls[0][1]).toMatchObject({
      state: { caseId: 12 },
    });
    expect((await screen.findByTestId("uitest-run-stub")).textContent).toBe(
      "/module/ai/uitest/runs/9?step=1" + JSON.stringify({ caseId: 12 }),
    );
  });
});

describe("CaseDetailView 四态（读取中 / 读取失败 / 查无此用例 / 就绪）", () => {
  it("四态：读取中、读取失败（带重试）、查无此用例、就绪（标题行的最近结果与「不稳定」徽标取自运行统计）", async () => {
    // 读取中
    const load = deferred<UitestCaseRow | null>();
    vi.mocked(UitestApi.caseGet).mockReturnValue(load.promise);
    const loading = renderCaseView();
    expect(await screen.findByTestId("case-detail-loading")).toBeTruthy();
    expect(screen.queryByTestId("case-header")).toBeNull();
    await act(async () => {
      load.resolve(caseRow());
    });
    await screen.findByText("登录冒烟");
    loading.unmount();

    // 读取失败：带原因与重试；重试成功进就绪态
    vi.mocked(UitestApi.caseGet)
      .mockRejectedValueOnce(new Error("库文件被占用"))
      .mockResolvedValue(caseRow());
    const failed = renderCaseView();
    const error = await screen.findByTestId("case-detail-error");
    expect(error.textContent).toContain("用例加载失败：库文件被占用");
    expect(screen.queryByTestId("case-header")).toBeNull();
    fireEvent.click(screen.getByTestId("case-detail-retry"));
    await screen.findByText("登录冒烟");
    failed.unmount();

    // 查无此用例：页内空态（详见「查无此用例」用例）
    vi.mocked(UitestApi.caseGet).mockResolvedValue(null);
    const missing = renderCaseView();
    expect(
      (await screen.findByTestId("case-detail-missing")).textContent,
    ).toContain("用例不存在或无权访问");
    expect(screen.queryByTestId("case-detail-loading")).toBeNull();
    missing.unmount();

    // 就绪：用例在跑 → 最近结果显示「运行中」；近窗里通过和失败并存 → 「不稳定」
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ lastRunStatus: "passed" }),
    );
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      runStats({
        stats: [
          {
            caseId: 12,
            statuses: ["failed", "passed"],
            lastDurationMs: 80,
            flaky: true,
          },
        ],
        runningCaseIds: [12],
      }),
    );
    renderCaseView();
    const header = await screen.findByTestId("case-header");
    await waitFor(() =>
      expect(within(header).getByText("运行中")).toBeTruthy(),
    );
    expect(within(header).getByText("不稳定")).toBeTruthy();
    expect(within(header).queryByText("通过")).toBeNull();
  });

  it("查无此用例（B3-24）：页内空态「用例不存在或无权访问」+「返回用例」，标题行只剩「返回」；地址不变、不 toast", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(null);
    const { router } = renderCaseView();
    const navigateSpy = vi.spyOn(router, "navigate");
    const missing = await screen.findByTestId("case-detail-missing");
    expect(missing.textContent).toContain("用例不存在或无权访问");
    // 标题行只剩「返回」：没有用例名、没有操作区，也没有标签栏与信息条
    expect(screen.getByRole("button", { name: "返回" })).toBeTruthy();
    expect(screen.queryByTestId("case-run-menu")).toBeNull();
    expect(screen.queryByTestId("case-menu")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("case-info-bar")).toBeNull();
    // 不再 toast 后跳转：地址不变、没有 toast
    expect(hasToast("用例不存在")).toBe(false);
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    expect(screen.queryByTestId("uitest-list-stub")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "返回用例" }));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });
});

describe("CaseDetailView 标题行（DR38 / DR46 / DR70 / B3-9 / B3-16）", () => {
  it('「运行 ▾」的 HAR（DR46）：没开 HAR → 菜单只有「运行」；开了且有文件 → 列出文件，点一个 → runCase(9, { harName: "a.har" })', async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(caseRow({ id: 9 }));
    const off = renderCaseView("/module/ai/uitest/case/9");
    await screen.findByText("登录冒烟");
    openMenu(runMenuTrigger());
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["运行"]);
    expect(UitestApi.harList).not.toHaveBeenCalled();
    off.unmount();

    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ id: 9, configJson: '{"harReplay":true}' }),
    );
    vi.mocked(UitestApi.harList).mockResolvedValue(HAR_FILES);
    renderCaseView("/module/ai/uitest/case/9");
    await screen.findByText("登录冒烟");
    openMenu(runMenuTrigger());
    await screen.findByRole("menuitem", { name: "回放 a.har" });
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["运行", "回放 a.har", "回放 b.har"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "回放 a.har" }));
    await waitFor(() =>
      expect(UitestApi.runCase).toHaveBeenCalledWith(9, { harName: "a.har" }),
    );
  });

  it("「⋯」菜单随行型变（Review Focus 5）：私有行 复制一份 / 导出 spec / 发布到团队 / 停用 / 删除用例；已发布行 复制一份 / 导出 spec / 从团队同步——没有录制、编辑、启停、删除；「运行 ▾」两种行都照常出", async () => {
    const privateView = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.getByRole("button", { name: "录制" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "编辑" })).toBeTruthy();
    openMenu(moreTrigger());
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["复制一份", "导出 spec", "发布到团队", "停用", "删除用例"]);
    privateView.unmount();

    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ centralId: "c-1" }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByTestId("info-edit")).toBeNull();
    expect(runMenuTrigger()).toBeTruthy();
    openMenu(moreTrigger());
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["复制一份", "导出 spec", "从团队同步"]);
  });

  it("启停（B3-9）：「⋯ → 停用」→ caseUpdate(9, { enabled: false })，信息条变「已停用」，菜单里换成「启用」", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockResolvedValueOnce(caseRow({ id: 9 }))
      .mockResolvedValue(caseRow({ id: 9, enabled: false }));
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ id: 9, enabled: false }),
    );
    renderCaseView("/module/ai/uitest/case/9");
    await screen.findByText("登录冒烟");
    expect(screen.getByTestId("info-enabled").textContent).toBe("已启用");
    const trigger = moreTrigger();
    openMenu(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    await waitFor(() =>
      expect(UitestApi.caseUpdate).toHaveBeenCalledWith(9, { enabled: false }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("info-enabled").textContent).toBe("已停用"),
    );
    openMenu(trigger);
    expect(await screen.findByRole("menuitem", { name: "启用" })).toBeTruthy();
  });

  it("确认框还焦点（B3-16）：「⋯ → 删除用例」后点取消 → 焦点回到「⋯」触发器", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    const trigger = moreTrigger();
    openMenu(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    // 关框后回到「⋯」触发器（Radix 在 setTimeout(0) 里派发关闭事件，等一拍）
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

/** 删除、导出与导航落点（入口都在标题行的「⋯」）：删除走 useCaseActions（确认框的
 *  文案是 list.deleteTitle / list.deleteBody；成功 toast list.toastDeleted、失效
 *  ["uitest","cases"] 前缀与运行列表、回 true 页面离开）；导出 spec 自旧页
 *  handleExportSpec 搬进标题行（case-detail-export.test 的三条并入）；返回判据是
 *  lib/history-entry（B3-18：站内没有前一项就去用例页） */
describe("CaseDetailView 删除、导出与导航落点（⋯ 菜单；R69 / B3-18 / R-b3）", () => {
  it("删除入口：确认框写明用例名；点「确定」→ caseDelete + toast + 回列表", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("登录冒烟");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseDelete)).toHaveBeenCalledWith(12),
    );
    await waitFor(() => expect(hasToast("用例已删除")).toBe(true));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });

  it("centralId 非空（团队只读行）：编辑 / 录制 / 编辑信息 / 删除入口均不渲染（R69；菜单各项另见「⋯」菜单随行型变）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ centralId: "c-1" }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByTestId("info-edit")).toBeNull();
    openMenu(moreTrigger());
    await screen.findByRole("menuitem", { name: "从团队同步" });
    expect(screen.queryByRole("menuitem", { name: "删除用例" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "停用" })).toBeNull();
  });

  it("删除成功后失效用例列表（不带 workspaceId 的前缀键）与运行列表（删用例级联删运行行，R-b3）；随后回到用例页；在途期间详情键不重拉——重拉会落成「查无此用例」的空态（R-b3 同一道考虑）", async () => {
    // 真删之后 caseGet 回 null：在途期间详情键若被前缀失效重拉，本页会先翻成空态
    vi.mocked(UitestApi.caseGet)
      .mockResolvedValueOnce(caseRow())
      .mockResolvedValue(null);
    renderCaseView();
    await screen.findByText("登录冒烟");
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "确定",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "list"],
    });
    // 详情键只有挂载那一次取数：删除在途期间它被停掉（停用中的查询不算活动，前缀
    // 失效不重拉），页面没有先翻成「查无此用例」就离开了
    expect(vi.mocked(UitestApi.caseGet)).toHaveBeenCalledTimes(1);
  });

  it("删除在途：「⋯」触发器看着禁用、重开不了菜单，不会再发第二个 caseDelete；删完回列表", async () => {
    const pending = deferred<number>();
    vi.mocked(UitestApi.caseDelete).mockReturnValue(pending.promise);
    renderCaseView();
    await screen.findByText("登录冒烟");
    const trigger = moreTrigger();
    openMenu(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    // 确认后框立刻关；caseDelete 在途期间入口禁用，点了也不发第二个
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(vi.mocked(UitestApi.caseDelete)).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(trigger.getAttribute("aria-disabled")).toBe("true"),
    );
    openMenu(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(vi.mocked(UitestApi.caseDelete)).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });

  it("删除在途（键盘路径，评审修复轮 1 I-1）：触发器上按 Enter / 空格 / ArrowDown / ArrowUp 都打不开菜单，Tab 不被拦；触发器没有原生 disabled、焦点还在它上面", async () => {
    const pending = deferred<number>();
    vi.mocked(UitestApi.caseDelete).mockReturnValue(pending.promise);
    renderCaseView();
    await screen.findByText("登录冒烟");
    const trigger = moreTrigger();
    openMenu(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "确定",
      }),
    );
    await waitFor(() =>
      expect(trigger.getAttribute("aria-disabled")).toBe("true"),
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // 「看着禁用、打不开菜单，但仍然可聚焦」：不是原生 disabled，确认框关框后焦点
    // 还到触发器上（B3-16）——键盘用户做完一次操作焦点不会掉到页面底部
    expect((trigger as HTMLButtonElement).disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    // 会开菜单的键全被拦：Radix 的触发器经 data-state 反映开合，文档里没有菜单
    for (const key of ["Enter", " ", "ArrowDown", "ArrowUp"]) {
      fireEvent.keyDown(trigger, { key });
      await act(async () => {
        await Promise.resolve();
      });
      expect(trigger.getAttribute("data-state")).toBe("closed");
      expect(screen.queryByRole("menu")).toBeNull();
    }
    // Tab 不在其中：事件没有 defaultPrevented（jsdom 不做焦点巡游，「焦点能离开」
    // 以此为证——case-list-central 行菜单侧同一口径）
    const tab = createEvent.keyDown(trigger, { key: "Tab" });
    fireEvent(trigger, tab);
    expect(tab.defaultPrevented).toBe(false);
    // 对照：会开菜单的键的事件确实被拦了
    const enter = createEvent.keyDown(trigger, { key: "Enter" });
    fireEvent(trigger, enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(vi.mocked(UitestApi.caseDelete)).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });

  it("删除：确认框点「取消」不调 caseDelete", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(vi.mocked(UitestApi.caseDelete)).not.toHaveBeenCalled();
    expect(screen.getByText("登录冒烟")).toBeTruthy();
  });

  it("返回与删除成功落到用例页 /module/ai/uitest/cases；查无此用例是页内空态、不导航（B3-24——详见「查无此用例」用例）", async () => {
    const expectListPath = async () => {
      await waitFor(() =>
        expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
          "/module/ai/uitest/cases",
        ),
      );
    };
    // 返回（内存路由里站内没有前一项——去兜底的用例页）
    const viewed = renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await expectListPath();
    viewed.unmount();

    // 删除成功（提示「用例已删除」）
    const deleted = renderCaseView();
    await screen.findByText("登录冒烟");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await expectListPath();
    await waitFor(() => expect(hasToast("用例已删除")).toBe(true));
    deleted.unmount();

    // 查无此用例：页内空态，地址不变（不再 toast 后 replace 回列表）
    vi.mocked(UitestApi.caseGet).mockResolvedValue(null);
    const { router } = renderCaseView();
    await screen.findByTestId("case-detail-missing");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    expect(screen.queryByTestId("uitest-list-stub")).toBeNull();
  });

  it("「⋯ → 导出 spec」→ exportSpec(用例名, 模板内容)，成功 toast", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: EXPORT_STEPS_JSON }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "导出 spec" }));
    // toast 断言走 getToasts()（无 Toaster 挂载，toast.test 同口径）
    await waitFor(() => expect(hasToast("spec 文件已保存")).toBe(true));
    expect(vi.mocked(UitestApi.exportSpec)).toHaveBeenCalledTimes(1);
    const [defaultName, content] = vi.mocked(UitestApi.exportSpec).mock
      .calls[0] as [string, string];
    expect(defaultName).toBe("登录冒烟");
    // 内容为模板：头注释 + goto 已按 baseUrl 解析 + act click 行
    expect(content).toContain(SPEC_HEADER_NOTE.escapeHatch);
    expect(content).toContain('await page.goto("https://a.test/login");');
    expect(content).toContain('getByRole("button", { name: "登录" }).click()');
  });

  it("步骤 JSON 非法 → 「⋯ → 导出 spec」出错误 toast，不调 exportSpec", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ id: 13, stepsJson: '{"kind":"goto"}' }),
    );
    renderCaseView("/module/ai/uitest/case/13");
    await screen.findByText("登录冒烟");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "导出 spec" }));
    await waitFor(() => expect(hasToastStarting("spec 导出失败")).toBe(true));
    expect(vi.mocked(UitestApi.exportSpec)).not.toHaveBeenCalled();
  });

  it("用户取消保存对话框（resolve null）→ 无成功 toast", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: EXPORT_STEPS_JSON }),
    );
    vi.mocked(UitestApi.exportSpec).mockResolvedValue(null);
    renderCaseView();
    await screen.findByText("登录冒烟");
    openMenu(moreTrigger());
    fireEvent.click(await screen.findByRole("menuitem", { name: "导出 spec" }));
    // 等微任务队列清空（exportSpec promise 已结算）
    await waitFor(() =>
      expect(vi.mocked(UitestApi.exportSpec)).toHaveBeenCalledTimes(1),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      toast
        .getToasts()
        .filter((t) => (t as ToastT).title === "spec 文件已保存"),
    ).toEqual([]);
  });
});

/** 步骤解析不了转只读（PA 批 4b 终审修复波，终审 I-1）：自己解析不了的步骤（旧端
 *  schema 不认识的 action）不出清单、叠加开关与录制 / 编辑 / 编辑信息入口，说明带
 *  原因并附原始 JSON；只读的是步骤编辑面——运行与删除入口照常 */
describe("CaseDetailView 解析不了的步骤转只读（PA 批 4b 终审修复波）", () => {
  it("没有「录制」「编辑」「编辑信息」入口（编辑器随之不出）、说明带原因；运行与删除入口照常", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: WARP_STEPS_JSON }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByTestId("info-edit")).toBeNull();
    expect(screen.queryByTestId("steps-editor")).toBeNull();
    expect(screen.queryByRole("button", { name: "JSON 模式" })).toBeNull();
    // 不出清单与叠加开关；原因取真实 parseSteps 的报错（不在测试里重写 zod 文案），
    // 附原始 JSON
    expect(screen.queryAllByTestId("step-row")).toHaveLength(0);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByTestId("steps-error").textContent).toBe(
      `步骤无法解析：${parseStepsError(WARP_STEPS_JSON)}`,
    );
    expect(screen.getByTestId("steps-raw").textContent).toBe(WARP_STEPS_JSON);
    // 只读的是步骤编辑面：「运行 ▾」与「⋯ → 删除用例」照常
    expect(runMenuTrigger()).toBeTruthy();
    openMenu(moreTrigger());
    expect(
      await screen.findByRole("menuitem", { name: "删除用例" }),
    ).toBeTruthy();
  });

  it("stepsJson 不是字符串（异常的行）→ 同按解析失败处理", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...caseRow(),
      stepsJson: undefined as unknown as string,
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByTestId("info-edit")).toBeNull();
    const note = screen.getByTestId("steps-error").textContent ?? "";
    expect(note).toContain("步骤无法解析：");
    expect(screen.getByTestId("steps-raw").textContent).toBe("");
  });
});

/** 评审修复轮 1 的两条裁定（控制器定）：配置标签页的「回放并运行」查看态随标题行
 *  「运行 ▾」——团队只读行照常（M1）；回滚不绑在「可编辑」上——步骤解析不了的私有行
 *  靠它回到能解析的旧版（M7）。编辑态的口径（两处都不传 / 不出）是 13-B 的 */
describe("CaseDetailView 配置页与版本历史的入口口径（评审修复轮 1：M1 / M7）", () => {
  it('配置标签页的「回放并运行」对团队只读行也出（M1：DR46 回放是运行，查看态随标题行）；点一个 → runCase(9, { harName: "a.har" })', async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ id: 9, centralId: "c-1", configJson: '{"harReplay":true}' }),
    );
    vi.mocked(UitestApi.harList).mockResolvedValue(HAR_FILES);
    vi.mocked(UitestApi.runCase).mockResolvedValue(RUN_DONE);
    renderCaseView("/module/ai/uitest/case/9?tab=config");
    await screen.findByText("登录冒烟");
    const rows = await screen.findAllByTestId("config-har-file");
    expect(rows).toHaveLength(2);
    // 同一行标题行的「运行 ▾」照常列 HAR 回放（见「运行 ▾ 的 HAR」用例）——配置页
    // 的入口口径与它一致
    fireEvent.click(
      within(rows[0] as HTMLElement).getByRole("button", {
        name: "回放并运行",
      }),
    );
    await waitFor(() =>
      expect(UitestApi.runCase).toHaveBeenCalledWith(9, { harName: "a.har" }),
    );
  });

  it("步骤解析不了的私有行：不能编辑，但版本历史里选一个旧版仍出「回滚到这一版」（M7：回滚不绑在可编辑上——它是这类行回到能解析的旧版的修复出口）；团队只读行照旧不出", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: WARP_STEPS_JSON, version: 2 }),
    );
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([
      versionRow(2),
      versionRow(1),
    ]);
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => versionDetail(version),
    );
    const broken = renderCaseView("/module/ai/uitest/case/12?tab=versions");
    await screen.findByText("登录冒烟");
    // 不可编辑（PA 批 4b：步骤解析不了）……
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    // ……回滚的口子留着：选中第 1 版，内容到了就出「回滚到这一版」
    fireEvent.click(await screen.findByTestId("version-row-1"));
    expect(await screen.findByTestId("versions-rollback")).toBeTruthy();
    broken.unmount();

    // 团队只读行照旧不出（canRollback = !isPublished）
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ centralId: "c-1", version: 2 }),
    );
    renderCaseView("/module/ai/uitest/case/12?tab=versions");
    await screen.findByText("登录冒烟");
    fireEvent.click(await screen.findByTestId("version-row-1"));
    // 等选中那一版的内容到了（右栏的差异标题在）再断言没有回滚——否则「没出」
    // 只是还没取到
    await screen.findByTestId("versions-this-heading");
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
  });
});
