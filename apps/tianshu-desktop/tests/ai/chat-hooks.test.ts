/**
 * ChatService × 回合级 hook（HK 批，spec §5.1 / §5.8 / §11 + 修复轮 R57–R62）：
 * UserPromptSubmit 拦截不落库 + HOOK_PROMPT_BLOCKED（评估在自动压缩与模型切换
 * 之前、随「停止」收割）；上下文并入 requestSystem（续跑轮沿用——R57）；
 * SessionStart 与常驻上下文；压缩轮 PreCompact / noteCompact / 不评估 Stop；
 * Stop 评估由编排器在 finish 之前回调（R59）、续跑与 8 次上限、合成 user 轮、
 * 续跑轮不沿用 resume（R2）、槽位守卫、abortTurnByHook 先中止后通知。
 * 编排器与门面以模块桩替身——这里只验接缝，hook 语义在
 * tests/ai/hooks/hook-service.test.ts，编排器真身在 chat-stream-transcript。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    deleteMany: vi.fn(async () => ({ count: 0 })),
    update: vi.fn(),
    create: vi.fn(),
  },
  workspace: { findFirst: vi.fn(), findUnique: vi.fn() },
  assistant: { findFirst: vi.fn() },
  // 压缩轮前置段经 summary 视图装配读模型 / 服务商行（findUnique）
  provider: { findFirst: vi.fn(), findUnique: vi.fn() },
  model: { findFirst: vi.fn(), findUnique: vi.fn() },
  skill: { findMany: vi.fn(async () => []) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
const chatTap = vi.hoisted(() => ({ emitChatChunk: vi.fn() }));
vi.mock("../../electron/domains/face/chat-tap", () => chatTap);

/** 转录门面替身：压缩留痕面（recordCompact / 回滚对账 sync）是可断言的 spy */
const fakeTranscripts = vi.hoisted(() => ({
  recordCompact: vi.fn(async () => undefined),
  sync: vi.fn(async () => null),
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
    recordCompact: fakeTranscripts.recordCompact,
    sync: fakeTranscripts.sync,
  }),
}));

/** 编排器交回的回合结局（CH2）——压缩轮验收的输入 */
type TurnOutcome = {
  savedMessageId?: number;
  blocks: Array<{ type: string; text?: string }>;
  errorCode?: string;
  errorMessage?: string;
  aborted: boolean;
};

interface TurnCall {
  requestSystem: string | undefined;
  turnKind: string;
  resume?: { threadId: string; turnKey: string };
  abort: AbortController;
  assembleContext: (
    sessionId: number,
    userId: number,
    overrides: unknown,
  ) => Promise<{ history: unknown[] }>;
  evaluateStop?: () => Promise<void>;
}
const orchestrator = vi.hoisted(() => ({
  calls: [] as unknown[],
  script: [] as Array<() => Promise<void>>,
  /** 接下来 N 个回合按错误终态处理（替身不调 evaluateStop——R59 只在
   *  正常完成且未中止的回合评估） */
  errorTurns: 0,
  /** 调 deps.evaluateStop 之前的钩子（槽位守卫用例往 aborts 塞并发流） */
  beforeEvaluate: null as null | (() => void),
  /** onStreamEnd 之后、evaluateStop 之前的钩子（R69：真身此窗口 =
   *  await deleteChatThread 的收尾 I/O——断言中止注册是否仍在位） */
  afterStreamEnd: null as null | (() => void),
  /** evaluateStop 之后、编排器返回之前的钩子（真身此窗口 = emit(finish) →
   *  await transcript.turnEnd 的 I/O 让出点——R59′ 评估后窗口） */
  afterEvaluate: null as null | (() => void),
  /** 推完终态之后编排器异常逃逸（真身不可达：发射之后只剩 void generateTitle
   *  与自吞错的 turnEnd）——服务层 runTurn 的 catch 兜底用；非空即在该回合
   *  emit(finish) 之后抛出 */
  rejectAfterEmit: null as null | Error,
  /** 压缩轮交回的回合结局（真身恒交回；测试可覆写成失败轮） */
  compactOutcome: {
    blocks: [{ type: "text", text: "摘要" }],
    savedMessageId: 5,
    aborted: false,
  } as TurnOutcome,
}));
vi.mock("../../electron/domains/ai/chat/chat-stream-orchestrator", () => ({
  // R59 形态替身：收尾序列 = 脚本步 → onStreamEnd →（未中止且非错误轮）
  // evaluateStop（在 finish 之前）→ 推终态 finish（经服务层的发射口——将续跑
  // 的轮次在那里按 ST3 扣下，扣下与否由 runTurn 交回 finishHeld）→ 让出一拍
  // （真身的 turnEnd I/O 窗口）→ afterEvaluate 钩子 → 返回（压缩轮交回回合
  // 结局，CH2）。错误轮推终态 error、不评估；中止轮推终态 finish、不评估
  streamAndPersist: async (
    deps: {
      onStreamEnd: (id: number) => void;
      assembleContext: TurnCall["assembleContext"];
      evaluateStop?: () => Promise<void>;
      emit: (id: number, chunk: ChatStreamChunk) => void;
    },
    sessionId: number,
    _userId: number,
    abort: AbortController,
    _sender: unknown,
    _overrides: unknown,
    requestSystem?: string,
    _maxSteps?: number,
    resume?: { threadId: string; turnKey: string },
    turnKind = "send",
  ): Promise<TurnOutcome | undefined> => {
    (orchestrator.calls as TurnCall[]).push({
      requestSystem,
      turnKind,
      resume,
      abort,
      assembleContext: deps.assembleContext,
      evaluateStop: deps.evaluateStop,
    });
    const step = orchestrator.script.shift();
    if (step) {
      await step();
    }
    deps.onStreamEnd(sessionId);
    orchestrator.afterStreamEnd?.();
    const errorTurn = orchestrator.errorTurns > 0;
    if (errorTurn) {
      orchestrator.errorTurns -= 1;
      deps.emit(sessionId, {
        type: "error",
        errorCode: "UNKNOWN",
        message: "boom",
      });
    } else {
      if (deps.evaluateStop && !abort.signal.aborted) {
        orchestrator.beforeEvaluate?.();
        await deps.evaluateStop();
      }
      deps.emit(sessionId, { type: "finish" });
      if (orchestrator.rejectAfterEmit) throw orchestrator.rejectAfterEmit;
      if (deps.evaluateStop && !abort.signal.aborted) {
        // R59′ 真身形态：推完 finish、编排器返回之前还有 turnEnd 的 I/O 让出点
        await new Promise((resolve) => setImmediate(resolve));
        orchestrator.afterEvaluate?.();
      }
    }
    return turnKind === "compact" ? orchestrator.compactOutcome : undefined;
  },
}));

import ChatService from "../../electron/domains/ai/chat/chat.service";
import Log from "../../electron/commons/Log";
import type { CompactionVerdict } from "@tianshu/core";
import type { TurnResult } from "../../electron/domains/ai/chat/chat-stream-orchestrator";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";
import type { ApprovalPendingMeta } from "../../electron/domains/ai/agent/approval";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";

// 编排器替身是模块级单例：记录、脚本与形态开关逐测试清空（vi.clearAllMocks
// 不覆盖普通对象——不清会让后续用例读到先前回合的陈旧记录）；residentContext
// 的持久实现同样复位（mockReturnValue 不随 clearAllMocks 失效）
beforeEach(() => {
  orchestrator.calls.length = 0;
  orchestrator.script.length = 0;
  orchestrator.errorTurns = 0;
  orchestrator.beforeEvaluate = null;
  orchestrator.afterStreamEnd = null;
  orchestrator.afterEvaluate = null;
  orchestrator.rejectAfterEmit = null;
  orchestrator.compactOutcome = {
    blocks: [{ type: "text", text: "摘要" }],
    savedMessageId: 5,
    aborted: false,
  };
  fakeHooks.residentContext.mockReturnValue(undefined);
});

/** 压缩轮结局：验收判定，或前置段判定没有可摘要的内容（skipped） */
type RoundOutcome = CompactionVerdict | { kind: "skipped" };

type Internals = {
  aborts: Map<number, AbortController>;
  assembleContext: () => Promise<{ history: unknown[] }>;
  probeSendCost(): Promise<unknown>;
  compactRound(
    sessionId: number,
    userId: number,
    sender: undefined,
    abort: AbortController,
    trigger: "manual" | "auto",
  ): Promise<RoundOutcome>;
  streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    sender?: unknown,
    overrides?: unknown,
    requestSystem?: string,
    maxSteps?: number,
    resume?: { threadId: string; turnKey: string },
    turnKind?: string,
  ): Promise<TurnResult | undefined>;
  resolveAgentOptions(
    session: { workspaceId: number },
    sessionId: number,
    modelId: number,
  ): Promise<{
    hooks?: { abortTurn: (reason: string) => void };
  }>;
  /** 审批恢复入口（带 failureTerminal: "caller" 标记的唯一入口——失败终态
   *  归调用方）；findResumableTurn 回 null = 会话没有可恢复轮 → 降级续新流经
   *  send（替身：不探 checkpoint 库） */
  findResumableTurn(session: {
    id: number;
  }): Promise<{ turnKey: string; interruptedAt: string | null } | null>;
  resumeRestoredApproval(
    meta: ApprovalPendingMeta,
    approved: boolean,
  ): Promise<void>;
  releaseAbort(sessionId: number, abort: AbortController): void;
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

/** 主进程发往控制端的「终态与过界」序列：round-end:原因 / finish（编排器替身
 *  推的 finish 经服务层发射口——将续跑的轮次在那里扣下——过界与补推的 finish
 *  由回合包装层发） */
const marks = (): string[] =>
  chatTap.emitChatChunk.mock.calls
    .map(([, chunk]) => chunk as ChatStreamChunk)
    .flatMap((chunk) =>
      chunk.type === "round-end"
        ? [`round-end:${chunk.reason}`]
        : chunk.type === "finish"
          ? ["finish"]
          : [],
    );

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
    expect(chatTap.emitChatChunk).toHaveBeenCalledWith(1, {
      type: "error",
      errorCode: "HOOK_PROMPT_BLOCKED",
      message: "禁止此请求",
    });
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

  it("评估在自动压缩与模型切换之前（R61：被 block 时零副作用）", async () => {
    const probe = vi
      .spyOn(made.internals, "probeSendCost")
      .mockResolvedValue(null);
    fakeHooks.userPromptSubmit.mockResolvedValueOnce({
      blockReason: "禁止此请求",
    });
    await expect(send(made.service, { modelId: 9 })).rejects.toThrow(
      "HOOK_PROMPT_BLOCKED",
    );
    expect(probe).not.toHaveBeenCalled();
    expect(made.sessions.setSessionModel).not.toHaveBeenCalled();
  });

  it("不属本人 / 已归档的会话不评估（可发送性先于 hook）", async () => {
    made.sessions.getSession.mockResolvedValueOnce({
      id: 1,
      assistantId: null,
      compactedUpToId: null,
      userId: 2,
      workspaceId: null,
    });
    await expect(send(made.service)).rejects.toThrow("SESSION_NOT_FOUND");
    made.sessions.getSession.mockResolvedValueOnce({
      id: 1,
      assistantId: null,
      compactedUpToId: null,
      userId: 1,
      workspaceId: null,
      archivedAt: new Date(),
    });
    await expect(send(made.service)).rejects.toThrow("ARCHIVED_SESSION");
    expect(fakeHooks.userPromptSubmit).not.toHaveBeenCalled();
    expect(made.sessions.appendMessage).not.toHaveBeenCalled();
  });

  it("评估期间被「停止」（R60/R61）：不压缩、消息照常落库、回合带已中止信号收尾、SessionStart 不评估", async () => {
    const probe = vi
      .spyOn(made.internals, "probeSendCost")
      .mockResolvedValue(null);
    const promise = send(made.service);
    const controller = made.internals.aborts.get(1);
    expect(controller).toBeInstanceOf(AbortController);
    fakeHooks.userPromptSubmit.mockImplementationOnce(async () => {
      controller?.abort();
      return {};
    });
    await promise;
    expect(probe).not.toHaveBeenCalled();
    expect(made.sessions.appendMessage).toHaveBeenCalledTimes(1);
    expect(calls()).toHaveLength(1);
    expect(calls()[0].abort).toBe(controller);
    expect(calls()[0].abort.signal.aborted).toBe(true);
    expect(fakeHooks.onTurnStart).not.toHaveBeenCalled();
    expect(fakeHooks.stop).not.toHaveBeenCalled();
  });
});

describe("SessionStart 与常驻上下文", () => {
  it("回合起点触发 onTurnStart（带中止信号）；常驻上下文进 requestSystem", async () => {
    vi.clearAllMocks();
    const { service } = makeService();
    fakeHooks.onTurnStart.mockResolvedValueOnce("[hook s] 常驻");
    fakeHooks.residentContext.mockReturnValue("[hook s] 常驻");
    await send(service);
    expect(fakeHooks.onTurnStart).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 1,
        turnKind: "send",
        permissionMode: "default",
      }),
    );
    expect(fakeHooks.onTurnStart.mock.calls[0][0].signal).toBeInstanceOf(
      AbortSignal,
    );
    expect(calls()[0].requestSystem).toBe("[hook s] 常驻");
  });
});

/**
 * 压缩轮夹具：前置段经 summary 视图装配读原始行——模型 / 服务商行与原始行就位
 * （两轮问答：首轮 2 万 CJK 字符超出保留窗口预算——待摘要；末轮短——进窗口，
 * 保留窗口 (2, 4]）
 */
const COMPACTION_ROWS = [
  {
    id: 1,
    role: "user",
    blocks: JSON.stringify([{ type: "text", text: "问".repeat(20000) }]),
    error: null,
  },
  {
    id: 2,
    role: "assistant",
    blocks: JSON.stringify([{ type: "text", text: "答1" }]),
    error: null,
  },
  {
    id: 3,
    role: "user",
    blocks: JSON.stringify([{ type: "text", text: "再问" }]),
    error: null,
  },
  {
    id: 4,
    role: "assistant",
    blocks: JSON.stringify([{ type: "text", text: "答2" }]),
    error: null,
  },
];

/** 压缩轮用例的服务：会话配了模型（前置段装配读得到模型行） */
function makeCompactionService() {
  const made = makeService();
  made.sessions.getEffectiveModelId.mockResolvedValue(5);
  return made;
}

/** 前置段装配读到的模型行（窗口 10000） */
const COMPACTION_MODEL_ROW = {
  id: 5,
  providerId: 1,
  modelId: "m",
  temperature: null,
  topP: null,
  maxTokens: null,
  contextWindow: 10000,
  fallbackModelId: null,
};

/** 前置段装配读到的服务商行（openai-compatible；窗口取模型行的那份） */
const COMPACTION_PROVIDER_ROW = {
  id: 1,
  type: "openai-compatible",
  baseUrl: "http://x",
  apiKey: null,
  extraHeaders: null,
  contextWindow: null,
};

/** 前置段装配读通道就位：模型 / 服务商行 + 原始行（COMPACTION_ROWS） */
const seedCompactionAssembly = () => {
  prismaStub.model.findUnique.mockResolvedValue(COMPACTION_MODEL_ROW);
  prismaStub.provider.findUnique.mockResolvedValue(COMPACTION_PROVIDER_ROW);
  prismaStub.message.findMany.mockResolvedValue(COMPACTION_ROWS);
};

/** 读通道复位（module 级替身不随 clearAllMocks 复位实现） */
const resetCompactionAssembly = () => {
  prismaStub.model.findUnique.mockReset();
  prismaStub.provider.findUnique.mockReset();
  prismaStub.message.findMany.mockReset();
  prismaStub.message.findMany.mockImplementation(async () => []);
};

describe("压缩轮", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedCompactionAssembly();
  });

  afterEach(resetCompactionAssembly);

  it("没有可摘要的内容：返回 skipped——不触发 PreCompact、不落指令行、不跑摘要轮", async () => {
    // 只剩末轮（全部进得了保留窗口）：不压
    prismaStub.message.findMany.mockResolvedValue(COMPACTION_ROWS.slice(2));
    const { internals, sessions } = makeCompactionService();
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    await expect(
      internals.compactRound(1, 1, undefined, abort, "manual"),
    ).resolves.toEqual({ kind: "skipped" });
    expect(fakeHooks.preCompact).not.toHaveBeenCalled();
    expect(sessions.appendMessage).not.toHaveBeenCalled();
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(calls()).toHaveLength(0);
    expect(prismaStub.message.deleteMany).not.toHaveBeenCalled();
    expect(internals.aborts.get(1)).toBe(abort);
  });

  it("PreCompact 先于摘要轮；成功才回填与 noteCompact；不再清态", async () => {
    const { internals, sessions } = makeCompactionService();
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    // R4：摘要轮返回之后、结算之前重注册中止槽位——回填的 I/O 期间注册在场
    const registeredOnCommit: unknown[] = [];
    sessions.updateSummary.mockImplementation(async () => {
      registeredOnCommit.push(internals.aborts.get(1));
    });
    await expect(
      internals.compactRound(1, 1, undefined, abort, "manual"),
    ).resolves.toEqual({ kind: "success", summaryText: "摘要" });
    expect(fakeHooks.preCompact).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 1, trigger: "manual" }),
    );
    expect(fakeHooks.preCompact.mock.calls[0][0].signal).toBe(abort.signal);
    // 一次回填（摘要 = 本轮正文、压缩点 = 本轮 assistant 行 id、保留窗口
    // (2, 4] = 末轮），从不清态
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要", 5, { fromId: 2, toId: 4 }],
    ]);
    expect(registeredOnCommit).toEqual([abort]);
    // CH8：一次成功压缩只有一条 compact_boundary（trigger manual）、不再有 clear；
    // noteCompact 只在成功回填之后
    expect(fakeTranscripts.recordCompact.mock.calls).toEqual([[1, "manual"]]);
    expect(fakeHooks.noteCompact).toHaveBeenCalledWith(1);
    expect(fakeHooks.preCompact.mock.invocationCallOrder[0]).toBeLessThan(
      sessions.appendMessage.mock.invocationCallOrder[0],
    );
    expect(sessions.updateSummary.mock.invocationCallOrder[0]).toBeLessThan(
      fakeHooks.noteCompact.mock.invocationCallOrder[0],
    );
    expect(calls()[0].turnKind).toBe("compact");
    expect(calls()[0].evaluateStop).toBeUndefined();
    expect(fakeHooks.onTurnStart).not.toHaveBeenCalled();
    expect(fakeHooks.stop).not.toHaveBeenCalled();
  });

  it("摘要轮失败：不回填、不 noteCompact、删掉指令行", async () => {
    const { internals, sessions } = makeCompactionService();
    orchestrator.compactOutcome = {
      blocks: [],
      errorCode: "UPSTREAM_ERROR",
      errorMessage: "x",
      aborted: false,
    };
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    // R4：失败同样先重注册再回滚——删行的 I/O 期间注册在场
    const registeredOnRollback: unknown[] = [];
    prismaStub.message.deleteMany.mockImplementation(async () => {
      registeredOnRollback.push(internals.aborts.get(1));
      return { count: 0 };
    });
    await expect(
      internals.compactRound(1, 1, undefined, abort, "manual"),
    ).resolves.toEqual({ kind: "failure", reason: "modelError", detail: "x" });
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(fakeHooks.noteCompact).not.toHaveBeenCalled();
    expect(fakeTranscripts.recordCompact).not.toHaveBeenCalled();
    // 指令行（替身库返回 id 2）起的全部行删掉，转录按既有对账落墓碑
    expect(prismaStub.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 2 } },
    });
    expect(registeredOnRollback).toEqual([abort]);
    expect(fakeTranscripts.sync).toHaveBeenCalledWith(1);
  });

  it("摘要轮被停止：重注册后回滚、不回填；槽位仍归调用方清理", async () => {
    const { internals, sessions } = makeCompactionService();
    orchestrator.compactOutcome = {
      blocks: [{ type: "text", text: "半截" }],
      savedMessageId: 5,
      aborted: true,
    };
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    await expect(
      internals.compactRound(1, 1, undefined, abort, "manual"),
    ).resolves.toEqual({ kind: "aborted" });
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(fakeHooks.noteCompact).not.toHaveBeenCalled();
    expect(prismaStub.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 2 } },
    });
    expect(internals.aborts.get(1)).toBe(abort);
  });

  it("摘要轮被截断：判 truncated、提示原因、本轮落的行回滚、不回填", async () => {
    const { internals, service, sessions } = makeCompactionService();
    orchestrator.compactOutcome = {
      blocks: [{ type: "text", text: "半截", truncated: true }],
      savedMessageId: 5,
      aborted: false,
    };
    // 手动压缩的完整链路：compact() 校验 → 压缩轮 → 结算（失败经 notice 提示）
    await expect(service.compact(1, 1)).resolves.toBeUndefined();
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(prismaStub.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 2 } },
    });
    expect(chatTap.emitChatChunk).toHaveBeenCalledWith(1, {
      type: "notice",
      code: "COMPACT_FAILED",
      level: "error",
      reason: "truncated",
    });
    // 槽位最终清理归 compact()
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("压缩态写入后的留痕与通知抛错：不回滚、仍判成功（改判范围只有写 summary 这一步）", async () => {
    const { internals, sessions } = makeCompactionService();
    fakeTranscripts.recordCompact.mockImplementationOnce(() => {
      throw new Error("转录留痕炸");
    });
    fakeHooks.noteCompact.mockImplementationOnce(() => {
      throw new Error("hook 通知炸");
    });
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    await expect(
      internals.compactRound(1, 1, undefined, abort, "manual"),
    ).resolves.toEqual({ kind: "success", summaryText: "摘要" });
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要", 5, { fromId: 2, toId: 4 }],
    ]);
    expect(fakeHooks.noteCompact).toHaveBeenCalledWith(1);
    expect(prismaStub.message.deleteMany).not.toHaveBeenCalled();
  });

  it("槽位被并发流接管：摘要轮返回后不覆盖，调用方收尾只释放本流注册", async () => {
    const { internals, sessions } = makeCompactionService();
    const foreign = new AbortController();
    // 摘要轮期间（编排器收尾之前）并发流接管槽位
    orchestrator.script.push(() => {
      internals.aborts.set(1, foreign);
    });
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    await internals.compactRound(1, 1, undefined, abort, "manual");
    // 编排器收尾的释放与本流的重注册都不动别人的注册；结算照常
    expect(internals.aborts.get(1)).toBe(foreign);
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要", 5, { fromId: 2, toId: 4 }],
    ]);
    // 调用方收尾（compact() 的 finally）只释放本流注册
    internals.releaseAbort(1, abort);
    expect(internals.aborts.get(1)).toBe(foreign);
  });
});

describe("Stop（评估由编排器在 finish 之前回调——R59）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("首轮收敛：stop 返回 null → 只跑一轮、注册表干净", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValue(null);
    await send(service);
    expect(calls()).toHaveLength(1);
    expect(fakeHooks.stop).toHaveBeenCalledTimes(1);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("续跑一轮后收敛：stopHook 轮以合成 user 轮交付指令、常驻上下文照带、stop_hook_active 置真、首轮不带合成轮、注册表干净", async () => {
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
    const first = await turns[0].assembleContext(1, 1, undefined);
    expect(first.history).toHaveLength(1);
    const continued = await turns[1].assembleContext(1, 1, undefined);
    expect(continued.history).toHaveLength(2);
    expect(continued.history[1]).toEqual({
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "继续：还有测试没跑" }]),
    });
    expect(turns[1].requestSystem).toBe("常驻");
    expect(internals.aborts.has(1)).toBe(false);
    // ST3：两轮之间发一次过界；首轮的 finish 由发射口扣下，续跑轮末尾恰一个 finish
    expect(marks()).toEqual(["round-end:continuation", "finish"]);
  });

  it("上限：每回合最多续跑 8 次，第 9 次评估照跑但以 systemMessage 告知、注册表干净", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValue({ continuation: "再来" });
    await send(service);
    expect(calls()).toHaveLength(9);
    expect(fakeHooks.stop).toHaveBeenCalledTimes(9);
    expect(fakeHooks.systemMessage).toHaveBeenCalledWith("LIMIT", 1);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("中止轮不评估 Stop；评估窗口内中止注册在位且评估后释放；无新输出时 before 基准透传", async () => {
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

  it("错误终态轮不评估（R59：编排器只在 finish 之前回调）", async () => {
    const { service, internals } = makeService();
    orchestrator.errorTurns = 1;
    await send(service);
    expect(calls()).toHaveLength(1);
    expect(fakeHooks.stop).not.toHaveBeenCalled();
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("resume 轮续跑不沿用恢复参数（R2）：续跑轮 resume 为 undefined", async () => {
    const { internals } = makeService();
    const abort = new AbortController();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续" })
      .mockResolvedValueOnce(null);
    await internals.streamAndPersist(
      1,
      1,
      abort,
      undefined,
      undefined,
      undefined,
      undefined,
      { threadId: "chat-1-turn-t", turnKey: "t" },
      "resume",
    );
    const turns = calls();
    expect(turns.map((turn) => turn.turnKind)).toEqual(["resume", "stopHook"]);
    expect(turns[0].resume).toEqual({
      threadId: "chat-1-turn-t",
      turnKey: "t",
    });
    expect(turns[1].resume).toBeUndefined();
  });

  it("续跑轮沿用请求级上下文（R57）：首轮 systemContext 进续跑轮", async () => {
    const { service } = makeService();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续" })
      .mockResolvedValueOnce(null);
    await send(service, { systemContext: "图规则" });
    expect(calls()).toHaveLength(2);
    expect(calls()[1].requestSystem).toContain("图规则");
  });

  it("槽位被并发流接管则放弃评估（不覆盖、不误删）——接管前本流注册仍在位（R69），接管 = 并发流覆盖槽位", async () => {
    const { service, internals } = makeService();
    const foreign = new AbortController();
    orchestrator.beforeEvaluate = () => {
      // 评估 Stop 的轮次：注册从回合收尾一直保留到评估（onStreamEnd 不释放）
      expect(internals.aborts.get(1)).toBe(calls()[0].abort);
      // 收尾的真实 I/O 窗口里并发流接管槽位（覆盖了本流的注册）
      internals.aborts.set(1, foreign);
    };
    await send(service);
    expect(calls()).toHaveLength(1);
    expect(fakeHooks.stop).not.toHaveBeenCalled();
    // 不覆盖并发流的注册、包装层收尾不误删
    expect(internals.aborts.get(1)).toBe(foreign);
  });

  it("评估 Stop 的轮次与压缩轮：onStreamEnd 之后注册仍在位；信号已中止的非压缩轮在 onStreamEnd 释放", async () => {
    // 本用例自足：stop 替身复位为缺省（不续跑）——先前用例的持久实现不残留
    fakeHooks.stop.mockReset();
    fakeHooks.stop.mockResolvedValue(null);

    /** 跑一段流，取 onStreamEnd 之后立刻的中止槽位（未取样 = 钩子没被调到）；
     *  make 缺省普通服务，压缩轮那段换配了模型的（前置段要装配） */
    const slotAfterStreamEnd = async (
      run: (service: ChatService, internals: Internals) => Promise<void>,
      make: () => { service: ChatService; internals: Internals } = makeService,
    ): Promise<unknown> => {
      const { service, internals } = make();
      let seen: unknown = "未取样";
      orchestrator.afterStreamEnd = () => {
        seen = internals.aborts.get(1);
      };
      await run(service, internals);
      return seen;
    };

    // 评估 Stop 的轮次：编排器收尾的真实 I/O（deleteChatThread）期间「停止」须可达
    expect(
      await slotAfterStreamEnd(async (service) => {
        await send(service);
      }),
    ).toBeInstanceOf(AbortController);
    expect(fakeHooks.stop).toHaveBeenCalledTimes(1);

    // 压缩轮同样不释放：编排器收尾之后还有转录 turnEnd 等真实 I/O，摘要轮
    // 返回后才是结算（回滚删行）——槽位从头到尾由本流持有，窗口里并发流
    // 进不来（修复前压缩轮在 onStreamEnd 释放，此刻是 undefined）
    orchestrator.calls.length = 0;
    const compactAbort = new AbortController();
    seedCompactionAssembly();
    try {
      expect(
        await slotAfterStreamEnd(async (_service, internals) => {
          internals.aborts.set(1, compactAbort);
          await internals.compactRound(1, 1, undefined, compactAbort, "manual");
        }, makeCompactionService),
      ).toBe(compactAbort);
    } finally {
      resetCompactionAssembly();
    }
    expect(calls()[0].turnKind).toBe("compact");

    // 信号已中止的轮次不评估（编排器不再回调）：注册照常在 onStreamEnd 释放
    orchestrator.calls.length = 0;
    expect(
      await slotAfterStreamEnd(async (service, internals) => {
        orchestrator.script.push(async () => {
          internals.aborts.get(1)?.abort();
        });
        await send(service);
      }),
    ).toBeUndefined();
  });

  it("续跑意图已登记后、评估后窗口内被停止（R59′）：不续跑、注册释放", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续" });
    const promise = send(service);
    const controller = internals.aborts.get(1);
    orchestrator.afterEvaluate = () => controller?.abort();
    await promise;
    expect(calls()).toHaveLength(1);
    expect(internals.aborts.has(1)).toBe(false);
    // ST3：收尾窗口里被停止的那一轮 finish 照发（编排器按续跑扣下的由包装层
    // 补推）、没有过界——终态恰一个
    expect(marks()).toEqual(["finish"]);
  });

  it("续跑轮起跑前（lastAssistantId 等待期）被停止（R59′）：不起第二轮、注册释放", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续" });
    const promise = send(service);
    const controller = internals.aborts.get(1);
    fakeHooks.lastAssistantId
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => {
        controller?.abort();
        return null;
      });
    await promise;
    expect(calls()).toHaveLength(1);
    expect(internals.aborts.has(1)).toBe(false);
    // ST4 (a)：过界之后、续跑轮起跑前被停止——补推一个 finish 收场
    expect(marks()).toEqual(["round-end:continuation", "finish"]);
  });

  /** 主进程发出的终态与过界 chunk 原样（按发生序；终审修复波 A 的兜底用例看
   *  error 的 quiet 标记，marks() 只列 round-end / finish） */
  const terminalsOf = () =>
    chatTap.emitChatChunk.mock.calls
      .map(([, chunk]) => chunk as ChatStreamChunk)
      .filter((chunk) => ["finish", "error", "round-end"].includes(chunk.type));

  it("扣下 finish 之后编排器异常逃逸（生产不可达）：兜底补推带 quiet 的终态 error——不兜底就是零终态", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续" });
    orchestrator.rejectAfterEmit = new Error("boom");
    await expect(send(service)).rejects.toThrow("boom");
    // 这一轮的 finish 已按续跑扣下、还没过界（包装层的补推只对已过界的流动手）
    // ——被扣的终态由 runTurn 的 catch 兜底，控制端收到的终态恰一个
    expect(terminalsOf()).toEqual([
      { type: "error", errorCode: "UNKNOWN", message: "boom", quiet: true },
    ]);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("对照：已过界的续跑轮扣下 finish 之后编排器异常逃逸——兜底终态与过界补推不重叠，仍恰一个", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续" })
      .mockResolvedValueOnce({ continuation: "再继续" });
    // 首轮正常收尾（finish 扣下、过界）；续跑轮推完 finish 之后异常逃逸
    orchestrator.afterEvaluate = () => {
      orchestrator.rejectAfterEmit = new Error("boom");
    };
    await expect(send(service)).rejects.toThrow("boom");
    expect(terminalsOf()).toEqual([
      { type: "round-end", reason: "continuation" },
      { type: "error", errorCode: "UNKNOWN", message: "boom", quiet: true },
    ]);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("带调用方标记的入口（审批恢复，failureTerminal: caller）扣下 finish 之后编排器异常逃逸：兜底不补推——终态只有调用方的 APPROVAL_RESUME_FAILED，没有 quiet error", async () => {
    const { internals } = makeService();
    // 经生产调用方走到带标记的 send：审批恢复入口发现会话没有可恢复轮 →
    // 降级续新流（entry = { failureTerminal: "caller" }）；流失败时它必发自己的
    // 终态 error（APPROVAL_RESUME_FAILED 是这条入口唯一的失败提示）
    vi.spyOn(internals, "findResumableTurn").mockResolvedValue(null);
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续" });
    orchestrator.rejectAfterEmit = new Error("boom");
    // 审批恢复入口的失败面必经一条 warn（「审批恢复续跑失败」）：用例内静音，
    // 不往测试输出里添噪音（finally 还原——本文件的 beforeEach 只 clear 不 restore）
    const warn = vi.spyOn(Log, "warn").mockImplementation(() => {});
    try {
      await internals.resumeRestoredApproval(
        {
          toolCallId: "r-1",
          sessionId: 1,
          userId: null,
          toolName: "bash",
          argSummary: "bash → git push",
          messageId: null,
          argsDigest: null,
        },
        true,
      );
    } finally {
      warn.mockRestore();
    }
    // 此前是 [error(quiet):UNKNOWN, error:APPROVAL_RESUME_FAILED]——两个终态：
    // 兜底（closeHeldTurn）不看调用方标记。现在带标记时不发，终态恰一个、
    // 归调用方（过界之后抛错逃逸的补推早就这么判，见 closeCrossedSend）
    expect(terminalsOf()).toEqual([
      { type: "error", errorCode: "APPROVAL_RESUME_FAILED", message: "boom" },
    ]);
    expect(
      terminalsOf().filter((chunk) => chunk.type === "error" && chunk.quiet),
    ).toEqual([]);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("注入的 abortTurn 闭包先中止后通知（H.2）：continue:false 的中止不被观测面吞掉", async () => {
    const { internals } = makeService();
    await internals.resolveAgentOptions({ workspaceId: 3 }, 1, 9);
    // 真实包装层闭包在 toolHooksFor 的入参里（端口替身本身不带包装）
    const abortTurn = fakeHooks.toolHooksFor.mock.calls[0][0].abortTurn as (
      r: string,
    ) => void;
    const order: string[] = [];
    const controller = new AbortController();
    internals.aborts.set(1, controller);
    const realAbort = controller.abort.bind(controller);
    controller.abort = () => {
      order.push("abort");
      realAbort();
    };
    fakeHooks.systemMessage.mockImplementation(() => order.push("message"));
    abortTurn("本轮到此为止");
    expect(order).toEqual(["abort", "message"]);
    expect(controller.signal.aborted).toBe(true);
    expect(fakeHooks.systemMessage).toHaveBeenCalledWith("本轮到此为止", 1);
  });
});

describe("装配", () => {
  it("resolveAgentOptions 注入 hooks 端口（唯一装配点）；未绑定目录 cwd=null", async () => {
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

  it("已绑定目录：cwd 为规范化后的绑定目录", async () => {
    vi.clearAllMocks();
    const { service, sessions } = makeService();
    sessions.getWorkspace.mockResolvedValueOnce({
      id: 3,
      directoryPath: "/tmp/ws-x/",
    });
    await (service as unknown as Internals).resolveAgentOptions(
      { workspaceId: 3 },
      1,
      9,
    );
    expect(fakeHooks.toolHooksFor).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: "/tmp/ws-x" }),
    );
  });

  it("full 档会话：permissionMode=full", async () => {
    vi.clearAllMocks();
    const { service } = makeService();
    await service.setAccessMode(1, "full", 1);
    await (service as unknown as Internals).resolveAgentOptions(
      { workspaceId: 3 },
      1,
      9,
    );
    expect(fakeHooks.toolHooksFor).toHaveBeenCalledWith(
      expect.objectContaining({ permissionMode: "full" }),
    );
  });
});
