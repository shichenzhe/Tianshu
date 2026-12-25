// @vitest-environment jsdom
/**
 * GraphRunHistoryDialog 的「含降级节点」标记（并行汇合批 4，设计 §8）：成功
 * 的运行里有降级过的节点（trace 条目 success + fallback）时，成功徽标旁出小
 * 标记，悬停按节点列出原因与次数；没有降级条目的成功运行不出（升级前存的
 * 运行记录外观不变）；失败的运行不出（原因已经显示在行内）。不 mock
 * react-i18next（先例 graph-run-history-cancel.test.tsx，出中文文案）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runs = vi.fn();
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: { runs: (...a: unknown[]) => runs(...a) },
    GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
  }),
);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ipc", () => ({ invoke: vi.fn(), on: () => () => {} }));

import GraphRunHistoryDialog from "../../src-react/domains/ai/orchestration/components/GraphRunHistoryDialog";

const MARKER = "含降级节点";

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <GraphRunHistoryDialog open onOpenChange={() => {}} graphId={1} />
    </QueryClientProvider>,
  );
}

/** trace 条目（缺省成功） */
const entry = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  status: "success",
  startedAt: "2026-12-25T08:00:00.000Z",
  durationMs: 100,
  ...extra,
});

/** RunRecord 最小形状（同 graph-run-history-cancel.test.tsx） */
function run(over: Record<string, unknown>) {
  return {
    id: 9,
    taskId: null,
    taskName: "g",
    attempt: 1,
    triggerType: "manual",
    startedAt: "2026-10-08T10:00:00Z",
    durationMs: 100,
    sessionId: null,
    ...over,
  };
}

/** 带节点轨迹的运行（缺省成功；失败用例经 over 覆盖 status——`run()` 本身不带
 *  status，不补的话状态格恒为空） */
const withTrace = (entries: object[], over: Record<string, unknown> = {}) =>
  run({ status: "success", ...over, graphTrace: JSON.stringify(entries) });

describe("运行记录的「含降级节点」标记", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());

  it("成功的运行里有降级节点：徽标旁出标记，悬停按节点列出原因与次数", async () => {
    runs.mockResolvedValue({
      total: 1,
      items: [
        withTrace([
          entry("fetch", "抓取", {
            fallback: { code: "http_500", message: "服务端错误" },
          }),
          entry("fetch", "抓取", {
            fallback: { code: "http_500", message: "服务端错误" },
          }),
          entry("notify", "通知"),
        ]),
      ],
    });
    renderDialog();
    const marker = await screen.findByText(MARKER);
    expect(marker.getAttribute("title")).toBe("抓取 ×2：http_500: 服务端错误");
    // 与成功徽标同格相邻
    expect(screen.getByText("成功").parentElement).toBe(marker.parentElement);
  });

  it("没有降级条目的成功运行（含升级前存的记录）不出标记；失败的运行也不出", async () => {
    runs.mockResolvedValue({
      total: 2,
      items: [
        withTrace([entry("a", "甲"), entry("b", "乙")]),
        withTrace(
          [
            entry("c", "丙", {
              status: "failed",
              error: { code: "x", message: "y" },
            }),
            entry("d", "丁", { fallback: { code: "z", message: "w" } }),
          ],
          { id: 10, status: "failed", error: "node:c x: y" },
        ),
      ],
    });
    renderDialog();
    await screen.findByText("成功");
    expect(screen.queryByText(MARKER)).toBeNull();
  });
});
