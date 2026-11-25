// C1 批 Task 3：runToolCall 返回 ToolRunOutcome 协议单测——终态判定脱离
// 「错误:」字符串前缀。三面钉死：(a) 结构化错误臂 → error 终态 + finalStates
// 登记 + 回喂「错误: x」；(b) 成功直返文案恰含「错误:」前缀（旧协议假阳性）
// → done 终态、finalStates 无记录；(c) denied/aborted 提前返回路径行为逐字
// 保持（chunk/文案/终态不变），仅返回值包 outcome（error: true）。
// harness 照 tests/ai/monitor-emit-chat.test.ts 先例（mock electron/prisma）。
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: {
    on: vi.fn(),
    getPath: vi.fn(() => "/tmp"),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  shell: { trashItem: vi.fn(async (p: string) => void p) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));

import {
  runToolCall,
  type AgentStreamOptions,
} from "../../electron/domains/ai/agent/tool-gate";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";
import { toolError, type ToolResult } from "@tianshu/core";

function makeAgent(over: Partial<AgentStreamOptions> = {}): AgentStreamOptions {
  return {
    sessionId: 1,
    fullAccess: () => false,
    isToolAllowed: async () => false,
    requestApproval: async () => true,
    ...over,
  };
}

function makeDef(
  output: ToolResult,
  over: Partial<ToolDefinition> = {},
): ToolDefinition {
  return {
    name: "read",
    description: "outcome stub",
    parameters: {},
    kind: "read",
    execute: async () => output,
    ...over,
  };
}

describe("runToolCall ToolRunOutcome（C1 批 Task 3）", () => {
  it("结构化错误臂 → chunk error 终态 + finalStates 登记 + 回喂「错误: x」", async () => {
    const chunks: ChatStreamChunk[] = [];
    const events: Array<{ toolName: string; state: string }> = [];
    const finalStates = new Map<string, "done" | "denied" | "error">();
    const outcome = await runToolCall(
      makeDef(toolError("x")),
      makeAgent({
        toolStats: (e) => events.push(e),
      }),
      "c-err",
      {},
      undefined,
      (c) => chunks.push(c),
      finalStates,
    );
    expect(outcome).toEqual({ text: "错误: x", error: true });
    expect(finalStates.get("c-err")).toBe("error");
    expect(chunks.filter((c) => c.type === "tool-update")).toEqual([
      {
        type: "tool-update",
        toolCallId: "c-err",
        toolName: "read",
        state: "running",
      },
      {
        type: "tool-update",
        toolCallId: "c-err",
        toolName: "read",
        state: "error",
        output: "错误: x",
      },
    ]);
    expect(events).toEqual([
      { toolName: "read", state: "error", durationMs: expect.any(Number) },
    ]);
  });

  it("成功直返文案含「错误:」前缀（旧协议假阳性）→ done 终态、finalStates 无记录", async () => {
    const chunks: ChatStreamChunk[] = [];
    const finalStates = new Map<string, "done" | "denied" | "error">();
    const outcome = await runToolCall(
      makeDef("错误: 这是文件内容"),
      makeAgent(),
      "c-ok",
      {},
      undefined,
      (c) => chunks.push(c),
      finalStates,
    );
    expect(outcome).toEqual({ text: "错误: 这是文件内容", error: false });
    expect(finalStates.has("c-ok")).toBe(false);
    const last = chunks[chunks.length - 1];
    expect(last).toMatchObject({ state: "done", output: "错误: 这是文件内容" });
  });

  it("审批拒绝 → denied chunk/文案/终态逐字保持，outcome 包 error: true", async () => {
    const chunks: ChatStreamChunk[] = [];
    const finalStates = new Map<string, "done" | "denied" | "error">();
    const outcome = await runToolCall(
      makeDef("用户拒绝了此操作", { kind: "write" }),
      makeAgent({ requestApproval: async () => false }),
      "c-denied",
      {},
      undefined,
      (c) => chunks.push(c),
      finalStates,
    );
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
    expect(finalStates.get("c-denied")).toBe("denied");
    const denied = chunks.find(
      (c) => c.type === "tool-update" && c.state === "denied",
    );
    expect(denied).toMatchObject({
      toolCallId: "c-denied",
      output: "用户拒绝了此操作",
    });
  });

  it("审批中止 → finalStates error + 「已中断」回喂，outcome error: true", async () => {
    const finalStates = new Map<string, "done" | "denied" | "error">();
    const controller = new AbortController();
    const pending = runToolCall(
      makeDef("已中断", { kind: "write" }),
      makeAgent({
        requestApproval: () => new Promise<boolean>(() => {}),
      }),
      "c-aborted",
      {},
      controller.signal,
      undefined,
      finalStates,
    );
    controller.abort();
    const outcome = await pending;
    expect(outcome).toEqual({ text: "已中断", error: true });
    expect(finalStates.get("c-aborted")).toBe("error");
  });

  it("执行中止（raceWithAbort onAbort 胜出）→ 同口径 error: true，「已中断」原文不加前缀", async () => {
    const chunks: ChatStreamChunk[] = [];
    const events: Array<{ toolName: string; state: string }> = [];
    const finalStates = new Map<string, "done" | "denied" | "error">();
    const controller = new AbortController();
    const pending = runToolCall(
      // execute 永挂：abort 竞速必走 onAbort 分支（spec §4.5 中止兜底）
      { ...makeDef("never"), execute: () => new Promise<ToolResult>(() => {}) },
      makeAgent({ toolStats: (e) => events.push(e) }),
      "c-exec-abort",
      {},
      controller.signal,
      (c) => chunks.push(c),
      finalStates,
    );
    controller.abort();
    const outcome = await pending;
    expect(outcome).toEqual({ text: "已中断", error: true });
    expect(finalStates.get("c-exec-abort")).toBe("error");
    // 中止早退不发终态 chunk / toolStats（spec §4.2 口径保持）：只有 running
    expect(chunks.filter((c) => c.type === "tool-update")).toEqual([
      {
        type: "tool-update",
        toolCallId: "c-exec-abort",
        toolName: "read",
        state: "running",
      },
    ]);
    expect(events).toEqual([]);
  });
});
