// @vitest-environment jsdom
/**
 * 运行记录页 RunsView（DR 批2 Task 8；路由 /module/ai/uitest/runs；规格 DR2、DR35、
 * DR36、DR68、DR78，裁定 R-22 至 R-24；Review Focus 5 的后一半；终审修复 R-b1 /
 * R-b2 / R-b4 / R-b6）：
 * - 四态：读取中 / 出错且没有数据（重试重新取数；换键——翻页 / 换筛选——后的取数
 *   失败同样进出错态；同键的后台重取失败——运行列表不惊动用户，目录列表 toast，
 *   见下）/ 空两种（没有筛选、有筛选 + 清除筛选）/ 就绪；一个工作空间都没有时不算
 *   加载中
 * - 加载判据含目录列表（DR 批4 Task 16，台账 P3-140）：运行列表先到、目录列表还没到
 *   时停在读取态，不出一帧第二行全是「未分组」的表格
 * - 出错判定含目录列表的首次读取失败（否则所有行的第二行都静默显示「未分组」）；
 *   目录列表有数据之后的重取失败 toast 一次原因（批 1 用例页的口径）
 * - 表格八列（DR36）：状态、用例（第二行目录名，folderId 为 null 或目录已不在列表里
 *   是「未分组」）、触发、失败原因（类别文案；error 作 title；没有显示 —）、通过 /
 *   失败步数、耗时、开始时间
 * - 行点击进运行结果页（navigate 带 state.caseId）；行内用例名链接自己导航、只导
 *   航一次
 * - 统计条五格取 counts；点「失败」→ status=failed 且页码回 1；点亮的格再点一次回
 *   「全部」
 * - 筛选写进 URL（R-22）：status / trigger / range / page 一律 replace；搜索 300 毫秒
 *   防抖后写 q（去首尾空格、页码回 1）；到点时以 URL 此刻的参数为底——窗口内点了统计
 *   格，status 与 q 同在（评审修复轮 1）；URL 的 q 外来地变了输入框跟着变，还没到点
 *   的防抖作废；输入法合成期间不写回（拼音中间态不进 URL）；卸载时清定时器
 * - 分页：上一页 / 下一页改 page，首尾页按钮禁用，offset 随页变
 * - 回到最后一页（R-23）：清理之后当前页空了自动回到最后一页，回退期间不闪空态；全删
 *   光回第 1 页；有行的页与范围内的空页都不回退
 * - 工作空间读取失败进出错态，此时「重试」只重拉工作空间
 * - 工作空间从有到无：占位的旧列表不留在页面上（落空态），「清理旧记录…」禁用
 * - 查询键里放语义筛选、不放算出来的时间下界（R-24）：停在「今天」上连续渲染不重取
 * - 清理对话框由工具条打开，真删成功后页面失效 ["uitest","runs"] 与预览
 *   ["uitest","prunePreview"]；关框后焦点回到入口按钮（DR 批4 Task 9，裁定 B4-22 /
 *   台账 P3-90——没有触发器的对话框经 useReturnFocus 还焦点）
 * 路由壳照 run-view.test：createMemoryRouter + RouterProvider，运行结果页的落点是
 * 显示 pathname + search 的探针；useNavigate 部分替身（行点击断言调用参数，Link
 * 走真路由）；UitestApi / WorkspaceApi / sonner 替身；真实 i18n（zh-CN）据成品文案
 * 断言；真实 QueryClient 上 spyOn invalidateQueries 断言失效的键；防抖用例在数据
 * 到手之后才切假定时器（React Query 的通知批与 waitFor 都靠真计时器——切了之后
 * findBy* / waitFor 的轮询走不到，推进完同步读 DOM）；Radix 交互
 * 桩与 selectOption 见 case-table-test-utils；仓库未装 jest-dom，断言直读 DOM。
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
  type MockInstance,
} from "vitest";
import "../../src-react/i18n";
import type {
  UitestFolderRow,
  UitestRunListPage,
  UitestRunListRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import {
  cancelDialogExpectFocusBack,
  deferred,
  folder,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";
import { makeRunListRow } from "./run-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    runListAll: vi.fn(),
    runPrune: vi.fn(),
    folderList: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import RunsView from "../../src-react/domains/ai/uitest/views/RunsView";

// Radix Dialog / Select 在 jsdom 的交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

// —— 夹具 ——

const STARTED_AT = "2026-12-19T08:05:00.000Z";

function runRow(
  p: Partial<UitestRunListRow> & Pick<UitestRunListRow, "id">,
): UitestRunListRow {
  return makeRunListRow({ caseId: 12, ...p });
}

/** 缺省五行：1 通过（目录「登录流程」）、2 失败（未分组、AI 触发、带 error）、
 *  3 异常（调度触发、没有耗时）、4 运行中（自愈触发）、5 目录已不在列表里（也显示
 *  「未分组」） */
const ROWS: UitestRunListRow[] = [
  runRow({ id: 1 }),
  runRow({
    id: 2,
    caseId: 13,
    caseName: "表单校验",
    folderId: null,
    triggerType: "ai",
    status: "failed",
    passedSteps: 2,
    failedSteps: 1,
    durationMs: 2300,
    error: "元素未找到：提交按钮",
    failureCategory: "assertion",
    startedAt: "2026-12-19T09:10:00.000Z",
  }),
  runRow({
    id: 3,
    caseId: 14,
    caseName: "导出报表",
    triggerType: "schedule",
    status: "error",
    passedSteps: 0,
    failedSteps: 0,
    durationMs: null,
    error: "重放中断: launch timeout",
    failureCategory: "timeout",
    finishedAt: null,
  }),
  runRow({
    id: 4,
    triggerType: "heal",
    status: "running",
    passedSteps: 1,
    failedSteps: 0,
    durationMs: null,
    finishedAt: null,
  }),
  runRow({ id: 5, caseId: 15, caseName: "目录已删的用例", folderId: 999 }),
];

const COUNTS = { passed: 10, failed: 3, error: 1, running: 2 };

function pageOf(total: number, rows: UitestRunListRow[]): UitestRunListPage {
  return { rows, total, counts: COUNTS };
}

/** 缺省的一页：五行、共 120 条（3 页） */
const PAGE = pageOf(120, ROWS);

const FOLDERS = [folder(3, 0, "登录流程")];

// —— 路由壳 ——

/** 运行结果页的替身：显示 pathname + search（链接导航的落点靠它钉） */
function Probe() {
  const { pathname, search } = useLocation();
  return <div data-testid="probe">{`${pathname}${search}`}</div>;
}

const ROUTES = [
  { path: "/module/ai/uitest/runs", element: <RunsView /> },
  { path: "/module/ai/uitest/runs/:runId", element: <Probe /> },
];

let queryClient: QueryClient;
let invalidateSpy: MockInstance<QueryClient["invalidateQueries"]>;

/** 挂页面：entry 缺省是不带筛选的运行记录页（先导到目标路径再挂 RouterProvider） */
function renderRuns(entry = "/module/ai/uitest/runs") {
  const router = createMemoryRouter(ROUTES, { initialEntries: [entry] });
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router };
}

/** 假定时器推进（切到假定时器之后用）：包在 act 里，等导航与查询的微任务落定 */
function advance(ms: number): Promise<void> {
  return act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(UitestApi.runListAll).mockReset().mockResolvedValue(PAGE);
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue(FOLDERS);
  vi.mocked(UitestApi.runPrune).mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  navigateMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  invalidateSpy.mockRestore();
});

// —— 查询助手 ——

/** 某一行里各格的文字，按列序（DR36） */
function cellTexts(rowId: number): Array<string | null> {
  return within(screen.getByTestId(`run-row-${rowId}`))
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

/** 工具条的搜索框 */
function searchInput(): HTMLInputElement {
  return screen.getByTestId("runs-search") as HTMLInputElement;
}

/** 工具条的「清理旧记录…」 */
function pruneButton(): HTMLButtonElement {
  return screen.getByTestId("runs-prune") as HTMLButtonElement;
}

/** URL 里此刻的查询串（空串 = 没有筛选） */
const searchOf = (router: { state: { location: { search: string } } }) =>
  router.state.location.search;

describe("RunsView 四态（DR35；Review Focus 5）", () => {
  it("读取中：runs-loading 出「正在读取运行记录…」，统计条 / 工具条 / 表格都不出；数据到了进就绪态", async () => {
    const pending = deferred<UitestRunListPage>();
    vi.mocked(UitestApi.runListAll).mockReturnValue(pending.promise);
    renderRuns();
    expect(screen.getByTestId("runs-loading").textContent).toContain(
      "正在读取运行记录…",
    );
    expect(screen.queryByTestId("chip-all")).toBeNull();
    expect(screen.queryByTestId("runs-search")).toBeNull();
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    // 工作空间到了 → 列表查询发出，runListAll 未决期间仍是读取态
    await waitFor(() => expect(UitestApi.runListAll).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("runs-loading").textContent).toContain(
      "正在读取运行记录…",
    );
    expect(UitestApi.runListAll).toHaveBeenCalledWith({
      workspaceId: 7,
      offset: 0,
      limit: 50,
    });
    await act(async () => {
      pending.resolve(PAGE);
    });
    expect(await screen.findByTestId("run-row-1")).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    // 就绪：统计条五格、工具条四件、分页都在
    expect(screen.getByTestId("chip-all").textContent).toBe("全部 16");
    for (const testId of [
      "runs-search",
      "runs-trigger",
      "runs-range",
      "runs-prune",
    ]) {
      expect(screen.getByTestId(testId), testId).toBeTruthy();
    }
    expect(screen.getByTestId("runs-page-info").textContent).toBe(
      "第 1 / 3 页 · 共 120 条",
    );
  });

  it("目录列表还没到：停在读取态，不出一帧「未分组」；目录列表到了那一行才显示目录名（P3-140）", async () => {
    const folders = deferred<UitestFolderRow[]>();
    vi.mocked(UitestApi.folderList).mockReturnValue(folders.promise);
    renderRuns();
    // 工作空间到了 → 运行列表（已落定）与目录列表（攥在手里）两个查询都发出。
    // 查缓存要钉到工作空间 7 的那份（find 缺省精确匹配）：首帧还建过一份
    // workspaceId 未解析、永不启用的同前缀查询
    await waitFor(() => expect(UitestApi.folderList).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        queryClient.getQueryCache().find({
          queryKey: ["uitest", "runs", "list", 7],
          exact: false,
        })?.state.data,
      ).toBe(PAGE),
    );
    await act(async () => {});
    expect(UitestApi.folderList).toHaveBeenCalledWith(7);
    // 运行列表有数据、目录列表未决：仍是读取态，表格不出（第 1 行带目录 3）
    expect(screen.getByTestId("runs-loading").textContent).toContain(
      "正在读取运行记录…",
    );
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    await act(async () => {
      folders.resolve(FOLDERS);
    });
    expect(await screen.findByTestId("run-row-1")).toBeTruthy();
    expect(
      within(screen.getByTestId("run-row-1")).getByText("登录流程"),
    ).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
  });

  it("出错且没有数据：runs-error 出「运行记录读取失败」与原因、「重试」重新取数；有数据时后台重取失败不进出错态", async () => {
    vi.mocked(UitestApi.runListAll).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    renderRuns();
    const error = await screen.findByTestId("runs-error");
    expect(error.textContent).toContain("运行记录读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    expect(screen.getByTestId("runs-retry").textContent).toBe("重试");
    vi.mocked(UitestApi.runListAll).mockResolvedValue(PAGE);
    fireEvent.click(screen.getByTestId("runs-retry"));
    expect(await screen.findByTestId("run-row-1")).toBeTruthy();
    expect(screen.queryByTestId("runs-error")).toBeNull();
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(2);
    // 有数据时后台重取失败：表格留在原处，不出错态、不弹提示
    vi.mocked(UitestApi.runListAll).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] });
    });
    expect(screen.getByTestId("run-row-1")).toBeTruthy();
    expect(screen.queryByTestId("runs-error")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("换键（翻页 / 换筛选）后的取数失败同样进出错态——占位数据只在新键 pending 期间顶着，失败即落空；静默的只有同键的后台重取失败（DR 批4 修复波：RunsView 头注释改准的依据）", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    vi.mocked(UitestApi.runListAll).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    fireEvent.click(screen.getByTestId("runs-next"));
    await waitFor(() => expect(searchOf(router)).toBe("?page=2"));
    const error = await screen.findByTestId("runs-error");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("工作空间读取失败也进出错态（不出加载态）；此时「重试」只重拉工作空间，列表查询等它到了才发、恰一次", async () => {
    vi.mocked(WorkspaceApi.list).mockRejectedValue(new Error("数据库已关闭"));
    renderRuns();
    const error = await screen.findByTestId("runs-error");
    expect(error.textContent).toContain("运行记录读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    expect(UitestApi.runListAll).not.toHaveBeenCalled();
    expect(WorkspaceApi.list).toHaveBeenCalledTimes(1);
    vi.mocked(WorkspaceApi.list).mockResolvedValue([
      { id: 7, name: "默认空间" } as WorkspaceRecord,
    ]);
    fireEvent.click(screen.getByTestId("runs-retry"));
    expect(await screen.findByTestId("run-row-1")).toBeTruthy();
    // 重试重拉的是工作空间（第 2 次）；列表查询不是重试直接拉的——没启用的查询
    // refetch 会以 workspaceId undefined 发请求，这里必须仍是渲染启用后发的那一次
    expect(WorkspaceApi.list).toHaveBeenCalledTimes(2);
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
    expect(UitestApi.runListAll).toHaveBeenCalledWith({
      workspaceId: 7,
      offset: 0,
      limit: 50,
    });
  });

  it("空（没有筛选）：runs-empty「还没有运行记录」+ 提示；不出清除筛选、不出分页", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValue(pageOf(0, []));
    renderRuns();
    const empty = await screen.findByTestId("runs-empty");
    expect(empty.textContent).toContain("还没有运行记录");
    expect(empty.textContent).toContain(
      "运行一个用例之后，这里会出现它的运行记录",
    );
    expect(screen.queryByTestId("runs-empty-filtered")).toBeNull();
    expect(screen.queryByTestId("runs-clear-filter")).toBeNull();
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    expect(screen.queryByTestId("runs-page-info")).toBeNull();
  });

  it("一个工作空间都没有：查询不启用、不算加载中，落空态，「清理旧记录…」禁用", async () => {
    vi.mocked(WorkspaceApi.list).mockResolvedValue([]);
    renderRuns();
    expect(await screen.findByTestId("runs-empty")).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    expect(UitestApi.runListAll).not.toHaveBeenCalled();
    expect(pruneButton().disabled).toBe(true);
  });

  it("工作空间从有到无（别处删光了唯一的工作空间）：占位的旧列表不留在页面上，落空态，「清理旧记录…」禁用（C-M4）", async () => {
    renderRuns();
    await screen.findByTestId("run-row-1");
    expect(pruneButton().disabled).toBe(false);
    vi.mocked(WorkspaceApi.list).mockResolvedValue([]);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    });
    expect(await screen.findByTestId("runs-empty")).toBeTruthy();
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    expect(screen.getByTestId("chip-all").textContent).toBe("全部 0");
    expect(pruneButton().disabled).toBe(true);
    // 旧工作空间的列表查询不再启用，也不再有新的取数
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
  });

  it("工作空间从有到无、占位的那一页本身是空的：不卡在读取态（列表查询已不启用，永远不会落定），照旧是空态", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValue(pageOf(0, []));
    renderRuns();
    expect(await screen.findByTestId("runs-empty")).toBeTruthy();
    vi.mocked(WorkspaceApi.list).mockResolvedValue([]);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    });
    // 等到工作空间为无的渲染落地（按钮禁用）再看表格区
    await waitFor(() => expect(pruneButton().disabled).toBe(true));
    expect(screen.getByTestId("runs-empty")).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
  });

  it("目录列表首次读取失败也进出错态（原因写明）——否则所有行的第二行都静默显示「未分组」；「重试」重拉后恢复（C-M2）", async () => {
    vi.mocked(UitestApi.folderList).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    renderRuns();
    const error = await screen.findByTestId("runs-error");
    expect(error.textContent).toContain("运行记录读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    vi.mocked(UitestApi.folderList).mockResolvedValue(FOLDERS);
    fireEvent.click(screen.getByTestId("runs-retry"));
    expect(await screen.findByTestId("run-row-1")).toBeTruthy();
    expect(screen.queryByTestId("runs-error")).toBeNull();
    expect(
      within(screen.getByTestId("run-row-1")).getByText("登录流程"),
    ).toBeTruthy();
    expect(UitestApi.folderList).toHaveBeenCalledTimes(2);
  });

  it("目录列表有数据之后的重取失败：toast 一次原因，表格留在原处（目录名还是上次取到的）；同一原因再失败一次再提示一次（C-M2）", async () => {
    renderRuns();
    await screen.findByTestId("run-row-1");
    expect(toast.error).not.toHaveBeenCalled();
    vi.mocked(UitestApi.folderList).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    const refail = () =>
      act(async () => {
        await queryClient.invalidateQueries({
          queryKey: ["uitest", "folders"],
        });
      });
    await refail();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith("目录列表读取失败：数据库已关闭");
    expect(screen.getByTestId("run-row-1")).toBeTruthy();
    expect(screen.queryByTestId("runs-error")).toBeNull();
    expect(
      within(screen.getByTestId("run-row-1")).getByText("登录流程"),
    ).toBeTruthy();
    await refail();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
  });

  it("空（有筛选）：runs-empty-filtered「没有符合筛选条件的运行记录」+「清除筛选」清掉 URL 筛选、输入框跟着清、还没到点的搜索作废", async () => {
    vi.mocked(UitestApi.runListAll).mockImplementation(async (input) =>
      input.status === undefined && input.search === undefined
        ? PAGE
        : pageOf(0, []),
    );
    const { router } = renderRuns("/module/ai/uitest/runs?status=failed");
    const empty = await screen.findByTestId("runs-empty-filtered");
    expect(empty.textContent).toContain("没有符合筛选条件的运行记录");
    expect(screen.queryByTestId("runs-empty")).toBeNull();
    expect(screen.getByTestId("chip-failed").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      status: "failed",
      offset: 0,
      limit: 50,
    });
    // 输入框里敲了字、防抖还没到点：清筛选要把这个词一并作废
    vi.useFakeTimers();
    fireEvent.change(searchInput(), { target: { value: "登录" } });
    expect(searchInput().value).toBe("登录");
    fireEvent.click(screen.getByTestId("runs-clear-filter"));
    await advance(0);
    expect(searchOf(router)).toBe("");
    expect(searchInput().value).toBe("");
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    // 清筛选之后过了防抖窗口：敲进去的词没有再写回 URL
    await advance(400);
    expect(searchOf(router)).toBe("");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 0,
      limit: 50,
    });
    // 假定时器下 findBy* / waitFor 的轮询走不到——数据已在上一步的推进里落定，直接读 DOM
    expect(screen.getByTestId("run-row-1")).toBeTruthy();
    expect(screen.queryByTestId("runs-empty-filtered")).toBeNull();
  });
});

describe("RunsView 表格（DR36）", () => {
  it("表头八列；行上 data-status；用例名是链接（指向上一次运行的结果页）", async () => {
    renderRuns();
    await screen.findByTestId("run-row-1");
    expect(
      screen.getAllByRole("columnheader").map((th) => th.textContent),
    ).toEqual([
      "状态",
      "用例",
      "触发",
      "失败原因",
      "通过步数",
      "失败步数",
      "耗时",
      "开始时间",
    ]);
    expect(screen.getByTestId("run-row-2").getAttribute("data-status")).toBe(
      "failed",
    );
    const link = screen.getByTestId("run-row-link-2");
    expect(link.getAttribute("href")).toBe("/module/ai/uitest/runs/2");
    expect(link.textContent).toBe("表单校验");
  });

  it("表格八列：状态徽标、用例名与第二行目录名、触发、失败原因、通过 / 失败步数、耗时、开始时间；没有原因显示 —", async () => {
    renderRuns();
    await screen.findByTestId("run-row-1");
    // 失败行：红徽标「失败」、未分组、AI 触发、断言失败（error 挂 title）、2 / 1 步、2.3s
    const failed = screen.getByTestId("run-row-2");
    const failedCells = within(failed).getAllByRole("cell");
    expect(within(failedCells[0]!).getByText("失败").className).toContain(
      "destructive",
    );
    expect(within(failedCells[1]!).getByText("表单校验")).toBeTruthy();
    expect(within(failedCells[1]!).getByText("未分组")).toBeTruthy();
    expect(failedCells[2]!.textContent).toBe("AI");
    expect(failedCells[3]!.textContent).toBe("断言失败");
    expect(failedCells[3]!.getAttribute("title")).toBe("元素未找到：提交按钮");
    expect(failedCells.slice(4, 8).map((cell) => cell.textContent)).toEqual([
      "2",
      "1",
      "2.3s",
      formatDateTime("2026-12-19T09:10:00.000Z"),
    ]);
    // 通过行：绿徽标、第二行是目录名、原因 — 且不带 title、1.5s、开始时间
    const passed = within(screen.getByTestId("run-row-1")).getAllByRole("cell");
    expect(within(passed[0]!).getByText("通过").className).toContain("emerald");
    expect(within(passed[1]!).getByText("登录流程")).toBeTruthy();
    expect(passed[3]!.textContent).toBe("—");
    expect(passed[3]!.getAttribute("title")).toBeNull();
    expect(passed[6]!.textContent).toBe("1.5s");
    expect(passed[7]!.textContent).toBe(formatDateTime(STARTED_AT));
    // 异常行：调度触发、超时；运行中的行没有耗时
    const error = cellTexts(3);
    expect(error.slice(2, 7)).toEqual(["调度", "超时", "0", "0", "-"]);
    expect(cellTexts(4)[6]).toBe("-");
    // 目录已不在列表里（别处删了）：第二行也是「未分组」，不是空白（C-M7）
    const gone = within(screen.getByTestId("run-row-5")).getAllByRole("cell");
    expect(within(gone[1]!).getByText("目录已删的用例")).toBeTruthy();
    expect(within(gone[1]!).getByText("未分组")).toBeTruthy();
  });
});

describe("RunsView 行点击（DR36）", () => {
  it("点行进运行结果页：navigate(路径, { state: { caseId } }) 恰一次", async () => {
    renderRuns();
    await screen.findByTestId("run-row-1");
    fireEvent.click(screen.getByTestId("run-row-2"));
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/runs/2", {
      state: { caseId: 13 },
    });
  });

  it("点行内的用例名链接：链接自己导航（带 state.caseId），不再触发点行的 navigate", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    fireEvent.click(screen.getByTestId("run-row-link-2"));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/2"),
    );
    expect(router.state.location.state).toEqual({ caseId: 13 });
    expect(screen.getByTestId("probe").textContent).toBe(
      "/module/ai/uitest/runs/2",
    );
    expect(navigateMock).not.toHaveBeenCalled();
  });
});

describe("RunsView 统计条（DR35、R-1）", () => {
  it("五格取 counts（全部 = 四态之和）；点「失败」→ runListAll 带 status=failed、页码回 1；点亮的格再点一次回「全部」", async () => {
    const { router } = renderRuns("/module/ai/uitest/runs?page=3");
    await screen.findByTestId("run-row-1");
    expect(
      ["all", "passed", "failed", "error", "running"].map(
        (key) => screen.getByTestId(`chip-${key}`).textContent,
      ),
    ).toEqual(["全部 16", "通过 10", "失败 3", "异常 1", "运行中 2"]);
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByTestId("chip-failed"));
    await waitFor(() => expect(searchOf(router)).toBe("?status=failed"));
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      status: "failed",
      offset: 0,
      limit: 50,
    });
    expect(screen.getByTestId("chip-failed").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "false",
    );
    // 点亮的格再点一次：回「全部」
    fireEvent.click(screen.getByTestId("chip-failed"));
    await waitFor(() => expect(searchOf(router)).toBe(""));
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 0,
      limit: 50,
    });
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("「全部」点亮时再点一次仍是「全部」", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    fireEvent.click(screen.getByTestId("chip-all"));
    expect(searchOf(router)).toBe("");
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});

describe("RunsView 筛选写进 URL（R-22）", () => {
  it("status / trigger / range / page 一律 replace；换筛选页码回 1；时间下界每次取数现算", async () => {
    const { router } = renderRuns("/module/ai/uitest/runs?page=3");
    await screen.findByTestId("run-row-1");
    expect(searchOf(router)).toBe("?page=3");
    expect(screen.getByTestId("runs-page-info").textContent).toBe(
      "第 3 / 3 页 · 共 120 条",
    );
    expect(screen.getByTestId("runs-trigger").textContent).toContain(
      "全部触发方式",
    );
    expect(screen.getByTestId("runs-range").textContent).toContain("全部");
    fireEvent.click(screen.getByTestId("chip-failed"));
    await waitFor(() => expect(searchOf(router)).toBe("?status=failed"));
    expect(router.state.historyAction).toBe("REPLACE");
    await selectOption(screen.getByTestId("runs-trigger"), "调度");
    await waitFor(() =>
      expect(searchOf(router)).toBe("?status=failed&trigger=schedule"),
    );
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      status: "failed",
      triggerType: "schedule",
      offset: 0,
      limit: 50,
    });
    expect(screen.getByTestId("runs-trigger").textContent).toContain("调度");
    await selectOption(screen.getByTestId("runs-range"), "近 7 天");
    await waitFor(() =>
      expect(searchOf(router)).toBe("?status=failed&trigger=schedule&range=7d"),
    );
    const input = vi.mocked(UitestApi.runListAll).mock.lastCall![0];
    expect(input).toMatchObject({
      workspaceId: 7,
      status: "failed",
      triggerType: "schedule",
      offset: 0,
      limit: 50,
    });
    // from 是现算的时间下界：此刻往前 7 天（tolerance 5 秒）
    expect(typeof input.from).toBe("string");
    expect(
      Math.abs(Date.now() - 7 * 86_400_000 - Date.parse(input.from!)),
    ).toBeLessThan(5000);
    expect(screen.getByTestId("runs-range").textContent).toContain("近 7 天");
    expect(screen.getByTestId("runs-range").getAttribute("aria-label")).toBe(
      "时间范围",
    );
    // 翻页也是 replace
    fireEvent.click(screen.getByTestId("runs-next"));
    await waitFor(() =>
      expect(searchOf(router)).toBe(
        "?status=failed&trigger=schedule&range=7d&page=2",
      ),
    );
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("搜索 300 毫秒防抖后写 q（去首尾空格、页码回 1）；输入框保留用户敲的原样", async () => {
    const { router } = renderRuns("/module/ai/uitest/runs?page=2");
    await screen.findByTestId("run-row-1");
    // 切假定时器：此刻只剩防抖在用计时器
    vi.useFakeTimers();
    fireEvent.change(searchInput(), { target: { value: " 登录 " } });
    expect(searchInput().value).toBe(" 登录 ");
    await advance(299);
    expect(searchOf(router)).toBe("?page=2");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 50,
      limit: 50,
    });
    await advance(1);
    expect(searchOf(router)).toBe("?q=%E7%99%BB%E5%BD%95");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "登录",
      offset: 0,
      limit: 50,
    });
    expect(searchInput().value).toBe(" 登录 ");
  });

  it("防抖窗口内继续输入：重新计时，只写回最后的词", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    vi.useFakeTimers();
    fireEvent.change(searchInput(), { target: { value: "登" } });
    await advance(200);
    fireEvent.change(searchInput(), { target: { value: "登录冒烟" } });
    await advance(200);
    expect(searchOf(router)).toBe("");
    await advance(100);
    expect(searchOf(router)).toBe("?q=%E7%99%BB%E5%BD%95%E5%86%92%E7%83%9F");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "登录冒烟",
      offset: 0,
      limit: 50,
    });
  });

  it("防抖到点时以 URL 此刻的参数为底：窗口内点了「失败」格，到点后 status 与 q 同在、runListAll 两者都带（评审修复轮 1）", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    vi.useFakeTimers();
    fireEvent.change(searchInput(), { target: { value: "登录" } });
    // 300 毫秒内换了统计格：URL → ?status=failed（定时器还攥着敲键那一拍的上下文）
    fireEvent.click(screen.getByTestId("chip-failed"));
    await advance(0);
    expect(searchOf(router)).toBe("?status=failed");
    await advance(300);
    // 以陈旧 URL 为底会写成 ?q=登录——status 被冲掉、格子熄灭
    expect(searchOf(router)).toBe("?status=failed&q=%E7%99%BB%E5%BD%95");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      status: "failed",
      search: "登录",
      offset: 0,
      limit: 50,
    });
    expect(screen.getByTestId("chip-failed").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(searchInput().value).toBe("登录");
  });

  it("输入法合成期间不写回：compositionstart 作废未到点的计时器、合成中的输入不排；compositionend 以元素当前值补排，之后再输入就重新计时", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    const callsBefore = vi.mocked(UitestApi.runListAll).mock.calls.length;
    vi.useFakeTimers();
    const input = searchInput();
    // 已有一个到点中的防抖：开始合成就作废它
    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "deng" } });
    fireEvent.change(input, { target: { value: "denglu" } });
    await advance(400);
    expect(input.value).toBe("denglu");
    expect(searchOf(router)).toBe("");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore);
    // 选词上屏仍在合成里：照旧不写
    fireEvent.change(input, { target: { value: "登录" } });
    await advance(400);
    expect(searchOf(router)).toBe("");
    // 合成结束：补排的是此刻元素里的值；之后又输入了别的词——重新计时，只写最后那个
    fireEvent.compositionEnd(input);
    fireEvent.change(input, { target: { value: "登录冒烟" } });
    await advance(299);
    expect(searchOf(router)).toBe("");
    await advance(1);
    expect(searchOf(router)).toBe("?q=%E7%99%BB%E5%BD%95%E5%86%92%E7%83%9F");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "登录冒烟",
      offset: 0,
      limit: 50,
    });
  });

  it("输入法「原样提交」：compositionend 之后的 input 值没变、React 不发 onChange——compositionend 自己补排，到点照样写回（评审修复轮 2）", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    const callsBefore = vi.mocked(UitestApi.runListAll).mock.calls.length;
    vi.useFakeTimers();
    const input = searchInput();
    // 中文输入法开着打英文字母后原样上屏：合成中最后一次 input 的值与提交后相同
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "login" } });
    fireEvent.compositionEnd(input);
    // Chromium 次序里 compositionend 之后的最后一个 input：值不变 → React 的
    // ChangeEventPlugin 不触发 onChange（fireEvent.input 不改值，绕不过值跟踪）
    fireEvent.input(input);
    expect(input.value).toBe("login");
    await advance(299);
    expect(searchOf(router)).toBe("");
    await advance(1);
    expect(searchOf(router)).toBe("?q=login");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore + 1);
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "login",
      offset: 0,
      limit: 50,
    });
    // 再过一个窗口也没有第二次写入
    await advance(400);
    expect(searchOf(router)).toBe("?q=login");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore + 1);
  });

  it("最后一个 input 在 compositionend 之前（Firefox 次序）：上屏的词同样在 compositionend 后 300 毫秒写回，且只写一次", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    const callsBefore = vi.mocked(UitestApi.runListAll).mock.calls.length;
    vi.useFakeTimers();
    const input = searchInput();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "denglu" } });
    fireEvent.change(input, { target: { value: "hanzi" } });
    await advance(400);
    expect(searchOf(router)).toBe("");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore);
    fireEvent.compositionEnd(input);
    await advance(300);
    expect(searchOf(router)).toBe("?q=hanzi");
    await advance(400);
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore + 1);
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "hanzi",
      offset: 0,
      limit: 50,
    });
  });

  it("合成中 URL 的 q 外来地变了：输入框跟着变、合成标记一并清掉——浏览器因此不再打 compositionend，之后的输入照常排", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    vi.useFakeTimers();
    const input = searchInput();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "deng" } });
    // 后退 / 深链接：输入框被外来 q 改写，合成被浏览器悄悄掐掉（没有 compositionend）
    await act(async () => {
      await router.navigate("/module/ai/uitest/runs?q=%E5%AF%BC%E5%87%BA");
    });
    expect(input.value).toBe("导出");
    fireEvent.change(input, { target: { value: "x" } });
    await advance(300);
    expect(searchOf(router)).toBe("?q=x");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "x",
      offset: 0,
      limit: 50,
    });
  });

  it("合成没等到 compositionend 输入框就失焦（兜底，DR 批4 修复波——与用例页 useSearchInput 的 C1-7 对称）：失焦那一刻清掉合成标记、以输入框此刻的值补排，到点写回；之后的输入照常排", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    const callsBefore = vi.mocked(UitestApi.runListAll).mock.calls.length;
    vi.useFakeTimers();
    const input = searchInput();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "ni" } });
    await advance(400);
    // 合成里：不排，过了窗口也不写
    expect(searchOf(router)).toBe("");
    // 窗口失焦 / 切页之类没把合成收尾：失焦兜底
    fireEvent.blur(input);
    await advance(299);
    expect(searchOf(router)).toBe("");
    await advance(1);
    expect(searchOf(router)).toBe("?q=ni");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore + 1);
    // 标记已清：之后的输入照常排（不必等一个永远不会来的 compositionend）
    fireEvent.change(input, { target: { value: "你好" } });
    await advance(300);
    expect(searchOf(router)).toBe("?q=%E4%BD%A0%E5%A5%BD");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(callsBefore + 2);
  });

  it("不在合成中时失焦不做事：不打断到点中的防抖（击键 150 毫秒后才失焦，仍在 300 毫秒处写回——若被重排要到 450；修复波尾声 T4）、不额外排", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    vi.useFakeTimers();
    const input = searchInput();
    fireEvent.change(input, { target: { value: "ab" } });
    await advance(150);
    fireEvent.blur(input);
    await advance(149);
    // 第 299 毫秒：还没到点
    expect(searchOf(router)).toBe("");
    await advance(1);
    // 第 300 毫秒：写了——失焦没有把计时器重新起算（重排的话这一拍还是空的）
    expect(searchOf(router)).toBe("?q=ab");
    await advance(400);
    expect(searchOf(router)).toBe("?q=ab");
  });

  it("URL 的 q 外来地变了（后退、深链接）：输入框跟着变；落地带 q 时输入框初值就是它", async () => {
    const { router } = renderRuns(
      "/module/ai/uitest/runs?q=%E8%A1%A8%E5%8D%95",
    );
    await screen.findByTestId("run-row-1");
    expect(searchInput().value).toBe("表单");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "表单",
      offset: 0,
      limit: 50,
    });
    await act(async () => {
      await router.navigate("/module/ai/uitest/runs?q=%E5%AF%BC%E5%87%BA");
    });
    expect(searchInput().value).toBe("导出");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      search: "导出",
      offset: 0,
      limit: 50,
    });
  });

  it("卸载时清掉还没到点的防抖：卸载后不再写 URL", async () => {
    const { router, unmount } = renderRuns();
    await screen.findByTestId("run-row-1");
    vi.useFakeTimers();
    fireEvent.change(searchInput(), { target: { value: "登录" } });
    unmount();
    await advance(400);
    expect(searchOf(router)).toBe("");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
  });
});

describe("RunsView 分页（DR36）", () => {
  it("共 120 条 → 3 页；下一页 / 上一页改 page；首尾页按钮禁用；runListAll 的 offset 随页变", async () => {
    const { router } = renderRuns();
    await screen.findByTestId("run-row-1");
    const info = () => screen.getByTestId("runs-page-info").textContent;
    const prev = () => screen.getByTestId("runs-prev") as HTMLButtonElement;
    const next = () => screen.getByTestId("runs-next") as HTMLButtonElement;
    expect(info()).toBe("第 1 / 3 页 · 共 120 条");
    expect(prev().disabled).toBe(true);
    expect(next().disabled).toBe(false);
    fireEvent.click(next());
    await waitFor(() => expect(searchOf(router)).toBe("?page=2"));
    expect(info()).toBe("第 2 / 3 页 · 共 120 条");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 50,
      limit: 50,
    });
    expect(prev().disabled).toBe(false);
    fireEvent.click(next());
    await waitFor(() => expect(searchOf(router)).toBe("?page=3"));
    expect(info()).toBe("第 3 / 3 页 · 共 120 条");
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 100,
      limit: 50,
    });
    expect(next().disabled).toBe(true);
    // 最后一页上点「下一页」是禁用的：页码不动
    fireEvent.click(next());
    expect(searchOf(router)).toBe("?page=3");
    fireEvent.click(prev());
    await waitFor(() => expect(searchOf(router)).toBe("?page=2"));
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 50,
      limit: 50,
    });
  });
});

describe("RunsView 回到最后一页（R-23；Review Focus 5）", () => {
  it("清理之后当前页空了：第 3 页上失效重取拿到 total 60, rows [] → URL 的 page 变成 2 并重取", async () => {
    let page = pageOf(200, ROWS);
    vi.mocked(UitestApi.runListAll).mockImplementation(async () => page);
    const { router } = renderRuns("/module/ai/uitest/runs?page=3");
    await screen.findByTestId("run-row-1");
    expect(screen.getByTestId("runs-page-info").textContent).toBe(
      "第 3 / 4 页 · 共 200 条",
    );
    // 清理把总条数从 200 降到 60：第 3 页已经不存在
    page = pageOf(60, []);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] });
    });
    await waitFor(() => expect(searchOf(router)).toBe("?page=2"));
    expect(router.state.historyAction).toBe("REPLACE");
    // 并以第 2 页重取
    await waitFor(() =>
      expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
        workspaceId: 7,
        offset: 50,
        limit: 50,
      }),
    );
  });

  it("清理把记录全删光：回到第 1 页（URL 里不留空页号），落空态", async () => {
    let page = pageOf(120, ROWS);
    vi.mocked(UitestApi.runListAll).mockImplementation(async () => page);
    const { router } = renderRuns("/module/ai/uitest/runs?page=2");
    await screen.findByTestId("run-row-1");
    page = pageOf(0, []);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] });
    });
    await waitFor(() => expect(searchOf(router)).toBe(""));
    await waitFor(() =>
      expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
        workspaceId: 7,
        offset: 0,
        limit: 50,
      }),
    );
    expect(await screen.findByTestId("runs-empty")).toBeTruthy();
  });

  it("回退期间不闪空态：回退后的新页以空的那页为占位，重取未落定时显示读取态，不出 runs-empty / runs-empty-filtered", async () => {
    // 第 2 页的重取攥在手里
    const secondPage = deferred<UitestRunListPage>();
    let page = pageOf(200, ROWS);
    vi.mocked(UitestApi.runListAll).mockImplementation(async (input) =>
      input.offset === 50 ? secondPage.promise : page,
    );
    const { router } = renderRuns("/module/ai/uitest/runs?page=3");
    await screen.findByTestId("run-row-1");
    page = pageOf(60, []);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] });
    });
    await waitFor(() => expect(searchOf(router)).toBe("?page=2"));
    await act(async () => {});
    // 此刻占位的是第 3 页那份空数据：读取态，不是空态
    expect(screen.getByTestId("runs-loading").textContent).toContain(
      "正在读取运行记录…",
    );
    expect(screen.queryByTestId("runs-empty")).toBeNull();
    expect(screen.queryByTestId("runs-empty-filtered")).toBeNull();
    expect(screen.queryByTestId("run-row-1")).toBeNull();
    await act(async () => {
      secondPage.resolve(pageOf(60, ROWS));
    });
    expect(await screen.findByTestId("run-row-1")).toBeTruthy();
    expect(screen.getByTestId("runs-page-info").textContent).toBe(
      "第 2 / 2 页 · 共 60 条",
    );
  });

  it("有行的页不回退：页码在总页数内、行不为空时 URL 不动", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValue(pageOf(3, ROWS));
    const { router } = renderRuns("/module/ai/uitest/runs?status=failed");
    await screen.findByTestId("run-row-1");
    expect(searchOf(router)).toBe("?status=failed");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
  });

  it("页码在范围内但这一页为空：不回退，URL 不动，落「没有符合筛选条件的运行记录」", async () => {
    vi.mocked(UitestApi.runListAll).mockResolvedValue(pageOf(60, []));
    const { router } = renderRuns(
      "/module/ai/uitest/runs?status=failed&page=2",
    );
    expect(await screen.findByTestId("runs-empty-filtered")).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    expect(searchOf(router)).toBe("?status=failed&page=2");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      status: "failed",
      offset: 50,
      limit: 50,
    });
  });
});

describe("RunsView 查询键（R-24、DR78）", () => {
  it("查询键里没有算出来的时间下界：停在「今天」上连续渲染不会重复取数", async () => {
    const { router } = renderRuns("/module/ai/uitest/runs?range=today");
    await screen.findByTestId("run-row-1");
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      from: expect.any(String),
      offset: 0,
      limit: 50,
    });
    // 连续两次渲染（输入框文字变、URL 没变）
    vi.useFakeTimers();
    fireEvent.change(searchInput(), { target: { value: "a" } });
    fireEvent.change(searchInput(), { target: { value: "ab" } });
    expect(UitestApi.runListAll).toHaveBeenCalledTimes(1);
    const keys = queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey);
    expect(keys).toContainEqual([
      "uitest",
      "runs",
      "list",
      7,
      "all",
      null,
      "today",
      "",
      1,
    ]);
    expect(JSON.stringify(keys)).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/);
    expect(searchOf(router)).toBe("?range=today");
  });
});

describe("RunsView 清理旧记录入口（DR37）", () => {
  it('「清理旧记录…」打开对话框；真删成功后页面失效 ["uitest","runs"]（列表重取）、预览 ["uitest","prunePreview"]（键不在 runs 下，不单列的话 staleTime 内重开对话框还是删前那份预览）与被清掉的运行在缓存里的详情 / 诊断 / 截图（B2-M4 / R-b1）', async () => {
    renderRuns();
    await screen.findByTestId("run-row-1");
    expect(screen.getByTestId("runs-prune").textContent).toContain(
      "清理旧记录…",
    );
    expect(UitestApi.runPrune).not.toHaveBeenCalled();
    vi.mocked(UitestApi.runPrune).mockResolvedValue({ count: 3, bytes: 4096 });
    fireEvent.click(screen.getByTestId("runs-prune"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("清理旧记录")).toBeTruthy();
    expect(UitestApi.runPrune).toHaveBeenCalledTimes(1);
    expect(UitestApi.runPrune).toHaveBeenCalledWith({
      workspaceId: 7,
      beforeDays: 30,
      dryRun: true,
    });
    await within(dialog).findByText("将删除 3 条运行记录，释放约 4.0 KB");
    const before = vi.mocked(UitestApi.runListAll).mock.calls.length;
    fireEvent.click(screen.getByTestId("prune-confirm"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 真删恰一次（失效 ["uitest","prunePreview"] 会顺带刷新还挂着的预览查询——那之后
    // 还会有 dryRun: true 的调用，所以不按「最后一次调用」断言）
    const realDeletes = vi
      .mocked(UitestApi.runPrune)
      .mock.calls.filter(([input]) => input.dryRun === false);
    expect(realDeletes).toEqual([
      [{ workspaceId: 7, beforeDays: 30, dryRun: false }],
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      "已删除 3 条运行记录，释放约 4.0 KB",
    );
    // 真删之后失效：运行列表、对话框的预览、用例列表与运行统计（主进程重算了最近
    // 结果，R-8），以及被清掉的运行在缓存里的详情 / trace / 截图——不失效的话 30 秒
    // 内经历史回到那一页会看到整页幽灵页，而不是「这次运行不存在或已被清理」
    // （DR 批2 终审修复 B2-M4）
    const invalidated = invalidateSpy.mock.calls.map(
      ([filters]) => filters?.queryKey,
    );
    expect(invalidated).toEqual(
      expect.arrayContaining([
        ["uitest", "runs"],
        ["uitest", "prunePreview"],
        ["uitest", "cases"],
        ["uitest", "runStats"],
        ["uitest", "run"],
        ["uitest", "trace"],
        ["uitest", "screenshot"],
      ]),
    );
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runListAll).mock.calls.length).toBe(
        before + 1,
      ),
    );
    expect(UitestApi.runListAll).toHaveBeenLastCalledWith({
      workspaceId: 7,
      offset: 0,
      limit: 50,
    });
  });

  it("「清理旧记录…」对话框点「取消」关框后焦点回到入口按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90：没有触发器的对话框经 useReturnFocus 记打开那一拍聚焦的元素）；没有真删", async () => {
    vi.mocked(UitestApi.runPrune).mockResolvedValue({ count: 3, bytes: 4096 });
    renderRuns();
    await screen.findByTestId("run-row-1");
    const entry = pruneButton();
    act(() => {
      entry.focus();
    });
    fireEvent.click(entry);
    await cancelDialogExpectFocusBack(entry);
    expect(
      vi
        .mocked(UitestApi.runPrune)
        .mock.calls.filter(([input]) => input.dryRun === false),
    ).toEqual([]);
  });
});
