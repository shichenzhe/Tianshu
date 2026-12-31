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
  /** A1 批 Task 5：审批挂起行内存表（ApprovalCoordinator 的 prisma 适配消费）
   *  ——审批恢复入口的用例经真协调器走到 resumeRestoredApproval */
  approvalPendingRows: [] as Array<{
    toolCallId: string;
    sessionId: number;
    userId: number | null;
    toolName: string;
    argSummary: string;
    messageId: number | null;
  }>,
  approvalPendingDeleteMany: vi.fn(
    async (args?: { where?: { toolCallId?: string } }) => {
      const id = args?.where?.toolCallId;
      prismaStub.approvalPendingRows = prismaStub.approvalPendingRows.filter(
        (row) => row.toolCallId !== id,
      );
      return { count: 1 };
    },
  ),
  approvalPendingFindMany: vi.fn(async () => prismaStub.approvalPendingRows),
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    ...prismaStub,
    approvalPending: {
      create: async () => undefined,
      deleteMany: (args?: { where?: { toolCallId?: string } }) =>
        prismaStub.approvalPendingDeleteMany(args),
      findMany: () => prismaStub.approvalPendingFindMany(),
    },
  },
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
    // 重新生成入口：删尾留痕（regenerate / editAndResend 走 truncateAfterAndStream）
    recordTruncate: async () => undefined,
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
  /** chatThreadLastCheckpointAt 的覆写（null = 走真身）：审批恢复经 resumeTurn
   *  续跑要求目标 thread 有在场 checkpoint，用例不必真写 checkpoints.db */
  lastCheckpointAt: null as null | (() => string | null),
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
      chatThreadLastCheckpointAt: async (threadId: string) =>
        turnEndIo.lastCheckpointAt
          ? turnEndIo.lastCheckpointAt()
          : actual.chatThreadLastCheckpointAt(threadId),
    };
  },
);

import ChatService from "../../electron/domains/ai/chat/chat.service";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";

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
  // 发送前自动压缩的前置段（summary 视图装配）读这两项：没有可摘要的行 →
  // 计划为 nothing → 压缩轮提前收场（skipped），过界照发
  compactionRows: [],
  baseSystem: "sys",
};

type Internals = {
  aborts: Map<number, AbortController>;
  assembleContext: () => Promise<unknown>;
  collectToolDefinitions: (...args: unknown[]) => unknown[];
  findResumableTurn: (session: { id: number }) => Promise<{
    turnKey: string;
    interruptedAt: string | null;
  } | null>;
  resumeRestoredApproval: (
    meta: { sessionId: number },
    approved: boolean,
  ) => Promise<void>;
  compactionPolicy: {
    decide(sessionId: number, probe: unknown): { action: string };
  };
};

type SessionMembers = Record<string, ReturnType<typeof vi.fn>>;

/** 会话仓储替身的成员清单（每个 service 一份独立 mock）——本文件流真正用到的
 *  成员；未知成员即抛错见 makeSessionRepo */
function sessionMembers(): SessionMembers {
  return {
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
}

/** 会话仓储替身（显式成员清单）——本文件流真正用到的成员；未知成员即抛错：
 *  不再以 Proxy 兜底任意成员（一律返回 null 的静默替身会掩盖接线断点） */
function makeSessionRepo(
  sessions: SessionMembers = sessionMembers(),
): SessionRepository {
  return new Proxy(sessions, {
    get: (target, key) => {
      if (typeof key === "string" && !(key in target)) {
        throw new Error(`sessions 替身缺少成员：${key}`);
      }
      return Reflect.get(target, key);
    },
  }) as unknown as SessionRepository;
}

function makeService(): {
  service: ChatService;
  internals: Internals;
  sessions: SessionMembers;
} {
  const sessions = sessionMembers();
  const service = new ChatService(makeSessionRepo(sessions));
  const internals = service as unknown as Internals;
  vi.spyOn(internals, "assembleContext").mockResolvedValue(ctx);
  vi.spyOn(internals, "collectToolDefinitions").mockReturnValue([]);
  return { service, internals, sessions };
}

const send = (service: ChatService) =>
  service.send({ sessionId: 1, content: "hi" } as never, 1);

/** 主进程发往控制端的「终态与过界」序列（按发生序；被控面 tap 捕获）：
 *  round-end:原因 / finish / error[(quiet)]:码——增量与其它类型不出现。
 *  给 sessionId 时只看那个会话（多会话并发用例） */
const marks = (sessionId?: number): string[] =>
  chatTap.emitChatChunk.mock.calls
    .filter(([id]) => sessionId === undefined || id === sessionId)
    .map(([, chunk]) => chunk as ChatStreamChunk)
    .flatMap((chunk) => {
      if (chunk.type === "round-end") {
        return [`round-end:${chunk.reason}`];
      }
      if (chunk.type === "finish") return ["finish"];
      return chunk.type === "error"
        ? [`error${chunk.quiet ? "(quiet)" : ""}:${chunk.errorCode}`]
        : [];
    });

beforeEach(() => {
  vi.clearAllMocks();
  // 用例里改写过的替身显复位（clearAllMocks 不还原实现——mockResolvedValue 的
  // 持久实现会跨用例存留）：先清 once 队列与实现，再设回缺省，每个用例自足
  fakeHooks.stop.mockReset();
  fakeHooks.stop.mockResolvedValue(null);
  fakeHooks.residentContext.mockReturnValue(undefined);
  tr.onTurnEnd = null;
  tr.turnStarts = 0;
  tr.turnEnds = 0;
  turnEndIo.onDeleteThread = null;
  turnEndIo.lastCheckpointAt = null;
  prismaStub.approvalPendingRows = [];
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
    // ST3：评估后的收尾窗口里被「停止」的那一轮 finish 照发、没有 round-end
    // （编排器按续跑扣下的 finish 由回合包装层补推）——终态恰一个
    expect(marks()).toEqual(["finish"]);
    // 泄漏的后果是再次 send 永远 CONCURRENT_REQUEST——修复后必须可再发送
    fakeHooks.stop.mockResolvedValue(null);
    await expect(send(service)).resolves.toBeUndefined();
  });

  it("评估要求续跑、而终态发射时信号已中止：这一轮的 finish 照发一次，不补推、不发 round-end——终态恰一个", async () => {
    const { service, internals } = makeService();
    const promise = send(service);
    const controller = internals.aborts.get(1);
    // 续跑指令到 onContinue 的入参处才被读出来：读取那一刻置位中止信号——
    // 评估已登记续跑意图（continuation 有值），而编排器推终态时信号已中止：
    // 发射口不扣这条 finish（照发），回合包装层按 finishHeld 为假不补推
    fakeHooks.stop.mockImplementationOnce(async () => ({
      get continuation() {
        controller?.abort();
        return "继续";
      },
    }));
    await promise;
    expect(marks()).toEqual(["finish"]);
    expect(tr.turnEnds).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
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

describe("一次发送一次终态（ST）：Stop 续跑与过界兜底（ChatService × 编排器真身）", () => {
  it("Stop 续跑：首轮不发 finish、发 round-end(continuation)；续跑轮末尾恰一个 finish", async () => {
    const { service } = makeService();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续" })
      .mockResolvedValueOnce(null);
    await send(service);
    expect(tr.turnEnds).toBe(2);
    expect(marks()).toEqual(["round-end:continuation", "finish"]);
  });

  it("regenerate 走到 Stop 续跑时同样——首轮无 finish、有 round-end(continuation)、末轮一个 finish", async () => {
    const { service } = makeService();
    fakeHooks.stop
      .mockResolvedValueOnce({ continuation: "继续" })
      .mockResolvedValueOnce(null);
    // 库里一轮问答：重新生成最后一条 assistant 行（删尾后重跑）
    prismaStub.message.findMany.mockResolvedValueOnce([
      { id: 1, sessionId: 1, role: "user", blocks: "[]", error: null },
      { id: 2, sessionId: 1, role: "assistant", blocks: "[]", error: null },
    ]);
    await expect(service.regenerate(1, 1)).resolves.toBeUndefined();
    expect(tr.turnEnds).toBe(2);
    expect(marks()).toEqual(["round-end:continuation", "finish"]);
  });

  it("评估不续跑：finish 照发，没有 round-end", async () => {
    const { service } = makeService();
    fakeHooks.stop.mockResolvedValue(null);
    await send(service);
    expect(marks()).toEqual(["finish"]);
  });

  it("过界之后、续跑轮起跑前被停止：补推 finish——控制端收到的终态恰一个", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续" });
    const promise = send(service);
    const controller = internals.aborts.get(1);
    // 第二次 lastAssistantId = 续跑轮起跑前的等待期：此刻按「停止」
    fakeHooks.lastAssistantId
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => {
        controller?.abort();
        return null;
      });
    await promise;
    // 首轮的 finish 已按续跑扣下、过界已发：包装层不空跑续跑轮，补推 finish 收场
    expect(marks()).toEqual(["round-end:continuation", "finish"]);
    expect(tr.turnEnds).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("过界之后续跑轮预检抛错：补推 quiet 的 error 终态后上抛——终态恰一个", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockImplementationOnce(async () => {
      // 续跑已定：续跑轮的起点才读常驻上下文（send 轮的探测早已读过）——
      // 那一刻让装配抛错 = 续跑轮的预检段逃逸
      fakeHooks.residentContext.mockImplementation(() => {
        internals.assembleContext.mockRejectedValue(new Error("NO_MODEL"));
        return undefined;
      });
      return { continuation: "继续" };
    });
    await expect(send(service)).rejects.toThrow("NO_MODEL");
    expect(marks()).toEqual(["round-end:continuation", "error(quiet):UNKNOWN"]);
    const last = chatTap.emitChatChunk.mock.calls.at(
      -1,
    )?.[1] as ChatStreamChunk;
    expect(last).toMatchObject({ message: "NO_MODEL", quiet: true });
    expect(tr.turnEnds).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
  });
});

/**
 * 审批恢复入口过界后抛错（终审修复波 A，Ruling P-8）：这条入口在流失败时必发
 * 自己的终态 error（APPROVAL_RESUME_FAILED——它唯一的失败提示），所以带
 * { failureTerminal: "caller" } 的流过界之后抛错，回合包装层 / send() 的 catch
 * 不再替它补推静默的终态——此前过界后抛错会连发两个终态（quiet 的 error +
 * APPROVAL_RESUME_FAILED），违反 ST1。过界之后被停止的补推 finish 不受影响
 * （ST4 a），不带标记的入口不变（ST4 b），标记按流隔离（WeakSet 按控制器）。
 * 装配走生产路径：真协调器扫行恢复 → respondApproval → onRestoredDecision →
 * 服务的私有 resumeRestoredApproval（fire-and-forget，用透传 spy 拿到那条 promise）
 */
describe("审批恢复入口过界后抛错：失败终态归调用方，包装层不补推（Ruling P-8）", () => {
  /** 恢复行（会话维度由 sessionId 给） */
  const restoredRow = (sessionId: number) => ({
    toolCallId: `r-${sessionId}`,
    sessionId,
    userId: null,
    toolName: "bash",
    argSummary: "bash → git push",
    messageId: null,
  });

  /** 经真协调器走到 resumeRestoredApproval：扫行恢复 → 决议 → onRestoredDecision
   *  （决议同步触发：respondApproval 返回时透传 spy 已被调用，取它交回的
   *  promise）。afterDecide 在决议之后、任何微任务之前同步执行（续跑流起跑前
   *  要摆好的替身放这里） */
  const decideRestored = async (
    service: ChatService,
    internals: Internals,
    afterDecide?: () => void | Promise<void>,
    sessionId = 1,
  ) => {
    prismaStub.approvalPendingRows = [restoredRow(sessionId)];
    await service.restorePendingApprovals();
    const resumed = vi.spyOn(internals, "resumeRestoredApproval");
    expect(service.respondApproval(`r-${sessionId}`, true)).toBe(true);
    expect(resumed).toHaveBeenCalledTimes(1);
    // 同步调用（微任务之前替身已摆好），再等它（异步形态里可以有断言与放行）
    const after = afterDecide?.();
    await after;
    await resumed.mock.results[0].value;
  };

  /** 会话有可恢复轮：审批恢复先试 resumeTurn（thread 有在场 checkpoint） */
  const useResumableTurn = (internals: Internals) => {
    vi.spyOn(internals, "findResumableTurn").mockResolvedValue({
      turnKey: "turn-1",
      interruptedAt: null,
    });
    turnEndIo.lastCheckpointAt = () => "2026-12-31T00:00:00.000Z";
  };

  /** 会话没有可恢复轮：审批恢复降级续新流（走 send） */
  const useNoResumableTurn = (internals: Internals) => {
    vi.spyOn(internals, "findResumableTurn").mockResolvedValue(null);
  };

  /** 发送前自动压缩过界：策略判定「压缩」，压缩轮在前置段提前收场（没有可摘要
   *  的行 → skipped，不跑摘要轮），过界照发——与真摘要轮结算完同一个登记 */
  const useCompactionCrossing = (internals: Internals) => {
    vi.spyOn(internals.compactionPolicy, "decide").mockReturnValue({
      action: "compact",
    });
  };

  /** 续跑轮的预检段抛错（同「过界之后续跑轮预检抛错」用例的装配） */
  const armContinuationCrash = (internals: Internals) => {
    fakeHooks.residentContext.mockImplementation(() => {
      internals.assembleContext.mockRejectedValue(new Error("NO_MODEL"));
      return undefined;
    });
  };

  /** 主进程发出的最后一条 chunk */
  const lastChunk = () =>
    chatTap.emitChatChunk.mock.calls.at(-1)?.[1] as ChatStreamChunk;

  it("经 resumeTurn 续跑，Stop 续跑过界后续跑轮预检抛错：只有调用方的 APPROVAL_RESUME_FAILED，没有补推的 quiet error", async () => {
    const { service, internals } = makeService();
    useResumableTurn(internals);
    fakeHooks.stop.mockImplementationOnce(async () => {
      armContinuationCrash(internals);
      return { continuation: "继续" };
    });
    await decideRestored(service, internals);
    // 此前是 [round-end, error(quiet), error:APPROVAL_RESUME_FAILED]——两个终态
    expect(marks()).toEqual([
      "round-end:continuation",
      "error:APPROVAL_RESUME_FAILED",
    ]);
    expect(lastChunk()).toMatchObject({
      type: "error",
      errorCode: "APPROVAL_RESUME_FAILED",
      message: "NO_MODEL",
    });
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("降级续新流经 send，压缩过界后落库段抛错：只有调用方的 APPROVAL_RESUME_FAILED——终态恰一个", async () => {
    const { service, internals, sessions } = makeService();
    useNoResumableTurn(internals);
    useCompactionCrossing(internals);
    sessions.appendMessage.mockImplementation(async () => {
      throw new Error("DB 写失败");
    });
    await decideRestored(service, internals);
    // 此前是 [round-end, error(quiet), error:APPROVAL_RESUME_FAILED]
    expect(marks()).toEqual([
      "round-end:compaction",
      "error:APPROVAL_RESUME_FAILED",
    ]);
    expect(lastChunk()).toMatchObject({
      type: "error",
      errorCode: "APPROVAL_RESUME_FAILED",
      message: "DB 写失败",
    });
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("对照：带标记的入口过界之后被停止，仍补推 finish 收场——[round-end, finish]", async () => {
    const { service, internals } = makeService();
    useResumableTurn(internals);
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续" });
    await decideRestored(service, internals, () => {
      // 第二次 lastAssistantId = 续跑轮起跑前的等待期：此刻按「停止」
      fakeHooks.lastAssistantId
        .mockResolvedValueOnce(null)
        .mockImplementationOnce(async () => {
          internals.aborts.get(1)?.abort();
          return null;
        });
    });
    expect(marks()).toEqual(["round-end:continuation", "finish"]);
    expect(tr.turnEnds).toBe(1);
    expect(internals.aborts.has(1)).toBe(false);
  });

  it("对照：带标记的入口在过界前失败（RESUME_THREAD_LOST → 降级 send → CONCURRENT_REQUEST）：只有调用方的终态", async () => {
    const { service, internals } = makeService();
    vi.spyOn(internals, "findResumableTurn").mockResolvedValue({
      turnKey: "turn-1",
      interruptedAt: null,
    });
    // 降级到 send 的窄竞态：resume 释放槽位之后、send 首句之前，并发流接管了槽位
    // ——在 resumeTurn 持槽期间改写注册 = 接管（身份守卫让 resumeTurn 的释放
    // 不动它），thread 的 checkpoint 同时已不在 → RESUME_THREAD_LOST
    const other = new AbortController();
    turnEndIo.lastCheckpointAt = () => {
      internals.aborts.set(1, other);
      return null;
    };
    await decideRestored(service, internals);
    expect(marks()).toEqual(["error:APPROVAL_RESUME_FAILED"]);
    expect(lastChunk()).toMatchObject({ message: "CONCURRENT_REQUEST" });
    // 接管者的注册不被本流误删（send 首句即拒，没有自己的注册可清）
    expect(internals.aborts.get(1)).toBe(other);
  });

  it("两会话并发：带标记的流与普通 send 同时在飞，普通 send 过界抛错仍补推 quiet 终态（标记按流隔离）", async () => {
    const { service, internals, sessions } = makeService();
    useNoResumableTurn(internals);
    useCompactionCrossing(internals);
    // 两条流的用户消息落库都抛错：过界之后本流抛错逃逸
    sessions.appendMessage.mockImplementation(async () => {
      throw new Error("DB 写失败");
    });
    // 带标记的流（会话 1）注册之后挂住：getSession(1) 的第 2 次调用 = send 的
    // 会话校验（第 1 次是 resumeRestoredApprovalImpl 读会话行），此刻中止槽位
    // 已由本流注册
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let parked: () => void = () => {};
    const parkedP = new Promise<void>((resolve) => {
      parked = resolve;
    });
    let sessionReads = 0;
    sessions.getSession.mockImplementation(async (id: number) => {
      if (id === 1 && (sessionReads += 1) === 2) {
        parked();
        await gate;
      }
      return {
        id,
        assistantId: null,
        compactedUpToId: null,
        userId: 1,
        workspaceId: null,
      };
    });
    await decideRestored(service, internals, async () => {
      await parkedP;
      expect(internals.aborts.get(1)).toBeInstanceOf(AbortController);
      // 普通 send（会话 2，不带标记）在带标记的流挂着期间过界并抛错：照旧补推
      await expect(
        service.send({ sessionId: 2, content: "hi" } as never, 1),
      ).rejects.toThrow("DB 写失败");
      expect(marks(2)).toEqual([
        "round-end:compaction",
        "error(quiet):UNKNOWN",
      ]);
      // 放行带标记的流：同样过界、抛错，但不补推——只有调用方的终态
      release();
    });
    expect(marks(1)).toEqual([
      "round-end:compaction",
      "error:APPROVAL_RESUME_FAILED",
    ]);
    expect(internals.aborts.has(1)).toBe(false);
    expect(internals.aborts.has(2)).toBe(false);
  });
});

describe("替身纪律（修复波 A8：隔离与显式替身）", () => {
  it("sessions 仓储是显式成员清单：未知成员即抛错，不静默兜底 null（掩盖接线断点）", () => {
    const repo = makeSessionRepo() as unknown as Record<string, () => unknown>;
    expect(repo.getSession).toBeTypeOf("function");
    expect(() => repo.bogusMember()).toThrow(
      "sessions 替身缺少成员：bogusMember",
    );
  });

  it("跨用例隔离 ①：本用例故意留下 stop 的持久实现（不自行复位）", () => {
    fakeHooks.stop.mockResolvedValue({ continuation: "残留" });
    expect(fakeHooks.stop()).resolves.toEqual({ continuation: "残留" });
  });

  it("跨用例隔离 ②：下一用例开始时 stop 替身已是缺省（不续跑）——beforeEach 显式复位，持久实现不跨用例存留", async () => {
    await expect(fakeHooks.stop()).resolves.toBeNull();
  });
});
