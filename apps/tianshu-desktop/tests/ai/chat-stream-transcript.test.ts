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
// checkpoint-store 透传 + deleteChatThread 换 spy（行为不变）：R59 修复轮 E
// 需要断言「Stop 评估晚于 thread 清理」的先后（invocationCallOrder）
vi.mock(
  "../../electron/domains/ai/orchestration/checkpoint-store",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../electron/domains/ai/orchestration/checkpoint-store")
      >();
    return { ...actual, deleteChatThread: vi.fn(actual.deleteChatThread) };
  },
);

import {
  streamAndPersist,
  type StreamDeps,
} from "../../electron/domains/ai/chat/chat-stream-orchestrator";
import { deleteChatThread } from "../../electron/domains/ai/orchestration/checkpoint-store";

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

  it("未注入 transcript：钩子面零调用、终态 chunk 照常推送；注入钩子不改变链路可观测行为（测试形态零变化）", async () => {
    // F8（终审修复波）：原写法的必抛假钩子未挂到 deps 上，「未被调用」
    // 断言恒真。缺席态下编排器取 deps.transcript 恒得 undefined，没有可
    // 调用的钩子；必抛钩子一旦真挂上去，起点即抛（钩子契约是宿主自吞
    // 错，编排器不设防）——故以缺席组 / 注入组对照钉住可证的事实：
    // ① 缺席组流程照常完成并推终态 chunk；② 两组跑同一脚本，链路的
    // emit / 落库调用序列逐项相同（记录面不改变聊天链路行为）；③ 注入
    // 组钩子各调用恰一次（同一链路对注入组不漏调，反证缺席组无钩子可调）
    const absent = makeDeps();
    expect(absent.transcript).toBeUndefined();
    await expect(
      streamAndPersist(absent, 12, 1, new AbortController()),
    ).resolves.toBeUndefined();
    expect(absent.emit).toHaveBeenCalledWith(12, { type: "finish" });
    const record = hooks();
    const injected = makeDeps(undefined, record);
    await expect(
      streamAndPersist(injected, 12, 1, new AbortController()),
    ).resolves.toBeUndefined();
    expect(record.turnStart).toHaveBeenCalledTimes(1);
    expect(record.turnEnd).toHaveBeenCalledTimes(1);
    expect(vi.mocked(injected.emit).mock.calls).toEqual(
      vi.mocked(absent.emit).mock.calls,
    );
    expect(vi.mocked(injected.appendMessage).mock.calls).toEqual(
      vi.mocked(absent.appendMessage).mock.calls,
    );
  });

  // F1（终审修复波）：try 体内异常逃逸——turn_end(interrupted) 带错误文案
  it("try 体内逃逸：turn_end(interrupted) 带错误文案（超长截 2000），原异常实例原样上抛且不推终态 chunk", async () => {
    const transcript = hooks();
    const deps = makeDeps(undefined, transcript);
    const boom = new Error("X".repeat(2500));
    (deps.agentRunner as { run: () => unknown }).run = vi.fn(() => {
      throw boom;
    });
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).rejects.toBe(boom);
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        status: "interrupted",
        errorMessage: "X".repeat(2000),
      }),
    );
    expect(deps.emit).not.toHaveBeenCalled();
  });

  it("落库之后的逃逸同样并入 turn_end；非 Error 抛出值取 String 作文案", async () => {
    const transcript = hooks();
    const deps = makeDeps(
      {
        blocks: [{ type: "text", text: "半截" }] as never[],
        fallbackUsed: false,
      },
      transcript,
    );
    deps.appendMessage = vi.fn(async () => {
      throw "PLAIN_DOWN";
    });
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).rejects.toBe("PLAIN_DOWN");
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        status: "interrupted",
        errorMessage: "PLAIN_DOWN",
      }),
    );
    expect(deps.emit).not.toHaveBeenCalledWith(12, { type: "finish" });
  });
});

describe("streamAndPersist Stop 评估时序（HK 修复轮 R59）", () => {
  it("正常完成的回合在推 finish 之前调 evaluateStop（评估期间界面仍是流式态）", async () => {
    const evaluateStop = vi.fn(async () => undefined);
    const deps = { ...makeDeps(), evaluateStop };
    await streamAndPersist(deps, 12, 1, new AbortController());
    expect(evaluateStop).toHaveBeenCalledTimes(1);
    // finish chunk 是本链路唯一 emit：评估必须先于它
    expect(deps.emit).toHaveBeenCalledTimes(1);
    expect(deps.emit).toHaveBeenCalledWith(12, { type: "finish" });
    expect(evaluateStop.mock.invocationCallOrder[0]).toBeLessThan(
      deps.emit.mock.invocationCallOrder[0],
    );
  });

  it("错误轮 / 中止轮不调 evaluateStop（spec §5.1「正常完成」——错误终态不评估）", async () => {
    const errorDeps = {
      ...makeDeps({
        blocks: [],
        errorCode: "TIMEOUT",
        errorMessage: "超时",
        fallbackUsed: false,
      }),
      evaluateStop: vi.fn(async () => undefined),
    };
    await streamAndPersist(errorDeps, 12, 1, new AbortController());
    expect(errorDeps.evaluateStop).not.toHaveBeenCalled();
    const abort = new AbortController();
    abort.abort();
    const abortedDeps = {
      ...makeDeps(),
      evaluateStop: vi.fn(async () => undefined),
    };
    await streamAndPersist(abortedDeps, 12, 1, abort);
    expect(abortedDeps.evaluateStop).not.toHaveBeenCalled();
  });

  it("evaluateStop reject：吞错记日志，finish 与 turnEnd 照常（评估失败不影响收尾）", async () => {
    const transcript = hooks();
    const deps = {
      ...makeDeps(undefined, transcript),
      evaluateStop: vi.fn(async () => {
        throw new Error("STOP_HOOK_BROKE");
      }),
    };
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).resolves.toBeUndefined();
    expect(deps.emit).toHaveBeenCalledWith(12, { type: "finish" });
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ status: "completed" }),
    );
  });
});

describe("streamAndPersist 收尾段「停止」的回合状态（HK 修复轮 E / M-1）", () => {
  it("正常完成的回合在 Stop 评估期间被停止：turnEnd 仍记 completed、finish 照发、不续跑；评估晚于 thread 清理", async () => {
    const transcript = hooks();
    const abort = new AbortController();
    const evaluateStop = vi.fn(async () => {
      // 「停止」落在 Stop 评估期间：回合输出已完整、finish 将照发
      abort.abort();
    });
    const deps = { ...makeDeps(undefined, transcript), evaluateStop };
    await streamAndPersist(deps, 12, 1, abort);
    expect(evaluateStop).toHaveBeenCalledTimes(1);
    expect(deps.emit).toHaveBeenCalledWith(12, { type: "finish" });
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ status: "completed" }),
    );
    // 评估在 thread 终态清理之后（评估期被停止不留恢复标记的前提）
    expect(
      vi.mocked(deleteChatThread).mock.invocationCallOrder[0],
    ).toBeLessThan(evaluateStop.mock.invocationCallOrder[0]);
  });
});
