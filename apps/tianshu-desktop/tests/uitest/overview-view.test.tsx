// @vitest-environment jsdom
/**
 * 概览页 OverviewView（DR 批4 Task 7；路由 /module/ai/uitest；规格 DR3、DR23、DR48–DR52、
 * DR78，裁定 B4-9、B4-11、B4-12、B4-17、B4-19 至 B4-21）：
 * - 四态：读取中 / 出错且没有数据（重试重新取数）/ 用例空态（一个工作空间都没有、或当前
 *   工作空间一个用例都没有——DR3，渲染用例页的引导空态，不出仪表盘）/ 就绪；一个工作
 *   空间都没有时概览查询不启用、也不算加载中；工作空间从有到无时概览查询手里的占位
 *   数据不把页面留在仪表盘上（noWorkspace 不看占位数据）
 * - 有用例但一次都没跑过（Review Focus 2：整个窗口零运行）→ 照常出仪表盘，不是用例
 *   空态：通过率「—」、两张图各一句空话、「需要关注」里是从未运行的用例；页面上没有
 *   NaN / Infinity
 * - 指标卡四张（DR49）：值、与上一周期的比较、运行次数的拆分；时间范围进地址（B4-11）：
 *   切范围 replace 写 ?days=30、切回近 7 天把参数摘掉；切范围不回到读取态（换键期间
 *   上一份数据顶着，取到后卡片原地更新）；带着地址进来直接按它取，不认识的值回落 7 天
 *   且不替用户改写地址
 * - 查询键（DR78 / B4-17）：概览键挂在 ["uitest","cases"] 前缀下——用例写操作之后的
 *   失效盖得到；["uitest"] 整体失效盖得到；["uitest","runs"] 不盖概览、只重取「最近运行」
 * - 两张图（DR50）：「每天运行」七根柱、「失败原因」两行，各在自己的卡片里
 * - 需要关注（DR51）：每行状态徽标、用例名是进详情页的链接、一句说明；「让 AI 修复」只给
 *   最近一次是失败的行、「运行」每行都有；一行都没有出一句空话
 * - 行上的运行（DR23、B4-12）：observe: false、留在原页；在途 aria-disabled、连点只发起
 *   一次；结局按级别提示；发起失败提示原因
 * - 让 AI 修复（B4-19）：点击时才取 runGet 与 caseGet，prompt 落 sessionStorage、跳新建
 *   任务页；取不到提示并留在原页
 * - 最近运行（DR52、B4-9）：直接调 runListAll 取十条；「查看全部」跳运行记录页、点一行
 *   进运行结果页；一条都没有 / 首次读取失败两种形态
 * 路由壳照 runs-view.test 的 renderRuns：每次新建 QueryClient + createMemoryRouter +
 * RouterProvider，回 { ...view, router, queryClient }；其余路径渲染位置探针（未登记的
 * 路径在内存路由下会抛异常）；api 模块 / sonner 替身；真实 i18n（zh-CN）据成品文案
 * 断言；Radix 交互桩与 selectOption 见 case-table-test-utils；仓库未装 jest-dom，断言
 * 直读 DOM。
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
  UitestRunListPage,
  UitestRunSummary,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type {
  OverviewActivity,
  OverviewAttentionItem,
  UitestOverview,
} from "../../src-react/domains/ai/uitest/api/uitest-overview.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import { CASE_PATH } from "../../src-react/domains/ai/uitest/lib/case-detail-route";
import { RUNS_PATH } from "../../src-react/domains/ai/uitest/lib/run-list";
import { UITEST_PATH } from "../../src-react/domains/ai/uitest/lib/uitest-paths";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    runCase: vi.fn(),
    runGet: vi.fn(),
    caseGet: vi.fn(),
    runListAll: vi.fn(),
    folderList: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/uitest/api/uitest-overview.api", () => ({
  UitestOverviewApi: { overview: vi.fn() },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import { UitestOverviewApi } from "../../src-react/domains/ai/uitest/api/uitest-overview.api";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import OverviewView from "../../src-react/domains/ai/uitest/views/OverviewView";
import {
  ISO,
  deferred,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";
import { makeAttention, makeOverview } from "./overview-test-utils";
import { makeRunListRow, makeRunRow, makeStepRow } from "./run-test-utils";

// Radix Dialog / Select 在 jsdom 的交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(cleanup);

// —— 夹具 ——

/** 用例 10 的行（caseGet 的回值；「让 AI 修复」组的 prompt 用它的名字与 baseUrl） */
const CASE_TEN: UitestCaseRow = {
  id: 10,
  userId: 1,
  workspaceId: 7,
  name: "用例10",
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
  lastRunAt: "2026-12-22T02:00:00.000Z",
  folderId: null,
  priority: null,
  lastRunId: 1000,
  lastRunStatus: "failed",
  version: 1,
};

/** 一次通过的运行摘要（runCase 的缺省回值） */
const PASSED_SUMMARY: UitestRunSummary = {
  id: 900,
  status: "passed",
  passedSteps: 1,
  failedSteps: 0,
  totalSteps: 1,
  error: null,
};

const EMPTY_COUNTS = { passed: 0, failed: 0, error: 0, running: 0 };

/** 缺省的「最近运行」：一条（501 号、用例 10） */
const RECENT_PAGE: UitestRunListPage = {
  rows: [makeRunListRow({ id: 501, caseId: 10 })],
  total: 1,
  counts: { passed: 0, failed: 1, error: 0, running: 0 },
};

/** 「需要关注」四行：10 号连续失败 3 次、5 号不稳定（最近一次通过）、6 号从未运行
 *  且 P0、11 号最近一次异常 */
const FOUR_ROWS: OverviewAttentionItem[] = [
  makeAttention(10, { streak: 3 }),
  makeAttention(5, { reason: "flaky", failCount: 1, lastStatus: "passed" }),
  makeAttention(6, {
    reason: "neverRun",
    priority: 0,
    lastRunId: null,
    lastRunAt: null,
    lastStatus: null,
  }),
  makeAttention(11, { lastStatus: "error" }),
];

/** 1000 号运行（用例 10 最近一次）的详情：失败、第 0 步失败 */
function failedDetail(): UitestRunDetail {
  return {
    run: makeRunRow({ id: 1000, caseId: 10, status: "failed" }),
    steps: [makeStepRow(0, { runId: 1000, status: "failed" })],
  };
}

// —— 路由壳 ——

/** 其余路径的替身：显示 pathname + search（导航落点靠它钉） */
function Probe({ name }: { name: string }) {
  const { pathname, search } = useLocation();
  return <div data-testid={`probe-${name}`}>{`${pathname}${search}`}</div>;
}

const ROUTES = [
  { path: UITEST_PATH, element: <OverviewView /> },
  { path: "/module/ai/uitest/cases", element: <Probe name="cases" /> },
  { path: `${CASE_PATH}/:id`, element: <Probe name="case" /> },
  { path: RUNS_PATH, element: <Probe name="runs" /> },
  { path: `${RUNS_PATH}/:runId`, element: <Probe name="run" /> },
  { path: "/module/ai/new", element: <Probe name="new" /> },
];

/** 挂页面：entry 缺省是不带参数的概览页（给字符串就是一条历史；给对象可以带
 *  initialEntries / initialIndex） */
function renderOverview(
  entry:
    string | { initialEntries: string[]; initialIndex?: number } = UITEST_PATH,
) {
  const options =
    typeof entry === "string" ? { initialEntries: [entry] } : entry;
  const router = createMemoryRouter(ROUTES, options);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, queryClient };
}

/** 就绪：等到四张卡出来 */
const ready = () => screen.findByTestId("overview-cards");

/** toast.error 的第一条实参（用例都只提示一次） */
function firstErrorToast(): string {
  return String(vi.mocked(toast.error).mock.calls[0]?.[0]);
}

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(UitestOverviewApi.overview)
    .mockReset()
    .mockResolvedValue(makeOverview());
  vi.mocked(UitestApi.runListAll).mockReset().mockResolvedValue(RECENT_PAGE);
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.runCase).mockReset().mockResolvedValue(PASSED_SUMMARY);
  vi.mocked(UitestApi.runGet).mockReset();
  vi.mocked(UitestApi.caseGet).mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("OverviewView 四态（DR3；Review Focus）", () => {
  it("读取中：overview-loading 出「正在读取概览…」，卡片与「需要关注」都不出；数据到了进就绪态", async () => {
    const pending = deferred<UitestOverview>();
    vi.mocked(UitestOverviewApi.overview).mockReturnValueOnce(pending.promise);
    renderOverview();
    expect(screen.getByTestId("overview-loading").textContent).toContain(
      "正在读取概览…",
    );
    expect(screen.queryByTestId("overview")).toBeNull();
    expect(screen.queryByTestId("overview-cards")).toBeNull();
    expect(screen.queryByTestId("overview-attention")).toBeNull();
    await act(async () => {
      pending.resolve(makeOverview());
    });
    expect(await screen.findByTestId("overview")).toBeTruthy();
    expect(screen.queryByTestId("overview-loading")).toBeNull();
  });

  it("出错且没有数据：overview-error 出「概览读取失败」与原因，「重试」重新取数", async () => {
    vi.mocked(UitestOverviewApi.overview).mockRejectedValueOnce(
      new Error("数据库已关闭"),
    );
    renderOverview();
    const error = await screen.findByTestId("overview-error");
    expect(error.textContent).toContain("概览读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.getByTestId("overview-retry").textContent).toBe("重试");
    fireEvent.click(screen.getByTestId("overview-retry"));
    expect(await screen.findByTestId("overview")).toBeTruthy();
    expect(UitestOverviewApi.overview).toHaveBeenCalledTimes(2);
  });

  it("一个工作空间都没有：概览查询不启用、不算加载中，落用例页的空态，「新建用例」禁用", async () => {
    vi.mocked(WorkspaceApi.list).mockResolvedValue([]);
    renderOverview();
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    const create = screen.getByRole("button", { name: "新建用例" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(UitestOverviewApi.overview).not.toHaveBeenCalled();
    expect(screen.queryByTestId("overview-loading")).toBeNull();
  });

  it("工作空间从有到无：概览查询手里还有上一份数据（占位），页面照样落空态——noWorkspace 不看占位数据", async () => {
    const { queryClient } = renderOverview();
    await ready();
    vi.mocked(WorkspaceApi.list).mockResolvedValue([]);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    });
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    const create = screen.getByRole("button", { name: "新建用例" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("overview")).toBeNull();
    expect(screen.queryByTestId("overview-cards")).toBeNull();
  });

  it("当前工作空间一个用例都没有（DR3）：渲染用例页的空态引导，不出仪表盘；「刷新」重取", async () => {
    vi.mocked(UitestOverviewApi.overview).mockResolvedValue(
      makeOverview({
        health: {
          caseCount: 0,
          failing: 0,
          failingStreak3: 0,
          flaky: 0,
          attention: [],
        },
      }),
    );
    renderOverview();
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    expect(screen.getByText("也可以在对话里让 AI 录制生成")).toBeTruthy();
    const create = screen.getByRole("button", { name: "新建用例" });
    expect((create as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "刷新" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "去新建任务" })).toBeTruthy();
    expect(screen.queryByTestId("overview-cards")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(UitestOverviewApi.overview).toHaveBeenCalledTimes(2),
    );
  });

  it("用例空态点「新建用例」打开新建对话框（DR81：本页交互有用例）", async () => {
    vi.mocked(UitestOverviewApi.overview).mockResolvedValue(
      makeOverview({
        health: {
          caseCount: 0,
          failing: 0,
          failingStreak3: 0,
          flaky: 0,
          attention: [],
        },
      }),
    );
    renderOverview();
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建用例" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeTruthy();
  });

  it("用例空态点「刷新」失败：提示一次原因，空态留着（不能像没反应）", async () => {
    vi.mocked(UitestOverviewApi.overview)
      .mockResolvedValueOnce(
        makeOverview({
          health: {
            caseCount: 0,
            failing: 0,
            failingStreak3: 0,
            flaky: 0,
            attention: [],
          },
        }),
      )
      .mockRejectedValueOnce(new Error("数据库已关闭"));
    renderOverview();
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(firstErrorToast()).toBe("概览刷新失败：数据库已关闭");
    expect(screen.getByText("还没有用例")).toBeTruthy();
    expect(screen.queryByTestId("overview-error")).toBeNull();
  });
});

/** 有用例、但整个时间窗口一次运行都没有（Review Focus 2 的边界）：用例总数仍是 10；
 *  活动面全 0（通过率两期都为 null、每天七格全 0、失败原因空）；健康面三个计数都 0，
 *  「需要关注」只剩一行从未运行的 */
function zeroRunOverview(): UitestOverview {
  const base = makeOverview();
  const activity: OverviewActivity = {
    ...base.activity,
    runs: 0,
    prevRuns: 0,
    byTrigger: { replay: 0, ai: 0, heal: 0, schedule: 0 },
    passed: 0,
    failed: 0,
    error: 0,
    passRate: null,
    prevPassRate: null,
    daily: base.activity.daily.map((day) => ({
      ...day,
      passed: 0,
      failed: 0,
      error: 0,
    })),
    reasons: [],
  };
  return makeOverview({
    activity,
    health: {
      failing: 0,
      failingStreak3: 0,
      flaky: 0,
      attention: [
        makeAttention(6, {
          reason: "neverRun",
          priority: 0,
          lastRunId: null,
          lastRunAt: null,
          lastStatus: null,
        }),
      ],
    },
  });
}

describe("OverviewView 有用例但一次都没跑过（DR3、B4-21；Review Focus：整个窗口零运行）", () => {
  it("照常出仪表盘而不是用例空态：通过率「—」、两张图各一句空话、「需要关注」里是从未运行的用例；页面上没有 NaN / Infinity", async () => {
    vi.mocked(UitestOverviewApi.overview).mockResolvedValue(zeroRunOverview());
    renderOverview();
    await ready();
    // 用例总数是 10：不是「还没有用例」的空态
    expect(screen.queryByText("还没有用例")).toBeNull();
    const passRate = screen.getByTestId("overview-card-passRate");
    expect(within(passRate).getByText("—")).toBeTruthy();
    expect(passRate.textContent).toContain("这段时间还没有已完成的运行");
    expect(screen.getByTestId("overview-card-failing").textContent).toContain(
      "当前没有失败的用例",
    );
    expect(screen.getByTestId("overview-daily").textContent).toContain(
      "这段时间还没有运行",
    );
    expect(screen.getByTestId("overview-reasons").textContent).toContain(
      "这段时间没有失败的运行",
    );
    expect(screen.getAllByTestId(/^overview-attention-/)).toHaveLength(1);
    const row = screen.getByTestId("overview-attention-6");
    expect(within(row).getByText("优先级 P0，没有运行记录")).toBeTruthy();
    expect(screen.getByTestId("overview").textContent).not.toMatch(
      /NaN|Infinity/,
    );
  });
});

describe("OverviewView 指标卡与时间范围（DR48、DR49）", () => {
  it("四张卡：值、与上一周期的比较、运行次数的拆分", async () => {
    renderOverview();
    await ready();
    const passRate = screen.getByTestId("overview-card-passRate").textContent;
    expect(passRate).toContain("60%");
    expect(passRate).toContain("较前 7 天 +60 个百分点");
    const runs = screen.getByTestId("overview-card-runs").textContent;
    expect(runs).toContain("5");
    expect(runs).toContain("较前 7 天多 3 次");
    expect(runs).toContain("手动 2 · 定时 1 · AI 2");
    const failing = screen.getByTestId("overview-card-failing").textContent;
    expect(failing).toContain("6");
    expect(failing).toContain("其中 2 个连续失败 3 次以上");
    const flaky = screen.getByTestId("overview-card-flaky").textContent;
    expect(flaky).toContain("1");
    expect(flaky).toContain("近 10 次里时过时不过");
    expect(screen.getByTestId("overview").textContent).toContain(
      "只统计已启用的用例",
    );
  });

  it("时间范围进地址（B4-11）：切到近 30 天写 ?days=30 并重取，切回近 7 天把参数摘掉", async () => {
    const { router } = renderOverview();
    await ready();
    await selectOption(screen.getByTestId("overview-range"), "近 30 天");
    expect(router.state.location.search).toBe("?days=30");
    expect(UitestOverviewApi.overview).toHaveBeenLastCalledWith(7, 30);
    // 换键期间上一份数据顶着（占位）：页面不回读取态，触发器一直在，直接切
    await selectOption(screen.getByTestId("overview-range"), "近 7 天");
    expect(router.state.location.search).toBe("");
    expect(UitestOverviewApi.overview).toHaveBeenLastCalledWith(7, 7);
  });

  it("切时间范围不回到读取态：新范围取数期间上一份数据顶着，取到后卡片原地更新", async () => {
    const pending = deferred<UitestOverview>();
    vi.mocked(UitestOverviewApi.overview)
      .mockResolvedValueOnce(makeOverview())
      .mockReturnValueOnce(pending.promise);
    renderOverview();
    await ready();
    expect(screen.getByTestId("overview-card-passRate").textContent).toContain(
      "60%",
    );
    await selectOption(screen.getByTestId("overview-range"), "近 30 天");
    // 30 天的查询还悬着：页面还在、不是读取态，下拉已是近 30 天、卡片仍是近 7 天的数字
    expect(UitestOverviewApi.overview).toHaveBeenLastCalledWith(7, 30);
    expect(screen.getByTestId("overview")).toBeTruthy();
    expect(screen.queryByTestId("overview-loading")).toBeNull();
    expect(screen.getByTestId("overview-range").textContent).toBe("近 30 天");
    expect(screen.getByTestId("overview-card-passRate").textContent).toContain(
      "60%",
    );
    await act(async () => {
      pending.resolve(
        makeOverview({
          days: 30,
          activity: { runs: 8, prevRuns: 2, passRate: 0.25, prevPassRate: 0.6 },
        }),
      );
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("overview-card-passRate").textContent,
      ).toContain("25%"),
    );
    expect(screen.getByTestId("overview-card-runs").textContent).toContain(
      "较前 30 天多 6 次",
    );
  });

  it("切到近 30 天后新键取数失败：进出错态（概览读取失败 + 原因 + 重试），不是静默留着旧范围的数字；重试取到后回来", async () => {
    // 占位数据只在新键 pending 期间顶着：新键失败时查询是 error 态、data 为空
    // ——按「出错且没有数据」处理，出错态本身就是反馈（不另弹 toast）
    vi.mocked(UitestOverviewApi.overview)
      .mockResolvedValueOnce(makeOverview())
      .mockRejectedValueOnce(new Error("数据库已关闭"));
    renderOverview();
    await ready();
    await selectOption(screen.getByTestId("overview-range"), "近 30 天");
    const error = await screen.findByTestId("overview-error");
    expect(error.textContent).toContain("概览读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("overview-cards")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    vi.mocked(UitestOverviewApi.overview).mockResolvedValueOnce(
      makeOverview({ days: 30 }),
    );
    fireEvent.click(screen.getByTestId("overview-retry"));
    expect(await screen.findByTestId("overview-cards")).toBeTruthy();
    expect(screen.queryByTestId("overview-error")).toBeNull();
  });

  it("有数据之后的后台重取失败（runFinished 的整体失效）：toast 一次原因，仪表盘照旧；同一原因再失败一次再提示一次", async () => {
    const { queryClient } = renderOverview();
    await ready();
    expect(toast.error).not.toHaveBeenCalled();
    vi.mocked(UitestOverviewApi.overview).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    const refail = () =>
      act(async () => {
        await queryClient.invalidateQueries({ queryKey: ["uitest"] });
      });
    await refail();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(firstErrorToast()).toBe("概览刷新失败：数据库已关闭");
    expect(screen.getByTestId("overview-cards")).toBeTruthy();
    expect(screen.queryByTestId("overview-error")).toBeNull();
    await refail();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
  });

  it("切范围是 replace：后退一步离开概览，不在两个范围之间倒", async () => {
    const { router } = renderOverview({
      initialEntries: ["/module/ai/uitest/cases", UITEST_PATH],
      initialIndex: 1,
    });
    await ready();
    await selectOption(screen.getByTestId("overview-range"), "近 30 天");
    await act(async () => {
      await router.navigate(-1);
    });
    expect(await screen.findByTestId("probe-cases")).toBeTruthy();
    expect(screen.queryByTestId("overview")).toBeNull();
  });

  it("带着地址进来：?days=30 直接按 30 天取", async () => {
    renderOverview(`${UITEST_PATH}?days=30`);
    await ready();
    expect(UitestOverviewApi.overview).toHaveBeenNthCalledWith(1, 7, 30);
    expect(screen.getByTestId("overview-range").textContent).toBe("近 30 天");
  });

  it("带着地址进来：不认识的值按 7 天，地址不变（不替用户改写）", async () => {
    const { router } = renderOverview(`${UITEST_PATH}?days=14`);
    await ready();
    expect(UitestOverviewApi.overview).toHaveBeenNthCalledWith(1, 7, 7);
    expect(screen.getByTestId("overview-range").textContent).toBe("近 7 天");
    expect(router.state.location.search).toBe("?days=14");
  });
});

describe("OverviewView 查询键（DR78；B4-17——谁失效概览）", () => {
  it("用例写操作之后概览跟着重取（键挂在用例列表前缀下）", async () => {
    const { queryClient } = renderOverview();
    await ready();
    expect(UitestOverviewApi.overview).toHaveBeenCalledTimes(1);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
    });
    expect(UitestOverviewApi.overview).toHaveBeenCalledTimes(2);
  });

  it("运行结束的整体失效盖得到", async () => {
    const { queryClient } = renderOverview();
    await ready();
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest"] });
    });
    expect(UitestOverviewApi.overview).toHaveBeenCalledTimes(2);
  });

  it("开跑不重取概览（数字没变），但「最近运行」重取", async () => {
    const { queryClient } = renderOverview();
    await ready();
    await screen.findByTestId("run-row-501");
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] });
    });
    expect(UitestOverviewApi.overview).toHaveBeenCalledTimes(1);
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(2);
  });
});

describe("OverviewView 两张图（DR50）", () => {
  it("「每天运行」七根柱、「失败原因」两行，各在自己的卡片里", async () => {
    renderOverview();
    await ready();
    const daily = screen.getByTestId("overview-daily");
    const reasons = screen.getByTestId("overview-reasons");
    expect(within(daily).getAllByTestId("overview-day-bar")).toHaveLength(7);
    expect(within(reasons).getAllByTestId("overview-reason-row")).toHaveLength(
      2,
    );
    expect(
      within(daily).getByRole("heading", { name: "每天运行" }),
    ).toBeTruthy();
    expect(
      within(reasons).getByRole("heading", { name: "失败原因" }),
    ).toBeTruthy();
  });
});

describe("OverviewView 需要关注（DR51）", () => {
  it("每行：状态徽标、用例名是进详情页的链接、一句说明", async () => {
    vi.mocked(UitestOverviewApi.overview).mockResolvedValue(
      makeOverview({ health: { attention: FOUR_ROWS } }),
    );
    renderOverview();
    await ready();
    const rows = [10, 5, 6, 11].map((id) =>
      screen.getByTestId(`overview-attention-${id}`),
    );
    expect(rows).toHaveLength(4);
    const link = within(rows[0]!).getByRole("link", { name: "用例10" });
    expect(link.getAttribute("href")).toBe("/module/ai/uitest/case/10");
    expect(within(rows[0]!).getByText(/^连续失败 3 次/)).toBeTruthy();
    expect(within(rows[1]!).getByText(/^近 10 次 1 次失败/)).toBeTruthy();
    expect(within(rows[2]!).getByText("优先级 P0，没有运行记录")).toBeTruthy();
    expect(within(rows[2]!).getByText("未运行")).toBeTruthy();
  });

  it("「让 AI 修复」只给最近一次是失败的行；「运行」每行都有", async () => {
    vi.mocked(UitestOverviewApi.overview).mockResolvedValue(
      makeOverview({ health: { attention: FOUR_ROWS } }),
    );
    renderOverview();
    await ready();
    expect(screen.getByTestId("overview-heal-10")).toBeTruthy();
    for (const id of [5, 6, 11]) {
      expect(screen.queryByTestId(`overview-heal-${id}`)).toBeNull();
    }
    for (const id of [10, 5, 6, 11]) {
      expect(screen.getByTestId(`overview-run-${id}`)).toBeTruthy();
    }
  });

  it("一行都没有", async () => {
    vi.mocked(UitestOverviewApi.overview).mockResolvedValue(
      makeOverview({ health: { attention: [] } }),
    );
    renderOverview();
    await ready();
    expect(screen.getByTestId("overview-attention").textContent).toContain(
      "现在没有需要关注的用例",
    );
    expect(screen.queryAllByTestId(/^overview-run-/)).toHaveLength(0);
  });
});

describe("OverviewView 行上的运行（DR23、DR51）", () => {
  it("点「运行」：不带实时画面、留在原页；在途 aria-disabled、连点只发起一次；通过给成功提示", async () => {
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase).mockReturnValueOnce(pending.promise);
    const { router } = renderOverview();
    await ready();
    const button = screen.getByTestId("overview-run-10");
    fireEvent.click(button);
    expect(UitestApi.runCase).toHaveBeenCalledWith(10, { observe: false });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // 在途带 aria-busy（域内其它在途按钮同款）
    expect(button.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(UitestApi.runCase).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe(UITEST_PATH);
    await act(async () => {
      pending.resolve(PASSED_SUMMARY);
    });
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.hasAttribute("aria-busy")).toBe(false);
  });

  it("结局是失败：给错误级别的提示，不弹绿色", async () => {
    vi.mocked(UitestApi.runCase).mockResolvedValueOnce({
      ...PASSED_SUMMARY,
      status: "failed",
      failedSteps: 1,
    });
    renderOverview();
    await ready();
    fireEvent.click(screen.getByTestId("overview-run-10"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith("重放完成：失败");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("发起失败：提示原因，按钮恢复", async () => {
    vi.mocked(UitestApi.runCase).mockRejectedValueOnce(
      new Error("浏览器不可用"),
    );
    renderOverview();
    await ready();
    fireEvent.click(screen.getByTestId("overview-run-10"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(firstErrorToast()).toContain("操作失败：浏览器不可用");
    expect(
      screen.getByTestId("overview-run-10").hasAttribute("aria-disabled"),
    ).toBe(false);
  });

  it("两个用例各跑各的", async () => {
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase).mockReturnValue(pending.promise);
    renderOverview();
    await ready();
    fireEvent.click(screen.getByTestId("overview-run-10"));
    fireEvent.click(screen.getByTestId("overview-run-5"));
    expect(
      screen.getByTestId("overview-run-10").getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      screen.getByTestId("overview-run-5").getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      screen.getByTestId("overview-run-6").hasAttribute("aria-disabled"),
    ).toBe(false);
    expect(UitestApi.runCase).toHaveBeenCalledTimes(2);
  });
});

describe("OverviewView 让 AI 修复（DR51）", () => {
  it("在途：aria-busy + aria-disabled，不用原生 disabled——聚焦它的键盘用户不失焦；连点只取一次；落回原页后按钮恢复、焦点还在", async () => {
    const pending = deferred<UitestRunDetail | null>();
    vi.mocked(UitestApi.runGet).mockReturnValueOnce(pending.promise);
    vi.mocked(UitestApi.caseGet).mockResolvedValueOnce(CASE_TEN);
    renderOverview();
    await ready();
    const button = (await screen.findByTestId(
      "overview-heal-10",
    )) as HTMLElement;
    act(() => {
      button.focus();
    });
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(UitestApi.runGet).toHaveBeenCalledTimes(1);
    // 取不到这次运行：提示、留在原页——按钮恢复，焦点一直在它身上
    await act(async () => {
      pending.resolve(null);
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("probe-new")).toBeNull();
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it("点了：取这次运行与用例，prompt 落 sessionStorage，跳新建任务页", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValueOnce(failedDetail());
    vi.mocked(UitestApi.caseGet).mockResolvedValueOnce(CASE_TEN);
    renderOverview();
    await ready();
    fireEvent.click(screen.getByTestId("overview-heal-10"));
    await screen.findByTestId("probe-new");
    expect(UitestApi.runGet).toHaveBeenCalledWith(1000);
    expect(UitestApi.caseGet).toHaveBeenCalledWith(10);
    expect(sessionStorage.getItem("uitest-heal-prompt")).toContain("用例10");
  });

  it("取不到这次运行：提示、留在原页", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValueOnce(null);
    vi.mocked(UitestApi.caseGet).mockResolvedValueOnce(CASE_TEN);
    renderOverview();
    await ready();
    fireEvent.click(screen.getByTestId("overview-heal-10"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(firstErrorToast()).toBe(
      "拿不到这次运行的详情，请到运行结果页里再试",
    );
    expect(sessionStorage.getItem("uitest-heal-prompt")).toBeNull();
    expect(screen.queryByTestId("probe-new")).toBeNull();
    expect(screen.getByTestId("overview")).toBeTruthy();
  });

  it("取数失败：提示原因", async () => {
    vi.mocked(UitestApi.runGet).mockResolvedValueOnce(failedDetail());
    vi.mocked(UitestApi.caseGet).mockRejectedValueOnce(new Error("库锁"));
    renderOverview();
    await ready();
    fireEvent.click(screen.getByTestId("overview-heal-10"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(firstErrorToast()).toContain("操作失败：库锁");
    expect(screen.queryByTestId("probe-new")).toBeNull();
  });
});

describe("OverviewView 最近运行（DR52）", () => {
  /** 「最近运行」的卡在就绪态挂载后才取数：等它的行出来 */
  const recentReady = () => screen.findByTestId("run-row-501");

  it("取最近十条：入参与查询键的语义", async () => {
    renderOverview();
    await ready();
    await recentReady();
    expect(UitestApi.runListAll).toHaveBeenCalledWith({
      workspaceId: 7,
      offset: 0,
      limit: 10,
    });
    expect(
      within(screen.getByTestId("overview-recent")).getByTestId("run-row-501"),
    ).toBeTruthy();
  });

  it("「查看全部」跳运行记录页；点一行进运行结果页（来路带 state.caseId——运行被清理时结果页的「打开用例」靠它）", async () => {
    const { router } = renderOverview();
    await ready();
    await recentReady();
    expect(screen.getByTestId("overview-view-all").getAttribute("href")).toBe(
      "/module/ai/uitest/runs",
    );
    fireEvent.click(screen.getByTestId("run-row-link-501"));
    await screen.findByTestId("probe-run");
    expect(router.state.location.state).toEqual({ caseId: 10 });
  });

  it("一条都没有", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValueOnce({
      rows: [],
      total: 0,
      counts: EMPTY_COUNTS,
    });
    renderOverview();
    await screen.findByText("还没有运行记录");
    expect(screen.getByTestId("overview-recent").textContent).toContain(
      "还没有运行记录",
    );
  });

  it("首次读取失败", async () => {
    vi.mocked(UitestApi.runListAll).mockRejectedValueOnce(new Error("库锁"));
    renderOverview();
    await ready();
    await waitFor(() =>
      expect(screen.getByTestId("overview-recent").textContent).toContain(
        "运行记录读取失败",
      ),
    );
    expect(screen.getByTestId("overview-recent").textContent).toContain("库锁");
    expect(screen.getByTestId("overview-cards")).toBeTruthy();
  });
});
