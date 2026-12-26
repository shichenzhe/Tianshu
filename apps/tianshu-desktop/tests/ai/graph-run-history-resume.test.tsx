// @vitest-environment jsdom
// GraphRunHistoryDialog 断点续跑面（A1 批 Task 3）：failed 行渲染
// 「从断点续跑」按钮，点击 → resumeRun(runId)；成功行不显示；受理
// toast resumeRun.sent、拒绝（RUN_NOT_RESUMABLE）toast 错误。
// 不 mock react-i18next——实现经 mapIpcError 拉起真实 @/i18n（localStorage
// 无缓存回退 zh-CN，按钮 aria-label「从断点续跑」），正则兼容 key 形式
// 兜底；@/lib/ipc mock on（先例 tests/ai/graph-run-history-cancel.test.tsx）。
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runs = vi.fn();
const resume = vi.fn();
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: {
      runs: (...a: unknown[]) => runs(...a),
      cancelTestRun: vi.fn(),
      resumeRun: (...a: unknown[]) => resume(...a),
    },
    GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
  }),
);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ipc", () => ({ invoke: vi.fn(), on: () => () => {} }));

import { toast } from "sonner";
import GraphRunHistoryDialog from "../../src-react/domains/ai/orchestration/components/GraphRunHistoryDialog";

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

/** RunRecord 最小形状（automation.api.ts：taskId/taskName/attempt 必填） */
function run(over: Record<string, unknown>) {
  return {
    id: 9,
    taskId: null,
    taskName: "g",
    attempt: 1,
    triggerType: "manual",
    startedAt: "2026-10-08T10:00:00Z",
    durationMs: null,
    sessionId: null,
    ...over,
  };
}

describe("运行历史断点续跑", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    resume.mockResolvedValue(undefined);
  });

  it("failed 行显示「从断点续跑」按钮，点击调用 resumeRun(runId)", async () => {
    runs.mockResolvedValue({
      total: 1,
      items: [run({ id: 9, status: "failed", error: "node:x" })],
    });
    renderDialog();
    const btn = await screen.findByRole("button", {
      name: /从断点续跑|resumeRun/,
    });
    fireEvent.click(btn);
    await waitFor(() => expect(resume).toHaveBeenCalledWith(9));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringContaining("断点续跑"),
      ),
    );
  });

  it("成功行不显示续跑按钮；拒绝（RUN_NOT_RESUMABLE）toast 错误", async () => {
    runs.mockResolvedValue({
      total: 1,
      items: [run({ id: 10, status: "success", durationMs: 100 })],
    });
    renderDialog();
    await screen.findByText(/2026-10-08|10:00/);
    expect(
      screen.queryByRole("button", { name: /从断点续跑|resumeRun/ }),
    ).toBeNull();

    resume.mockRejectedValue(new Error("RUN_NOT_RESUMABLE"));
    runs.mockResolvedValue({
      total: 1,
      items: [run({ id: 11, status: "failed" })],
    });
    renderDialog();
    fireEvent.click(
      await screen.findByRole("button", { name: /从断点续跑|resumeRun/ }),
    );
    await waitFor(() => expect(resume).toHaveBeenCalledWith(11));
    // RUN_NOT_RESUMABLE 经 mapIpcError 映射为 chat:errors 文案（非错误码原文），
    // 再套进「断点续跑失败：…」那一句（mapResumeError 的「其余带原因」一路）
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const [message] = vi.mocked(toast.error).mock.calls[0]!;
    expect(message).toMatch(/^断点续跑失败：/);
    expect(message).toContain("仅失败的运行可从断点续跑");
    expect(message).not.toContain("RUN_NOT_RESUMABLE");
  });
});
