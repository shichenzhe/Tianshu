/**
 * B4 批 Task 4 装配面验收：Anthropic cache_control 断点 + 瘦身豁免。
 *
 * ①chat 面装配（严格 provider.type 门控）：anthropic 族 →
 *   ChatStreamOptions.cacheControl 注入 + 引擎实收消息 system 尾块/
 *   conversation 最后 user turn 携 ephemeral cache_control（经真
 *   @tianshu/core runChatStream + scripted 模型捕获，@langchain/anthropic
 *   1.5.12 content-block 透传形态 probe 实证）。
 * ②非 anthropic 族零污染：openai-compatible → cacheControl 不传，
 *   引擎实收消息为纯字符串 content，全量无 cache_control 字段。
 * ③瘦身豁免 × 超窗兜底（Review Focus 5）：anthropic 族旧轮工具输出
 *   不瘦身（全文回喂）；同历史小窗口下 truncateHistory 仍兜底裁剪——
 *   豁免 ≠ 不截断。
 * ④引擎侧二次门控：cacheControl 误传 + 非 anthropic 族模型 →
 *   不标记不豁免（防御深度，_llmType 探针口径）。
 * ⑤cacheControl 缺席路径 = 现状（既有套件零改动绿由全量回归背书）。
 *
 * 骨架同 chat-request-context.test.ts（prisma 桩 + 模型工厂替身 +
 * @tianshu/core runChatStream spy 捕获装配 options + 原样透传）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true })) },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

// assembleContext 读通道（按用例覆写返回行；vi.hoisted 供 mock 工厂引用）
const assembleReads = vi.hoisted(() => ({
  model: { findUnique: vi.fn() },
  provider: { findUnique: vi.fn() },
  assistant: { findUnique: vi.fn() },
}));

// —— prisma 桩（chat-request-context.test.ts 同款骨架）——
const prismaStub = {
  messages: [] as Array<{
    id: number;
    sessionId: number;
    role: string;
    blocks: string;
    error: string | null;
  }>,
  messageFindMany: vi.fn((args?: { where?: { sessionId?: number } }) =>
    prismaStub.messages.filter(
      (m) => !args?.where?.sessionId || m.sessionId === args.where.sessionId,
    ),
  ),
};

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    user: { findUnique: async () => ({ id: 1 }) },
    option: {
      findMany: async () => [],
      findFirst: vi.fn(async () => null),
      updateMany: async () => ({ count: 0 }),
      create: async () => undefined,
    },
    llmCallEvent: { findMany: async () => [] },
    message: {
      findMany: (args?: unknown) => prismaStub.messageFindMany(args),
      deleteMany: async () => ({ count: 0 }),
    },
    toolPermission: {
      findMany: async () => [],
      findUnique: async () => null,
      findFirst: async () => null,
      update: async () => null,
    },
    workspace: { findMany: async () => [] },
    approvalPending: {
      create: vi.fn(async () => undefined),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      findMany: async () => [],
    },
    automationRun: { updateMany: async () => ({ count: 0 }) },
    $transaction: vi.fn(async (ops: Array<Promise<unknown>>) => {
      for (const op of ops) {
        await op;
      }
    }),
    ...assembleReads,
    model: {
      findUnique: assembleReads.model.findUnique,
      findMany: async () => [],
    },
    provider: { findUnique: assembleReads.provider.findUnique },
    assistant: { findUnique: assembleReads.assistant.findUnique },
  },
}));

vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));

// 模型工厂 mock：send 级用例注入 scripted 模型（chat-request-context 同款）
const mockFactory = vi.hoisted(() => ({
  current: null as null | (() => unknown),
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: () => {
      if (!mockFactory.current) {
        throw new Error("测试未注入 mock 模型工厂");
      }
      return mockFactory.current();
    },
  }),
);

// —— @tianshu/core runChatStream spy：装配 options 捕获（cacheControl
//    断言）+ 原样透传（引擎全真——断点经真 core 装配）——
const coreCalls = vi.hoisted(() => ({
  options: [] as Array<Record<string, unknown>>,
}));
vi.mock("@tianshu/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tianshu/core")>();
  return {
    ...actual,
    runChatStream: (options: Record<string, unknown>) => {
      coreCalls.options.push(options);
      return actual.runChatStream(options as never);
    },
  };
});

import { checkpointsDbPath } from "../../electron/commons/paths";
import * as checkpointStore from "../../electron/domains/ai/orchestration/checkpoint-store";
import ChatService, {
  runChatStream as runChatStreamWrapper,
} from "../../electron/domains/ai/chat/chat.service";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";
import {
  ScriptedChatModel,
  scriptedChatModel,
} from "./helpers/scripted-chat-model";
import {
  ensureTokenCounting,
  resetTokenCountingForTests,
  SUMMARY_SYSTEM_PROMPT,
} from "@tianshu/core";

// ---------- checkpoints.db 直连清场（第二连接用毕即关——Windows 句柄） ----------

const cleanChatThreads = async (): Promise<void> => {
  const dbPath = checkpointsDbPath();
  if (!existsSync(dbPath)) {
    return;
  }
  const db = new Database(dbPath);
  try {
    const rows = db
      .prepare("SELECT DISTINCT thread_id AS tid FROM checkpoints")
      .all() as Array<{ tid: string }>;
    for (const { tid } of rows) {
      if (tid.startsWith("chat-")) {
        await checkpointStore.deleteChatThread?.(tid);
      }
    }
  } finally {
    db.close();
  }
};

// ---------- 会话/装配夹具 ----------

const sessionsStub = (sessionId: number): SessionRepository =>
  ({
    getSession: vi.fn(async () => ({
      id: sessionId,
      userId: 1,
      assistantId: 1,
      archivedAt: null,
      workspaceId: null,
      projectId: null,
      mode: null,
      scenario: null,
      compactedUpToId: null,
      summary: null,
      title: "已命名",
    })),
    getEffectiveModelId: vi.fn(async () => 5),
    getWorkspace: vi.fn(async () => null),
    setSessionModel: vi.fn(async () => undefined),
    appendMessage: vi.fn(
      async (p: {
        sessionId: number;
        role: string;
        blocks: string;
        error?: string;
      }) => {
        prismaStub.messages.push({
          id: prismaStub.messages.length + 1,
          sessionId: p.sessionId,
          role: p.role,
          blocks: p.blocks,
          error: p.error ?? null,
        });
        return {};
      },
    ),
    autotitleIfDefault: vi.fn(async () => undefined),
  }) as unknown as SessionRepository;

/** 组装读通道行注入（model/provider 必在；provider.type 按用例切换） */
const seedAssembleRows = (providerType: string): void => {
  assembleReads.model.findUnique.mockResolvedValue({
    id: 5,
    providerId: 1,
    modelId: "test-model",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
  });
  assembleReads.provider.findUnique.mockResolvedValue({
    id: 1,
    type: providerType,
    baseUrl: "http://127.0.0.1:9",
    apiKey: "k",
    extraHeaders: null,
  });
  assembleReads.assistant.findUnique.mockResolvedValue({
    id: 1,
    systemPrompt: "助手指令",
    temperature: null,
    topP: null,
    maxTokens: null,
  });
};

/** scripted 模型 + family 覆写（引擎侧二次门控用例） */
const scriptedAs = (
  family: string,
  scripts?: Parameters<typeof scriptedChatModel>[0],
): ScriptedChatModel => {
  const { model } = scriptedChatModel(
    scripts ?? [{ steps: [{ kind: "text", delta: "答" }] }],
  );
  (model as unknown as { _llmType: () => string })._llmType = () => family;
  return model;
};

beforeEach(async () => {
  prismaStub.messages = [];
  coreCalls.options.length = 0;
  resetTokenCountingForTests();
  await ensureTokenCounting();
  seedAssembleRows("openai-compatible");
});

afterEach(async () => {
  mockFactory.current = null;
  await cleanChatThreads();
});

// ===========================================================================
// A. chat 面装配（严格 provider.type 门控）
// ===========================================================================

describe("ChatService cacheControl 装配（provider.type 门控）", () => {
  it("A1 anthropic 族：cacheControl 注入引擎 + system 尾块/最后 user turn 携 ephemeral cache_control（真 core 装配，文本逐字节保真）", async () => {
    seedAssembleRows("anthropic");
    const sessionId = 220;
    prismaStub.messages.push(
      {
        id: 1,
        sessionId,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "旧问" }]),
        error: null,
      },
      {
        id: 2,
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text: "旧答" }]),
        error: null,
      },
    );
    const model = scriptedAs("anthropic", [
      { steps: [{ kind: "text", delta: "答" }] },
      { steps: [{ kind: "text", delta: "备用" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.send({ sessionId, content: "新问" }, 1);
    expect(coreCalls.options).toHaveLength(1);
    const o = coreCalls.options[0] as Record<string, unknown>;
    expect(o.cacheControl).toEqual({ kind: "anthropic" });
    expect(o.system).toBe("助手指令");

    // —— 引擎实收消息（@langchain content-block 透传形态的真装配）——
    expect(model.seenInputs).toHaveLength(1);
    const messages = model.seenInputs[0];
    const first = messages[0];
    expect(first).toBeInstanceOf(SystemMessage);
    expect(first.content).toEqual([
      {
        type: "text",
        text: "助手指令",
        cache_control: { type: "ephemeral" },
      },
    ]);
    // conversation 最后 user turn 断点：内容块化 + 标记（time-context
    // 时间行注最后一条 user 消息头部，随正文同块保真）
    const last = messages[messages.length - 1];
    expect(last).toBeInstanceOf(HumanMessage);
    expect(last.content).toEqual([
      {
        type: "text",
        text: expect.stringMatching(/^当前时间：.*\n新问$/s),
        cache_control: { type: "ephemeral" },
      },
    ]);
    // 中间历史消息不受影响（旧问为纯字符串 content）
    const older = messages.find((m) => m instanceof HumanMessage && m !== last);
    expect(older?.content).toBe("旧问");
  });

  it("A2 openai-compatible 族：cacheControl 不传 + 引擎实收纯字符串 content，全量零 cache_control（Review Focus 4）", async () => {
    seedAssembleRows("openai-compatible");
    const sessionId = 221;
    const model = scriptedAs("anthropic", [
      { steps: [{ kind: "text", delta: "答" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.send({ sessionId, content: "新问" }, 1);
    const o = coreCalls.options[0] as Record<string, unknown>;
    // 非 anthropic 族不传（缺席 = 现状逐字节等价）
    expect(o.cacheControl).toBeUndefined();
    // 引擎实收：system 与 user 均纯字符串（engine 侧 family 门控兜底——
    // 即使 family 为 anthropic 形状，cacheControl 缺席也不标）；末条 user
    // 含 time-context 时间行头（后移形态，与标记面无关）
    const messages = model.seenInputs[0];
    expect(messages[0].content).toBe("助手指令");
    expect(messages[messages.length - 1].content).toMatch(
      /^当前时间：.*\n新问$/s,
    );
    expect(JSON.stringify(messages)).not.toContain("cache_control");
  });

  it("A3 用量拆解同口径豁免（anthropic 旧轮工具输出不瘦身计入）：anthropic messages > openai-compatible", async () => {
    const sessionId = 222;
    // 旧轮超限工具输出（8000 CJK 字符 ≈ 8000 token > 3000 阈值——校准态；
    // 旧轮垫两轮后续工具轮：TRIM_RECENT_ROUNDS=2 之外才会被现状瘦身）
    prismaStub.messages.push(
      {
        id: 1,
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([
          {
            type: "tool_call",
            toolCallId: "t1",
            toolName: "read",
            args: { path: "a.ts" },
            state: "done",
            output: "字".repeat(8000),
          },
        ]),
        error: null,
      },
      {
        id: 2,
        sessionId,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "继续" }]),
        error: null,
      },
      {
        id: 3,
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([
          {
            type: "tool_call",
            toolCallId: "t2",
            toolName: "read",
            args: { path: "b.ts" },
            state: "done",
            output: "ok",
          },
        ]),
        error: null,
      },
      {
        id: 4,
        sessionId,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "再看" }]),
        error: null,
      },
      {
        id: 5,
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([
          {
            type: "tool_call",
            toolCallId: "t3",
            toolName: "read",
            args: { path: "c.ts" },
            state: "done",
            output: "ok",
          },
        ]),
        error: null,
      },
      {
        id: 6,
        sessionId,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "总结" }]),
        error: null,
      },
    );
    const service = new ChatService(sessionsStub(sessionId));

    seedAssembleRows("anthropic");
    const anthropicView = await service.getUsageBreakdown(sessionId, 1);
    seedAssembleRows("openai-compatible");
    const openaiView = await service.getUsageBreakdown(sessionId, 1);

    expect(anthropicView).not.toBeNull();
    expect(openaiView).not.toBeNull();
    // 豁免面：anthropic 按全文计（旧轮不瘦身）；非豁免面：瘦身至头+尾
    expect(anthropicView!.messages).toBeGreaterThan(
      openaiView!.messages + 3000,
    );
  });
});

// ===========================================================================
// A'. 摘要请求（CH9）：一次性请求——不挂工具、不标缓存断点
// ===========================================================================

describe("ChatService 摘要请求（CH9）：Anthropic 族不标缓存断点、不挂工具", () => {
  it("摘要请求不带 cacheControl、toolDefinitions 为空、system 固定；普通回合照旧带", async () => {
    seedAssembleRows("anthropic");
    const sessionId = 223;
    // 首轮超大（进摘要）、末轮短（进保留窗口）：压缩有可摘要的内容
    prismaStub.messages.push(
      {
        id: 1,
        sessionId,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "旧".repeat(50000) }]),
        error: null,
      },
      {
        id: 2,
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text: "旧答" }]),
        error: null,
      },
      {
        id: 3,
        sessionId,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "新问" }]),
        error: null,
      },
      {
        id: 4,
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text: "新答" }]),
        error: null,
      },
    );
    const model = scriptedAs("anthropic", [
      { steps: [{ kind: "text", delta: "摘要" }] },
      { steps: [{ kind: "text", delta: "答" }] },
    ]);
    mockFactory.current = () => model;
    // 压缩轮要拿落库行 id（指令行 = 回滚范围、摘要行 = 压缩点）与回填口
    let nextId = 100;
    const sessions = sessionsStub(sessionId) as unknown as Record<
      string,
      unknown
    >;
    sessions.appendMessage = vi.fn(async () => ({ id: nextId++ }));
    sessions.updateSummary = vi.fn(async () => undefined);
    const service = new ChatService(sessions as unknown as SessionRepository);

    await service.compact(sessionId, 1);
    await service.send({ sessionId, content: "再问" }, 1);

    expect(coreCalls.options).toHaveLength(2);
    const [summary, plain] = coreCalls.options as Array<
      Record<string, unknown>
    >;
    // 摘要请求：一次性请求，缓存写了也用不上；工具对摘要无意义
    expect(summary.cacheControl).toBeUndefined();
    expect(summary.toolDefinitions).toEqual([]);
    expect(summary.system).toBe(SUMMARY_SYSTEM_PROMPT);
    // 引擎实收：system 为纯字符串（没有 cache_control 块）
    const summaryMessages = model.seenInputs[0];
    expect(summaryMessages[0].content).toBe(SUMMARY_SYSTEM_PROMPT);
    expect(JSON.stringify(summaryMessages)).not.toContain("cache_control");
    // 普通回合照旧
    expect(plain.cacheControl).toEqual({ kind: "anthropic" });
  });
});

// ===========================================================================
// B. core 缝隙（trim 豁免 × 超窗兜底 × 引擎侧二次门控）
// ===========================================================================

describe("runChatStream cacheControl 缝隙（trim 豁免/超窗兜底/二次门控）", () => {
  /** 旧轮超限工具输出历史（第 3 工具轮超限 → 现状瘦身面；末尾 user 新问） */
  const toolHistory = () => [
    {
      role: "assistant" as const,
      blocks: JSON.stringify([
        {
          type: "tool_call",
          toolCallId: "t1",
          toolName: "read",
          args: { path: "a.ts" },
          state: "done",
          output: "字".repeat(4000),
        },
      ]),
    },
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "继续" }]),
    },
    {
      role: "assistant" as const,
      blocks: JSON.stringify([
        {
          type: "tool_call",
          toolCallId: "t2",
          toolName: "read",
          args: { path: "b.ts" },
          state: "done",
          output: "ok",
        },
      ]),
    },
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "再看" }]),
    },
    {
      role: "assistant" as const,
      blocks: JSON.stringify([
        {
          type: "tool_call",
          toolCallId: "t3",
          toolName: "read",
          args: { path: "c.ts" },
          state: "done",
          output: "ok",
        },
      ]),
    },
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "新问" }]),
    },
  ];

  /** ToolMessage 内容（引擎实收回喂） */
  const toolFeedContent = (model: ScriptedChatModel): string => {
    const toolMsg = model.seenInputs[0].find((m) => m.getType() === "tool");
    return typeof toolMsg?.content === "string" ? toolMsg.content : "";
  };

  it("B1 anthropic 族豁免：旧轮超限输出全文回喂（无「[已截断」）；同历史缺 cacheControl 照常瘦身", async () => {
    // 豁免路径：cacheControl + anthropic family
    const exemptModel = scriptedAs("anthropic");
    const exempt = await runChatStreamWrapper({
      model: exemptModel,
      history: toolHistory(),
      params: {},
      cacheControl: { kind: "anthropic" },
    });
    expect(exempt.errorCode).toBeUndefined();
    expect(toolFeedContent(exemptModel)).toBe("字".repeat(4000));
    expect(toolFeedContent(exemptModel)).not.toContain("[已截断");

    // 对照：缺席路径（现状）——同历史照常瘦身
    const trimmedModel = scriptedAs("scripted-test");
    await runChatStreamWrapper({
      model: trimmedModel,
      history: toolHistory(),
      params: {},
    });
    expect(toolFeedContent(trimmedModel)).toContain("[已截断");
  });

  it("B2 豁免 ≠ 不截断：超窗下 truncateHistory 仍兜底裁剪（Review Focus 5）", async () => {
    const model = scriptedAs("anthropic");
    const result = await runChatStreamWrapper({
      model,
      history: toolHistory(),
      params: {},
      cacheControl: { kind: "anthropic" },
      // 预算 300 - 预留 4096 → 预算钳 1，keep-at-least-one 只留最后 user
      contextWindow: 300,
    });
    expect(result.errorCode).toBeUndefined();
    expect(model.seenInputs[0]).toHaveLength(1);
    // 留守的最后 user turn 仍带断点标记（core 缝直跑无时间行，文本裸值）
    expect(model.seenInputs[0][0].content).toEqual([
      {
        type: "text",
        text: "新问",
        cache_control: { type: "ephemeral" },
      },
    ]);
  });

  it("B3 引擎侧二次门控：cacheControl 误传 + 非 anthropic 族模型 → 不标不豁免", async () => {
    const model = scriptedAs("openai");
    const result = await runChatStreamWrapper({
      model,
      history: toolHistory(),
      params: {},
      cacheControl: { kind: "anthropic" },
    });
    expect(result.errorCode).toBeUndefined();
    // 瘦身照常（豁免同门控）
    expect(toolFeedContent(model)).toContain("[已截断");
    // 断点不标：system 缺席即无 SystemMessage；最后 user 纯字符串
    const messages = model.seenInputs[0];
    expect(messages.some((m) => m.getType() === "system")).toBe(false);
    expect(messages[messages.length - 1].content).toBe("新问");
    expect(JSON.stringify(messages)).not.toContain("cache_control");
  });
});
