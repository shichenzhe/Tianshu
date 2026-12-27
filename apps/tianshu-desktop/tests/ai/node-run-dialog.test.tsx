// tests/ai/node-run-dialog.test.tsx
// @vitest-environment jsdom
/**
 * NodeRunDialog（C2 批 Task 3 每轮钻取）：runNodes 全轮行放开后，每个
 * 完成态 occurrence 按 (nodeId, round) 命中自己的轮次行——occurrence 0
 * 也能钻 round 1 全文（:50「仅末次 occurrence 有匹配全文行」旧注释语义
 * 消解）；多轮摘要页显轮次标签、无 occurrenceNote（每轮行俱在）；
 * 单行遗留形态（A3 前老 run）早期轮显示 occurrenceNote 且输入页禁用、
 * 末次 occurrence 命中单行全文（不劣化）。i18n mock t 直返 key（先例
 * graph-run-trace-view.test.tsx）；orchestration.api mock GraphApi.runNodes
 * （先例 graph-run-history-cancel.test.tsx）；@/lib/ipc mock（MessageImage
 * 链，jsdom 无 window.ipcRenderer）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});
vi.mock("@/lib/ipc", () => ({ invoke: vi.fn(async () => "") }));

const runNodes = vi.fn();
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: { runNodes: (...a: unknown[]) => runNodes(...a) },
  }),
);

import NodeRunDialog from "../../src-react/domains/ai/automation/components/node-run-dialog";
import type { TraceEntry } from "../../src-react/domains/ai/orchestration/components/GraphRunTraceView";
import type { AutomationRunDetail } from "@tianshu/protocol";
import type { GraphRunNodeRow } from "../../src-react/domains/ai/orchestration/api/orchestration.api";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
});

const run = {
  id: 9,
  taskId: null,
  taskName: "环图",
  graphId: 5,
  attempt: 1,
  triggerType: "manual",
  status: "success",
  startedAt: "2026-11-29T08:00:00.000Z",
} as unknown as AutomationRunDetail;

/** loop 三次执行的 trace 条目（同 id 多 occurrence——环图重入） */
const trace: TraceEntry[] = [1, 2, 3].map((n) => ({
  id: "loop",
  name: "循环",
  status: "success",
  startedAt: `2026-11-29T08:00:0${n}.000Z`,
  durationMs: 100 * n,
  outputPreview: `第${n}轮预览`,
}));

const nodeRow = (round: number): GraphRunNodeRow => ({
  id: 40 + round,
  runId: 9,
  nodeId: "loop",
  round,
  nodeName: "循环",
  status: "success",
  input: `第${round}轮输入全文`,
  output: `第${round}轮输出全文`,
  errorJson: null,
  toolCallsJson: null,
  promptTokens: null,
  completionTokens: null,
  durationMs: 100 * round,
  startedAt: `2026-11-29T08:00:0${round}.000Z`,
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
});

const INPUT_TAB = "chat:runSession.node.tabs.input";
const NOTE = "chat:runSession.detail.occurrenceNote";
const ROUND_LABEL = "chat:orchestration.trace.roundLabel";

function renderDialog(
  occurrence: number | null,
  entries: TraceEntry[] = trace,
) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <NodeRunDialog
        run={run}
        trace={entries}
        occurrence={occurrence}
        onClose={() => {}}
        onNavigate={() => {}}
      />
    </QueryClientProvider>,
  );
}

describe("NodeRunDialog 每轮钻取（C2 批 Task 3）", () => {
  it("occurrence 0 命中 round 1 行：输入页显 round 1 全文（旧「仅末次 occurrence 有全文行」语义消解）", async () => {
    runNodes.mockResolvedValue([nodeRow(1), nodeRow(2), nodeRow(3)]);
    renderDialog(0);
    // 摘要页：轮次标签在场、occurrenceNote 不在场（每轮行俱在）
    expect(await screen.findByText(ROUND_LABEL)).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: INPUT_TAB }));
    expect(await screen.findByText("第1轮输入全文")).toBeTruthy();
    expect(screen.queryByText("第3轮输入全文")).toBeNull();
  });

  it("occurrence 1/2 各自命中 round 2/3 行（每轮全文独立钻取）", async () => {
    runNodes.mockResolvedValue([nodeRow(1), nodeRow(2), nodeRow(3)]);
    renderDialog(1);
    expect(await screen.findByText(ROUND_LABEL)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: INPUT_TAB }));
    expect(await screen.findByText("第2轮输入全文")).toBeTruthy();
    cleanup();

    runNodes.mockResolvedValue([nodeRow(1), nodeRow(2), nodeRow(3)]);
    renderDialog(2);
    expect(await screen.findByText(ROUND_LABEL)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: INPUT_TAB }));
    expect(await screen.findByText("第3轮输入全文")).toBeTruthy();
    expect(screen.queryByText("第1轮输入全文")).toBeNull();
  });

  it("老 run（单轮行）：早期轮显 occurrenceNote 且输入页禁用；末次 occurrence 命中单行全文（不劣化）", async () => {
    runNodes.mockResolvedValue([nodeRow(1)]);
    renderDialog(0);
    // 载入完成后：occurrence 0 无自己轮次行 → occurrenceNote 在场、输入页禁用
    await screen.findByText(NOTE);
    expect(
      (screen.getByRole("tab", { name: INPUT_TAB }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    cleanup();

    // 末次 occurrence：旧行为逐字节一致——单行全文命中
    runNodes.mockResolvedValue([nodeRow(1)]);
    renderDialog(2);
    // 行载入并命中后（full 在场）输入页解禁（查询中 nodeRows undefined
    // 恒禁用，waitFor 轮询至载入完成）
    await vi.waitFor(() => {
      const tab = screen.getByRole("tab", {
        name: INPUT_TAB,
      }) as HTMLButtonElement;
      expect(tab.disabled).toBe(false);
    });
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(
      screen.getByRole("tab", { name: INPUT_TAB }) as HTMLButtonElement,
    );
    expect(await screen.findByText("第1轮输入全文")).toBeTruthy();
  });

  it("occurrence null 不渲染（受控语义保持）", () => {
    renderDialog(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("NodeRunDialog 降级继续标注（并行汇合批 4）", () => {
  const degraded: TraceEntry[] = [
    {
      id: "fetch",
      name: "抓取",
      status: "success",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 300,
      outputPreview: "暂无数据",
      fallback: { code: "http_500", message: "服务端错误" },
    },
  ];

  it("摘要页出降级块：标题 + 原因，长原因可断行", async () => {
    runNodes.mockResolvedValue([]);
    renderDialog(0, degraded);
    expect(
      await screen.findByText("chat:orchestration.trace.fallback"),
    ).toBeTruthy();
    expect(screen.getByText("http_500: 服务端错误").className).toContain(
      "break-all",
    );
  });
});

describe("NodeRunDialog 摘要页的降级标记（工作流列表第 1 批 Task 3）", () => {
  // 节点级的文案（与轨迹行同一把键）；运行级的「含降级节点」说的是整次运行
  const MARKER = "chat:automation.runs.statusDegraded";
  const RUN_LEVEL_MARKER = "chat:orchestration.runs.degradedMarker";

  it("节点降级过（success + fallback）：顶部成功徽标旁有「降级继续」小标记，悬停是本节点的原因", async () => {
    runNodes.mockResolvedValue([]);
    const degraded: TraceEntry[] = [
      {
        id: "fetch",
        name: "抓取",
        status: "success",
        startedAt: "2026-12-25T08:00:00.000Z",
        durationMs: 12,
        outputPreview: "默认值",
        fallback: { code: "http_500", message: "服务端错误" },
      },
    ];
    renderDialog(0, degraded);
    const marker = await screen.findByText(MARKER);
    // 替身 t 直返 key：悬停文字只能是清单那一行的文案键
    expect(marker.getAttribute("title")).toBe(
      "chat:orchestration.runs.degradedLine",
    );
    expect(screen.queryByText(RUN_LEVEL_MARKER)).toBeNull();
  });

  it("普通成功条目没有小标记", async () => {
    runNodes.mockResolvedValue([]);
    renderDialog(0, trace);
    expect(await screen.findByText(INPUT_TAB)).toBeTruthy();
    expect(screen.queryByText(MARKER)).toBeNull();
    expect(screen.queryByText(RUN_LEVEL_MARKER)).toBeNull();
  });
});

describe("NodeRunDialog 输出被长度上限截断的条目（输出长度上限设计 §5.5）", () => {
  // 摘要页以 trace[occurrence] 取条目——截断标注就在轨迹条目上，弹窗看得到
  const truncated: TraceEntry[] = [
    {
      id: "writer",
      name: "生成",
      status: "success",
      startedAt: "2026-12-27T08:00:00.000Z",
      durationMs: 120,
      outputPreview: "半截回答",
      truncated: true,
    },
  ];
  const BLOCK_TITLE = "chat:orchestration.trace.truncated";

  it("带 truncated 的条目：摘要页出提示块（原因 + 去处）", async () => {
    runNodes.mockResolvedValue([]);
    renderDialog(0, truncated);
    expect(await screen.findByText(BLOCK_TITLE)).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.trace.truncatedHint"),
    ).toBeTruthy();
  });

  it("没带 truncated 的条目：摘要页不出提示块", async () => {
    runNodes.mockResolvedValue([]);
    renderDialog(0, [{ ...truncated[0], truncated: undefined }]);
    expect(await screen.findByText(INPUT_TAB)).toBeTruthy();
    expect(screen.queryByText(BLOCK_TITLE)).toBeNull();
    expect(
      screen.queryByText("chat:orchestration.trace.truncatedHint"),
    ).toBeNull();
  });
});
