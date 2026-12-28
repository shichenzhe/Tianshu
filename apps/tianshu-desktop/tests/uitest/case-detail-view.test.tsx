// @vitest-environment jsdom
/**
 * CaseDetailView 查看态（DR 批3 Task 13-A；规格 DR1、DR5、DR23、DR38–DR42、
 * DR44–DR47；裁定 B3-5、B3-9、B3-14 至 B3-16、B3-18、B3-22、B3-24）：
 * - 页面在模块壳下（路由表由 uitest-routes.test 核），自己不注册顶栏；标题行
 *   （返回 / 用例名 / 最近结果 / 操作区）、标签栏（?tab=，replace 写回，带计数；
 *   键盘走位与面板关联——DR 批4 Task 13，P3-104）、信息条、四个标签页；
 * - 运行入口（DR23 / DR46）：「运行 ▾」→「运行」或「回放 <HAR 文件名>」；视图层
 *   订阅 uitest:runStarted——payload.caseId 匹配当前用例时失效本用例的运行记录键
 *   前缀；只有本页发起的那次才跳到该运行的结果页（压栈，来路带用例 id——定时
 *   回归、会话里的重放是后台运行，不带走页面）；
 * - 「⋯」随行型变（DR70）：复制 / 导出 spec / 发布或同步 / 启停 / 删除（useCaseActions，
 *   删除确认框把「⋯」触发器传回去还焦点——B3-16；「复制一份」的对话框同样还到
 *   「⋯」触发器——DR 批4 Task 9，裁定 B4-22）；在途时触发器「看着禁用、打不开
 *   菜单、仍可聚焦」，指针与键盘两条路径都核（守卫在 case-table/busy-menu-trigger，
 *   与行菜单共用一份——评审修复轮 1 I-1）；
 * - 四态：读取中 / 读取失败（重试）/ 查无此用例（页内空态，不再 toast 后跳转——
 *   B3-24）/ 就绪；步骤解析不了不出清单与编辑入口，但回滚的口子留着。
 * - 入口口径（评审修复轮 1）：配置页「回放并运行」查看态随标题行（团队只读行照常，
 *   M1）；回滚不绑在可编辑上（M7）。
 * 编辑态、录制接线、离开守卫、草稿提示与 ?edit=1（DR 批3 Task 13-B；规格 DR5、DR43、
 * DR45、DR80；裁定 B3-6 至 B3-8、B3-12、B3-17、B3-21、B3-22）：旧用例从 git 历史取回、
 * 按迁移表重写（B1–B6、B9–B11、C1–C7、C9–C15、D3、D4、E1–E33、F1–F3、G1–G3）加
 * 新用例 N6–N12。入口：查看态的「录制」「编辑」在标题行（case-record / case-edit）、
 * 编辑入口在标题行（case-edit）；编辑态的「录制 / 停止录制」「添加断言」「选取
 * 元素」在编辑器里（steps-editor 这个 testid 不变），底部是「取消」「保存」；信息表单
 * 的可见标签就是「用例名称」「目录」「优先级」「入口地址」「描述」「标签（逗号分隔）」
 * 「登录态凭据」（B3-17，没有 sr-only 前缀）。
 * 路由壳：createMemoryRouter + RouterProvider（data router，useBlocker 要求；导航
 * 经真实历史栈）；api mock：UitestApi + CaseStaleConflictError 同 mock 命名空间单实例
 * （instanceof 判别成立）；发布 / 同步的目标连接 useTeamConnId 打桩为「没有可用连接」；
 * ipc 事件桩照 live-frame.test（window.ipcRenderer on/off 数组注册表）；Radix 交互桩用
 * case-table-test-utils；真实 i18n（zh-CN）。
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
import i18n from "i18next";
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import type {
  UitestCaseRow,
  UitestCaseRunStats,
  UitestCaseVersionDetail,
  UitestCaseVersionRow,
  UitestCaseVersionSource,
  UitestCredentialRow,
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
  cancelDialogExpectFocusBack,
  deferred,
  folder,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => {
  // 保存与版本历史的冲突判别类：mock 命名空间单实例——视图与本测试导入同源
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
      // 13-B：录制 / 拾取四个 IPC 与目录 / 优先级两个专用通道
      recordStart: vi.fn(),
      recordStop: vi.fn(),
      pickStart: vi.fn(),
      pickCancel: vi.fn(),
      caseSetFolder: vi.fn(),
      caseSetPriority: vi.fn(),
    },
  };
});

// 发布 / 同步的目标连接：本文件不测两条通道的调用，缺省「没有可用连接」
vi.mock("../../src-react/domains/ai/uitest/hooks/use-team-conn-id", () => ({
  useTeamConnId: () => null,
}));

import {
  UitestApi,
  CaseStaleConflictError,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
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

/** detail.staleConflictSave 的 zh-CN 译文（评审前补修：保存冲突的 toast 说明后果；
 *  回滚冲突仍用 detail.staleConflict） */
const STALE_CONFLICT_SAVE =
  "用例已被其他窗口或 AI 更新，可在「版本历史」里查看。再点「保存」会用你的修改覆盖它";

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

/** 带排版原文的 stepsJson（CreateCaseDialog 原样透传形状）——与 serializeSteps
 *  compact 文本不等但结构等，终审 #2「误清基线」钉 */
const PRETTY_STEPS_JSON = JSON.stringify(
  [{ kind: "goto", url: "/login" }],
  null,
  2,
);

/** 凭据下拉两行（信息表单的凭据下拉数据源；13-A 起凭据列表恒取，缺省空） */
const CREDENTIALS: UitestCredentialRow[] = [
  {
    id: 9,
    name: "生产账号",
    kind: "storageState",
    encrypted: true,
    byteSize: 512,
    updatedAt: ISO,
    lastUsedAt: null,
    usedBy: [],
  },
  {
    id: 11,
    name: "测试账号",
    kind: "storageState",
    encrypted: true,
    byteSize: 256,
    updatedAt: ISO,
    lastUsedAt: null,
    usedBy: [],
  },
];

/** 批 3 之前落的草稿（盘上原文只有前六个字段）——草稿恢复各用例的夹具；
 *  六个字段与 caseRow() 的缺省行一致（恢复后不误报脏），name 由调用方给 */
function oldFormatDraft(name = "草稿名"): string {
  return JSON.stringify({
    name,
    baseUrl: "https://a.test",
    description: "",
    tags: "",
    credentialId: null,
    steps: [{ kind: "goto", url: "/login" }],
  });
}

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
 *  path 是初始地址（缺省第 12 号用例的详情页，不带查询参数）；initialEntries 给
 *  两条时最后一条是当前地址（「站内有前一项」的返回判据用，终审修复波 R-08）；
 *  返回值带 router——查当前地址与导航动作、在 router.navigate 上 spy 用 */
function renderCaseView(
  path = "/module/ai/uitest/case/12",
  initialEntries?: string[],
) {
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
    { initialEntries: initialEntries ?? [path] },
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
  // 录制 / 拾取四个 IPC；两个专用通道缺省成功（改一行）
  vi.mocked(UitestApi.recordStart).mockReset();
  // recordStop / pickCancel 返回 Promise（stopOwnedRecording / cancelPick 链
  // .catch——裸 undefined 会同步抛中断点击处理）
  vi.mocked(UitestApi.recordStop).mockReset().mockResolvedValue(null);
  vi.mocked(UitestApi.pickStart).mockReset();
  vi.mocked(UitestApi.pickCancel).mockReset().mockResolvedValue(undefined);
  vi.mocked(UitestApi.caseSetFolder)
    .mockReset()
    .mockResolvedValue({ updated: 1, skipped: 0 });
  vi.mocked(UitestApi.caseSetPriority)
    .mockReset()
    .mockResolvedValue({ updated: 1, skipped: 0 });
});

afterEach(cleanup);

/** 进编辑态（标题行「编辑」）；rowOverride 先于渲染重设 caseGet 行（相对地址 /
 *  凭据 / 步骤等场景）。录制接线与 drag 目标定位链、表单模式保存三组共用 */
async function enterEditView(rowOverride?: Partial<UitestCaseRow>) {
  if (rowOverride !== undefined) {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue(caseRow(rowOverride));
  }
  renderCaseView();
  await screen.findByText("登录冒烟");
  fireEvent.click(screen.getByTestId("case-edit"));
  await screen.findByTestId("steps-editor");
}

/** 编辑态底部操作条的两个按钮 */
const saveButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;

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
    // 跑完刷新用例行：详情键在 ["uitest","cases"] 前缀之下，由收尾的
    // invalidateAfterCaseWrite 盖到（终审修复波 R-07：不再单独再失效一次详情键
    // ——同一拍两次失效各触发一次重取，第二次 cancelRefetch 掉第一次）
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    // 也不再多一次单独的详情键失效
    expect(invalidateSpy).not.toHaveBeenCalledWith({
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
    // 四订阅各一个 off（runStarted + 录制三事件订阅 recordStep / recordStatus /
    // pickResult——useCaseRecorder 在页面里恒挂，非编辑态也订阅），且全部已调用
    expect(offSpies).toHaveLength(4);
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

  // DR 批4 Task 13（P3-104）：标签栏换共用基件 components/tab-bar——键盘走位
  // （roving tabindex / 方向键）与面板关联。基件自身由 tab-bar.test 核，这里核
  // 接进详情页之后的行为
  it("标签页内容是面板，名字指向选中的标签（P3-104）：恰好一个 tabpanel，aria-labelledby 是 case-tab-steps，id 等于它的 aria-controls", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    const panels = screen.getAllByRole("tabpanel");
    expect(panels).toHaveLength(1);
    const stepsTab = screen.getByTestId("case-tab-steps");
    expect(panels[0]!.getAttribute("aria-labelledby")).toBe("case-tab-steps");
    expect(panels[0]!.id).toBe(stepsTab.getAttribute("aria-controls"));
  });

  it("方向键切标签页写回地址（P3-104）：聚焦「步骤」按 → → 地址 ?tab=runs（replace，不堆历史），焦点落在「运行记录」，面板的可访问名跟着换成它（DR 批4 修复波 C1-11）", async () => {
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const stepsTab = screen.getByTestId("case-tab-steps");
    stepsTab.focus();
    fireEvent.keyDown(stepsTab, { key: "ArrowRight" });
    await waitFor(() => expect(router.state.location.search).toBe("?tab=runs"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(document.activeElement).toBe(screen.getByTestId("case-tab-runs"));
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
      "case-tab-runs",
    );
  });

  // 规格 DR43（补充）：「四个标签页在编辑态都还在」——编辑态没有的是标题行的
  // 运行入口，不是标签栏；面板跟着标签栏在
  it("编辑态标签栏照常在（DR43：四个标签页在编辑态都还在），面板也照常指向选中的标签（P3-104）", async () => {
    renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByLabelText("用例名称");
    expect(screen.getByRole("tablist", { name: "用例详情" })).toBeTruthy();
    const panels = screen.getAllByRole("tabpanel");
    expect(panels).toHaveLength(1);
    expect(panels[0]!.getAttribute("aria-labelledby")).toBe("case-tab-steps");
    expect(panels[0]!.id).toBe(
      screen.getByTestId("case-tab-steps").getAttribute("aria-controls"),
    );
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

  // 终审修复波 R-03（C2 I-1）：结果按 stepIndex 对当前清单的第 N 行——那次运行
  // 之后插入 / 删除 / 拖动过步骤就整体错位（失败步的红底落到别的步上、点行去
  // 的结果页画的是另一步）。取数不再跟开关走，先按这次运行的 stepsSnapshotJson
  // 与当前 steps 判对不对得上：对不上默认不叠加、行不可点、出 overlayStale；用户
  // 点过之后以用户为准；runGet 失败或回 null（运行已清理）出 overlayUnavailable
  describe("步骤叠加与步骤改动的对位（终审修复波 R-03）", () => {
    /** 最近一次运行的快照与当前步骤不同（那次运行之后第 2 步被删掉） */
    const TWO_STEP_SNAPSHOT_JSON = JSON.stringify([
      { kind: "goto", url: "/login" },
      { kind: "goto", url: "/home" },
    ]);

    function withLastRun(snapshotJson: string) {
      vi.mocked(UitestApi.caseGet).mockResolvedValue(
        caseRow({
          stepsJson: THREE_STEPS_JSON,
          lastRunId: 9,
          lastRunStatus: "failed",
        }),
      );
      vi.mocked(UitestApi.runGet).mockResolvedValue({
        ...runDetail(9, ["passed", "failed"]),
        run: { ...runDetail(9, []).run, stepsSnapshotJson: snapshotJson },
      });
    }
    const toggleSwitch = () =>
      screen.getByRole("switch", { name: "叠加最近一次运行的结果" });
    const OVERLAY_STALE = "最近一次运行在步骤改动之前，结果与现在的步骤不对应";
    const OVERLAY_UNAVAILABLE = "最近一次运行的结果没有读到，无法叠加";

    it("快照与当前步骤不等 → 默认不叠加（开关关着）、行不可点、出 overlayStale", async () => {
      withLastRun(TWO_STEP_SNAPSHOT_JSON);
      renderCaseView();
      await screen.findByText("登录冒烟");
      await waitFor(() =>
        expect(screen.getByTestId("overlay-hint").textContent).toBe(
          OVERLAY_STALE,
        ),
      );
      // 取数不跟开关走：runGet 照常被调（要知道对不对得上才能定默认值）
      expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledWith(9);
      expect(toggleSwitch().getAttribute("aria-checked")).toBe("false");
      await waitFor(() =>
        expect(screen.getAllByTestId("step-row")).toHaveLength(3),
      );
      for (const row of screen.getAllByTestId("step-row")) {
        expect(within(row).queryByRole("button")).toBeNull();
        expect(row.getAttribute("data-status")).toBeNull();
      }
    });

    it("对不上时手动打开开关 → 叠加出现（按 stepIndex 对位），提示仍在", async () => {
      withLastRun(TWO_STEP_SNAPSHOT_JSON);
      renderCaseView();
      await screen.findByText("登录冒烟");
      await waitFor(() =>
        expect(screen.getByTestId("overlay-hint").textContent).toBe(
          OVERLAY_STALE,
        ),
      );
      fireEvent.click(toggleSwitch());
      expect(toggleSwitch().getAttribute("aria-checked")).toBe("true");
      const rows = await screen.findAllByTestId("step-row");
      await waitFor(() =>
        expect(rows[1].getAttribute("data-status")).toBe("failed"),
      );
      expect(within(rows[1]).getByRole("button")).toBeTruthy();
      // 用户点过之后以用户为准——提示不因手动打开而消失
      expect(screen.getByTestId("overlay-hint").textContent).toBe(
        OVERLAY_STALE,
      );
    });

    it("快照与当前步骤相等 → 默认叠加、没有提示", async () => {
      withLastRun(THREE_STEPS_JSON);
      renderCaseView();
      await screen.findByText("登录冒烟");
      await waitFor(() =>
        expect(
          screen.getAllByTestId("step-row")[1].getAttribute("data-status"),
        ).toBe("failed"),
      );
      expect(toggleSwitch().getAttribute("aria-checked")).toBe("true");
      expect(screen.queryByTestId("overlay-hint")).toBeNull();
    });

    it("复审补修 S-5：有缓存数据时后台重取失败 → 叠加仍在、不出 overlayUnavailable（只有手里没数据才算没读到）", async () => {
      withLastRun(THREE_STEPS_JSON);
      renderCaseView();
      await screen.findByText("登录冒烟");
      await waitFor(() =>
        expect(
          screen.getAllByTestId("step-row")[1].getAttribute("data-status"),
        ).toBe("failed"),
      );
      // 切走再回来 / 过了 staleTime：runGet 重取连着被拒
      vi.mocked(UitestApi.runGet).mockRejectedValue(new Error("数据库忙"));
      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: ["uitest", "run", 9] });
      });
      // React Query 的订阅通知经 setTimeout(0) 派发：等一个宏任务让组件跟上
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(queryClient.getQueryState(["uitest", "run", 9])?.status).toBe(
        "error",
      );
      expect(
        screen.getAllByTestId("step-row")[1].getAttribute("data-status"),
      ).toBe("failed");
      expect(screen.queryByTestId("overlay-hint")).toBeNull();
      expect(toggleSwitch().getAttribute("aria-checked")).toBe("true");
    });

    it("runGet 回 null（那次运行已被清理）→ 出 overlayUnavailable；取数在途时不出提示", async () => {
      vi.mocked(UitestApi.caseGet).mockResolvedValue(
        caseRow({ stepsJson: THREE_STEPS_JSON, lastRunId: 9 }),
      );
      const pending = deferred<UitestRunDetail | null>();
      vi.mocked(UitestApi.runGet).mockReturnValue(pending.promise);
      renderCaseView();
      await screen.findByText("登录冒烟");
      // 在途：开关已出、没有提示
      expect(
        await screen.findByRole("switch", { name: "叠加最近一次运行的结果" }),
      ).toBeTruthy();
      expect(screen.queryByTestId("overlay-hint")).toBeNull();
      pending.resolve(null);
      await waitFor(() =>
        expect(screen.getByTestId("overlay-hint").textContent).toBe(
          OVERLAY_UNAVAILABLE,
        ),
      );
    });

    it("runGet 失败 → 出 overlayUnavailable（不是静默降级）", async () => {
      vi.mocked(UitestApi.caseGet).mockResolvedValue(
        caseRow({ stepsJson: THREE_STEPS_JSON, lastRunId: 9 }),
      );
      vi.mocked(UitestApi.runGet).mockRejectedValue(new Error("数据库忙"));
      renderCaseView();
      await screen.findByText("登录冒烟");
      await waitFor(() =>
        expect(screen.getByTestId("overlay-hint").textContent).toBe(
          OVERLAY_UNAVAILABLE,
        ),
      );
    });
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

    // 读取失败：标题 + 一行原因 + 重试（基件 load-states，DR 批4 修复波 S-1）；
    // 重试成功进就绪态
    vi.mocked(UitestApi.caseGet)
      .mockRejectedValueOnce(new Error("库文件被占用"))
      .mockResolvedValue(caseRow());
    const failed = renderCaseView();
    const error = await screen.findByTestId("case-detail-error");
    expect(error.textContent).toContain("用例加载失败");
    expect(within(error).getByText("库文件被占用")).toBeTruthy();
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

  // 还焦点的四步样板（等框出来 → 等焦点进框 → 点「取消」→ 等框卸掉且焦点回到 target）
  // 收在 case-table-test-utils 的 cancelDialogExpectFocusBack（DR 批4 修复波 C2-8）
  it("确认框还焦点（B3-16）：「⋯ → 删除用例」后点取消 → 焦点回到「⋯」触发器", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    const trigger = moreTrigger();
    openMenu(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    await cancelDialogExpectFocusBack(trigger, "alertdialog");
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
  });

  it("对话框还焦点（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：「⋯ → 复制一份」打开复制用例对话框，点取消 → 焦点回到「⋯」触发器（CaseHeader 把 triggerRef 随 onDuplicate 的入参传给页面，页面随对话框的开合存着）", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    const trigger = moreTrigger();
    openMenu(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制一份" }));
    await cancelDialogExpectFocusBack(trigger);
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

  it("centralId 非空（团队只读行）：编辑 / 录制 / 删除入口均不渲染（R69；菜单各项另见「⋯」菜单随行型变）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ centralId: "c-1" }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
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
 *  schema 不认识的 action）不出清单、叠加开关与录制 / 编辑入口，说明带
 *  原因并附原始 JSON；只读的是步骤编辑面——运行与删除入口照常 */
describe("CaseDetailView 解析不了的步骤转只读（PA 批 4b 终审修复波）", () => {
  it("没有「录制」「编辑」入口（编辑器随之不出）、说明带原因；运行与删除入口照常", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: WARP_STEPS_JSON }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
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

  it("stepsJson 不是字符串（异常的行）→ 同按解析失败处理；原始 JSON 区兜全（终审修复波 R-14）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...caseRow(),
      stepsJson: undefined as unknown as string,
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    const note = screen.getByTestId("steps-error").textContent ?? "";
    expect(note).toContain("步骤无法解析：");
    expect(screen.getByTestId("steps-raw").textContent).toBe("");
    cleanup();
    // 是对象之类的非字符串：序列化后照出，不让用户对着一片空白猜
    vi.mocked(UitestApi.caseGet).mockResolvedValue({
      ...caseRow(),
      stepsJson: { oops: 1 } as unknown as string,
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.getByTestId("steps-error")).toBeTruthy();
    expect(screen.getByTestId("steps-raw").textContent).toBe('{"oops":1}');
  });

  it("带 ?edit=1 进入：入口条件与「编辑」同一道，同样不开编辑面（参数照清）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: WARP_STEPS_JSON }),
    );
    const { router } = renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByText("登录冒烟");
    expect(screen.queryByLabelText("用例名称")).toBeNull();
    expect(screen.queryByTestId("steps-editor")).toBeNull();
    expect(screen.getByTestId("steps-error")).toBeTruthy();
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("编辑器自身的保存入口：编辑面挂载后点保存 → 直接拒绝（toast 带原因），caseUpdate 没被调", async () => {
    // 两个编辑入口都已收走，还能让编辑面挂载的是恢复残留草稿——保存闸
    // 不看草稿从哪来，只看草稿基准（当前用例的 stepsJson）解析不了
    localStorage.setItem("uitest-case-draft-12", oldFormatDraft());
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: WARP_STEPS_JSON }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    await screen.findByTestId("steps-editor");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(
        toast
          .getToasts()
          .some(
            (t) =>
              (t as ToastT).title ===
              `步骤校验失败：${parseStepsError(WARP_STEPS_JSON)}——已转为只读`,
          ),
      ).toBe(true),
    );
    expect(UitestApi.caseUpdate).not.toHaveBeenCalled();
    // 编辑态保持（拦截不退出）
    expect(screen.getByTestId("steps-editor")).toBeTruthy();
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

/** 终审修复波 R-08（C1 M6）：三处只有实现、没有页面级用例的接线——「返回」的
 *  后退那一支、运行记录标签页翻页的地址写回、回滚成功后缓存里的行换成返回的行 */
describe("CaseDetailView 三处接线补测（终审修复波 R-08）", () => {
  it("站内有前一项时「返回」是后退一格（navigate(-1)，B3-18 的另一支），不是去兜底的用例页", async () => {
    const { router } = renderCaseView("/module/ai/uitest/case/12", [
      "/module/ai/uitest/cases",
      "/module/ai/uitest/case/12",
    ]);
    const navigateSpy = vi.spyOn(router, "navigate");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() => expect(navigateSpy).toHaveBeenCalledWith(-1));
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    // 后退落到来路（列表替身）
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });

  it("运行记录标签页翻页：地址上 page= 变了（replace，不堆历史），运行记录键按新页取", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValue(runListPage(60));
    const { router } = renderCaseView("/module/ai/uitest/case/12?tab=runs");
    await screen.findByText("登录冒烟");
    const next = await screen.findByTestId("runs-next");
    expect(screen.getByTestId("runs-page-info").textContent).toContain(
      "第 1 / 2 页",
    );
    const navigateSpy = vi.spyOn(router, "navigate");
    fireEvent.click(next);
    await waitFor(() =>
      expect(router.state.location.search).toBe("?tab=runs&page=2"),
    );
    expect(router.state.historyAction).toBe("REPLACE");
    expect(navigateSpy.mock.calls[0][1]).toMatchObject({ replace: true });
    await waitFor(() =>
      expect(screen.getByTestId("runs-page-info").textContent).toContain(
        "第 2 / 2 页",
      ),
    );
    expect(vi.mocked(UitestApi.runListAll)).toHaveBeenLastCalledWith(
      expect.objectContaining({ caseId: 12, offset: 50, limit: 50 }),
    );
  });

  it("回滚成功：页面经 onRolledBack 把缓存里的行换成返回的行（setQueryData）——标题行立刻是新名字", async () => {
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([
      versionRow(2),
      versionRow(1),
    ]);
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => versionDetail(version),
    );
    const rolledBack = caseRow({ name: "回滚后的名字", version: 3 });
    vi.mocked(UitestApi.caseRollback).mockResolvedValue(rolledBack);
    // 重取也回新行（失效照常发生；这里只钉「先把缓存换成返回的行」这一步）
    vi.mocked(UitestApi.caseGet)
      .mockResolvedValueOnce(caseRow({ version: 2 }))
      .mockResolvedValue(rolledBack);
    renderCaseView("/module/ai/uitest/case/12?tab=versions");
    await screen.findByText("登录冒烟");
    const setQueryDataSpy = vi.spyOn(queryClient, "setQueryData");
    fireEvent.click(await screen.findByTestId("version-row-1"));
    fireEvent.click(await screen.findByTestId("versions-rollback"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("回滚到第 1 版？");
    fireEvent.click(within(dialog).getByRole("button", { name: "回滚" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseRollback)).toHaveBeenCalledWith(
        12,
        1,
        ISO,
      ),
    );
    await waitFor(() =>
      expect(setQueryDataSpy).toHaveBeenCalledWith(
        ["uitest", "cases", "detail", 12],
        rolledBack,
      ),
    );
    expect(queryClient.getQueryData(["uitest", "cases", "detail", 12])).toEqual(
      rolledBack,
    );
    await screen.findByText("回滚后的名字");
  });
});

/** 编辑态（DR 批3 Task 13-B；规格 DR43、DR45；裁定 B3-6、B3-7、B3-8、B3-12）：顶部是
 *  信息表单（名称 / 目录 / 优先级 / 入口地址 / 描述 / 标签 / 登录态凭据），步骤标签页
 *  是编辑器，底部固定「取消」「保存」。保存是一个动作、至多三次调用：先 caseUpdate
 *  带乐观锁保存内容，成功后目录与优先级有变化才各调一次专用通道。保存链的闸照旧页：
 *  草稿基准解析不了 → 完整度闸 → schema 校验 → 配置校验（Task 8 的订正：配置改了才
 *  校验）→ caseUpdate；冲突 toast（staleConflictSave，说明后果）且保持编辑态。乐观锁
 *  基准取进入编辑态那一刻的 updatedAt（B3-7）；保存冲突后换成详情重取拉回来的行值
 *  ——再点「保存」以草稿覆盖对方那次修改（评审前补修），重取失败则基准不变。旧用例
 *  按迁移表迁入：B1–B3、B9–B11。 */
describe("CaseDetailView 编辑态：信息表单与保存链（DR43 / B3-7 / B3-12）", () => {
  it("编辑：改名称与凭据 → caseUpdate 全量 patch 含 expectedUpdatedAt；保存后退出编辑态", async () => {
    vi.mocked(UitestApi.credentialList).mockResolvedValue(CREDENTIALS);
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ name: "登录冒烟2", credentialId: 9 }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "登录冒烟2" },
    });
    await selectOption(screen.getByLabelText("登录态凭据"), "生产账号");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 全量 patch：元数据（baseUrl/description 恒发，终审 #1）+ 凭据 + tagsJson +
    // 乐观锁 expectedUpdatedAt；steps 未动 → stepsJson 键不发（终审 #2：repo 文本
    // 不等判清基线，深等不触发）
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        name: "登录冒烟2",
        credentialId: 9,
        tagsJson: "[]",
        expectedUpdatedAt: ISO,
      }),
    );
    expect(
      "stepsJson" in vi.mocked(UitestApi.caseUpdate).mock.calls[0][1],
    ).toBe(false);
    // 保存成功退出编辑态（表单消失）+ toast「已保存」+ 草稿残留已清
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    expect(hasToast("已保存")).toBe(true);
    expect(localStorage.getItem("uitest-case-draft-12")).toBeNull();
  });

  // 登录态保存为凭据（清欠批 2026-12-28）：录制 → 停录拿到 recordStop 出参
  // → 编辑态出选项区（无绑定凭据缺省「保存为新凭据」、名字缺省用例名）→ 保存
  // 携带 loginStateCapture → 成功后退出编辑、选项区消失
  it("录制停录拿到登录态 → 出「登录态保存为凭据」选项区（缺省铸新）→ 保存携带 loginStateCapture", async () => {
    vi.mocked(UitestApi.recordStart).mockResolvedValue(undefined);
    vi.mocked(UitestApi.recordStop).mockResolvedValue("enc:v1:CAPTURED");
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ credentialId: 9 }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-record"));
    await screen.findByTestId("steps-editor");
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    fireEvent.click(screen.getByRole("button", { name: "停止录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
    await screen.findByTestId("login-state-capture");
    expect(
      (screen.getByLabelText("新凭据名称") as HTMLInputElement).value,
    ).toBe("登录冒烟");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        loginStateCapture: {
          sealed: "enc:v1:CAPTURED",
          mode: "mint",
          name: "登录冒烟",
        },
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("login-state-capture")).toBeNull(),
    );
  });

  // 登录态选「不保存」：patch 不带 loginStateCapture；保存成功后暂存被清
  // （同编辑会话再点保存也不会再带——虽然保存成功即退出编辑，这里防的是
  // 冲突后重存路径重复铸造）
  it("登录态选「不保存」→ 保存的 patch 不带 loginStateCapture", async () => {
    vi.mocked(UitestApi.recordStart).mockResolvedValue(undefined);
    vi.mocked(UitestApi.recordStop).mockResolvedValue("enc:v1:CAPTURED");
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-record"));
    await screen.findByTestId("steps-editor");
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    fireEvent.click(screen.getByRole("button", { name: "停止录制" }));
    await screen.findByTestId("login-state-capture");
    await selectOption(screen.getByLabelText("本次录制带有登录态"), "不保存");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(
      "loginStateCapture" in vi.mocked(UitestApi.caseUpdate).mock.calls[0]![1],
    ).toBe(false);
  });

  // 终审修复波 R-23：标签只认半角逗号——中文输入法打出来的全角「，」会留在标签里
  // （「冒烟，回归」成一个标签），而字段文案写的是「标签（逗号分隔）」
  it("标签输入含全角逗号 → 保存的 tagsJson 是两个标签（R-23）", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("标签（逗号分隔）"), {
      target: { value: "冒烟，回归" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.caseUpdate).mock.calls[0][1].tagsJson).toBe(
      '["冒烟","回归"]',
    );
  });

  it("保存前置完整度闸：含不完整步 → toast 拦截且不调 caseUpdate", async () => {
    // goto url 空：schema 合法（z.string()）但 stepIncompleteReason 判不完整
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: '[{"kind":"goto","url":""}]' }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(hasToast("不完整")).toBe(true));
    expect(vi.mocked(UitestApi.caseUpdate)).not.toHaveBeenCalled();
    // 编辑态保持（拦截不退出）
    expect(screen.getByLabelText("用例名称")).toBeTruthy();
  });

  it("保存冲突（CaseStaleConflictError）→ toast staleConflictSave（说明后果）且保持编辑态（不 cancelEdit）", async () => {
    vi.mocked(UitestApi.caseUpdate).mockRejectedValue(
      new CaseStaleConflictError("已被更新"),
    );
    renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() => expect(hasToast(STALE_CONFLICT_SAVE)).toBe(true));
    // 旧文案（「请刷新后重试」——保存路径不再用；回滚冲突仍用 detail.staleConflict）
    expect(hasToast("请刷新后重试")).toBe(false);
    // 编辑态保持：表单仍在且保留用户输入（由用户决定去留）
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "改名",
    );
    // 冲突后失效详情键拉新行（初始 1 次 + 冲突失效 1 次）
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseGet)).toHaveBeenCalledTimes(2),
    );
    // 终审修复波 R-02：冲突意味着别人写过这一行——版本列表与用例列表也变了，
    // toast 让用户「到版本历史里看」，30 秒 staleTime 内不能还是旧列表：失效走
    // invalidateAfterCaseWrite（详情键的超集），带过 ["uitest","versions"]
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "versions"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
  });

  /** 终审 #1：baseUrl/description 条件展开 =「不传键不更新」≠「清空」——清空字段
   *  保存须落空串（IPC caseUpdate 收 string，DB 列空串可存） */
  it('编辑清空 baseUrl/描述 → 保存 → caseUpdate 收 baseUrl:""/description:""（键存在空串）', async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ description: "旧描述", baseUrl: "https://a.test" }),
    );
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ baseUrl: "", description: "" }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("入口地址"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("描述"), {
      target: { value: "" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 键存在且为空串（undefined = 条件展开漏发；恒发才可清空）
    const patch = vi.mocked(UitestApi.caseUpdate).mock.calls[0][1];
    expect(patch.baseUrl).toBe("");
    expect(patch.description).toBe("");
    expect("baseUrl" in patch).toBe(true);
    expect("description" in patch).toBe(true);
    // 保存成功退出编辑态
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
  });

  /** 终审 #2：恒发 compact serializeSteps 与库内带排版原文文本不等 → repo 误清
   *  视觉基线；仅 steps 深不等才发 stepsJson 键。配置没动同样不发（B3-12：否则没配
   *  过配置的用例每次保存都多出一版） */
  it("仅改 name（steps 结构不动，库内带排版原文）→ patch 不含 stepsJson 键（防误清基线），也不含 configJson", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: PRETTY_STEPS_JSON }),
    );
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ name: "改名" }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    const patch = vi.mocked(UitestApi.caseUpdate).mock.calls[0][1];
    // 库内 stepsJson 为带排版原文（compact 序列化文本不等）但结构未动 → 键不发
    expect("stepsJson" in patch).toBe(false);
    expect("configJson" in patch).toBe(false);
  });

  /** 终审 #2 正向面：steps 深变（删步）→ stepsJson 键仍发（清基线语义保持） */
  it("steps 深变（删步）→ patch 含 stepsJson 键（结构变则清基线仍生效）", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: PRETTY_STEPS_JSON }),
    );
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    fireEvent.click(screen.getAllByRole("button", { name: "删除此步" })[0]);
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ stepsJson: "[]" }),
    );
  });

  it("编辑态的入口（B3-8）：标题行没有运行 / 录制 / 编辑 / ⋯；底部有取消 / 保存；版本历史没有回滚；HAR 组没有「回放并运行」", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ version: 2, configJson: '{"harReplay":true}' }),
    );
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([
      versionRow(2),
      versionRow(1),
    ]);
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => versionDetail(version),
    );
    vi.mocked(UitestApi.harList).mockResolvedValue(HAR_FILES);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    // 标题行：返回还在，操作区整个不出（编辑态没有运行入口）
    const header = screen.getByTestId("case-header");
    expect(within(header).getByRole("button", { name: "返回" })).toBeTruthy();
    expect(within(header).queryByTestId("case-actions")).toBeNull();
    expect(within(header).queryByTestId("case-run-menu")).toBeNull();
    expect(within(header).queryByTestId("case-record")).toBeNull();
    expect(within(header).queryByTestId("case-edit")).toBeNull();
    expect(within(header).queryByTestId("case-menu")).toBeNull();
    // 底部固定「取消」「保存」；四个标签页照常
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
    expect(saveButton()).toBeTruthy();
    for (const key of ["steps", "runs", "config", "versions"]) {
      expect(screen.getByTestId(`case-tab-${key}`)).toBeTruthy();
    }
    // 版本历史只读：选中一个旧版也不出「回滚到这一版」
    fireEvent.click(screen.getByTestId("case-tab-versions"));
    fireEvent.click(await screen.findByTestId("version-row-1"));
    await screen.findByTestId("versions-this-heading");
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    // 配置标签页：HAR 文件照列，但没有「回放并运行」
    fireEvent.click(screen.getByTestId("case-tab-config"));
    expect(await screen.findAllByTestId("config-har-file")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "回放并运行" })).toBeNull();
  });

  it("编辑期间行被改写（Review Focus 3，B3-7）：保存发的是进入编辑态那一刻的基准（旧 updatedAt）、主进程回冲突 → toast 冲突、仍在编辑态", async () => {
    const LATER = "2026-11-27T00:00:00.000Z";
    vi.mocked(UitestApi.caseUpdate).mockRejectedValue(
      new CaseStaleConflictError("已被更新"),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    // AI 存过一次：详情键重取后行值换成新的 updatedAt（基准仍是进入那一刻的）
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ updatedAt: LATER }),
    );
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases", "detail", 12],
      });
    });
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseGet)).toHaveBeenCalledTimes(2),
    );
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 发的是旧基准——不拿保存那一拍的行值（否则旧草稿静默覆盖 AI 那次修改）
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ expectedUpdatedAt: ISO }),
    );
    await waitFor(() => expect(hasToast(STALE_CONFLICT_SAVE)).toBe(true));
    expect(screen.getByLabelText("用例名称")).toBeTruthy();
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "改名",
    );
  });

  /** 评审前补修（控制器裁定）：B3-7 堵的是「不知道就被覆盖」——冲突 toast 说明后果
   *  之后用户是知情的，下一次保存应当成功：冲突后把基准换成详情重取拉回来的行值，
   *  再点「保存」以草稿覆盖对方那次修改。重取失败则基准不变（下一次再冲突一次） */
  it("冲突后换用新基准（评审前补修）：冲突 toast 后详情重取到新的 updatedAt → 再点「保存」带的是新基准、退出编辑态、toast「已保存」", async () => {
    const LATER = "2026-11-27T00:00:00.000Z";
    // 初始加载是旧行；冲突后详情键失效重取，拿到别人存过的那一版
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValueOnce(caseRow())
      .mockResolvedValue(caseRow({ updatedAt: LATER }));
    const update = vi.mocked(UitestApi.caseUpdate);
    update
      .mockRejectedValueOnce(new CaseStaleConflictError("已被更新"))
      .mockResolvedValueOnce(caseRow({ name: "改名", updatedAt: LATER }));
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    // 第一次发的仍是进入编辑态那一刻的基准
    expect(update.mock.calls[0][1]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: ISO }),
    );
    await waitFor(() => expect(hasToast(STALE_CONFLICT_SAVE)).toBe(true));
    // 冲突后的重取落定、保存按钮恢复可点（保存期间禁用）
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseGet)).toHaveBeenCalledTimes(2),
    );
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    // 再点保存：带的是拉回来的新行值 → 主进程放行 → 退出编辑态、toast 已保存
    fireEvent.click(saveButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: LATER }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("steps-editor")).toBeNull(),
    );
    await waitFor(() => expect(hasToast("已保存")).toBe(true));
  });

  it("冲突后详情重取失败（caseGet 回拒）→ 基准不变：再点「保存」仍带旧基准、仍在编辑态", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValueOnce(caseRow())
      .mockRejectedValue(new Error("boom"));
    const update = vi.mocked(UitestApi.caseUpdate);
    update.mockRejectedValue(new CaseStaleConflictError("已被更新"));
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hasToast(STALE_CONFLICT_SAVE)).toBe(true));
    // 重取失败：缓存里仍是旧行，页面照旧是编辑态（旧数据还在，不转加载失败态）
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(screen.queryByTestId("case-detail-error")).toBeNull();
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "改名",
    );
    fireEvent.click(saveButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    // 基准没换：第二次仍带旧基准（主进程会再冲突一次、再提示一次——安全的）
    expect(update.mock.calls[1][1]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: ISO }),
    );
    expect(screen.getByLabelText("用例名称")).toBeTruthy();
  });

  it("保存时的 configJson（B3-12）：没动配置 → patch 不含；把重试改成 1 → '{\"retryCount\":1}'；库里有、清回 0 → null", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    // 没动配置：patch 不含 configJson
    const untouched = renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(
      "configJson" in vi.mocked(UitestApi.caseUpdate).mock.calls[0][1],
    ).toBe(false);
    untouched.unmount();

    // 把重试改成 1：配置随那一次保存一起写入
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("失败重试次数"), "1 次");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(2),
    );
    const changed = vi.mocked(UitestApi.caseUpdate).mock.calls[1][1];
    expect(changed.configJson).toBe('{"retryCount":1}');
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    cleanup();

    // 库里 {"retryCount":1}、清回 0：发 null（清掉配置——不是不发）
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: '{"retryCount":1}' }),
    );
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("失败重试次数"), "不重试");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(3),
    );
    const cleared = vi.mocked(UitestApi.caseUpdate).mock.calls[2][1];
    expect("configJson" in cleared).toBe(true);
    expect(cleared.configJson).toBeNull();
  });

  it("配置不合法的保存（B3-12）：两个同名变量 → 保存被拦、自动切到配置标签页、toast 指名原因、出错的行标红", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    const { router } = renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    // 两个同名变量（各有值——空值的行报的是 varValueRequired，不是重名）
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    const names = screen.getAllByLabelText("名称") as HTMLInputElement[];
    const values = screen.getAllByLabelText("值") as HTMLInputElement[];
    fireEvent.change(names[0], { target: { value: "a" } });
    fireEvent.change(names[1], { target: { value: "a" } });
    fireEvent.change(values[0], { target: { value: "x" } });
    fireEvent.change(values[1], { target: { value: "y" } });
    // 回到步骤标签页再保存：被拦后自动切到配置标签页。切标签页是同一页面内的
    // replace 导航——草稿已经脏了，但不是离开本页，离开守卫不拦（没有确认框）
    fireEvent.click(screen.getByTestId("case-tab-steps"));
    await screen.findByTestId("steps-editor");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(hasToast("名称与另一个变量重复")).toBe(true));
    expect(vi.mocked(UitestApi.caseUpdate)).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByTestId("case-tab-config").getAttribute("aria-selected"),
      ).toBe("true"),
    );
    await waitFor(() =>
      expect(router.state.location.search).toBe("?tab=config"),
    );
    // 出问题的那一行标红（ConfigTab 的 issues）
    const flagged = screen.getAllByLabelText("名称") as HTMLInputElement[];
    expect(flagged[0].getAttribute("aria-invalid")).toBeNull();
    expect(flagged[1].getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("config-var-issue").textContent).toContain(
      "名称与另一个变量重复",
    );
    // 仍在编辑态
    expect(saveButton()).toBeTruthy();
  });

  it("库内有空值变量、只改了另一个开关（终审修复波 C-01）：保存不被「至少给一个值」拦住，caseUpdate 带上了那个开关与原样的空值变量", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: '{"vars":{"a":""}}' }),
    );
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.click(screen.getByRole("switch", { name: "每步截图" }));
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    const patch = vi.mocked(UitestApi.caseUpdate).mock.calls[0][1];
    expect(patch.configJson).toBe('{"vars":{"a":""},"stepScreenshots":true}');
    expect(hasToast("至少给一个值")).toBe(false);
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
  });

  it("harList 被拒（终审修复波 C-04）：配置标签页出「HAR 文件列表读取失败。」与「重试」，不出「还没有录制的文件」；点重试重新取、文件到了换回列表", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: '{"harReplay":true}' }),
    );
    vi.mocked(UitestApi.harList).mockRejectedValueOnce(
      new Error("数据库已关闭"),
    );
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    const status = await screen.findByTestId("config-har-status");
    await waitFor(() =>
      expect(status.textContent).toContain("HAR 文件列表读取失败。"),
    );
    expect(status.textContent).not.toContain("还没有录制的文件");
    vi.mocked(UitestApi.harList).mockResolvedValue(HAR_FILES);
    fireEvent.click(within(status).getByRole("button", { name: "重试" }));
    expect(await screen.findAllByTestId("config-har-file")).toHaveLength(2);
    expect(screen.queryByTestId("config-har-status")).toBeNull();
  });

  it("HAR 列表出错态点「重试」（复审补修 S-7）：重取在途先出「正在读取 HAR 文件…」、重试按钮不在；落定后出文件", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: '{"harReplay":true}' }),
    );
    vi.mocked(UitestApi.harList).mockRejectedValueOnce(
      new Error("数据库已关闭"),
    );
    const refetch = deferred<UitestHarFile[]>();
    vi.mocked(UitestApi.harList).mockReturnValueOnce(refetch.promise);
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    const failed = await screen.findByTestId("config-har-status");
    await waitFor(() =>
      expect(failed.textContent).toContain("HAR 文件列表读取失败。"),
    );
    fireEvent.click(within(failed).getByRole("button", { name: "重试" }));
    expect(UitestApi.harList).toHaveBeenCalledTimes(2);
    // 在途（探针核过：重取期间查询是 status=pending / fetchStatus=fetching——没有数据
    // 的出错查询在重取开始时回到 pending）：状态按「在途」算，出加载文案
    await waitFor(() =>
      expect(screen.getByTestId("config-har-status").textContent).toBe(
        "正在读取 HAR 文件…",
      ),
    );
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(screen.queryByText(/还没有录制的文件/)).toBeNull();
    await act(async () => {
      refetch.resolve(HAR_FILES);
    });
    expect(await screen.findAllByTestId("config-har-file")).toHaveLength(2);
    expect(screen.queryByTestId("config-har-status")).toBeNull();
  });

  it("查看态的「查看 JSON」显示库内原文（终审修复波 C-05）：排版与显式写的键原样", async () => {
    const raw = '{\n  "stopOnFailure": true\n}';
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: raw }),
    );
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "查看 JSON" }));
    expect(
      ((await screen.findByTestId("config-json-text")) as HTMLTextAreaElement)
        .value,
    ).toBe(raw);
  });

  it('配置解析不了（Review Focus 2）：configJson: "{oops" → 配置标签页出说明；编辑态只改名称保存 → patch 不含 configJson', async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: "{oops" }),
    );
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    // 查看态：说明带原因 + 原文，没有「粘贴 JSON 导入」
    const message = screen.getByTestId("config-broken-message");
    expect(message.textContent).toContain("配置无法解析");
    expect(screen.getByTestId("config-broken-raw").textContent).toBe("{oops");
    expect(screen.queryByTestId("config-import-json")).toBeNull();
    // 编辑态：说明照出，多出「粘贴 JSON 导入」整体替换的出口
    fireEvent.click(screen.getByTestId("case-edit"));
    expect(screen.getByTestId("config-broken-message")).toBeTruthy();
    expect(screen.getByTestId("config-import-json")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 坏草稿只可能来自库内值：configJsonToWire 回 undefined，保存不发它
    expect(
      "configJson" in vi.mocked(UitestApi.caseUpdate).mock.calls[0][1],
    ).toBe(false);
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
  });

  it("防重复发起（13-A 复审）：配置页「回放并运行」在 runCase 挂起期间连点 → runCase 恰一次；落定后再点才发第二次", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ configJson: '{"harReplay":true}' }),
    );
    vi.mocked(UitestApi.harList).mockResolvedValue(HAR_FILES);
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(RUN_DONE);
    renderCaseView("/module/ai/uitest/case/12?tab=config");
    await screen.findByText("登录冒烟");
    const rows = await screen.findAllByTestId("config-har-file");
    const button = within(rows[0] as HTMLElement).getByRole("button", {
      name: "回放并运行",
    });
    // 同一拍连点两次（配置页的按钮不禁用——标题行「运行 ▾」是 disabled 的）
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledTimes(1);
    // 在途期间再点：仍是一次
    fireEvent.click(button);
    expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId("case-run-menu").hasAttribute("disabled")).toBe(
        true,
      ),
    );
    await act(async () => {
      pending.resolve(RUN_DONE);
      await pending.promise;
    });
    // 落定后守卫解除：再点发第二次
    await waitFor(() =>
      expect(screen.getByTestId("case-run-menu").hasAttribute("disabled")).toBe(
        false,
      ),
    );
    fireEvent.click(button);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledTimes(2),
    );
  });
});

/** 目录与优先级（DR 批1 Task 15，DR58 本地字段；DR 批3 B3-6 起进草稿——离开守卫盖
 *  得到，保存时与用例行当前值不同才各调一次专用通道，不带 expectedUpdatedAt）；
 *  ?edit=1（DR5 / B3-22：新建用例后的落点——加载完直接进编辑态，随后只删 edit 一个
 *  参数）；草稿恢复提示条与 ?step=N 选中步。旧用例按迁移表迁入：B4、C1–C3、C6、
 *  C7、C9–C15。 */
describe("CaseDetailView 编辑态：目录、优先级、?edit=1 与草稿（DR43 / DR5 / B3-22）", () => {
  /** 目录下拉的数据源：一个「登录」目录 */
  const loginFolder = () =>
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);

  it("编辑态里改目录和优先级 → 保存成功后各调一次专用通道（不带 expectedUpdatedAt；调用次序在 caseUpdate 之后）", async () => {
    loginFolder();
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ folderId: 1, priority: 1 }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("目录"), "登录");
    await selectOption(screen.getByLabelText("优先级"), "P1");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [12],
        folderId: 1,
      }),
    );
    expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
      workspaceId: 7,
      caseIds: [12],
      priority: 1,
    });
    // 专用通道在 caseUpdate 成功之后才调（保存至多三次调用：先内容、后本地字段）
    const updateAt = vi.mocked(UitestApi.caseUpdate).mock
      .invocationCallOrder[0];
    expect(
      vi.mocked(UitestApi.caseSetFolder).mock.invocationCallOrder[0],
    ).toBeGreaterThan(updateAt);
    expect(
      vi.mocked(UitestApi.caseSetPriority).mock.invocationCallOrder[0],
    ).toBeGreaterThan(updateAt);
  });

  it("目录和优先级没改 → 不调专用通道", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ folderId: 1, priority: 1 }),
    );
    loginFolder();
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ name: "改名" }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    // 两个下拉按用例当前的目录与优先级初始化（不是占位，也不是「未分组 / 未设置」）
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toBe("登录"),
    );
    expect(screen.getByLabelText("优先级").textContent).toBe("P1");
    // 只改名称：目录与优先级没动 → 保存不发专用通道
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(saveButton());
    // 等整条保存链走完（caseUpdate → 专用通道的比较 → 退出编辑态）再断言
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1);
    expect(UitestApi.caseSetFolder).not.toHaveBeenCalled();
    expect(UitestApi.caseSetPriority).not.toHaveBeenCalled();
  });

  it("选「未分组」/「未设置」后下拉跟着变（不被回落成旧值）；保存时专用通道各收到 null", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ folderId: 1, priority: 1 }),
    );
    loginFolder();
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toBe("登录"),
    );
    await selectOption(screen.getByLabelText("目录"), "未分组");
    await selectOption(screen.getByLabelText("优先级"), "未设置");
    // 所见即所存：触发器显示「未分组」「未设置」，不是用例原来的目录 / P1
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toBe("未分组"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("优先级").textContent).toBe("未设置"),
    );
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [12],
        folderId: null,
      }),
    );
    expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
      workspaceId: 7,
      caseIds: [12],
      priority: null,
    });
  });

  it("只改优先级 → 只调 caseSetPriority，不调 caseSetFolder", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow({ priority: 2 }));
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("优先级"), "P2");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [12],
        priority: 2,
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    expect(UitestApi.caseSetFolder).not.toHaveBeenCalled();
  });

  it("目录改了但专用通道失败：提示原因，不回滚已成功的 caseUpdate，缓存照旧失效", async () => {
    loginFolder();
    vi.mocked(UitestApi.caseSetFolder).mockRejectedValue(
      new Error("目录不存在"),
    );
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("目录"), "登录");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => (t as ToastT).title === "目录不存在"),
      ).toBe(true),
    );
    expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1);
    // 详情键照旧失效（初始 1 次 + 失效 1 次）
    await waitFor(() => expect(UitestApi.caseGet).toHaveBeenCalledTimes(2));
    // 保存本身成功：照旧退出编辑态
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
  });

  it("带 ?edit=1 进入页面：加载完直接是编辑态", async () => {
    renderCaseView("/module/ai/uitest/case/12?edit=1");
    expect(await screen.findByLabelText("用例名称")).toBeTruthy();
    expect(screen.getByTestId("steps-editor")).toBeTruthy();
  });

  it("?edit=1 进入后只删 edit 一个参数（replace）：tab 留着；退出编辑态不会再被拉回编辑态", async () => {
    const { router } = renderCaseView(
      "/module/ai/uitest/case/12?edit=1&tab=config",
    );
    await screen.findByLabelText("用例名称");
    // 清参是 replace（初始是 POP；push 会留一条带 ?edit=1 的历史）；tab 没被清
    await waitFor(() =>
      expect(router.state.location.search).toBe("?tab=config"),
    );
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.getByTestId("case-config-tab")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    // 参数没清的话，draft 归空后 effect 会再进一次编辑态
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByLabelText("用例名称")).toBeNull();
    expect(screen.getByTestId("case-config-tab")).toBeTruthy();
  });

  it("已发布行带 ?edit=1 进入：不进编辑态（已发布行没有编辑入口，R69），参数照清", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ centralId: "c-1" }),
    );
    const { router } = renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByText("登录冒烟");
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(screen.queryByLabelText("用例名称")).toBeNull();
    expect(screen.queryByTestId("steps-editor")).toBeNull();
  });

  it("本地有未保存的草稿时带 ?edit=1 进入：不强行进入编辑态，草稿提示条照出，参数照清", async () => {
    localStorage.setItem("uitest-case-draft-12", oldFormatDraft());
    const { router } = renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByText("登录冒烟");
    expect(screen.getByText("检测到未保存的草稿")).toBeTruthy();
    expect(screen.queryByLabelText("用例名称")).toBeNull();
    await waitFor(() => expect(router.state.location.search).toBe(""));
    // 丢弃草稿回到非编辑态后，也不会被参数拉进编辑态（参数已清）
    fireEvent.click(screen.getByRole("button", { name: "丢弃" }));
    await waitFor(() =>
      expect(screen.queryByText("检测到未保存的草稿")).toBeNull(),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByLabelText("用例名称")).toBeNull();
  });

  it("草稿恢复提示：localStorage 有残留草稿 → 提示条出现；点恢复进编辑态显示草稿名、横幅消失", async () => {
    localStorage.setItem("uitest-case-draft-12", oldFormatDraft());
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.getByText("检测到未保存的草稿")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "草稿名",
    );
    await screen.findByTestId("steps-editor");
    // 恢复后 draft !== null → 横幅按门控消失（persisted 仍 true 不滞留）
    expect(screen.queryByText("检测到未保存的草稿")).toBeNull();
  });

  it("恢复草稿进编辑态（Review Focus 1）：旧格式草稿缺的三个键按当前行补——目录与优先级下拉按用例当前值初始化，且不误报脏", async () => {
    // 行的内容与盘上草稿的前六个字段一致（同一步 goto），只多目录 / 优先级
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({
        folderId: 1,
        priority: 3,
        stepsJson: '[{"kind":"goto","url":"/login"}]',
      }),
    );
    loginFolder();
    // 盘上草稿的六个字段与用例行一致
    localStorage.setItem("uitest-case-draft-12", oldFormatDraft("登录冒烟"));
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    await screen.findByTestId("steps-editor");
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toBe("登录"),
    );
    expect(screen.getByLabelText("优先级").textContent).toBe("P3");
    // 不误报脏：干净态落盘时清残留（脏的话 800ms 后会把整份草稿再写回去）
    await waitFor(
      () => expect(localStorage.getItem("uitest-case-draft-12")).toBeNull(),
      { timeout: 2000 },
    );
    // 恢复草稿这一个入口也记乐观锁基准（B3-7）：盘上不存基准，取恢复那一刻的行值
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
        12,
        expect.objectContaining({ expectedUpdatedAt: ISO }),
      ),
    );
  });

  it("?edit=1&step=1（Review Focus 4，DR5 / B3-22）：编辑器选中第 2 步；地址上 step=1 还在、edit 没了；step=99 → 落到最后一步、不报错", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ stepsJson: THREE_STEPS_JSON }),
    );
    const { router } = renderCaseView(
      "/module/ai/uitest/case/12?edit=1&step=1",
    );
    await screen.findByTestId("steps-editor");
    // 选中第 2 步（从 0 起）：它的表单挂在第 2 张卡里
    await waitFor(() => {
      const forms = screen.getAllByTestId("step-form-act");
      expect(forms).toHaveLength(1);
      expect(screen.getAllByTestId("step-card")[1].contains(forms[0])).toBe(
        true,
      );
    });
    await waitFor(() => expect(router.state.location.search).toBe("?step=1"));
    cleanup();

    // 越界的 N 落到最后一步，不报错
    renderCaseView("/module/ai/uitest/case/12?edit=1&step=99");
    await screen.findByTestId("steps-editor");
    await waitFor(() => {
      const forms = screen.getAllByTestId("step-form-goto");
      expect(forms).toHaveLength(1);
      expect(screen.getAllByTestId("step-card")[2].contains(forms[0])).toBe(
        true,
      );
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toast.getToasts()).toHaveLength(0);
  });

  it("点「取消」退出编辑态后离开不弹（脏守卫以编辑态为前提）", async () => {
    loginFolder();
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("目录"), "登录");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("保存成功后离开不弹", async () => {
    loginFolder();
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("目录"), "登录");
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.queryByLabelText("用例名称")).toBeNull());
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

/** 「录制」= 进编辑态并立刻开录（DR43）：查看态标题行的「录制」经 enterEdit 进编辑态
 *  （草稿非 null 的那一拍才开录——同一拍草稿还是 null，直接调读不到凭据） */
describe("CaseDetailView 录制入口（DR43 / DR80）", () => {
  it("「录制」= 进编辑态并开录（N6）：查看态点标题行「录制」→ 编辑态，recordStart 恰一次、带 startUrl / credentialId / caseId", async () => {
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({ credentialId: 9 }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByTestId("steps-editor")).toBeNull();
    fireEvent.click(screen.getByTestId("case-record"));
    await screen.findByTestId("steps-editor");
    // 编辑态：标题行操作区不出，底部有「取消」「保存」
    expect(screen.queryByTestId("case-actions")).toBeNull();
    expect(saveButton()).toBeTruthy();
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({
      startUrl: "https://a.test",
      credentialId: 9,
      caseId: 12,
    });
  });

  // 终审修复波 R-04：步骤 effect 每次进编辑态都重新消费地址上的 ?step=N——对
  // 「编辑」入口是对的（地址指到哪步就选哪步，DR2「地址即状态」），对「录制」入口
  // 有副作用：选中步被推到第 N 步，录进步落进第 N 步之后而不是尾部（R20）。
  // 录制入口把地址上的 step 预先标成已消费；?edit=1&step=1 的落地选中另有用例
  it("地址带 ?step=1 时点「录制」→ 录进步落在清单末尾（不拿 step 去选中第 2 步，R-04）", async () => {
    // 三步：若选中第 2 步（下标 1），录进步会插在 b 与 c 之间——尾部是 c 之后
    vi.mocked(UitestApi.caseGet).mockResolvedValue(
      caseRow({
        stepsJson:
          '[{"kind":"goto","url":"/a"},{"kind":"goto","url":"/b"},{"kind":"goto","url":"/c"}]',
      }),
    );
    renderCaseView("/module/ai/uitest/case/12?step=1");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-record"));
    await screen.findByTestId("steps-editor");
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() =>
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/rec" },
        caseId: 12,
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards.map((card) => card.textContent)).toEqual([
      expect.stringContaining("/a"),
      expect.stringContaining("/b"),
      expect.stringContaining("/c"),
      expect.stringContaining("/rec"),
    ]);
  });

  // 终审修复波 R-05：「录制」后立刻「取消」留下停不掉的录制会话——recordStart
  // 在途时 recording 还是 false，取消路径的「录制中先停录」不触发；随后 host 的
  // started 到达，started 分支只看所有权、不看草稿，把 recording 翻成 true。
  // 草稿已不在（退出编辑）就释放所有权并 recordStop
  it("录制起跑在途时点「取消」→ 随后 started 到达 → recordStop（不留停不掉的会话，R-05）", async () => {
    const pending = deferred<void>();
    vi.mocked(UitestApi.recordStart).mockReturnValue(pending.promise);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-record"));
    await screen.findByTestId("steps-editor");
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    // 起跑在途：退出编辑（此刻没有「停止录制」按钮可点——recording 还是 false）
    expect(screen.queryByRole("button", { name: "停止录制" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByTestId("steps-editor")).toBeNull(),
    );
    expect(vi.mocked(UitestApi.recordStop)).not.toHaveBeenCalled();
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
    pending.resolve();
  });

  // 同族：拾取进行中退出编辑要收拾取（cancelPick）——否则提示条随草稿消失、
  // 拾取会话却还在主进程里挂着
  it("拾取进行中点「取消」退出编辑 → pickCancel 被调（R-05 同族）", async () => {
    await enterEditView();
    const trigger = screen.getByRole("button", { name: "添加断言" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "断言文本" }));
    await screen.findByTestId("pick-hint");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByTestId("steps-editor")).toBeNull(),
    );
    expect(vi.mocked(UitestApi.pickCancel)).toHaveBeenCalledTimes(1);
  });
});

/** 录制接线（第二批 Task 5，spec R17/R19/R20/R21/R22）：DR 批3 Task 9 抽成
 *  hooks/use-case-recorder（DR80 第一步），本组是重建页面后接线的回归网——
 *  CaseDetailView 编排：录制按钮态由 recordStatus 三态驱动；recordStep 经 insertStep
 *  插入（selected 非 null 插 selected+1 否则尾，R20）；pickResult locator 替换选中
 *  步骤指定 hint 行（chain splice 展开）；assert 三分支渲染层组装 expect 步草案
 *  append；无录制会话的拾取先开空白会话（R19）；录制启动参数 startUrl 仅绝对
 *  http(s) 才传（相对地址 about:blank 起步）、credentialId 非 null 才传键（主进程
 *  硬拒 null）；JSON 模式录制步骤同 steps prop 变化由 StepsEditor 同步 jsonText
 *  （不自动切模式）。PA 批 3 Task 8：pickResult 载荷带 frames 才落步骤——locator
 *  回填与断言三分支同口径（不带不动、[] 删键、非空写入且是替换不是合并），目标
 *  步骤的表单不出框架区块时不写也不删。入口：编辑态的「录制 / 停止录制」「添加
 *  断言」「选取元素」都在编辑器里（steps-editor）；拾取提示条在步骤标签页。 */
describe("CaseDetailView 录制接线（第二批 Task 5）", () => {
  const GOTO_A: UitestStep = { kind: "goto", url: "/a" };
  const GOTO_B: UitestStep = { kind: "goto", url: "/b" };
  const ACT_TWO_LOCATORS: UitestStep = {
    kind: "act",
    action: "click",
    locators: [
      { by: "css", selector: ".one" },
      { by: "css", selector: ".two" },
    ],
  };
  const PICK_CHAIN = [{ by: "css", selector: ".picked" }];

  /** 编辑器里的录制按钮（编辑态标题行的操作区不出，只有这一个「录制」） */
  const recordButton = (): HTMLElement =>
    screen.getByRole("button", { name: "录制" });

  /** 进编辑态并点「录制」——本视图持有会话所有权（#4 事件消费守卫的
   *  正向路径：三录制事件仅所有权方消费） */
  async function startRecording(rowOverride?: Partial<UitestCaseRow>) {
    await enterEditView(rowOverride);
    fireEvent.click(recordButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
  }

  it("录制启动参数：绝对 baseUrl + 绑定凭据 → recordStart({startUrl, credentialId, caseId 本例})（第三批 spec §3-5）", async () => {
    await enterEditView({ credentialId: 9 });
    fireEvent.click(recordButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({
      startUrl: "https://a.test",
      credentialId: 9,
      caseId: 12,
    });
  });

  it("录制启动参数：相对 baseUrl 不传 startUrl（about:blank 起步）；无凭据不传键；caseId 恒带", async () => {
    await enterEditView({ baseUrl: "/relative", credentialId: null });
    fireEvent.click(recordButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({
      caseId: 12,
    });
    const input = vi.mocked(UitestApi.recordStart).mock.calls[0][0];
    expect("startUrl" in input).toBe(false);
    expect("credentialId" in input).toBe(false);
  });

  it("recordStart 拒绝（凭据解封失败等）→ toast 录制启动失败", async () => {
    vi.mocked(UitestApi.recordStart).mockRejectedValue(new Error("凭据不可用"));
    await enterEditView();
    fireEvent.click(recordButton());
    await waitFor(() => expect(hasToast("录制启动失败")).toBe(true));
  });

  it("recordStatus 三态：started → 「停止录制」；stopped → 复位「录制」", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    expect(
      await screen.findByRole("button", { name: "停止录制" }),
    ).toBeTruthy();
    act(() => emit("uitest:recordStatus", { status: "stopped" }));
    expect(await screen.findByRole("button", { name: "录制" })).toBeTruthy();
  });

  it("recordStatus failed → toast 录制已中止（含原因）+ 按钮态复位", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    await screen.findByRole("button", { name: "停止录制" });
    act(() =>
      emit("uitest:recordStatus", {
        status: "failed",
        error: "浏览器退出",
      }),
    );
    await waitFor(() => expect(hasToast("录制已中止")).toBe(true));
    expect(await screen.findByRole("button", { name: "录制" })).toBeTruthy();
  });

  it("录制中点「停止录制」→ recordStop IPC", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    fireEvent.click(await screen.findByRole("button", { name: "停止录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
  });

  it("recordStep 事件 → 步骤插入选中卡之后（selected 场景，R20）", async () => {
    await startRecording({
      stepsJson: JSON.stringify([GOTO_A, GOTO_B]),
    });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[0].textContent).toContain("/a");
    expect(cards[1].textContent).toContain("/rec");
    expect(cards[2].textContent).toContain("/b");
  });

  it("recordStep 事件 → 无选中卡追加尾部（尾场景，R20）", async () => {
    await startRecording({
      stepsJson: JSON.stringify([GOTO_A, GOTO_B]),
    });
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[2].textContent).toContain("/rec");
  });

  // —— recordStep/recordStatus 载荷 caseId 过滤（第三批 spec §3-5：多详情
  //    页同开防串写——caseId 非空且≠本例忽略；缺席=空白拾取会话现状行为）

  it("recordStep 载荷 caseId≠本例 → 忽略（步骤不插入）；recordStatus 同滤（按钮态不翻转）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/other-case" },
        caseId: 999,
      }),
    );
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    // 异例 status 不驱动本视图按钮态（started 也不翻转「停止录制」）
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 999 }));
    expect(recordButton()).toBeTruthy();
    // 异例 stopped 同样不释放（会话不属本例）
    act(() => emit("uitest:recordStatus", { status: "stopped", caseId: 999 }));
    expect(recordButton()).toBeTruthy();
  });

  it("recordStep 载荷 caseId=本例 → 照常插入（过滤只拦异例）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/rec" },
        caseId: 12,
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[1].textContent).toContain("/rec");
  });

  it("JSON 模式下 recordStep → draft.steps 更新 + 查看态显示同步（不自动切模式，R22）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    // 查看态（进入 JSON 模式默认）pretty 回显追加后的步骤
    await waitFor(() =>
      expect(screen.getByTestId("json-highlight-view").textContent).toBe(
        JSON.stringify([GOTO_A, { kind: "goto", url: "/rec" }], null, 2),
      ),
    );
    expect(screen.queryAllByTestId("step-card")).toHaveLength(0);
  });

  it("拾取回填：点定位行「选取元素」→ 先开空白会话再 pickStart(locator)（R19）；pickResult 替换指定 hint（chain splice 展开）", async () => {
    await enterEditView({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    // 无会话自动开空白会话：recordStart({}) 先于 pickStart
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({});
    const startOrder = vi.mocked(UitestApi.recordStart).mock
      .invocationCallOrder[0];
    const pickOrder = vi.mocked(UitestApi.pickStart).mock
      .invocationCallOrder[0];
    expect(startOrder).toBeLessThan(pickOrder);
    // 回填：hint 1（.two）被拾取 chain 替换（splice 展开），.one 保留
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [
            { by: "role", role: "button", name: "提交" },
            { by: "css", selector: ".fallback" },
          ],
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("locator-hint-row")).toHaveLength(3),
    );
    expect((screen.getByLabelText("角色名") as HTMLInputElement).value).toBe(
      "button",
    );
    expect(
      (screen.getByLabelText("可访问名（可选）") as HTMLInputElement).value,
    ).toBe("提交");
    const cssInputs = screen.getAllByLabelText(
      "CSS 选择器",
    ) as HTMLInputElement[];
    expect(cssInputs.map((input) => input.value)).toEqual([
      ".one",
      ".fallback",
    ]);
  });

  it("拾取回填无选中卡（拾取中折叠）→ toast 先展开要编辑的步骤", async () => {
    await enterEditView({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledTimes(1),
    );
    // 拾取进行中折叠卡（selected → null）后回填
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    await waitFor(() => expect(hasToast("先展开要编辑的步骤")).toBe(true));
    // 步骤不被改写（折叠摘要仍显原定位链）
    expect(screen.getAllByTestId("step-card")[0].textContent).toContain(
      "click css:.one >> css:.two",
    );
  });

  it("pickResult 断言三分支 → 渲染层组装 expect 步草案 append（尾部）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "assertVisible", chain: PICK_CHAIN },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "assertText", chain: PICK_CHAIN, text: "你好" },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "assertValue", chain: PICK_CHAIN, value: "v1" },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[1].textContent).toContain("visible css:.picked");
    expect(cards[2].textContent).toContain('text css:.picked "你好"');
    expect(cards[3].textContent).toContain("value css:.picked value=v1");
  });

  it("pickResult 带 frames：locator 回填一并写入步骤——「所在框架」区块出现并带该路径", async () => {
    await enterEditView({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#outer" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (
          screen
            .getByTestId("frame-path-editor")
            .querySelector("input") as HTMLInputElement
        ).value,
      ).toBe("#outer"),
    );
  });

  it("pickResult 断言分支带 frames → 组装的 expect 步带 frames（卡片摘要带 frame: 前缀）", async () => {
    const frames = [[{ by: "css", selector: "#outer" }]];
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertVisible",
          chain: PICK_CHAIN,
          frames,
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    expect(screen.getAllByTestId("step-card")[1].textContent).toContain(
      "frame: #outer visible css:.picked",
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertText",
          chain: PICK_CHAIN,
          text: "你好",
          frames,
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertValue",
          chain: PICK_CHAIN,
          value: "v1",
          frames,
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    expect(screen.getAllByTestId("step-card")[2].textContent).toContain(
      'frame: #outer text css:.picked "你好"',
    );
    expect(screen.getAllByTestId("step-card")[3].textContent).toContain(
      "frame: #outer value css:.picked value=v1",
    );
  });

  it("pickResult 不带 frames → 不动步骤既有 frames；带 frames: [] → 删掉 frames 键（框架层清空）", async () => {
    const inFrame = {
      ...ACT_TWO_LOCATORS,
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEditView({ stepsJson: JSON.stringify([inFrame]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".replaced" }],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".replaced"),
    );
    // frames 没被动：框架层还在，值不变（区块对 act 步骤常显，不能拿它在不在场当证据）
    expect(screen.getAllByTestId("frame-level")).toHaveLength(1);
    expect(
      (
        screen
          .getByTestId("frame-path-editor")
          .querySelector("input") as HTMLInputElement
      ).value,
    ).toBe("#outer");
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".again" }],
          frames: [],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".again"),
    );
    // frames: [] → 删键：框架层清空（区块仍在，只剩「添加框架层」）
    expect(screen.queryByTestId("frame-level")).toBeNull();
  });

  it("pickResult 带 frames: [] → 回填删掉的是 frames 键本身、断言组装步不落键（JSON 模式读回步骤数据）", async () => {
    const inFrame = {
      ...ACT_TWO_LOCATORS,
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEditView({ stepsJson: JSON.stringify([inFrame]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: PICK_CHAIN, frames: [] },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    const trigger = screen.getByRole("button", { name: "添加断言" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "断言文本" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("assertText"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertText",
          chain: PICK_CHAIN,
          text: "你好",
          frames: [],
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    // 留 frames: [] 同样不出框架层——上一条只读得出「层清空」。这里读回步骤数据：
    // act 步的 frames 键被删掉（不是留空数组），组装的 expect 步不落 frames 键——
    // stepsJson 与 JSON 视图都不出现 frames（先锚定视图里确实是回填后的步骤数据，
    // 否定断言才可信）
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"selector": ".picked"');
    expect(jsonText).not.toContain("frames");
  });

  it("scroll 步上拾取带 frames 的结果 → 照常写入（PA 批 4a：scroll 进 frame，表单出区块）", async () => {
    const scroll: UitestStep = {
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#target" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEditView({ stepsJson: JSON.stringify([scroll]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#inner" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    // DOM 序：步骤定位链在前、框架层在后——框架层的值换成载荷的 #inner
    // （节点在 waitFor 内现抓：回填触发的重渲染若换节点，外抓的引用会
    // 一直读到旧值而误超时）
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[1] as HTMLInputElement).value,
      ).toBe("#inner"),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain("#inner");
    expect(jsonText).not.toContain("#outer");
  });

  it("pickResult 非空 frames 回填到已有 frames 的步骤 → 替换不是合并（JSON 模式读回只有新路径）", async () => {
    const inFrame = {
      ...ACT_TWO_LOCATORS,
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEditView({ stepsJson: JSON.stringify([inFrame]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#inner" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    // 读回整步：定位行 0 被拾取链替换（行 1 的 .two 保留），frames 恰是新路径
    // 一层（合并会读回 #outer、#inner 两层）
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(JSON.parse(jsonText)).toEqual([
      {
        ...inFrame,
        locators: [...PICK_CHAIN, { by: "css", selector: ".two" }],
        frames: [[{ by: "css", selector: "#inner" }]],
      },
    ]);
  });

  it("拾取进行中把 expect 切到 url（表单不出框架区块）、结果才到 → frames 不写也不删（JSON 模式读回）", async () => {
    const text: UitestStep = {
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#n" }],
      args: { text: "1" },
    };
    await enterEditView({ stepsJson: JSON.stringify([text]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    // 拾取在途：切到不出框架区块的 url，拾取结果随后才到
    await selectOption(screen.getByLabelText("断言类型"), "url");
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#outer" }]],
        },
      }),
    );
    // 切回定位类：定位链已被替换（回填确实发生），框架层没有出现
    await selectOption(screen.getByLabelText("断言类型"), "text");
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    expect(screen.queryByTestId("frame-level")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(JSON.parse(jsonText)).toEqual([{ ...text, locators: PICK_CHAIN }]);
  });

  it("「添加断言」下拉 → 无会话自动开空白会话 + pickStart(kind)", async () => {
    await enterEditView();
    const trigger = screen.getByRole("button", { name: "添加断言" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "断言文本" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("assertText"),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({});
  });

  it("拾取进行中提示条（步骤标签页、编辑器上方）：「取消拾取」→ pickCancel IPC 被调 + 提示本地消失；pickResult 到达同样收起（第三批 spec §3-3）", async () => {
    await enterEditView({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledTimes(1),
    );
    // 拾取提示条出现（取消入口同区）
    const hint = await screen.findByTestId("pick-hint");
    expect(hint.textContent).toContain("选取元素");
    expect(
      hint.compareDocumentPosition(screen.getByTestId("steps-editor")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消拾取" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickCancel)).toHaveBeenCalledTimes(1),
    );
    // 消失链路是本地复位（cancelPick 主进程无事件回流）
    await waitFor(() => expect(screen.queryByTestId("pick-hint")).toBeNull());

    // 再发起拾取 → pickResult 到达同样收起
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(screen.queryByTestId("pick-hint")).not.toBeNull(),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("pick-hint")).toBeNull());
  });

  it("选中卡下连发 recordStep：锚点随插推进，依次落 selected+1 链不逆序（fix #1）", async () => {
    await startRecording({
      stepsJson: JSON.stringify([GOTO_A, GOTO_B]),
    });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    act(() => {
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s1" } });
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s2" } });
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[0].textContent).toContain("/a");
    expect(cards[1].textContent).toContain("/s1");
    expect(cards[2].textContent).toContain("/s2");
    expect(cards[3].textContent).toContain("/b");
    // 视觉选中随最后插入步推进（照编辑器 addStep 的 applySelected 模式
    // ——拾取目标 ref 与展开卡不脱节）
    const forms = screen.getAllByTestId("step-form-goto");
    expect(forms).toHaveLength(1);
    expect(cards[2].contains(forms[0])).toBe(true);
  });

  it("背靠背 recordStep 同步双发：两步都在（fix #2 函数式更新丢步回归）", async () => {
    await startRecording({
      stepsJson: JSON.stringify([GOTO_A, GOTO_B]),
    });
    act(() => {
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s1" } });
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s2" } });
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const texts = screen
      .getAllByTestId("step-card")
      .map((card) => card.textContent);
    expect(texts[2]).toContain("/s1");
    expect(texts[3]).toContain("/s2");
  });

  it("录制插入跨 undo 栈（第三批 spec §3-6 销账核实）：undo 可回到插入前态、redo 可恢复（外部变化并入历史不重置）", async () => {
    await startRecording({
      stepsJson: JSON.stringify([GOTO_A, GOTO_B]),
    });
    // 先做一次手工编辑垫栈（undo 语义跨录制不整体失效的观察点）
    fireEvent.click(screen.getAllByRole("button", { name: "复制此步" })[0]);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    // undo ×1：撤掉录制插入步（回到插入前 3 步态）
    const undoButton = screen.getByRole("button", {
      name: "撤销",
    }) as HTMLButtonElement;
    expect(undoButton.disabled).toBe(false);
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    // redo：恢复录制插入步（锚点 null → 插入落末位）
    const redoButton = screen.getByRole("button", {
      name: "重做",
    }) as HTMLButtonElement;
    expect(redoButton.disabled).toBe(false);
    fireEvent.click(redoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    expect(screen.getAllByTestId("step-card")[3].textContent).toContain("/rec");
    // undo 仍可继续回退手工编辑（栈未因录制插入清空）
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
  });

  it("录制中取消编辑 → 自动 recordStop（fix #3：退出编辑即放弃本条落点）", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    await screen.findByRole("button", { name: "停止录制" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
    // 退出编辑态（StepsEditor 卸载、停止面随编辑器消失）
    await waitFor(() =>
      expect(screen.queryByTestId("steps-editor")).toBeNull(),
    );
  });

  it("录制中保存成功 → 自动 recordStop（fix #3）", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
  });

  it("他视图启动的录制事件不被本视图消费（fix #4 所有权守卫）", async () => {
    await enterEditView({ stepsJson: JSON.stringify([GOTO_A]) });
    // 未持有会话所有权：started/recordStep/pickResult 全部忽略
    act(() => {
      emit("uitest:recordStatus", { status: "started" });
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/foreign" },
      });
      emit("uitest:pickResult", {
        result: { kind: "assertVisible", chain: PICK_CHAIN },
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("button", { name: "停止录制" })).toBeNull();
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    // 本视图启动后恢复消费
    fireEvent.click(recordButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/own" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
  });

  it("重开覆盖时序：会话存活再点录制 → 中间态 stopped 不释放所有权，started 消费 + 后续 recordStep 不丢（fix round 2）", async () => {
    await enterEditView({ stepsJson: JSON.stringify([GOTO_A]) });
    // 模拟 host 重开语义（vi.fn 无重开面是测试盲区根因）：会话存活时主
    // 进程 recordStart 先 recorderHost().stop() 善后旧会话——stopped 广
    // 播有意不抑制（uitest-ipc.ts 注释），随后 started 再 resolve。事件
    // 在 recordStart 在途窗口内依序派发
    vi.mocked(UitestApi.recordStart).mockImplementation(async () => {
      emit("uitest:recordStatus", { status: "stopped" });
      emit("uitest:recordStatus", { status: "started" });
    });
    fireEvent.click(recordButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    // recording 态最终 true：中间态 stopped 若释放所有权，紧随的 started
    // 被守卫忽略——按钮不翻转、本会话 recordStep/pickResult 全静默丢弃
    // （每次重试重演同环）
    expect(
      await screen.findByRole("button", { name: "停止录制" }),
    ).toBeTruthy();
    // 所有权存活：后续 recordStep 仍被消费
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
  });

  it("停录冲刷：点停止 → flush 的 recordStep 先于 stopped 到达仍被消费（final #1）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() => emit("uitest:recordStatus", { status: "started" }));
    await screen.findByRole("button", { name: "停止录制" });
    fireEvent.click(screen.getByRole("button", { name: "停止录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
    // 「输完最后字段→点停止录制」收尾流：host.stop() 冲刷缓发合并段
    // fill（末值）经 recordStep 广播回来——所有权延迟到 stopped 释放，
    // 该步不被守卫丢弃
    act(() =>
      emit("uitest:recordStep", {
        step: {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: ".name" }],
          value: "末值",
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    // stopped 终结：所有权随 stopped 释放，其后 recordStep 不再消费
    act(() => emit("uitest:recordStatus", { status: "stopped" }));
    await act(async () => {
      await Promise.resolve();
    });
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/late" } }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
  });

  it("录制中卸载（路由离开）→ 自动 recordStop（final #2：不留孤儿 headed 会话）", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await screen.findByTestId("steps-editor");
    fireEvent.click(recordButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() => emit("uitest:recordStatus", { status: "started" }));
    // draft 干净可直接导航离开（useBlocker 只拦 dirty）——卸载即停录
    // （冲刷无处落地=放弃，语义正确）
    unmount();
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
  });

  it("卸载 off：三录制事件监听器移除", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:recordStep")).toHaveLength(1);
    expect(listeners.get("uitest:recordStatus")).toHaveLength(1);
    expect(listeners.get("uitest:pickResult")).toHaveLength(1);
    unmount();
    expect((listeners.get("uitest:recordStep") ?? []).length).toBe(0);
    expect((listeners.get("uitest:recordStatus") ?? []).length).toBe(0);
    expect((listeners.get("uitest:pickResult") ?? []).length).toBe(0);
  });
});

// PA 批 4a Task 8 追加：drag 的目标定位链拾取回填 step.to；拾取进行中切离
// drag、删掉被拾取的目标行。
describe("drag 目标定位链的拾取回填（PA 批 4a）", () => {
  const emptyTargetDrag = (): UitestStep => ({
    kind: "act",
    action: "drag",
    locators: [{ by: "css", selector: "#item" }],
    to: [{ by: "css", selector: "" }],
  });

  it("drag 的目标行「选取元素」→ 回填 step.to（源 locators 不动；载荷的 frames 不落到步骤上）", async () => {
    await enterEditView({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    // DOM 序：源定位行的选取按钮在前，目标行的在后
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".bin" }],
          frames: [[{ by: "css", selector: "#elsewhere" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[1] as HTMLInputElement).value,
      ).toBe(".bin"),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"selector": "#item"');
    expect(jsonText).toContain('"selector": ".bin"');
    expect(jsonText).not.toContain("#elsewhere");
  });

  it("拾取进行中把 drag 切成 click（目标行随之消失）、结果才到 → 步骤不被改写", async () => {
    await enterEditView({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    await selectOption(screen.getByLabelText("动作"), "click");
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"action": "click"');
    expect(jsonText).toContain('"selector": "#item"');
    expect(jsonText).not.toContain(".x");
  });

  it("拾取进行中删掉被拾取的目标行（to 成空链）、结果才到 → 行号越界，步骤不被改写", async () => {
    await enterEditView({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    // 删掉目标链唯一的一行（DOM 序：源定位行的移除按钮在前，目标行的在后）
    fireEvent.click(screen.getAllByRole("button", { name: "移除" })[1]);
    // 场景锚：只剩源定位链那一行、值仍是 #item——目标行确实删掉了（to 成
    // 空链）；若误删了源行，剩下的是空值的目标行
    expect(
      (screen.getByLabelText("CSS 选择器") as HTMLInputElement).value,
    ).toBe("#item");
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    // 读回整步：仍是 to 为空链的 drag 步——源定位链与 to 都没被拾取链改写
    expect(JSON.parse(jsonText)).toEqual([
      {
        kind: "act",
        action: "drag",
        locators: [{ by: "css", selector: "#item" }],
        to: [],
      },
    ]);
  });
});

/** 离开守卫（DR43「草稿的 localStorage 键、离开守卫照旧，确认框换成 ConfirmDialog」；
 *  裁定 B3-6 / B3-16）：草稿脏时 useBlocker 拦截路由离开，确认框决定留下 / 放行
 *  （离开保留草稿，可稍后恢复）。目录、优先级与配置都在草稿里，守卫只剩一句文案
 *  （detail.leaveDirtyBody——按「草稿 / 目录优先级 / 两者」分三句的键已删）。确认框是
 *  异步的：同一次拦截只问一次（effect 的依赖在拦截期间变了——如切换语言——不重复
 *  弹框）。旧用例按迁移表迁入：B5、B6、C4、C5（C6、C7 的「不弹」在上一组）。 */
describe("CaseDetailView 离开守卫（DR43 / B3-6）", () => {
  const LEAVE_BODY = "离开将保留草稿，可稍后恢复。确定离开？";
  /** 目录下拉的数据源：一个「登录」目录 */
  const loginFolder = () =>
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);

  it("脏编辑路由拦截：确认框点「取消」留在编辑态；点「离开」放行回列表；正文是一句 detail.leaveDirtyBody", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("有未保存的修改");
    expect(dialog.textContent).toContain(LEAVE_BODY);
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "改名",
    );
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "离开",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
    // 守卫文案承诺「离开将保留草稿」（终审修复波 R-06）：离开发生在 800ms 防抖
    // 到点之前，卸载时也要把尾部改动落盘——盘上有草稿、且含最后一次改动
    const persisted = localStorage.getItem("uitest-case-draft-12");
    expect(persisted).not.toBeNull();
    expect(JSON.parse(persisted ?? "{}").name).toBe("改名");
  });

  /** 确认框是异步的，脏守卫的 effect 在拦截期间可能因依赖变化重跑——现实的触发是
   *  t 随切换语言换新。同一次拦截只问一次：再问会把前一个按「取消」结掉（等于替
   *  用户选了留下），之后点「离开」也不再放行 */
  it("守卫确认框开着时切换语言：不重复弹框，点「离开」照常放行", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await screen.findByRole("alertdialog");
    try {
      await act(async () => {
        await i18n.changeLanguage("en-US");
      });
      await act(async () => {
        await Promise.resolve();
      });
      // 还是原来那个确认框（没被重新问一次换成英文的）
      expect(screen.getByRole("alertdialog").textContent).toContain("离开");
      fireEvent.click(screen.getByRole("button", { name: "离开" }));
      await waitFor(() =>
        expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
          "/module/ai/uitest/cases",
        ),
      );
    } finally {
      await act(async () => {
        await i18n.changeLanguage("zh-CN");
      });
    }
  });

  it("只改目录 → 点「返回」弹确认（同一句文案，不再提目录 / 优先级）：取消留在编辑态、下拉仍是改后的；离开放行", async () => {
    loginFolder();
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    await selectOption(screen.getByLabelText("目录"), "登录");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("有未保存的修改");
    expect(dialog.textContent).toContain(LEAVE_BODY);
    // 原来按「目录 / 优先级」单独出的那句已删（B3-6：目录与优先级进草稿）
    expect(dialog.textContent).not.toContain("目录 / 优先级");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText("目录").textContent).toBe("登录");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "离开",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
  });

  it("草稿与目录同时脏 → 同一句文案（合并句的两个键已删）", async () => {
    loginFolder();
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-edit"));
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "改名" },
    });
    await selectOption(screen.getByLabelText("目录"), "登录");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain(LEAVE_BODY);
    expect(dialog.textContent).not.toContain("草稿会保留，但未保存的目录");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

// PA 批 4b 合并后补充修复（台账 P3-12）：表单模式保存先过一遍 parseSteps。
// 完整度闸不镜像 schema 的全部规则——手写文件名含 `/` 的 upload 步按闸是
// 「完整」的（文件名非空、内容非空），此前能从表单模式落库；落库后详情面
// 即转只读（上方「解析不了的步骤转只读」一组的 stepsError 守卫），编辑器
// 里没有修复出口。JSON 模式早有同款错误面（editor.stepsInvalid）。
describe("CaseDetailView 表单模式保存过 schema（PA 批 4b 合并后补充修复）", () => {
  const CONTENT = "id,name\n1,x";
  /** 合法的 upload 步（用例的基准步骤） */
  const UPLOAD_STEP: UitestStep = {
    kind: "act",
    action: "upload",
    locators: [{ by: "css", selector: "#file" }],
    files: [{ name: "a.csv", content: CONTENT }],
  };
  /** 文件名含 `/`——过得了完整度闸、过不了 schema */
  const SLASH_NAME_STEP: UitestStep = {
    ...UPLOAD_STEP,
    files: [{ name: "docs/a.csv", content: CONTENT }],
  };
  /** 保存被拒的 toast：原因取真实 parseSteps 的报错（不在测试里重写 zod 文案） */
  const INVALID_NOTE = `步骤校验失败：${parseStepsError(
    serializeSteps([SLASH_NAME_STEP]),
  )}`;

  /** 进编辑态、展开 upload 步，经表单把文件名改成 name */
  async function renameUploadFile(name: string) {
    await enterEditView({ stepsJson: JSON.stringify([UPLOAD_STEP]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: name },
    });
  }

  /** 保存被拒的三点观察：toast 带原因、更新接口没被调、仍在编辑态（保存
   *  按钮没停在 saving 态） */
  async function expectSaveRejected() {
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => (t as ToastT).title === INVALID_NOTE),
      ).toBe(true),
    );
    expect(UitestApi.caseUpdate).not.toHaveBeenCalled();
    expect(screen.getByTestId("steps-editor")).toBeTruthy();
    expect(saveButton().disabled).toBe(false);
  }

  /** toast 标题里带「步骤校验失败：」前缀的——schema 校验那条（来源守卫的
   *  只读说明同前缀，本组场景的来源都解析得了，不会出） */
  const schemaToasts = () =>
    toast.getToasts().filter((t) => {
      const title = (t as ToastT).title;
      return typeof title === "string" && title.includes("步骤校验失败：");
    });

  it("完整但过不了 schema 的 upload 步（文件名含 /）→ 保存被拒：toast 带原因、caseUpdate 没被调、仍在编辑态", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    await renameUploadFile("docs/a.csv");
    fireEvent.click(saveButton());
    await expectSaveRejected();
    // 草稿不丢：文件名仍是用户填的值，就地可改
    expect((screen.getByLabelText("文件名") as HTMLInputElement).value).toBe(
      "docs/a.csv",
    );
  });

  it("把文件名改成合法的再保存 → 照常发出更新（闸没有多拦）：patch 的 stepsJson 是改后的步骤", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(caseRow());
    await renameUploadFile("docs/a.csv");
    fireEvent.click(saveButton());
    await expectSaveRejected();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "b.csv" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        stepsJson: serializeSteps([
          { ...UPLOAD_STEP, files: [{ name: "b.csv", content: CONTENT }] },
        ]),
      }),
    );
  });

  it("闸的先后：第 1 步不完整、第 2 步的 upload 文件名含 / → 只出完整度那条 toast（schema 校验排在完整度闸之后）", async () => {
    await enterEditView({
      stepsJson: JSON.stringify([{ kind: "goto", url: "" }, UPLOAD_STEP]),
    });
    // 夹具不能直接带非法步骤（来源解析不了会转只读）——第 2 步经表单改出非法文件名
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[1]);
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "docs/a.csv" },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(
        toast
          .getToasts()
          .some((t) => (t as ToastT).title === "第 1 步不完整：缺少目标地址"),
      ).toBe(true),
    );
    // schema 那条没出（顺序反过来会先报第 2 步的文件名）；更新接口没被调
    expect(schemaToasts()).toHaveLength(0);
    expect(UitestApi.caseUpdate).not.toHaveBeenCalled();
  });
});
