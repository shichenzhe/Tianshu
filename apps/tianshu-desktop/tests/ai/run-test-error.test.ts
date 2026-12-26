/**
 * 试运行失败的三路分流（工作流列表第 2 批，自试运行弹窗原样挪出）：弹窗与运行抽屉共用。
 * 顺带去掉 Electron invoke 拒绝时包在外面的那一串（unwrapIpcError）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));

import {
  isAlreadyRunningError,
  mapRunTestError,
} from "../../src-react/domains/ai/orchestration/lib/run-test-error";

const t = vi.fn((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key,
);

describe("mapRunTestError", () => {
  afterEach(() => t.mockClear());

  it("GRAPH_ALREADY_RUNNING / WORKSPACE_NOT_FOUND 各出自己的提示，其余带原因", () => {
    expect(mapRunTestError(new Error("GRAPH_ALREADY_RUNNING"), t)).toBe(
      "chat:orchestration.testRun.alreadyRunning",
    );
    expect(mapRunTestError(new Error("WORKSPACE_NOT_FOUND"), t)).toBe(
      "chat:orchestration.testRun.workspaceMissing",
    );
    expect(mapRunTestError(new Error("db locked"), t)).toBe(
      'chat:orchestration.testRun.failed:{"message":"db locked"}',
    );
  });

  it("原因去掉 Electron 的调用包装；不是 Error 的值按字符串取", () => {
    const wrapped =
      "Error invoking remote method 'orchestration:runTest': Error: db locked";
    expect(mapRunTestError(new Error(wrapped), t)).toBe(
      'chat:orchestration.testRun.failed:{"message":"db locked"}',
    );
    expect(isAlreadyRunningError("x GRAPH_ALREADY_RUNNING y")).toBe(true);
    expect(isAlreadyRunningError(new Error("nope"))).toBe(false);
  });
});
