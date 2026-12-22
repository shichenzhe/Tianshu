// @vitest-environment jsdom
/**
 * 用例详情页「运行记录」标签页 RunsTab（DR 批3 Task 12；规格 DR44，裁定 B3-15）：
 * 复用批 2 的 RunTable（showCase 关：七列、行内链接落在状态格）与三个非就绪态。
 * - 四态：读取中 runs-loading / 出错 runs-error（「重试」回 onRetry）/ 空 runs-empty
 *   「还没有运行记录」/ 就绪（表格 + 分页）；查询由页面持有——组件只照传入的
 *   UseQueryResult 画，自己不取数。
 * - 就绪：表头七列没有「用例」；状态格里的链接点下去是 onOpenRun(runId)，点行
 *   也是它，各恰一次（链接与行不重复导航）。
 * - 分页：「第 N / M 页 · 共 T 条」；上一页 / 下一页回 pageNo ∓ 1。
 * - 越界页回拨（批 2 的 R-23）：这一页空着而页码超出总页数 → onPageChange(总页数)，
 *   回拨在途显示读取态、不闪空态；占位数据本身是空的（翻页期间顶着的上一份）也
 *   算未落定。
 * - 有数据时后台重取失败不惊动（头注的承诺；终审修复波 V-10 补测）：表格与分页
 *   照旧，不出错框。
 * query 用真 Query Client 包一层 useQuery 的小壳构造；路由壳用 MemoryRouter
 * （RunTable 的行内链接是 react-router 的 Link）。真实 i18n（zh-CN）据成品文案
 * 断言；仓库未装 jest-dom，断言直读 DOM。
 */
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  UitestRunListPage,
  UitestRunListRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { RunsTab } from "../../src-react/domains/ai/uitest/components/case-detail/runs-tab";
import { deferred } from "./case-table-test-utils";
import "../../src-react/i18n";

const STARTED_AT = "2026-12-19T08:05:00.000Z";

function runRow(p: Partial<UitestRunListRow> & Pick<UitestRunListRow, "id">) {
  const row: UitestRunListRow = {
    caseId: 9,
    triggerType: "replay",
    status: "passed",
    passedSteps: 3,
    failedSteps: 0,
    totalSteps: 3,
    durationMs: 1500,
    error: null,
    startedAt: STARTED_AT,
    finishedAt: "2026-12-19T08:05:01.500Z",
    failureCategory: null,
    datasetIndex: null,
    attempt: null,
    caseName: "登录冒烟",
    folderId: 3,
    ...p,
  };
  return row;
}

const COUNTS = { passed: 2, failed: 1, error: 0, running: 0 };

function pageOf(total: number, rows: UitestRunListRow[]): UitestRunListPage {
  return { rows, total, counts: COUNTS };
}

/** 缺省的一页：42 通过、43 失败（AI 触发） */
const PAGE = pageOf(120, [
  runRow({ id: 42 }),
  runRow({
    id: 43,
    triggerType: "ai",
    status: "failed",
    passedSteps: 2,
    failedSteps: 1,
    failureCategory: "assertion",
  }),
]);

// —— 挂载壳 ——

type FetchPage = () => Promise<UitestRunListPage>;

interface HarnessProps {
  fetchPage: FetchPage;
  pageNo: number;
  /** 翻页期间拿上一页的数据顶着（页面的取数写法） */
  placeholder?: boolean;
  onRetry: () => void;
  onPageChange: (pageNo: number) => void;
  onOpenRun: (runId: number) => void;
}

/** 页面的替身：持有查询（键 caseRunsKey 的字面量），把 UseQueryResult 交给标签页 */
function Harness({
  fetchPage,
  pageNo,
  placeholder = true,
  onRetry,
  onPageChange,
  onOpenRun,
}: HarnessProps) {
  const query: UseQueryResult<UitestRunListPage> = useQuery({
    queryKey: ["uitest", "runs", "case", 9, pageNo],
    queryFn: fetchPage,
    retry: false,
    placeholderData: placeholder ? (previous) => previous : undefined,
  });
  return (
    <RunsTab
      query={query}
      pageNo={pageNo}
      onRetry={onRetry}
      onPageChange={onPageChange}
      onOpenRun={onOpenRun}
    />
  );
}

/** 回调替身 + 挂载；返回回调供断言 */
function mount(
  harness: Omit<HarnessProps, "onRetry" | "onPageChange" | "onOpenRun">,
) {
  const onRetry = vi.fn<() => void>();
  const onPageChange = vi.fn<(pageNo: number) => void>();
  const onOpenRun = vi.fn<(runId: number) => void>();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/module/ai/uitest/case/9?tab=runs"]}>
        <Harness
          {...harness}
          onRetry={onRetry}
          onPageChange={onPageChange}
          onOpenRun={onOpenRun}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, onRetry, onPageChange, onOpenRun, queryClient };
}

afterEach(cleanup);

describe("RunsTab 四态（DR44）", () => {
  it("读取中：runs-loading「正在读取运行记录…」，没有表格与分页；数据到了进就绪态", async () => {
    const pending = deferred<UitestRunListPage>();
    mount({ fetchPage: () => pending.promise, pageNo: 1 });
    expect(screen.getByTestId("runs-loading").textContent).toContain(
      "正在读取运行记录…",
    );
    expect(screen.queryByTestId("run-row-42")).toBeNull();
    expect(screen.queryByTestId("runs-page-info")).toBeNull();
    await act(async () => {
      pending.resolve(PAGE);
    });
    expect(await screen.findByTestId("run-row-42")).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
  });

  it("出错：runs-error「运行记录读取失败」带原因；「重试」回 onRetry（组件自己不取数）", async () => {
    const { onRetry } = mount({
      fetchPage: () => Promise.reject(new Error("数据库已关闭")),
      pageNo: 1,
    });
    const error = await screen.findByTestId("runs-error");
    expect(error.textContent).toContain("运行记录读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("run-row-42")).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("runs-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("空：runs-empty「还没有运行记录」；不出分页、不出读取态", async () => {
    mount({ fetchPage: async () => pageOf(0, []), pageNo: 1 });
    const empty = await screen.findByTestId("runs-empty");
    expect(empty.textContent).toContain("还没有运行记录");
    expect(screen.queryByTestId("runs-page-info")).toBeNull();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    expect(screen.queryByTestId("run-row-42")).toBeNull();
  });
});

describe("RunsTab 有数据时后台重取失败不惊动（头注的承诺；终审修复波 V-10 补测）", () => {
  it("数据到手后重取被拒：表格与分页照旧，不出错框、不回 onRetry", async () => {
    let fail = false;
    const fetchPage: FetchPage = async () => {
      if (fail) throw new Error("数据库已关闭");
      return PAGE;
    };
    const { queryClient, onRetry } = mount({ fetchPage, pageNo: 1 });
    await screen.findByTestId("run-row-42");
    fail = true;
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", "case", 9, 1],
      });
    });
    // React Query 的订阅通知经 setTimeout(0) 批量派发：等一个宏任务让组件跟上
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      queryClient.getQueryState(["uitest", "runs", "case", 9, 1])?.status,
    ).toBe("error");
    expect(screen.getByTestId("run-row-42")).toBeTruthy();
    expect(screen.getByTestId("runs-page-info").textContent).toBe(
      "第 1 / 3 页 · 共 120 条",
    );
    expect(screen.queryByTestId("runs-error")).toBeNull();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe("RunsTab 就绪（DR44，B3-15）", () => {
  it("表头七列没有「用例」；行上七格，状态格里的链接包着状态徽标", async () => {
    mount({ fetchPage: async () => PAGE, pageNo: 1 });
    await screen.findByTestId("run-row-42");
    expect(
      screen.getAllByRole("columnheader").map((th) => th.textContent),
    ).toEqual([
      "状态",
      "触发",
      "失败原因",
      "通过步数",
      "失败步数",
      "耗时",
      "开始时间",
    ]);
    const cells = within(screen.getByTestId("run-row-42")).getAllByRole("cell");
    expect(cells).toHaveLength(7);
    const link = screen.getByTestId("run-row-link-42");
    expect(cells[0]!.contains(link)).toBe(true);
    expect(link.getAttribute("href")).toBe("/module/ai/uitest/runs/42");
    expect(within(link).getByText("通过")).toBeTruthy();
    // 第二行是失败：红徽标，也在链接里
    expect(
      within(screen.getByTestId("run-row-link-43")).getByText("失败").className,
    ).toContain("destructive");
  });

  it("点第一行状态格里的链接 → onOpenRun(42) 恰一次（行处理器不重复导航）", async () => {
    const { onOpenRun } = mount({ fetchPage: async () => PAGE, pageNo: 1 });
    await screen.findByTestId("run-row-42");
    fireEvent.click(screen.getByTestId("run-row-link-42"));
    expect(onOpenRun).toHaveBeenCalledTimes(1);
    expect(onOpenRun).toHaveBeenCalledWith(42);
  });

  it("点行（不在链接上）→ onOpenRun(runId)", async () => {
    const { onOpenRun } = mount({ fetchPage: async () => PAGE, pageNo: 1 });
    await screen.findByTestId("run-row-42");
    fireEvent.click(
      within(screen.getByTestId("run-row-43")).getAllByRole("cell")[2]!,
    );
    expect(onOpenRun).toHaveBeenCalledTimes(1);
    expect(onOpenRun).toHaveBeenCalledWith(43);
  });

  it("分页：共 120 条、第 2 页 → 「第 2 / 3 页 · 共 120 条」；上一页 / 下一页回 1 / 3", async () => {
    const { onPageChange } = mount({ fetchPage: async () => PAGE, pageNo: 2 });
    await screen.findByTestId("run-row-42");
    expect(screen.getByTestId("runs-page-info").textContent).toBe(
      "第 2 / 3 页 · 共 120 条",
    );
    fireEvent.click(screen.getByTestId("runs-prev"));
    expect(onPageChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByTestId("runs-next"));
    expect(onPageChange).toHaveBeenLastCalledWith(3);
    expect(onPageChange).toHaveBeenCalledTimes(2);
  });
});

describe("RunsTab 越界页回拨（批 2 的 R-23）", () => {
  it("total 0、第 3 页：onPageChange(1)；回拨在途显示读取态，不闪空态；新页到了进就绪态", async () => {
    const pendingFirst = deferred<UitestRunListPage>();
    const onPageChange = vi.fn<(next: number) => void>();
    // 页面的替身：按回调改页码重挂（占位数据顶着上一份空的）
    function Stepping() {
      const [current, setCurrent] = useState(3);
      const query: UseQueryResult<UitestRunListPage> = useQuery({
        queryKey: ["uitest", "runs", "case", 9, current],
        queryFn: () =>
          current === 3 ? Promise.resolve(pageOf(0, [])) : pendingFirst.promise,
        retry: false,
        placeholderData: (previous) => previous,
      });
      return (
        <RunsTab
          query={query}
          pageNo={current}
          onRetry={() => {}}
          onPageChange={(next) => {
            onPageChange(next);
            setCurrent(next);
          }}
          onOpenRun={() => {}}
        />
      );
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Stepping />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(1));
    // 回拨后的第 1 页以第 3 页那份空数据为占位：读取态，不是空态
    expect(screen.getByTestId("runs-loading").textContent).toContain(
      "正在读取运行记录…",
    );
    expect(screen.queryByTestId("runs-empty")).toBeNull();
    await act(async () => {
      pendingFirst.resolve(PAGE);
    });
    expect(await screen.findByTestId("run-row-42")).toBeTruthy();
    expect(screen.queryByTestId("runs-loading")).toBeNull();
    // 页码已回 1，不再回拨
    expect(onPageChange).toHaveBeenCalledTimes(1);
  });

  it("页码在范围内但这一页为空（共 60 条的第 2 页）：不回拨，落空态", async () => {
    const { onPageChange } = mount({
      fetchPage: async () => pageOf(60, []),
      pageNo: 2,
    });
    expect(await screen.findByTestId("runs-empty")).toBeTruthy();
    expect(onPageChange).not.toHaveBeenCalled();
  });
});
