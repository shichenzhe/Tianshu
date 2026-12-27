// @vitest-environment jsdom
/**
 * 运行抽屉的「最近运行」表（工作流列表第 2 批）：紧凑表格——时间 / 触发方式 / 耗时 / 状态 / 查看；
 * 点行（或「查看」）把那次运行交给抽屉载入；选中的行标出来；超过一页才出翻页条。
 * 带输入的行多一个「用相同输入再跑一次」（第 3 批），只把输入交给抽屉、不触发行点击。
 * 「带着输入」看这一行的输入里有没有当前声明的字段带着值（合并后补充修复，
 * 2026-12-27）：事件 / webhook 触发的运行存的往往不是工作流的变量，这样的行不出按钮。
 * 真实 i18n（zh-CN）据文案断言。
 */
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const api = vi.hoisted(() => ({ runs: vi.fn() }));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: { runs: api.runs },
  }),
);

import "../../src-react/i18n";
import type { RunRecord } from "../../src-react/domains/ai/automation/api/automation.api";
import type { GraphRunPage } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import type { NormalizedInputField } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import { GraphRunDrawerHistory } from "../../src-react/domains/ai/orchestration/components/graph-run-drawer-history";

/** 图声明的变量：必填字符串 q、数字 n（字段对象的形状同 NormalizedInputField）。
 *  第二轮起声明字段的值按入口归一的规则转回——字符串字段遇上数字值（{"q":1}）会转成
 *  "1" 而算带着输入，「转不回」的行要用数字字段配非数字文本 */
const FIELDS: NormalizedInputField[] = [
  { key: "q", type: "string", required: true },
  { key: "n", type: "number", required: false },
];

const row = (id: number, over: Partial<RunRecord> = {}): RunRecord => ({
  id,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "success",
  durationMs: 1200,
  startedAt: "2026-12-26T08:00:00.000Z",
  ...over,
});

/** 一次成功、但节点 a 降级过的运行轨迹 */
const degradedTrace = (nodeId: string): string =>
  JSON.stringify([
    {
      id: nodeId,
      name: nodeId,
      status: "success",
      startedAt: "2026-12-26T08:00:00.000Z",
      durationMs: 10,
      fallback: { code: "timeout", message: "超时" },
    },
  ]);

function mount(
  selectedRunId: number | null = null,
  extra: Partial<ComponentProps<typeof GraphRunDrawerHistory>> = {},
) {
  const onPick = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <GraphRunDrawerHistory
        graphId={7}
        fields={FIELDS}
        selectedRunId={selectedRunId}
        onPick={onPick}
        {...extra}
      />
    </QueryClientProvider>,
  );
  return { onPick, client };
}

const tableRow = (id: number) => screen.getByTestId(`drawer-run-${id}`);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("GraphRunDrawerHistory", () => {
  it("表头四列；每行的触发方式；失败的徽标悬停是原因；降级过的多一枚标记；一页放得下不出翻页条", async () => {
    api.runs.mockResolvedValue({
      total: 3,
      items: [
        row(100),
        row(99, {
          status: "failed",
          error: "node:b x: boom",
          triggerType: "schedule",
          taskId: 3,
        }),
        row(98, { graphTrace: degradedTrace("a") }),
      ],
    });
    mount();
    const table = await screen.findByRole("table");
    for (const name of ["触发时间", "触发方式", "耗时", "状态"]) {
      expect(within(table).getByRole("columnheader", { name })).toBeTruthy();
    }
    expect(tableRow(100).textContent).toContain("手动");
    expect(tableRow(99).textContent).toContain("定时");
    expect(within(tableRow(99)).getByText("失败").getAttribute("title")).toBe(
      "node:b x: boom",
    );
    expect(
      within(tableRow(98)).getByText("含降级节点").getAttribute("title"),
    ).toBe("a：timeout: 超时");
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  });

  it("点行、点「查看」都把那次运行交给 onPick（「查看」不重复触发）；选中的行标出来", async () => {
    api.runs.mockResolvedValue({ total: 2, items: [row(100), row(99)] });
    const { onPick } = mount(99);
    await screen.findByRole("table");
    expect(tableRow(99).getAttribute("data-selected")).toBe("true");
    expect(tableRow(100).getAttribute("data-selected")).toBe("false");
    fireEvent.click(tableRow(100));
    fireEvent.click(
      within(tableRow(100)).getByRole("button", { name: "查看" }),
    );
    expect(onPick.mock.calls).toEqual([[100], [100]]);
  });

  it("没有记录：一句空态，不出表", async () => {
    api.runs.mockResolvedValue({ total: 0, items: [] });
    mount();
    expect(await screen.findByText("暂无运行记录")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("超过一页才出翻页条：到头的按钮禁用，翻页按页号重取", async () => {
    api.runs.mockResolvedValue({
      total: 21,
      items: Array.from({ length: 20 }, (_, i) => row(200 - i)),
    });
    mount();
    await screen.findByRole("table");
    expect(screen.getByText("第 1 / 2 页")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "上一页" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() => expect(api.runs).toHaveBeenCalledWith(7, 2));
  });

  // —— 以下是简报四条之外补的用例（钉简报 Interfaces 里写了、上面四条没覆盖的行为）——

  it("挂起的运行：徽标的悬停是「等待审批」", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [row(97, { status: "interrupted" })],
    });
    mount();
    const table = await screen.findByRole("table");
    expect(within(table).getByText("已挂起").getAttribute("title")).toBe(
      "等待审批",
    );
  });

  it("查询还没回来时什么都不出——不先闪一句空态；回来后再出表", async () => {
    let resolvePage: (page: GraphRunPage) => void = () => {};
    api.runs.mockReturnValue(
      new Promise<GraphRunPage>((resolve) => {
        resolvePage = resolve;
      }),
    );
    mount();
    expect(screen.queryByText("暂无运行记录")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    resolvePage({ total: 1, items: [row(100)] });
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  it("翻到末页：页码跟着走，下一页禁用、上一页可点", async () => {
    api.runs.mockResolvedValue({
      total: 21,
      items: Array.from({ length: 20 }, (_, i) => row(200 - i)),
    });
    mount();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 2 / 2 页")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "下一页" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "上一页" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("取数被拒：一句带原因的出错文案（destructive 色），不出表、不出空态句、不出翻页条", async () => {
    api.runs.mockRejectedValue(new Error("库打不开"));
    mount();
    const line = await screen.findByText("运行记录读取失败：库打不开");
    expect(line.className).toContain("text-destructive");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("暂无运行记录")).toBeNull();
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
    // 第 1 页出错没有上一页可回：不出「上一页」
    expect(screen.queryByRole("button", { name: "上一页" })).toBeNull();
  });

  it("翻页被拒：同样换成出错文案，不留着上一页的表充数", async () => {
    api.runs.mockResolvedValueOnce({
      total: 21,
      items: Array.from({ length: 20 }, (_, i) => row(200 - i)),
    });
    api.runs.mockRejectedValueOnce(new Error("断线"));
    mount();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("运行记录读取失败：断线")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("后台重取被拒：已经取到的表留在屏幕上，不换成出错文案", async () => {
    api.runs.mockResolvedValueOnce({ total: 2, items: [row(100), row(99)] });
    api.runs.mockRejectedValueOnce(new Error("刷新断线"));
    const { client } = mount();
    await screen.findByRole("table");
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ["orchestration", "runs", 7],
      });
      // 取数落定时状态已是 error，但 React Query 把变化通知给界面排在下一个
      // 宏任务——让出去，等界面处理完再断言（否则断言跑在重渲染之前）
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(tableRow(100)).toBeTruthy();
    expect(tableRow(99)).toBeTruthy();
    expect(screen.queryByText("运行记录读取失败：刷新断线")).toBeNull();
    // 自证重取确实发生并且失败了——否则键写错或替身没生效时这条用例会空绿
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(client.getQueryState(["orchestration", "runs", 7, 1])?.status).toBe(
      "error",
    );
  });

  it("翻到第 2 页被拒：出错原因下面有「上一页」，点它回到第 1 页的表", async () => {
    api.runs.mockResolvedValue({
      total: 21,
      items: Array.from({ length: 20 }, (_, i) => row(200 - i)),
    });
    api.runs.mockResolvedValueOnce({
      total: 21,
      items: Array.from({ length: 20 }, (_, i) => row(200 - i)),
    });
    api.runs.mockRejectedValueOnce(new Error("断线"));
    mount();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("运行记录读取失败：断线")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(tableRow(200)).toBeTruthy();
    expect(screen.queryByText("运行记录读取失败：断线")).toBeNull();
  });

  it("带输入的行多一个「用相同输入再跑一次」：点了把输入与工作空间交给 onRerunInputs，不触发行点击；没带输入的行、输入坏了的行不出", async () => {
    api.runs.mockResolvedValue({
      total: 3,
      items: [
        row(1, { inputJson: '{"q":"早报"}', workspaceId: 9 }),
        row(2),
        row(3, { inputJson: '{"截断的' }),
      ],
    } as never);
    const onRerunInputs = vi.fn();
    const { onPick } = mount(null, { onRerunInputs });
    // 运行记录是异步到的：tableRow 是同步查询，先等这一行出来
    await screen.findByTestId("drawer-run-1");
    fireEvent.click(
      await within(tableRow(1)).findByRole("button", {
        name: "用相同输入再跑一次",
      }),
    );
    expect(onRerunInputs).toHaveBeenCalledWith({ q: "早报" }, 9);
    expect(onPick).not.toHaveBeenCalled();
    for (const id of [2, 3]) {
      expect(
        within(tableRow(id)).queryByRole("button", {
          name: "用相同输入再跑一次",
        }),
      ).toBeNull();
    }
  });

  it("没给 onRerunInputs（调用方不要这个入口）：带输入的行也不出按钮", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [row(1, { inputJson: '{"q":"早报"}' })],
    } as never);
    mount();
    // 运行记录是异步到的：tableRow 是同步查询，先等这一行出来
    await screen.findByTestId("drawer-run-1");
    expect(
      within(tableRow(1)).queryByRole("button", {
        name: "用相同输入再跑一次",
      }),
    ).toBeNull();
  });

  // —— 以下合并后补充修复（2026-12-27）：按钮出不出看这一行的输入对不对得上当前声明的字段 ——

  it("输入对不上工作流变量的行不出「用相同输入再跑一次」：事件触发的运行存的是事件载荷、转不回的值也不算", async () => {
    api.runs.mockResolvedValue({
      total: 2,
      items: [
        row(1, { triggerType: "event", inputJson: '{"outcome":"success"}' }),
        row(2, { inputJson: '{"n":"abc"}' }),
      ],
    });
    mount(null, { onRerunInputs: vi.fn() });
    await screen.findByTestId("drawer-run-1");
    for (const id of [1, 2]) {
      expect(
        within(tableRow(id)).queryByRole("button", {
          name: "用相同输入再跑一次",
        }),
      ).toBeNull();
    }
  });

  it("这一页全是输入对不上的行：表头末列不加宽（宽度跟着这一页有没有可再跑的行走）", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [
        row(1, { triggerType: "event", inputJson: '{"outcome":"success"}' }),
      ],
    });
    mount(null, { onRerunInputs: vi.fn() });
    const table = await screen.findByRole("table");
    expect(table.querySelector("thead th:last-child")?.className).not.toContain(
      "w-64",
    );
  });

  it("webhook 形态的行（请求体的键里正好有声明的变量）照出按钮：点了交给 onRerunInputs 的是整个对象与那一行的工作空间；表头末列加宽", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [
        row(1, {
          triggerType: "webhook",
          inputJson: '{"body":"x","q":"早报"}',
          workspaceId: 9,
        }),
      ],
    });
    const onRerunInputs = vi.fn();
    const { onPick } = mount(null, { onRerunInputs });
    await screen.findByTestId("drawer-run-1");
    fireEvent.click(
      within(tableRow(1)).getByRole("button", {
        name: "用相同输入再跑一次",
      }),
    );
    expect(onRerunInputs).toHaveBeenCalledWith({ body: "x", q: "早报" }, 9);
    expect(onPick).not.toHaveBeenCalled();
    const table = screen.getByRole("table");
    expect(table.querySelector("thead th:last-child")?.className).toContain(
      "w-64",
    );
  });
});
