// @vitest-environment jsdom
/**
 * CaseListView 批量条与批量运行进度（DR 批1 Task 14，规格 2026-12-19
 * DR21–DR23、DR69）：
 * - 批量条（DR22）：选中不少于 1 行才出，「已选 N 项」；「取消选择」后消失。
 *   运行 / 移动到… / 优先级… / 启用 / 停用 / 删除各自的调用形状；改动用例
 *   的操作成功后失效 ["uitest","cases"] 并清空已选
 * - 「运行」被禁用要有说明（DR 批4 Task 16，台账 P3-86 (4)；修复波 C1-1）：已有批量在跑
 *   时批量条上出一行内联文字「已有批量运行在进行中」（不靠 title——原生 disabled 的
 *   按钮鼠标悬停不出、键盘也到不了），「运行」改用 aria-disabled + 入口守卫（发起那一刻
 *   焦点不丢）；没有批量在跑时不出这行
 * - 团队只读行（DR22、Review Focus 4）：启用、停用、删除跳过它们并提示
 *   「已跳过 M 个团队只读用例」；移动与优先级照常生效、不出跳过提示
 * - 500 上限（Review Focus 2）：一次选中超过 500 行时按钮全部禁用并写明
 *   上限，runMany 没被调
 * - 批量运行（DR23 / DR69）：runMany 的 invoke 挂到整批结束才返回，界面上的
 *   进度一律走 uitest:batchProgress 事件——这里直接调 store 的
 *   onBatchProgress 驱动（测试环境没有 window.ipcRenderer，模块顶层的订阅
 *   被跳过）；进度条显示「1 / 2：登录冒烟」与「停止」，点了停止调
 *   runManyCancel、按钮变成「正在停止…」并写明何时停
 * - 在途防重：确认删除后、逐个删除进行期间批量条按钮禁用，连点不再发第二批
 * - 两条边角行为（Task 13 评审点名）：点了「运行中」格后运行结束，这一格
 *   消失时筛选回到「全部」；已有用例时后台重拉失败不整页出错（表格与进度条
 *   留在原处，提示原因）
 * - batch 文案键：zh-CN 与 en-US 键集相同
 * 夹具与替身照 case-list.test（Task 13），三行里第 3 行是团队只读。
 * mock：UitestApi / WorkspaceApi / ServerApi.listConnections / sonner；
 * useNavigate 部分替身；真实 i18n（zh-CN）据文案断言；真实 QueryClient 上
 * spyOn invalidateQueries 断言失效的键。仓库未装 jest-dom，断言直读 DOM。
 * Radix 交互桩、selectOption 等共用件见 case-table-test-utils。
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
import { MemoryRouter } from "react-router-dom";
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
  UitestBatchRunItem,
  UitestCaseRow,
  UitestCaseRunStats,
  UitestRunStatus,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import { toast } from "sonner";
import zhUitest from "../../src-react/i18n/locales/zh-CN/uitest.json";
import enUitest from "../../src-react/i18n/locales/en-US/uitest.json";
import {
  EMPTY_BATCH_COUNTS,
  useBatchRunStore,
} from "../../src-react/domains/ai/uitest/store/batch-run.store";
import {
  ISO,
  deferred,
  folder,
  installRadixStubs,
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

// —— 文案锚（真实 zh-CN 资源） ——
const COPY = {
  skippedTeam: "已跳过 1 个团队只读用例",
  limit: "单次最多操作 500 个用例",
  stoppingHint: "将在当前用例跑完后停止",
};

/** 批量条上受 500 上限与在途标志管着的六个按钮（「取消选择」不在内） */
const ACTION_BUTTONS = [
  "batch-run",
  "batch-move",
  "batch-priority",
  "batch-enable",
  "batch-disable",
  "batch-delete",
];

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

/** 缺省三行：1 通过、2 失败、3 团队只读（已发布 / 已拉取的只读缓存行） */
const CASES: UitestCaseRow[] = [
  caseRow({ id: 1, name: "登录冒烟", lastRunStatus: "passed", lastRunId: 11 }),
  caseRow({ id: 2, name: "表单校验", lastRunStatus: "failed", lastRunId: 12 }),
  caseRow({ id: 3, name: "团队用例", centralId: "cc-9" }),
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

function renderList() {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CaseListView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useBatchRunStore.setState({
    progress: null,
    counts: EMPTY_BATCH_COUNTS,
  });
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
  vi.mocked(UitestApi.caseDelete).mockReset();
  vi.mocked(UitestApi.caseSetFolder).mockReset();
  vi.mocked(UitestApi.caseSetPriority).mockReset();
  vi.mocked(UitestApi.caseSetEnabled).mockReset();
  vi.mocked(UitestApi.runMany).mockReset();
  vi.mocked(UitestApi.runManyCancel).mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.info).mockClear();
  navigateMock.mockReset();
});

afterEach(() => {
  cleanup();
  invalidateSpy.mockRestore();
});

// —— 查询助手 ——

/** 表格里的行 id，按 DOM 顺序 */
function rowIds(): number[] {
  return screen
    .getAllByTestId(/^case-row-\d+$/)
    .map((row) =>
      Number(row.getAttribute("data-testid")!.slice("case-row-".length)),
    );
}

/** 批量条上的一个按钮（断言 disabled 用） */
function barButton(testId: string): HTMLButtonElement {
  return screen.getByTestId(testId) as HTMLButtonElement;
}

/** 复选框的状态（Radix Checkbox 的 data-state） */
function checkboxState(testId: string): string | null {
  return screen.getByTestId(testId).getAttribute("data-state");
}

/** 勾选几行（表格已渲染之后） */
function selectRows(...ids: number[]): void {
  for (const id of ids) fireEvent.click(screen.getByTestId(`case-check-${id}`));
}

/** 勾选三行（两行私有 + 一行团队只读） */
function selectAllThree(): void {
  selectRows(1, 2, 3);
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

/** 主进程的 uitest:runFinished 事件让 ["uitest"] 整段失效（
 *  src-react/lib/query-invalidate-events.ts 的做法）——后台重拉 */
async function invalidateUitest(): Promise<void> {
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: ["uitest"] });
  });
}

describe("CaseListView 批量条（DR21 / DR22）", () => {
  it("勾选两行 → 批量条「已选 2 项」；取消选择后消失", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 没选行时没有批量条
    expect(screen.queryByTestId("batch-bar")).toBeNull();
    selectRows(1, 2);
    expect(screen.getByText("已选 2 项")).toBeTruthy();
    expect(screen.getByTestId("batch-run")).toBeTruthy();
    fireEvent.click(screen.getByTestId("batch-clear"));
    expect(screen.queryByTestId("batch-bar")).toBeNull();
    expect(screen.getByTestId("case-check-1").getAttribute("data-state")).toBe(
      "unchecked",
    );
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("六个按钮的 test id 与可访问名；选中的行里有团队只读行时批量条带「团队只读」徽标", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    const names = [
      ["batch-run", "运行"],
      ["batch-move", "移动到…"],
      ["batch-priority", "优先级…"],
      ["batch-enable", "启用"],
      ["batch-disable", "停用"],
      ["batch-delete", "删除"],
      ["batch-clear", "取消选择"],
    ] as const;
    for (const [testId, name] of names) {
      expect(
        within(screen.getByTestId("batch-bar")).getByRole("button", { name }),
      ).toBe(screen.getByTestId(testId));
    }
    // 只选私有用例：没有徽标
    expect(
      within(screen.getByTestId("batch-bar")).queryByText("团队只读"),
    ).toBeNull();
    fireEvent.click(screen.getByTestId("case-check-3"));
    expect(
      within(screen.getByTestId("batch-bar")).getByText("团队只读"),
    ).toBeTruthy();
  });

  it("已有批量在跑时「运行」改用 aria-disabled、原因写成批量条上的一行内联文字（不是 title）；没有批量在跑时不出这行（DR 批4 Task 16，台账 P3-86 (4)；修复波 C1-1）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    // 没有批量在跑：可点、没有说明那一行
    expect(barButton("batch-run").hasAttribute("aria-disabled")).toBe(false);
    expect(screen.queryByTestId("batch-run-hint")).toBeNull();
    // 别处已在批量运行中（本页没发起）：照「进度条不依赖批量条」那条的做法进「批量运行中」
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 3,
        total: 5,
        caseId: 999,
      }),
    );
    await waitFor(() =>
      expect(barButton("batch-run").getAttribute("aria-disabled")).toBe("true"),
    );
    // 说明出在批量条上（与超过上限的 batch.limit 同一先例），按钮不带 title、不是原生 disabled
    expect(
      within(screen.getByTestId("batch-bar")).getByTestId("batch-run-hint")
        .textContent,
    ).toBe("已有批量运行在进行中");
    expect(barButton("batch-run").hasAttribute("title")).toBe(false);
    expect(barButton("batch-run").hasAttribute("disabled")).toBe(false);
    // 入口守卫：点它不发 runMany
    fireEvent.click(barButton("batch-run"));
    expect(UitestApi.runMany).not.toHaveBeenCalled();
  });

  it("键盘聚焦「运行」发起批量：发起那一刻按钮不是原生 disabled，焦点仍在它身上（与行内「运行」同口径）", async () => {
    vi.mocked(UitestApi.runMany).mockReturnValue(
      deferred<UitestBatchRunItem[]>().promise,
    );
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    const run = barButton("batch-run");
    act(() => {
      run.focus();
    });
    expect(document.activeElement).toBe(run);
    fireEvent.click(run);
    await waitFor(() => expect(UitestApi.runMany).toHaveBeenCalledWith([1, 2]));
    expect(run.getAttribute("aria-disabled")).toBe("true");
    expect(run.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(run);
  });
});

describe("CaseListView 批量运行（DR23 / DR69）", () => {
  it("批量运行：调 runMany([1, 2])；进度条显示「1 / 2：登录冒烟」；停止调 runManyCancel 并显示「正在停止…」", async () => {
    // runMany 的 invoke 挂到整批结束才返回：让它一直挂着，界面只看事件
    vi.mocked(UitestApi.runMany).mockReturnValue(
      deferred<UitestBatchRunItem[]>().promise,
    );
    vi.mocked(UitestApi.runManyCancel).mockResolvedValue({ cancelled: true });
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-run"));
    await waitFor(() => expect(UitestApi.runMany).toHaveBeenCalledWith([1, 2]));
    // 进度只走事件：没来事件时没有进度条；发起运行不清空选择
    expect(screen.queryByTestId("batch-progress")).toBeNull();
    expect(screen.getByText("已选 2 项")).toBeTruthy();
    // 正在发起（runMany 没落定、还没来事件）：「运行」aria-disabled，但不带说明——
    // 那一行只说「已有批量在跑」这一种原因（DR 批4 Task 16，台账 P3-86 (4)）
    expect(barButton("batch-run").getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByTestId("batch-run-hint")).toBeNull();

    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      }),
    );
    expect(screen.getByTestId("batch-progress").textContent).toContain(
      "1 / 2：登录冒烟",
    );
    expect(screen.getByRole("button", { name: "停止" })).toBeTruthy();
    // 已有批量在跑：「运行」aria-disabled（主进程同一时间也只许一个手动批量），
    // 说明出在批量条上
    await waitFor(() =>
      expect(barButton("batch-run").getAttribute("aria-disabled")).toBe("true"),
    );
    expect(screen.getByTestId("batch-run-hint").textContent).toBe(
      "已有批量运行在进行中",
    );

    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await waitFor(() =>
      expect(UitestApi.runManyCancel).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByRole("button", { name: "正在停止…" })).toBeTruthy();
    expect(screen.getByTestId("batch-progress").textContent).toContain(
      COPY.stoppingHint,
    );
    expect(toast.error).not.toHaveBeenCalled();

    // 当前用例跑完、整批结束（被停止）：进度条消失
    act(() => {
      useBatchRunStore.getState().onBatchProgress({
        phase: "finished",
        index: 1,
        total: 2,
        caseId: 1,
        runId: 99,
        status: "passed",
      });
      useBatchRunStore.getState().onBatchProgress({
        phase: "done",
        index: 2,
        total: 2,
        cancelled: true,
      });
    });
    expect(screen.queryByTestId("batch-progress")).toBeNull();
  });

  /** 跑起一个两例的批量并点「停止」（runManyCancel 的桩由调用方给） */
  async function startBatchAndPressStop(): Promise<void> {
    vi.mocked(UitestApi.runMany).mockReturnValue(
      deferred<UitestBatchRunItem[]>().promise,
    );
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-run"));
    await waitFor(() => expect(UitestApi.runMany).toHaveBeenCalledWith([1, 2]));
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await waitFor(() =>
      expect(UitestApi.runManyCancel).toHaveBeenCalledTimes(1),
    );
  }

  it("停止失败（主进程报错）：原样 toast，按钮回到「停止」且可点（stopping 复位，能重试）", async () => {
    vi.mocked(UitestApi.runManyCancel).mockRejectedValue(new Error("通道断了"));
    await startBatchAndPressStop();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("通道断了"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "停止" })).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "正在停止…" })).toBeNull();
    expect(
      (screen.getByRole("button", { name: "停止" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(screen.getByTestId("batch-progress").textContent).not.toContain(
      COPY.stoppingHint,
    );
    // 能重试：通道恢复后再点一次「停止」，这次记到了主进程
    vi.mocked(UitestApi.runManyCancel).mockResolvedValue({ cancelled: true });
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await waitFor(() =>
      expect(UitestApi.runManyCancel).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "正在停止…" })).toBeTruthy(),
    );
  });

  it("主进程已没有批量在跑（runManyCancel 回 { cancelled: false }）：同样复位，按钮回到「停止」", async () => {
    vi.mocked(UitestApi.runManyCancel).mockResolvedValue({ cancelled: false });
    await startBatchAndPressStop();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "停止" })).toBeTruthy(),
    );
    expect(
      (screen.getByRole("button", { name: "停止" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("已有批量在跑时再点运行：主进程报错，toast 带原因（list.actionFailed 的「操作失败：」前缀，与其它批量操作同口径；修复波 C1-5）", async () => {
    vi.mocked(UitestApi.runMany).mockRejectedValue(
      new Error("已有批量运行在进行中"),
    );
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-run"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "操作失败：已有批量运行在进行中",
      ),
    );
    // 没能发起：没有进度条；「运行」恢复可点，选择还在
    expect(screen.queryByTestId("batch-progress")).toBeNull();
    await waitFor(() =>
      expect(barButton("batch-run").hasAttribute("aria-disabled")).toBe(false),
    );
    expect(screen.getByText("已选 2 项")).toBeTruthy();
  });

  it("面板层只订「有没有批量在跑」的布尔值：进度条本身照旧逐事件更新", async () => {
    vi.mocked(UitestApi.runMany).mockReturnValue(
      deferred<UitestBatchRunItem[]>().promise,
    );
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-run"));
    await waitFor(() => expect(UitestApi.runMany).toHaveBeenCalledWith([1, 2]));
    act(() => {
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      });
    });
    expect(screen.getByTestId("batch-progress").textContent).toContain(
      "1 / 2：登录冒烟",
    );
    act(() => {
      useBatchRunStore.getState().onBatchProgress({
        phase: "finished",
        index: 1,
        total: 2,
        caseId: 1,
        runId: 99,
        status: "passed",
      });
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 2,
        total: 2,
        caseId: 2,
      });
    });
    expect(screen.getByTestId("batch-progress").textContent).toContain(
      "2 / 2：表单校验",
    );
  });

  it("进度条不依赖批量条：没选行也出；用例已不在列表里（找不到名称）时只显示序号", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.queryByTestId("batch-progress")).toBeNull();
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 3,
        total: 5,
        caseId: 999,
      }),
    );
    const bar = screen.getByTestId("batch-progress");
    expect(bar.textContent).toContain("3 / 5");
    expect(bar.textContent).not.toContain("：");
    expect(screen.queryByTestId("batch-bar")).toBeNull();
  });

  it("切到一个没有用例的目录（页面落到空态）：正在跑的批量进度条不消失（DR23）", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "支付")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", folderId: 1 }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      }),
    );
    // 切到「未分组」：一个用例都没有 → 空态（没有表格与工具条）
    fireEvent.click(
      within(screen.getByTestId("folder-row-none")).getByRole("button"),
    );
    expect(await screen.findByText("还没有用例")).toBeTruthy();
    expect(screen.queryByTestId("case-row-1")).toBeNull();
    expect(screen.getByTestId("batch-progress").textContent).toContain(
      "1 / 2：登录冒烟",
    );
  });
});

describe("CaseListView 批量操作与团队只读行（DR22、Review Focus 4）", () => {
  it("启用、停用、删除：团队只读行被跳过并提示「已跳过 1 个团队只读用例」", async () => {
    vi.mocked(UitestApi.caseSetEnabled).mockResolvedValue({
      updated: 2,
      skipped: 1,
    });
    vi.mocked(UitestApi.caseDelete).mockResolvedValue(1);
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();

    fireEvent.click(screen.getByTestId("batch-disable"));
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(COPY.skippedTeam),
    );
    expect(UitestApi.caseSetEnabled).toHaveBeenCalledWith({
      caseIds: [1, 2, 3],
      enabled: false,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    // 操作结束：选择清空、批量条收起
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());

    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-enable"));
    await waitFor(() =>
      expect(UitestApi.caseSetEnabled).toHaveBeenLastCalledWith({
        caseIds: [1, 2, 3],
        enabled: true,
      }),
    );
    expect(toast.info).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());

    // 删除：先出确认框，标题与后果按要删的私有用例数写
    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-delete"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("删除 2 个用例");
    expect(dialog.textContent).toContain(
      "确定删除这 2 个用例？它们的全部运行历史将一并删除",
    );
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    // 确认后只对两行私有用例各调一次 caseDelete，并出同样的跳过提示
    await waitFor(() => expect(UitestApi.caseDelete).toHaveBeenCalledTimes(2));
    expect(UitestApi.caseDelete).toHaveBeenCalledWith(1);
    expect(UitestApi.caseDelete).toHaveBeenCalledWith(2);
    expect(UitestApi.caseDelete).not.toHaveBeenCalledWith(3);
    expect(toast.info).toHaveBeenCalledTimes(3);
    expect(toast.info).toHaveBeenLastCalledWith(COPY.skippedTeam);
    expect(toast.success).toHaveBeenCalledWith("已删除 2 个用例");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    // 删用例级联删运行行：运行列表一并失效（R-b3）
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "list"],
    });
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("选中的全是团队只读行时点「删除」：不出确认框、不发 caseDelete，只提示跳过", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(3);
    fireEvent.click(screen.getByTestId("batch-delete"));
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(COPY.skippedTeam),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("删除：确认框点「取消」不调 caseDelete，批量条照旧可用", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-delete"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    expect(barButton("batch-delete").disabled).toBe(false);
    expect(screen.getByText("已选 3 项")).toBeTruthy();
  });

  it("删除中途失败：提示原因，已删掉的仍然失效列表、选择清空", async () => {
    vi.mocked(UitestApi.caseDelete)
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error("数据库只读"));
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-delete"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("操作失败：数据库只读"),
    );
    expect(UitestApi.caseDelete).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());
  });

  it("启停失败：提示原因，不清空选择", async () => {
    vi.mocked(UitestApi.caseSetEnabled).mockRejectedValue(
      new Error("数据库只读"),
    );
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-disable"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("操作失败：数据库只读"),
    );
    expect(screen.getByText("已选 3 项")).toBeTruthy();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("移动与优先级：团队只读行照常生效，不出现跳过提示", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folder(1, 0, "登录"),
      folder(2, 0, "支付"),
    ]);
    vi.mocked(UitestApi.caseSetFolder).mockResolvedValue({
      updated: 3,
      skipped: 0,
    });
    vi.mocked(UitestApi.caseSetPriority).mockResolvedValue({
      updated: 3,
      skipped: 0,
    });
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();

    // 移动到…：页面层那个对话框，三个 id 原样交给 caseSetFolder
    fireEvent.click(screen.getByTestId("batch-move"));
    const dialog = await screen.findByRole("dialog");
    // 标题是「移动 N 个用例」——不带「到」（目标目录是下一行的选择器；DR 批4 Task 16，台账 P3-86 (3)）
    expect(
      within(dialog).getByRole("heading", { name: "移动 3 个用例" }),
    ).toBeTruthy();
    await selectOption(screen.getByLabelText("目录"), "支付");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [1, 2, 3],
        folderId: 2,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("已移动 3 个用例");
    expect(toast.info).not.toHaveBeenCalledWith(
      expect.stringContaining("已跳过"),
    );
    // 移动成功后选择清空（移走的行可能已不在当前目录范围里）
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());

    // 优先级…：三个 id 原样交给 caseSetPriority（团队只读行也在内）。夹具里
    // 三行的优先级一致（都是未设置）——照旧预选「未设置」
    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-priority"));
    await screen.findByRole("dialog");
    expect(priorityTrigger().textContent).toContain("未设置");
    expect(confirmButton().disabled).toBe(false);
    await selectOption(priorityTrigger(), "P2");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [1, 2, 3],
        priority: 2,
      }),
    );
    expect(toast.info).not.toHaveBeenCalledWith(
      expect.stringContaining("已跳过"),
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());
  });

  it("批量改优先级：选中的行优先级一致时照旧预选，不改直接确定也可以", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", priority: 1 }),
      caseRow({ id: 2, name: "表单校验", priority: 1 }),
    ]);
    vi.mocked(UitestApi.caseSetPriority).mockResolvedValue({
      updated: 2,
      skipped: 0,
    });
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-priority"));
    await screen.findByRole("dialog");
    expect(priorityTrigger().textContent).toContain("P1");
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [1, 2],
        priority: 1,
      }),
    );
  });

  it("批量改优先级：选中的行优先级不一致时不预选，「确定」禁用到选了一个值", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", priority: 1 }),
      // 未设置
      caseRow({ id: 2, name: "表单校验" }),
      caseRow({ id: 3, name: "团队用例", centralId: "cc-9", priority: 0 }),
    ]);
    vi.mocked(UitestApi.caseSetPriority).mockResolvedValue({
      updated: 3,
      skipped: 0,
    });
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();
    fireEvent.click(screen.getByTestId("batch-priority"));
    await screen.findByRole("dialog");
    // 各行不一致：下拉是未选状态（显示占位），不预选「未设置」
    expect(priorityTrigger().textContent).toContain("选择要统一设成的优先级");
    expect(priorityTrigger().textContent).not.toContain("未设置");
    expect(confirmButton().disabled).toBe(true);
    // 禁用的确定点了不发：不会把它们全清成未设置
    fireEvent.click(confirmButton());
    expect(UitestApi.caseSetPriority).not.toHaveBeenCalled();
    await selectOption(priorityTrigger(), "P1");
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [1, 2, 3],
        priority: 1,
      }),
    );
    expect(UitestApi.caseSetPriority).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());
  });

  it("移动：对话框里取消，选择保留", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(2, 0, "支付")]);
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-move"));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(UitestApi.caseSetFolder).not.toHaveBeenCalled();
    expect(screen.getByText("已选 2 项")).toBeTruthy();
  });

  // 501 行 × 每行的菜单与对话框根在 jsdom 里渲染得慢（三次整表重渲染），单独放宽超时
  it("一次选中超过 500 行：批量条按钮全部禁用并写明上限，runMany 没被调", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue(
      Array.from({ length: 501 }, (_, i) =>
        caseRow({ id: i + 1, name: `用例 ${i + 1}` }),
      ),
    );
    renderList();
    await screen.findByText("用例 501");
    fireEvent.click(screen.getByTestId("case-check-all"));
    expect(screen.getByText("已选 501 项")).toBeTruthy();
    for (const testId of ACTION_BUTTONS) {
      expect(barButton(testId).disabled, testId).toBe(true);
    }
    expect(screen.getByText(COPY.limit)).toBeTruthy();
    fireEvent.click(screen.getByTestId("batch-run"));
    expect(UitestApi.runMany).not.toHaveBeenCalled();
    // 「取消选择」不受限：退路留着
    expect(barButton("batch-clear").disabled).toBe(false);
    // 退回 500 以内：按钮恢复、上限提示消失
    fireEvent.click(screen.getByTestId("case-check-501"));
    expect(screen.queryByText(COPY.limit)).toBeNull();
    expect(barButton("batch-run").disabled).toBe(false);
  }, 120_000);
});

describe("CaseListView 批量操作的在途防重", () => {
  it("确认删除后、逐个删除进行期间批量条按钮禁用，再点删除不发第二批", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectAllThree();
    // caseDelete 一直挂着：在途窗口被钉住便于断言
    const pending = deferred<number>();
    vi.mocked(UitestApi.caseDelete).mockReturnValue(pending.promise);
    fireEvent.click(screen.getByTestId("batch-delete"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    // 确认框已关（useConfirm 一确认就关框），删除逐个进行中：按钮全部禁用
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).toHaveBeenCalledTimes(1);
    for (const testId of ACTION_BUTTONS) {
      expect(barButton(testId).disabled, testId).toBe(true);
    }
    fireEvent.click(screen.getByTestId("batch-delete"));
    fireEvent.click(screen.getByTestId("batch-disable"));
    expect(UitestApi.caseDelete).toHaveBeenCalledTimes(1);
    expect(UitestApi.caseSetEnabled).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve(1);
    });
    await waitFor(() => expect(UitestApi.caseDelete).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());
    expect(toast.success).toHaveBeenCalledWith("已删除 2 个用例");
  });

  it("启停在途：按钮禁用，连点只发一次", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    const pending = deferred<{ updated: number; skipped: number }>();
    vi.mocked(UitestApi.caseSetEnabled).mockReturnValue(pending.promise);
    fireEvent.click(screen.getByTestId("batch-disable"));
    expect(UitestApi.caseSetEnabled).toHaveBeenCalledTimes(1);
    for (const testId of ACTION_BUTTONS) {
      expect(barButton(testId).disabled, testId).toBe(true);
    }
    fireEvent.click(screen.getByTestId("batch-disable"));
    expect(UitestApi.caseSetEnabled).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ updated: 2, skipped: 0 });
    });
    await waitFor(() => expect(screen.queryByTestId("batch-bar")).toBeNull());
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("批量启停中途失败（主进程逐个写、不回滚）：toast 原因并失效用例列表，已改的行界面不停在旧值", async () => {
    vi.mocked(UitestApi.caseSetEnabled).mockRejectedValue(
      new Error("database is locked"),
    );
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    fireEvent.click(screen.getByTestId("batch-disable"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("操作失败：database is locked"),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    // 在途结束：按钮恢复
    await waitFor(() =>
      expect(barButton("batch-disable").disabled).toBe(false),
    );
  });
});

describe("CaseListView 幽灵选中（选中的用例在别处被删）", () => {
  it("重拉后不在列表里的 id 被剪掉：批量条计数与发给通道的 caseIds 都不含它", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    expect(screen.getByText("已选 2 项")).toBeTruthy();
    // 他处删了用例 2：runFinished 触发重拉，列表里没有它了
    vi.mocked(UitestApi.caseList).mockResolvedValue([CASES[0]!, CASES[2]!]);
    await invalidateUitest();
    await waitFor(() => expect(screen.queryByTestId("case-row-2")).toBeNull());
    await waitFor(() => expect(screen.getByText("已选 1 项")).toBeTruthy());
    expect(checkboxState("case-check-1")).toBe("checked");
    vi.mocked(UitestApi.runMany).mockReturnValue(
      deferred<UitestBatchRunItem[]>().promise,
    );
    fireEvent.click(screen.getByTestId("batch-run"));
    await waitFor(() => expect(UitestApi.runMany).toHaveBeenCalledWith([1]));
  });

  it("行集没变的重拉（运行结束、排序）不剪：已选保留", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    selectRows(1, 2);
    await invalidateUitest();
    await waitFor(() => expect(UitestApi.caseList).toHaveBeenCalledTimes(2));
    expect(screen.getByText("已选 2 项")).toBeTruthy();
    expect(checkboxState("case-check-1")).toBe("checked");
    expect(checkboxState("case-check-2")).toBe("checked");
  });
});

describe("CaseListView 加载态 / 出错态下的批量进度条", () => {
  it("加载态：进度条与「停止」在（用例名还没到，只显示序号）", async () => {
    vi.mocked(UitestApi.caseList).mockReturnValue(
      deferred<UitestCaseRow[]>().promise,
    );
    renderList();
    expect(await screen.findByText("正在加载用例…")).toBeTruthy();
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      }),
    );
    expect(screen.getByTestId("batch-progress").textContent).toContain("1 / 2");
    expect(screen.getByRole("button", { name: "停止" })).toBeTruthy();
  });

  it("出错态：进度条与「停止」在，「重试」也在——不必先等列表恢复才能停", async () => {
    vi.mocked(UitestApi.caseList).mockRejectedValue(new Error("磁盘坏了"));
    vi.mocked(UitestApi.runManyCancel).mockResolvedValue({ cancelled: true });
    renderList();
    // 出错态是基件 load-states（DR 批4 修复波 S-1）：标题「用例加载失败」+ 一行原因
    const error = await screen.findByTestId("cases-error");
    expect(error.textContent).toContain("用例加载失败");
    expect(within(error).getByText("磁盘坏了")).toBeTruthy();
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      }),
    );
    expect(screen.getByTestId("batch-progress").textContent).toContain("1 / 2");
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await waitFor(() =>
      expect(UitestApi.runManyCancel).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });
});

describe("CaseListView 批量运行相关的两条边角行为（Task 13 评审点名）", () => {
  it("点了「运行中」格后运行结束：这一格消失时筛选回到「全部」，不落在「没有符合条件的用例」", async () => {
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(statsOf({}, [1]));
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("chip-running"));
    await waitFor(() => expect(rowIds()).toEqual([1]));
    expect(
      screen.getByTestId("chip-running").getAttribute("aria-pressed"),
    ).toBe("true");
    // 在「运行中」这个筛选下勾了一行
    selectRows(1);
    expect(checkboxState("case-check-1")).toBe("checked");

    // 运行结束：runFinished 让用例与运行统计后台重拉，「运行中」计数归 0
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["passed"] }),
    );
    await invalidateUitest();
    await waitFor(() =>
      expect(screen.queryByTestId("chip-running")).toBeNull(),
    );
    expect(screen.queryByText("没有符合条件的用例")).toBeNull();
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    // 生效的格变了（running → all），已选照 DR21 清空
    expect(checkboxState("case-check-1")).toBe("unchecked");
    expect(rowIds()).toEqual([1, 2, 3]);
  });

  it("格回落后又有用例开跑：「运行中」格回到统计条上也不复活——仍是「全部」，已选不再清空（批量运行里两个用例之间的抖动）", async () => {
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(statsOf({}, [1]));
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("chip-running"));
    await waitFor(() => expect(rowIds()).toEqual([1]));
    // 第 1 个用例跑完：runFinished 的重拉落在「没有运行中的用例」的窗口里 → 回落
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["passed"] }),
    );
    await invalidateUitest();
    await waitFor(() =>
      expect(screen.queryByTestId("chip-running")).toBeNull(),
    );
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(rowIds()).toEqual([1, 2, 3]);
    // 全部行下勾两行
    selectRows(2, 3);
    expect(checkboxState("case-check-2")).toBe("checked");
    expect(checkboxState("case-check-3")).toBe("checked");
    // 第 2 个用例开跑：「运行中」格回到统计条上
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(
      statsOf({ 1: ["passed"] }, [2]),
    );
    await invalidateUitest();
    await waitFor(() =>
      expect(screen.getByTestId("chip-running").textContent).toBe("运行中 1"),
    );
    // 不复活：点中的格已被改写成「全部」，表格不缩到那一个运行行、已选不清
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(
      screen.getByTestId("chip-running").getAttribute("aria-pressed"),
    ).toBe("false");
    expect(rowIds()).toEqual([1, 2, 3]);
    expect(checkboxState("case-check-2")).toBe("checked");
    expect(checkboxState("case-check-3")).toBe("checked");
  });

  it("切到一个没有运行中用例的目录：「运行中」格不在统计条上，筛选同样回到「全部」", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(1, 0, "支付")]);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟" }),
      caseRow({ id: 2, name: "结算流程", folderId: 1 }),
    ]);
    vi.mocked(UitestApi.caseRunStats).mockResolvedValue(statsOf({}, [1]));
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByTestId("chip-running"));
    await waitFor(() => expect(rowIds()).toEqual([1]));
    // 切到目录「支付」：里面没有在跑的用例，「运行中」格不显示
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByText("支付"),
    );
    await waitFor(() => expect(rowIds()).toEqual([2]));
    expect(screen.queryByTestId("chip-running")).toBeNull();
    expect(screen.queryByText("没有符合条件的用例")).toBeNull();
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("已有用例时后台重拉失败：表格留在原处并提示原因，进度条不卸载；同一原因再失败一次再提示一次", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    // 批量运行进行中：进度条在
    act(() =>
      useBatchRunStore.getState().onBatchProgress({
        phase: "started",
        index: 1,
        total: 2,
        caseId: 1,
      }),
    );
    expect(screen.getByTestId("batch-progress")).toBeTruthy();

    // 运行结束触发失效重拉，这次用例列表拉失败了
    vi.mocked(UitestApi.caseList).mockRejectedValue(new Error("磁盘忙"));
    await invalidateUitest();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("用例加载失败：磁盘忙"),
    );
    expect(screen.getByTestId("case-row-1")).toBeTruthy();
    expect(screen.queryByText(/用例加载失败/)).toBeNull();
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(screen.getByTestId("batch-progress")).toBeTruthy();

    // 用户点「刷新」又失败一次：还得提示（不能点了没反应）
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("case-row-1")).toBeTruthy();

    // 拉成功：失败状态清掉，不再提示
    vi.mocked(UitestApi.caseList).mockResolvedValue(CASES);
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(
        queryClient.getQueryState(["uitest", "cases", 7])?.error,
      ).toBeNull(),
    );
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("case-row-3")).toBeTruthy();
  });
});

describe("batch 文案键", () => {
  it("zh-CN 与 en-US 的 batch 键集相同", () => {
    expect(Object.keys(enUitest.batch).sort()).toEqual(
      Object.keys(zhUitest.batch).sort(),
    );
  });
});
