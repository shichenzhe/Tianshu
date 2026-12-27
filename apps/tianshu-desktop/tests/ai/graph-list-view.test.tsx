// @vitest-environment jsdom
/**
 * GraphListView 表格化（工作流列表第 1 批，设计 §5 / §11 第 1–3 条）：表格各列与
 * 「最近运行」的各种表现；搜索框按名称过滤、只有空白等于没搜、输入法合成期间不过滤；
 * 行上各走各的通道；批量模式；远程主机。真实 i18n（zh-CN）据文案断言；IPC 整体
 * 替身（invoke 按通道回数据）；运行抽屉换成本地替身（只看打开、传入的图与初始定位）。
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
import { MemoryRouter, useLocation } from "react-router-dom";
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
import {
  installRadixStubs,
  removeRadixStubs,
} from "../uitest/case-table-test-utils";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({ invoke, on: () => () => {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock(
  "../../src-react/domains/ai/orchestration/components/graph-run-drawer",
  () => ({
    // 同真抽屉的契约：open 为 false 时什么都不渲染
    default: (props: {
      graphId: number;
      initialSection: string;
      open: boolean;
    }) =>
      props.open ? (
        <div role="dialog" aria-label="run-drawer">
          {`run-drawer:${props.graphId}:${props.initialSection}`}
        </div>
      ) : null,
  }),
);

import "../../src-react/i18n";
import type {
  GraphLastRun,
  GraphRecord,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import GraphListView from "../../src-react/domains/ai/orchestration/views/GraphListView";

const DEGRADED_HINT =
  "这次运行里有节点出错后按默认值继续，运行记录里可以看是哪些节点";

const lastRun = (over: Partial<GraphLastRun> = {}): GraphLastRun => ({
  id: 11,
  status: "success",
  startedAt: "2026-12-25T08:00:00.000Z",
  durationMs: 1200,
  error: null,
  degraded: false,
  ...over,
});

const graph = (
  id: number,
  name: string,
  over: Partial<GraphRecord> = {},
): GraphRecord => ({
  id,
  name,
  graphJson: "{}",
  version: 1,
  enabled: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  nodeCount: 1,
  ...over,
});

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname}</p>;
}

function renderPage(rows: GraphRecord[]) {
  invoke.mockImplementation(async (channel: string) =>
    channel === "orchestration:list" ? rows : [],
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/module/ai/graphs"]}>
        <GraphListView />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

const rowOf = (id: number) => screen.getByTestId(`graph-row-${id}`);
const searchBox = () =>
  screen.getByRole("searchbox", { name: "搜索工作流名称" });

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
beforeEach(() => {
  invoke.mockReset();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("工作流列表表格", () => {
  it("表格渲染各列；最近运行：成功（带降级标记）/ 失败（悬停出原因）/ 没有运行记录", async () => {
    renderPage([
      graph(1, "日报", {
        description: "每天早上",
        lastRun: lastRun({ degraded: true }),
      }),
      graph(2, "周报", {
        lastRun: lastRun({ id: 12, status: "failed", error: "node:a x: y" }),
      }),
      graph(3, "月报"),
    ]);
    const table = await screen.findByRole("table");
    for (const name of ["名称", "节点", "最近运行", "启用", "操作"]) {
      expect(within(table).getByRole("columnheader", { name })).toBeTruthy();
    }
    const daily = rowOf(1);
    expect(within(daily).getByRole("button", { name: "日报" })).toBeTruthy();
    expect(within(daily).getByText("每天早上")).toBeTruthy();
    expect(within(daily).getByText("1 节点")).toBeTruthy();
    expect(within(daily).getByText("成功")).toBeTruthy();
    expect(within(daily).getByText("含降级节点").getAttribute("title")).toBe(
      DEGRADED_HINT,
    );
    expect(within(rowOf(2)).getByText("失败").getAttribute("title")).toBe(
      "node:a x: y",
    );
    expect(within(rowOf(3)).getByText("没有运行记录")).toBeTruthy();
  });

  it("最近一次是运行中 / 已挂起 / 已跳过：各出自己的徽标，那一格不空着", async () => {
    renderPage([
      graph(1, "甲", {
        lastRun: lastRun({ status: "running", durationMs: null }),
      }),
      graph(2, "乙", { lastRun: lastRun({ status: "interrupted" }) }),
      graph(3, "丙", { lastRun: lastRun({ status: "skipped" }) }),
    ]);
    await screen.findByRole("table");
    expect(within(rowOf(1)).getByText("运行中")).toBeTruthy();
    expect(within(rowOf(2)).getByText("已挂起")).toBeTruthy();
    expect(within(rowOf(3)).getByText("已跳过")).toBeTruthy();
  });

  it("最近运行成功且含降级节点：出降级小标记", async () => {
    renderPage([graph(1, "日报", { lastRun: lastRun({ degraded: true }) })]);
    await screen.findByRole("table");
    expect(within(rowOf(1)).getByTitle(DEGRADED_HINT).textContent).toBe(
      "含降级节点",
    );
  });

  it("最近运行失败且含降级节点：不出降级小标记（与运行记录弹窗同口径）", async () => {
    renderPage([
      graph(1, "日报", {
        lastRun: lastRun({
          status: "failed",
          degraded: true,
          error: "node:a x: y",
        }),
      }),
    ]);
    await screen.findByRole("table");
    // 失败的原因仍挂在状态徽标上；降级小标记不出
    expect(within(rowOf(1)).getByText("失败").getAttribute("title")).toBe(
      "node:a x: y",
    );
    expect(within(rowOf(1)).queryByTitle(DEGRADED_HINT)).toBeNull();
    expect(within(rowOf(1)).queryByText("含降级节点")).toBeNull();
  });

  it("搜索框按名称过滤；只有空白字符等于没搜；没有匹配时给提示、不出表", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    fireEvent.change(searchBox(), { target: { value: "周" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-1")).toBeNull());
    expect(rowOf(2)).toBeTruthy();
    fireEvent.change(searchBox(), { target: { value: "   " } });
    await waitFor(() => expect(screen.getByTestId("graph-row-1")).toBeTruthy());
    fireEvent.change(searchBox(), { target: { value: "xyz" } });
    expect(await screen.findByText("没有匹配「xyz」的工作流")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("输入法合成期间不过滤，上屏后一次过滤到位", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    const box = searchBox();
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "周" } });
    expect(screen.getByTestId("graph-row-1")).toBeTruthy();
    fireEvent.compositionEnd(box, { target: { value: "周" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-1")).toBeNull());
    expect(rowOf(2)).toBeTruthy();
  });

  it("行上的操作各走各的通道：名称进编辑器、运行与运行记录打开运行抽屉、导出、启停、删除", async () => {
    renderPage([graph(7, "日报")]);
    await screen.findByRole("table");
    const row = rowOf(7);
    fireEvent.click(within(row).getByRole("button", { name: "日报" }));
    expect(screen.getByTestId("location").textContent).toBe(
      "/module/ai/graphs/7",
    );
    fireEvent.click(within(row).getByRole("button", { name: "运行" }));
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:7:input",
    );
    fireEvent.click(within(row).getByRole("button", { name: "运行记录" }));
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:7:history",
    );
    fireEvent.click(within(row).getByRole("button", { name: "导出 JSON" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:exportWorkflow", {
        name: "日报",
        graphJson: "{}",
      }),
    );
    fireEvent.click(
      within(row).getByRole("switch", { name: "启用或停用工作流" }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:toggle", 7, false),
    );
    fireEvent.click(within(row).getByRole("button", { name: "删除" }));
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:delete", 7),
    );
  });

  it("批量模式：最左多一列复选框、行点击切换选中、行内操作与开关不出", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(screen.getByRole("checkbox", { name: "选择 日报" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "运行" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(rowOf(1));
    expect(screen.getByText("已选 1 个")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 日报" }));
    expect(screen.getByText("已选 0 个")).toBeTruthy();
  });

  it("远程主机：最近运行一列是「—」、不出「导出 JSON」「导入」「批量管理」，其余照常", async () => {
    renderPage([graph(1, "日报", { lastRun: lastRun() }), graph(2, "周报")]);
    await screen.findByRole("table");
    act(() =>
      useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } }),
    );
    expect(within(rowOf(1)).getByText("—")).toBeTruthy();
    expect(within(rowOf(2)).getByText("—")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "导出 JSON" })).toBeNull();
    expect(screen.queryByRole("button", { name: "导入" })).toBeNull();
    expect(screen.queryByRole("button", { name: "批量管理" })).toBeNull();
    expect(within(rowOf(1)).getByRole("button", { name: "运行" })).toBeTruthy();
  });

  it("没有图时的空态：「导入」只在本地主机出，新建与模板照常", async () => {
    renderPage([]);
    expect(await screen.findByText("暂无工作流")).toBeTruthy();
    expect(screen.getByRole("button", { name: "导入" })).toBeTruthy();
    cleanup();
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    renderPage([]);
    expect(await screen.findByText("暂无工作流")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "导入" })).toBeNull();
    expect(screen.getByRole("button", { name: "去创建" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "从模板新建" })).toBeTruthy();
  });

  it("抽屉开着的时候列表重取（任何运行开始 / 结束）：抽屉不关", async () => {
    const client = renderPage([graph(1, "日报")]);
    await screen.findByRole("table");
    fireEvent.click(within(rowOf(1)).getByRole("button", { name: "运行" }));
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:1:input",
    );
    invoke.mockClear();
    // 重取带回一行新图，让「界面已经换成重取结果」有一处看得见的地方
    invoke.mockImplementation(async (channel: string) =>
      channel === "orchestration:list"
        ? [graph(1, "日报"), graph(2, "周报")]
        : [],
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["orchestration", "graphs"] });
    });
    // React Query 把变化通知给界面排在下一个宏任务：等到列表真的换成了重取的
    // 数据再断言，否则「抽屉还在」只是界面还没重渲染
    await screen.findByTestId("graph-row-2");
    expect(invoke).toHaveBeenCalledWith("orchestration:list");
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:1:input",
    );
  });

  it("行里的控件都落在单元格里：<tr> 的直接子元素只有 <td>（开关、按钮不直接挂在行下），批量模式列数不变", async () => {
    renderPage([graph(1, "日报")]);
    await screen.findByRole("table");
    const cellTags = () =>
      Array.from(rowOf(1).children, (cell) => cell.tagName);
    expect(cellTags()).toEqual(["TD", "TD", "TD", "TD", "TD"]);
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(cellTags()).toEqual(["TD", "TD", "TD", "TD", "TD", "TD"]);
  });

  it("非批量模式的行不可点：不出悬停底色；批量模式整行可点", async () => {
    renderPage([graph(1, "日报")]);
    await screen.findByRole("table");
    expect(rowOf(1).className).toContain("hover:bg-transparent");
    expect(rowOf(1).className).not.toContain("hover:bg-primary/4");
    expect(rowOf(1).className).not.toContain("cursor-pointer");
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(rowOf(1).className).toContain("cursor-pointer");
    expect(rowOf(1).className).not.toContain("hover:bg-transparent");
  });

  it("批量模式下复选框格整格可点：点格子的留白切换选中，点复选框只切换一次", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    fireEvent.click(rowOf(1).children[0]);
    expect(screen.getByText("已选 1 个")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 日报" }));
    expect(screen.getByText("已选 0 个")).toBeTruthy();
  });

  it("批量模式下名称不带链接式悬停；非批量模式下名称按钮才有", async () => {
    renderPage([graph(1, "日报")]);
    await screen.findByRole("table");
    const nameButton = within(rowOf(1)).getByRole("button", { name: "日报" });
    expect(nameButton.className).toContain("hover:underline");
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    const nameText = within(rowOf(1)).getByText("日报");
    expect(nameText.tagName).toBe("P");
    expect(nameText.className).not.toMatch(/\bhover:/);
  });

  it("搜索不分大小写：搜 deploy 与 API 都只剩 Deploy API，搜 日报 只剩日报", async () => {
    renderPage([graph(1, "Deploy API"), graph(2, "日报")]);
    await screen.findByRole("table");
    // 三步轮着换：每一步都是从「只剩另一个」切过来，断言不会空过
    fireEvent.change(searchBox(), { target: { value: "deploy" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-2")).toBeNull());
    expect(rowOf(1)).toBeTruthy();
    fireEvent.change(searchBox(), { target: { value: "日报" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-1")).toBeNull());
    expect(rowOf(2)).toBeTruthy();
    fireEvent.change(searchBox(), { target: { value: "API" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-2")).toBeNull());
    expect(rowOf(1)).toBeTruthy();
  });
});
