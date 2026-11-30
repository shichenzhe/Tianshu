/**
 * 成员 agent 循环装配测试（A2 批 Task 1，spec 2026-11-26）：
 * ①多步循环（工具执行回喂+终报聚合）②白名单过滤（allowlist+dispatch 硬剔除）
 * ③token 预算超限收敛（估算钳制，标注不裸崩）④审批挂起 × abortSignal 中止
 * （收敛返回+审批行清理——Review Focus 2，A1 批复合缺陷模式预防锚）
 * + 步数保险丝（maxSteps 12）+ 上游失败上抛。
 * A2 批 Task 2 增流式锚：memberUpdate 转发（文本渐进/工具步骤行/审批链
 * 原样透传/done 翻转）+ 并行双成员交错路由不串扰（Review Focus 4）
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
import type { ChatGenerationChunk } from "@langchain/core/outputs";
import {
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import {
  ScriptedChatModel,
  scriptedChatModel,
  type StepScript,
} from "./helpers/scripted-chat-model";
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

const memberB: TeamMember = {
  id: "risk-officer",
  name: "严守仓",
  profession: "风控官",
  systemPrompt: "你是风控官",
};

/** memberUpdate chunk 收窄类型（断言字段用） */
type MemberUpdateChunk = Extract<ChatStreamChunk, { type: "member-update" }>;

// ---------- 流式交错编排替身（A2 批 Task 2 Review Focus 4） ----------

/**
 * 流间门控模型：包装 ScriptedChatModel，每个流式 chunk 事件外显前先过
 * gate——ScriptedChatModel 在 chunk yield 恢复后才驱动 handleLLMNewToken
 * （流式事件源），包装消费节奏即确定性控制 chunk 事件到达序
 */
class GatedChatModel extends ScriptedChatModel {
  constructor(
    scripts: StepScript[],
    private readonly gate: () => Promise<void>,
  ) {
    super(scripts);
  }

  override async *_streamResponseChunks(
    ...args: Parameters<ScriptedChatModel["_streamResponseChunks"]>
  ): AsyncGenerator<ChatGenerationChunk> {
    for await (const generation of super._streamResponseChunks(...args)) {
      yield generation;
      await this.gate();
    }
  }
}

/**
 * 双流交错闸：按预订序逐个放行（["a","b","a","b"] = a/b 交替各两次）。
 * 闸序未走完而某流缺席即永久挂起（测试超时）——测试能跑完本身就是
 * 双流真实并发的证据；turns() 供断言闸序全消费
 */
function makeTurnstile(order: string[]) {
  let cursor = 0;
  const waiters: Array<{ id: string; resolve: () => void }> = [];
  const settle = () => {
    while (waiters.length > 0 && order[cursor] === waiters[0].id) {
      waiters.shift()?.resolve();
      cursor += 1;
    }
  };
  return {
    gate: (id: string) => () =>
      new Promise<void>((resolve) => {
        waiters.push({ id, resolve });
        settle();
      }),
    turns: () => cursor,
  };
}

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
      round: 1,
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
      round: 1,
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
        round: 1,
      },
      ["read", "dispatch"],
    );

    expect(model.callsLog[0].toolNames).toEqual(["read"]);
  });

  it('②覆盖口只能扩只读面：allowTools=["write"] 装配空集（kind=read 前置过滤）', async () => {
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
        toolDefinitions: [
          makeReadTool(),
          stubTool(
            "write",
            "write",
            z.object({ path: z.string(), content: z.string() }),
          ),
        ],
        agent: makeAgent(approvals),
        toTools: toLangChainTools,
        round: 1,
      },
      ["write"],
    );

    // 覆盖口换名到不了 kind=read 面：白名单含 write 也装配空集
    expect(model.callsLog[0].toolNames).toEqual([]);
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
      round: 1,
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
      round: 1,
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
      round: 1,
      abortSignal: abort.signal,
      settleApproval: (toolCallId, approved) =>
        approvals.respond(toolCallId, approved),
    });

    // 审批挂起（决议 promise 永不 resolve，等待 abort 了结）
    await vi.waitFor(() => expect(approvals.pendingCount).toBe(1));
    // argSummary 成员名前缀（设计裁定 3：审批行归属成员标注）；
    // 第 3/4 参 toolName/args 原样透传（审批消费批 d83c5e61——落行摘要
    // argsDigest 跨成员包装稳定的前提，成员包装只改 argSummary 展示）
    expect(requestApproval).toHaveBeenCalledWith(
      "t1",
      expect.stringContaining("顾大局"),
      "read",
      { path: "secret.txt" },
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
      round: 1,
    });

    expect(model.calls).toBe(12);
    expect(typeof result.report).toBe("string");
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
        round: 1,
      }),
    ).rejects.toThrow("Unauthorized");
  });
});

describe("runMemberAgent 流式转发（A2 批 Task 2 memberUpdate）", () => {
  it("①并行双成员交错流式：memberId 路由不串扰、归属字段逐 chunk 正确（Review Focus 4）", async () => {
    const approvals = new ApprovalCoordinator();
    // 闸序 a/b 交替各两 chunk：A 持 A2 未发等 B 发 B1——双流真实并发重叠
    //（B 缺席则闸停在 order[1]，测试超时失败——完成即并发证据）
    const turnstile = makeTurnstile(["a", "b", "a", "b"]);
    const modelA = new GatedChatModel(
      [
        {
          steps: [
            { kind: "text", delta: "A1" },
            { kind: "text", delta: "A2" },
          ],
        },
      ],
      turnstile.gate("a"),
    );
    const modelB = new GatedChatModel(
      [
        {
          steps: [
            { kind: "text", delta: "B1" },
            { kind: "text", delta: "B2" },
          ],
        },
      ],
      turnstile.gate("b"),
    );
    const chunks: ChatStreamChunk[] = [];
    const makeHost = (model: BaseChatModel, round: number) => ({
      model,
      toolDefinitions: [],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
      round,
      onChunk: (chunk: ChatStreamChunk) => chunks.push(chunk),
    });

    await Promise.all([
      runMemberAgent(member, "任务A", undefined, makeHost(modelA, 1)),
      runMemberAgent(memberB, "任务B", undefined, makeHost(modelB, 2)),
    ]);

    // 闸 4 轮全消费：两流各两 chunk 均经闸外显（交错执行成立）
    expect(turnstile.turns()).toBe(4);
    const updates = chunks.filter(
      (chunk): chunk is MemberUpdateChunk => chunk.type === "member-update",
    );
    const texts = updates.filter((chunk) => !chunk.done);
    // 归属不串扰：各自文本序列完整拼接（串扰即混入对方增量）
    expect(
      texts
        .filter((chunk) => chunk.memberId === "macro-analyst")
        .map((chunk) => chunk.text)
        .join(""),
    ).toBe("A1A2");
    expect(
      texts
        .filter((chunk) => chunk.memberId === "risk-officer")
        .map((chunk) => chunk.text)
        .join(""),
    ).toBe("B1B2");
    // 逐 chunk 归属字段正确：memberName/round 与 memberId 同源不串
    for (const chunk of texts) {
      if (chunk.memberId === "macro-analyst") {
        expect(chunk.memberName).toBe("顾大局");
        expect(chunk.round).toBe(1);
      } else {
        expect(chunk.memberId).toBe("risk-officer");
        expect(chunk.memberName).toBe("严守仓");
        expect(chunk.round).toBe(2);
      }
    }
    // 首个 memberUpdate 携带任务描述（running 卡头部展示），后续省略
    expect(
      texts.find((chunk) => chunk.memberId === "macro-analyst")?.task,
    ).toBe("任务A");
    expect(
      texts
        .filter((chunk) => chunk.memberId === "macro-analyst")
        .slice(1)
        .every((chunk) => chunk.task === undefined),
    ).toBe(true);
    // 收敛各发一次 done 翻转
    expect(updates.filter((chunk) => chunk.done)).toHaveLength(2);
  });

  it("转发语义：text 渐进、tool 步骤行、审批链原样透传、reasoning 不外显、done 翻转", async () => {
    const approvals = new ApprovalCoordinator();
    // 审批链真实生产路径（T1 盲区）：read ∈ 白名单 × 文件门 blocklist →
    // 挂起审批；决议自动批准走完整 awaiting-approval → running → done 链
    const ws = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-member-t2-")),
    );
    const readTool = makeReadTool();
    const { model } = scriptedChatModel([
      {
        steps: [
          { kind: "reasoning", delta: "成员内部思考不应外显" },
          {
            kind: "tool",
            toolCallId: "t1",
            toolName: "read",
            input: { path: "a.txt" },
          },
        ],
      },
      { steps: [{ kind: "text", delta: "结论" }] },
    ]);
    const chunks: ChatStreamChunk[] = [];

    await runMemberAgent(member, "评估", undefined, {
      model,
      toolDefinitions: [readTool],
      agent: {
        ...makeAgent(approvals, async () => true, ws),
        decideFileAccess: () => "block",
      },
      toTools: toLangChainTools,
      round: 1,
      onChunk: (chunk) => chunks.push(chunk),
    });
    fs.rmSync(ws, { recursive: true, force: true });

    const updates = chunks.filter(
      (chunk): chunk is MemberUpdateChunk => chunk.type === "member-update",
    );
    // 工具步骤行在先：read ∈ FILE_GATE_TOOLS × blocklist 走审批链，ready 态
    // 包装 phase tool（首个 memberUpdate 携带 task——首见即发不分相位）
    expect(updates[0]).toMatchObject({
      memberId: "macro-analyst",
      memberName: "顾大局",
      round: 1,
      phase: "tool",
      text: "read → a.txt",
      task: "评估",
    });
    // 文本渐进：成员结论经 memberUpdate phase text 到达（task 已首见不再带）
    const textUpdate = updates.find(
      (chunk) => chunk.phase === "text" && !chunk.done,
    );
    expect(textUpdate).toMatchObject({
      memberId: "macro-analyst",
      text: "结论",
    });
    expect(textUpdate?.task).toBeUndefined();
    // reasoning 不外显：无任何 chunk 携带成员思考文本
    expect(
      chunks.some((chunk) => JSON.stringify(chunk).includes("内部思考")),
    ).toBe(false);
    // 成员工具卡不进主面板：ready 态 tool-update 不原样透传
    expect(
      chunks.some(
        (chunk) => chunk.type === "tool-update" && chunk.state === "ready",
      ),
    ).toBe(false);
    // 审批链原样透传（T1 盲区消解）：横幅渲染链消费的 chunk 形状不变
    expect(chunks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool-update",
          toolCallId: "t1",
          toolName: "read",
          state: "awaiting-approval",
        }),
        expect.objectContaining({
          type: "approval-request",
          toolCallId: "t1",
          toolName: "read",
        }),
        expect.objectContaining({
          type: "tool-update",
          toolCallId: "t1",
          state: "running",
        }),
        expect.objectContaining({
          type: "tool-update",
          toolCallId: "t1",
          state: "done",
        }),
      ]),
    );
    // 收敛 done 翻转收尾
    const doneChunks = updates.filter((chunk) => chunk.done);
    expect(doneChunks).toHaveLength(1);
    expect(doneChunks[0].memberId).toBe("macro-analyst");
  });

  it("预算前置钳制不开发流式卡：零 chunk 转发（无空 done 卡）", async () => {
    const approvals = new ApprovalCoordinator();
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "不该到达" }] },
    ]);
    const chunks: ChatStreamChunk[] = [];

    await runMemberAgent(member, "巨".repeat(400), undefined, {
      model,
      toolDefinitions: [makeReadTool()],
      agent: makeAgent(approvals),
      toTools: toLangChainTools,
      round: 1,
      tokenBudget: 20,
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(chunks).toEqual([]);
  });
});
