// @vitest-environment jsdom
/**
 * CaseListView 新用例页回归（DR 批1 Task 13，规格 2026-12-19 DR14–DR21、DR24、
 * DR27、DR28）：
 * - 表格：列按 DR16；名称格第二行是标签徽标（停用的行名称变灰并带「已停用」
 *   徽标）；「最近结果」格是 StatusPill（通过绿 / 失败红 / 未运行灰），正在
 *   运行的行在它旁边转圈、最近结果仍是上一次的结果；两格可点进最近一次运行的
 *   结果页（DR20，DR 批2 Task 9——转圈的「运行中」不可点）；近 10 次来自
 *   caseRunStats 的 statuses——不再逐行 runList
 * - 行尾「运行」每行一个，runCase 显式 observe:false（R18 省流），跑完提示
 *   沿用 list.toastRunDone
 * - 行菜单（DR18）：停用 / 启用 → caseUpdate(id, { enabled })；删除 → 确认框
 *   （list.deleteTitle / list.deleteBody）→ caseDelete(id) → 提示「用例已删除」；
 *   打开；复制一份；移动到…（caseSetFolder）；优先级…（caseSetPriority）
 * - 四态：加载（出加载文案不出空态）/ 出错（任一查询失败即出错态——运行统计
 *   失败也不吞成空集）/ 空态（DR27：新建用例 + 去新建任务 + 刷新）/ 列表
 * - 统计条按目录范围内的全部行算、运行中为 0 不显示；搜索即过滤，筛选或
 *   搜索变化后清空已选（按复选框状态断言——批量条是 Task 14 的产物）；排序
 *   切换升降序并带 aria-sort、空值恒在最后；统计条点击；目录范围含子目录、
 *   选中目录已不存在时回到「全部用例」；行点击进详情，团队只读行也能点进去
 * - 「新建用例 ▾」（DR24）：空白用例的目录取目录树当前选中的目录；复制用例
 *   的源下拉列的是未过滤的全量行
 * - DR 批1 终审修复：表头粘住配分离边框模型的类名契约；DR28 的查询次数
 *   （201 行三个列表查询各 1 次）；「仅团队只读」「仅私有」互斥；目录树收起
 *   时的范围标签
 * - DR 批4 Task 9（裁定 B4-22 / 台账 P3-90）：对话框关框后还焦点——经行菜单
 *   打开的回到那一行的「⋯」触发器，经工具条「新建用例 ▾」菜单项打开的回到下拉
 *   的触发器，从空态按钮打开的回到那个按钮
 * - DR 批4 Task 12（规格 DR2，裁定 B4-29 至 B4-32；台账 P3-92 / P3-79 / P3-80 /
 *   P3-82 / P3-86 (6)）：目录范围、统计条、搜索、四个筛选条件、排序写进地址的七个
 *   键，一律 replace；带着地址进来与点出来是同一个视图；第三次点表头回缺省；清除
 *   筛选只清筛选；已选不进地址；输入法合成期间地址不动；地址里写着已不存在的目录
 *   时不出空态、地址改干净
 * - DR 批4 Task 14（裁定 B4-36 至 B4-38；台账 P3-81 / P3-90 (b) / P3-86 (1)）：用例名是
 *   进详情页的链接（键盘可达，点名称只导航一次）；行内「运行」换共用的 launcher
 *   （hooks/use-run-launcher）——在途不是原生禁用、焦点不丢、连点只发起一次，失败
 *   结局弹错误级别；勾着的标签不在选项里时按钮带选中数、下拉里有可取消的那一项
 * mock：UitestApi / WorkspaceApi / ServerApi.listConnections / sonner；
 * useNavigate 部分替身（useSearchParams / useLocation / useNavigationType 是真的；
 * 要真导航的用例另用数据路由器装配 renderListWithRouter——Link 走 router 包自己的
 * useNavigate，不受替身影响）；
 * 真实 i18n（zh-CN）据文案断言；真实 QueryClient 上 spyOn invalidateQueries 断言
 * 失效的键；仓库未装 jest-dom，断言直读 DOM。
 * Radix 交互桩、selectOption、openRowMenu 等共用件见 case-table-test-utils。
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
  MemoryRouter,
  RouterProvider,
  useLocation,
  useNavigationType,
} from "react-router-dom";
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
  UitestCaseRow,
  UitestCaseRunStats,
  UitestRunStatus,
  UitestRunSummary,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import { toast } from "sonner";
import {
  ISO,
  deferred,
  folder,
  installRadixStubs,
  openRowMenu,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseList: vi.fn(),
    caseCreate: vi.fn(),
    caseUpdate: vi.fn(),
    caseDelete: vi.fn(),
    caseGet: vi.fn(),
    runCase: vi.fn(),
    runGet: vi.fn(),
    casePublishToTeam: vi.fn(),
    casePullFromTeam: vi.fn(),
    caseSyncFromTeam: vi.fn(),
    credentialList: vi.fn(),
    folderList: vi.fn(),
    folderCreate: vi.fn(),
    folderRename: vi.fn(),
    folderDelete: vi.fn(),
    caseRunStats: vi.fn(),
    caseSetFolder: vi.fn(),
    caseSetPriority: vi.fn(),
    caseSetEnabled: vi.fn(),
    caseDuplicate: vi.fn(),
    runMany: vi.fn(),
    runManyCancel: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock(
  "../../src-react/domains/ai/server/api/server.api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/server/api/server.api")
      >();
    return {
      ...actual,
      default: { ...actual.default, listConnections: vi.fn() },
    };
  },
);

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import ServerApi from "../../src-react/domains/ai/server/api/server.api";
import CaseListView from "../../src-react/domains/ai/uitest/views/CaseListView";

// Radix Dialog / Select / DropdownMenu 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

function caseRow(
  p: Partial<UitestCaseRow> & Pick<UitestCaseRow, "id" | "name">,
): UitestCaseRow {
  return {
    userId: 1,
    workspaceId: 7,
    description: null,
    baseUrl: null,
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
    ...p,
  };
}

/** 缺省三行：1 通过（带标签「冒烟」）、2 失败、3 从未运行 */
const CASES: UitestCaseRow[] = [
  caseRow({
    id: 1,
    name: "登录冒烟",
    baseUrl: "https://a.test",
    tagsJson: '["冒烟"]',
    lastRunStatus: "passed",
    lastRunId: 11,
  }),
  caseRow({
    id: 2,
    name: "表单校验",
    baseUrl: "https://b.test",
    lastRunStatus: "failed",
    lastRunId: 12,
  }),
  caseRow({ id: 3, name: "新录制用例", baseUrl: "https://c.test" }),
];

/** 缺省的运行统计：三行都没有跑完过的运行、没有在跑的 */
const NO_RUN_STATS: UitestCaseRunStats = {
  stats: CASES.map((row) => ({
    caseId: row.id,
    statuses: [],
    lastDurationMs: null,
    flaky: false,
  })),
  runningCaseIds: [],
};

/** 给定几行的近 10 次状态（新到旧），其余照旧为空 */
function statsOf(
  statuses: Record<number, UitestRunStatus[]>,
  runningCaseIds: number[] = [],
): UitestCaseRunStats {
  return {
    stats: NO_RUN_STATS.stats.map((stat) => ({
      ...stat,
      statuses: statuses[stat.caseId] ?? [],
    })),
    runningCaseIds,
  };
}

let queryClient: QueryClient;
let invalidateSpy: MockInstance<QueryClient["invalidateQueries"]>;

/** 用例页的地址（DR 批4 Task 12 起视图状态在它的查询参数上） */
const CASES_PATH = "/module/ai/uitest/cases";

/** 把查询串写成地址里的样子（百分号编码）：既是初始地址，也是探针文本的期望 */
function encodedSearch(search: string): string {
  return `?${new URLSearchParams(search).toString()}`;
}

/** 位置探针：pathname + search，外加本次导航的类型（PUSH / REPLACE / POP）。
 *  MemoryRouter 下拿不到 router.state.historyAction，replace 用 useNavigationType
 *  断言（react-router 7.18.3 的 MemoryRouter 把 state.action 交给它） */
function LocationProbe() {
  const { pathname, search } = useLocation();
  const action = useNavigationType();
  return (
    <>
      <div data-testid="location-probe">{`${pathname}${search}`}</div>
      <div data-testid="action-probe">{action}</div>
    </>
  );
}

/** 探针文本里的查询串（? 起的那一段；没有就是空串） */
function locationSearch(): string {
  const text = screen.getByTestId("location-probe").textContent ?? "";
  const index = text.indexOf("?");
  return index === -1 ? "" : text.slice(index);
}

/** 地址上的参数（解码后的） */
function locationParams(): URLSearchParams {
  return new URLSearchParams(locationSearch());
}

function renderList(entry: string = CASES_PATH) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <CaseListView />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(ServerApi.listConnections)
    .mockReset()
    .mockResolvedValue({ activeConnId: null, connections: [] });
  vi.mocked(UitestApi.caseList).mockReset().mockResolvedValue(CASES);
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.caseRunStats).mockReset().mockResolvedValue(NO_RUN_STATS);
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset();
  vi.mocked(UitestApi.caseSetFolder).mockReset();
  vi.mocked(UitestApi.caseSetPriority).mockReset();
  vi.mocked(UitestApi.caseDuplicate).mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  navigateMock.mockReset();
});

afterEach(() => {
  cleanup();
  invalidateSpy.mockRestore();
});

// —— 查询助手 ——

/** 表格里的行 id，按 DOM 顺序（= 当前排序） */
function rowIds(): number[] {
  return screen
    .getAllByTestId(/^case-row-\d+$/)
    .map((row) =>
      Number(row.getAttribute("data-testid")!.slice("case-row-".length)),
    );
}

/** 某一行里各格的文字，按列序（DR16） */
function cellTexts(rowId: number): Array<string | null> {
  return within(screen.getByTestId(`case-row-${rowId}`))
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

/** 某一行的「最近运行」时间格（data-testid="last-run-<id>"） */
function lastRunCell(rowId: number): HTMLElement {
  return screen.getByTestId(`last-run-${rowId}`);
}

/** 工具条的搜索框 */
function searchInput(): HTMLInputElement {
  return screen.getByPlaceholderText(
    "搜索名称、入口地址、标签、描述",
  ) as HTMLInputElement;
}

/** 复选框的状态（Radix Checkbox 的 data-state） */
function checkboxState(testId: string): string | null {
  return screen.getByTestId(testId).getAttribute("data-state");
}

/** 打开工具条的「新建用例 ▾」 */
async function openCreateMenu(): Promise<void> {
  fireEvent.pointerDown(screen.getByRole("button", { name: "新建用例" }), {
    button: 0,
  });
  await screen.findByRole("menu");
}

/** 对话框里的「确定」按钮 */
function confirmButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "确定" }) as HTMLButtonElement;
}

/** 「优先级…」对话框里的优先级下拉（对话框标题也叫「优先级」，按对话框内的
 *  combobox 认） */
function priorityTrigger(): HTMLElement {
  return within(screen.getByRole("dialog")).getByRole("combobox");
}

/** 「刷新」按钮里的图标 class（svg 的 className 是 SVGAnimatedString——经
 *  class 属性断言） */
function refreshIconClass(): string {
  return (
    screen
      .getByRole("button", { name: "刷新" })
      .querySelector("svg")
      ?.getAttribute("class") ?? ""
  );
}

describe("CaseListView 表格行（DR16 / DR19 / DR20 / DR28）", () => {
  it("行渲染：名称 / 标签（标签徽标在名称格的第二行）", async () => {
    renderList();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(
      within(screen.getByTestId("case-row-1")).getByText("冒烟"),
    ).toBeTruthy();
    expect(screen.getByText("表单校验")).toBeTruthy();
    expect(screen.getByText("新录制用例")).toBeTruthy();
  });

  it("最近结果格：passed 绿 / failed 红 / 未运行 灰", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    expect(
      within(screen.getByTestId("last-result-1")).getByText("通过").className,
    ).toContain("emerald");
    expect(
      within(screen.getByTestId("last-result-2")).getByText("失败").className,
    ).toContain("destructive");
    expect(
      within(screen.getByTestId("last-result-3")).getByText("未运行").className,
    ).toContain("bg-secondary");
  });

  // DR20（DR 批2 Task 9）：「最近结果」与「最近运行」两格可点，打开最近一次
  // 运行的结果页（/module/ai/uitest/runs/<lastRunId>），来路带上用例 id——
  // 那次运行已被清理时结果页靠它给「打开用例」
  it("DR20：「最近结果」可点——点它进运行结果页，不触发进详情", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("last-result-link-2"));
    // 恰一次导航：进的是运行结果页（压栈），不是用例详情
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/runs/12", {
      state: { caseId: 2 },
    });
  });

  it("DR20：「最近运行」的时间也可点进同一次运行；从未跑过的行两格里没有可点元素", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 可访问名：时间串自己不说明是什么（B2-M6）——按钮带 aria-label
    const lastRun = screen.getByTestId("last-run-link-1");
    expect(lastRun.getAttribute("aria-label")).toBe("查看最近一次运行的结果");
    expect(lastRun.className).toContain("focus-visible:ring-primary");
    // 「最近结果」那格的按钮：名字仍是徽标文字（通过 / 失败），同样有键盘焦点环
    const lastResult = screen.getByTestId("last-result-link-2");
    expect(lastResult.getAttribute("aria-label")).toBeNull();
    expect(lastResult.className).toContain("focus-visible:ring-primary");
    fireEvent.click(lastRun);
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/runs/11", {
      state: { caseId: 1 },
    });
    // 从未跑过的行（lastRunId 为空）：两格照旧只显示徽标 /「-」，没有链接
    expect(
      within(screen.getByTestId("last-result-3")).queryByRole("button"),
    ).toBeNull();
    expect(within(lastRunCell(3)).queryByRole("button")).toBeNull();
    expect(within(lastRunCell(3)).queryByRole("link")).toBeNull();
    expect(screen.queryByTestId("last-result-link-3")).toBeNull();
    expect(screen.queryByTestId("last-run-link-3")).toBeNull();
    expect(lastRunCell(3).textContent).toBe("-");
  });

  it("DR20：正在运行的行——转圈的「运行中」不在「最近结果」的链接里；点链接进的是上一次跑完的那次运行", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        lastRunStatus: "failed",
        lastRunId: 12,
      }),
    ]);
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["failed"] }, [1]),
    );
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.getByTestId("last-result-1").textContent).toContain("运行中");
    const link = screen.getByTestId("last-result-link-1");
    expect(within(link).getByText("失败")).toBeTruthy();
    // 进行中的那次运行还没写进 lastRunId：转圈徽标保持不可点
    expect(within(link).queryByText("运行中")).toBeNull();
    fireEvent.click(link);
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/runs/12", {
      state: { caseId: 1 },
    });
  });

  it("列：名称 / 目录 / 优先级 / 步骤数 / 最近结果 / 近 10 次 / 耗时 / 最近运行；没有值的格是「-」", async () => {
    const lastRunAt = "2026-12-19T08:05:00.000Z";
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        folderId: 1,
        priority: 1,
        stepsJson: '[{"kind":"goto","url":"/a"},{"kind":"goto","url":"/b"}]',
        lastRunStatus: "passed",
        lastRunAt,
      }),
      // 目录指向一个已不存在的目录：落到「未分组」
      caseRow({ id: 2, name: "表单校验", folderId: 99 }),
    ]);
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue({
      stats: [
        { caseId: 1, statuses: ["passed"], lastDurationMs: 1200, flaky: false },
        { caseId: 2, statuses: [], lastDurationMs: null, flaky: false },
      ],
      runningCaseIds: [],
    });
    renderList();
    await screen.findByText("登录冒烟");
    expect(cellTexts(1)).toEqual([
      "",
      "登录冒烟",
      "登录",
      "P1",
      "2 步",
      "通过",
      "",
      "1.2s",
      formatDateTime(lastRunAt),
      "",
    ]);
    expect(cellTexts(2)).toEqual([
      "",
      "表单校验",
      "未分组",
      "-",
      "0 步",
      "未运行",
      "",
      "-",
      "-",
      "",
    ]);
  });

  it("行尾「运行」与「⋯」：每行各一个（aria-label 运行 / 更多操作）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.getAllByRole("button", { name: "运行" })).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "更多操作" })).toHaveLength(3);
  });

  it("表头粘住配分离边框模型：行分隔线挂在单元格上——表 border-separate，tr 的边框关掉，th / td 带 border-b，末行 td 不带（类名契约，视觉效果待目视）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    const table = screen.getByRole("table");
    expect(table.classList.contains("border-separate")).toBe(true);
    expect(table.classList.contains("border-spacing-0")).toBe(true);
    const head = table.querySelector("thead")!;
    // 表头：tr 的边框关掉、边框挪到 th（颜色照基件的表头色）
    const headRow = head.querySelector("tr")!;
    expect(headRow.classList.contains("border-b")).toBe(false);
    expect(headRow.classList.contains("border-b-0")).toBe(true);
    expect(head.className).toContain("[&_th]:border-b");
    expect(head.className).toContain("[&_th]:border-primary/10");
    // 表体：每行的边框挪到 td；末行的 td 不带下边框（:last-child 限定类在每行
    // 上，运行时只有最后一行命中）
    const rows = screen.getAllByTestId(/^case-row-\d+$/);
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.classList.contains("border-b")).toBe(false);
      expect(row.className).toContain("[&_td]:border-b");
      expect(row.className).toContain("[&_td]:border-primary/8");
    }
    expect(rows.at(-1)!.className).toContain("[&:last-child_td]:border-b-0");
  });

  it("行内重放 runCase 显式 observe:false；跑完提示沿用 list.toastRunDone，失效用例列表与运行统计，不进详情", async () => {
    vi.mocked(UitestApi.runCase).mockResolvedValue({
      id: 99,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    renderList();
    const buttons = await screen.findAllByRole("button", { name: "运行" });
    fireEvent.click(buttons[0]!);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledWith(1, {
        observe: false,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("重放完成：通过"),
    );
    // 最近结果在用例行上、近 N 次在运行统计里：两个查询一起失效
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runStats"],
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("行内重放失败：toast 带原因（list.actionFailed），不弹「重放完成」；「运行」按钮恢复可用，不进详情", async () => {
    vi.mocked(UitestApi.runCase).mockRejectedValue(new Error("浏览器启动失败"));
    renderList();
    const buttons = await screen.findAllByRole("button", {
      name: "运行",
    });
    fireEvent.click(buttons[0]!);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("操作失败：浏览器启动失败"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    // 行内「运行」在途用 aria-disabled 而不是原生 disabled（DR 批4 修复波 C1-2：
    // 原先断 .disabled 恒成立）
    await waitFor(() =>
      expect(buttons[0]!.hasAttribute("aria-disabled")).toBe(false),
    );
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("行操作格在菜单开着时保持露出：容器带 has-[[data-state=open]]:opacity-100（键盘开菜单后焦点在 Portal 的菜单项上，focus-within 不成立；类名契约，视觉效果待目视）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    const trigger = within(screen.getByTestId("case-row-1")).getByRole(
      "button",
      { name: "更多操作" },
    );
    expect(trigger.parentElement?.className).toContain(
      "has-[[data-state=open]]:opacity-100",
    );
  });

  it("标签徽标与搜索 / 标签筛选同一批标签：去首尾空格、去重——重复与带空格的标签只出一个徽标", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        tagsJson: '["冒烟", " 冒烟 ", "核心"]',
      }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    const row = within(screen.getByTestId("case-row-1"));
    expect(row.getAllByText("冒烟")).toHaveLength(1);
    expect(row.getAllByText("核心")).toHaveLength(1);
  });
});

describe("CaseListView 行菜单（DR18）", () => {
  it("停用：菜单「停用」→ caseUpdate(id, { enabled: false }) 并失效用例列表", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ id: 1, name: "登录冒烟", enabled: false }),
    );
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    await waitFor(() =>
      expect(UitestApi.caseUpdate).toHaveBeenCalledWith(1, { enabled: false }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("已停用的行：名称变灰并带「已停用」徽标；菜单里是「启用」→ caseUpdate(id, { enabled: true })", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", enabled: false }),
    ]);
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(
      caseRow({ id: 1, name: "登录冒烟" }),
    );
    renderList();
    await screen.findByText("登录冒烟");
    const row = screen.getByTestId("case-row-1");
    expect(within(row).getByText("已停用")).toBeTruthy();
    expect(within(row).getByText("登录冒烟").className).toContain(
      "text-muted-foreground",
    );
    openRowMenu(1);
    expect(screen.queryByRole("menuitem", { name: "停用" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "启用" }));
    await waitFor(() =>
      expect(UitestApi.caseUpdate).toHaveBeenCalledWith(1, { enabled: true }),
    );
  });

  it("删除：菜单「删除用例」→ 确认框（标题与后果写明用例名）→ caseDelete(id) → 提示「用例已删除」，失效用例列表与运行列表（删用例级联删运行行；C-M3 / R-b3）", async () => {
    vi.mocked(UitestApi.caseDelete).mockResolvedValue(1);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("删除用例");
    expect(dialog.textContent).toContain(
      "确定删除用例「登录冒烟」？其全部运行历史将一并删除",
    );
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await waitFor(() => expect(UitestApi.caseDelete).toHaveBeenCalledWith(1));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("用例已删除"),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    // 运行列表行的 caseName / folderId 是 JOIN 用例行的当前值，删用例还级联删它的
    // 运行行：不失效 ["uitest","runs","list"] 的话 30 秒 staleTime 内切到「运行」
    // 标签还是 fresh、不重取，已删用例的行还留着
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "list"],
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("删除：确认框点「取消」不调 caseDelete", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
  });

  it("删除确认框点「取消」后焦点回到这一行的「⋯」触发器（DR 批3 Task 10，裁定 B3-16 / 台账 P3-90：经菜单打开的确认框把触发器显式传回去——菜单项选中那一刻聚焦的是即将卸载的菜单项，缺省还不到）。真实 Radix 菜单与对话框跑，不走替身", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 菜单开着时 Radix 给菜单外的一切加 aria-hidden，getByRole 找不到触发器——
    // 先拿到它再开菜单
    const trigger = within(screen.getByTestId("case-row-1")).getByRole(
      "button",
      { name: "更多操作" },
    );
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    // 框开着时焦点在框里（菜单关下时想还给触发器，被对话框的焦点陷阱拦回）
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    // 关框后回到「⋯」触发器（Radix 在 setTimeout(0) 里派发关闭事件，等一拍）
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("打开：菜单「打开」→ 进详情页（恰好一次——菜单项的点击不泄漏成行点击）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "打开" }));
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/1");
  });

  it("复制一份：打开复制用例对话框，源用例就是这一行", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制一份" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("复制用例");
    expect(screen.getByLabelText("源用例").textContent).toContain("登录冒烟");
    expect(
      (screen.getByLabelText("新用例名称") as HTMLInputElement).value,
    ).toBe("登录冒烟 (副本)");
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("移动到…：没选目录不能确认；选目录后 caseSetFolder({ workspaceId, caseIds, folderId })，提示并失效用例列表与运行列表（运行记录页第二行的目录名 JOIN 的是用例行当前的目录；R-b3）；选「未分组」传 null", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folder(1, 0, "登录"),
      folder(2, 0, "支付"),
    ]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", folderId: 1 }),
    ]);
    vi.mocked(UitestApi.caseSetFolder).mockResolvedValue({
      updated: 1,
      skipped: 0,
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "移动到…" }));
    const dialog = await screen.findByRole("dialog");
    // 标题是「移动 N 个用例」——不带「到」（目标目录是下一行的选择器；DR 批4 Task 16，台账 P3-86 (3)）
    expect(
      within(dialog).getByRole("heading", { name: "移动 1 个用例" }),
    ).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
    await selectOption(screen.getByLabelText("目录"), "支付");
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [1],
        folderId: 2,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("已移动 1 个用例");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "list"],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "移动到…" }));
    await screen.findByRole("dialog");
    await selectOption(screen.getByLabelText("目录"), "未分组");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenLastCalledWith({
        workspaceId: 7,
        caseIds: [1],
        folderId: null,
      }),
    );
  });

  it("从团队同步：团队只读行菜单「从团队同步」→ caseSyncFromTeam(id, connId) →「已同步」，失效用例列表与运行列表（同步把团队侧的用例名写回本地，运行列表的 caseName 跟着变；R-b3 补遗）", async () => {
    // 发布 / 同步的目标连接：已配置 memberAk 且已连接者取首个
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [
        {
          id: "c1",
          name: "团队无头端",
          mode: "direct",
          state: "connected",
          capabilities: ["chat", "team", "caseLibrary"],
          memberAk: "ak-1",
        } as ConnectionView,
      ],
    });
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", centralId: "cc-9" }),
    ]);
    vi.mocked(UitestApi.caseSyncFromTeam).mockResolvedValue({
      synced: true,
      detached: false,
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "从团队同步" }),
    );
    await waitFor(() =>
      expect(UitestApi.caseSyncFromTeam).toHaveBeenCalledWith(1, "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("已同步团队最新版本"),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "list"],
    });
  });

  it("优先级…：下拉初值是这一行现在的优先级；选「未设置」传 null、选 P2 传 2，之后失效用例列表", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", priority: 1 }),
    ]);
    vi.mocked(UitestApi.caseSetPriority).mockResolvedValue({
      updated: 1,
      skipped: 0,
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "优先级…" }));
    await screen.findByRole("dialog");
    // 对话框标题也是「优先级」，下拉按对话框内的 combobox 认
    expect(priorityTrigger().textContent).toContain("P1");
    await selectOption(priorityTrigger(), "未设置");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [1],
        priority: null,
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "优先级…" }));
    await screen.findByRole("dialog");
    await selectOption(priorityTrigger(), "P2");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenLastCalledWith({
        workspaceId: 7,
        caseIds: [1],
        priority: 2,
      }),
    );
  });

  it("打开菜单选「移动到…」：全程无控制台告警（菜单关、对话框开的焦点交接是干净的）", async () => {
    // act 告警与 Radix 的无障碍告警都走 console.warn / console.error
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderList();
      await screen.findByText("登录冒烟");
      openRowMenu(1);
      fireEvent.click(await screen.findByRole("menuitem", { name: "移动到…" }));
      await screen.findByRole("dialog");
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });
});

describe("CaseListView 四态（DR27）", () => {
  it("加载中：出加载文案，不出空态", async () => {
    vi.mocked(UitestApi.caseList).mockReturnValue(
      deferred<UitestCaseRow[]>().promise,
    );
    renderList();
    expect(await screen.findByText("正在加载用例…")).toBeTruthy();
    expect(screen.queryByText("还没有用例")).toBeNull();
  });

  it("加载失败：「用例加载失败：…」加「重试」；点重试再拉", async () => {
    vi.mocked(UitestApi.caseList).mockRejectedValue(new Error("磁盘坏了"));
    renderList();
    expect(await screen.findByText("用例加载失败：磁盘坏了")).toBeTruthy();
    vi.mocked(UitestApi.caseList).mockResolvedValue(CASES);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
  });

  it("运行统计加载失败也进出错态（不吞成空集）：不出表格", async () => {
    vi.mocked(UitestApi.caseRunStats).mockRejectedValue(new Error("统计库忙"));
    renderList();
    expect(await screen.findByText("用例加载失败：统计库忙")).toBeTruthy();
    expect(screen.queryByTestId("case-row-1")).toBeNull();
  });

  it("空态：「还没有用例」、「新建用例」按钮、提示文案、指向 /module/ai/new 的「去新建任务」链接，外加「刷新」", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([]);
    renderList();
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    expect(screen.getByText("也可以在对话里让 AI 录制生成")).toBeTruthy();
    expect(screen.getByRole("button", { name: "新建用例" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "刷新" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "去新建任务" }).getAttribute("href"),
    ).toBe("/module/ai/new");
  });

  it("空态「刷新」点击再拉 caseList（工具条缺席空态时不空转）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([]);
    renderList();
    await screen.findByText("还没有用例");
    const before = vi.mocked(UitestApi.caseList).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseList).mock.calls.length).toBeGreaterThan(
        before,
      ),
    );
  });

  it("一个工作空间都没有：出空态、不出目录树、「新建用例」禁用；刷新只重拉工作空间列表，不进出错态", async () => {
    vi.mocked(WorkspaceApi.list).mockResolvedValue([]);
    renderList();
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    expect(screen.queryByTestId("folder-row-all")).toBeNull();
    expect(
      screen.getByRole("button", { name: "新建用例" }).hasAttribute("disabled"),
    ).toBe(true);
    // 禁用的三个查询不重拉：拿不到工作空间 id，拉了只会被主进程拒掉
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(WorkspaceApi.list).toHaveBeenCalledTimes(2));
    expect(UitestApi.caseList).not.toHaveBeenCalled();
    expect(UitestApi.folderList).not.toHaveBeenCalled();
    expect(UitestApi.caseRunStats).not.toHaveBeenCalled();
    expect(screen.getByText("还没有用例")).toBeTruthy();
    expect(screen.queryByText(/用例加载失败/)).toBeNull();
  });

  it("空态刷新在途：按钮图标 animate-spin，拉完恢复", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([]);
    renderList();
    await screen.findByText("还没有用例");
    expect(refreshIconClass()).not.toContain("animate-spin");
    // 再拉挂起（不 resolve）：在途窗口被钉住便于断言
    const pending = deferred<UitestCaseRow[]>();
    vi.mocked(UitestApi.caseList).mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(refreshIconClass()).toContain("animate-spin"));
    await act(async () => {
      pending.resolve([]);
    });
    await waitFor(() =>
      expect(refreshIconClass()).not.toContain("animate-spin"),
    );
  });

  it("工具条「刷新」在途时图标 animate-spin，表格留在原处", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "刷新" })).toBeTruthy();
    const pending = deferred<UitestCaseRow[]>();
    vi.mocked(UitestApi.caseList).mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(refreshIconClass()).toContain("animate-spin"));
    expect(screen.getByTestId("case-row-1")).toBeTruthy();
    await act(async () => {
      pending.resolve(CASES);
    });
    await waitFor(() =>
      expect(refreshIconClass()).not.toContain("animate-spin"),
    );
  });

  it("筛选无结果：「没有符合条件的用例」加「清除筛选」；点清除后搜索框清空、统计条回到全部、行恢复", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("chip-failed"));
    fireEvent.change(searchInput(), { target: { value: "不存在的用例" } });
    expect(await screen.findByText("没有符合条件的用例")).toBeTruthy();
    expect(screen.queryByTestId("case-row-1")).toBeNull();
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(searchInput().value).toBe("");
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(rowIds()).toEqual([1, 2, 3]);
  });
});

describe("CaseListView 统计条与近 10 次（DR14 / DR28）", () => {
  it("统计条：全部 3 / 通过 1 / 失败 1 / 未运行 1；运行中为 0 时不显示这一格", async () => {
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["passed"], 2: ["failed"] }),
    );
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.getByTestId("chip-all").textContent).toBe("全部 3");
    expect(screen.getByTestId("chip-passed").textContent).toBe("通过 1");
    expect(screen.getByTestId("chip-failed").textContent).toBe("失败 1");
    expect(screen.getByTestId("chip-never").textContent).toBe("未运行 1");
    expect(screen.queryByTestId("chip-running")).toBeNull();
  });

  it("有正在运行的用例：统计条出现「运行中 1」，那一行在最近结果旁转圈，最近结果仍是上一次的结果", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", lastRunStatus: "failed" }),
    ]);
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["passed", "failed"] }, [1]),
    );
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.getByTestId("chip-running").textContent).toBe("运行中 1");
    const resultCell = screen.getByTestId("last-result-1");
    expect(resultCell.textContent).toContain("失败");
    expect(resultCell.textContent).toContain("运行中");
    expect(resultCell.querySelector(".animate-spin")).not.toBeNull();
  });

  it("近 10 次：格子来自 caseRunStats 的 statuses，不再逐行查询运行历史", async () => {
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["passed", "failed"] }),
    );
    renderList();
    await screen.findByText("登录冒烟");
    expect(vi.mocked(UitestApi.caseRunStats)).toHaveBeenCalledWith(7);
    // 3 行 × 10 格
    expect(screen.getAllByTestId("last-runs-cell")).toHaveLength(30);
    // 用例 1：一次通过、一次失败，其余留灰（左旧右新）
    const cells = within(screen.getByTestId("case-row-1"))
      .getAllByTestId("last-runs-cell")
      .map((cell) => cell.className);
    expect(cells.filter((cls) => cls.includes("bg-emerald-500"))).toHaveLength(
      1,
    );
    expect(cells.filter((cls) => cls.includes("bg-destructive"))).toHaveLength(
      1,
    );
    expect(cells.filter((cls) => cls.includes("bg-secondary"))).toHaveLength(8);
  });

  it("DR28：查询次数不随用例数增长——201 行时只有 caseList / folderList / caseRunStats 各 1 次，没有别的 UitestApi 方法被调", async () => {
    // 与具体方法无关的断言（终审修复波 R-20）要求全体 mock 的调用记录是干净的：
    // beforeEach 只 reset 了列表页用到的那几个，别的用例（「从团队同步」的
    // caseSyncFromTeam 等）留下的调用记录会混进来——这里整体清一遍 calls
    // （实现不动，beforeEach 给的返回值照旧）
    for (const fn of Object.values(UitestApi)) {
      if (vi.isMockFunction(fn)) fn.mockClear();
    }
    vi.mocked(UitestApi.caseList).mockResolvedValue(
      Array.from({ length: 201 }, (_, i) =>
        caseRow({ id: i + 1, name: `用例 ${i + 1}` }),
      ),
    );
    renderList();
    await screen.findByText("用例 201");
    // 被调过的方法恰是这三个（多出任何一个都红），三个各 1 次
    const called = Object.entries(UitestApi)
      .filter(([, fn]) => vi.isMockFunction(fn) && fn.mock.calls.length > 0)
      .map(([name]) => name)
      .sort();
    expect(called).toEqual(["caseList", "caseRunStats", "folderList"]);
    expect(UitestApi.caseList).toHaveBeenCalledTimes(1);
    expect(UitestApi.folderList).toHaveBeenCalledTimes(1);
    expect(vi.mocked(UitestApi.caseRunStats)).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId(/^case-row-\d+$/)).toHaveLength(201);
  }, 60_000);

  it("不稳定的行：名称旁带「不稳定」徽标", async () => {
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue({
      stats: NO_RUN_STATS.stats.map((stat) =>
        stat.caseId === 1
          ? { ...stat, statuses: ["passed", "failed"], flaky: true }
          : stat,
      ),
      runningCaseIds: [],
    });
    renderList();
    await screen.findByText("登录冒烟");
    expect(
      within(screen.getByTestId("case-row-1")).getByText("不稳定"),
    ).toBeTruthy();
    expect(screen.getByTestId("chip-flaky").textContent).toBe("不稳定 1");
  });

  it("统计条按目录范围内的全部行算，不受搜索影响", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.change(searchInput(), { target: { value: "表单" } });
    await waitFor(() => expect(rowIds()).toEqual([2]));
    expect(screen.getByTestId("chip-all").textContent).toBe("全部 3");
    expect(screen.getByTestId("chip-passed").textContent).toBe("通过 1");
    expect(screen.getByText("共 1 条")).toBeTruthy();
  });
});

describe("CaseListView 搜索、筛选、排序与统计条点击（DR15 / DR17 / DR21）", () => {
  it("搜索即过滤（命中名称）；筛选或搜索变化后清空已选（按复选框状态断言）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-check-1"));
    fireEvent.click(screen.getByTestId("case-check-2"));
    expect(checkboxState("case-check-1")).toBe("checked");
    expect(checkboxState("case-check-2")).toBe("checked");
    expect(checkboxState("case-check-all")).toBe("indeterminate");
    // 勾选不冒泡成「进详情」
    expect(navigateMock).not.toHaveBeenCalled();

    fireEvent.change(searchInput(), { target: { value: "表单" } });
    await waitFor(() => expect(rowIds()).toEqual([2]));
    // 留下来的那一行也没被选中：选择已清空
    await waitFor(() =>
      expect(checkboxState("case-check-2")).toBe("unchecked"),
    );
    expect(checkboxState("case-check-all")).toBe("unchecked");
    expect(navigateMock).not.toHaveBeenCalled();

    fireEvent.change(searchInput(), { target: { value: "" } });
    await waitFor(() => expect(rowIds()).toEqual([1, 2, 3]));
    expect(checkboxState("case-check-1")).toBe("unchecked");
    expect(checkboxState("case-check-2")).toBe("unchecked");
  });

  it("表头复选框全选当前过滤结果；再点一次取消", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 先搜出一个过滤结果（1、3 两行都带「录」），全选只认这个结果
    fireEvent.change(searchInput(), { target: { value: "录" } });
    await waitFor(() => expect(rowIds()).toEqual([1, 3]));
    expect(checkboxState("case-check-all")).toBe("unchecked");
    fireEvent.click(screen.getByTestId("case-check-all"));
    expect(checkboxState("case-check-1")).toBe("checked");
    expect(checkboxState("case-check-3")).toBe("checked");
    expect(checkboxState("case-check-all")).toBe("checked");
    expect(navigateMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("case-check-all"));
    expect(checkboxState("case-check-1")).toBe("unchecked");
    expect(checkboxState("case-check-3")).toBe("unchecked");
    expect(checkboxState("case-check-all")).toBe("unchecked");
  });

  it("优先级筛选（多选）：勾 P1 只留匹配的行并清空已选；菜单不因勾选而关，取消勾选后恢复", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", priority: 1 }),
      caseRow({ id: 2, name: "表单校验" }),
      caseRow({ id: 3, name: "新录制用例", priority: 0 }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    // 留下来的行 1 也勾上：筛完它得变成未选，才证明选择真的被清空
    fireEvent.click(screen.getByTestId("case-check-1"));
    fireEvent.click(screen.getByTestId("case-check-2"));
    expect(checkboxState("case-check-1")).toBe("checked");
    fireEvent.pointerDown(screen.getByTestId("filter-priority"), {
      button: 0,
    });
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "P1" }),
    );
    await waitFor(() => expect(rowIds()).toEqual([1]));
    // 菜单还开着：被筛掉的行 2 不可见，留下的行 1 也没被选中
    expect(screen.queryByTestId("case-check-2")).toBeNull();
    await waitFor(() =>
      expect(checkboxState("case-check-1")).toBe("unchecked"),
    );
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "P1" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "P1" }));
    await waitFor(() => expect(rowIds()).toEqual([1, 2, 3]));
  });

  // DR21「筛选条件变化时清空选择」的另两条路径（此前只钉了搜索与优先级筛选）
  it("点统计条的格也清空已选：勾两行后点「通过」，留下的那一行变成未选", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-check-1"));
    fireEvent.click(screen.getByTestId("case-check-2"));
    expect(checkboxState("case-check-2")).toBe("checked");
    fireEvent.click(screen.getByTestId("chip-passed"));
    await waitFor(() => expect(rowIds()).toEqual([1]));
    await waitFor(() =>
      expect(checkboxState("case-check-1")).toBe("unchecked"),
    );
    expect(checkboxState("case-check-all")).toBe("unchecked");
  });

  it("切目录也清空已选：勾两行后切到仍含这两行的目录，留下的两行都变成未选", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue(
      CASES.map((row, index) => ({ ...row, folderId: index < 2 ? 1 : null })),
    );
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-check-1"));
    fireEvent.click(screen.getByTestId("case-check-2"));
    expect(checkboxState("case-check-2")).toBe("checked");
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
    await waitFor(() =>
      expect(checkboxState("case-check-1")).toBe("unchecked"),
    );
    expect(checkboxState("case-check-2")).toBe("unchecked");
    expect(checkboxState("case-check-all")).toBe("unchecked");
  });

  it("「其它」筛选：勾「仅团队只读」只留团队只读的行；两个「仅」互斥——再勾「仅私有」自动取消前一个", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟" }),
      caseRow({ id: 2, name: "团队用例", centralId: "cc-9" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.pointerDown(screen.getByTestId("filter-other"), { button: 0 });
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "仅团队只读" }),
    );
    await waitFor(() => expect(rowIds()).toEqual([2]));
    const teamItem = screen.getByRole("menuitemcheckbox", {
      name: "仅团队只读",
    });
    expect(teamItem.getAttribute("aria-checked")).toBe("true");
    // 再勾「仅私有」：前一个自动取消（都勾上必得空结果），只剩私有用例
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "仅私有" }));
    await waitFor(() => expect(rowIds()).toEqual([1]));
    expect(teamItem.getAttribute("aria-checked")).toBe("false");
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "仅私有" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    // 按钮的选中数是 1（不是 2）
    expect(screen.getByTestId("filter-other").textContent).toBe("其它1");
    // 取消「仅私有」不动另一个（已经是取消的）：恢复全部
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "仅私有" }));
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
    expect(screen.getByTestId("filter-other").textContent).toBe("其它");
  });

  it("标签筛选（多选）：勾一个标签只留带它的行，菜单不因勾选而关；按钮带选中数", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", tagsJson: '["冒烟"]' }),
      caseRow({ id: 2, name: "表单校验", tagsJson: '["表单", "冒烟"]' }),
      caseRow({ id: 3, name: "新录制用例" }),
    ]);
    renderList();
    await screen.findByText("新录制用例");
    // 没有条件生效：按钮只有名字，没有选中数
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签");
    fireEvent.pointerDown(screen.getByTestId("filter-tags"), {
      button: 0,
    });
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "冒烟" }),
    );
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
    // 菜单还开着，「冒烟」是勾上的
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "冒烟" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签1");

    // 再勾一个：命中所选任一标签的行留下
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "表单" }));
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签2");
    // 取消「冒烟」：只剩带「表单」的行
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "冒烟" }));
    await waitFor(() => expect(rowIds()).toEqual([2]));
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签1");

    // Escape 关菜单；重开取消最后一个，恢复全部
    fireEvent.keyDown(screen.getByRole("menuitemcheckbox", { name: "表单" }), {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.pointerDown(screen.getByTestId("filter-tags"), {
      button: 0,
    });
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "表单" }),
    );
    await waitFor(() => expect(rowIds()).toEqual([1, 2, 3]));
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签");
  });

  it("标签筛选的选项是全部用例的标签并集，不随目录范围变：切到没有该标签的目录后筛选仍在生效、按钮仍带选中数", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folder(1, 0, "登录"),
      folder(2, 0, "支付"),
    ]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", tagsJson: '["冒烟"]', folderId: 1 }),
      caseRow({ id: 2, name: "结算流程", folderId: 2 }),
    ]);
    renderList();
    await screen.findByText("结算流程");
    fireEvent.pointerDown(screen.getByTestId("filter-tags"), { button: 0 });
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "冒烟" }),
    );
    await waitFor(() => expect(rowIds()).toEqual([1]));
    fireEvent.keyDown(screen.getByRole("menuitemcheckbox", { name: "冒烟" }), {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 切到没有「冒烟」标签的目录「支付」：筛选没有悄悄失效，也不藏着看不出来
    fireEvent.click(
      within(screen.getByTestId("folder-row-2")).getByText("支付"),
    );
    await waitFor(() =>
      expect(screen.queryByTestId(/^case-row-\d+$/)).toBeNull(),
    );
    expect(screen.getByText("没有符合条件的用例")).toBeTruthy();
    const tagButton = screen.getByTestId("filter-tags");
    expect(tagButton.textContent).toBe("标签1");
    expect(tagButton.hasAttribute("disabled")).toBe(false);
    // 下拉里「冒烟」仍然勾着：看得见，就取得消
    fireEvent.pointerDown(tagButton, { button: 0 });
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "冒烟" }),
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // 清除筛选后回到这个目录的行
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    await waitFor(() => expect(rowIds()).toEqual([2]));
  });

  it("搜索还命中入口地址、标签与描述", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: "https://a.test" }),
      caseRow({ id: 2, name: "表单校验", baseUrl: "https://b.test" }),
      caseRow({ id: 3, name: "新录制用例", tagsJson: '["回归"]' }),
      caseRow({ id: 4, name: "结算流程", description: "退款回调的校验" }),
    ]);
    renderList();
    await screen.findByText("结算流程");
    fireEvent.change(searchInput(), { target: { value: "a.test" } });
    await waitFor(() => expect(rowIds()).toEqual([1]));
    fireEvent.change(searchInput(), { target: { value: "回归" } });
    await waitFor(() => expect(rowIds()).toEqual([3]));
    fireEvent.change(searchInput(), { target: { value: "退款回调" } });
    await waitFor(() => expect(rowIds()).toEqual([4]));
  });

  it("排序：点「名称」表头切换升降序，aria-sort 跟着变", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "用例 C" }),
      caseRow({ id: 2, name: "用例 A" }),
      caseRow({ id: 3, name: "用例 B" }),
    ]);
    renderList();
    await screen.findByText("用例 C");
    // 缺省沿用主进程给的顺序（最近编辑在前）
    expect(rowIds()).toEqual([1, 2, 3]);
    expect(
      screen
        .getByRole("columnheader", { name: "用例" })
        .getAttribute("aria-sort"),
    ).toBe("none");

    fireEvent.click(screen.getByTestId("sort-name"));
    expect(rowIds()).toEqual([2, 3, 1]);
    expect(
      screen
        .getByRole("columnheader", { name: "用例" })
        .getAttribute("aria-sort"),
    ).toBe("ascending");

    fireEvent.click(screen.getByTestId("sort-name"));
    expect(rowIds()).toEqual([1, 3, 2]);
    expect(
      screen
        .getByRole("columnheader", { name: "用例" })
        .getAttribute("aria-sort"),
    ).toBe("descending");
  });

  it("排序：空值恒在最后（优先级 P0 在前、未设置最后；反向时未设置仍在最后）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "用例甲", priority: 1 }),
      caseRow({ id: 2, name: "用例乙" }),
      caseRow({ id: 3, name: "用例丙", priority: 0 }),
    ]);
    renderList();
    await screen.findByText("用例甲");
    fireEvent.click(screen.getByTestId("sort-priority"));
    expect(rowIds()).toEqual([3, 1, 2]);
    expect(
      screen
        .getByRole("columnheader", { name: "优先级" })
        .getAttribute("aria-sort"),
    ).toBe("descending");
    // 换一列：原来那列回到 none
    expect(
      screen
        .getByRole("columnheader", { name: "用例" })
        .getAttribute("aria-sort"),
    ).toBe("none");

    fireEvent.click(screen.getByTestId("sort-priority"));
    expect(rowIds()).toEqual([1, 3, 2]);
    expect(
      screen
        .getByRole("columnheader", { name: "优先级" })
        .getAttribute("aria-sort"),
    ).toBe("ascending");
  });

  it("点统计条的「失败」只留失败的行，再点一次回到全部", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("chip-failed"));
    await waitFor(() => expect(rowIds()).toEqual([2]));
    expect(screen.getByTestId("chip-failed").getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByTestId("chip-failed"));
    await waitFor(() => expect(rowIds()).toEqual([1, 2, 3]));
  });
});

describe("CaseListView 目录范围与行点击（DR10 / DR18）", () => {
  const IN_FOLDERS: UitestCaseRow[] = [
    caseRow({ id: 1, name: "登录冒烟", folderId: 1 }),
    caseRow({ id: 2, name: "扫码支付", folderId: 2 }),
    caseRow({ id: 3, name: "结算流程", folderId: 3 }),
    caseRow({ id: 4, name: "散装用例" }),
  ];

  function mockTree() {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folder(1, 0, "登录"),
      folder(2, 1, "扫码"),
      folder(3, 0, "支付"),
    ]);
    vi.mocked(UitestApi.caseList).mockResolvedValue(IN_FOLDERS);
  }

  it("点行进详情；团队只读行也能点进去", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟" }),
      caseRow({ id: 2, name: "团队用例", centralId: "cc-9" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-row-1"));
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/1");
    fireEvent.click(screen.getByTestId("case-row-2"));
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/2");
  });

  it("目录树选中目录后只剩该目录及子目录下的用例", async () => {
    mockTree();
    renderList();
    await screen.findByText("散装用例");
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
  });

  it("选中的目录已不存在（别处删了）→ 回到「全部用例」", async () => {
    mockTree();
    renderList();
    await screen.findByText("散装用例");
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
    // 刷新后目录「登录」没了：范围不能悬在一个不存在的目录上
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(3, 0, "支付")]);
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(screen.queryByTestId("folder-row-1")).toBeNull(),
    );
    expect(rowIds()).toEqual([1, 2, 3, 4]);
    expect(
      within(screen.getByTestId("folder-row-all"))
        .getByRole("button")
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

describe("CaseListView 新建用例 ▾（DR24 / DR25）", () => {
  it("空白用例：新建对话框的目录取目录树当前选中的目录", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue(
      CASES.map((row) => ({ ...row, folderId: 1 })),
    );
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    // 选了目录后表格还在（行都在这个目录里），工具条照常
    expect(await screen.findByText("新建用例")).toBeTruthy();
    await openCreateMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "空白用例" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("新建用例");
    expect(screen.getByLabelText("目录").textContent).toContain("登录");
  });

  it("复制用例…：源下拉列的是未过滤的全量行，不随搜索缩水", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.change(searchInput(), { target: { value: "表单" } });
    await waitFor(() => expect(rowIds()).toEqual([2]));
    await openCreateMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制用例…" }));
    await screen.findByRole("dialog");
    // 没有当前行：源用例等用户选
    expect(screen.getByLabelText("源用例").textContent).toContain(
      "选择要复制的用例",
    );
    fireEvent.pointerDown(screen.getByLabelText("源用例"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const names = (await screen.findAllByRole("option")).map(
      (option) => option.textContent,
    );
    expect(names).toEqual(["登录冒烟", "表单校验", "新录制用例"]);
  });
});

/** DR 批1 终审修复：目录树收起后当前目录范围不可见——工具条给范围标签 */
describe("CaseListView 目录树收起时的范围标签", () => {
  it("收起且范围是某目录 → 工具条出「目录：登录 ✕」；点 ✕ 回「全部用例」、标签消失；树展开时与范围为「全部用例」时不出", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", folderId: 1 }),
      caseRow({ id: 2, name: "散装用例" }),
    ]);
    renderList();
    await screen.findByText("散装用例");
    // 收起、范围为全部用例：没有范围标签
    fireEvent.click(screen.getByRole("button", { name: "收起目录" }));
    expect(screen.queryByTestId("scope-chip")).toBeNull();
    // 展开目录树、选中「登录」，再收起：表格只剩这个目录的行，标签写明是哪个
    fireEvent.click(screen.getByRole("button", { name: "展开目录" }));
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    await waitFor(() => expect(rowIds()).toEqual([1]));
    expect(screen.queryByTestId("scope-chip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "收起目录" }));
    expect(screen.getByTestId("scope-chip").textContent).toBe("目录：登录");
    // 关掉即回「全部用例」
    fireEvent.click(screen.getByTestId("scope-chip-clear"));
    await waitFor(() => expect(rowIds()).toEqual([1, 2]));
    expect(screen.queryByTestId("scope-chip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开目录" }));
    expect(
      within(screen.getByTestId("folder-row-all"))
        .getByRole("button")
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("范围是「未分组」时标签写「目录：未分组」", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(
      within(screen.getByTestId("folder-row-none")).getByText("未分组"),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId("folder-row-none"))
          .getByRole("button")
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    fireEvent.click(screen.getByRole("button", { name: "收起目录" }));
    expect(screen.getByTestId("scope-chip").textContent).toBe("目录：未分组");
    expect(
      screen.getByTestId("scope-chip-clear").getAttribute("aria-label"),
    ).toBe("清除目录范围");
  });
});

/** DR 批4 Task 9（裁定 B4-22 / 台账 P3-90）：对话框关框后还焦点——域内的对话框
 *  没有 trigger，经 useReturnFocus 接 onCloseAutoFocus；经菜单项打开的由调用点把
 *  触发器显式传回去，普通按钮打开的走缺省（hook 记打开那一拍聚焦的元素）。真实
 *  Radix 菜单与对话框跑，不走替身 */
describe("CaseListView 对话框关框后还焦点（DR 批4 Task 9）", () => {
  it("经行菜单打开的对话框关框后焦点回到这一行的「⋯」触发器（以「复制一份」为例——菜单项选中那一刻聚焦的是即将卸载的菜单项，行菜单把 triggerRef 传回去）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 菜单开着时 Radix 给菜单外的一切加 aria-hidden，getByRole 找不到触发器——
    // 先拿到它再开菜单
    const trigger = within(screen.getByTestId("case-row-1")).getByRole(
      "button",
      { name: "更多操作" },
    );
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制一份" }));
    const dialog = await screen.findByRole("dialog");
    // 框开着时焦点在框里（菜单关下时想还给触发器，被对话框的焦点陷阱拦回）
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 关框后回到「⋯」触发器（Radix 在 setTimeout(0) 里派发关闭事件，等一拍）
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("从空态的「新建用例」按钮打开的对话框关框后焦点回到那个按钮（普通按钮打开的不传触发器，走缺省）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([]);
    renderList();
    const createButton = await screen.findByRole("button", {
      name: "新建用例",
    });
    act(() => {
      createButton.focus();
    });
    fireEvent.click(createButton);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(createButton));
  });

  it("经工具条「新建用例 ▾」菜单项打开的对话框关框后焦点回到下拉的触发器（页面持有的 createMenuRef / duplicateMenuRef 经工具条落在同一个触发器按钮上）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 表格在时工具条上的「新建用例」就是那个下拉的触发器；菜单开着后 getByRole
    // 找不到它（aria-hidden），先拿到再开菜单
    const trigger = screen.getByRole("button", { name: "新建用例" });
    act(() => {
      trigger.focus();
    });
    await openCreateMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "空白用例" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

/** DR 批4 Task 12（规格 DR2，裁定 B4-29 至 B4-32；台账 P3-92 / P3-79 / P3-80 / P3-82 /
 *  P3-86 (6)）：用例页的视图状态进地址。写入一律 replace——筛选是同一页的视图状态，
 *  后退应该离开用例页，而不是在各个筛选之间一步步倒。探针文本是百分号编码的，
 *  断言经 URLSearchParams 比解码后的值，或比 encodedSearch 拼出来的编码串 */
describe("用例页筛选写进地址（DR2；P3-92）", () => {
  /** 等地址变成 search，并核对这一步是 replace */
  async function expectAddress(search: string): Promise<void> {
    await waitFor(() => expect(locationSearch()).toBe(search));
    expect(screen.getByTestId("action-probe").textContent).toBe("REPLACE");
  }

  /** 打开一个筛选下拉、逐个勾选（勾完不关菜单）、Escape 关掉 */
  async function checkInMenu(
    testId: string,
    ...names: string[]
  ): Promise<void> {
    fireEvent.pointerDown(screen.getByTestId(testId), { button: 0 });
    for (const name of names) {
      fireEvent.click(await screen.findByRole("menuitemcheckbox", { name }));
    }
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  }

  /** 可排序表头的 aria-sort */
  function columnSort(name: string): string | null {
    return screen.getByRole("columnheader", { name }).getAttribute("aria-sort");
  }

  /** 目录树某一行的选中态：行里带 aria-pressed 的是选中按钮（目录行另有三个行内
   *  操作按钮，按 role 找会撞） */
  function folderPressed(testId: string): string | null {
    const select = screen
      .getByTestId(testId)
      .querySelector("button[aria-pressed]");
    return select === null ? null : select.getAttribute("aria-pressed");
  }

  /** 目录树的收起状态存在 localStorage 里、跨用例留着（前面的用例有收起目录树
   *  收尾的）：要用目录树的用例在页面就绪后先把它展开 */
  function expandFolderTree(): void {
    const expand = screen.queryByRole("button", { name: "展开目录" });
    if (expand !== null) fireEvent.click(expand);
  }

  it("目录、统计条、筛选、排序逐项写进地址，都是 replace", async () => {
    // 一行同时满足全部条件：筛到最后表格还在（表头才点得到）
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        folderId: 1,
        priority: 0,
        tagsJson: '["冒烟"]',
        lastRunStatus: "failed",
        lastRunId: 11,
      }),
      caseRow({ id: 2, name: "表单校验", lastRunStatus: "failed" }),
      caseRow({ id: 3, name: "新录制用例" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    expandFolderTree();
    expect(locationSearch()).toBe("");

    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    await expectAddress("?folder=1");
    fireEvent.click(screen.getByTestId("chip-failed"));
    await expectAddress("?folder=1&status=failed");
    await checkInMenu("filter-priority", "P0");
    await expectAddress("?folder=1&status=failed&priority=0");
    await checkInMenu("filter-tags", "冒烟");
    await expectAddress(
      encodedSearch("folder=1&status=failed&priority=0&tag=冒烟"),
    );
    fireEvent.click(screen.getByTestId("sort-name"));
    await expectAddress(
      encodedSearch("folder=1&status=failed&priority=0&tag=冒烟&sort=name.asc"),
    );
    expect(rowIds()).toEqual([1]);
  });

  /** 每个条件都恰好卡掉一行：只有 1、2 两行同时满足目录 / 失败 / 搜索词 / P0 或
   *  P2 / 标签 a 或 b / 团队只读 */
  function mockFilteredRows(): void {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    const rows = [
      caseRow({
        id: 1,
        name: "A 登录冒烟",
        folderId: 1,
        priority: 2,
        tagsJson: '["a"]',
        centralId: "cc-1",
        lastRunStatus: "failed",
      }),
      caseRow({
        id: 2,
        name: "B 登录回归",
        folderId: 1,
        priority: 0,
        tagsJson: '["b", "冒烟"]',
        centralId: "cc-2",
        lastRunStatus: "error",
      }),
      // 目录外 / 通过 / 名称不含搜索词 / 私有 / P1 / 没标签 / 标签不在所选里
      caseRow({
        id: 3,
        name: "A 登录散装",
        priority: 0,
        tagsJson: '["a"]',
        centralId: "cc-3",
        lastRunStatus: "failed",
      }),
      caseRow({
        id: 4,
        name: "A 登录通过",
        folderId: 1,
        priority: 0,
        tagsJson: '["a"]',
        centralId: "cc-4",
        lastRunStatus: "passed",
      }),
      caseRow({
        id: 5,
        name: "A 结算流程",
        folderId: 1,
        priority: 0,
        tagsJson: '["a"]',
        centralId: "cc-5",
        lastRunStatus: "failed",
      }),
      caseRow({
        id: 6,
        name: "A 登录私有",
        folderId: 1,
        priority: 0,
        tagsJson: '["a"]',
        lastRunStatus: "failed",
      }),
      caseRow({
        id: 7,
        name: "A 登录P1",
        folderId: 1,
        priority: 1,
        tagsJson: '["a"]',
        centralId: "cc-7",
        lastRunStatus: "failed",
      }),
      caseRow({
        id: 8,
        name: "A 登录无标签",
        folderId: 1,
        priority: 0,
        centralId: "cc-8",
        lastRunStatus: "failed",
      }),
      caseRow({
        id: 9,
        name: "A 登录冒烟备",
        folderId: 1,
        priority: 0,
        tagsJson: '["冒烟"]',
        centralId: "cc-9",
        lastRunStatus: "failed",
      }),
    ];
    vi.mocked(UitestApi.caseList).mockResolvedValue(rows);
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue({
      stats: rows.map((row) => ({
        caseId: row.id,
        statuses: [],
        lastDurationMs: null,
        flaky: false,
      })),
      runningCaseIds: [],
    });
  }

  const SHARED_ADDRESS = encodedSearch(
    "folder=1&status=failed&q=登录&priority=0,2&tag=a&tag=b&team=1&sort=name.asc",
  );

  /** 七个键都生效时的页面：两条行、目录树与统计条点亮、搜索框文字、三个筛选按钮
   *  的选中数、排序箭头——带着地址进来与逐项点出来共用 */
  function expectSharedView(): void {
    expect(rowIds()).toEqual([1, 2]);
    expect(folderPressed("folder-row-1")).toBe("true");
    expect(screen.getByTestId("chip-failed").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(searchInput().value).toBe("登录");
    expect(screen.getByTestId("filter-priority").textContent).toBe("优先级2");
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签2");
    expect(screen.getByTestId("filter-other").textContent).toBe("其它1");
    expect(columnSort("用例")).toBe("ascending");
    expect(columnSort("优先级")).toBe("none");
  }

  it("带着地址进来与点出来是同一个视图", async () => {
    mockFilteredRows();
    const withAddress = renderList(`${CASES_PATH}${SHARED_ADDRESS}`);
    await screen.findByText("A 登录冒烟");
    expandFolderTree();
    expect(locationSearch()).toBe(SHARED_ADDRESS);
    expectSharedView();
    withAddress.unmount();

    renderList();
    await screen.findByText("A 登录P1");
    expandFolderTree();
    expect(rowIds()).toHaveLength(9);
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("登录"),
    );
    await expectAddress("?folder=1");
    fireEvent.click(screen.getByTestId("chip-failed"));
    await expectAddress("?folder=1&status=failed");
    fireEvent.change(searchInput(), { target: { value: "登录" } });
    await expectAddress(encodedSearch("folder=1&status=failed&q=登录"));
    await checkInMenu("filter-priority", "P0", "P2");
    await expectAddress(
      encodedSearch("folder=1&status=failed&q=登录&priority=0%2C2"),
    );
    await checkInMenu("filter-tags", "a", "b");
    await expectAddress(
      encodedSearch("folder=1&status=failed&q=登录&priority=0%2C2&tag=a&tag=b"),
    );
    await checkInMenu("filter-other", "仅团队只读");
    await expectAddress(
      encodedSearch(
        "folder=1&status=failed&q=登录&priority=0%2C2&tag=a&tag=b&team=1",
      ),
    );
    fireEvent.click(screen.getByTestId("sort-name"));
    await expectAddress(SHARED_ADDRESS);
    expectSharedView();
  });

  it("第三次点表头回缺省（P3-79）：desc → asc → 地址上去掉 sort，行序回到最近编辑在前", async () => {
    // 缺省序 [1, 2, 3] 与两个方向的排序结果都不同，三种状态才分得开
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "用例甲", priority: 1 }),
      caseRow({ id: 2, name: "用例乙" }),
      caseRow({ id: 3, name: "用例丙", priority: 0 }),
    ]);
    renderList();
    await screen.findByText("用例甲");
    expect(rowIds()).toEqual([1, 2, 3]);
    fireEvent.click(screen.getByTestId("sort-priority"));
    await expectAddress("?sort=priority.desc");
    expect(rowIds()).toEqual([3, 1, 2]);
    expect(columnSort("优先级")).toBe("descending");
    fireEvent.click(screen.getByTestId("sort-priority"));
    await expectAddress("?sort=priority.asc");
    expect(rowIds()).toEqual([1, 3, 2]);
    expect(columnSort("优先级")).toBe("ascending");
    fireEvent.click(screen.getByTestId("sort-priority"));
    await waitFor(() => expect(locationParams().has("sort")).toBe(false));
    expect(screen.getByTestId("action-probe").textContent).toBe("REPLACE");
    expect(rowIds()).toEqual([1, 2, 3]);
    expect(columnSort("优先级")).toBe("none");
  });

  it("清除筛选只清筛选：搜索、筛选条件、统计条回缺省；目录范围与排序不动；搜索框清空", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "登录")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        folderId: 1,
        lastRunStatus: "passed",
      }),
    ]);
    renderList(
      `${CASES_PATH}${encodedSearch("q=登录&status=failed&folder=1&sort=name.asc")}`,
    );
    // 通过的行被「失败」格筛掉
    await screen.findByText("没有符合条件的用例");
    expandFolderTree();
    expect(searchInput().value).toBe("登录");
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    await expectAddress(encodedSearch("folder=1&sort=name.asc"));
    expect(searchInput().value).toBe("");
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(columnSort("用例")).toBe("ascending");
    expect(folderPressed("folder-row-1")).toBe("true");
  });

  it("已选不进地址（DR21：范围 / 筛选 / 统计条一变就清空已选，进了地址也没有可恢复的东西）", async () => {
    renderList(`${CASES_PATH}?sort=name.asc`);
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("case-check-1"));
    fireEvent.click(screen.getByTestId("case-check-2"));
    expect(checkboxState("case-check-1")).toBe("checked");
    expect(checkboxState("case-check-2")).toBe("checked");
    expect(locationSearch()).toBe("?sort=name.asc");
  });

  it("输入法合成期间地址不动（P3-80）：拼音中间态不写、表格不被筛空；合成结束以输入框的值补写", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    const input = searchInput();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "ni" } });
    expect(input.value).toBe("ni");
    expect(locationParams().has("q")).toBe(false);
    expect(rowIds()).toEqual([1, 2, 3]);
    // 上屏的词是最后一个 input 落下的——还在合成里，照旧不写
    fireEvent.change(input, { target: { value: "你" } });
    expect(locationParams().has("q")).toBe(false);
    expect(rowIds()).toEqual([1, 2, 3]);
    fireEvent.compositionEnd(input);
    await expectAddress(encodedSearch("q=你"));
  });

  it("合成没等到 compositionend 输入框就失焦（兜底，DR 批4 修复波 C1-7）：失焦那一刻按输入框的值补写，之后的击键照常立刻写", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    const input = searchInput();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "ni" } });
    expect(locationParams().has("q")).toBe(false);
    fireEvent.blur(input);
    await expectAddress(encodedSearch("q=ni"));
    expect(input.value).toBe("ni");
    // 标记已清：之后的击键立刻写
    fireEvent.change(input, { target: { value: "你好" } });
    await expectAddress(encodedSearch("q=你好"));
  });

  it("输入框里只有空白时「清除筛选」把输入框也清掉（DR 批4 修复波 C1-4）", async () => {
    renderList(`${CASES_PATH}${encodedSearch("status=flaky")}`);
    // 没有不稳定的行：「不稳定」格筛空
    await screen.findByText("没有符合条件的用例");
    const input = searchInput();
    fireEvent.change(input, { target: { value: "   " } });
    // 地址上的 q 去了首尾空格是空串：输入框里的空白靠「跟着地址」的效应清不掉
    expect(input.value).toBe("   ");
    expect(locationParams().has("q")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    await expectAddress("");
    expect(input.value).toBe("");
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
  });

  it("同一拍里两个回落（目录不存在 + 「运行中」格不在统计条上）：自愈各落一次，地址回到干净的、不落在空表（DR 批4 修复波 C1-8）", async () => {
    renderList(`${CASES_PATH}${encodedSearch("folder=999&status=running")}`);
    // 目录列表到了之后：选中的目录不在其中 → 回「全部用例」；「运行中」计数为 0 → 回「全部」
    await screen.findByText("登录冒烟");
    await waitFor(() => expect(locationSearch()).toBe(""));
    expect(screen.queryByText("没有符合条件的用例")).toBeNull();
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(rowIds()).toEqual([1, 2, 3]);
  });

  /** 记下渲染过程中每次提交进 DOM 的文字（MutationObserver）：数据到手的那一拍里
   *  两次提交挤在同一个任务中，同步断言看不见中间那一帧。返回的函数断开观察器
   *  并给出记下的全部文字 */
  function recordAddedTexts(): () => string {
    const texts: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "characterData") {
          texts.push(record.target.textContent ?? "");
        }
        for (const node of record.addedNodes) {
          texts.push(node.textContent ?? "");
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      return texts.join("\n");
    };
  }

  it("地址里写着已不存在的目录：不出空态、地址改干净（P3-86 (6)）", async () => {
    const addedTexts = recordAddedTexts();
    // 目录列表是空的：地址上的 999 不存在
    renderList(`${CASES_PATH}${encodedSearch("folder=999")}`);
    await screen.findByText("登录冒烟");
    expandFolderTree();
    expect(screen.queryByText("还没有用例")).toBeNull();
    expect(rowIds()).toEqual([1, 2, 3]);
    await waitFor(() => expect(locationParams().has("folder")).toBe(false));
    expect(folderPressed("folder-row-all")).toBe("true");
    // 观察器的回调是微任务：断言前先让它跑完
    await act(async () => {});
    expect(addedTexts()).not.toContain("还没有用例");
  });
});

/** DR 批4 Task 14（规格 DR16 / DR18 / DR21 / DR23，裁定 B4-36 至 B4-38；台账 P3-81 /
 *  P3-90 (b) / P3-86 (1) / P3-82）：用例页的可访问性与行内运行——用例名是链接、行内
 *  「运行」换共用的 launcher（hooks/use-run-launcher）、勾着的标签不在选项里。用例名
 *  那两条要真导航：本文件的 useNavigate 是替身，用数据路由器另装配（Link 走 router
 *  包自己的 useNavigate，不受替身影响；整行的 onClick 仍走替身——点名称后它没被调
 *  过，就是「链接拦了冒泡」的证据） */
describe("用例页的可访问性与行内运行（DR 批4）", () => {
  /** 跑完是通过的一次运行（launcher 只看 status） */
  const PASSED: UitestRunSummary = {
    id: 900,
    status: "passed",
    passedSteps: 1,
    failedSteps: 0,
    totalSteps: 1,
    error: null,
  };

  /** 真导航的装配：用例页（带位置探针）与详情页地址（探针 probe-case）两条路由；
   *  外面照旧包 QueryClientProvider。返回 router——后退与地址断言用它 */
  function renderListWithRouter(initialEntry: string) {
    const router = createMemoryRouter(
      [
        {
          path: CASES_PATH,
          element: (
            <>
              <CaseListView />
              <LocationProbe />
            </>
          ),
        },
        {
          path: "/module/ai/uitest/case/:id",
          element: (
            <>
              <div data-testid="probe-case" />
              <LocationProbe />
            </>
          ),
        },
      ],
      { initialEntries: [initialEntry] },
    );
    const view = render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return { ...view, router };
  }

  /** 某一行行尾的「运行」按钮 */
  function runButton(rowId: number): HTMLButtonElement {
    return within(screen.getByTestId(`case-row-${rowId}`)).getByRole("button", {
      name: "运行",
    }) as HTMLButtonElement;
  }

  /** 探针里的整条地址（pathname + search） */
  function probeAddress(): string {
    return screen.getByTestId("location-probe").textContent ?? "";
  }

  it("用例名是进详情页的链接：地址指向详情页，点了进去；后退回到用例页；点名称只导航一次（P3-81）", async () => {
    const { router } = renderListWithRouter(CASES_PATH);
    const link = await screen.findByTestId("case-name-link-1");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/module/ai/uitest/case/1");
    fireEvent.click(link);
    expect(await screen.findByTestId("probe-case")).toBeTruthy();
    expect(probeAddress()).toBe("/module/ai/uitest/case/1");
    expect(router.state.historyAction).toBe("PUSH");
    // 链接拦了冒泡：整行的导航没有再发一次（历史里只压入了链接这一条）
    expect(navigateMock).not.toHaveBeenCalled();

    await act(async () => {
      await router.navigate(-1);
    });
    expect(await screen.findByTestId("case-name-link-1")).toBeTruthy();
    expect(screen.queryByTestId("probe-case")).toBeNull();
    expect(probeAddress()).toBe(CASES_PATH);
  });

  it("勾着的标签已不在选项里：按钮带选中数、下拉里有可取消的那一项（P3-81）", async () => {
    // 地址上留着的「旧标签」用例里已经没有（缺省夹具只带「冒烟」）：筛选仍在
    // 生效、没有行命中——页面出的是「没有符合条件的用例」加工具条
    renderList(`${CASES_PATH}${encodedSearch("tag=旧标签")}`);
    await screen.findByText("没有符合条件的用例");
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签1");
    fireEvent.pointerDown(screen.getByTestId("filter-tags"), {
      button: 0,
    });
    const stale = await screen.findByRole("menuitemcheckbox", {
      name: "旧标签",
    });
    expect(stale.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(stale);
    await waitFor(() => expect(locationParams().has("tag")).toBe(false));
    expect(screen.getByTestId("filter-tags").textContent).toBe("标签");
    // 取消之后筛选不再生效：行回来
    expect(rowIds()).toEqual([1, 2, 3]);
  });

  it("操作列表头的读屏名是「操作」：列头说的是这一列是什么，每行「⋯」按钮的名字照旧（P3-70）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.getByRole("columnheader", { name: "操作" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "更多操作" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "更多操作" })).toHaveLength(3);
  });

  it("行内「运行」在途：不是原生禁用、焦点不丢、连点只发起一次（P3-90）", async () => {
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    const button = runButton(1);
    act(() => {
      button.focus();
    });
    fireEvent.click(button);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(button);
    // 在途再点两次：入口守卫挡下，不重发
    fireEvent.click(button);
    fireEvent.click(button);
    expect(UitestApi.runCase).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);

    await act(async () => {
      pending.resolve(PASSED);
    });
    await waitFor(() =>
      expect(button.hasAttribute("aria-disabled")).toBe(false),
    );
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(UitestApi.runCase).toHaveBeenCalledTimes(1);
  });

  it("行运行结局是失败：错误级别的提示，照旧失效用例列表与运行统计（P3-86 (1)）", async () => {
    vi.mocked(UitestApi.runCase).mockResolvedValue({
      id: 900,
      status: "failed",
      passedSteps: 1,
      failedSteps: 1,
      totalSteps: 2,
      error: null,
    });
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(runButton(1));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("重放完成：失败"),
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    // 最近结果在用例行上、近 10 次在运行统计里：两个查询照旧一起失效
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runStats"],
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("两行各开各的：在途只标自己那一行，跑完各自撤掉", async () => {
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(PASSED);
    renderList();
    await screen.findByText("登录冒烟");
    const first = runButton(1);
    const second = runButton(2);
    fireEvent.click(first);
    fireEvent.click(second);
    expect(first.getAttribute("aria-disabled")).toBe("true");
    // 2 号行那次立刻跑完：它的按钮不带在途标记，1 号行的还带着
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("重放完成：通过"),
    );
    expect(second.hasAttribute("aria-disabled")).toBe(false);
    expect(first.getAttribute("aria-disabled")).toBe("true");

    await act(async () => {
      pending.resolve(PASSED);
    });
    await waitFor(() =>
      expect(first.hasAttribute("aria-disabled")).toBe(false),
    );
  });

  it("点名称进详情、后退回来：地址上的筛选还在、表格行不变（P3-82 的主路径）", async () => {
    // 专用夹具：既失败又带「登录」的两行留下，另两行各只满足一个条件（两个条件
    // 都在筛，回来时行序对得上才算筛选真的还在）
    const rows = [
      caseRow({ id: 1, name: "登录冒烟", lastRunStatus: "failed" }),
      caseRow({ id: 2, name: "登录回归", lastRunStatus: "failed" }),
      caseRow({ id: 3, name: "表单校验", lastRunStatus: "failed" }),
      caseRow({ id: 4, name: "登出检查", lastRunStatus: "passed" }),
    ];
    vi.mocked(UitestApi.caseList).mockResolvedValue(rows);
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue({
      stats: rows.map((row) => ({
        caseId: row.id,
        statuses: [],
        lastDurationMs: null,
        flaky: false,
      })),
      runningCaseIds: [],
    });
    const address = encodedSearch("status=failed&q=登录");
    const { router } = renderListWithRouter(`${CASES_PATH}${address}`);
    await screen.findByText("登录回归");
    const before = rowIds();
    expect(before).toEqual([1, 2]);

    fireEvent.click(screen.getByTestId(`case-name-link-${before[0]}`));
    expect(await screen.findByTestId("probe-case")).toBeTruthy();
    await act(async () => {
      await router.navigate(-1);
    });
    expect(
      await screen.findByTestId(`case-name-link-${before[0]}`),
    ).toBeTruthy();
    expect(screen.queryByTestId("probe-case")).toBeNull();
    expect(locationSearch()).toBe(address);
    expect(rowIds()).toEqual(before);
  });
});
