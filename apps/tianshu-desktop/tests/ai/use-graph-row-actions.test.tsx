// @vitest-environment jsdom
/**
 * useGraphToggle / useGraphExport（工作流列表行上的两个异步动作）的三种结局：
 * - 开关切库失败 → 错误提示带原因（loadFailed）；
 * - 导出被取消（主进程另存对话框回 null）→ 什么提示都不弹；
 * - 导出落盘 → 成功提示带路径。
 * API 整体替身、sonner 的 toast 换成可断言的桩；文案走真 i18n
 * （use-graph-run.test.tsx 同款）——断言的是 zh-CN 的成句，钉的是句子不是键：
 * 「读取失败：{{message}}」这句在 zh-CN 里有两个父级（orchestration.loadFailed
 * 与 automation.toast.loadFailed），分不出 hook 用的是哪一把。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ toggle: vi.fn(), exportWorkflow: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: { toggle: api.toggle, exportWorkflow: api.exportWorkflow },
  }),
);

import "../../src-react/i18n";
import type { GraphRecord } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import {
  useGraphExport,
  useGraphToggle,
} from "../../src-react/domains/ai/orchestration/hooks/use-graph-row-actions";

/** 一行工作流：导出载荷取它的 name / description / graphJson */
const graph: GraphRecord = {
  id: 7,
  name: "调研成文",
  description: "导出说明",
  graphJson: '{"version":1,"nodes":[]}',
  version: 1,
  enabled: true,
  createdAt: "2026-12-26T08:00:00.000Z",
  updatedAt: "2026-12-26T08:00:00.000Z",
  nodeCount: 0,
};

/** 挂在 QueryClient 下（useGraphToggle 里失效列表查询要用 useQueryClient） */
function mount<T>(hook: () => T) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(hook, { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("useGraphToggle", () => {
  it("`useGraphToggle` 失败：toast 错误带 `loadFailed` 文案", async () => {
    api.toggle.mockRejectedValue(new Error("db locked"));
    const { result } = mount(() => useGraphToggle(7));
    await act(async () => {
      await result.current(true);
    });
    expect(api.toggle).toHaveBeenCalledWith(7, true);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("读取失败：db locked");
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("useGraphExport", () => {
  it("`useGraphExport` 取消（`exportWorkflow` 回 null）：不弹任何 toast", async () => {
    api.exportWorkflow.mockResolvedValue(null);
    const { result } = mount(() => useGraphExport());
    await act(async () => {
      await result.current(graph);
    });
    // 送去导出的只有名称 / 描述 / 图的 JSON 三样
    expect(api.exportWorkflow).toHaveBeenCalledWith({
      name: "调研成文",
      description: "导出说明",
      graphJson: graph.graphJson,
    });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("`useGraphExport` 成功：toast 成功带路径", async () => {
    api.exportWorkflow.mockResolvedValue("D:/exports/调研成文.json");
    const { result } = mount(() => useGraphExport());
    await act(async () => {
      await result.current(graph);
    });
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      "已导出：D:/exports/调研成文.json",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});
