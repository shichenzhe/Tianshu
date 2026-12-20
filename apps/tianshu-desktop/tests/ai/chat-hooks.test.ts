/**
 * ChatService × 回合级 hook（HK 批，spec §5.1 / §5.8 / §11）：UserPromptSubmit
 * 拦截不落库 + HOOK_PROMPT_BLOCKED；上下文并入 requestSystem；SessionStart 与
 * 常驻上下文；压缩轮 PreCompact / noteCompact / 不评估 Stop；Stop 续跑与 8 次
 * 上限、合成 user 轮；中止轮不评估；评估窗口中止注册。编排器与门面以模块桩
 * 替身——这里只验接缝，hook 语义在 tests/ai/hooks/hook-service.test.ts。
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
vi.mock("../../electron/domains/face/chat-tap", () => ({
  emitChatChunk: vi.fn(),
}));

const fakeHooks = vi.hoisted(() => ({
  onTurnStart: vi.fn(async () => undefined),
  residentContext: vi.fn(() => undefined),
  noteCompact: vi.fn(),
  userPromptSubmit: vi.fn(async (): Promise<Record<string, string>> => ({})),
  lastAssistantId: vi.fn(async () => null),
  stop: vi.fn(async (): Promise<{ continuation: string } | null> => null),
  preCompact: vi.fn(async () => undefined),
  systemMessage: vi.fn(),
  toolHooksFor: vi.fn(() => ({
    preToolUse: async () => ({
      decision: "none" as const,
      context: [],
      stop: false,
    }),
    permissionRequest: async () => undefined,
    approvalPending: () => {},
    postToolUse: async () => ({ context: [], blockReasons: [], stop: false }),
    abortTurn: vi.fn(),
  })),
}));
vi.mock("../../electron/domains/ai/hooks/hook-service", () => ({
  hooks: () => fakeHooks,
  STOP_HOOK_MAX_CONTINUATIONS: 8,
  STOP_HOOK_LIMIT_MESSAGE: "LIMIT",
}));
vi.mock("../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => ({
    turnHooks: () => ({
      turnStart: async () => undefined,
      turnEnd: async () => undefined,
    }),
    turnInterrupted: async () => undefined,
    recordCompact: async () => undefined,
  }),
}));

interface TurnCall {
  requestSystem: string | undefined;
  turnKind: string;
  assembleContext: (
    sessionId: number,
    userId: number,
    overrides: unknown,
  ) => Promise<{ history: unknown[] }>;
}
const orchestrator = vi.hoisted(() => ({
  calls: [] as unknown[],
  script: [] as Array<() => Promise<void>>,
}));
vi.mock("../../electron/domains/ai/chat/chat-stream-orchestrator", () => ({
  streamAndPersist: async (
    deps: {
      onStreamEnd: (id: number) => void;
      assembleContext: TurnCall["assembleContext"];
    },
    sessionId: number,
    _userId: number,
    _abort: AbortController,
    _sender: unknown,
    _overrides: unknown,
    requestSystem?: string,
    _maxSteps?: number,
    _resume?: unknown,
    turnKind = "send",
  ) => {
    (orchestrator.calls as TurnCall[]).push({
      requestSystem,
      turnKind,
      assembleContext: deps.assembleContext,
    });
    const step = orchestrator.script.shift();
    if (step) {
      await step();
    }
    deps.onStreamEnd(sessionId);
  },
}));

import ChatService from "../../electron/domains/ai/chat/chat.service";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";

// 编排器替身是模块级单例：记录与本轮脚本逐测试清空（vi.clearAllMocks
// 不覆盖普通对象——不清会让后续用例读到先前回合的陈旧记录）
beforeEach(() => {
  orchestrator.calls.length = 0;
  orchestrator.script.length = 0;
});

type Internals = {
  aborts: Map<number, AbortController>;
  assembleContext: () => Promise<{ history: unknown[] }>;
  compactRound(
    sessionId: number,
    userId: number,
    sender: undefined,
    abort: AbortController,
    trigger: "manual" | "auto",
  ): Promise<void>;
  resolveAgentOptions(
    session: { workspaceId: number },
    sessionId: number,
    modelId: number,
  ): Promise<{ hooks?: unknown }>;
};

function makeService(): {
  service: ChatService;
  internals: Internals;
  sessions: Record<string, ReturnType<typeof vi.fn>>;
} {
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
  return { service, internals: service as unknown as Internals, sessions };
}

const send = (service: ChatService, params: Record<string, unknown> = {}) =>
  service.send({ sessionId: 1, content: "hi", ...params } as never, 1);
const calls = () => orchestrator.calls as TurnCall[];

describe("UserPromptSubmit", () => {
  let made: ReturnType<typeof makeService>;
  beforeEach(() => {
    vi.clearAllMocks();
    made = makeService();
  });

  it("block：不落库、发 HOOK_PROMPT_BLOCKED 错误 chunk、以业务码拒绝、并发注册清理", async () => {
    fakeHooks.userPromptSubmit.mockResolvedValueOnce({
      blockReason: "禁止此请求",
    });
    await expect(send(made.service)).rejects.toThrow(
      "HOOK_PROMPT_BLOCKED: 禁止此请求",
    );
    expect(made.sessions.appendMessage).not.toHaveBeenCalled();
    expect(calls()).toHaveLength(0);
    expect(made.internals.aborts.has(1)).toBe(false);
  });

  it("additionalContext 接在调用方 systemContext 之后进 requestSystem", async () => {
    fakeHooks.userPromptSubmit.mockResolvedValueOnce({
      context: "[hook x] 仅本轮",
    });
    await send(made.service, { systemContext: "调用方" });
    expect(made.sessions.appendMessage).toHaveBeenCalledTimes(1);
    expect(calls()[0].requestSystem).toBe("调用方\n\n[hook x] 仅本轮");
  });
});

describe("SessionStart 与常驻上下文", () => {
  it("回合起点触发 onTurnStart；常驻上下文进 requestSystem；用量估算同口径", async () => {
    vi.clearAllMocks();
    const { service } = makeService();
    fakeHooks.onTurnStart.mockResolvedValueOnce("[hook s] 常驻");
    fakeHooks.residentContext.mockReturnValue("[hook s] 常驻");
    await send(service);
    expect(fakeHooks.onTurnStart).toHaveBeenCalledWith({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    expect(calls()[0].requestSystem).toBe("[hook s] 常驻");
  });
});

describe("压缩轮", () => {
  it("PreCompact 先于清摘要；摘要回填后 noteCompact；压缩轮不触发 SessionStart、不评估 Stop", async () => {
    vi.clearAllMocks();
    const { internals, sessions } = makeService();
    prismaStub.message.findMany.mockResolvedValueOnce([
      { id: 5, blocks: JSON.stringify([{ type: "text", text: "摘要" }]) },
    ]);
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    await internals.compactRound(1, 1, undefined, abort, "manual");
    expect(fakeHooks.preCompact).toHaveBeenCalledWith({
      sessionId: 1,
      trigger: "manual",
    });
    expect(sessions.updateSummary).toHaveBeenLastCalledWith(1, "摘要", 5);
    expect(fakeHooks.preCompact.mock.invocationCallOrder[0]).toBeLessThan(
      sessions.updateSummary.mock.invocationCallOrder[0],
    );
    expect(fakeHooks.noteCompact).toHaveBeenCalledWith(1);
    expect(calls()[0].turnKind).toBe("compact");
    expect(fakeHooks.onTurnStart).not.toHaveBeenCalled();
    expect(fakeHooks.stop).not.toHaveBeenCalled();
  });
});

describe("Stop", () => {
  beforeEach(() => vi.clearAllMocks());

  it("续跑一轮：stopHook 轮以合成 user 轮交付指令、常驻上下文照带、stop_hook_active 置真", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续：还有测试没跑" })
      .mockResolvedValueOnce(null);
    fakeHooks.residentContext.mockReturnValue("常驻");
    const history = [{ role: "user", blocks: "[]" }];
    vi.spyOn(internals, "assembleContext").mockResolvedValue({ history });
    await send(service);
    const turns = calls();
    expect(turns.map((turn) => turn.turnKind)).toEqual(["send", "stopHook"]);
    expect(
      fakeHooks.stop.mock.calls.map((args) => args[0].stopHookActive),
    ).toEqual([false, true]);
    const continued = await turns[1].assembleContext(1, 1, undefined);
    expect(continued.history).toHaveLength(2);
    expect(continued.history[1]).toEqual({
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "继续：还有测试没跑" }]),
    });
    expect(turns[1].requestSystem).toBe("常驻");
  });

  it("上限：每回合最多续跑 8 次，超限以 systemMessage 告知", async () => {
    const { service } = makeService();
    fakeHooks.stop.mockResolvedValue({ continuation: "再来" });
    await send(service);
    expect(calls()).toHaveLength(9);
    expect(fakeHooks.stop).toHaveBeenCalledTimes(9);
    expect(fakeHooks.systemMessage).toHaveBeenCalledWith("LIMIT", 1);
  });

  it("中止轮不评估 Stop；评估窗口内中止注册在位；无新输出时 before 基准透传", async () => {
    const { service, internals } = makeService();
    orchestrator.script.push(async () => {
      internals.aborts.get(1)?.abort();
    });
    await send(service);
    expect(fakeHooks.stop).not.toHaveBeenCalled();
    vi.clearAllMocks();
    orchestrator.calls.length = 0;
    const second = makeService();
    fakeHooks.lastAssistantId.mockResolvedValueOnce(7);
    fakeHooks.stop.mockImplementationOnce(async () => {
      expect(second.internals.aborts.get(1)).toBeInstanceOf(AbortController);
      second.internals.aborts.get(1)?.abort();
      return { continuation: "继续" };
    });
    await send(second.service);
    expect(fakeHooks.stop).toHaveBeenCalledWith(
      expect.objectContaining({ before: 7 }),
    );
    expect(calls()).toHaveLength(1);
    expect(second.internals.aborts.has(1)).toBe(false);
  });
});

describe("装配", () => {
  it("resolveAgentOptions 注入 hooks 端口（唯一装配点）", async () => {
    vi.clearAllMocks();
    const { service } = makeService();
    const options = await (service as unknown as Internals).resolveAgentOptions(
      { workspaceId: 3 },
      1,
      9,
    );
    expect(options.hooks).toBeDefined();
    expect(fakeHooks.toolHooksFor).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 1,
        cwd: null,
        permissionMode: "default",
      }),
    );
  });
});
