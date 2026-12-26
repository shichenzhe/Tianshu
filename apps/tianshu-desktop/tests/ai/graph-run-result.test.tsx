// @vitest-environment jsdom
/**
 * 运行抽屉的右栏（工作流列表第 2 批）：GraphRunResult 的几种面貌——空态、读取失败、运行中的
 * 节点清单、结束后的状态 / 耗时 / 最终输出 / 失败节点。纯展示件，数据全由入参给；
 * 真实 i18n（zh-CN）据文案断言。节点清单 GraphRunProgress 的状态词与取色另起一组。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import "../../src-react/i18n";
import type { AutomationRunDetail } from "@tianshu/protocol";
import type { GraphRunNodeRow } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import type { TraceEntry } from "../../src-react/domains/ai/orchestration/components/GraphRunTraceView";
import { GraphRunResult } from "../../src-react/domains/ai/orchestration/components/graph-run-result";
import {
  GraphRunProgress,
  progressStatusKey,
} from "../../src-react/domains/ai/orchestration/components/graph-run-progress";
import type { ProgressRow } from "../../src-react/domains/ai/orchestration/lib/run-progress";

const GRAPH = JSON.stringify({
  inputSchema: {},
  nodes: [
    { id: "a", name: "取数" },
    { id: "b", name: "总结" },
  ],
});
const STARTED = "2026-12-26T08:00:00.000Z";

const detail = (
  over: Partial<AutomationRunDetail> = {},
): AutomationRunDetail => ({
  id: 5,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: STARTED,
  ...over,
});

const entry = (id: string, over: Partial<TraceEntry> = {}): TraceEntry => ({
  id,
  name: id === "a" ? "取数" : "总结",
  status: "success",
  startedAt: STARTED,
  durationMs: 100,
  ...over,
});

const nodeRow = (nodeId: string, output: string): GraphRunNodeRow => ({
  id: 1,
  runId: 5,
  nodeId,
  nodeName: nodeId,
  status: "success",
  input: null,
  output,
  errorJson: null,
  toolCallsJson: null,
  promptTokens: null,
  completionTokens: null,
  durationMs: 100,
  startedAt: STARTED,
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
});

const writeText = vi.fn();
const meta = () => screen.getByTestId("run-meta");
/** 节点清单每一行的文字（名称 + 耗时 + 状态词） */
const rowTexts = () =>
  within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  writeText.mockClear();
  toast.success.mockClear();
  toast.error.mockClear();
});

describe("GraphRunResult", () => {
  it("没有跟踪任何运行：一句空态，不出节点清单与结果", () => {
    render(
      <GraphRunResult
        tracked={false}
        loading={false}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.getByText("发起运行后，在这里查看进度与结果")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("最终输出")).toBeNull();
  });

  it("运行记录读取失败：出原因", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        loadError="没有权限"
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.getByText("运行记录读取失败：没有权限")).toBeTruthy();
  });

  it("运行中：节点清单按状态出词（打开前已完成的取节点行、之后的取实时事件），不出耗时与最终输出", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({})}
        live={{ b: "running" }}
        nodeRows={[nodeRow("a", "out:a")]}
        graphJson={GRAPH}
      />,
    );
    expect(rowTexts()).toEqual(["取数成功", "总结运行中"]);
    expect(within(meta()).getByText("运行中")).toBeTruthy();
    expect(within(meta()).queryByText("耗时")).toBeNull();
    expect(screen.queryByText("最终输出")).toBeNull();
  });

  it("成功结束：徽标、耗时、最终输出取节点行全文（不是 200 字预览），可复制", async () => {
    const long = `${"x".repeat(300)}结尾`;
    const trace = [entry("a"), entry("b", { outputPreview: "y".repeat(200) })];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({
          status: "success",
          durationMs: 4200,
          graphTrace: JSON.stringify(trace),
        })}
        nodeRows={[nodeRow("a", "out:a"), nodeRow("b", long)]}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(within(meta()).getByText("成功")).toBeTruthy();
    expect(within(meta()).getByText("4.2s")).toBeTruthy();
    expect(screen.getByText(long)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(long));
    expect(toast.success).toHaveBeenCalledWith("已复制");
  });

  it("失败结束：徽标悬停是运行级原因；失败节点与原因一行一个；没有输出时说一句", () => {
    const trace = [
      entry("a"),
      entry("b", {
        status: "failed",
        durationMs: 50,
        error: { code: "x", message: "boom" },
      }),
    ];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({
          status: "failed",
          error: "node:b x: boom",
          graphTrace: JSON.stringify(trace),
        })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(within(meta()).getByText("失败").getAttribute("title")).toBe(
      "node:b x: boom",
    );
    expect(screen.getByText("失败节点")).toBeTruthy();
    expect(screen.getByText("总结：boom")).toBeTruthy();
    expect(screen.getByText("这次运行没有输出")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull();
  });

  it("失败而轨迹里没有失败的节点：出运行级的原因", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({
          status: "failed",
          error: "graph_invalid: 工作流须有唯一入口",
          graphTrace: "[]",
        })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.getByText("graph_invalid: 工作流须有唯一入口")).toBeTruthy();
    expect(screen.queryByText("失败节点")).toBeNull();
  });

  it("成功但没有输出：说一句，不出复制按钮", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({
          status: "success",
          graphTrace: JSON.stringify([entry("a")]),
        })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.getByText("这次运行没有输出")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull();
  });

  it("复制被拒：提示「复制失败」，成功提示不出", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    const trace = [entry("a", { outputPreview: "out" })];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "success", graphTrace: JSON.stringify(trace) })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("复制失败"));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("复制成功后图标换成对勾，文字不变", async () => {
    const trace = [entry("a", { outputPreview: "out" })];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "success", graphTrace: JSON.stringify(trace) })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    const iconClass = () =>
      screen
        .getByRole("button", { name: "复制" })
        .querySelector("svg")
        ?.getAttribute("class") ?? "";
    expect(iconClass()).toContain("lucide-copy");
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(iconClass()).toContain("lucide-check"));
    expect(screen.getByRole("button", { name: "复制" })).toBeTruthy();
  });

  it("运行记录还在读取：一句读取中", () => {
    render(<GraphRunResult tracked loading graphJson={GRAPH} live={{}} />);
    expect(screen.getByText("加载中...")).toBeTruthy();
  });

  it("有节点降级过：徽标旁出「含降级节点」，悬停列节点与原因", () => {
    const trace = [
      entry("a", { fallback: { code: "http_500", message: "服务端错误" } }),
    ];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "success", graphTrace: JSON.stringify(trace) })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    const marker = within(meta()).getByText("含降级节点");
    expect(marker.getAttribute("title")).toBe("取数：http_500: 服务端错误");
  });

  it("节点顺序与名称优先取运行记录自带的图快照，没有快照才用库内的图", () => {
    const snapshot = JSON.stringify({ nodes: [{ id: "a", name: "旧名字" }] });
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ graphJsonSnapshot: snapshot })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(rowTexts()).toEqual(["旧名字未开始"]);
  });

  it("挂起的运行不出结果区：轨迹里有带输出的成功节点，也不出「最终输出」；信息条与节点清单照出", () => {
    const trace = [
      entry("a", { outputPreview: "中间结果" }),
      entry("b", { status: "interrupted" }),
    ];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({
          status: "interrupted",
          graphTrace: JSON.stringify(trace),
        })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.queryByText("最终输出")).toBeNull();
    expect(screen.queryByText("中间结果")).toBeNull();
    expect(screen.queryByText("这次运行没有输出")).toBeNull();
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull();
    // 节点清单按轨迹算：等审批的那个节点是「已挂起」，不是「未开始」
    expect(rowTexts()).toEqual(["取数100ms成功", "总结100ms已挂起"]);
    // 信息条照出；「耗时」一项的判据不变——不再运行中就出
    expect(within(meta()).getByText("已挂起")).toBeTruthy();
    expect(within(meta()).getByText("耗时")).toBeTruthy();
  });

  it("失败的运行出「从断点续跑」：点了调 onResume", () => {
    const onResume = vi.fn();
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "failed", error: "node:b x: boom" })}
        graphJson={GRAPH}
        live={{}}
        onResume={onResume}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "从断点续跑" }));
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("续跑进行中：按钮禁用、图标转圈", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "failed", error: "x" })}
        graphJson={GRAPH}
        live={{}}
        onResume={() => {}}
        resuming
      />,
    );
    const button = screen.getByRole("button", {
      name: "从断点续跑",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.querySelector(".animate-spin")).toBeTruthy();
  });

  it("成功的运行、挂起的运行不出「从断点续跑」；失败的运行而调用方没给 onResume 时也不出", () => {
    const cases = [
      detail({ status: "success" }),
      detail({ status: "interrupted", error: null }),
      detail({ status: "failed", error: "x" }),
    ];
    const rendered = render(
      <GraphRunResult
        tracked
        loading={false}
        run={cases[0]!}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    for (const run of cases) {
      rendered.rerender(
        <GraphRunResult
          tracked
          loading={false}
          run={run}
          graphJson={GRAPH}
          live={{}}
        />,
      );
      expect(screen.queryByRole("button", { name: "从断点续跑" })).toBeNull();
    }
  });
});

describe("GraphRunProgress", () => {
  it("状态词的文案键：四态与降级沿用运行记录的状态词，「未开始」「未执行」是清单自己的键", () => {
    expect(progressStatusKey("running")).toBe(
      "chat:automation.runs.statusRunning",
    );
    expect(progressStatusKey("success")).toBe(
      "chat:automation.runs.statusSuccess",
    );
    expect(progressStatusKey("failed")).toBe(
      "chat:automation.runs.statusFailed",
    );
    expect(progressStatusKey("degraded")).toBe(
      "chat:automation.runs.statusDegraded",
    );
    expect(progressStatusKey("skipped")).toBe(
      "chat:automation.runs.statusSkipped",
    );
    expect(progressStatusKey("interrupted")).toBe(
      "chat:automation.runs.statusInterrupted",
    );
    expect(progressStatusKey("pending")).toBe(
      "chat:orchestration.drawer.nodePending",
    );
    expect(progressStatusKey("notRun")).toBe(
      "chat:orchestration.drawer.nodeNotRun",
    );
  });

  it("一行一个节点：名称、耗时（运行中的行不出）、状态词；图里没给的耗时不出", () => {
    const rows: ProgressRow[] = [
      { id: "a", name: "取数", status: "success", durationMs: 1500 },
      { id: "b", name: "总结", status: "running", durationMs: 900 },
      { id: "c", name: "清洗", status: "degraded", durationMs: 300 },
      { id: "d", name: "检索", status: "failed", durationMs: 50 },
      { id: "e", name: "通知", status: "skipped" },
      { id: "f", name: "分支", status: "interrupted", durationMs: 10 },
      { id: "g", name: "归档", status: "pending" },
      { id: "h", name: "邮件", status: "notRun" },
    ];
    render(<GraphRunProgress rows={rows} />);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("data-status"))).toEqual(
      rows.map((row) => row.status),
    );
    expect(items.map((li) => li.textContent)).toEqual([
      "取数1.5s成功",
      "总结运行中",
      "清洗300ms降级继续",
      "检索50ms失败",
      "通知已跳过",
      "分支10ms已挂起",
      "归档未开始",
      "邮件未执行",
    ]);
  });

  it("圆点与名称按状态取色：四态与降级引轨迹的取色表，运行中加脉冲，未开始 / 未执行浅灰", () => {
    const statuses: ProgressRow["status"][] = [
      "success",
      "running",
      "degraded",
      "failed",
      "skipped",
      "interrupted",
      "pending",
      "notRun",
    ];
    render(
      <GraphRunProgress
        rows={statuses.map((status, index) => ({
          id: String(index),
          name: `节点${index}`,
          status,
        }))}
      />,
    );
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    const dots = items.map((li) => li.children[0].className);
    const names = items.map((li) => li.children[1].className);
    // 圆点：四态与降级引轨迹的取色表（运行中与成功同是主题色，靠脉冲区分）
    expect(dots[0]).toContain("bg-primary");
    expect(dots[1]).toContain("bg-primary");
    expect(dots[2]).toContain("bg-degraded");
    expect(dots[3]).toContain("bg-destructive");
    expect(dots[4]).toContain("bg-muted-foreground/40");
    expect(dots[5]).toContain("bg-primary-active");
    expect(dots.slice(6)).toEqual([
      expect.stringContaining("bg-muted-foreground/30"),
      expect.stringContaining("bg-muted-foreground/30"),
    ]);
    // 只有运行中的圆点加脉冲
    expect(dots.filter((cls) => cls.includes("animate-pulse"))).toEqual([
      dots[1],
    ]);
    // 名称：跟轨迹的取色表；运行中 / 未开始 / 未执行用前景色
    expect(names).toEqual([
      "text-primary",
      "text-foreground",
      "text-degraded",
      "text-destructive",
      "text-muted-foreground",
      "text-primary-active",
      "text-foreground",
      "text-foreground",
    ]);
  });
});
