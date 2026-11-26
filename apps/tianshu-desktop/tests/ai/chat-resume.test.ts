/**
 * 聊天面中断恢复（A2 批 Task 4，spec 2026-11-26 裁定 2/3）：手动继续 +
 * 审批决议 resume 预注入。
 *
 * 六组锚：
 * ① 意外中断（流中逃逸，thread 保留）→ status 检测 pending → resumeTurn
 *    null 重入原流 → **已完成工具步不重执行**（执行计数侧信道）→ 落单条
 *    assistant 消息行（M-3）
 * ② 审批挂起中中断 → 重启恢复行决议 → resume 原流 → 预注入消费（重放
 *    request 命中预注入立即放行）→ 工具以决议结果继续（echo 真执行）
 * ③ checkpoint 丢失 → 降级续新流（T5 既有路径）不裸崩可感知
 * ④ pending 时新消息接管（thread 清、恢复标记消失）
 * ⑤ 主动停止后无继续按钮（终态删 thread，status 无 resumableTurn）
 * I-2 幽灵缝锚：孤儿 thread（会话删除批清失败后 id 复用）不渲染按钮且
 *    被探测面清扫（checkpoint 时间早于会话行 createdAt）
 *
 * 形态：ChatService 全链路（scripted 模型 + 真 SqliteSaver 落隔离数据根的
 * checkpoints.db，直连第二连接断言；core 直引源码）。核心引擎 resumeThread
 * 语义另在 A 组直测（null 重入 = checkpoint 续跑，输入不重喂）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// —— kill 开关（vi.hoisted 供 mock 工厂引用）：置位后 getAllWindows 抛——
// emit 序列里的 window 广播环节逃逸异常 → streamAndPersist 中途逃逸（意外
// 中断形态，thread 保留）。chat-tap 订阅者异常被隔离不可用，window 环节
// 是 emit 序列中唯一可注入的逃逸点
const killSwitch = vi.hoisted(() => ({ armed: false }));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true })) },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => {
      if (killSwitch.armed) {
        throw new Error("T4_WINDOW_GONE");
      }
      return [];
    }),
  },
}));

// assembleContext 读通道（按用例覆写返回行）
const assembleReads = vi.hoisted(() => ({
  model: { findUnique: vi.fn() },
  provider: { findUnique: vi.fn() },
  assistant: { findUnique: vi.fn() },
}));

// —— prisma 桩（chat-checkpoint.test.ts 同款骨架 + approvalPending 逐 id
// deleteMany——预注入/settle 删行语义）——
const prismaStub = {
  messages: [] as Array<{
    id: number;
    sessionId: number;
    role: string;
    blocks: string;
    error: string | null;
  }>,
  approvalPendingRows: [] as Array<{
    toolCallId: string;
    sessionId: number;
    userId: number | null;
    toolName: string;
    argSummary: string;
    messageId: number | null;
  }>,
  messageFindMany: vi.fn(
    async (args?: {
      where?: {
        sessionId?: number;
        role?: string | { not?: string };
        error?: null;
      };
      orderBy?: { id?: "asc" | "desc" };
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
          (args?.orderBy?.id ?? "asc") === "desc" ? b.id - a.id : a.id - b.id,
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
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        prismaStub.approvalPendingRows.push({
          toolCallId: String(args.data.toolCallId),
          sessionId: Number(args.data.sessionId ?? 0),
          userId: (args.data.userId as number | undefined) ?? null,
          toolName: String(args.data.toolName ?? ""),
          argSummary: String(args.data.argSummary ?? ""),
          messageId: (args.data.messageId as number | undefined) ?? null,
        });
      }),
      deleteMany: vi.fn(async (args?: { where?: { toolCallId?: string } }) => {
        const id = args?.where?.toolCallId;
        const before = prismaStub.approvalPendingRows.length;
        prismaStub.approvalPendingRows = prismaStub.approvalPendingRows.filter(
          (row) => id === undefined || row.toolCallId !== id,
        );
        return { count: before - prismaStub.approvalPendingRows.length };
      }),
      findMany: async () => [...prismaStub.approvalPendingRows],
    },
    session: {
      findUnique: async () => null,
      findFirst: async () => null,
      delete: async () => ({}),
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

// 模型工厂 mock：按队列逐次发放模型实例（意外中断的孤儿引擎继续消费脚本，
// resume 轮取新实例——脚本序确定性）
const modelQueue = vi.hoisted(() => ({
  items: [] as Array<() => unknown>,
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: () => {
      const next = modelQueue.items.shift();
      if (!next) {
        throw new Error("测试未注入模型队列");
      }
      return next();
    },
  }),
);

// —— @tianshu/core runChatStream spy：options 捕获（resumeThread/threadId
// 在场性断言）+ 原样透传 ——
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
import { SessionRepository } from "../../electron/domains/ai/chat/session.repo";
import { installCommandGate } from "../../electron/domains/security/command-gate";
import { onChatChunk } from "../../electron/domains/server-face/chat-tap";
import {
  registerTools,
  unregisterTools,
} from "../../electron/domains/ai/agent/tool-registry";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";
import { z } from "zod";
import { scriptedChatModel } from "./helpers/scripted-chat-model";

// ---------- checkpoints.db 直连断言（第二连接用毕即关——Windows 句柄） ----------

const threadPrefixCount = (prefix: string): number => {
  if (!existsSync(checkpointsDbPath())) {
    return 0;
  }
  const db = new Database(checkpointsDbPath());
  try {
    return Number(
      db
        .prepare("SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id GLOB ?")
        .get(`${prefix}*`)!.c,
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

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

// ---------- 会话/装配夹具 ----------

/** 会话 stub：createdAt 可覆写（I-2 幽灵缝锚用）——早于真实 checkpoint
 * 时间戳 = 合法 pending；晚于 = 孤儿（id 复用） */
const sessionsStub = (
  sessionId: number,
  opts: {
    workspaceDir?: string | null;
    createdAt?: string;
    sessionMissing?: boolean;
  } = {},
): SessionRepository =>
  ({
    getSession: vi.fn(async () =>
      opts.sessionMissing
        ? null
        : {
            id: sessionId,
            userId: 1,
            assistantId: null,
            archivedAt: null,
            workspaceId: opts.workspaceDir === undefined ? null : 1,
            projectId: null,
            mode: null,
            scenario: null,
            compactedUpToId: null,
            summary: null,
            title: "已命名",
            createdAt: opts.createdAt ?? "2026-01-01T00:00:00.000Z",
          },
    ),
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

/** 组装读通道行注入 */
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

/** chunk 采集（emit 必经 tap） */
const tapUnsubs: Array<() => void> = [];
const captureChunks = (chunks: ChatStreamChunk[]): void => {
  tapUnsubs.push(onChatChunk((_sessionId, chunk) => chunks.push(chunk)));
};

const internals = (
  svc: ChatService,
): {
  aborts: Map<number, AbortController>;
  approvals: {
    respond(id: string, ok: boolean): boolean;
    pendingCount: number;
    preseedDecision(id: string, ok: boolean): void;
  };
} =>
  svc as unknown as {
    aborts: Map<number, AbortController>;
    approvals: {
      respond(id: string, ok: boolean): boolean;
      pendingCount: number;
      preseedDecision(id: string, ok: boolean): void;
    };
  };

/** 流内容纯文本提取 */
const textOf = (messages: BaseMessage[]): string[] =>
  messages.map((m) =>
    m instanceof HumanMessage || m instanceof AIMessage
      ? typeof m.content === "string"
        ? m.content
        : JSON.stringify(m.content)
      : `(${m.getType()})`,
  );

/** 历史输入（core 直测用） */
const userHistory = (text: string) => [
  { role: "user" as const, blocks: JSON.stringify([{ type: "text", text }]) },
];

/** 计数假工具（kind=read 直执行无审批——锚①执行计数侧信道）。
 *  zod 参数（DynamicStructuredTool——裸 JSON Schema 适配为字符串入参
 *  DynamicTool，scripted 模型的对象 args 过不了 JSON.parse） */
const probeExecuted: string[] = [];
const probeTool: ToolDefinition = {
  name: "test_probe",
  description: "探针工具",
  parameters: z.object({}),
  kind: "read",
  execute: async () => {
    probeExecuted.push("hit");
    return "probe-ok";
  },
};

/** 真 checkpoint 预热（表建立 + 真实 uuid6 checkpoint_id 时间戳） */
const warmUpThread = async (threadId: string): Promise<void> => {
  const { model } = scriptedChatModel([
    { steps: [{ kind: "text", delta: "warm" }] },
  ]);
  await runChatStreamCore({
    model,
    history: userHistory("warm"),
    params: {},
    checkpointer: getCheckpointSaver(),
    threadId,
  });
};

beforeEach(() => {
  killSwitch.armed = false;
  prismaStub.messages = [];
  prismaStub.approvalPendingRows = [];
  coreCalls.options.length = 0;
  modelQueue.items = [];
  probeExecuted.length = 0;
  seedAssembleRows();
});

afterEach(async () => {
  killSwitch.armed = false;
  modelQueue.items = [];
  tapUnsubs.splice(0).forEach((off) => off());
  installCommandGate(null);
  unregisterTools("test_");
  for (const tid of allThreadIds()) {
    if (tid.startsWith("chat-")) {
      await checkpointStore.deleteChatThread(tid);
    }
  }
});

// ===========================================================================
// A. core 面：resumeThread null 重入（checkpoint 续跑）
// ===========================================================================

describe("core runChatStream resumeThread", () => {
  it("A1 null 重入判别锚：已完成 thread 的 resume 不再执行任何模型步（T3 同 thread 追加语义下必红）", async () => {
    const saver = new MemorySaver();
    // 首轮完整收敛（全节点 checkpointed）
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "答一" }] },
    ]);
    await runChatStreamCore({
      model,
      history: userHistory("问"),
      params: {},
      checkpointer: saver,
      threadId: "resume-a1",
    });
    expect(model.calls).toBe(1);

    // resume：null 重入——图无待执行节点 → 零模型调用零产出（今日 T3
    // 语义下 history=[] 仍会触发一次模型调用，本断言即判别锚）
    const { model: model2 } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "不该再生" }] },
    ]);
    const r2 = await runChatStreamCore({
      model: model2,
      history: [],
      params: {},
      checkpointer: saver,
      threadId: "resume-a1",
      resumeThread: true,
    });
    expect(model2.calls).toBe(0);
    expect(r2.blocks).toEqual([]);
    expect(r2.errorCode).toBeUndefined();
  });

  it("A2 resume 瞬态重试不清底：deleteThread 零调用（恢复面不被重试删除）", async () => {
    const saver = new MemorySaver();
    // 前置：非瞬态错误先跑一轮——输入 checkpoint 在座 + 留失败步（thread
    // 有可恢复态），瞬态错误交由 resume 轮首试
    const { model: model0 } = scriptedChatModel([
      { steps: [], error: new Error("BOOM_NONTRANSIENT") },
    ]);
    const r0 = await runChatStreamCore({
      model: model0,
      history: userHistory("问"),
      params: {},
      checkpointer: saver,
      threadId: "resume-a2",
    });
    expect(r0.errorCode).toBe("UNKNOWN");

    const deleteSpy = vi.spyOn(saver, "deleteThread");
    const rateLimited = () =>
      Object.assign(new Error("Rate limit"), { status: 429 });
    const { model } = scriptedChatModel([
      { steps: [], error: rateLimited() },
      { steps: [{ kind: "text", delta: "重试恢复" }] },
    ]);
    const result = await runChatStreamCore({
      model,
      history: [],
      params: {},
      transientRetryDelayMs: 0,
      checkpointer: saver,
      threadId: "resume-a2",
      resumeThread: true,
    });
    expect(result.retried).toBe(true);
    expect(result.errorCode).toBeUndefined();
    // resume 轮重试/备选重入永不删 thread（thread 即恢复面）；非 resume
    // 形态的 T3 清底行为不受影响（chat-checkpoint A4/A5 守护）
    expect(deleteSpy).not.toHaveBeenCalled();
    // 重试输入 = checkpoint 状态恰一份（无重试追加双份）
    expect(textOf(model.seenInputs[1])).toEqual(["问"]);
  });

  it("A3 失败步 resume：重跑失败步，模型输入为 checkpoint 状态（不重喂历史）——回归钉（该形态下与空输入追加语义同效）", async () => {
    const saver = new MemorySaver();
    // 首轮：模型流中抛错（意外中断形态——thread 状态停在该步之前）
    const { model } = scriptedChatModel([
      { steps: [], error: new Error("MIDSTREAM_CRASH") },
    ]);
    const r1 = await runChatStreamCore({
      model,
      history: userHistory("问"),
      params: {},
      checkpointer: saver,
      threadId: "resume-a3",
    });
    expect(r1.errorCode).toBe("UNKNOWN");

    // resume：null 重入同 thread——重跑失败步
    const { model: model2 } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "续答" }] },
    ]);
    const r2 = await runChatStreamCore({
      model: model2,
      history: [],
      params: {},
      checkpointer: saver,
      threadId: "resume-a3",
      resumeThread: true,
    });
    expect(r2.errorCode).toBeUndefined();
    expect(r2.blocks).toEqual([{ type: "text", text: "续答" }]);
    // 模型输入 = checkpoint 状态（恰一份「问」，无 history 重喂）
    expect(model2.calls).toBe(1);
    expect(textOf(model2.seenInputs[0])).toEqual(["问"]);
  });
});

// ===========================================================================
// B. ChatService 面：检测 / 手动继续 / 审批决议 resume / 降级 / 接管 / 幽灵缝
// ===========================================================================

describe("ChatService 中断检测与手动继续", () => {
  it("B1 锚①意外中断→检测→手动继续：已完成工具步不重执行，落单条 assistant 行", async () => {
    const sessionId = 101;
    // 预置旧消息（visible=4 ≠ 2——跳过 AI 起标题额外模型调用）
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
    registerTools([probeTool]);
    const ws = mkdtempSync(path.join(os.tmpdir(), "t4-resume-"));
    // 首轮脚本：工具步（计数侧信道）→ 模型二段：文本 chunk 一到即触发
    // kill 开关（emit 序列逃逸）——孤儿引擎随后消费脚本内的 error 收敛
    const { model } = scriptedChatModel([
      {
        steps: [
          { kind: "tool", toolCallId: "t1", toolName: "test_probe", input: {} },
        ],
      },
      {
        steps: [{ kind: "text", delta: "断" }],
        error: new Error("ORPHAN_DIES"),
      },
    ]);
    const { model: modelResume } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "续答" }] },
    ]);
    modelQueue.items = [() => model, () => modelResume];
    const service = new ChatService(
      sessionsStub(sessionId, { workspaceDir: ws }),
    );
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    let offKill: (() => void) | null = null;
    try {
      // kill 开关一次性：首个 text-delta 触发逃逸后即摘除（resume 轮的流
      // 不再逃逸）
      offKill = onChatChunk((_sid, chunk) => {
        if (chunk.type === "text-delta") {
          killSwitch.armed = true;
          offKill?.();
          offKill = null;
        }
      });
      tapUnsubs.push(() => offKill?.());
      await expect(
        service.send({ sessionId, content: "hi" }, 1),
      ).rejects.toThrow("T4_WINDOW_GONE");
      killSwitch.armed = false;
      // 工具步已完成恰好一次（逃逸前）
      expect(probeExecuted).toEqual(["hit"]);
      // 孤儿引擎消费完脚本（模型二段已被孤儿占用——后续 resume 取新实例）
      await vi.waitFor(() => expect(model.calls).toBe(2));

      // —— 意外中断：thread 保留 ——
      const turnOpts = coreCalls.options[0]!;
      const threadId = String(turnOpts.threadId);
      expect(threadId).toMatch(/^chat-101-turn-/);
      expect(threadPrefixCount("chat-101-turn-")).toBeGreaterThan(0);

      // —— 重启检测：status 透出 resumableTurn ——
      const status = await service.status(sessionId);
      expect(status.streaming).toBe(false);
      expect(status.resumableTurn).not.toBeNull();
      const turnKey = status.resumableTurn!.turnKey;
      expect(threadId).toBe(`chat-101-turn-${turnKey}`);

      // —— 手动继续：null 重入原流 ——
      await service.resumeTurn(sessionId, turnKey, 1);

      // 工具步不重执行（整个生命周期恰一次）
      expect(probeExecuted).toEqual(["hit"]);
      // 单条 assistant 消息行（M-3）：resume 段恰落一行（预置旧答之外
      // 不重复落行），blocks 为续跑段产物
      const assistantRows = prismaStub.messages.filter(
        (m) => m.sessionId === sessionId && m.role === "assistant",
      );
      expect(assistantRows).toHaveLength(2);
      expect(assistantRows.at(-1)!.blocks).toContain("续答");
      expect(assistantRows.at(-1)!.blocks).not.toContain("断");
      // resume 轮 options：resumeThread + 既有 thread
      const resumeOpts = coreCalls.options.at(-1)!;
      expect(resumeOpts.resumeThread).toBe(true);
      expect(resumeOpts.threadId).toBe(threadId);
      // 续跑收敛后终态清理
      expect(threadPrefixCount("chat-101-turn-")).toBe(0);
      // 恢复标记消失
      expect((await service.status(sessionId)).resumableTurn).toBeNull();
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("B2 锚⑤主动停止：终态删 thread，status 无恢复标记", async () => {
    const sessionId = 102;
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
    modelQueue.items = [() => model];
    const service = new ChatService(sessionsStub(sessionId));
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    const pending = service.send({ sessionId, content: "hi" }, 1);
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

    // 主动停止 = 终态：thread 删净、无恢复标记
    expect(threadPrefixCount("chat-102-turn-")).toBe(0);
    const status = await service.status(sessionId);
    expect(status.streaming).toBe(false);
    expect(status.resumableTurn).toBeNull();
  });

  it("B3 锚②审批挂起决议→resume 原流→预注入消费 T5 行→工具以决议结果继续", async () => {
    const sessionId = 103;
    installCommandGate(() => "ask");
    const ws = mkdtempSync(path.join(os.tmpdir(), "t4-appr-"));
    const { model } = scriptedChatModel([
      {
        steps: [
          {
            kind: "tool",
            toolCallId: "t1",
            toolName: "bash",
            input: { command: "echo t4-resume-ok" },
          },
        ],
      },
    ]);
    const { model: modelResume } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "续答" }] },
    ]);
    modelQueue.items = [() => model, () => modelResume];
    const service1 = new ChatService(
      sessionsStub(sessionId, { workspaceDir: ws }),
    );
    const chunks1: ChatStreamChunk[] = [];
    captureChunks(chunks1);

    try {
      // —— 轮 1：审批挂起（流悬挂不 await——进程死亡形态）——
      void service1.send({ sessionId, content: "hi" }, 1);
      await vi.waitFor(() =>
        expect(chunks1.some((c) => c.type === "approval-request")).toBe(true),
      );
      expect(threadPrefixCount("chat-103-turn-")).toBeGreaterThan(0);

      // —— 「重启」：新实例扫行恢复 ——
      const service2 = new ChatService(
        sessionsStub(sessionId, { workspaceDir: ws }),
      );
      await vi.waitFor(() =>
        expect(prismaStub.approvalPendingRows).toHaveLength(1),
      );
      await service2.restorePendingApprovals();
      const status = await service2.status(sessionId);
      expect(status.pendingApprovals.map((i) => i.toolCallId)).toEqual(["t1"]);
      expect(status.resumableTurn).not.toBeNull();

      // —— 决议：恢复行决议 → resume 原流 → 预注入 ——
      expect(service2.respondApproval("t1", true)).toBe(true);

      // 工具以决议结果继续：预注入放行后执行真启动——running chunk 只在
      // 审批放行后出现（本环境无活流等待者亦无定时器可 resolve，唯一来源
      // 即预注入直通）；终态 done/error 均可（echo 真 spawn 依赖环境 PATH，
      // permissions-integration 同口径容忍 error 终态）
      const afterRequest = chunks1.findIndex(
        (c) => c.type === "approval-request",
      );
      await vi.waitFor(
        () => {
          const running = chunks1
            .slice(afterRequest + 1)
            .find(
              (c) =>
                c.type === "tool-update" &&
                c.toolCallId === "t1" &&
                c.state === "running",
            );
          expect(running).toBeDefined();
          const terminal = chunks1
            .slice(afterRequest + 1)
            .find(
              (c) =>
                c.type === "tool-update" &&
                c.toolCallId === "t1" &&
                (c.state === "done" || c.state === "error"),
            ) as Extract<ChatStreamChunk, { type: "tool-update" }> | undefined;
          expect(terminal).toBeDefined();
        },
        { timeout: 20_000 },
      );
      // 续答文本也到达（原流续跑——非新流重建）
      await vi.waitFor(() =>
        expect(chunks1.some((c) => c.type === "text-delta")).toBe(true),
      );

      // resume 轮 options：resumeThread + 既有 thread
      const resumeOpts = coreCalls.options.at(-1)!;
      expect(resumeOpts.resumeThread).toBe(true);
      expect(String(resumeOpts.threadId)).toMatch(/^chat-103-turn-/);

      // T5 行消费：挂起行随决议删除（协调器单源）
      await vi.waitFor(() =>
        expect(prismaStub.approvalPendingRows).toHaveLength(0),
      );
      // 单条 assistant 行（M-3）+ thread 终态清理
      const assistantRows = prismaStub.messages.filter(
        (m) => m.sessionId === sessionId && m.role === "assistant",
      );
      expect(assistantRows).toHaveLength(1);
      expect(assistantRows[0]!.blocks).toContain("续答");
      expect(threadPrefixCount("chat-103-turn-")).toBe(0);
      expect(internals(service2).approvals.pendingCount).toBe(0);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("B4 锚③checkpoint 丢失→降级续新流（可感知不裸崩）", async () => {
    const sessionId = 104;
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
      { steps: [{ kind: "text", delta: "新流回复" }] },
    ]);
    modelQueue.items = [() => model];
    const service = new ChatService(sessionsStub(sessionId));
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    // 直接种子恢复行（无 checkpoint thread——「重启后 checkpoint 丢失」形态）
    prismaStub.approvalPendingRows.push({
      toolCallId: "t9",
      sessionId,
      userId: 1,
      toolName: "bash",
      argSummary: "bash → git push",
      messageId: null,
    });
    await service.restorePendingApprovals();

    await service.respondApproval("t9", true);

    // 降级续新流可感知：[审批决议] 指令落 user 行 + assistant 回复落行
    await vi.waitFor(() =>
      expect(
        prismaStub.messages.filter(
          (m) => m.sessionId === sessionId && m.role === "user",
        ),
      ).toHaveLength(2),
    );
    const userRows = prismaStub.messages.filter(
      (m) => m.sessionId === sessionId && m.role === "user",
    );
    expect(userRows.at(-1)!.blocks).toContain("[审批决议]");
    await vi.waitFor(() =>
      expect(
        prismaStub.messages.filter(
          (m) => m.sessionId === sessionId && m.role === "assistant",
        ),
      ).toHaveLength(2),
    );
    // 未走 resume（无 resumeThread options）
    const lastOpts = coreCalls.options.at(-1)!;
    expect(lastOpts.resumeThread).toBeUndefined();
    // 行随决议删除 + 无 thread 残留
    expect(prismaStub.approvalPendingRows).toHaveLength(0);
    expect(threadPrefixCount("chat-104-turn-")).toBe(0);
  });

  it("B5 锚④pending 时新消息接管：thread 清、恢复标记消失", async () => {
    const sessionId = 105;
    registerTools([probeTool]);
    const ws = mkdtempSync(path.join(os.tmpdir(), "t4-takeover-"));
    const { model } = scriptedChatModel([
      {
        steps: [
          { kind: "tool", toolCallId: "t1", toolName: "test_probe", input: {} },
        ],
      },
      {
        steps: [{ kind: "text", delta: "断" }],
        error: new Error("ORPHAN_DIES"),
      },
    ]);
    const { model: modelNext } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "新答" }] },
    ]);
    modelQueue.items = [() => model, () => modelNext];
    const service = new ChatService(
      sessionsStub(sessionId, { workspaceDir: ws }),
    );
    const chunks: ChatStreamChunk[] = [];
    captureChunks(chunks);

    let offKill: (() => void) | null = null;
    try {
      // kill 开关一次性：首个 text-delta 触发逃逸后即摘除（接管 send 的
      // 流不再逃逸）
      offKill = onChatChunk((_sid, chunk) => {
        if (chunk.type === "text-delta") {
          killSwitch.armed = true;
          offKill?.();
          offKill = null;
        }
      });
      tapUnsubs.push(() => offKill?.());
      await expect(
        service.send({ sessionId, content: "第一问" }, 1),
      ).rejects.toThrow("T4_WINDOW_GONE");
      killSwitch.armed = false;
      await vi.waitFor(() => expect(model.calls).toBe(2));
      expect(threadPrefixCount("chat-105-turn-")).toBeGreaterThan(0);
      expect((await service.status(sessionId)).resumableTurn).not.toBeNull();

      // —— 新消息接管：pending thread 作废清理 ——
      await service.send({ sessionId, content: "第二问" }, 1);

      expect(threadPrefixCount("chat-105-turn-")).toBe(0);
      expect((await service.status(sessionId)).resumableTurn).toBeNull();
      // 新轮照常收敛
      const assistantRows = prismaStub.messages.filter(
        (m) => m.sessionId === sessionId && m.role === "assistant",
      );
      expect(assistantRows).toHaveLength(1);
      expect(assistantRows[0]!.blocks).toContain("新答");
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("B6 I-2 幽灵缝：孤儿 thread（早于会话行）不透恢复标记且被清扫；合法 pending 不受波及", async () => {
    // 孤儿：thread 时间戳早于当前会话行（批清失败后 id 复用形态）
    await warmUpThread("chat-200-turn-ghost");
    const futureCreatedAt = new Date(Date.now() + 60_000).toISOString();
    const serviceGhost = new ChatService(
      sessionsStub(200, { createdAt: futureCreatedAt }),
    );
    const ghostStatus = await serviceGhost.status(200);
    expect(ghostStatus.resumableTurn).toBeNull();
    // 孤儿被探测面清扫
    expect(threadPrefixCount("chat-200-turn-")).toBe(0);

    // 对照：合法 pending（会话行早于 checkpoint）正常透出
    await warmUpThread("chat-201-turn-legal");
    const serviceLegal = new ChatService(sessionsStub(201));
    const legalStatus = await serviceLegal.status(201);
    expect(legalStatus.resumableTurn?.turnKey).toBe("legal");
    expect(legalStatus.resumableTurn?.interruptedAt).not.toBeNull();
  });

  it("B7 守卫矩阵：thread 缺席 RESUME_THREAD_LOST / 在飞轮 CONCURRENT_REQUEST / 会话缺席 / 流式中不透恢复标记", async () => {
    const service = new ChatService(sessionsStub(300));
    await expect(service.resumeTurn(300, "missing", 1)).rejects.toThrow(
      "RESUME_THREAD_LOST",
    );

    // 在飞轮：先拒绝 resume，恢复标记也不透
    internals(service).aborts.set(300, new AbortController());
    await expect(service.resumeTurn(300, "missing", 1)).rejects.toThrow(
      "CONCURRENT_REQUEST",
    );
    await warmUpThread("chat-300-turn-live");
    const streamingStatus = await service.status(300);
    expect(streamingStatus.streaming).toBe(true);
    expect(streamingStatus.resumableTurn).toBeNull();
    internals(service).aborts.delete(300);

    // 会话缺席
    const missing = new ChatService(
      sessionsStub(301, { sessionMissing: true }),
    );
    await expect(missing.resumeTurn(301, "x", 1)).rejects.toThrow(
      "SESSION_NOT_FOUND",
    );
  });
});

// ===========================================================================
// C. checkpoint-store：最新 pending 轮探测
// ===========================================================================

describe("checkpoint-store 最新 pending 轮探测", () => {
  it("C1 latestPendingChatTurn：前缀扫 + checkpoint 时间序取最新轮；无库/无行返回 null", async () => {
    expect(checkpointStore.latestPendingChatTurn(400)).toBeNull();
    await warmUpThread("chat-400-turn-first");
    await new Promise((r) => setTimeout(r, 5));
    await warmUpThread("chat-400-turn-second");
    const turn = checkpointStore.latestPendingChatTurn(400);
    expect(turn?.turnKey).toBe("second");
    expect(turn?.threadId).toBe("chat-400-turn-second");
    expect(turn?.interruptedAt).not.toBeNull();
    expect(Number.isNaN(Date.parse(turn!.interruptedAt!))).toBe(false);
    // 他会话不受波及
    expect(checkpointStore.latestPendingChatTurn(401)).toBeNull();
  });

  it("C2 chatThreadLastCheckpointAt：单 thread 最新 checkpoint 时间；缺席 null", async () => {
    await warmUpThread("chat-410-turn-ts");
    const at =
      await checkpointStore.chatThreadLastCheckpointAt("chat-410-turn-ts");
    expect(at).not.toBeNull();
    expect(Number.isNaN(Date.parse(at!))).toBe(false);
    expect(
      await checkpointStore.chatThreadLastCheckpointAt("chat-410-turn-absent"),
    ).toBeNull();
  });
});
