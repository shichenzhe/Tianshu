// @vitest-environment jsdom
/**
 * 运行查看器标签壳与网络 / DOM / 步骤详情三个标签（DR 批2 Task 5；规格
 * DR31，裁定 R-13、R-15）：
 * - 标签壳：四个内联 role="tab" 按钮（run-view-tab-<key> + aria-selected）；
 *   DR 批4 Task 13 起标签栏是共用基件 components/tab-bar（键盘走位与面板关联，
 *   P3-104——基件自身由 tab-bar.test 核，这里核接进查看器之后的行为）；trace 为
 *   null 的终态运行留「截图」「步骤详情」+「这次运行没有诊断数据」（P3-111：
 *   步骤详情不依赖 trace）；运行中只剩「截图」+ 结束后可看的说明；trace 读取
 *   失败给 run.traceLoadFailed、四个标签照常而网络 / DOM 是空态；换选中的步
 *   标签不动（R-13 的推论）；
 * - 焦点行的 trace 步决定 DOM 与步骤详情的内容（R-13）——块步取第一条失败的
 *   子行，不取最后一行；「网络」标签对块步取组内每一行配对的 trace 步的
 *   network 并集（V-I1：通过的块焦点行是汇总行，汇总行恒无请求）；
 * - NetworkTab：请求一行一条（方法 / 状态码 / 耗时 / 地址），列表为空给
 *   一行说明；下面可展开「本次运行的全部请求（N）」——列表展开才渲染、
 *   自带 testid、0 条时不出折叠器；
 * - DomTab：aria 快照进 pre，没有给「只有失败的步骤会保存 DOM 快照」；
 * - StepDetailTab：步骤 JSON（可复制）、开始时间、耗时、结果原文、
 *   AI 复核结论（AI 判定批 2，AJ17：已复核——reviewStatus 三态之一——
 *   的行才出「AI 复核」Fact，未复核的行不出）。
 * api mock 只留 readScreenshot / setBaseline（截图标签会读图）；sonner
 * toast mock；jsdom 无原生 clipboard，桩在 beforeEach；真实 i18n（zh-CN）。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestTrace } from "@tianshu/core/uitest/runner";
import type {
  UitestRunStatus,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import {
  groupRunSteps,
  type StepGroup,
} from "../../src-react/domains/ai/uitest/lib/run-viewer";
import type { TraceLoadState } from "../../src-react/domains/ai/uitest/components/TraceStepSection";
import { DomTab } from "../../src-react/domains/ai/uitest/components/run-viewer/dom-tab";
import { NetworkTab } from "../../src-react/domains/ai/uitest/components/run-viewer/network-tab";
import { StepDetailTab } from "../../src-react/domains/ai/uitest/components/run-viewer/step-detail-tab";
import { RunViewer } from "../../src-react/domains/ai/uitest/components/run-viewer/run-viewer";
import "../../src-react/i18n";
import { makeStepRow } from "./run-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { readScreenshot: vi.fn(), setBaseline: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const RUN_ID = 5;
const CASE_ID = 12;
const FAILED_DETAIL = "元素未找到：登录按钮";
const ARIA = '- button "登录"';

function stepRow(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow {
  return makeStepRow(stepIndex, { runId: RUN_ID, ...overrides });
}

const SNAPSHOT = [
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
    args: {},
  },
] satisfies readonly UitestStep[];

const ROWS: UitestStepRow[] = [
  stepRow(0, { stepKind: "goto" }),
  stepRow(1, {
    action: "click",
    status: "failed",
    detail: FAILED_DETAIL,
    durationMs: 300,
    screenshotPath: "uitest/runs/5/step-1.png",
  }),
  stepRow(2, { stepKind: "expect", status: "skipped", durationMs: 0 }),
];
const GROUPS = groupRunSteps(ROWS, SNAPSHOT);

/** 网络条目：B 是失败步的 POST（500）、C 没有状态码（无响应） */
const ENTRY_A = {
  ts: 1,
  url: "https://a.test/login",
  method: "GET",
  status: 200,
  durationMs: 12,
};
const ENTRY_B = {
  ts: 2,
  url: "https://a.test/api/login",
  method: "POST",
  status: 500,
  durationMs: 34,
};
const ENTRY_C = {
  ts: 3,
  url: "https://a.test/logo.png",
  method: "GET",
  durationMs: 5,
};
const ENTRY_D = {
  ts: 4,
  url: "https://a.test/after",
  method: "GET",
  status: 200,
};

const TRACE: UitestTrace = {
  version: 1,
  runId: RUN_ID,
  caseId: CASE_ID,
  finishedAt: 9,
  steps: [
    {
      index: 0,
      kind: "goto",
      status: "passed",
      durationMs: 20,
      network: [ENTRY_A],
    },
    {
      index: 1,
      kind: "act",
      action: "click",
      status: "failed",
      detail: FAILED_DETAIL,
      durationMs: 300,
      ariaSnapshot: ARIA,
      network: [ENTRY_B, ENTRY_C],
    },
    { index: 2, kind: "expect", status: "skipped", durationMs: 0, network: [] },
  ],
  network: [ENTRY_A, ENTRY_B, ENTRY_C, ENTRY_D],
  networkBuffered: 4,
};

/** 块步夹具（EN3 平铺：子行与父步同 stepIndex）：第一条子步失败、第二条跳过
 *  ——焦点行是失败的那条，不是最后一行 */
const LOOP_SNAPSHOT = [
  {
    kind: "loop",
    over: "rows",
    steps: [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: ".del" }],
      },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: ".ok" }],
      },
    ],
  },
] satisfies readonly UitestStep[];
const LOOP_ROWS: UitestStepRow[] = [
  stepRow(0, {
    id: 11,
    action: "click",
    status: "failed",
    detail: "元素未找到：.del",
    durationMs: 100,
  }),
  stepRow(0, { id: 12, action: "click", status: "skipped", durationMs: 0 }),
];
const LOOP_TRACE: UitestTrace = {
  ...TRACE,
  steps: [
    {
      index: 0,
      kind: "act",
      action: "click",
      status: "failed",
      durationMs: 100,
      ariaSnapshot: ARIA,
      network: [ENTRY_B],
    },
    {
      index: 0,
      kind: "act",
      action: "click",
      status: "skipped",
      durationMs: 0,
      network: [],
    },
  ],
};

/** 通过的循环块（EN3 平铺）：两条子行 + 末尾的汇总行——焦点行是汇总行，而
 *  汇总行的 trace 步按构造恒无请求（执行核对块摘要给 network: []；V-I1） */
const PASSED_LOOP_ROWS: UitestStepRow[] = [
  stepRow(0, { id: 21, action: "click", durationMs: 100 }),
  stepRow(0, { id: 22, action: "click", durationMs: 80 }),
  stepRow(0, { id: 23, stepKind: "loop", durationMs: 180, detail: "共 2 轮" }),
];
const PASSED_LOOP_TRACE: UitestTrace = {
  ...TRACE,
  steps: [
    {
      index: 0,
      kind: "act",
      action: "click",
      status: "passed",
      durationMs: 100,
      network: [ENTRY_A],
    },
    {
      index: 0,
      kind: "act",
      action: "click",
      status: "passed",
      durationMs: 80,
      network: [ENTRY_B, ENTRY_C],
    },
    { index: 0, kind: "loop", status: "passed", durationMs: 180, network: [] },
  ],
};

const TAB_KEYS = ["screenshot", "network", "dom", "detail"] as const;
const ALL_TAB_IDS = TAB_KEYS.map((key) => `run-view-tab-${key}`);

interface ViewerInput {
  steps?: UitestStepRow[];
  group: StepGroup;
  trace: UitestTrace | null;
  traceState: TraceLoadState;
  runStatus: UitestRunStatus;
}

function renderViewer(input: ViewerInput) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrap = (current: ViewerInput) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RunViewer
          runId={RUN_ID}
          caseId={CASE_ID}
          steps={current.steps ?? ROWS}
          group={current.group}
          trace={current.trace}
          traceState={current.traceState}
          runStatus={current.runStatus}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const utils = render(wrap(input));
  return { rerenderViewer: (next: ViewerInput) => utils.rerender(wrap(next)) };
}

const tabIds = () =>
  screen.getAllByRole("tab").map((tab) => tab.getAttribute("data-testid"));

/** 唯一选中的标签的 testid（恰一个选中） */
function selectedTab(): string | null {
  const selected = screen
    .getAllByRole("tab")
    .filter((tab) => tab.getAttribute("aria-selected") === "true");
  expect(selected).toHaveLength(1);
  return selected[0]!.getAttribute("data-testid");
}

beforeEach(() => {
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(UitestApi.readScreenshot).mockReset().mockResolvedValue("QUJD");
  vi.mocked(UitestApi.setBaseline).mockReset().mockResolvedValue({ ok: true });
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
});

afterEach(cleanup);

describe("RunViewer 标签（DR31）", () => {
  it("四个标签；点哪个显示哪个；焦点行的 trace 步决定网络 / DOM 的内容（R-13）", async () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    expect(tabIds()).toEqual(ALL_TAB_IDS);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "截图",
      "网络",
      "DOM 快照",
      "步骤详情",
    ]);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    // 面板的可访问名指向选中的那个标签（aria-labelledby → 选中 tab 的 id）
    const labelledBy = () =>
      screen.getByRole("tabpanel").getAttribute("aria-labelledby");
    expect(labelledBy()).toBe("run-view-tab-screenshot");
    expect(document.getElementById(labelledBy()!)?.textContent).toBe("截图");
    // 默认停在「截图」：焦点行（失败步）的截图
    expect(selectedTab()).toBe("run-view-tab-screenshot");
    expect(await screen.findByTestId("run-step-shot")).toBeTruthy();

    // 网络：焦点行的 trace 步——两条请求（第 0 步的那条不在里面）；「全部
    // 请求」折叠器收起时列表不在 DOM 里（按需渲染），展开才出
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    expect(selectedTab()).toBe("run-view-tab-network");
    expect(labelledBy()).toBe("run-view-tab-network");
    expect(screen.queryByTestId("run-step-shot")).toBeNull();
    const stepList = screen.getByTestId("trace-network-list");
    expect(within(stepList).getAllByRole("listitem")).toHaveLength(2);
    expect(stepList.textContent).toContain("POST");
    expect(stepList.textContent).toContain("https://a.test/api/login");
    expect(stepList.textContent).not.toContain("https://a.test/login");
    expect(screen.getByText("本次运行的全部请求（4）")).toBeTruthy();
    expect(screen.queryByTestId("run-view-network-all")).toBeNull();
    fireEvent.click(screen.getByText("本次运行的全部请求（4）"));
    expect(
      within(screen.getByTestId("run-view-network-all")).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(4);

    // DOM：焦点行的 aria 快照
    fireEvent.click(screen.getByTestId("run-view-tab-dom"));
    expect(selectedTab()).toBe("run-view-tab-dom");
    expect(screen.queryAllByTestId("trace-network-list")).toHaveLength(0);
    expect(screen.getByTestId("run-view-dom").textContent).toBe(ARIA);

    // 步骤详情：步骤快照 JSON + 结果原文
    fireEvent.click(screen.getByTestId("run-view-tab-detail"));
    expect(selectedTab()).toBe("run-view-tab-detail");
    expect(screen.queryByTestId("run-view-dom")).toBeNull();
    expect(screen.getByTestId("run-view-step-json").textContent).toBe(
      JSON.stringify(SNAPSHOT[1], null, 2),
    );
    expect(screen.getByTestId("run-view-step-detail").textContent).toBe(
      FAILED_DETAIL,
    );
  });

  it("块步：焦点行是第一条失败的子行——网络 / DOM 取它的 trace 步，不取最后一行（R-13）", async () => {
    renderViewer({
      steps: LOOP_ROWS,
      group: groupRunSteps(LOOP_ROWS, LOOP_SNAPSHOT)[0]!,
      trace: LOOP_TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    expect(await screen.findByTestId("run-view-tab-network")).toBeTruthy();
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    // 取的是失败子行（occurrence 0）；若错取最后一行（跳过的子行）会是空态
    const stepList = screen.getByTestId("trace-network-list");
    expect(within(stepList).getAllByText("POST")).toHaveLength(1);
    expect(screen.queryByText("这一步没有网络请求")).toBeNull();
    fireEvent.click(screen.getByTestId("run-view-tab-dom"));
    expect(screen.getByTestId("run-view-dom").textContent).toBe(ARIA);
  });

  it("通过的循环块：「网络」标签列出各子行的请求（按行序），不是「这一步没有网络请求」——汇总行的 trace 步恒无请求，焦点行不管网络（V-I1）", async () => {
    renderViewer({
      steps: PASSED_LOOP_ROWS,
      group: groupRunSteps(PASSED_LOOP_ROWS, LOOP_SNAPSHOT)[0]!,
      trace: PASSED_LOOP_TRACE,
      traceState: "ready",
      runStatus: "passed",
    });
    await screen.findByTestId("run-view-tab-network");
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    expect(screen.queryByText("这一步没有网络请求")).toBeNull();
    // 两条子行的请求依次列出（第 1 行 1 条、第 2 行 2 条），汇总行没有请求
    const items = within(screen.getByTestId("trace-network-list")).getAllByRole(
      "listitem",
    );
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("https://a.test/login"),
      expect.stringContaining("https://a.test/api/login"),
      expect.stringContaining("https://a.test/logo.png"),
    ]);
    // DOM 仍按焦点行（汇总行，没有 aria 快照）：焦点行只管截图 / DOM / 步骤详情
    fireEvent.click(screen.getByTestId("run-view-tab-dom"));
    expect(screen.getByText("只有失败的步骤会保存 DOM 快照")).toBeTruthy();
  });

  it("整组都没有请求：仍是「这一步没有网络请求」，「全部请求」折叠器照常（别处的请求在它里面）", async () => {
    renderViewer({
      steps: PASSED_LOOP_ROWS,
      group: groupRunSteps(PASSED_LOOP_ROWS, LOOP_SNAPSHOT)[0]!,
      trace: {
        ...PASSED_LOOP_TRACE,
        steps: PASSED_LOOP_TRACE.steps.map((step) => ({
          ...step,
          network: [],
        })),
      },
      traceState: "ready",
      runStatus: "passed",
    });
    await screen.findByTestId("run-view-tab-network");
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    expect(screen.getByText("这一步没有网络请求")).toBeTruthy();
    expect(screen.queryByTestId("trace-network-list")).toBeNull();
    expect(screen.getByText("本次运行的全部请求（4）")).toBeTruthy();
  });

  it("方向键切标签（P3-104）：→ 移到下一个并选中，← 回到上一个", () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    const screenshot = screen.getByTestId("run-view-tab-screenshot");
    screenshot.focus();
    fireEvent.keyDown(screenshot, { key: "ArrowRight" });
    const network = screen.getByTestId("run-view-tab-network");
    expect(selectedTab()).toBe("run-view-tab-network");
    expect(document.activeElement).toBe(network);
    fireEvent.keyDown(network, { key: "ArrowLeft" });
    expect(selectedTab()).toBe("run-view-tab-screenshot");
    expect(document.activeElement).toBe(screenshot);
  });

  it("与面板关联（P3-104）：四个 tab 的 aria-controls 指向同一个面板；选中的 0、其余 -1", () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    const tabs = screen.getAllByRole("tab");
    const panelIds = new Set(
      tabs.map((tab) => tab.getAttribute("aria-controls")),
    );
    expect([...panelIds]).toHaveLength(1);
    expect(screen.getByRole("tabpanel").id).toBe([...panelIds][0]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it("键盘可达（DR 批4 修复波 C1-10；P3-104 留到修复波的两件）：tablist 有可访问名「运行查看器」；面板 tabIndex 0——每个标签的下一站是面板本身，方向键能滚它", () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    expect(screen.getByRole("tablist", { name: "运行查看器" })).toBeTruthy();
    expect(screen.getByRole("tabpanel").tabIndex).toBe(0);
  });

  it("缺档时「步骤详情」照常可看（P3-111）：步骤快照与结果行不依赖 trace", () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "absent",
      runStatus: "failed",
    });
    expect(tabIds()).toEqual([
      "run-view-tab-screenshot",
      "run-view-tab-detail",
    ]);
    fireEvent.click(screen.getByTestId("run-view-tab-detail"));
    expect(selectedTab()).toBe("run-view-tab-detail");
    expect(screen.getByTestId("run-view-step-json").textContent).toBe(
      JSON.stringify(SNAPSHOT[1], null, 2),
    );
  });

  it("trace 为 null（旧运行 / 验证运行）：留「截图」「步骤详情」，下面一行「这次运行没有诊断数据」（R-15；P3-111）", async () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "absent",
      runStatus: "failed",
    });
    expect(tabIds()).toEqual([
      "run-view-tab-screenshot",
      "run-view-tab-detail",
    ]);
    expect(selectedTab()).toBe("run-view-tab-screenshot");
    expect(screen.getByText("这次运行没有诊断数据")).toBeTruthy();
    expect(screen.getByTestId("run-view-tab-screenshot").textContent).toBe(
      "截图",
    );
    expect(await screen.findByTestId("run-step-shot")).toBeTruthy();
  });

  it("运行中：只剩「截图」，说明写明结束后可看（R-15）", async () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "pending",
      runStatus: "running",
    });
    expect(tabIds()).toEqual(["run-view-tab-screenshot"]);
    expect(
      screen.getByText("运行结束后可以查看网络请求与 DOM 快照"),
    ).toBeTruthy();
    expect(screen.queryByText("这次运行没有诊断数据")).toBeNull();
    expect(await screen.findByTestId("run-step-shot")).toBeTruthy();
  });

  it("trace 读取失败：显示 run.traceLoadFailed，截图标签照常可用", async () => {
    renderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "error",
      runStatus: "failed",
    });
    expect(screen.getByText("诊断数据加载失败")).toBeTruthy();
    expect(tabIds()).toEqual(ALL_TAB_IDS);
    expect(selectedTab()).toBe("run-view-tab-screenshot");
    expect(await screen.findByTestId("run-step-shot")).toBeTruthy();
    // 四个标签照常，网络 / DOM 是空态（没有 trace 可列）
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    expect(screen.getByText("这一步没有网络请求")).toBeTruthy();
    expect(screen.queryByTestId("run-view-all-requests")).toBeNull();
    fireEvent.click(screen.getByTestId("run-view-tab-dom"));
    expect(screen.getByText("只有失败的步骤会保存 DOM 快照")).toBeTruthy();
    // 步骤详情不依赖 trace，照常
    fireEvent.click(screen.getByTestId("run-view-tab-detail"));
    expect(screen.getByTestId("run-view-step-json").textContent).toBe(
      JSON.stringify(SNAPSHOT[1], null, 2),
    );
  });

  it("trace 还没读到（终态）：留「截图」「步骤详情」且不下结论；读到后长出网络 / DOM（P3-111）", async () => {
    const { rerenderViewer } = renderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "pending",
      runStatus: "failed",
    });
    expect(tabIds()).toEqual([
      "run-view-tab-screenshot",
      "run-view-tab-detail",
    ]);
    expect(screen.queryByText("这次运行没有诊断数据")).toBeNull();
    expect(
      screen.queryByText("运行结束后可以查看网络请求与 DOM 快照"),
    ).toBeNull();
    expect(screen.queryByText("诊断数据加载失败")).toBeNull();
    await screen.findByTestId("run-step-shot");
    rerenderViewer({
      group: GROUPS[1]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    expect(tabIds()).toEqual(ALL_TAB_IDS);
    expect(selectedTab()).toBe("run-view-tab-screenshot");
  });

  it("切换选中的步：标签停留在原来那个（不跳回截图）", async () => {
    const { rerenderViewer } = renderViewer({
      group: GROUPS[1]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    expect(selectedTab()).toBe("run-view-tab-network");
    rerenderViewer({
      group: GROUPS[0]!,
      trace: TRACE,
      traceState: "ready",
      runStatus: "failed",
    });
    expect(selectedTab()).toBe("run-view-tab-network");
    expect(screen.queryByTestId("run-step-shot")).toBeNull();
    // 内容换成第 0 步（goto）的那一条请求
    const stepList = screen.getByTestId("trace-network-list");
    expect(within(stepList).getAllByRole("listitem")).toHaveLength(1);
    expect(stepList.textContent).toContain("https://a.test/login");
  });

  it("运行中停在「截图」；结束后 trace 缺档留「截图」「步骤详情」且换成缺档说明（P3-111）", async () => {
    const { rerenderViewer } = renderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "pending",
      runStatus: "running",
    });
    await screen.findByTestId("run-step-shot");
    rerenderViewer({
      group: GROUPS[1]!,
      trace: null,
      traceState: "absent",
      runStatus: "failed",
    });
    expect(selectedTab()).toBe("run-view-tab-screenshot");
    expect(tabIds()).toEqual([
      "run-view-tab-screenshot",
      "run-view-tab-detail",
    ]);
    expect(screen.getByText("这次运行没有诊断数据")).toBeTruthy();
    expect(
      screen.queryByText("运行结束后可以查看网络请求与 DOM 快照"),
    ).toBeNull();
  });
});

describe("NetworkTab", () => {
  it("请求列表：方法 / 状态码 / 耗时 / 地址各一行；列表为空给一行说明", () => {
    const { unmount } = render(
      <NetworkTab requests={TRACE.steps[1]!.network} trace={TRACE} />,
    );
    const stepList = screen.getByTestId("trace-network-list");
    const items = within(stepList).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("POST");
    expect(items[0]!.textContent).toContain("500");
    expect(items[0]!.textContent).toContain("34ms");
    expect(items[0]!.textContent).toContain("https://a.test/api/login");
    // 状态码缺席（请求失败）给「无响应」
    expect(items[1]!.textContent).toContain("GET");
    expect(items[1]!.textContent).toContain("无响应");
    expect(items[1]!.textContent).toContain("5ms");
    expect(screen.queryByText("这一步没有网络请求")).toBeNull();
    unmount();

    // 没有请求（配不上 trace 步、或这一组各行都没有）
    render(<NetworkTab requests={[]} trace={TRACE} />);
    expect(screen.getByText("这一步没有网络请求")).toBeTruthy();
    expect(screen.queryByTestId("trace-network-list")).toBeNull();
  });

  it("「本次运行的全部请求」：收起时列表不在 DOM 里，展开后按条数列出 trace.network；0 条时不出折叠器", () => {
    const { unmount } = render(
      <NetworkTab requests={TRACE.steps[1]!.network} trace={TRACE} />,
    );
    const summary = screen.getByText("本次运行的全部请求（4）");
    expect(summary.tagName).toBe("SUMMARY");
    const details = screen.getByTestId("run-view-all-requests");
    expect(details.tagName).toBe("DETAILS");
    expect(details.hasAttribute("open")).toBe(false);
    // 收起：几百条上限的列表不常驻 DOM；全部列表用自己的 testid，不与步骤列表撞
    expect(within(details).queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getAllByTestId("trace-network-list")).toHaveLength(1);
    fireEvent.click(summary);
    expect(details.hasAttribute("open")).toBe(true);
    const all = screen.getByTestId("run-view-network-all");
    expect(all.tagName).toBe("UL");
    expect(
      within(all)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual([
      expect.stringContaining("https://a.test/login"),
      expect.stringContaining("https://a.test/api/login"),
      expect.stringContaining("https://a.test/logo.png"),
      expect.stringContaining("https://a.test/after"),
    ]);
    // 步骤列表仍是原来那一份
    expect(screen.getAllByTestId("trace-network-list")).toHaveLength(1);
    // 收回去：列表再次离开 DOM
    fireEvent.click(summary);
    expect(details.hasAttribute("open")).toBe(false);
    expect(screen.queryByTestId("run-view-network-all")).toBeNull();
    unmount();

    // trace.network 为空：不出折叠器（也不出「（0）」）
    render(
      <NetworkTab
        requests={TRACE.steps[1]!.network}
        trace={{ ...TRACE, network: [], networkBuffered: 0 }}
      />,
    );
    expect(screen.queryByTestId("run-view-all-requests")).toBeNull();
    expect(screen.queryByText("本次运行的全部请求（0）")).toBeNull();
    expect(screen.getByTestId("trace-network-list")).toBeTruthy();
  });
});

describe("DomTab", () => {
  it("失败步：aria 快照进 pre；其他步：「只有失败的步骤会保存 DOM 快照」", () => {
    const { unmount } = render(<DomTab traceStep={TRACE.steps[1]} />);
    const pre = screen.getByTestId("run-view-dom");
    expect(pre.tagName).toBe("PRE");
    // 滚动容器可聚焦（DR 批4 修复波 C2-1）：纯文本、里面没有可聚焦元素，只读键盘的
    // 用户要靠它自己的焦点才滚得到 32rem 以下的部分
    expect(pre.tabIndex).toBe(0);
    expect(pre.textContent).toBe(ARIA);
    expect(screen.queryByText("只有失败的步骤会保存 DOM 快照")).toBeNull();
    unmount();

    // 通过步（trace 里没有 ariaSnapshot）
    render(<DomTab traceStep={TRACE.steps[0]} />);
    expect(screen.getByText("只有失败的步骤会保存 DOM 快照")).toBeTruthy();
    expect(screen.queryByTestId("run-view-dom")).toBeNull();
    cleanup();

    // trace 步配不上（trace 缺失 / 越界）
    render(<DomTab traceStep={undefined} />);
    expect(screen.getByText("只有失败的步骤会保存 DOM 快照")).toBeTruthy();
  });
});

describe("StepDetailTab", () => {
  it("步骤 JSON 可复制（点击 → clipboard 写入格式化 JSON）、开始时间、耗时、结果原文", async () => {
    const step = SNAPSHOT[1];
    const failedRow = ROWS[1]!;
    const stepJson = JSON.stringify(step, null, 2);
    render(<StepDetailTab step={step} row={failedRow} />);
    expect(screen.getByTestId("run-view-step-json").textContent).toBe(stepJson);
    // 滚动容器可聚焦（DR 批4 修复波 C2-1），与 DOM 快照的 pre 同款
    expect(screen.getByTestId("run-view-step-json").tabIndex).toBe(0);
    const copy = screen.getByTestId("run-view-copy-json");
    expect(copy.textContent).toContain("复制 JSON");
    fireEvent.click(copy);
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(stepJson),
    );
    // 成功后 1.5 秒内按钮上显示「已复制」（use-copy-text 1500 毫秒复位）
    expect(copy.textContent).toContain("已复制");
    expect(toast.success).toHaveBeenCalledWith("已复制");
    // 开始时间 / 耗时
    expect(screen.getByText("开始时间").nextElementSibling?.textContent).toBe(
      formatDateTime(failedRow.startedAt),
    );
    expect(screen.getByText("耗时").nextElementSibling?.textContent).toBe(
      "300ms",
    );
    // 结果原文
    expect(screen.getByText("结果原文").nextElementSibling?.textContent).toBe(
      FAILED_DETAIL,
    );
    expect(screen.getByTestId("run-view-step-detail").textContent).toBe(
      FAILED_DETAIL,
    );
  });

  it("快照里没有这一步（旧运行的快照解析不出）：JSON 区给占位，其余照常", () => {
    render(<StepDetailTab step={undefined} row={ROWS[1]!} />);
    expect(screen.getByText("这次运行的步骤快照里没有这一步")).toBeTruthy();
    expect(screen.queryByTestId("run-view-step-json")).toBeNull();
    expect(screen.queryByTestId("run-view-copy-json")).toBeNull();
    expect(screen.getByText("开始时间").nextElementSibling?.textContent).toBe(
      formatDateTime(ROWS[1]!.startedAt),
    );
    expect(screen.getByText("耗时").nextElementSibling?.textContent).toBe(
      "300ms",
    );
    expect(screen.getByTestId("run-view-step-detail").textContent).toBe(
      FAILED_DETAIL,
    );
  });

  it("耗时与结果原文缺省（运行中还没出结果的行）给「-」", () => {
    render(
      <StepDetailTab
        step={SNAPSHOT[0]}
        row={{ ...ROWS[0]!, durationMs: null, detail: null }}
      />,
    );
    expect(screen.getByText("耗时").nextElementSibling?.textContent).toBe("-");
    expect(screen.getByText("结果原文").nextElementSibling?.textContent).toBe(
      "-",
    );
  });

  it("复核结论（AI 判定批 2，AJ17）：已复核的行出「AI 复核」Fact——值 = 三态文案 + reason 原文", () => {
    render(
      <StepDetailTab
        step={SNAPSHOT[1]}
        row={{
          ...ROWS[1]!,
          reviewStatus: "disagrees",
          reviewText: "两个时间戳每次刷新都在变，不是回归",
        }}
      />,
    );
    const dd = screen.getByTestId("run-view-step-review");
    expect(dd.textContent).toContain("AI 复核：疑似动态内容误报");
    expect(dd.textContent).toContain("两个时间戳每次刷新都在变，不是回归");
    // Fact 的标签（dt）——值外再不重复任何「AI 复核」字样的独立元素
    expect(screen.getByText("AI 复核").tagName).toBe("DT");
  });

  it("AJ17 运行页安静：未复核（reviewStatus 缺席）的行不出「AI 复核」Fact", () => {
    render(<StepDetailTab step={SNAPSHOT[1]} row={ROWS[1]!} />);
    expect(screen.queryByTestId("run-view-step-review")).toBeNull();
    expect(screen.queryByText("AI 复核")).toBeNull();
  });

  it("reviewText 空串：Fact 只出三态文案、不渲染空的 reason 行（终审 M1）", () => {
    // 合法 JSON 但 reason 非字符串等路径会落 ""（uitest-ai-model 的
    // parseVisionVerdict）——空串不出 reason 行
    render(
      <StepDetailTab
        step={SNAPSHOT[1]}
        row={{ ...ROWS[1]!, reviewStatus: "undetermined", reviewText: "" }}
      />,
    );
    const dd = screen.getByTestId("run-view-step-review");
    expect(dd.textContent).toBe("AI 复核：无法判断");
    expect(dd.querySelector("span")).toBeNull();
  });
});
