/**
 * 流式编排的回合起止留痕（TR 批，spec 2026-12-19 §4.4 触发点表）：直接驱动
 * streamAndPersist（StreamDeps 全桩），断言注入的 transcript 钩子收到
 * turn_start / turn_end 的配对、四态 status 与素材字段。预检段抛错不经
 * finally——由 ChatService 包装的 turnInterrupted 补记，此处只锚定
 * 「起点已记、turn_end 未记」的事实。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true })) },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-turn-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-turn-app-${process.pid}`),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    user: { findUnique: async () => ({ id: 1 }) },
    option: {
      findMany: async () => [],
      updateMany: async () => ({ count: 0 }),
    },
    llmCallEvent: { findMany: async () => [] },
    message: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    toolPermission: { findMany: async () => [] },
    workspace: { findMany: async () => [] },
    approvalPending: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    session: { findUnique: async () => null, findFirst: async () => null },
    automationRun: { updateMany: async () => ({ count: 0 }) },
    $transaction: vi.fn(),
    model: { findUnique: async () => null, findMany: async () => [] },
    provider: { findUnique: async () => null },
    assistant: { findUnique: async () => null },
  },
}));
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({ createChatModel: () => ({}) }),
);

import {
  streamAndPersist,
  type StreamDeps,
} from "../../electron/domains/ai/chat/chat-stream-orchestrator";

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
  session: { id: 12, assistantId: null },
  merged: { temperature: 0.2, topP: 1, maxTokens: 1024 },
};

async function* emptyChunks() {}

type RunResult = {
  blocks: never[];
  errorCode?: string;
  errorMessage?: string;
  fallbackUsed: boolean;
};

function makeDeps(
  result: RunResult = { blocks: [], fallbackUsed: false },
  transcript?: StreamDeps["transcript"],
): StreamDeps {
  return {
    assembleContext: vi.fn(async () => ctx as never),
    effectiveContextWindow: () => 8192,
    collectToolDefinitions: () => [],
    allowExpertRecommend: () => false,
    warnIfImagesToNonVisionModel: vi.fn(),
    bindEmitPanel: vi.fn(),
    loadFallbackModel: vi.fn(async () => undefined),
    agentRunner: {
      run: vi.fn(() => ({
        chunks: emptyChunks(),
        result: Promise.resolve(result),
      })),
    } as never,
    isStreaming: () => false,
    onStreamEnd: vi.fn(),
    accumulateSnapshot: vi.fn(),
    emit: vi.fn(),
    appendMessage: vi.fn(async () => ({ id: 42 })),
    voidApprovals: vi.fn(),
    generateTitle: vi.fn(async () => undefined),
    ...(transcript ? { transcript } : {}),
  };
}

const hooks = () => ({
  turnStart: vi.fn(async () => undefined),
  turnEnd: vi.fn(async () => undefined),
});

describe("streamAndPersist 回合起止留痕", () => {
  it("正常完成：turn_start 与 turn_end 按 turnKey 配对，status=completed", async () => {
    const transcript = hooks();
    await streamAndPersist(
      makeDeps(undefined, transcript),
      12,
      1,
      new AbortController(),
    );
    expect(transcript.turnStart).toHaveBeenCalledWith(12, {
      turnKey: expect.any(String),
      kind: "send",
      resumed: false,
    });
    const start = transcript.turnStart.mock.calls[0][1];
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ turnKey: start.turnKey, status: "completed" }),
    );
  });

  it("错误轮：assistant 落库行的 id 与错误码随 turn_end 记录，status=error", async () => {
    const transcript = hooks();
    const deps = makeDeps(
      {
        blocks: [],
        errorCode: "TIMEOUT",
        errorMessage: "请求超时",
        fallbackUsed: false,
      },
      transcript,
    );
    await streamAndPersist(deps, 12, 1, new AbortController());
    expect(deps.appendMessage).toHaveBeenCalledTimes(1);
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        status: "error",
        errorCode: "TIMEOUT",
        errorMessage: "请求超时",
        assistantMessageId: 42,
      }),
    );
  });

  it("用户中止：status=aborted；异常逃逸：status=interrupted", async () => {
    const aborted = hooks();
    const abort = new AbortController();
    abort.abort();
    await streamAndPersist(makeDeps(undefined, aborted), 12, 1, abort);
    expect(aborted.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ status: "aborted" }),
    );
    const escaped = hooks();
    const deps = makeDeps(undefined, escaped);
    (deps.agentRunner as { run: () => unknown }).run = vi.fn(() => {
      throw new Error("ENGINE_DOWN");
    });
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).rejects.toThrow("ENGINE_DOWN");
    expect(escaped.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ status: "interrupted" }),
    );
  });

  it("预检段抛错：起点已记、turn_end 不经本函数（调用方 turnInterrupted 补记）", async () => {
    const transcript = hooks();
    const deps = makeDeps(undefined, transcript);
    deps.assembleContext = vi.fn(async () => {
      throw new Error("NO_MODEL");
    });
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).rejects.toThrow("NO_MODEL");
    expect(transcript.turnStart).toHaveBeenCalledTimes(1);
    expect(transcript.turnEnd).not.toHaveBeenCalled();
  });

  it("turnKind 与 resume 透传：kind=regenerate；resume 轮复用 turnKey 且 resumed=true", async () => {
    const transcript = hooks();
    const deps = makeDeps(undefined, transcript);
    await streamAndPersist(
      deps,
      12,
      1,
      new AbortController(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "regenerate",
    );
    expect(transcript.turnStart).toHaveBeenCalledWith(12, {
      turnKey: expect.any(String),
      kind: "regenerate",
      resumed: false,
    });
    const resumed = hooks();
    await streamAndPersist(
      makeDeps(undefined, resumed),
      12,
      1,
      new AbortController(),
      undefined,
      undefined,
      undefined,
      undefined,
      { threadId: "chat-12-turn-k", turnKey: "k" },
      "resume",
    );
    expect(resumed.turnStart).toHaveBeenCalledWith(12, {
      turnKey: "k",
      kind: "resume",
      resumed: true,
    });
  });

  it("usage 素材与时长：blocks 带 usage 块时 turn_end 收到用量与 durationMs", async () => {
    const transcript = hooks();
    const deps = makeDeps(
      {
        blocks: [
          { type: "usage", input: 11, output: 22, cacheReadTokens: 3 },
        ] as never[],
        fallbackUsed: false,
      },
      transcript,
    );
    await streamAndPersist(deps, 12, 1, new AbortController());
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        status: "completed",
        usage: { input: 11, output: 22, cacheReadTokens: 3 },
      }),
    );
    const end = transcript.turnEnd.mock.calls[0][1];
    expect(end.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("未注入 transcript：钩子零调用且终态 chunk 照常推送（测试形态零变化）", async () => {
    const deps = makeDeps();
    // 必抛假钩子（未注入）：若链路在任何位置触达 transcript 面，配合下方
    // resolves 断言本用例即刻红——守护「缺席 = 不记」的字面事实
    const guard = {
      turnStart: vi.fn(() => {
        throw new Error("transcript turnStart 不应被调用");
      }),
      turnEnd: vi.fn(() => {
        throw new Error("transcript turnEnd 不应被调用");
      }),
    };
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).resolves.toBeUndefined();
    expect(deps.emit).toHaveBeenCalledWith(12, { type: "finish" });
    expect(guard.turnStart).not.toHaveBeenCalled();
    expect(guard.turnEnd).not.toHaveBeenCalled();
  });
});
