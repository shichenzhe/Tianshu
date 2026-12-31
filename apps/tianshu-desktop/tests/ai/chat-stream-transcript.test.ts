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
import type { TranscriptTurnEndInput } from "@tianshu/core/session-transcript";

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
    // emit / 落库调用序列与交回的回合结局逐项相同（记录面不改变聊天链路
    // 行为）；③ 注入组钩子各调用恰一次（同一链路对注入组不漏调，反证
    // 缺席组无钩子可调）
    const absent = makeDeps();
    expect(absent.transcript).toBeUndefined();
    const absentResult = await streamAndPersist(
      absent,
      12,
      1,
      new AbortController(),
    );
    expect(absentResult).toEqual({ blocks: [], aborted: false });
    expect(absent.emit).toHaveBeenCalledWith(12, { type: "finish" });
    const record = hooks();
    const injected = makeDeps(undefined, record);
    expect(
      await streamAndPersist(injected, 12, 1, new AbortController()),
    ).toEqual(absentResult);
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
    ).resolves.toEqual({ blocks: [], aborted: false });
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

/**
 * 回合结局（会话压缩加固批 1，CH2）：编排器把本轮结果作为返回值交还调用
 * 方——摘要轮据此验收（取代「按 id 倒序读末条 assistant 行」）；编排器自身
 * 抛错时没有返回值（调用方的异常路径）
 */
describe("streamAndPersist 回合结局（CH2）", () => {
  const textResult = (text: string): RunResult => ({
    blocks: [{ type: "text", text }] as never[],
    fallbackUsed: false,
  });
  const errorResult: RunResult = {
    blocks: [],
    errorCode: "TIMEOUT",
    errorMessage: "请求超时",
    fallbackUsed: false,
  };

  it("正常完成：交回 savedMessageId / blocks / aborted=false", async () => {
    const deps = makeDeps(textResult("摘要正文"));
    deps.appendMessage = vi.fn(async () => ({ id: 77 }));
    const result = await streamAndPersist(deps, 12, 1, new AbortController());
    expect(result).toMatchObject({ savedMessageId: 77, aborted: false });
    expect(result.blocks).toEqual([{ type: "text", text: "摘要正文" }]);
    expect(result.errorCode).toBeUndefined();
    expect(result.errorMessage).toBeUndefined();
  });

  it("用户中止：aborted=true、无错误码", async () => {
    const abort = new AbortController();
    abort.abort();
    const result = await streamAndPersist(
      makeDeps(textResult("半截")),
      12,
      1,
      abort,
    );
    // 中止不是错误：引擎不记错误码；残文行照常落库、id 交回
    expect(result).toEqual({
      savedMessageId: 42,
      blocks: [{ type: "text", text: "半截" }],
      aborted: true,
    });
  });

  it("错误轮：errorCode 与 errorMessage 交回", async () => {
    const result = await streamAndPersist(
      makeDeps(errorResult),
      12,
      1,
      new AbortController(),
    );
    expect(result).toMatchObject({
      errorCode: "TIMEOUT",
      errorMessage: "请求超时",
      aborted: false,
    });
    // fallback 全灭：文案带尾缀（与落库 error / UI error chunk 同源）
    const fallback = makeDeps({ ...errorResult, fallbackUsed: true });
    await expect(
      streamAndPersist(fallback, 12, 1, new AbortController()),
    ).resolves.toMatchObject({
      errorMessage: "请求超时 [fallback retried]",
    });
  });

  it("压缩轮的终态 error 带 quiet:true；非压缩轮不带", async () => {
    const compact = makeDeps(errorResult);
    await streamAndPersist(
      compact,
      12,
      1,
      new AbortController(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "compact",
    );
    expect(compact.emit).toHaveBeenCalledWith(12, {
      type: "error",
      errorCode: "TIMEOUT",
      message: "请求超时",
      quiet: true,
    });
    const plain = makeDeps(errorResult);
    await streamAndPersist(plain, 12, 1, new AbortController());
    // 非压缩轮的终态 error 不带 quiet 键（渲染层照旧弹通用 toast）
    expect(vi.mocked(plain.emit).mock.calls).toStrictEqual([
      [12, { type: "error", errorCode: "TIMEOUT", message: "请求超时" }],
    ]);
  });

  it("编排器抛错：原异常上抛、没有返回值", async () => {
    // 预检段抛错（不经 finally）
    const precheck = makeDeps();
    precheck.assembleContext = vi.fn(async () => {
      throw new Error("NO_MODEL");
    });
    await expect(
      streamAndPersist(precheck, 12, 1, new AbortController()),
    ).rejects.toThrow("NO_MODEL");
    // try 体内逃逸（摘要 assistant 行落库抛错——摘要轮回滚所走的异常路径）
    const escaped = makeDeps(textResult("半截"));
    const boom = new Error("DB_DOWN");
    escaped.appendMessage = vi.fn(async () => {
      throw boom;
    });
    await expect(
      streamAndPersist(escaped, 12, 1, new AbortController()),
    ).rejects.toBe(boom);
  });
});

/**
 * 首步溢出暂挂（会话压缩加固批 3，CH15）：调用方声明 overflowHold 时，首步溢出
 * （未中止 + 错误码 CONTEXT_OVERFLOW + 零可见块）的回合不落行、不推终态，两个
 * 收尾出口经 TurnResult.overflowHeld 交回调用方——压缩成功由调用方重跑，失败走
 * fail()（与普通错误轮同一段落库与终态推送）、被停止走 stop()
 */
describe("streamAndPersist 首步溢出暂挂（CH15）", () => {
  /** 转录钩子替身（turn_end 入参带类型，供按字段断言） */
  const record = () => ({
    turnStart: vi.fn(async () => undefined),
    turnEnd: vi.fn<
      (sessionId: number, input: TranscriptTurnEndInput) => Promise<void>
    >(async () => undefined),
  });
  const overflowResult: RunResult = {
    blocks: [],
    errorCode: "CONTEXT_OVERFLOW",
    errorMessage: "prompt is too long",
    fallbackUsed: false,
  };
  const hold = (
    result: RunResult,
    transcript?: StreamDeps["transcript"],
  ): StreamDeps => ({ ...makeDeps(result, transcript), overflowHold: true });
  const emittedChunks = (deps: StreamDeps) => vi.mocked(deps.emit).mock.calls;
  const overflowTerminal = {
    type: "error",
    errorCode: "CONTEXT_OVERFLOW",
    message: "prompt is too long",
  };

  it("首步溢出 + overflowHold：不落行、不推终态、交回 overflowHeld；turn_end 记 error", async () => {
    const transcript = record();
    const deps = hold(overflowResult, transcript);
    const result = await streamAndPersist(deps, 12, 1, new AbortController());
    expect(deps.appendMessage).not.toHaveBeenCalled();
    expect(emittedChunks(deps)).toEqual([]);
    expect(result.overflowHeld).toEqual({
      fail: expect.any(Function),
      stop: expect.any(Function),
    });
    // 转录照错误轮留痕：状态 error、带错误码与文案、没有 assistant 行 id
    const [sessionId, end] = transcript.turnEnd.mock.calls[0];
    expect(sessionId).toBe(12);
    expect(end).toMatchObject({
      status: "error",
      errorCode: "CONTEXT_OVERFLOW",
      errorMessage: "prompt is too long",
    });
    expect(end.assistantMessageId).toBeUndefined();
  });

  it("fail()：照普通错误轮落行并推终态 error；重复调用是 no-op", async () => {
    const deps = hold(overflowResult);
    const result = await streamAndPersist(deps, 12, 1, new AbortController());
    await result.overflowHeld!.fail();
    await result.overflowHeld!.fail();
    expect(deps.appendMessage).toHaveBeenCalledTimes(1);
    expect(deps.appendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 12,
        role: "assistant",
        blocks: "[]",
        error: "prompt is too long",
      }),
    );
    // 终态 error 恰一次、不带 quiet（渲染层照常弹带建议的提示）
    expect(emittedChunks(deps)).toStrictEqual([[12, overflowTerminal]]);
  });

  it("fail() 落库抛错：终态不推、异常上抛；已收尾——再调 fail() / stop() 都不生效", async () => {
    const deps = hold(overflowResult);
    const boom = new Error("DB_DOWN");
    deps.appendMessage = vi.fn(async () => {
      throw boom;
    });
    const result = await streamAndPersist(deps, 12, 1, new AbortController());
    await expect(result.overflowHeld!.fail()).rejects.toBe(boom);
    // 落行失败就不推终态（与普通错误轮的异常逃逸同形：原异常上抛、无终态 chunk）
    expect(emittedChunks(deps)).toEqual([]);
    await result.overflowHeld!.fail();
    result.overflowHeld!.stop();
    // 只落过一次行、始终没有终态 chunk 出去
    expect(deps.appendMessage).toHaveBeenCalledTimes(1);
    expect(emittedChunks(deps)).toEqual([]);
  });

  it("暂挂轮 fail() 落行的 durationMs 是模型调用本身的耗时——不含其后的压缩耗时", async () => {
    // 只假造 Date（定时器照旧）：耗时在结果到手时记定，压缩轮之后再 fail() 也不变
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(100_000);
      const deps = hold(overflowResult);
      const result = await streamAndPersist(deps, 12, 1, new AbortController());
      vi.setSystemTime(160_000);
      await result.overflowHeld!.fail();
      expect(deps.appendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ durationMs: 0 }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("stop()：不落行、推 finish；之后的 fail() 是 no-op", async () => {
    const deps = hold(overflowResult);
    const result = await streamAndPersist(deps, 12, 1, new AbortController());
    result.overflowHeld!.stop();
    await result.overflowHeld!.fail();
    expect(emittedChunks(deps)).toStrictEqual([[12, { type: "finish" }]]);
    expect(deps.appendMessage).not.toHaveBeenCalled();
  });

  it("不带 overflowHold：首步溢出是普通错误轮", async () => {
    const deps = makeDeps(overflowResult);
    const result = await streamAndPersist(deps, 12, 1, new AbortController());
    expect(result.overflowHeld).toBeUndefined();
    expect(deps.appendMessage).toHaveBeenCalledTimes(1);
    expect(emittedChunks(deps)).toStrictEqual([[12, overflowTerminal]]);
  });

  it("不暂挂的两种：已产出内容后溢出、被中止", async () => {
    const produced = hold({
      ...overflowResult,
      blocks: [{ type: "text", text: "半截" }] as never[],
    });
    const producedResult = await streamAndPersist(
      produced,
      12,
      1,
      new AbortController(),
    );
    expect(producedResult.overflowHeld).toBeUndefined();
    expect(produced.appendMessage).toHaveBeenCalledTimes(1);
    expect(produced.appendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ blocks: expect.stringContaining("半截") }),
    );
    expect(emittedChunks(produced)).toStrictEqual([[12, overflowTerminal]]);
    const abort = new AbortController();
    abort.abort();
    const stopped = hold(overflowResult);
    const stoppedResult = await streamAndPersist(stopped, 12, 1, abort);
    expect(stoppedResult.overflowHeld).toBeUndefined();
    // 带错误码的中止轮照既有规则落行、推终态 error
    expect(stopped.appendMessage).toHaveBeenCalledTimes(1);
    expect(emittedChunks(stopped)).toStrictEqual([[12, overflowTerminal]]);
  });

  it("只有 usage 块也算首步溢出", async () => {
    const usageOnly = hold({
      ...overflowResult,
      blocks: [{ type: "usage", input: 11, output: 0 }] as never[],
    });
    const result = await streamAndPersist(
      usageOnly,
      12,
      1,
      new AbortController(),
    );
    expect(result.overflowHeld).toBeDefined();
    expect(usageOnly.appendMessage).not.toHaveBeenCalled();
    expect(emittedChunks(usageOnly)).toEqual([]);
  });

  it("暂挂轮的其余收尾与普通错误轮相同：onStreamEnd、作废审批、删 thread、转录 turn_end 各一次", async () => {
    const transcript = record();
    const deps = hold(overflowResult, transcript);
    // deleteChatThread 是模块级 spy（调用记录跨用例累计）：按本用例的增量断言
    const deletedBefore = vi.mocked(deleteChatThread).mock.calls.length;
    await streamAndPersist(deps, 12, 1, new AbortController());
    expect(deps.onStreamEnd).toHaveBeenCalledWith(12);
    expect(deps.voidApprovals).toHaveBeenCalledWith(12);
    expect(transcript.turnStart).toHaveBeenCalledTimes(1);
    expect(transcript.turnEnd).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deleteChatThread).mock.calls.length - deletedBefore).toBe(
      1,
    );
  });
});
