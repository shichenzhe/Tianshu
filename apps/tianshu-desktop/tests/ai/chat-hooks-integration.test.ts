/**
 * HK 集成测试（ChatService 包装层 × 编排器真身，HK 批修复轮 R59′）：Stop 评估
 * 给出续跑指令后，「停止」落在评估结束到包装层检查之间的收尾窗口（真身此窗口
 * = emit(finish) → await transcript.turnEnd 的真实 I/O）——中止注册表不得泄漏
 * （泄漏则 status.streaming 恒真、后续 send 永远 CONCURRENT_REQUEST）。
 * agent-runner / 模型工厂 / transcript / hook 门面以模块替身注入，编排器
 * streamAndPersist 走真身（与 chat-hooks.test.ts 的编排器替身互补——那里测
 * 接缝分支，这里测真收尾时序）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  app: {
    on: vi.fn(),
    isPackaged: false,
    getPath: vi.fn(() => "/tmp"),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    getVersion: () => "0.0.0",
  },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
}));

const prismaStub = vi.hoisted(() => ({
  option: { findMany: vi.fn(async () => []) },
  session: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
  message: {
    count: vi.fn(async () => 0),
    findMany: vi.fn(async () => []),
    deleteMany: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
  },
  workspace: { findFirst: vi.fn(), findUnique: vi.fn() },
  assistant: { findFirst: vi.fn() },
  provider: { findFirst: vi.fn() },
  model: { findFirst: vi.fn() },
  skill: { findMany: vi.fn(async () => []) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: () => ({}),
  }),
);
const chatTap = vi.hoisted(() => ({ emitChatChunk: vi.fn() }));
vi.mock("../../electron/domains/face/chat-tap", () => chatTap);

const fakeHooks = vi.hoisted(() => ({
  onTurnStart: vi.fn(async () => undefined),
  residentContext: vi.fn(() => undefined),
  noteCompact: vi.fn(),
  userPromptSubmit: vi.fn(async (): Promise<Record<string, string>> => ({})),
  lastAssistantId: vi.fn(async () => null),
  stop: vi.fn(async (): Promise<{ continuation: string } | null> => null),
  preCompact: vi.fn(async () => undefined),
  systemMessage: vi.fn(),
}));
vi.mock("../../electron/domains/ai/hooks/hook-service", () => ({
  hooks: () => fakeHooks,
  STOP_HOOK_MAX_CONTINUATIONS: 8,
  STOP_HOOK_LIMIT_MESSAGE: "LIMIT",
}));

/** transcript 替身：turnEnd 内让出一拍并回调（模拟「停止」IPC 落在 turnEnd
 *  的真实 I/O 期间——评估后收尾窗口） */
const tr = vi.hoisted(() => ({
  onTurnEnd: null as null | (() => void),
  turnStarts: 0,
  turnEnds: 0,
}));
vi.mock("../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => ({
    turnHooks: () => ({
      turnStart: async () => {
        tr.turnStarts += 1;
      },
      turnEnd: async () => {
        tr.turnEnds += 1;
        await new Promise((resolve) => setImmediate(resolve));
        tr.onTurnEnd?.();
      },
    }),
    turnInterrupted: async () => undefined,
    recordCompact: async () => undefined,
    touch: async () => undefined,
    remove: async () => undefined,
  }),
  workspaceDirectoryOf: vi.fn(async () => null),
}));

// agent-runner 替身（空 chunk 流 + 无错终值 → finish 终态、无 assistant 行）
vi.mock("../../electron/domains/ai/chat/agent-runner", () => ({
  createLangChainAgentRunner: () => ({
    run: () => ({
      chunks: (async function* emptyChunks() {})(),
      result: Promise.resolve({
        blocks: [],
        errorCode: undefined,
        errorMessage: undefined,
        fallbackUsed: false,
      }),
    }),
    approve: async () => undefined,
  }),
}));

/** 收尾 I/O 窗口钩子（R69）：deleteChatThread 的等待期 = 真身在 onStreamEnd 与
 *  evaluateStop 之间的真实 I/O——「停止」落在其中是否可达 */
const turnEndIo = vi.hoisted(() => ({
  onDeleteThread: null as null | (() => void),
}));
vi.mock(
  "../../electron/domains/ai/orchestration/checkpoint-store",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../electron/domains/ai/orchestration/checkpoint-store")
      >();
    return {
      ...actual,
      // 保留其余导出，只把 deleteChatThread 换成「真删 → 让出一拍 → 回调」
      deleteChatThread: async (threadId: string): Promise<void> => {
        await actual.deleteChatThread(threadId);
        await new Promise((resolve) => setImmediate(resolve));
        turnEndIo.onDeleteThread?.();
      },
    };
  },
);

import ChatService from "../../electron/domains/ai/chat/chat.service";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";

const ctx = {
  systemWithSummary: "sys",
  history: [],
  modelRow: { id: 5, modelId: "m", contextWindow: null, fallbackModelId: null },
  providerRow: {
    type: "openai-compatible",
    baseUrl: "",
    apiKey: null,
    extraHeaders: null,
    contextWindow: null,
  },
  mode: "agent",
  agent: {},
  allSkills: [],
  isProjectSession: false,
  team: null,
  toolGate: {},
  assistantRow: null,
  session: { id: 1, assistantId: null },
  merged: { temperature: 0.2, topP: 1, maxTokens: 1024 },
};

type Internals = {
  aborts: Map<number, AbortController>;
  assembleContext: () => Promise<unknown>;
  collectToolDefinitions: (...args: unknown[]) => unknown[];
};

function makeService(): { service: ChatService; internals: Internals } {
  const sessions: Record<string, ReturnType<typeof vi.fn>> = {
    getSession: vi.fn(async () => ({
      id: 1,
      assistantId: null,
      compactedUpToId: null,
      userId: 1,
      workspaceId: null,
    })),
    getEffectiveModelId: vi.fn(async () => null),
    getWorkspace: vi.fn(async () => null),
    appendMessage: vi.fn(async () => ({ id: 2 })),
    autotitleIfDefault: vi.fn(async () => undefined),
    setSessionModel: vi.fn(async () => undefined),
    updateSummary: vi.fn(async () => undefined),
  };
  const service = new ChatService(
    new Proxy(sessions, {
      get: (target, key: string) =>
        key in target ? target[key] : vi.fn(async () => null),
    }) as unknown as SessionRepository,
  );
  const internals = service as unknown as Internals;
  vi.spyOn(internals, "assembleContext").mockResolvedValue(ctx);
  vi.spyOn(internals, "collectToolDefinitions").mockReturnValue([]);
  return { service, internals };
}

const send = (service: ChatService) =>
  service.send({ sessionId: 1, content: "hi" } as never, 1);

beforeEach(() => {
  vi.clearAllMocks();
  tr.onTurnEnd = null;
  tr.turnStarts = 0;
  tr.turnEnds = 0;
  turnEndIo.onDeleteThread = null;
  fakeHooks.residentContext.mockReturnValue(undefined);
});

describe("Stop 评估后收尾窗口（R59′：ChatService × 编排器真身）", () => {
  it("续跑意图登记后、收尾窗口内被停止：注册表不泄漏、不续跑、可再次发送", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValue({ continuation: "继续" });
    const promise = send(service);
    const controller = internals.aborts.get(1);
    expect(controller).toBeInstanceOf(AbortController);
    let fired = false;
    tr.onTurnEnd = () => {
      if (fired) return;
      fired = true;
      // 评估窗口内注册在位（「停止」可达）
      expect(internals.aborts.get(1)).toBe(controller);
      controller?.abort();
    };
    await promise;
    expect(tr.turnStarts).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
    expect((await service.status(1)).streaming).toBe(false);
    // 泄漏的后果是再次 send 永远 CONCURRENT_REQUEST——修复后必须可再发送
    fakeHooks.stop.mockResolvedValue(null);
    await expect(send(service)).resolves.toBeUndefined();
  });

  it("对照：续跑一轮后收敛 → 注册表空", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续" })
      .mockResolvedValueOnce(null);
    await send(service);
    expect(tr.turnEnds).toBe(2);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("对照：评估期间被停止 → 不续跑、注册表空", async () => {
    const { service, internals } = makeService();
    const promise = send(service);
    const controller = internals.aborts.get(1);
    fakeHooks.stop.mockImplementationOnce(async () => {
      controller?.abort();
      return { continuation: "继续" };
    });
    await promise;
    expect(tr.turnEnds).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("停止落在 deleteChatThread 等待期（R69：收尾的真实 I/O 窗口）→ 不评估、不续跑、注册释放、可再次发送", async () => {
    const { service, internals } = makeService();
    const promise = send(service);
    const controller = internals.aborts.get(1);
    expect(controller).toBeInstanceOf(AbortController);
    const seen: unknown[] = [];
    let fired = false;
    turnEndIo.onDeleteThread = () => {
      if (fired) return;
      fired = true;
      // 收尾的真实 I/O 期间中止注册仍在位——「停止」须可达（空窗则落空）
      seen.push(internals.aborts.get(1));
      service.stop(1);
    };
    await promise;
    expect(seen).toEqual([controller]);
    // 落在窗口里的「停止」= 评估被收割：不评估（编排器不再回调）、不续跑
    expect(fakeHooks.stop).not.toHaveBeenCalled();
    expect(tr.turnEnds).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
    expect((await service.status(1)).streaming).toBe(false);
    // 注册已释放——后续发送不被 CONCURRENT_REQUEST 挡住
    await expect(send(service)).resolves.toBeUndefined();
  });
});
