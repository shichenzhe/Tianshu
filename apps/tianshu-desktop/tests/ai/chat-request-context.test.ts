/**
 * B4 批 Task 3 装配面验收（前缀稳定改造——requestContext 后移）：
 * ①图编排形态（验收锚）：连续两轮图快照变化 → 传给引擎的 system 字节
 *   一致（Anthropic 前缀缓存生效前提）；快照文本在 messages 尾部可检索
 *   (Review Focus 3——后移 ≠ 丢失)。
 * ②普通会话 requestContext 在场路径：后移后上下文完整——时间行仍在最后
 *   一条 user 消息头部（time-context 不动），请求级上下文追加尾部，正文
 *   原样；注入只改回喂副本，DB blocks 不泄漏注入块。
 * ③空白 requestContext 零变化路径：不注入任何块。
 *
 * 骨架同 chat-checkpoint.test.ts（prisma 桩 + 模型工厂替身 + 真
 * SqliteSaver + @tianshu/core runChatStream spy 捕获装配 options）；
 * scripted 模型脚本无 usage 步——起标题面与 usage 面零牵连。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import Database from "better-sqlite3";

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

// —— prisma 桩（chat-checkpoint.test.ts 同款骨架：findMany 语义模拟）——
const prismaStub = {
  messages: [] as Array<{
    id: number;
    sessionId: number;
    role: string;
    blocks: string;
    error: string | null;
  }>,
  messageFindMany: vi.fn(
    async (args?: {
      where?: {
        sessionId?: number;
        role?: string | { not?: string };
        error?: null;
      };
      orderBy?: { id?: "asc" | "desc"; createdAt?: "asc" | "desc" };
      take?: number;
      select?: Record<string, boolean>;
    }) => {
      const where = args?.where ?? {};
      const matched = prismaStub.messages
        .filter(
          (row) =>
            (where.sessionId === undefined ||
              row.sessionId === where.sessionId) &&
            (typeof where.role === "string"
              ? row.role === where.role
              : !where.role?.not || row.role !== where.role.not) &&
            (!("error" in where) || row.error === where.error),
        )
        .sort((a, b) =>
          (args?.orderBy?.id ?? args?.orderBy?.createdAt) === "desc"
            ? b.id - a.id
            : a.id - b.id,
        );
      const rows = args?.take ? matched.slice(0, args.take) : matched;
      return args?.select
        ? rows.map((row) =>
            Object.fromEntries(
              Object.keys(args.select as Record<string, boolean>).map((key) => [
                key,
                (row as unknown as Record<string, unknown>)[key],
              ]),
            ),
          )
        : rows;
    },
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
      // 编辑重发会就地改写目标 user 消息——桩照真库语义改
      update: async (args?: {
        where?: { id?: number };
        data?: { blocks?: string };
      }) => {
        const row = prismaStub.messages.find((m) => m.id === args?.where?.id);
        if (row && args?.data?.blocks !== undefined) {
          row.blocks = args.data.blocks;
        }
        return row ?? null;
      },
      // 重新生成会先删掉保留边界之后的行——桩照真库语义删，回喂历史才
      // 不含被重做的旧回答
      deleteMany: async (args?: { where?: { id?: { in?: number[] } } }) => {
        const ids = args?.where?.id?.in ?? [];
        const before = prismaStub.messages.length;
        prismaStub.messages = prismaStub.messages.filter(
          (row) => !ids.includes(row.id),
        );
        return { count: before - prismaStub.messages.length };
      },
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

// 模型工厂 mock：send 级用例注入 scripted 模型（chat-checkpoint 同款）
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

// —— @tianshu/core runChatStream spy：装配 options 捕获（system + history
// 字节面断言）+ 原样透传（引擎全真）——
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
import ChatService from "../../electron/domains/ai/chat/chat.service";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";
import { scriptedChatModel } from "./helpers/scripted-chat-model";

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

// ---------- 会话/装配夹具（chat-checkpoint 同款骨架） ----------

const sessionsStub = (sessionId: number): SessionRepository =>
  ({
    getSession: vi.fn(async () => ({
      id: sessionId,
      userId: 1,
      // 绑定助手（assistantRow 走 seedAssembleRows 注入行）——
      // systemWithSummary 为稳定会话段「助手指令」，断言可字节比对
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

/** 组装读通道行注入（model/provider 必在；assistant 带 systemPrompt） */
const seedAssembleRows = (): void => {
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
    type: "openai-compatible",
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

beforeEach(() => {
  prismaStub.messages = [];
  coreCalls.options.length = 0;
  seedAssembleRows();
});

afterEach(async () => {
  mockFactory.current = null;
  await cleanChatThreads();
});

// ---------- 断言助手 ----------

interface RunOptions {
  system?: string;
  history: Array<{ role: string; blocks: string }>;
}

const lastRunOptions = (): RunOptions =>
  coreCalls.options.at(-1) as unknown as RunOptions;

/** 末条 user 消息的 blocks 数组（透传进引擎的回喂副本） */
const lastUserBlocks = (
  history: Array<{ role: string; blocks: string }>,
): Array<{ type: string; text?: string }> => {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") {
      return JSON.parse(history[i].blocks) as Array<{
        type: string;
        text?: string;
      }>;
    }
  }
  return [];
};

/** 预置一对旧消息（首轮后 visible=4 ≠ 2——压制 AI 起标题额外模型调用） */
const seedOldPair = (sessionId: number): void => {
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
};

// ===========================================================================
// A. 验收锚：图编排形态——连续两轮快照变化 system 字节一致
// ===========================================================================

describe("ChatService requestContext 后移（图编排形态）", () => {
  it("A1 两轮不同图快照：system 字节一致；快照文本在 messages 尾部可检索", async () => {
    const sessionId = 210;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "答一" }] },
      { steps: [{ kind: "text", delta: "答二" }] },
      { steps: [{ kind: "text", delta: "答三" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    const SNAP_A = "编排指令\n\n当前图快照：SNAP-A";
    const SNAP_B = "编排指令\n\n当前图快照：SNAP-B";
    await service.send(
      { sessionId, content: "第一问", systemContext: SNAP_A },
      1,
    );
    await service.send(
      { sessionId, content: "第二问", systemContext: SNAP_B },
      1,
    );
    expect(coreCalls.options).toHaveLength(2);
    const o1 = coreCalls.options[0] as unknown as RunOptions;
    const o2 = lastRunOptions();

    // —— system 字节一致（验收锚）；快照不进 system ——
    expect(o1.system).toBe("助手指令");
    expect(o1.system).toBe(o2.system);
    expect(o1.system).not.toContain("SNAP-A");
    expect(o1.system).not.toContain("SNAP-B");

    // —— 快照在 messages 尾部可检索（Review Focus 3：后移 ≠ 丢失）——
    const blocks1 = lastUserBlocks(o1.history);
    expect(blocks1.at(-1)).toEqual({ type: "text", text: SNAP_A });
    expect(blocks1.some((b) => b.type === "text" && b.text === "第一问")).toBe(
      true,
    );
    const blocks2 = lastUserBlocks(o2.history);
    expect(blocks2.at(-1)).toEqual({ type: "text", text: SNAP_B });

    // —— 每轮只带本轮快照（语义同旧 system 每轮刷新：旧轮快照不回喂）——
    expect(JSON.stringify(o2.history)).not.toContain("SNAP-A");
  });
});

// ===========================================================================
// B. 普通会话 requestContext 在场路径：上下文完整 + DB 不泄漏注入
// ===========================================================================

describe("ChatService requestContext 后移（普通会话完整性）", () => {
  it("B1 时间行头部 + 正文 + 尾部请求级上下文共存；DB blocks 不含注入块", async () => {
    const sessionId = 211;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "答" }] },
      { steps: [{ kind: "text", delta: "备用" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.send(
      { sessionId, content: "第一问", systemContext: "请求级上下文CTX" },
      1,
    );
    expect(coreCalls.options).toHaveLength(1);
    const o = lastRunOptions();

    // system 不含请求级上下文
    expect(o.system).toBe("助手指令");
    expect(o.system).not.toContain("CTX");

    // 上下文完整：时间行（头）+ 正文 + 请求级上下文（尾）
    const blocks = lastUserBlocks(o.history);
    expect(blocks).toHaveLength(3);
    expect(blocks[0].type).toBe("text");
    expect(blocks[0].text).toMatch(/^当前时间：\d{4}-\d{2}-\d{2} /);
    expect(blocks[1]).toEqual({ type: "text", text: "第一问" });
    expect(blocks[2]).toEqual({ type: "text", text: "请求级上下文CTX" });

    // 注入只改回喂副本：DB 行 blocks 无时间行无注入块（id=3 = 本轮 user 行）
    const dbUserRow = prismaStub.messages.find((m) => m.id === 3);
    expect(dbUserRow?.blocks).toBe(
      JSON.stringify([{ type: "text", text: "第一问" }]),
    );
  });

  it("B2 空白 requestContext：零注入（零变化路径）", async () => {
    const sessionId = 212;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "答" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.send({ sessionId, content: "第一问" }, 1);
    expect(coreCalls.options).toHaveLength(1);
    const o = lastRunOptions();
    expect(o.system).toBe("助手指令");
    const blocks = lastUserBlocks(o.history);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toMatch(/^当前时间：/);
    expect(blocks[1]).toEqual({ type: "text", text: "第一问" });
  });
});

// ===========================================================================
// C. regenerate 的请求级提示（AI 编排面板的改动没能应用 → 让模型重做）：
//    提示只进被重做那一轮的回喂副本（末条 user 消息尾部）——system 不变、
//    DB 行不泄漏、后续轮不残留
// ===========================================================================

const RETRY_HINT = "上一条回复没能应用：输出被截断。请重新输出完整的变更单。";

describe("ChatService regenerate 请求级提示", () => {
  it("C1 带提示重新生成：提示追加在末条 user 消息尾部，system 与 DB 行不变", async () => {
    const sessionId = 213;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "重做的答复" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.regenerate(sessionId, 1, 2, undefined, RETRY_HINT);

    expect(coreCalls.options).toHaveLength(1);
    const o = lastRunOptions();
    // system 字节不变（前缀稳定口径）
    expect(o.system).toBe("助手指令");
    // 被重做的旧回答已截掉；提示在末条 user 消息尾部
    expect(o.history.map((m) => m.role)).toEqual(["user"]);
    const blocks = lastUserBlocks(o.history);
    expect(blocks[0].text).toMatch(/^当前时间：\d{4}-\d{2}-\d{2} /);
    expect(blocks[1]).toEqual({ type: "text", text: "旧问" });
    expect(blocks.at(-1)).toEqual({ type: "text", text: RETRY_HINT });
    // 注入只改回喂副本：DB 行 blocks 不含提示
    const dbUserRow = prismaStub.messages.find((m) => m.id === 1);
    expect(dbUserRow?.blocks).toBe(
      JSON.stringify([{ type: "text", text: "旧问" }]),
    );
  });

  it("C2 不带提示重新生成：零注入（与改造前一致）", async () => {
    const sessionId = 214;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "重做的答复" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.regenerate(sessionId, 1, 2, undefined, "   ");

    expect(coreCalls.options).toHaveLength(1);
    const blocks = lastUserBlocks(lastRunOptions().history);
    expect(blocks).toHaveLength(2);
    expect(JSON.stringify(blocks)).not.toContain("上一条回复");
  });

  it("C4 编辑重发同样带得上请求级提示：提示跟在被改写的 user 消息尾部", async () => {
    const sessionId = 216;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "答" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.editAndResend(
      sessionId,
      1,
      1,
      "改后的问",
      undefined,
      RETRY_HINT,
    );

    expect(coreCalls.options).toHaveLength(1);
    const o = lastRunOptions();
    expect(o.system).toBe("助手指令");
    expect(o.history.map((m) => m.role)).toEqual(["user"]);
    const blocks = lastUserBlocks(o.history);
    expect(blocks[0].text).toMatch(/^当前时间：\d{4}-\d{2}-\d{2} /);
    expect(blocks[1]).toEqual({ type: "text", text: "改后的问" });
    expect(blocks.at(-1)).toEqual({ type: "text", text: RETRY_HINT });
  });

  it("C3 提示不残留：重做之后的下一轮不再带提示", async () => {
    const sessionId = 215;
    seedOldPair(sessionId);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "重做的答复" }] },
      { steps: [{ kind: "text", delta: "后续答复" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.regenerate(sessionId, 1, 2, undefined, RETRY_HINT);
    await service.send({ sessionId, content: "追问" }, 1);

    expect(coreCalls.options).toHaveLength(2);
    const o = lastRunOptions();
    expect(o.system).toBe("助手指令");
    expect(JSON.stringify(o.history)).not.toContain("上一条回复没能应用");
  });
});
