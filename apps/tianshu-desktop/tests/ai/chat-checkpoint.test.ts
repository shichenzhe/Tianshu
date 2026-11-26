/**
 * 聊天面 checkpointer（A2 批 Task 3，spec 2026-11-26 裁定 1/3/5）：
 * ①同会话两轮互不干扰（每轮独立 thread chat-{sessionId}-turn-{turnKey}——
 *   第二轮模型输入=全量历史无 checkpoint 追加，threadId 逐轮唯一）
 * ②checkpointer 缺席路径逐字节等价（blocks + chunk 序列深比较——既有
 *   runChatStream 套件零改动绿为另一半证据）
 * ③终态清理矩阵：正常完/主动停止/审批超时拒绝 → thread 删；意外中断
 *   （不落终态——assistant 落库失败）→ thread 留供探测（Review Focus 5）
 * ④会话删除批清（前缀精确命中本会话，graph 命名空间/他会话不受波及）
 * ⑤成员 saver 守卫（裁定 5：runMemberAgent 装配不注 checkpointer/threadId、
 *   专家团 send 后 checkpoints.db 零残留——成员 thread 永不落库且无清理
 *   路径，残留即泄漏的直证）
 *
 * core 面（透传/缺席等价/同 thread 追加/重试 thread 清底）直引
 * packages/tianshu-core 源码（desktop vitest alias）；ChatService 面经
 * createChatModel mock 注入 scripted 模型驱动真实引擎 + 真 SqliteSaver
 * （checkpoints.db 落 tests/setup.ts 隔离的 TIANSHU_DATA_ROOT，直连第二
 * 连接断言行——graph-checkpoint-store.test.ts 同款；better-sqlite3 经
 * vitest alias 吃 .native-node node-ABI 副本）。@tianshu/core 的
 * runChatStream 以 spy 包装（importOriginal 透传）——装配面 options 捕获
 * （checkpointer/threadId 在场性）不引入第二套替身。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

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

// —— prisma 桩（chat.service.test.ts 同款骨架：findMany 语义模拟 + 读写
// 通道记录；session.findUnique 为会话删除集成用可覆写口）——
const prismaStub = {
  messages: [] as Array<{
    id: number;
    sessionId: number;
    role: string;
    blocks: string;
    error: string | null;
  }>,
  approvalPendingRows: [] as Array<{ toolCallId: string; sessionId: number }>,
  sessionFindUnique: vi.fn(async () => null),
  /** message.findMany 读通道（where/orderBy/take/select 语义模拟；id 代理排序） */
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
      create: vi.fn(async (args: { data: { toolCallId: string } }) => {
        prismaStub.approvalPendingRows.push({
          toolCallId: args.data.toolCallId,
          sessionId: 0,
        });
      }),
      deleteMany: vi.fn(async () => {
        prismaStub.approvalPendingRows = [];
        return { count: 0 };
      }),
      findMany: async () => [...prismaStub.approvalPendingRows],
    },
    // 会话删除集成（deleteSession 事务 + assertSessionOwned 走 findFirst）
    session: {
      findUnique: (args: { where: { id: number } }) =>
        prismaStub.sessionFindUnique(args),
      findFirst: (args: { where: { id: number; userId: number } }) =>
        prismaStub.sessionFindUnique(args),
      delete: async () => ({}),
    },
    automationRun: { updateMany: async () => ({ count: 0 }) },
    // $transaction 数组形态：顺序执行（session-repo.test.ts 同款）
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

// 模型工厂 mock：send 级用例注入 scripted 模型（permissions-integration 同款）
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

// —— @tianshu/core runChatStream spy：options 捕获（checkpointer/threadId
// 在场性断言）+ 原样透传（引擎全真，无行为面改动）——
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

import Database from "better-sqlite3";
import { MemorySaver } from "@langchain/langgraph";
import {
  AIMessage,
  HumanMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { checkpointsDbPath } from "../../electron/commons/paths";
import * as checkpointStore from "../../electron/domains/ai/orchestration/checkpoint-store";
import { getCheckpointSaver } from "../../electron/domains/ai/orchestration/checkpoint-store";
import { runChatStream as runChatStreamCore } from "@tianshu/core";
import ChatService from "../../electron/domains/ai/chat/chat.service";
import { runMemberAgent } from "../../electron/domains/ai/agent/member-loop";
import { SessionRepository } from "../../electron/domains/ai/chat/session.repo";
import { installCommandGate } from "../../electron/domains/security/command-gate";
import { onChatChunk } from "../../electron/domains/server-face/chat-tap";
import { APPROVAL_TIMEOUT_MS } from "../../electron/domains/ai/agent/approval";
import type { TeamMember } from "../../electron/domains/ai/chat/expert-team";
import type { AgentStreamOptions } from "../../electron/domains/ai/agent/tool-gate";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";
import { scriptedChatModel } from "./helpers/scripted-chat-model";

// ---------- checkpoints.db 直连断言（第二连接用毕即关——Windows 句柄） ----------

/** 精确 thread_id 行数 */
const threadRowCount = (threadId: string): number => {
  if (!existsSync(checkpointsDbPath())) {
    return 0;
  }
  const db = new Database(checkpointsDbPath());
  try {
    return Number(
      db
        .prepare("SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?")
        .get(threadId)!.c,
    );
  } catch {
    // 表未建（隔离跑未触 saver setup）：计 0
    return 0;
  } finally {
    db.close();
  }
};

/** 前缀行数（chat-{sessionId}-turn- 命名空间） */
const threadPrefixCount = (prefix: string): number => {
  if (!existsSync(checkpointsDbPath())) {
    return 0;
  }
  const db = new Database(checkpointsDbPath());
  try {
    return Number(
      db
        .prepare("SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id LIKE ?")
        .get(`${prefix}%`)!.c,
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

/** 库内全部 thread_id（命名空间纯度断言用；库/表缺席空集） */
const allThreadIds = (): string[] => {
  if (!existsSync(checkpointsDbPath())) {
    return [];
  }
  const db = new Database(checkpointsDbPath());
  try {
    return (
      db
        .prepare("SELECT DISTINCT thread_id AS tid FROM checkpoints")
        .all() as Array<{ tid: string }>
    ).map((row) => row.tid);
  } catch {
    return [];
  } finally {
    db.close();
  }
};

/** 直连造行（批清用例种子；表须已建——warmUpThread 先行） */
const seedThreadRow = (threadId: string): void => {
  const db = new Database(checkpointsDbPath());
  try {
    db.prepare(
      "INSERT OR REPLACE INTO checkpoints (thread_id, checkpoint_ns, checkpoint_id) VALUES (?, '', ?)",
    ).run(threadId, `seed-${threadId}`);
  } finally {
    db.close();
  }
};

// ---------- 会话/装配夹具（permissions-integration 同款骨架） ----------

const sessionsStub = (
  sessionId: number,
  opts: {
    assistantReject?: Error;
    workspaceDir?: string | null;
    teamAssistant?: boolean;
  } = {},
): SessionRepository =>
  ({
    getSession: vi.fn(async () => ({
      id: sessionId,
      userId: 1,
      assistantId: opts.teamAssistant ? 1 : null,
      archivedAt: null,
      workspaceId: opts.workspaceDir === undefined ? null : 1,
      projectId: null,
      mode: null,
      scenario: null,
      compactedUpToId: null,
      summary: null,
      title: "已命名",
    })),
    getEffectiveModelId: vi.fn(async () => 5),
    getWorkspace: vi.fn(async () =>
      opts.workspaceDir === undefined || opts.workspaceDir === null
        ? null
        : { id: 1, directoryPath: opts.workspaceDir },
    ),
    setSessionModel: vi.fn(async () => undefined),
    appendMessage: vi.fn(
      async (p: {
        sessionId: number;
        role: string;
        blocks: string;
        error?: string;
      }) => {
        if (p.role === "assistant" && opts.assistantReject) {
          throw opts.assistantReject;
        }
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

/** 组装读通道行注入（model/provider 必在；assistant 按用例） */
const seedAssembleRows = (assistantRow: unknown = null): void => {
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
  assembleReads.assistant.findUnique.mockResolvedValue(assistantRow);
};

/** chunk 采集（emit 必经 tap——permissions-integration 同款） */
const tapUnsubs: Array<() => void> = [];
const captureChunks = (chunks: ChatStreamChunk[]): void => {
  tapUnsubs.push(onChatChunk((_sessionId, chunk) => chunks.push(chunk)));
};

/** 流内容纯文本提取（HumanMessage/AIMessage 的 content 序列化） */
const textOf = (messages: BaseMessage[]): string[] =>
  messages.map((m) =>
    m instanceof HumanMessage || m instanceof AIMessage
      ? typeof m.content === "string"
        ? m.content
        : JSON.stringify(m.content)
      : `(${m.getType()})`,
  );

beforeEach(() => {
  prismaStub.messages = [];
  prismaStub.approvalPendingRows = [];
  coreCalls.options.length = 0;
  seedAssembleRows();
});

afterEach(async () => {
  mockFactory.current = null;
  tapUnsubs.splice(0).forEach((off) => off());
  vi.useRealTimers();
  installCommandGate(null);
  // 库内 chat 命名空间清场（走包内 deleteThread——同生产清理面；graph
  // 命名空间行不动）。RED 阶段 deleteChatThread 未实现（namespace 可选链）
  for (const tid of allThreadIds()) {
    if (tid.startsWith("chat-")) {
      await checkpointStore.deleteChatThread?.(tid);
    }
  }
});

// ===========================================================================
// A. core 面：runChatStream checkpointer 注入口（透传/缺席等价/thread 语义）
// ===========================================================================

describe("core runChatStream checkpointer 注入", () => {
  const userHistory = (text: string) => [
    { role: "user" as const, blocks: JSON.stringify([{ type: "text", text }]) },
  ];

  it("A1 透传：saver+threadId 在座时 thread 落 checkpoint（list 计数 > 0），结果照常产出", async () => {
    const saver = new MemorySaver();
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "答" }],
        usage: { input: 1, output: 2 },
      },
    ]);
    const result = await runChatStreamCore({
      model,
      history: userHistory("问"),
      params: {},
      checkpointer: saver,
      threadId: "core-t1",
    });
    expect(result.blocks).toEqual([
      { type: "text", text: "答" },
      { type: "usage", input: 1, output: 2 },
    ]);
    let count = 0;
    for await (const _tuple of saver.list({
      configurable: { thread_id: "core-t1" },
    })) {
      count += 1;
    }
    expect(count).toBeGreaterThan(0);
  });

  it("A2 缺席路径等价：无 checkpointer 与有 checkpointer 的 blocks + chunk 序列逐字节一致", async () => {
    const runOnce = async (
      saver?: MemorySaver,
    ): Promise<{ blocks: unknown; chunks: string[] }> => {
      const { model } = scriptedChatModel([
        {
          steps: [
            { kind: "text", delta: "你" },
            { kind: "text", delta: "好" },
          ],
          usage: { input: 3, output: 5 },
        },
      ]);
      const chunks: string[] = [];
      const result = await runChatStreamCore({
        model,
        history: userHistory("hi"),
        params: {},
        ...(saver ? { checkpointer: saver, threadId: "core-t2" } : {}),
        onChunk: (chunk) => {
          chunks.push(JSON.stringify(chunk));
        },
      });
      return { blocks: JSON.parse(JSON.stringify(result.blocks)), chunks };
    };
    const absent = await runOnce();
    const present = await runOnce(new MemorySaver());
    expect(present.chunks).toEqual(absent.chunks);
    expect(present.blocks).toEqual(absent.blocks);
  });

  it("A3 同 thread 二次 invoke 追加既有状态（add_messages 累积）——每轮独立 thread 的必要性直证", async () => {
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "第一答" }] },
      { steps: [{ kind: "text", delta: "第二答" }] },
    ]);
    const saver = new MemorySaver();
    await runChatStreamCore({
      model,
      history: userHistory("第一问"),
      params: {},
      checkpointer: saver,
      threadId: "core-t3",
    });
    // 第二次同 thread：全量历史 [第一问, 第一答, 第二问] 作输入——追加到
    // 既有状态 [第一问, 第一答] 之上，模型收到 5 条（双份历史）
    await runChatStreamCore({
      model,
      history: [
        ...userHistory("第一问"),
        {
          role: "assistant",
          blocks: JSON.stringify([{ type: "text", text: "第一答" }]),
        },
        ...userHistory("第二问"),
      ],
      params: {},
      checkpointer: saver,
      threadId: "core-t3",
    });
    expect(model.seenInputs[0]).toHaveLength(1);
    expect(model.seenInputs[1]).toHaveLength(5);

    // 对照：每轮独立 thread（新 thread）模型只收全量历史 3 条
    const { model: fresh } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "第一答" }] },
      { steps: [{ kind: "text", delta: "第二答" }] },
    ]);
    await runChatStreamCore({
      model: fresh,
      history: userHistory("第一问"),
      params: {},
      checkpointer: saver,
      threadId: "core-t3-a",
    });
    await runChatStreamCore({
      model: fresh,
      history: [
        ...userHistory("第一问"),
        {
          role: "assistant",
          blocks: JSON.stringify([{ type: "text", text: "第一答" }]),
        },
        ...userHistory("第二问"),
      ],
      params: {},
      checkpointer: saver,
      threadId: "core-t3-b",
    });
    expect(fresh.seenInputs[1]).toHaveLength(3);
    expect(textOf(fresh.seenInputs[1])[0]).toBe("第一问");
    expect(textOf(fresh.seenInputs[1])[1]).toBe("第一答");
    expect(textOf(fresh.seenInputs[1])[2]).toContain("第二问");
  });

  it("A4 瞬态重试 thread 清底：重试 attempt 模型输入不携带首试残留（全量历史恰一份）", async () => {
    const { model } = scriptedChatModel([
      {
        steps: [],
        error: Object.assign(new Error("Rate limit"), { status: 429 }),
      },
      {
        steps: [{ kind: "text", delta: "恢复" }],
        usage: { input: 2, output: 1 },
      },
    ]);
    const result = await runChatStreamCore({
      model,
      history: userHistory("问"),
      params: {},
      transientRetryDelayMs: 0,
      checkpointer: new MemorySaver(),
      threadId: "core-t4",
    });
    expect(result.errorCode).toBeUndefined();
    expect(result.retried).toBe(true);
    expect(model.seenInputs).toHaveLength(2);
    // 重试输入 = 首试输入（历史恰一份，无首试 checkpoint 追加出的双份）。
    // 注：瞬态点的 thread 清底对本断言天然幂等——重试复用同 mainMessages
    // 实例（稳定 id 被 add_messages 就地去重/替换，review I-1 变异实证：
    // 移除 :583 清底后本用例仍绿）；:583 保留为防御件（attempt 输入若换
    // 实例即失幂等）。fallback 点的判别锚见 A5
    expect(textOf(model.seenInputs[1])).toEqual(["问"]);
  });

  it("A5 fallback 重入 thread 清底（判别锚）：主模型瞬态零块两败 → fallback 模型输入恰一份历史", async () => {
    const rateLimited = () =>
      Object.assign(new Error("Rate limit"), { status: 429 });
    const { model } = scriptedChatModel([
      { steps: [], error: rateLimited() },
      { steps: [], error: rateLimited() },
    ]);
    const { model: fallbackModel } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "备选恢复" }],
        usage: { input: 2, output: 1 },
      },
    ]);
    const result = await runChatStreamCore({
      model,
      fallbackModel,
      history: userHistory("问"),
      params: {},
      transientRetryDelayMs: 0,
      checkpointer: new MemorySaver(),
      threadId: "core-t5",
    });
    expect(result.fallbackUsed).toBe(true);
    expect(result.retried).toBe(true);
    expect(result.errorCode).toBeUndefined();
    expect(result.blocks).toEqual([
      { type: "text", text: "备选恢复" },
      { type: "usage", input: 2, output: 1 },
    ]);
    // fallback attempt 的截断预算重算经 buildAttemptMessages 重建消息实例
    // （新稳定 id）——无 :599 清底时同 thread 追加首试/重试的输入 checkpoint
    // 副本，fallback 模型收 ["问","问"] 双份历史（review P4 探针直证）。
    // 本断言即 :599 resetThreadForReattempt 的判别锚：移除该清底必红
    expect(fallbackModel.seenInputs).toHaveLength(1);
    expect(textOf(fallbackModel.seenInputs[0])).toEqual(["问"]);
  });
});

// ===========================================================================
// B. ChatService 发送路径：每轮 thread + 终态清理矩阵（Review Focus 1/5）
// ===========================================================================

describe("ChatService 每轮 thread 与终态清理", () => {
  it("B1 同会话两轮互不干扰：threadId 逐轮唯一且合命名；第二轮模型输入=全量历史恰一份；终态 thread 删净", async () => {
    const sessionId = 101;
    // 预置一对旧消息（首轮后 visible=4 ≠ 2，避免触发 AI 起标题额外模型调用）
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
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "第一答" }] },
      { steps: [{ kind: "text", delta: "第二答" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));

    await service.send({ sessionId, content: "第一问" }, 1);
    const turn1Opts = coreCalls.options.at(-1)!;
    expect(turn1Opts.checkpointer).toBeDefined();
    expect(String(turn1Opts.threadId)).toMatch(/^chat-101-turn-[0-9a-f-]{8,}$/);
    // 正常完 → 终态清理：该轮 thread 已删
    expect(threadPrefixCount("chat-101-turn-")).toBe(0);

    await service.send({ sessionId, content: "第二问" }, 1);
    const turn2Opts = coreCalls.options.at(-1)!;
    expect(turn2Opts.threadId).not.toBe(turn1Opts.threadId);
    expect(threadPrefixCount("chat-101-turn-")).toBe(0);

    // 第二轮模型输入 = 旧问/旧答/第一问/第一答/第二问（全量历史恰一份——
    // 每轮新 thread，无第一轮 checkpoint 状态残留）
    expect(model.seenInputs).toHaveLength(2);
    const turn2 = textOf(model.seenInputs[1]);
    expect(turn2).toHaveLength(5);
    expect(turn2[0]).toBe("旧问");
    expect(turn2[1]).toBe("旧答");
    expect(turn2[2]).toBe("第一问");
    expect(turn2[3]).toBe("第一答");
    expect(turn2[4]).toContain("第二问");
  });

  it("B2 主动停止：流中止收敛后 thread 删净（终态，不供恢复）", async () => {
    const sessionId = 102;
    const abort = new AbortController();
    const { model } = scriptedChatModel([
      {
        steps: [
          { kind: "text", delta: "半" },
          { kind: "text", delta: "截" },
        ],
        holdForAbort: abort.signal,
      },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(sessionsStub(sessionId));
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    const pending = service.send({ sessionId, content: "hi" }, 1);
    // 首 chunk 到达即停（用户主动停止路径）
    await new Promise<void>((resolve) => {
      tapUnsubs.push(
        onChatChunk((_sid, chunk) => {
          if (chunk.type === "text-delta") {
            resolve();
          }
        }),
      );
    });
    service.stop(sessionId);
    await pending;

    const opts = coreCalls.options.at(-1)!;
    expect(opts.checkpointer).toBeDefined();
    expect(String(opts.threadId)).toMatch(/^chat-102-turn-/);
    expect(threadPrefixCount("chat-102-turn-")).toBe(0);
  });

  it("B3 审批超时拒绝：超时 deny 后流照常收敛，thread 删净（终态，不供恢复）", async () => {
    const sessionId = 103;
    installCommandGate(() => "ask");
    const ws = mkdtempSync(path.join(os.tmpdir(), "t3-appr-"));
    const { model } = scriptedChatModel([
      {
        steps: [
          {
            kind: "tool",
            toolCallId: "t1",
            toolName: "bash",
            input: { command: "npm ping" },
          },
        ],
      },
      { steps: [{ kind: "text", delta: "收到拒绝" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(
      sessionsStub(sessionId, { workspaceDir: ws }),
    );
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    try {
      vi.useFakeTimers();
      const pending = service.send({ sessionId, content: "hi" }, 1);
      // 等审批挂起出现（fake timers 下微任务照常推进）
      await new Promise<void>((resolve) => {
        tapUnsubs.push(
          onChatChunk((_sid, chunk) => {
            if (
              chunk.type === "approval-request" ||
              (chunk.type === "tool-update" &&
                chunk.state === "awaiting-approval")
            ) {
              resolve();
            }
          }),
        );
      });
      // 超时窗口走完：settle(false) 自动拒绝（审批超时终态）
      await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS + 10);
      await pending;

      expect(chunks.some((chunk) => chunk.type === "approval-request")).toBe(
        true,
      );
      expect(
        chunks.some(
          (chunk) =>
            chunk.type === "tool-update" &&
            chunk.toolCallId === "t1" &&
            chunk.state === "denied",
        ),
      ).toBe(true);
      expect(threadPrefixCount("chat-103-turn-")).toBe(0);
    } finally {
      vi.useRealTimers();
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("B4 意外中断（不落终态）：assistant 落库失败 → thread 保留供恢复探测", async () => {
    const sessionId = 104;
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "完整回答" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(
      sessionsStub(sessionId, {
        assistantReject: new Error("PERSIST_FAILED"),
      }),
    );

    await expect(service.send({ sessionId, content: "hi" }, 1)).rejects.toThrow(
      "PERSIST_FAILED",
    );

    // 意外中断：本轮 thread 保留（checkpoints.db 有行——流确实落过状态）
    const opts = coreCalls.options.at(-1)!;
    const threadId = String(opts.threadId);
    expect(threadId).toMatch(/^chat-104-turn-/);
    expect(threadPrefixCount("chat-104-turn-")).toBeGreaterThan(0);
    expect(threadRowCount(threadId)).toBeGreaterThan(0);
  });
});

// ===========================================================================
// C. checkpoint-store：chatThreadId 映射 / 单 thread 清理 / 会话批清 / 删除面
// ===========================================================================

describe("checkpoint-store 聊天 thread 面", () => {
  /** 真 SqliteSaver 经 core 直跑一轮（建表 + 落一行 chat thread） */
  const warmUpThread = async (threadId: string): Promise<void> => {
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "warm" }] },
    ]);
    await runChatStreamCore({
      model,
      history: [
        {
          role: "user",
          blocks: JSON.stringify([{ type: "text", text: "warm" }]),
        },
      ],
      params: {},
      checkpointer: getCheckpointSaver(),
      threadId,
    });
  };

  it("C1 真 SqliteSaver 落 chat thread：chatThreadId 命名映射 + deleteChatThread 单清", async () => {
    expect(checkpointStore.chatThreadId(7, "abc")).toBe("chat-7-turn-abc");
    expect(checkpointStore.chatThreadId(12, "uuid-x")).toMatch(
      /^chat-(\d+)-turn-(.+)$/,
    );

    const threadId = checkpointStore.chatThreadId(90, "warm");
    await warmUpThread(threadId);
    expect(threadRowCount(threadId)).toBeGreaterThan(0);

    await checkpointStore.deleteChatThread(threadId);
    expect(threadRowCount(threadId)).toBe(0);
  });

  it("C2 deleteChatThreadsBySession：前缀批清本会话全部 thread，他会话/graph 命名空间不受波及", async () => {
    // 真跑一轮留残留（真实多 checkpoint 行形态）+ 直连种子行模拟多轮
    await warmUpThread(checkpointStore.chatThreadId(81, "left"));
    seedThreadRow(checkpointStore.chatThreadId(81, "a"));
    seedThreadRow(checkpointStore.chatThreadId(81, "b"));
    seedThreadRow(checkpointStore.chatThreadId(82, "x"));
    seedThreadRow("graph-5-run-9");

    await checkpointStore.deleteChatThreadsBySession(81);

    expect(threadPrefixCount("chat-81-turn-")).toBe(0);
    expect(threadPrefixCount("chat-82-turn-")).toBeGreaterThan(0);
    expect(threadRowCount("graph-5-run-9")).toBeGreaterThan(0);
  });

  it("C3 会话删除面联动：SessionRepository.deleteSession 事务成功后批清该会话 chat thread", async () => {
    const sessionId = 61;
    prismaStub.sessionFindUnique.mockResolvedValue({
      id: sessionId,
      userId: 1,
    });
    seedThreadRow(checkpointStore.chatThreadId(sessionId, "leftover"));
    seedThreadRow(checkpointStore.chatThreadId(62, "other"));
    expect(threadPrefixCount("chat-61-turn-")).toBeGreaterThan(0);

    const repo = new SessionRepository();
    await repo.deleteSession(sessionId, 1);

    expect(threadPrefixCount("chat-61-turn-")).toBe(0);
    expect(threadPrefixCount("chat-62-turn-")).toBeGreaterThan(0);
  });
});

// ===========================================================================
// D. 成员 saver 守卫（设计裁定 5：成员 thread 永不写 checkpoints.db）
// ===========================================================================

describe("成员 saver 守卫", () => {
  const member: TeamMember = {
    id: "macro-analyst",
    name: "顾大局",
    profession: "宏观分析师",
    systemPrompt: "你是宏观分析师",
  };

  it("D1 runMemberAgent 装配不注 checkpointer/threadId（core options 守卫锚）", async () => {
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "成员报告" }] },
    ]);
    const agent: AgentStreamOptions = {
      sessionId: 1,
      fullAccess: () => false,
      isToolAllowed: async () => false,
      requestApproval: async () => false,
    };
    const result = await runMemberAgent(member, "评估宏观", undefined, {
      model,
      toolDefinitions: [],
      agent,
      toTools: vi.fn(() => []),
      round: 1,
    });
    expect(result.report).toBe("成员报告");

    const memberOpts = coreCalls.options.find(
      (o) => o.system === "你是宏观分析师",
    );
    expect(memberOpts).toBeDefined();
    expect("checkpointer" in memberOpts!).toBe(false);
    expect("threadId" in memberOpts!).toBe(false);
  });

  it("D2 专家团 send：聊天 thread 正常清理且 checkpoints.db 零残留——成员 thread 无产源、命名空间不被污染", async () => {
    const sessionId = 105;
    seedAssembleRows({
      id: 1,
      systemPrompt: "你是交易团主理人。",
      temperature: null,
      topP: null,
      maxTokens: null,
      expertType: "team",
      members: JSON.stringify([
        {
          id: "macro-analyst",
          name: "顾大局",
          profession: "宏观分析师",
          systemPrompt: "你是宏观分析师",
        },
      ]),
    });
    // 脚本三段：主理人 dispatch → 成员文本 → 主理人终答（T2 同款）
    const { model } = scriptedChatModel([
      {
        steps: [
          {
            kind: "tool",
            toolCallId: "d1",
            toolName: "dispatch",
            input: { member: "macro-analyst", task: "评估宏观" },
          },
        ],
      },
      { steps: [{ kind: "text", delta: "成员结论" }] },
      { steps: [{ kind: "text", delta: "最终回答" }] },
    ]);
    mockFactory.current = () => model;
    const service = new ChatService(
      sessionsStub(sessionId, { teamAssistant: true }),
    );
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    await service.send({ sessionId, content: "分头调研" }, 1);

    // 成员循环 core options 无 saver/threadId；主理人在座
    const memberOpts = coreCalls.options.find(
      (o) => o.system === "你是宏观分析师",
    );
    expect(memberOpts).toBeDefined();
    expect("checkpointer" in memberOpts!).toBe(false);
    const leadOpts = coreCalls.options.filter(
      (o) => o.system !== "你是宏观分析师",
    );
    expect(leadOpts.length).toBeGreaterThan(0);
    expect(leadOpts[0].checkpointer).toBeDefined();
    expect(String(leadOpts[0].threadId)).toMatch(/^chat-105-turn-/);

    // dispatch 照旧收敛（链路健康证明，非仅 saver 断言空转）
    expect(
      chunks.some(
        (chunk) =>
          chunk.type === "tool-update" &&
          chunk.toolName === "dispatch" &&
          chunk.state === "done",
      ),
    ).toBe(true);

    // 成员 thread 永不落库：终态清理后库内非 graph 命名空间零残留（成员
    // thread 无清理路径，任何残留即成员面写库泄漏的直证；graph- 行为
    // C2 批清用例的合法存量，另由其自身断言守护）
    expect(allThreadIds().filter((tid) => !tid.startsWith("graph-"))).toEqual(
      [],
    );
  });
});
