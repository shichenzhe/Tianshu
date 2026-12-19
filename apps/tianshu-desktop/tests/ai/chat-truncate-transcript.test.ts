/**
 * 删尾留痕（TR 批修复轮 G1）：tailTruncateInput 纯函数四分支（reason 映射
 * / rewrittenMessageId / compactTrigger 有无）+ ChatService 级 regenerate /
 * editAndResend 驱动——spy 门面单例断言 recordTruncate 入参形状、清摘要补
 * 幂等 recordCompact（G3）与注入编排器的 turnKind 透传（经 turnHooks 替身
 * 的 turnStart kind 断言）。mock 骨架参照 chat-resume.test.ts（驱动
 * ChatService 完整链路所需最小面；prisma 桩无 session.findMany = 记录面
 * 按替身库语义判 disabled，spy 在调用点拦截、参数照常可断言）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true })) },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-truncate-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-truncate-app-${process.pid}`),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

const prismaStub = {
  messages: [] as Array<{
    id: number;
    sessionId: number;
    role: string;
    blocks: string;
    error: string | null;
  }>,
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
      findMany: async (args?: {
        where?: { sessionId?: number; role?: string | { not?: string } };
        orderBy?: { id?: "asc" | "desc" };
      }) => {
        const where = args?.where ?? {};
        return prismaStub.messages
          .filter(
            (row) =>
              (where.sessionId === undefined ||
                row.sessionId === where.sessionId) &&
              (typeof where.role === "string"
                ? row.role === where.role
                : !where.role?.not || row.role !== where.role.not),
          )
          .sort((a, b) =>
            (args?.orderBy?.id ?? "asc") === "desc" ? b.id - a.id : a.id - b.id,
          );
      },
      update: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    toolPermission: {
      findMany: async () => [],
      findUnique: async () => null,
      findFirst: async () => null,
    },
    workspace: { findMany: async () => [] },
    approvalPending: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    session: {
      findUnique: async () => null,
      findFirst: async () => null,
    },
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

import ChatService, {
  tailTruncateInput,
} from "../../electron/domains/ai/chat/chat.service";
import { sessionTranscripts } from "../../electron/domains/ai/chat/session-transcript";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";

/** 四行会话（user/assistant/user/assistant = id 1..4） */
const chatRows = () => {
  prismaStub.messages = [
    {
      id: 1,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "你好" }]),
      error: null,
    },
    {
      id: 2,
      sessionId: 1,
      role: "assistant",
      blocks: JSON.stringify([{ type: "text", text: "回答一" }]),
      error: null,
    },
    {
      id: 3,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "再问" }]),
      error: null,
    },
    {
      id: 4,
      sessionId: 1,
      role: "assistant",
      blocks: JSON.stringify([{ type: "text", text: "回答二" }]),
      error: null,
    },
  ];
};

const inputRows = [
  { id: 1, role: "user", blocks: "[]" },
  { id: 2, role: "assistant", blocks: "[]" },
  { id: 3, role: "user", blocks: "[]" },
  { id: 4, role: "assistant", blocks: "[]" },
] as Parameters<typeof tailTruncateInput>[0];

describe("tailTruncateInput（删尾留痕入参纯函数，TR 修复轮 G1）", () => {
  it("regenerate 基本形：reason=regenerate，无改写标记无压缩边界", () => {
    expect(
      tailTruncateInput(inputRows, 0, [2, 3, 4], false, "regenerate"),
    ).toEqual({
      reason: "regenerate",
      keepUpToMessageId: 1,
      deletedMessageIds: [2, 3, 4],
    });
  });

  it("editResend：reason=editAndResend 且 rewrittenMessageId=keepUpToMessageId", () => {
    expect(tailTruncateInput(inputRows, 2, [4], false, "editResend")).toEqual({
      reason: "editAndResend",
      keepUpToMessageId: 3,
      deletedMessageIds: [4],
      rewrittenMessageId: 3,
    });
  });

  it("压缩点落在被删尾部（clearsCompact=true）→ 携带 compactTrigger=clear", () => {
    expect(tailTruncateInput(inputRows, 2, [4], true, "editResend")).toEqual({
      reason: "editAndResend",
      keepUpToMessageId: 3,
      deletedMessageIds: [4],
      rewrittenMessageId: 3,
      compactTrigger: "clear",
    });
  });

  it("压缩点不在尾部或会话无压缩点（clearsCompact=false）→ 不带 compactTrigger 键", () => {
    const out = tailTruncateInput(inputRows, 0, [2, 3, 4], false, "regenerate");
    expect("compactTrigger" in out).toBe(false);
    expect("rewrittenMessageId" in out).toBe(false);
  });
});

describe("ChatService 删尾留痕接线（TR 修复轮 G1/G3）", () => {
  const transcripts = sessionTranscripts();

  /** 门面单例三面 spy + 注入编排器的回合钩子替身（turnKind 断言面） */
  const makeSpies = () => {
    const hooks = {
      turnStart: vi.fn(async () => undefined),
      turnEnd: vi.fn(async () => undefined),
    };
    return {
      recordTruncate: vi.spyOn(transcripts, "recordTruncate"),
      recordCompact: vi.spyOn(transcripts, "recordCompact"),
      turnHooks: vi.spyOn(transcripts, "turnHooks").mockReturnValue(hooks),
      hooks,
    };
  };

  let spies: ReturnType<typeof makeSpies>;

  beforeEach(() => {
    vi.clearAllMocks();
    spies = makeSpies();
  });

  afterEach(() => {
    spies.recordTruncate.mockRestore();
    spies.recordCompact.mockRestore();
    spies.turnHooks.mockRestore();
  });

  /** sessions stub（getEffectiveModelId=null → 截断后在模型解析处 NO_MODEL） */
  const makeService = (sessionOverrides: Record<string, unknown> = {}) =>
    new ChatService({
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: null,
        compactedUpToId: null,
        userId: 1,
        ...sessionOverrides,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(null),
      updateSummary: vi.fn().mockResolvedValue(undefined),
    } as unknown as SessionRepository);

  it("regenerate：recordTruncate 显式 reason=regenerate；turn_start kind=regenerate；无压缩边界不落压缩行", async () => {
    chatRows();
    const service = makeService();
    // 目标 assistant id=2，其前最后 user id=1 → 删 [2,3,4]，keep=1
    await expect(service.regenerate(1, 1, 2)).rejects.toThrow("NO_MODEL");
    expect(spies.recordTruncate).toHaveBeenCalledTimes(1);
    expect(spies.recordTruncate).toHaveBeenCalledWith(1, {
      reason: "regenerate",
      keepUpToMessageId: 1,
      deletedMessageIds: [2, 3, 4],
    });
    expect(spies.recordCompact).not.toHaveBeenCalled();
    expect(spies.hooks.turnStart).toHaveBeenCalledWith(1, {
      turnKey: expect.any(String),
      kind: "regenerate",
      resumed: false,
    });
  });

  it("editAndResend：reason=editAndResend 带 rewrittenMessageId；压缩点在尾部 → compactTrigger + 清摘要后补幂等 recordCompact(clear)", async () => {
    chatRows();
    const service = makeService({ compactedUpToId: 4 });
    // 目标 user id=3 就地改写 → 删 [4]，压缩点 4 在尾部
    await expect(service.editAndResend(1, 1, 3, "改")).rejects.toThrow(
      "NO_MODEL",
    );
    expect(spies.recordTruncate).toHaveBeenCalledWith(1, {
      reason: "editAndResend",
      keepUpToMessageId: 3,
      deletedMessageIds: [4],
      rewrittenMessageId: 3,
      compactTrigger: "clear",
    });
    // G3：清摘要那支补幂等压缩行（不依赖 recordTruncate 读库时序）
    expect(spies.recordCompact).toHaveBeenCalledWith(1, "clear");
    expect(spies.hooks.turnStart).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ kind: "editResend", resumed: false }),
    );
  });

  it("压缩点在保留区：无 compactTrigger / 无 recordCompact；预检段抛错不经 finally（turnEnd 零调用）", async () => {
    chatRows();
    const service = makeService({ compactedUpToId: 1 });
    await expect(service.editAndResend(1, 1, 3, "改")).rejects.toThrow(
      "NO_MODEL",
    );
    const input = spies.recordTruncate.mock.calls[0]?.[1];
    expect(input?.reason).toBe("editAndResend");
    expect("compactTrigger" in input!).toBe(false);
    expect(spies.recordCompact).not.toHaveBeenCalled();
    expect(spies.hooks.turnEnd).not.toHaveBeenCalled();
  });
});
