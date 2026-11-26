/**
 * 成员 agent 循环装配测试（A2 批 Task 1，spec 2026-11-26）：
 * ①多步循环（工具执行回喂+终报聚合）②白名单过滤（allowlist+dispatch 硬剔除）
 * ③token 预算超限收敛（估算钳制，标注不裸崩）④审批挂起 × abortSignal 中止
 * （收敛返回+审批行清理——Review Focus 2，A1 批复合缺陷模式预防锚）
 * + 步数保险丝（recursionLimit 12）+ onChunk 转发占位（T2 接流式）
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  // Log/prisma-client 顶层读取 app.getPath（数据目录冷迁移链路）
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    message: { findMany: async () => [] },
    user: { findUnique: async () => ({ id: 1 }) },
  },
}));

import { z } from "zod";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { scriptedChatModel } from "./helpers/scripted-chat-model";
import { toLangChainTools } from "../../electron/domains/ai/orchestration/langchain-tool-adapter";
import { ApprovalCoordinator } from "../../electron/domains/ai/agent/approval";
import {
  MEMBER_MAX_STEPS,
  MEMBER_TOOL_ALLOWLIST,
  MEMBER_BUDGET_EXHAUSTED_NOTE,
  runMemberAgent,
} from "../../electron/domains/ai/agent/member-loop";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";
import type { AgentStreamOptions } from "../../electron/domains/ai/agent/tool-gate";
import type { TeamMember } from "../../electron/domains/ai/chat/expert-team";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";

const member: TeamMember = {
  id: "macro-analyst",
  name: "顾大局",
  profession: "宏观分析师",
  systemPrompt: "你是宏观分析师",
};

// ---------- 工具与 agent 上下文夹具（agent-loop.test.ts 同款） ----------

const makeReadTool = (
  execute: ToolDefinition<{ path: string }>["execute"] = async () =>
    "     1| hello",
): ToolDefinition<{ path: string }> => ({
  name: "read",
  description: "测试读工具",
  parameters: z.object({ path: z.string() }),
  kind: "read",
  execute: vi.fn(execute),
});

const stubTool = (
  name: string,
  kind: "read" | "write",
  schema: z.ZodType = z.object({ path: z.string() }),
): ToolDefinition => ({
  name,
  description: `测试工具 ${name}`,
  parameters: schema,
  kind,
  execute: vi.fn(async () => "ok"),
});

const makeAgent = (
  approvals: ApprovalCoordinator,
  requestApproval?: AgentStreamOptions["requestApproval"],
  workspacePath = "/tmp/ws",
): AgentStreamOptions => {
  const sessionId = 1;
  return {
    sessionId,
    workspacePath,
    fullAccess: () => false,
    isToolAllowed: async () => false,
    requestApproval:
      requestApproval ??
      ((toolCallId, argSummary) =>
        approvals.request(sessionId, toolCallId, argSummary)),
  };
};

/** 提取后续模型调用收到的 ToolMessage（引擎回喂验证） */
function fedToolResult(
  callsLog: Array<{ messages: BaseMessage[] }>,
): { toolCallId: string; value: string } | null {
  for (const call of callsLog.slice(1)) {
    for (const message of call.messages) {
      if (message instanceof ToolMessage) {
        return {
          toolCallId: message.tool_call_id,
          value: typeof message.content === "string" ? message.content : "",
        };
      }
    }
  }
  return null;
}

describe("runMemberAgent 成员 agent 循环装配", () => {
  it("①多步循环：成员 system 注入、任务 prompt 组装、read 工具执行回喂、终报聚合 text 与 usage", async () => {
    const approvals = new ApprovalCoordinator();
    const readTool = makeReadTool();
    const { model } = scriptedChatModel([
      {
        steps: [
          {
            kind: "tool",
            toolCallId: "t1",
            toolName: "read",
            input: { path: "a.txt" },
          },
        ],
      },
      {
        steps: [{ kind: "text", delta: "结论：文件内容为「     1| hello」" }],
        usage: { input: 11, output: 7 },
      },
    ]);

    const result = await runMemberAgent(member, "评估 a.txt", "前情结论", {
      model,
      toolDefinitions: [readTool],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
    });

    // 两轮模型调用：工具结果自动回喂第二轮，终报含工具产出
    expect(model.calls).toBe(2);
    expect(readTool.execute).toHaveBeenCalled();
    expect(fedToolResult(model.callsLog)).toEqual({
      toolCallId: "t1",
      value: "     1| hello",
    });
    expect(result.report).toContain("     1| hello");
    expect(result.inputTokens).toBe(11);
    expect(result.outputTokens).toBe(7);

    // 成员 systemPrompt 为 system；user prompt 组装【任务】/【前序阶段产出】
    const firstMessages = model.callsLog[0].messages;
    expect(firstMessages[0]).toBeInstanceOf(SystemMessage);
    expect((firstMessages[0] as SystemMessage).content).toBe("你是宏观分析师");
    const userPrompt = String(firstMessages[firstMessages.length - 1].content);
    expect(userPrompt).toContain("【任务】");
    expect(userPrompt).toContain("评估 a.txt");
    expect(userPrompt).toContain("前情结论");
  });

  it("②白名单过滤：write 类与 dispatch 剔除，仅只读 allowlist 到达模型", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "完成" }] },
    ]);

    await runMemberAgent(member, "x", undefined, {
      model,
      toolDefinitions: [
        makeReadTool(),
        stubTool(
          "write",
          "write",
          z.object({ path: z.string(), content: z.string() }),
        ),
        stubTool("dispatch", "read", z.object({ member: z.string() })),
        stubTool("read_skill", "read"),
        stubTool("library_search", "read"),
        stubTool("bash", "write", z.object({ command: z.string() })),
      ],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
    });

    expect(model.callsLog[0].toolNames).toEqual([
      "read",
      "read_skill",
      "library_search",
    ]);
  });

  it("②防递归双保险：覆盖口显式含 dispatch 也硬剔除", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "完成" }] },
    ]);

    await runMemberAgent(
      member,
      "x",
      undefined,
      {
        model,
        toolDefinitions: [stubTool("dispatch", "read"), makeReadTool()],
        agent: makeAgent(approvals),
        toTools: toLangChainTools,
      },
      ["read", "dispatch"],
    );

    expect(model.callsLog[0].toolNames).toEqual(["read"]);
  });

  it("②allowlist 常量锚：read_file 实名 read（builder check 勘误）", () => {
    expect(MEMBER_TOOL_ALLOWLIST).toEqual([
      "read",
      "read_skill",
      "library_search",
    ]);
    expect(MEMBER_MAX_STEPS).toBe(12);
  });

  it("③token 预算超限收敛：流中断路、report 标注预算耗尽、后续轮不再发起", async () => {
    const approvals = new ApprovalCoordinator();
    const readTool = makeReadTool();
    const { model } = scriptedChatModel([
      {
        steps: [
          { kind: "text", delta: "长".repeat(400) },
          {
            kind: "tool",
            toolCallId: "t1",
            toolName: "read",
            input: { path: "a.txt" },
          },
        ],
      },
      { steps: [{ kind: "text", delta: "第二轮不该到达" }] },
    ]);

    const result = await runMemberAgent(member, "x", undefined, {
      model,
      toolDefinitions: [readTool],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
      tokenBudget: 50,
    });

    // 收敛不裸崩：promise resolve、report 带预算耗尽标注且保留已产出部分
    expect(result.report).toContain("token 预算耗尽");
    expect(result.report).toContain(MEMBER_BUDGET_EXHAUSTED_NOTE);
    expect(result.report).toContain("长");
    // 断路生效：预算耗尽后循环停止，第二轮模型调用不发起
    expect(model.calls).toBe(1);
  });

  it("③预算前置钳制：任务输入本身超限时不发起模型调用", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "不该到达" }] },
    ]);

    const result = await runMemberAgent(member, "巨".repeat(400), undefined, {
      model,
      toolDefinitions: [makeReadTool()],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
      tokenBudget: 20,
    });

    expect(model.calls).toBe(0);
    expect(result.report).toContain("token 预算耗尽");
  });

  it("④审批挂起 × abortSignal：收敛返回不悬挂、审批行清理、工具本体未执行", async () => {
    const approvals = new ApprovalCoordinator();
    const requestApproval = vi.fn((toolCallId: string, argSummary: string) =>
      approvals.request(1, toolCallId, argSummary),
    );
    // 默认白名单内的 read 触发审批的真实生产路径：文件门 blocklist
    //（read ∈ FILE_GATE_TOOLS，decideFileAccess 注入 block → 挂起审批）。
    // workspacePath 须真实存在（resolveSafePath realpath 校验，win32 上
    // "/tmp/ws" 不存在会 PATH_OUTSIDE_WORKSPACE 逃逸文件门）
    const ws = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-member-")),
    );
    const readTool = makeReadTool();
    const { model } = scriptedChatModel([
      {
        steps: [
          {
            kind: "tool",
            toolCallId: "t1",
            toolName: "read",
            input: { path: "secret.txt" },
          },
        ],
      },
      { steps: [{ kind: "text", delta: "读完了" }] },
    ]);
    const abort = new AbortController();

    const promise = runMemberAgent(member, "读 secret.txt", undefined, {
      model,
      toolDefinitions: [readTool],
      agent: {
        ...makeAgent(approvals, requestApproval, ws),
        decideFileAccess: () => "block",
      },
      toTools: toLangChainTools,
      abortSignal: abort.signal,
      settleApproval: (toolCallId, approved) =>
        approvals.respond(toolCallId, approved),
    });

    // 审批挂起（决议 promise 永不 resolve，等待 abort 了结）
    await vi.waitFor(() => expect(approvals.pendingCount).toBe(1));
    // argSummary 成员名前缀（设计裁定 3：审批行归属成员标注）
    expect(requestApproval).toHaveBeenCalledWith(
      "t1",
      expect.stringContaining("顾大局"),
      "read",
    );

    abort.abort();
    // 收敛返回（悬挂则测试超时失败）——Review Focus 2
    const result = await promise;
    expect(typeof result.report).toBe("string");
    // 审批行清理：本成员发起的挂起行被 settle 删行，无残留
    expect(approvals.pendingCount).toBe(0);
    // 决议从未到达批准：工具本体未执行
    expect(readTool.execute).not.toHaveBeenCalled();
    fs.rmSync(ws, { recursive: true, force: true });
  });

  it("步数保险丝：模型持续工具调用时按 MEMBER_MAX_STEPS=12 截断", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel(
      Array.from({ length: 20 }, (_, index) => ({
        steps: [
          {
            kind: "tool" as const,
            toolCallId: `t${index}`,
            toolName: "read",
            input: { path: `f${index}.txt` },
          },
        ],
      })),
    );

    const result = await runMemberAgent(member, "x", undefined, {
      model,
      toolDefinitions: [makeReadTool()],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
    });

    expect(model.calls).toBe(12);
    expect(typeof result.report).toBe("string");
  });

  it("onChunk 转发占位：成员循环 chunk 原样透传 host.onChunk（T2 接流式）", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "成员结论" }] },
    ]);
    const chunks: ChatStreamChunk[] = [];

    await runMemberAgent(member, "x", undefined, {
      model,
      toolDefinitions: [makeReadTool()],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(chunks.map((c) => c.type)).toContain("text-delta");
  });

  it("上游模型失败：errorCode 上抛（dispatch 侧 catch 为结构化工具错误）", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "部分" }],
        error: Object.assign(new Error("Unauthorized"), { statusCode: 401 }),
      },
    ]);

    await expect(
      runMemberAgent(member, "x", undefined, {
        model,
        toolDefinitions: [],
        agent: makeAgent(approvals),
        toTools: toLangChainTools,
      }),
    ).rejects.toThrow("Unauthorized");
  });
});
