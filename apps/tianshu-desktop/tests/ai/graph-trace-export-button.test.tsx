// tests/ai/graph-trace-export-button.test.tsx
// @vitest-environment jsdom
/**
 * 「导出 trace」按钮（C2 批 Task 4）：GraphRunTraceView 工具栏（runId 在
 * 场即显——运行历史弹窗与任务运行历史两个消费面同享）；点击走
 * orchestration:exportTrace 通道（本机文件面语义，远程态门控）成功 toast
 * 落盘路径；不传 runId 不渲染（即席场景）。i18n 双语 key 双 JSON 直证。
 * 渲染与 mock 先例 graph-run-trace-view.test.tsx（t 直返 key、sonner
 * mock、QueryClientProvider 包装）。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

vi.mock("@/lib/ipc", () => ({
  // 通道分流：runNodes 下钻查询返回空集（老 run 回落预览），其余（导出
  // 通道）返回落盘路径样例
  invoke: vi.fn(async (channel: string) =>
    channel === "orchestration:runNodes" ? [] : "/mock/traces/9.json",
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "sonner";
import GraphRunTraceView, {
  type TraceEntry,
} from "@/domains/ai/orchestration/components/GraphRunTraceView";
import { invoke } from "@/lib/ipc";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(invoke).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

function renderView(ui: ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const entries: TraceEntry[] = [
  {
    id: "collect",
    name: "收集",
    status: "success",
    startedAt: "2026-11-29T08:00:00.000Z",
    durationMs: 800,
    outputPreview: "预览",
  },
];

describe("GraphRunTraceView 导出 trace 按钮（C2 批 Task 4）", () => {
  it("runId 在场：工具栏渲染导出按钮（i18n key），点击走 exportTrace 通道并 toast 落盘路径", async () => {
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    const button = await screen.findByRole("button", {
      name: "chat:orchestration.trace.export",
    });
    fireEvent.click(button);
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("orchestration:exportTrace", 9);
    });
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringContaining("chat:orchestration.trace.exported"),
      );
    });
  });

  it("不传 runId（单节点测试即席）→ 不渲染导出按钮", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    expect(
      screen.queryByRole("button", {
        name: "chat:orchestration.trace.export",
      }),
    ).toBeNull();
  });

  it("通道报错 → toast.error 兜底（mapIpcError 链）", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("boom"));
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "chat:orchestration.trace.export",
      }),
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled();
    });
  });

  it("返回 null（归属不符不落盘）→ toast.exportEmpty 提示", async () => {
    vi.mocked(invoke).mockResolvedValue(null);
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "chat:orchestration.trace.export",
      }),
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("chat:orchestration.trace.exportEmpty"),
      );
    });
  });

  it("i18n 双语：zh-CN/en-US chat.json 均定义 export/exported/exportEmpty 三 key（含落盘路径插值）", () => {
    const zhTrace = (
      zhChat as { orchestration: { trace: Record<string, unknown> } }
    ).orchestration.trace;
    const enTrace = (
      enChat as { orchestration: { trace: Record<string, unknown> } }
    ).orchestration.trace;
    expect(typeof zhTrace.export).toBe("string");
    expect(typeof enTrace.export).toBe("string");
    expect(String(zhTrace.exported)).toContain("{{path}}");
    expect(String(enTrace.exported)).toContain("{{path}}");
    expect(typeof zhTrace.exportEmpty).toBe("string");
    expect(typeof enTrace.exportEmpty).toBe("string");
  });
});
