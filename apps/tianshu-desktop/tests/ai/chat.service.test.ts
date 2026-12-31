import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  // pickAndRead 测试注入选择器结果（多模态图片批）
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true })) },
  // Log/prisma-client 顶层读取 app.getPath("userData")/getAppPath/isPackaged
  // 计算日志与数据目录（data-root 冷迁移链路）
  app: {
    // 拼 process.pid（library-files/library-repo 同款）：与并行测试
    // worker / 多会话并发实例隔离，固定路径互踩是历史 flaky 根因
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  // chat.service emit 全窗口广播（审批横幅卡死修复）消费：空窗口集即可
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

type MessageUpdateArgs = { where: { id: number }; data: { blocks: string } };
/** 删行入参：id in（editAndResend / regenerate 删尾）或 sessionId + id ≥ 指令行
 *  （失败摘要轮的回滚，CH3） */
type MessageDeleteManyArgs = {
  where: {
    sessionId?: number;
    id: { in: number[] } | { gte: number };
  };
};
/** message.findMany 的 id 区间（prisma 语义：gt 开区间下界 / lte 闭区间上界） */
type MessageIdRange = { gt?: number; lte?: number };
type MessageFindManyArgs = {
  where?: {
    sessionId?: number;
    role?: string | { not?: string };
    error?: null;
    /** 顶层 id 区间（未压缩视图无此键；压缩点下推为 { gt }） */
    id?: MessageIdRange;
    /** 保留窗口（CH11）：任一分支命中即返回——分支是 id 区间 */
    OR?: Array<{ id?: MessageIdRange }>;
  };
  /** prisma 语义：orderBy 为顶层字段（兼容旧形态 where.orderBy） */
  orderBy?: { id?: "asc" | "desc"; createdAt?: "asc" | "desc" };
  take?: number;
  /** 投影键：起标题探测只取 blocks；上下文装配取 id 在内的五列（select 带 id
   *  即装配的历史读——区分两种读） */
  select?: { blocks?: boolean; id?: boolean };
};

/** 行是否落在 id 区间内（gt / lte 任一缺席即不限）：顶层 id 与 OR 各分支共用 */
const inIdRange = (
  row: { id: number },
  range: MessageIdRange | undefined,
): boolean =>
  (range?.gt === undefined || row.id > range.gt) &&
  (range?.lte === undefined || row.id <= range.lte);

// runChatStream 为纯函数；屏蔽 prisma-client 模块初始化对 electron app 路径的依赖。
// prismaStub 供自动标题守卫测试注入 message.findMany 结果（既有 runChatStream 测试不触 prisma 方法）
const prismaStub = {
  messages: [] as Array<{
    id: number;
    sessionId: number;
    role: string;
    blocks: string;
    error: string | null;
  }>,
  /** llmCallEvent.findMany 读通道（成员调度累计，可观测性批）：默认空集
   *  （无成员调用会话不携带 member 字段），成员用量测试覆写返回值 */
  llmCallEventFindMany: vi.fn(
    async (_args?: unknown) =>
      [] as Array<{ inputTokens: number; outputTokens: number }>,
  ),
  /** llmCallEvent.create 捕获（B4 T5）：chat 轮次埋点行载荷断言
   *  （缓存计量两列透传面） */
  llmCallEventCreates: [] as Array<Record<string, unknown>>,
  llmCallEventCreate: vi.fn(async (args: { data: Record<string, unknown> }) => {
    prismaStub.llmCallEventCreates.push(args.data);
    return null;
  }),
  /**
   * message.findMany 读通道：模拟 prisma 查询语义（where 过滤 / orderBy /
   * take / select 投影），守卫测试断言查询参数用；无参形态退化为全量返回。
   * orderBy 为 args 顶层字段（prisma 语义）；role 支持等值与 { not } 形态
   * （compact 摘要回填按 role=assistant 倒序取末条）；id 认顶层区间与 OR
   * 分支（压缩点下推 / 保留窗口，CH11），区间判定共用 inIdRange
   */
  messageFindMany: vi.fn<(args?: MessageFindManyArgs) => Promise<unknown>>(
    async (args) => {
      const where = args?.where ?? {};
      const matched = prismaStub.messages
        .filter(
          (row) =>
            (where.sessionId === undefined ||
              row.sessionId === where.sessionId) &&
            (typeof where.role === "string"
              ? row.role === where.role
              : !where.role?.not || row.role !== where.role.not) &&
            (!("error" in where) || row.error === where.error) &&
            inIdRange(row, where.id) &&
            (!where.OR || where.OR.some((branch) => inIdRange(row, branch.id))),
        )
        // id 自增与 createdAt 同向，以 id 代理排序（orderBy 为 args 顶层，
        // 兼容旧形态嵌在 where 内的调用；2026-11-01 审查快修后生产消息
        // 查询用 id 序，mock 同步认 id/createdAt 两键）
        .sort((a, b) =>
          (args?.orderBy?.id ??
            args?.orderBy?.createdAt ??
            where.orderBy?.createdAt) === "desc"
            ? b.id - a.id
            : a.id - b.id,
        );
      const rows = args?.take ? matched.slice(0, args.take) : matched;
      // select 投影保留全部请求列（如 assembleContext 取 role/blocks/error/createdAt）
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
  sessionTitle: "新会话" as string,
  /** message.update / deleteMany 写通道记录（editAndResend、regenerate 断言参数） */
  messageUpdate: vi.fn<(_: MessageUpdateArgs) => Promise<null>>(
    async () => null,
  ),
  messageDeleteMany: vi.fn<
    (_: MessageDeleteManyArgs) => Promise<{ count: number }>
  >(async () => ({ count: 0 })),
  /** SP6 系统授权卡：toolPermission 表读写通道（listRemembered / revoke* 断言用） */
  toolPermissions: [] as Array<{
    id: number;
    workspaceId: number;
    toolName: string;
    createdAt: Date;
  }>,
  /** 本人工作空间 id 集（v12 listRemembered/revoke* 先经 ownedWorkspaceIds 收敛） */
  ownedWorkspaceIds: [5, 6],
  toolPermissionFindMany: vi.fn(async () => prismaStub.toolPermissions),
  toolPermissionFindUnique: vi.fn(
    async ({ where: { id } }: { where: { id: number } }) =>
      prismaStub.toolPermissions.find((row) => row.id === id) ?? null,
  ),
  /** v12 revokeRemembered 走 findFirst（含 workspaceId in 本人空间过滤） */
  toolPermissionFindFirst: vi.fn(
    async ({
      where,
    }: {
      where: { id: number; workspaceId?: { in: number[] } };
    }) =>
      prismaStub.toolPermissions.find(
        (row) =>
          row.id === where.id &&
          (!where.workspaceId ||
            where.workspaceId.in.includes(row.workspaceId)),
      ) ?? null,
  ),
  toolPermissionDelete: vi.fn(async () => null),
  toolPermissionDeleteMany: vi.fn(async () => ({
    count: prismaStub.toolPermissions.length,
  })),
  /** llmCalibration.create 捕获（校准持久化批 Task 2）：即写 upsert
   *  载荷断言面（族行：familyKey 唯一） */
  llmCalibrationUpserts: [] as Array<Record<string, unknown>>,
  llmCalibrationUpsert: vi.fn(async (args: Record<string, unknown>) => {
    prismaStub.llmCalibrationUpserts.push(args);
    return null;
  }),
  workspaceFindMany: vi.fn(async () =>
    prismaStub.ownedWorkspaceIds.map((id) => ({ id })),
  ),
  /** 批 12 转办摘要：启用模型候选集（handover-summary 消费） */
  modelFindMany: vi.fn(async () => [] as unknown[]),
  /** A1 批 Task 5：审批挂起行内存表（approvalPending——协调器持久化适配消费） */
  approvalPendingRows: [] as Array<{
    toolCallId: string;
    sessionId: number;
    userId: number | null;
    toolName: string;
    argSummary: string;
    messageId: number | null;
  }>,
  approvalPendingCreate: vi.fn(
    async (args: { data: Record<string, unknown> }) => {
      prismaStub.approvalPendingRows.push(args.data as never);
    },
  ),
  approvalPendingDeleteMany: vi.fn(
    async (args?: { where?: { toolCallId?: string; sessionId?: number } }) => {
      const where = args?.where ?? {};
      const before = prismaStub.approvalPendingRows.length;
      prismaStub.approvalPendingRows = prismaStub.approvalPendingRows.filter(
        (row) =>
          !(
            (where.toolCallId === undefined ||
              row.toolCallId === where.toolCallId) &&
            (where.sessionId === undefined || row.sessionId === where.sessionId)
          ),
      );
      return { count: before - prismaStub.approvalPendingRows.length };
    },
  ),
  approvalPendingFindMany: vi.fn(async () => [
    ...prismaStub.approvalPendingRows,
  ]),
};

// assembleContext 读通道（项目会话 base 注入测试按需覆写返回值）；
// vi.hoisted 使 vi.mock 工厂执行前已初始化
const assembleReads = vi.hoisted(() => ({
  model: { findUnique: vi.fn() },
  provider: { findUnique: vi.fn() },
  assistant: { findUnique: vi.fn() },
}));

// 批9：个性化 option 行存储（loadPersonalization 消费；默认空 → 全默认
// 配置，既有逐字节断言不受影响）
const optionReads = vi.hoisted(() => ({
  rows: [] as Array<{ name: string; value: string }>,
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    // verifyUserId 用户存在性回查（幻影用户防护批）接线需过
    user: { findUnique: async () => ({ id: 1 }) },
    // 批9：个性化 option 行（loadPersonalization 经 getAppOptionMap 读）
    option: {
      findMany: async (args: { where: { name: { in: string[] } } }) =>
        optionReads.rows.filter((row) => args.where.name.in.includes(row.name)),
      // 授权清单（tool-gate）等 findFirst 通道：默认无行
      findFirst: vi.fn(async () => null),
      updateMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async () => undefined),
    },
    // 成员调度累计（可观测性批 getUsageBreakdown meta 行聚合读通道）
    llmCallEvent: {
      findMany: (args?: unknown) => prismaStub.llmCallEventFindMany(args),
      create: (args: { data: Record<string, unknown> }) =>
        prismaStub.llmCallEventCreate(args),
    },
    // 校准 EMA 状态即写（校准持久化批 Task 2）：saveCalibrationState 消费面
    llmCalibration: {
      upsert: (args: Record<string, unknown>) =>
        prismaStub.llmCalibrationUpsert(args),
    },
    message: {
      findMany: (args?: MessageFindManyArgs) =>
        prismaStub.messageFindMany(args),
      update: (args: MessageUpdateArgs) => prismaStub.messageUpdate(args),
      deleteMany: (args: MessageDeleteManyArgs) =>
        prismaStub.messageDeleteMany(args),
    },
    toolPermission: {
      findMany: (args?: unknown) => prismaStub.toolPermissionFindMany(args),
      findUnique: (args: { where: { id: number } }) =>
        prismaStub.toolPermissionFindUnique(args),
      findFirst: (args?: unknown) => prismaStub.toolPermissionFindFirst(args),
      delete: (args: { where: { id: number } }) =>
        prismaStub.toolPermissionDelete(args),
      deleteMany: (args?: unknown) => prismaStub.toolPermissionDeleteMany(args),
    },
    workspace: {
      findMany: (args?: unknown) => prismaStub.workspaceFindMany(args),
    },
    // A1 批 Task 5：审批挂起行（ApprovalCoordinator prisma 适配消费）
    approvalPending: {
      create: (args: { data: Record<string, unknown> }) =>
        prismaStub.approvalPendingCreate(args),
      deleteMany: (args?: {
        where?: { toolCallId?: string; sessionId?: number };
      }) => prismaStub.approvalPendingDeleteMany(args),
      findMany: () => prismaStub.approvalPendingFindMany(),
    },
    ...assembleReads,
    model: {
      findUnique: assembleReads.model.findUnique,
      // 批 12 转办摘要：启用模型候选集（handover-summary 消费）
      findMany: (args?: unknown) => prismaStub.modelFindMany(args),
    },
  },
}));

// 技能扫描依赖 userData 目录的真实文件系统：默认空清单保证 base 断言确定性；
// 工具硬隔离测试按需覆写 skillScanStub.skills（默认空，既有断言不受影响）
const skillScanStub = vi.hoisted(() => ({
  skills: [] as Array<{
    name: string;
    description: string;
    dir: string;
    bodyPath: string;
    source: "user" | "workspace";
  }>,
}));
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: () => skillScanStub.skills,
}));

// M7 超时防护（T3-3 换栈后）：titleModelText 经 createChatModel 构造后
// invoke，mock 工厂换 langchain-model-factory——invoke 替身供参数断言
const invokeStub = vi.hoisted(() => vi.fn(async () => ({ content: "标题" })));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: vi.fn(() => ({ invoke: invokeStub })),
  }),
);

// 共享包 prepareCompaction 的透传包装（importOriginal 保其余导出）：只记调用
// 入参、不改行为——钉压缩前置段传给共享包的模型引用与当前时间（CH9 / CH12）
const prepareCompactionCalls = vi.hoisted(() => ({
  inputs: [] as Array<
    import("@tianshu/core/compaction-summary").PrepareCompactionInput
  >,
}));
vi.mock("@tianshu/core/compaction-summary", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tianshu/core/compaction-summary")>();
  return {
    ...actual,
    prepareCompaction: (
      input: Parameters<typeof actual.prepareCompaction>[0],
    ) => {
      prepareCompactionCalls.inputs.push(input);
      return actual.prepareCompaction(input);
    },
  };
});

import ChatService, {
  runChatStream,
} from "../../electron/domains/ai/chat/chat.service";
import {
  AUTO_COMPACT_DIRECTIVE,
  COMPACT_DIRECTIVE,
  isCompactDirective,
} from "../../electron/domains/ai/chat/compaction-directive";
import { createChatModel } from "../../electron/domains/ai/orchestration/langchain-model-factory";
import { ToolMessage } from "@langchain/core/messages";
import { fileURLToPath } from "node:url";
import {
  scriptedChatModel,
  type StepScript,
} from "./helpers/scripted-chat-model";
import { onChatChunk } from "../../electron/domains/face/chat-tap";
import { latestPendingChatTurn } from "../../electron/domains/ai/orchestration/checkpoint-store";
import { hooks } from "../../electron/domains/ai/hooks/hook-service";
import { sessionTranscripts } from "../../electron/domains/ai/chat/session-transcript";
// 转录回合钩子的入参类型（时序记录替身的签名；子路径 import——主入口整包进
// 每个测试文件约 1.4 秒，见 tests/setup.ts 头注释）
import type {
  TranscriptTurnEndInput,
  TranscriptTurnStartInput,
} from "@tianshu/core/session-transcript";
import type { CompactionProbe } from "../../electron/domains/ai/chat/compaction-policy";
import type {
  AppendMessageParams,
  SessionRepository,
} from "../../electron/domains/ai/chat/session.repo";
import {
  registerTools,
  unregisterTools,
} from "../../electron/domains/ai/agent/tool-registry";
import {
  LIST_TOOL_NAME,
  makeListExpertsTool,
  makeRecommendExpertTool,
  RECOMMEND_TOOL_NAME,
} from "../../electron/domains/ai/agent/recommend-expert-tool";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";
import type { ToolGroupGate } from "../../electron/domains/ai/agent/tool-groups";
import { BrowserWindow, dialog, ipcMain } from "electron";
import {
  grantExternalPaths,
  resetExternalGrants,
} from "../../electron/domains/ai/chat/external-file-gate";
import { generateUserToken } from "../../electron/commons/ipc-user";
import { PermissionStore } from "../../electron/domains/ai/agent/permission-mode";
import type { SecurityEvent } from "../../src-react/domains/security/model/types";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { appDataHome } from "../../electron/commons/paths";
import type { ChatModelParams } from "../../electron/domains/ai/chat/param-merge";
import type {
  ChatStatusResult,
  ChatStreamChunk,
} from "../../src-react/domains/ai/api/chat.api";
// 摘要请求的固定系统提示词（断言模型实收的 system；子路径 import——主入口整包进
// 每个测试文件约 1.4 秒，见 tests/setup.ts 头注释）
import { SUMMARY_SYSTEM_PROMPT } from "@tianshu/core/compaction-summary";

/** 工厂替身返回面（createChatModel mock 产物形状） */
type BaseChatModelLike = { invoke: ReturnType<typeof vi.fn> };

/** handleUser 通道直调用 token（v12 起工具记忆 IPC 按用户过滤，userId=1） */
const TOKEN = generateUserToken({ id: 1, username: "tester" });

const userHistory = [
  {
    role: "user" as const,
    blocks: JSON.stringify([{ type: "text", text: "hi" }]),
  },
];

/** 两轮问答（id=3 的 user 为编辑目标，其后仅剩 id=4 的 assistant） */
const fourChatRows = () => [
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
    blocks: JSON.stringify([{ type: "text", text: "你好！有什么可以帮你" }]),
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
    blocks: JSON.stringify([{ type: "text", text: "回答" }]),
    error: null,
  },
];

interface StreamModelOptions {
  error?: Error;
  /** 首个 delta 推送后挂起，直至该信号中止（模拟用户中途停止） */
  holdForAbort?: AbortSignal;
}

/** 流里「终态与过界」的标签（按发生序，增量与其它类型不出现）：
 *  round-end:原因 / finish / error[(quiet)]:码 / notice:码——自动压缩组与
 *  「一次发送一次终态」组共用 */
const marksOf = (chunks: ChatStreamChunk[]): string[] =>
  chunks.flatMap((chunk) => {
    if (chunk.type === "round-end") {
      return [`round-end:${chunk.reason}`];
    }
    if (chunk.type === "finish") return ["finish"];
    if (chunk.type === "error") {
      return [`error${chunk.quiet ? "(quiet)" : ""}:${chunk.errorCode}`];
    }
    return chunk.type === "notice" ? [`notice:${chunk.code}`] : [];
  });

/**
 * 构造 mock 模型（T3-3 换 LangChain 替身，脚本语义不变）：
 * chunks 逐段推送（text 增量）；holdForAbort 首段后挂起至中止；
 * error 时全部推送完后抛出（statusCode 等字段原样保留）
 */
function streamModel(chunks: string[], opts: StreamModelOptions = {}) {
  const { model } = scriptedChatModel([
    {
      steps: chunks.map((delta) => ({ kind: "text" as const, delta })),
      usage: opts.error ? undefined : { input: 3, output: 5 },
      holdForAbort: opts.holdForAbort,
      error: opts.error,
    },
  ]);
  return model;
}

describe("runChatStream", () => {
  it("累积 text 块并产出 usage 块，chunk 回调顺序推送", async () => {
    const received: string[] = [];
    const result = await runChatStream({
      model: streamModel(["你", "好"]),
      history: userHistory,
      params: {},
      onChunk: (chunk) => {
        if (chunk.type === "text-delta") {
          received.push(chunk.text);
        }
      },
    });
    expect(received).toEqual(["你", "好"]);
    expect(result.blocks).toEqual([
      { type: "text", text: "你好" },
      { type: "usage", input: 3, output: 5 },
    ]);
    expect(result.errorCode).toBeUndefined();
  });

  it("上游错误返回 errorCode 且保留已生成文本", async () => {
    const result = await runChatStream({
      model: streamModel(["部分"], {
        error: Object.assign(new Error("Unauthorized"), { statusCode: 401 }),
      }),
      history: userHistory,
      params: {},
    });
    expect(result.errorCode).toBe("AUTH_FAILED");
    expect(result.errorMessage).toBe("Unauthorized");
    // 本脚本 error 步显式置 usage: undefined，故不产 usage 块；带累计
    // usage 的错误路径会产块（见 agent-chunk-emitter E3 用例）
    expect(result.blocks).toEqual([{ type: "text", text: "部分" }]);
  });

  it("模型流中途抛出等价于错误路径：保留已生成文本并分类", async () => {
    // 替身推送"部分"后抛 401（statusCode 经 streamEvents 表面保留，
    // T3-3 探针实证）；已送达 delta 先行进入事件流，错误随后终绝迭代
    const result = await runChatStream({
      model: streamModel(["部分"], {
        error: Object.assign(new Error("Unauthorized"), { statusCode: 401 }),
      }),
      history: userHistory,
      params: {},
    });
    expect(result.errorCode).toBe("AUTH_FAILED");
    expect(result.errorMessage).toBe("Unauthorized");
    expect(result.blocks).toEqual([{ type: "text", text: "部分" }]);
  });

  it("用户中止不是错误：无 errorCode，已生成内容保留", async () => {
    // 中途中止：首个 delta 后停止，部分文本照常返回
    const abort = new AbortController();
    const midResult = await runChatStream({
      model: streamModel(["你", "好"], { holdForAbort: abort.signal }),
      history: userHistory,
      params: {},
      abortSignal: abort.signal,
      onChunk: (chunk) => {
        if (chunk.type === "text-delta") {
          abort.abort();
        }
      },
    });
    expect(midResult.errorCode).toBeUndefined();
    expect(midResult.errorMessage).toBeUndefined();
    expect(midResult.blocks).toEqual([{ type: "text", text: "你" }]);

    // 预先中止：直接返回空 blocks，同样无 errorCode
    const preAbort = new AbortController();
    preAbort.abort();
    const preResult = await runChatStream({
      model: streamModel(["你", "好"]),
      history: userHistory,
      params: {},
      abortSignal: preAbort.signal,
    });
    expect(preResult.errorCode).toBeUndefined();
    expect(preResult.blocks).toEqual([]);
  });

  it("旧轮超限工具输出回喂瘦身：模型收到截断标注，入参 history 原文不动", async () => {
    // spec §18 项 1：旧轮 read 输出 8000 字符超 6000 阈值 → 头 3000 +
    // 截断标注 + 尾 1000；最近 2 个工具轮（含超限的末轮）整条豁免
    const longOutput = "H".repeat(3000) + "M".repeat(4000) + "T".repeat(1000);
    const recentLongOutput = "R".repeat(8000);
    const history = [
      // 第 3 工具轮（从尾数）→ 截断
      {
        role: "assistant" as const,
        blocks: JSON.stringify([
          {
            type: "tool_call",
            toolCallId: "old-1",
            toolName: "read",
            args: {},
            state: "done",
            output: longOutput,
          },
        ]),
      },
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "继续" }]),
      },
      // 第 2 工具轮 → 整条豁免
      {
        role: "assistant" as const,
        blocks: JSON.stringify([
          {
            type: "tool_call",
            toolCallId: "mid-1",
            toolName: "read",
            args: {},
            state: "done",
            output: "ok-1",
          },
        ]),
      },
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "再看" }]),
      },
      // 最近工具轮：虽超限也整条豁免
      {
        role: "assistant" as const,
        blocks: JSON.stringify([
          {
            type: "tool_call",
            toolCallId: "new-1",
            toolName: "read",
            args: {},
            state: "done",
            output: recentLongOutput,
          },
        ]),
      },
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "总结" }]),
      },
    ];
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "好" }],
        usage: { input: 3, output: 5 },
      },
    ]);
    await runChatStream({ model, history, params: {} });
    const toolContents = model.seenInputs[0]
      .filter((m): m is ToolMessage => m instanceof ToolMessage)
      .map((m) => String(m.content));
    expect(toolContents).toHaveLength(3);
    expect(toolContents[0]).toContain("[已截断 4000 字符]");
    expect(toolContents[0].startsWith("HHHH")).toBe(true);
    expect(toolContents[0].endsWith("TTTT")).toBe(true);
    expect(toolContents[0]).not.toContain("MMMM");
    expect(toolContents[1]).toBe("ok-1");
    // 最近轮超限输出整条回喂，无截断标注
    expect(toolContents[2]).toBe(recentLongOutput);
    expect(toolContents[2]).not.toContain("已截断");
    // 入参 history JSON 原文不动（DB blocks/编辑重发/回看不受影响）
    expect(JSON.parse(history[0].blocks)[0].output).toBe(longOutput);
    expect(JSON.parse(history[4].blocks)[0].output).toBe(recentLongOutput);
  });
});

describe("ChatService 并发防护", () => {
  it("并发 send 在首个 await 前注册：第二次调用立即拒绝，用户消息不重复且失败后无泄漏", async () => {
    const sessions = {
      getSession: vi
        .fn()
        .mockResolvedValue({ id: 1, assistantId: null, userId: 1 }),
      setSessionModel: vi.fn().mockResolvedValue(undefined),
      appendMessage: vi.fn().mockResolvedValue({}),
      autotitleIfDefault: vi.fn().mockResolvedValue(undefined),
      // 返回 null 迫使首个请求在模型解析处失败（不触网、不依赖 prisma）
      getEffectiveModelId: vi.fn().mockResolvedValue(null),
    };
    const service = new ChatService(sessions as unknown as SessionRepository);

    // 未 await：首个请求同步完成注册后才轮到第二次调用
    const first = service.send({ sessionId: 1, content: "hi" }, 1);
    await expect(
      service.send({ sessionId: 1, content: "hi" }, 1),
    ).rejects.toThrow("CONCURRENT_REQUEST");

    // 首个请求完整走完只落库一条用户消息，被拒的并发请求未重复落库
    await expect(first).rejects.toThrow("NO_MODEL");
    expect(sessions.appendMessage).toHaveBeenCalledTimes(1);

    // 早期失败已清理注册：后续请求不再报并发错误
    await expect(
      service.send({ sessionId: 1, content: "again" }, 1),
    ).rejects.toThrow("NO_MODEL");
  });
});

describe("ChatService.status（流中切回恢复）", () => {
  it("无进行中流：streaming=false 空内容", async () => {
    const svc = new ChatService({} as never);
    expect(await svc.status(99)).toEqual({
      streaming: false,
      accessMode: "default",
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
      pendingApprovals: [],
      resumableTurn: null,
    });
  });

  it("有进行中流：返回累积快照", async () => {
    const svc = new ChatService({} as never);
    const internal = svc as unknown as {
      aborts: Map<number, AbortController>;
      snapshots: Map<
        number,
        { text: string; thinking: string; tools: unknown }
      >;
    };
    internal.aborts.set(7, new AbortController());
    internal.snapshots.set(7, {
      text: "半截",
      thinking: "",
      tools: { order: [], map: {} },
    });
    expect(await svc.status(7)).toEqual({
      streaming: true,
      resumableTurn: null,
      accessMode: "default",
      text: "半截",
      thinking: "",
      tools: { order: [], map: {} },
      pendingApprovals: [],
    });
  });

  it("流结束后 finally 清理注册与快照：status 恢复空闲态", async () => {
    const svc = new ChatService({} as never);
    const internal = svc as unknown as {
      aborts: Map<number, AbortController>;
      snapshots: Map<
        number,
        { text: string; thinking: string; tools: unknown }
      >;
    };
    internal.aborts.set(7, new AbortController());
    internal.snapshots.set(7, {
      text: "半截",
      thinking: "",
      tools: { order: [], map: {} },
    });
    // 模拟 streamAndPersist 的 finally：删除注册与快照
    internal.aborts.delete(7);
    internal.snapshots.delete(7);
    expect(await svc.status(7)).toEqual({
      streaming: false,
      resumableTurn: null,
      accessMode: "default",
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
      pendingApprovals: [],
    });
  });
});

describe("AI 自动标题守卫（generateTitleIfFirstExchange）", () => {
  const makeSvc = (sessions: Record<string, unknown>) =>
    new ChatService(sessions as never);

  const ctx = {
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    modelId: "m",
  };

  /** 恰好一轮问答（user 文本 "你好"，autotitle 截断态即 "你好"） */
  const twoMessages = () => [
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
      blocks: JSON.stringify([{ type: "text", text: "你好！有什么可以帮你" }]),
      error: null,
    },
  ];

  /** 注入标题模型（可断言调用情况）并执行守卫 */
  const runGuard = async (
    svc: ChatService,
    titleModel: () => Promise<string>,
  ) => {
    (svc as unknown as { titleModelText: unknown }).titleModelText = titleModel;
    await (
      svc as unknown as {
        generateTitleIfFirstExchange: (
          sessionId: number,
          sender: undefined,
          ctx2: unknown,
        ) => Promise<void>;
      }
    ).generateTitleIfFirstExchange(1, undefined, ctx);
  };

  it("默认标题（新会话）→ 调用 renameSession", async () => {
    prismaStub.messages = twoMessages();
    prismaStub.sessionTitle = "新会话";
    const renamed: string[] = [];
    const svc = makeSvc({
      getSession: async () => ({ id: 1, title: prismaStub.sessionTitle }),
      renameSession: async (_id: number, title: string) => {
        renamed.push(title);
      },
    });
    // 注入假模型：直接测守卫与 rename 调用；标题文本固定
    await runGuard(svc, async () => "  今天的天气  ");
    expect(renamed).toEqual(["今天的天气"]);
  });

  it("P0 autotitle 截断态（title=首条消息前 20 字）→ 仍调用 renameSession", async () => {
    prismaStub.messages = twoMessages();
    const renamed: string[] = [];
    const svc = makeSvc({
      getSession: async () => ({ id: 1, title: "你好" }),
      renameSession: async (_id: number, title: string) => {
        renamed.push(title);
      },
    });
    await runGuard(svc, async () => "  今天的天气  ");
    expect(renamed).toEqual(["今天的天气"]);
  });

  it("手动改名过的会话（两个哨兵均不匹配）→ 不触发且不调模型", async () => {
    prismaStub.messages = twoMessages();
    const renamed: string[] = [];
    const svc = makeSvc({
      getSession: async () => ({ id: 1, title: "我的会话" }),
      renameSession: async (_id: number, title: string) => {
        renamed.push(title);
      },
    });
    const titleModel = vi.fn(async () => {
      throw new Error("标题模型不应被调用");
    });
    await runGuard(svc, titleModel);
    expect(renamed).toEqual([]);
    expect(titleModel).not.toHaveBeenCalled();
  });

  it("标题模型返回空白 → 不起名", async () => {
    prismaStub.messages = twoMessages();
    const renamed: string[] = [];
    const svc = makeSvc({
      getSession: async () => ({ id: 1, title: "你好" }),
      renameSession: async (_id: number, title: string) => {
        renamed.push(title);
      },
    });
    await runGuard(svc, async () => "   ");
    expect(renamed).toEqual([]);
  });

  it("多轮消息（3 条）不触发且不调模型", async () => {
    prismaStub.messages = [
      ...twoMessages(),
      {
        id: 3,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "再问" }]),
        error: null,
      },
    ];
    const renamed: string[] = [];
    const svc = makeSvc({
      getSession: async () => ({ id: 1, title: "新会话" }),
      renameSession: async (_id: number, title: string) => {
        renamed.push(title);
      },
    });
    // 若守卫长度检查失效而走到模型调用，此 stub 显式抛错（响亮失败）
    const titleModel = vi.fn(async () => {
      throw new Error("标题模型不应被调用");
    });
    await runGuard(svc, titleModel);
    expect(renamed).toEqual([]);
    expect(titleModel).not.toHaveBeenCalled();
  });

  it("标题模型调用带 abortSignal（M7：非流式补全半开连接不得永久挂起）", async () => {
    invokeStub.mockClear();
    const svc = makeSvc({});
    const title = await svc.titleModelText({
      type: "openai-compatible",
      baseUrl: "https://x.example/v1",
      apiKey: "k",
      modelId: "m",
      userText: "u",
      assistantText: "a",
    });
    expect(title).toBe("标题");
    const invokeArgs = invokeStub.mock.calls.at(-1)?.[1];
    expect(invokeArgs?.signal).toBeInstanceOf(AbortSignal);
  });

  it("首轮判定查询下推限量：role/error 过滤进 where、take 3、只取 blocks 列", async () => {
    prismaStub.messages = twoMessages();
    prismaStub.messageFindMany.mockClear();
    const svc = makeSvc({
      getSession: async () => ({ id: 1, title: "新会话" }),
      renameSession: async () => undefined,
    });
    await runGuard(svc, async () => "标题");
    const args = prismaStub.messageFindMany.mock.calls[0]?.[0];
    // 每次发送都触发该守卫：查询必须下推限量，禁止整会话 blocks 全量读回
    expect(args?.take).toBe(3);
    expect(args?.where).toMatchObject({
      sessionId: 1,
      role: { not: "system" },
      error: null,
    });
    expect(args?.select).toEqual({ blocks: true });
  });
});

/** 截断写通道断言前重置共享 prisma stub 的调用记录 */
const clearWriteCalls = () => {
  prismaStub.messageUpdate.mockClear();
  prismaStub.messageDeleteMany.mockClear();
};

/**
 * 组装 sessions stub + ChatService（editAndResend / regenerate 共用）：
 * getEffectiveModelId 返回 null 使截断后在模型解析处失败（不触网、不依赖
 * 更多 prisma 通道）；sessionOverrides 覆盖 getSession 返回值（如压缩点）
 */
const makeService = (sessionOverrides: Record<string, unknown> = {}) => {
  const sessions = {
    getSession: vi.fn().mockResolvedValue({
      id: 1,
      assistantId: null,
      compactedUpToId: null,
      // v12 隔离：getSession 返回行携带 userId（send/editAndResend 归属比对）
      userId: 1,
      ...sessionOverrides,
    }),
    getEffectiveModelId: vi.fn().mockResolvedValue(null),
    updateSummary: vi.fn().mockResolvedValue(undefined),
  };
  return {
    sessions,
    service: new ChatService(sessions as unknown as SessionRepository),
  };
};

describe("ChatService.editAndResend（编辑重发）", () => {
  const abortsOf = (service: ChatService) =>
    (service as unknown as { aborts: Map<number, AbortController> }).aborts;

  beforeEach(clearWriteCalls);

  it("改写目标 user 消息内容并删除其后尾部，失败后清理并发注册", async () => {
    prismaStub.messages = fourChatRows();
    const { service } = makeService();
    await expect(service.editAndResend(1, 1, 3, "改后的内容")).rejects.toThrow(
      "NO_MODEL",
    );
    // 仅改写 blocks：断言完整入参即证明 createdAt 等其余字段未被触碰
    expect(prismaStub.messageUpdate).toHaveBeenCalledWith({
      where: { id: 3 },
      data: {
        blocks: JSON.stringify([{ type: "text", text: "改后的内容" }]),
      },
    });
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [4] } },
    });
    expect(abortsOf(service).has(1)).toBe(false);
  });

  it("目标是 assistant（非 user）→ MESSAGE_NOT_FOUND，不触写通道", async () => {
    prismaStub.messages = fourChatRows();
    const { service } = makeService();
    await expect(service.editAndResend(1, 1, 2, "改")).rejects.toThrow(
      "MESSAGE_NOT_FOUND",
    );
    expect(prismaStub.messageUpdate).not.toHaveBeenCalled();
    expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
    expect(abortsOf(service).has(1)).toBe(false);
  });

  it("目标带 image 块：编辑只换 text 块，image 块随行保留", async () => {
    // send 落库结构（[text, ...images]）的编辑目标：多模态图片不因重发丢失
    const imageBlock = {
      type: "image",
      imagePath: "attachments/a1b2.png",
      mime: "image/png",
      name: "截图.png",
    };
    prismaStub.messages = fourChatRows().map((row) =>
      row.id === 3
        ? {
            ...row,
            blocks: JSON.stringify([
              { type: "text", text: "再问" },
              imageBlock,
            ]),
          }
        : row,
    );
    const { service } = makeService();
    await expect(service.editAndResend(1, 1, 3, "改后的内容")).rejects.toThrow(
      "NO_MODEL",
    );
    expect(prismaStub.messageUpdate).toHaveBeenCalledWith({
      where: { id: 3 },
      data: {
        blocks: JSON.stringify([
          { type: "text", text: "改后的内容" },
          imageBlock,
        ]),
      },
    });
  });

  it("目标带 skill_ref 块：⚡技能引用随行保留且前置（2026-11-01 审查快修）", async () => {
    // send 落库结构 [skill_ref…, text, ...images]：编辑换 text 后
    // skill_ref 与 image 均保留、skill_ref 前置——此前 skill_ref 被
    // 静默丢弃，编辑后续轮不再展开技能正文
    const imageBlock = {
      type: "image",
      imagePath: "attachments/a1b2.png",
      mime: "image/png",
      name: "截图.png",
    };
    prismaStub.messages = fourChatRows().map((row) =>
      row.id === 3
        ? {
            ...row,
            blocks: JSON.stringify([
              { type: "skill_ref", name: "xmf" },
              { type: "text", text: "再问" },
              imageBlock,
            ]),
          }
        : row,
    );
    const { service } = makeService();
    await expect(service.editAndResend(1, 1, 3, "改后的内容")).rejects.toThrow(
      "NO_MODEL",
    );
    expect(prismaStub.messageUpdate).toHaveBeenCalledWith({
      where: { id: 3 },
      data: {
        blocks: JSON.stringify([
          { type: "skill_ref", name: "xmf" },
          { type: "text", text: "改后的内容" },
          imageBlock,
        ]),
      },
    });
  });

  it("消息不存在 → MESSAGE_NOT_FOUND，不触写通道", async () => {
    prismaStub.messages = fourChatRows();
    const { service } = makeService();
    await expect(service.editAndResend(1, 1, 99, "改")).rejects.toThrow(
      "MESSAGE_NOT_FOUND",
    );
    expect(prismaStub.messageUpdate).not.toHaveBeenCalled();
    expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
    expect(abortsOf(service).has(1)).toBe(false);
  });

  it("并发（该会话已有进行中流）→ CONCURRENT_REQUEST，且不覆盖既有注册", async () => {
    prismaStub.messages = fourChatRows();
    const { service } = makeService();
    const existing = new AbortController();
    abortsOf(service).set(1, existing);
    await expect(service.editAndResend(1, 1, 3, "改")).rejects.toThrow(
      "CONCURRENT_REQUEST",
    );
    expect(abortsOf(service).get(1)).toBe(existing);
    expect(prismaStub.messageUpdate).not.toHaveBeenCalled();
    expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
  });

  it("压缩点在被删尾部 → 摘要与保留窗口一并清空", async () => {
    prismaStub.messages = fourChatRows();
    const { sessions, service } = makeService({ compactedUpToId: 4 });
    await expect(service.editAndResend(1, 1, 3, "改")).rejects.toThrow(
      "NO_MODEL",
    );
    // 清态路径仍是三参（kept 缺席即仓储把保留窗口两列置 null——仓储真身的
    // 落库载荷钉在 tests/ai/session-repo.test.ts 的 updateSummary 用例）
    expect(sessions.updateSummary).toHaveBeenCalledWith(1, null, null);
  });

  it("压缩点在保留区 → 摘要保留", async () => {
    prismaStub.messages = fourChatRows();
    const { sessions, service } = makeService({ compactedUpToId: 2 });
    await expect(service.editAndResend(1, 1, 3, "改")).rejects.toThrow(
      "NO_MODEL",
    );
    expect(sessions.updateSummary).not.toHaveBeenCalled();
  });
});

describe("ChatService.regenerate（截断抽取后行为不变）", () => {
  beforeEach(clearWriteCalls);

  it("删除目标 assistant 前最后一条 user 之后全部尾部并重跑流", async () => {
    prismaStub.messages = fourChatRows();
    const { service } = makeService();
    // 目标 id=2（assistant），其前最后一条 user 为 id=1 → 删 [2,3,4]
    await expect(service.regenerate(1, 1, 2)).rejects.toThrow("NO_MODEL");
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [2, 3, 4] } },
    });
    expect(prismaStub.messageUpdate).not.toHaveBeenCalled();
  });

  it("目标消息不存在或非 assistant → MESSAGE_NOT_FOUND", async () => {
    prismaStub.messages = fourChatRows();
    const { service } = makeService();
    await expect(service.regenerate(1, 1, 99)).rejects.toThrow(
      "MESSAGE_NOT_FOUND",
    );
    // id=3 是 user 而非 assistant，同样拒绝
    await expect(service.regenerate(1, 1, 3)).rejects.toThrow(
      "MESSAGE_NOT_FOUND",
    );
    expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
  });
});

/**
 * assembleContext 项目会话 base 注入（项目模块一期 spec §5）：
 * 项目会话 base = 项目指令 + 挂载专家 prompt + 能力软约束声明；
 * 非项目会话 / 项目上下文为空 / repo 缺席 → 回退助手 prompt（行为不变）。
 * 直接调私有 assembleContext 断言 systemWithSummary（本文件既有内部访问模式）。
 */
describe("ChatService.assembleContext（项目会话 base 注入）", () => {
  const modelRow = {
    id: 1,
    providerId: 2,
    modelId: "m",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
  };
  const providerRow = {
    id: 2,
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    extraHeaders: null,
  };

  const makeProjectSvc = (
    sessionOverrides: Record<string, unknown>,
    getPromptContext: () => Promise<unknown>,
  ) => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: 1,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: null,
        ...sessionOverrides,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      getWorkspace: vi.fn().mockResolvedValue(null),
    };
    const projectRepo = { getPromptContext: vi.fn(getPromptContext) };
    const service = new ChatService(
      sessions as unknown as SessionRepository,
      undefined,
      projectRepo as never,
    );
    return { projectRepo, service };
  };

  const assemble = (service: ChatService) =>
    (
      service as unknown as {
        assembleContext: (sessionId: number) => Promise<{
          systemWithSummary: string | undefined;
          history: Array<{ role: string; blocks: string }>;
        }>;
      }
    ).assembleContext(1);

  beforeEach(() => {
    vi.clearAllMocks();
    // 时间注入用例按需覆写，清空防泄漏到同 describe 其他用例
    prismaStub.messages = [];
    assembleReads.model.findUnique.mockResolvedValue(modelRow);
    assembleReads.provider.findUnique.mockResolvedValue(providerRow);
    assembleReads.assistant.findUnique.mockResolvedValue({
      id: 1,
      systemPrompt: "助手指令",
      temperature: null,
      topP: null,
      maxTokens: null,
    });
    skillScanStub.skills = [];
  });

  it("项目会话：base = 项目指令+挂载专家(预设)+会话所选助手+预设能力声明", async () => {
    // 二期 §3.7 修正：挂载集是预设——会话所选助手 prompt 叠加生效
    //（会话中切换专家即时可用），声明段为软约束引导（不再「且仅」）
    skillScanStub.skills = [
      {
        name: "技能1",
        description: "挂载技能",
        dir: "/skills/技能1",
        bodyPath: "/skills/技能1/SKILL.md",
        source: "user",
      },
    ];
    const { service } = makeProjectSvc({ projectId: 11 }, async () => ({
      projectName: "p",
      systemPrompt: "项目指令",
      boundAssistantPrompts: ["专家A", "专家B"],
      boundSkillNames: ["技能1"],
      boundConnectorNames: ["连接器1"],
    }));
    const ctx = await assemble(service);
    // base（项目指令+预设专家+会话助手+声明）之后按 P2 组装规则追加技能清单段
    expect(ctx.systemWithSummary).toBe(
      "项目指令\n\n专家A\n\n专家B\n\n助手指令\n\n【项目预设能力】\n技能：技能1\n连接器：连接器1\n以上为本项目预设能力，对话中请优先使用；用户要求使用预设外的技能或连接器时，可按需直接调用。" +
        "\n\n你可以使用以下技能（调用 read_skill 工具并传入技能名可获取完整使用指引；指引中引用的技能包内文件（如 references/jira.md）以 path 参数读取）：" +
        "\n- 技能1: 挂载技能",
    );
  });

  it("非项目会话：不查项目上下文，base 仍为助手 prompt；时间行注入最后一条 user", async () => {
    // 时间注入断言（time-context）：system 不动，最后一条 user 消息
    // blocks 头部插「当前时间：」block（前缀缓存考量见 time-context 注释）
    prismaStub.messages = [
      {
        id: 1,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "hi" }]),
        error: null,
      },
      {
        id: 2,
        sessionId: 1,
        role: "assistant",
        blocks: "[]",
        error: null,
      },
    ];
    const { projectRepo, service } = makeProjectSvc({}, async () => null);
    const ctx = await assemble(service);
    expect(ctx.systemWithSummary).toBe("助手指令");
    expect(projectRepo.getPromptContext).not.toHaveBeenCalled();
    const injected = JSON.parse(ctx.history[0].blocks);
    expect(injected[0].text).toMatch(/^当前时间：\d{4}-\d{2}-\d{2} /);
    expect(injected[1]).toEqual({ type: "text", text: "hi" });
  });

  it("项目上下文为空（无指令无专家）→ 回退助手 prompt", async () => {
    const { service } = makeProjectSvc({ projectId: 11 }, async () => ({
      projectName: "p",
      systemPrompt: null,
      boundAssistantPrompts: [],
      boundSkillNames: [],
      boundConnectorNames: [],
    }));
    const ctx = await assemble(service);
    expect(ctx.systemWithSummary).toBe("助手指令");
  });

  it("项目 repo 缺席（测试/降级）→ 项目会话回退助手 prompt", async () => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: 1,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: 11,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      getWorkspace: vi.fn().mockResolvedValue(null),
    };
    const service = new ChatService(sessions as unknown as SessionRepository);
    const ctx = await assemble(service);
    expect(ctx.systemWithSummary).toBe("助手指令");
  });
});

/**
 * 项目会话能力预设（项目模块二期 §3.7 修正：预设≠围墙）：
 * 项目会话（ask 外）工具集不做挂载硬过滤——mcp__ 全量注入、read_skill
 * 收全量启用集（预设外技能会话中按需可读）；技能清单仍按挂载集收窄
 *（system 预设聚焦）；plan_* 项目专属工具仅项目会话注入；
 * 非项目会话全量但滤 plan_*（回归锚点）。
 * registry 为模块级真实现：注册两个伪 mcp 工具断言过滤，收尾清理防泄漏。
 */
describe("ChatService.assembleContext（项目会话能力预设）", () => {
  const modelRow = {
    id: 1,
    providerId: 2,
    modelId: "m",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
  };
  const providerRow = {
    id: 2,
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    extraHeaders: null,
  };
  const assistantRow = {
    id: 1,
    systemPrompt: "助手指令",
    temperature: null,
    topP: null,
    maxTokens: null,
  };

  const makeSvc = (
    sessionOverrides: Record<string, unknown>,
    getPromptContext: () => Promise<unknown>,
  ) => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: 1,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: null,
        ...sessionOverrides,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      // 未绑定目录 → 文件四件不注入，工具集聚焦 mcp__ 与 create_skill/read_skill
      getWorkspace: vi.fn().mockResolvedValue(null),
    };
    const projectRepo = { getPromptContext: vi.fn(getPromptContext) };
    const service = new ChatService(
      sessions as unknown as SessionRepository,
      undefined,
      projectRepo as never,
    );
    return { projectRepo, service };
  };

  /** assembleContext 内部返回（本文件既有内部访问模式） */
  const assemble = (service: ChatService) =>
    (
      service as unknown as {
        assembleContext: (sessionId: number) => Promise<{
          mode: string;
          skills: Array<{ name: string }>;
          allSkills: Array<{ name: string }>;
          isProjectSession: boolean;
          agent: { workspacePath?: string };
          systemWithSummary: string | undefined;
          /** 专家团调度注入面（二期 T3）：非 team 会话为 null */
          team: { members: Array<{ id: string }> } | null;
          /** 工具分组场景门控判定输入（spec §20 项 B） */
          toolGate: ToolGroupGate;
        }>;
      }
    ).assembleContext(1);

  /** 生产同口径组装注入工具集（streamAndPersist/getUsageBreakdown 的调用式；
   *  abortSignal 仅 streamAndPersist 补入，名断言不触达 modelText） */
  const collectTools = async (service: ChatService) => {
    const ctx = await assemble(service);
    if (ctx.mode === "ask") return [];
    return (
      service as unknown as {
        collectToolDefinitions: (
          agent: { workspacePath?: string },
          skills: Array<{ name: string }>,
          isProjectSession: boolean,
          team: { members: Array<{ id: string }> } | null,
          gate: ToolGroupGate,
        ) => ToolDefinition[];
      }
    ).collectToolDefinitions(
      ctx.agent,
      ctx.allSkills,
      ctx.isProjectSession,
      ctx.team,
      ctx.toolGate,
    );
  };

  const toolNames = async (service: ChatService) =>
    (await collectTools(service)).map((def) => def.name);

  /** 伪 mcp 工具（注册进真 registry；execute 不被触达） */
  const mcpTool = (name: string): ToolDefinition => ({
    name,
    description: `伪工具 ${name}`,
    parameters: {},
    kind: "read",
    execute: async () => "ok",
  });

  const projectCtx = (overrides: Record<string, unknown> = {}) => ({
    projectName: "p",
    systemPrompt: "项目指令",
    boundAssistantPrompts: [],
    boundSkillNames: [],
    boundConnectorNames: [],
    ...overrides,
  });

  beforeAll(() => {
    registerTools([mcpTool("mcp__alpha__query"), mcpTool("mcp__beta__fetch")]);
  });
  afterAll(() => {
    unregisterTools("mcp__");
  });
  beforeEach(() => {
    vi.clearAllMocks();
    assembleReads.model.findUnique.mockResolvedValue(modelRow);
    assembleReads.provider.findUnique.mockResolvedValue(providerRow);
    assembleReads.assistant.findUnique.mockResolvedValue(assistantRow);
    skillScanStub.skills = [];
  });

  it("项目会话：mcp 工具全量注入（挂载集是预设软约束，不做硬过滤）", async () => {
    const { service } = makeSvc({ projectId: 11 }, async () =>
      projectCtx({ boundConnectorNames: ["alpha"] }),
    );
    const names = await toolNames(service);
    // 未绑定目录：文件四件缺席（create_skill 由 SkillRepository 注册，
    // 测试环境不实例化）；browser 四件经白名单在场（2026-11-01 审查快修，
    // 执行与目录无涉）；仅挂载 alpha 但 beta 也注入（预设外可按需用）
    expect(names).toEqual([
      "read_skill",
      "bash",
      "browser_snapshot",
      "browser_navigate",
      "browser_click",
      "browser_type",
      "show_widget",
      "library_search",
      "search_history",
      "mcp__alpha__query",
      "mcp__beta__fetch",
    ]);
  });

  it("项目会话：技能清单 = 启用扫描 ∩ 挂载集（system 预设聚焦），read_skill 收全量", async () => {
    skillScanStub.skills = [
      {
        name: "技能1",
        description: "挂载技能",
        dir: "/skills/技能1",
        bodyPath: "/skills/技能1/SKILL.md",
        source: "user",
      },
      {
        name: "技能2",
        description: "未挂载技能",
        dir: "/skills/技能2",
        bodyPath: "/skills/技能2/SKILL.md",
        source: "user",
      },
    ];
    const { service } = makeSvc({ projectId: 11 }, async () =>
      projectCtx({
        boundSkillNames: ["技能1"],
        boundConnectorNames: ["alpha"],
      }),
    );
    const ctx = await assemble(service);
    // 清单与声明段仅列挂载集（预设聚焦，声明不含未安装技能名）
    expect(ctx.skills.map((skill) => skill.name)).toEqual(["技能1"]);
    expect(ctx.systemWithSummary).toContain("技能：技能1");
    expect(ctx.systemWithSummary).not.toContain("技能2");
    const tools = await collectTools(service);
    expect(tools.map((def) => def.name)).toContain("read_skill");
    // 全量启用集保留挂载外技能：read_skill 工具可按需读（预设≠围墙）
    expect(ctx.allSkills.map((skill) => skill.name)).toEqual([
      "技能1",
      "技能2",
    ]);
  });

  it("项目会话挂载空连接器集 → mcp 工具仍全量（预设可为空，不隔离）", async () => {
    const { service } = makeSvc({ projectId: 11 }, async () => projectCtx());
    const names = await toolNames(service);
    expect(names).toEqual([
      "read_skill",
      "bash",
      "browser_snapshot",
      "browser_navigate",
      "browser_click",
      "browser_type",
      "show_widget",
      "library_search",
      "search_history",
      "mcp__alpha__query",
      "mcp__beta__fetch",
    ]);
  });

  it("非项目会话：工具集与技能清单全量（回归锚点）", async () => {
    skillScanStub.skills = [
      {
        name: "技能1",
        description: "d1",
        dir: "/d1",
        bodyPath: "/d1/SKILL.md",
        source: "user",
      },
      {
        name: "技能2",
        description: "d2",
        dir: "/d2",
        bodyPath: "/d2/SKILL.md",
        source: "user",
      },
    ];
    const { projectRepo, service } = makeSvc({}, async () => null);
    const ctx = await assemble(service);
    expect(ctx.isProjectSession).toBe(false);
    expect(ctx.skills.map((skill) => skill.name)).toEqual(["技能1", "技能2"]);
    expect(await toolNames(service)).toEqual([
      "read_skill",
      "bash",
      "browser_snapshot",
      "browser_navigate",
      "browser_click",
      "browser_type",
      "show_widget",
      "library_search",
      "search_history",
      "mcp__alpha__query",
      "mcp__beta__fetch",
    ]);
    expect(projectRepo.getPromptContext).not.toHaveBeenCalled();
  });

  it("ask 模式项目会话：零工具零技能，声明段保持一期挂载集口径", async () => {
    skillScanStub.skills = [
      {
        name: "技能1",
        description: "d1",
        dir: "/d1",
        bodyPath: "/d1/SKILL.md",
        source: "user",
      },
    ];
    const { service } = makeSvc({ projectId: 11, mode: "ask" }, async () =>
      projectCtx({ boundSkillNames: ["技能1"] }),
    );
    const ctx = await assemble(service);
    expect(ctx.isProjectSession).toBe(false);
    expect(ctx.skills).toEqual([]);
    expect(await toolNames(service)).toEqual([]);
    // ask 不做运行时交集（无实际工具集可对齐），声明沿用挂载集
    expect(ctx.systemWithSummary).toContain("技能：技能1");
  });

  it("SP6 运行时禁用钉住（Task 2 移交）：注入 runtimeFilter 后工具集不含禁用名，缺席不滤", async () => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: 1,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: null,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      // 绑定目录：文件四件 + bash 实际进入注入集（过滤断言才有意义）
      getWorkspace: vi
        .fn()
        .mockResolvedValue({ id: 1, name: "空间", directoryPath: "/tmp/ws" }),
    };
    const mkSvc = (runtimeFilter?: () => string[]) =>
      new ChatService(
        sessions as unknown as SessionRepository,
        undefined,
        undefined,
        undefined,
        undefined,
        runtimeFilter,
      );
    expect(await toolNames(mkSvc(() => ["bash"]))).not.toContain("bash");
    // 缺席（测试不注入）：不滤（回归锚点）
    expect(await toolNames(mkSvc())).toContain("bash");
  });
});

/**
 * 专家 2.0 运行时接线（Task 4）+ 目录出 system 批（2026-11-01）：
 * ① 绑定专家 → 附带技能并入 sessionSkills（并入 = 启用集 ∪ (扫描全集 ∩
 *   skillNames)：未启用可补入、既启用不重复、已卸载静略）；
 * ② 专家目录已从 system 段删除，改随 list_experts/recommend_expert
 *   两跳工具组注入（agent 模式且未绑专家时在场；绑定专家 / ask / plan
 *   整组缺席）。
 * 直接调私有 assembleContext（本文件既有内部访问模式）。
 */
describe("ChatService.assembleContext（专家 2.0 运行时接线）", () => {
  const modelRow = {
    id: 1,
    providerId: 2,
    modelId: "m",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
  };
  const providerRow = {
    id: 2,
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    extraHeaders: null,
  };

  const skillStub = (name: string) => ({
    name,
    description: `d-${name}`,
    dir: `/skills/${name}`,
    bodyPath: `/skills/${name}/SKILL.md`,
    source: "user" as const,
  });

  /**
   * @param sessionOverrides 会话行覆写（assistantId/mode/scenario/projectId）
   * @param opts.assistantRow findUnique 返回（null=未绑专家）
   * @param opts.skillRepo 禁用查询 stub（缺席不滤——生产同语义）；
   *  listGateStatus 可选提供（spec §20 项 B 工作流门控三列清单）
   * @param opts.projectRepo 项目上下文（非空即项目会话）
   * @param opts.runtimeFilter 运行时工具禁用清单闭包（缺席不滤——SP6 同语义）
   */
  const makeSvc = (
    sessionOverrides: Record<string, unknown>,
    opts: {
      assistantRow?: Record<string, unknown> | null;
      skillRepo?: {
        getDisabledNames: () => Promise<Set<string>>;
        listGateStatus?: () => Promise<
          Array<{ name: string; source: string; enabled: boolean }>
        >;
      };
      projectRepo?: { getPromptContext: () => Promise<unknown> };
      runtimeFilter?: () => string[];
    } = {},
  ) => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: null,
        ...sessionOverrides,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      getWorkspace: vi.fn().mockResolvedValue(null),
    };
    const service = new ChatService(
      sessions as unknown as SessionRepository,
      opts.skillRepo as never,
      opts.projectRepo as never,
      undefined,
      undefined,
      opts.runtimeFilter,
    );
    return { service };
  };

  const assemble = (service: ChatService) =>
    (
      service as unknown as {
        assembleContext: (sessionId: number) => Promise<{
          skills: Array<{ name: string }>;
          allSkills: Array<{ name: string }>;
          systemWithSummary: string | undefined;
          mode: string;
          isProjectSession: boolean;
          agent: { workspacePath?: string };
          /** 已绑专家为非 null（专家推荐工具组注入面判定输入） */
          assistantRow: { id: number } | null;
          /** 专家团调度注入面（二期 T3）：非 team 会话为 null */
          team: { members: Array<{ id: string }> } | null;
          /** 工具分组场景门控判定输入（spec §20 项 B） */
          toolGate: ToolGroupGate;
        }>;
      }
    ).assembleContext(1);

  /** 生产同口径注入工具集名（二期 T3）：第 4 参 team 与第 6 参专家
   *  推荐注入面从 ctx 取（与 getUsageBreakdown 调用式一致；modelText
   *  由 assembleContext 装配，名断言不触达） */
  const toolNames = async (service: ChatService) => {
    const ctx = await assemble(service);
    if (ctx.mode === "ask") return [];
    return (
      service as unknown as {
        collectToolDefinitions: (
          agent: { workspacePath?: string },
          skills: Array<{ name: string }>,
          isProjectSession: boolean,
          team: { members: Array<{ id: string }> } | null,
          gate: ToolGroupGate,
          expertRecommend: boolean,
        ) => ToolDefinition[];
      }
    )
      .collectToolDefinitions(
        ctx.agent,
        ctx.allSkills,
        ctx.isProjectSession,
        ctx.team,
        ctx.toolGate,
        ctx.mode === "agent" && ctx.assistantRow === null,
      )
      .map((def) => def.name);
  };

  // 生产序里推荐工具组由 assistant.repo 启动注册进 registry（本测试直
  // new ChatService 不经该序）——beforeAll 注册真工具（顺带验证注册面与
  // collectToolDefinitions 剔除逻辑对同一 name 集生效），afterAll 精确注销
  beforeAll(() => {
    registerTools([makeListExpertsTool(), makeRecommendExpertTool()]);
  });
  afterAll(() => {
    unregisterTools(LIST_TOOL_NAME);
    unregisterTools(RECOMMEND_TOOL_NAME);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    prismaStub.messages = [];
    assembleReads.model.findUnique.mockResolvedValue(modelRow);
    assembleReads.provider.findUnique.mockResolvedValue(providerRow);
    skillScanStub.skills = [];
  });

  it("绑定专家：附带技能并入（未启用补入/既启用不重复/已卸载静略）", async () => {
    // 全集 a/b/c；b 用户禁用（未启用）、c 启用、gone 不在全集（已卸载）
    skillScanStub.skills = [skillStub("a"), skillStub("b"), skillStub("c")];
    assembleReads.assistant.findUnique.mockResolvedValue({
      id: 1,
      systemPrompt: "专家指令",
      temperature: null,
      topP: null,
      maxTokens: null,
      skillNames: JSON.stringify(["b", "c", "gone"]),
    });
    const { service } = makeSvc(
      { assistantId: 1 },
      { skillRepo: { getDisabledNames: async () => new Set(["b"]) } },
    );
    const ctx = await assemble(service);
    // 并入 = 启用集 [a,c] ∪ 全集∩skillNames（b 补入、c 已在、gone 静略）
    expect(ctx.skills.map((s) => s.name)).toEqual(["a", "c", "b"]);
    // read_skill 消费集与 system 清单同源（展示=可用：禁用的 b 经专家
    // 附带既入清单也读得到）
    expect(ctx.allSkills.map((s) => s.name)).toEqual(["a", "c", "b"]);
    // 并入的 b 进 system 技能清单段，c 只出现一次，gone 不出现
    const system = ctx.systemWithSummary ?? "";
    expect(system).toContain("- b: d-b");
    expect(system.split("- c: d-c").length - 1).toBe(1);
    expect(system).not.toContain("gone");
  });

  it("未绑专家 agent 会话：system 零目录注入，两跳工具组在场（目录出 system 批）", async () => {
    const { service } = makeSvc({ assistantId: null });
    const ctx = await assemble(service);
    // 无助手 prompt/无技能/个性化默认 → system 整体 undefined（目录段
    // 删除后不再单独成段）
    expect(ctx.systemWithSummary).toBeUndefined();
    const names = await toolNames(service);
    // 目录随 list_experts 工具结果两跳注入，推荐卡工具同组在场
    expect(names).toContain("list_experts");
    expect(names).toContain("recommend_expert");
  });

  it("注入位置：个性化段（含技能清单）之后为场景段（目录段已删）", async () => {
    skillScanStub.skills = [skillStub("s1")];
    const { service } = makeSvc({
      assistantId: null,
      scenario: "coding",
    });
    const ctx = await assemble(service);
    const system = ctx.systemWithSummary ?? "";
    const skillIdx = system.indexOf("你可以使用以下技能");
    const scenarioIdx = system.indexOf("当前处于代码开发场景");
    expect(skillIdx).toBeGreaterThanOrEqual(0);
    expect(scenarioIdx).toBeGreaterThan(skillIdx);
    expect(system).not.toContain("【专家目录】");
  });

  it("绑定专家 / plan：system 不含目录段，两跳工具组整组缺席", async () => {
    // 已绑专家（agent 模式）
    assembleReads.assistant.findUnique.mockResolvedValue({
      id: 1,
      systemPrompt: "专家指令",
      temperature: null,
      topP: null,
      maxTokens: null,
    });
    const boundSvc = makeSvc({ assistantId: 1 }).service;
    const bound = await assemble(boundSvc);
    expect(bound.systemWithSummary).not.toContain("【专家目录】");
    expect(await toolNames(boundSvc)).not.toContain("recommend_expert");
    expect(await toolNames(boundSvc)).not.toContain("list_experts");
    // 未绑专家但 ask 模式：工具集整体为空（上游零工具，无目录段）
    const askCtx = await assemble(
      makeSvc({ assistantId: null, mode: "ask" }).service,
    );
    expect(askCtx.systemWithSummary).toBeUndefined();
    expect(askCtx.systemWithSummary ?? "").not.toContain("【专家目录】");
    // 未绑专家但 plan 模式：注入计划指令段（string），工具组同缺席
    const planSvc = makeSvc({ assistantId: null, mode: "plan" }).service;
    const planCtx = await assemble(planSvc);
    expect(planCtx.systemWithSummary ?? "").not.toContain("【专家目录】");
    expect(await toolNames(planSvc)).not.toContain("recommend_expert");
    expect(await toolNames(planSvc)).not.toContain("list_experts");
  });

  it("禁用 recommend_expert：单名消失（list_experts 仍在），system 无目录指示", async () => {
    const { service } = makeSvc(
      { assistantId: null },
      { runtimeFilter: () => ["recommend_expert"] },
    );
    const ctx = await assemble(service);
    // system 侧本批已零注入；工具侧禁用=对模型不存在（filterDisabledTools
    // 逐名收口，list_experts 不受连带）
    expect(ctx.systemWithSummary).toBeUndefined();
    const names = await toolNames(service);
    expect(names).not.toContain("recommend_expert");
    expect(names).toContain("list_experts");
  });

  it("browser 四件未绑定目录也在场（2026-11-01 审查快修：执行按 sessionId 解析与目录无涉）", async () => {
    // 未绑定目录（agent.workspacePath undefined）走无工作空间白名单——
    // browser_* 前缀放行，右栏浏览器操控不再被连带剔除
    const names = await toolNames(makeSvc({ assistantId: null }).service);
    expect(names).toContain("browser_snapshot");
    expect(names).toContain("browser_navigate");
    expect(names).toContain("browser_click");
    expect(names).toContain("browser_type");
  });

  it("项目会话：挂载集收窄优先，专家附带技能不并入", async () => {
    skillScanStub.skills = [skillStub("s1"), skillStub("s2")];
    assembleReads.assistant.findUnique.mockResolvedValue({
      id: 1,
      systemPrompt: "专家指令",
      temperature: null,
      topP: null,
      maxTokens: null,
      skillNames: JSON.stringify(["s2"]),
    });
    const { service } = makeSvc(
      { assistantId: 1, projectId: 11 },
      {
        projectRepo: {
          getPromptContext: async () => ({
            projectName: "p",
            systemPrompt: "项目指令",
            boundAssistantPrompts: [],
            boundSkillNames: ["s1"],
            boundConnectorNames: [],
          }),
        },
      },
    );
    const ctx = await assemble(service);
    // isolation 分支胜出：清单 = 启用扫描 ∩ 挂载集，专家附带 s2 不并入
    expect(ctx.skills.map((s) => s.name)).toEqual(["s1"]);
    // 项目会话 read_skill 消费集维持挂载收窄前的全量启用扫描集
    expect(ctx.allSkills.map((s) => s.name)).toEqual(["s1", "s2"]);
    expect(ctx.systemWithSummary).not.toContain("d-s2");
  });

  /** 专家团助手行（二期 T2：expertType team + members 为 JSON 原始字符串列） */
  const teamAssistantRow = () => ({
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
        systemPrompt: "宏观分析……",
      },
      {
        id: "risk-officer",
        name: "严守仓",
        profession: "风控官",
        systemPrompt: "风控审查……",
      },
    ]),
  });

  it("专家团会话：base 换主理人组装（成员清单行+铁律）；非 team 为裸 prompt", async () => {
    assembleReads.assistant.findUnique.mockResolvedValue(teamAssistantRow());
    const ctx = await assemble(makeSvc({ assistantId: 1 }).service);
    const system = ctx.systemWithSummary ?? "";
    expect(system).toContain("你是交易团主理人。");
    expect(system).toContain("macro-analyst｜顾大局（宏观分析师）");
    expect(system).toContain("risk-officer｜严守仓（风控官）");
    expect(system).toContain("严禁");
    expect(system).toContain("dispatch");
    // 非 team：expertType null / "agent"（即使带 members 列）均为裸 prompt
    //（以 expertType==="team" 判别——T1 信息项：toRecord 恒数组不可依赖）
    assembleReads.assistant.findUnique.mockResolvedValue({
      ...teamAssistantRow(),
      expertType: null,
      members: null,
    });
    const bare = await assemble(makeSvc({ assistantId: 1 }).service);
    expect(bare.systemWithSummary).toBe("你是交易团主理人。");
    assembleReads.assistant.findUnique.mockResolvedValue({
      ...teamAssistantRow(),
      expertType: "agent",
    });
    const agent = await assemble(makeSvc({ assistantId: 1 }).service);
    expect(agent.systemWithSummary).toBe("你是交易团主理人。");
  });

  it("禁用 dispatch：铁律段与工具说明不组装（对照禁用 bash 时铁律段仍在）", async () => {
    assembleReads.assistant.findUnique.mockResolvedValue(teamAssistantRow());
    const disabled = await assemble(
      makeSvc({ assistantId: 1 }, { runtimeFilter: () => ["dispatch"] })
        .service,
    );
    const system = disabled.systemWithSummary ?? "";
    expect(system).not.toContain("【协作铁律】");
    expect(system).not.toContain("dispatch");
    expect(system).toContain("macro-analyst"); // 成员清单仍在（展示语义）
    // 其他工具禁用不影响铁律段（门控只对 dispatch 生效）
    const other = await assemble(
      makeSvc({ assistantId: 1 }, { runtimeFilter: () => ["bash"] }).service,
    );
    expect(other.systemWithSummary ?? "").toContain("【协作铁律】");
  });

  it("项目会话 + 专家团：主理人组装嵌入助手槽位，项目指令段保留", async () => {
    skillScanStub.skills = [skillStub("s1")];
    assembleReads.assistant.findUnique.mockResolvedValue(teamAssistantRow());
    const { service } = makeSvc(
      { assistantId: 1, projectId: 11 },
      {
        projectRepo: {
          getPromptContext: async () => ({
            projectName: "p",
            systemPrompt: "项目指令",
            boundAssistantPrompts: [],
            boundSkillNames: ["s1"],
            boundConnectorNames: [],
          }),
        },
      },
    );
    const ctx = await assemble(service);
    const system = ctx.systemWithSummary ?? "";
    // 嵌入而非替换：项目指令段与主理人组装（成员清单+铁律）同在
    expect(system).toContain("项目指令");
    expect(system).toContain("你是交易团主理人。");
    expect(system).toContain("macro-analyst｜顾大局（宏观分析师）");
    expect(system).toContain("【协作铁律】");
    // 槽位顺序：项目指令在前、主理人组装在后（buildProjectSystemBase 段序）
    expect(system.indexOf("项目指令")).toBeLessThan(
      system.indexOf("【团队成员】"),
    );
  });

  it("ask 模式 + 专家团：零工具 → 铁律段与工具说明不组装（成员清单保留）", async () => {
    assembleReads.assistant.findUnique.mockResolvedValue(teamAssistantRow());
    const ctx = await assemble(
      makeSvc({ assistantId: 1, mode: "ask" }).service,
    );
    const system = ctx.systemWithSummary ?? "";
    expect(system).toContain("macro-analyst｜顾大局（宏观分析师）");
    expect(system).not.toContain("严禁"); // 铁律缺席
    expect(system).not.toContain("dispatch");
    // ask 零工具本就空集（调用方在 collectToolDefinitions 前短路）
    expect(
      await toolNames(makeSvc({ assistantId: 1, mode: "ask" }).service),
    ).toEqual([]);
  });

  it("专家团会话（T3）：工具集注入 dispatch；非 team 会话不含", async () => {
    assembleReads.assistant.findUnique.mockResolvedValue(teamAssistantRow());
    const team = await toolNames(makeSvc({ assistantId: 1 }).service);
    expect(team).toContain("dispatch");
    // 非 team：expertType "agent"（带 members 列）与未绑专家均不含
    assembleReads.assistant.findUnique.mockResolvedValue({
      ...teamAssistantRow(),
      expertType: "agent",
    });
    expect(await toolNames(makeSvc({ assistantId: 1 }).service)).not.toContain(
      "dispatch",
    );
    assembleReads.assistant.findUnique.mockResolvedValue(null);
    expect(
      await toolNames(makeSvc({ assistantId: null }).service),
    ).not.toContain("dispatch");
  });

  it("禁用 dispatch：工具集缺席（SP6 禁用=对模型不存在，与铁律段同口径）", async () => {
    assembleReads.assistant.findUnique.mockResolvedValue(teamAssistantRow());
    const disabled = await toolNames(
      makeSvc({ assistantId: 1 }, { runtimeFilter: () => ["dispatch"] })
        .service,
    );
    expect(disabled).not.toContain("dispatch");
    // 其他工具禁用不影响注入（门控只对 dispatch 生效）
    const other = await toolNames(
      makeSvc({ assistantId: 1 }, { runtimeFilter: () => ["bash"] }).service,
    );
    expect(other).toContain("dispatch");
  });

  it("contextWindow 空配置兜底 128K（2026-11-01 裁定）：usage 拆解按 131072 生效值", async () => {
    // modelRow 夹具 contextWindow: null（存量未配置形态）——截断/压缩/
    // 面板分母三消费同源兜底，不再回落 null（截断失效根因）。
    // userId: 1——getUsageBreakdown 走 assembleContext(1, 1) 双参，
    // session.userId 缺省 undefined 会被归属校验拒（SESSION_NOT_FOUND）
    const { service } = makeSvc({ assistantId: null, userId: 1 });
    const breakdown = await (
      service as unknown as {
        getUsageBreakdown: (
          sessionId: number,
          userId: number,
        ) => Promise<{ contextWindow: number | null } | null>;
      }
    ).getUsageBreakdown(1, 1);
    expect(breakdown).not.toBeNull();
    expect(breakdown?.contextWindow).toBe(131072);
  });

  it("provider 级默认上下文窗口：三层优先级 model 显式 > provider 默认 > 全局兜底", async () => {
    const usageWindow = async () =>
      (
        await (
          makeSvc({ assistantId: null, userId: 1 }).service as unknown as {
            getUsageBreakdown: (
              sessionId: number,
              userId: number,
            ) => Promise<{ contextWindow: number | null } | null>;
          }
        ).getUsageBreakdown(1, 1)
      )?.contextWindow;
    // 双空：回落全局兜底 131072
    expect(await usageWindow()).toBe(131072);
    // provider 默认 32768（本地小窗部署形态）
    assembleReads.provider.findUnique.mockResolvedValue({
      ...providerRow,
      contextWindow: 32768,
    });
    expect(await usageWindow()).toBe(32768);
    // model 显式 65536 压过 provider 默认
    assembleReads.model.findUnique.mockResolvedValue({
      ...modelRow,
      contextWindow: 65536,
    });
    expect(await usageWindow()).toBe(65536);
  });

  it("成员调度累计（可观测性批）：llmCallEvent meta 行聚合为 member 字段；无行不携带", async () => {
    const usageOf = async () =>
      await (
        makeSvc({ assistantId: null, userId: 1 }).service as unknown as {
          getUsageBreakdown: (
            sessionId: number,
            userId: number,
          ) => Promise<{
            truncated?: boolean;
            truncatedMessages?: number;
            member?: {
              calls: number;
              inputTokens: number;
              outputTokens: number;
            };
          } | null>;
        }
      ).getUsageBreakdown(1, 1);
    // 无成员调用：不携带 member（其余字段照常）
    prismaStub.llmCallEventFindMany.mockResolvedValueOnce([]);
    const empty = await usageOf();
    expect(empty?.member).toBeUndefined();
    expect(typeof empty?.truncated).toBe("boolean");
    // 两行成员埋点 → calls/tokens 累加
    prismaStub.llmCallEventFindMany.mockResolvedValueOnce([
      { inputTokens: 100, outputTokens: 40 },
      { inputTokens: 30, outputTokens: 10 },
    ]);
    const withMember = await usageOf();
    expect(withMember?.member).toEqual({
      calls: 2,
      inputTokens: 130,
      outputTokens: 50,
    });
    // 查询口径：scene=chat + 会话归属 + meta 非空（成员补全埋点行）
    expect(prismaStub.llmCallEventFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          scene: "chat",
          sessionId: 1,
          meta: { not: null },
        },
      }),
    );
  });
});

/**
 * 工具分组场景门控（spec §20 项 B）：工作流六件套/专家两件套按会话场景
 * 与 workflow-creator 技能状态挂载；与 SP6 disabledTools 两层叠加（场景
 * 门控先、用户禁用后）。伪门控组工具注册进真 registry（mcp 伪工具同款
 * 先例——门控是注册表无关的名字过滤），afterAll 逐名反注册防污染同文件
 * 其他套件的精确名单断言。
 */
describe("ChatService.collectToolDefinitions（工具分组场景门控）", () => {
  const modelRow = {
    id: 1,
    providerId: 2,
    modelId: "m",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
  };
  const providerRow = {
    id: 2,
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    extraHeaders: null,
  };

  /** skillRepo stub：禁用集 + 门控三列清单双通道（spec §20 项 B 判定输入；
   *  workflow-creator 行按 source/enabled 组态提供，其余技能行陪跑） */
  const skillRepoWith = (
    creator: { source: string; enabled: boolean } | null,
    disabled: string[] = [],
  ) => ({
    getDisabledNames: async () => new Set(disabled),
    listGateStatus: async () => [
      { name: "skill-creator", source: "builtin", enabled: true },
      ...(creator ? [{ name: "workflow-creator", ...creator }] : []),
    ],
  });

  const makeSvc = (
    sessionOverrides: Record<string, unknown>,
    opts: {
      skillRepo?: ReturnType<typeof skillRepoWith>;
      runtimeFilter?: () => string[];
    } = {},
  ) => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: null,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: null,
        scenario: null,
        ...sessionOverrides,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      // 绑定目录：工作流组等工具在未绑定目录时本就不注入（workspaceScoped
      // 白名单前置层），门控测试须绑定目录才能观测到门控组差异
      getWorkspace: vi.fn().mockResolvedValue({
        id: 1,
        directoryPath: `/tmp/tianshu-gate-ws-${process.pid}`,
      }),
    };
    const service = new ChatService(
      sessions as unknown as SessionRepository,
      opts.skillRepo as never,
      undefined,
      undefined,
      undefined,
      opts.runtimeFilter,
    );
    return { service };
  };

  const assemble = (service: ChatService) =>
    (
      service as unknown as {
        assembleContext: (sessionId: number) => Promise<{
          mode: string;
          agent: { workspacePath?: string };
          allSkills: Array<{ name: string }>;
          isProjectSession: boolean;
          team: { members: Array<{ id: string }> } | null;
          toolGate: ToolGroupGate;
          systemWithSummary?: string;
        }>;
      }
    ).assembleContext(1);

  const toolNames = async (service: ChatService) => {
    const ctx = await assemble(service);
    if (ctx.mode === "ask") return [];
    return collectDefs(service, ctx).map((def) => def.name);
  };

  /** 反射调 private collectToolDefinitions（read_skill 钩子用例需取工具真身） */
  const collectDefs = (
    service: ChatService,
    ctx: Awaited<ReturnType<typeof assemble>>,
  ) =>
    (
      service as unknown as {
        collectToolDefinitions: (
          agent: { workspacePath?: string },
          skills: Array<{ name: string }>,
          isProjectSession: boolean,
          team: { members: Array<{ id: string }> } | null,
          gate: ToolGroupGate,
        ) => ToolDefinition[];
      }
    ).collectToolDefinitions(
      ctx.agent,
      ctx.allSkills,
      ctx.isProjectSession,
      ctx.team,
      ctx.toolGate,
    );

  /** 伪门控组工具（注册进真 registry；execute 不被触达） */
  const gatedTool = (name: string): ToolDefinition => ({
    name,
    description: `伪工具 ${name}`,
    parameters: {},
    kind: "read",
    execute: async () => "ok",
  });
  const WORKFLOW_SIX = [
    "workflow_write",
    "workflow_read",
    "workflow_read",
    "workflow_write",
    "run_workflow",
    "get_workflow_run",
  ];

  beforeAll(() => {
    registerTools([
      ...WORKFLOW_SIX.map(gatedTool),
      gatedTool("create_expert"),
      gatedTool("update_expert"),
      gatedTool("create_schedule"),
    ]);
  });
  afterAll(() => {
    for (const name of [
      ...WORKFLOW_SIX,
      "create_expert",
      "update_expert",
      "create_schedule",
    ]) {
      unregisterTools(name);
    }
  });
  beforeEach(() => {
    vi.clearAllMocks();
    assembleReads.model.findUnique.mockResolvedValue(modelRow);
    assembleReads.provider.findUnique.mockResolvedValue(providerRow);
    assembleReads.assistant.findUnique.mockResolvedValue(null);
    skillScanStub.skills = [];
  });

  it("automation 场景会话：工作流六件套注入（gate 判定输入随 ctx 携带）", async () => {
    const { service } = makeSvc({ scenario: "automation" });
    const ctx = await assemble(service);
    expect(ctx.toolGate.scenario).toBe("automation");
    expect(ctx.toolGate.workflowCreatorEnabled).toBe(false);
    const names = await toolNames(service);
    expect(names).toEqual(expect.arrayContaining(WORKFLOW_SIX));
  });

  it("daily 场景会话：工作流组与专家组均不注入（核心组照旧）", async () => {
    const names = await toolNames(makeSvc({ scenario: "daily" }).service);
    for (const wf of WORKFLOW_SIX) {
      expect(names).not.toContain(wf);
    }
    expect(names).not.toContain("create_expert");
    expect(names).not.toContain("update_expert");
    // 核心组不受场景门控（绑定目录下 file5/browser4/web 三系全在；
    // create_skill 由 SkillRepository 构造注册，测试环境缺席属正常）
    expect(names).toEqual(
      expect.arrayContaining([
        "read",
        "write",
        "ls",
        "grep",
        "rm",
        "browser_snapshot",
        "browser_navigate",
        "browser_click",
        "browser_type",
        "browse",
        "fetch",
        "bash",
        "read_skill",
      ]),
    );
  });

  it("workflow-creator 用户侧安装且启用（daily 场景）：开门注入；内置态（自愈安装 enabled 默认 true）不开门", async () => {
    // 非内置（market/local 安装）且启用：开门
    const userSide = makeSvc(
      { scenario: "daily" },
      { skillRepo: skillRepoWith({ source: "market", enabled: true }) },
    );
    expect(
      (await assemble(userSide.service)).toolGate.workflowCreatorEnabled,
    ).toBe(true);
    expect(await toolNames(userSide.service)).toContain("workflow_write");
    // 内置且 enabled（启动自愈安装的默认态）：不开门（F1 裁定——否则
    // 门控失效，daily/design 会话恒注入工作流组）
    const builtin = makeSvc(
      { scenario: "daily" },
      { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
    );
    expect(
      (await assemble(builtin.service)).toolGate.workflowCreatorEnabled,
    ).toBe(false);
    expect(await toolNames(builtin.service)).not.toContain("workflow_write");
    // 用户侧安装但被禁用：同样不开门
    const disabled = makeSvc(
      { scenario: "daily" },
      { skillRepo: skillRepoWith({ source: "market", enabled: false }) },
    );
    expect(
      (await assemble(disabled.service)).toolGate.workflowCreatorEnabled,
    ).toBe(false);
  });

  it("内置不开门时 coding 场景照旧开门（逃生门=场景，非技能态）", async () => {
    const names = await toolNames(
      makeSvc(
        { scenario: "coding" },
        { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
      ).service,
    );
    expect(names).toContain("workflow_write");
  });

  it("会话内 read_skill 读 workflow-creator：自此开门（使用即意图信号，builtin 态照开——恢复被自愈纠 source 熄灭的技能信号）", async () => {
    skillScanStub.skills = [
      {
        name: "workflow-creator",
        description: "指导创建工作流",
        dir: fileURLToPath(
          new URL(
            "../../electron/resources/builtin-skills/workflow-creator/",
            import.meta.url,
          ),
        ),
        bodyPath: fileURLToPath(
          new URL(
            "../../electron/resources/builtin-skills/workflow-creator/SKILL.md",
            import.meta.url,
          ),
        ),
        source: "user",
      },
    ];
    const { service } = makeSvc(
      { scenario: "daily" },
      { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
    );
    // builtin 态（f49349d7 自愈纠 source 后的常态）：初始不开门
    expect((await assemble(service)).toolGate.workflowCreatorEnabled).toBe(
      false,
    );
    // 从工具集取 read_skill 执行读取（模型行为的等价物）
    const readSkill = collectDefs(service, await assemble(service)).find(
      (d) => d.name === "read_skill",
    );
    const out = await readSkill!.execute(
      { workspacePath: `/tmp/tianshu-gate-ws-${process.pid}`, sessionId: 1 },
      { name: "workflow-creator" },
    );
    expect(out).toContain("# 工作流创作指南");
    expect(out).toContain("工作流工具"); // 意图尾注在场
    // 该会话自此开门、工具组挂载
    expect((await assemble(service)).toolGate.workflowCreatorEnabled).toBe(
      true,
    );
    expect(await toolNames(service)).toContain("workflow_write");
  });

  it("读非 workflow-creator 技能不触发开门（意图信号按技能名精确）", async () => {
    skillScanStub.skills = [
      {
        name: "deploy",
        description: "部署",
        dir: `/tmp/tianshu-gate-ws-${process.pid}`,
        // 正文内容与判定无关，仅 bodyPath 可读即可
        bodyPath: fileURLToPath(
          new URL(
            "../../electron/resources/builtin-skills/workflow-creator/SKILL.md",
            import.meta.url,
          ),
        ),
        source: "user",
      },
    ];
    const { service } = makeSvc(
      { scenario: "daily" },
      { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
    );
    const readSkill = collectDefs(service, await assemble(service)).find(
      (d) => d.name === "read_skill",
    );
    await readSkill!.execute(
      { workspacePath: `/tmp/tianshu-gate-ws-${process.pid}`, sessionId: 1 },
      { name: "deploy" },
    );
    expect((await assemble(service)).toolGate.workflowCreatorEnabled).toBe(
      false,
    );
  });

  it("skillRepo 窄 stub（无 listGateStatus，测试缺省形态）：视为未启用", async () => {
    const { service } = makeSvc(
      { scenario: "daily" },
      {
        skillRepo: {
          getDisabledNames: async () => new Set<string>(),
        } as never,
      },
    );
    expect((await assemble(service)).toolGate.workflowCreatorEnabled).toBe(
      false,
    );
  });

  it("绑定专家会话：create/update_expert 注入；未绑定缺席", async () => {
    const bound = await toolNames(makeSvc({ assistantId: 1 }).service);
    expect(bound).toContain("create_expert");
    expect(bound).toContain("update_expert");
    expect(
      await toolNames(makeSvc({ assistantId: null }).service),
    ).not.toContain("create_expert");
  });

  it("两层叠加：场景放行 + 用户禁用 → 工具不注入（场景门控先、禁用后）", async () => {
    const names = await toolNames(
      makeSvc(
        { scenario: "coding" },
        { runtimeFilter: () => ["workflow_write"] },
      ).service,
    );
    expect(names).not.toContain("workflow_write");
    // 同场景其余五件套不受连带（用户禁用是逐工具语义）
    expect(names).toContain("run_workflow");
  });

  // ---------- 工作流挂载元说明（未挂载时 system 注入解锁路径指引） ----------

  /** 技能集内造 workflow-creator（dir/bodyPath 指真内置目录，1988 用例同款） */
  const creatorSkill = () => ({
    name: "workflow-creator",
    description: "指导创建工作流",
    dir: fileURLToPath(
      new URL(
        "../../electron/resources/builtin-skills/workflow-creator/",
        import.meta.url,
      ),
    ),
    bodyPath: fileURLToPath(
      new URL(
        "../../electron/resources/builtin-skills/workflow-creator/SKILL.md",
        import.meta.url,
      ),
    ),
    source: "user" as const,
  });

  it("挂载元说明：daily 场景未挂载且 workflow-creator 可读 → system 注入挂载路径指引", async () => {
    skillScanStub.skills = [creatorSkill()];
    const ctx = await assemble(
      makeSvc(
        { scenario: "daily" },
        { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
      ).service,
    );
    expect(ctx.systemWithSummary).toContain("【工作流工具挂载】");
    expect(ctx.systemWithSummary).toContain("workflow-creator");
  });

  it("挂载元说明：automation 场景已挂载 → 不注入（指引只在未挂载时出现）", async () => {
    skillScanStub.skills = [creatorSkill()];
    const ctx = await assemble(
      makeSvc(
        { scenario: "automation" },
        { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
      ).service,
    );
    expect(ctx.systemWithSummary ?? "").not.toContain("【工作流工具挂载】");
  });

  it("挂载元说明：ask 模式 → 不注入（零工具语境指引无意义）", async () => {
    skillScanStub.skills = [creatorSkill()];
    const ctx = await assemble(
      makeSvc({ mode: "ask", scenario: "daily" }).service,
    );
    expect(ctx.systemWithSummary ?? "").not.toContain("【工作流工具挂载】");
  });

  it("挂载元说明：workflow-creator 不在可读技能集（禁用态）→ 不注入（指引指向 read_skill 死路）", async () => {
    skillScanStub.skills = [];
    const ctx = await assemble(
      makeSvc(
        { scenario: "daily" },
        {
          skillRepo: skillRepoWith(null, ["workflow-creator"]),
        },
      ).service,
    );
    expect(ctx.systemWithSummary ?? "").not.toContain("【工作流工具挂载】");
  });

  it("挂载元说明：read_skill 被安全中心禁用 → 不注入（目录段 G1 门控同款联动）", async () => {
    skillScanStub.skills = [creatorSkill()];
    const ctx = await assemble(
      makeSvc(
        { scenario: "daily" },
        {
          skillRepo: skillRepoWith({ source: "builtin", enabled: true }),
          runtimeFilter: () => ["read_skill"],
        },
      ).service,
    );
    expect(ctx.systemWithSummary ?? "").not.toContain("【工作流工具挂载】");
  });

  // ---------- 未绑定目录会话的工作流五件豁免（工作空间门与场景门独立） ----------

  it("未绑定目录 + 意图开门：五件注入（用户级 DB 实体不依赖工作空间），run_workflow 仍缺席（试运行需工作空间语境）", async () => {
    skillScanStub.skills = [creatorSkill()];
    const names = await toolNames(
      makeSvc(
        { scenario: "daily", workspaceId: null },
        { skillRepo: skillRepoWith({ source: "market", enabled: true }) },
      ).service,
    );
    expect(names).toContain("workflow_write");
    expect(names).toContain("workflow_read");
    expect(names).toContain("workflow_read");
    expect(names).toContain("workflow_write");
    expect(names).toContain("get_workflow_run");
    expect(names).not.toContain("run_workflow");
  });

  it("未绑定目录 + 未开门：五件照旧缺席（工作空间豁免不绕过场景门控）", async () => {
    skillScanStub.skills = [];
    const names = await toolNames(
      makeSvc(
        { scenario: "daily", workspaceId: null },
        { skillRepo: skillRepoWith({ source: "builtin", enabled: true }) },
      ).service,
    );
    expect(names).not.toContain("workflow_write");
    expect(names).not.toContain("run_workflow");
  });

  it("未绑定目录：create_schedule 经白名单挂载（独立于工作流门控——落库走默认空间兜底）", async () => {
    const names = await toolNames(
      makeSvc(
        { scenario: "daily", workspaceId: null },
        { skillRepo: skillRepoWith(null) },
      ).service,
    );
    expect(names).toContain("create_schedule");
  });
});

/**
 * SP6 系统授权 IPC（spec §4）：full 会话总览/一键收回 + 工具记忆查看/撤销。
 * ipcMain.handle 为模块级 vi.fn：每次构造累积注册，取该通道最近一次注册的
 * handler 直调（渲染层 invoke 的等价最小面）。
 */
describe("ChatService 系统授权 IPC（SP6 spec §4）", () => {
  /** 该通道最近一次注册的 handler（对应本测试刚构造的 service） */
  const handlerOf = (channel: string) => {
    const calls = (ipcMain.handle as unknown as Mock).mock.calls.filter(
      ([name]) => name === channel,
    );
    const latest = calls[calls.length - 1];
    if (!latest) {
      throw new Error(`IPC 未注册: ${channel}`);
    }
    return latest[1] as (...args: unknown[]) => unknown;
  };

  /** 标题/空间名查询 stub：值为 "fail" 时抛错（断言回落文案），缺省查无行 */
  const grantSessions = (
    titles: Record<number, string | "fail">,
    workspaces: Record<number, string | "fail"> = {},
  ) => ({
    getSession: async (id: number) => {
      const title = titles[id];
      if (title === "fail") throw new Error("会话查询失败");
      return title === undefined ? null : { title };
    },
    getWorkspace: async (id: number) => {
      const name = workspaces[id];
      if (name === "fail") throw new Error("工作空间查询失败");
      return name === undefined ? null : { name };
    },
  });

  /** 构造 service：auditSink 缺省捕获审计事件，permissions 私有 store 直达 */
  const makeGrantSvc = (
    sessions: ReturnType<typeof grantSessions>,
    withAuditSink = true,
  ) => {
    const auditEvents: SecurityEvent[] = [];
    const service = new ChatService(
      sessions as unknown as SessionRepository,
      undefined,
      undefined,
      withAuditSink ? (event) => auditEvents.push(event) : undefined,
    );
    return {
      auditEvents,
      // P1-7 拆分后 store 随 permission 域迁入 ChatPermissionCenter
      // （chat.service.ts private permissionCenter.store）——直达链跟进
      permissions: (
        service as unknown as {
          permissionCenter: { store: PermissionStore };
        }
      ).permissionCenter.store,
    };
  };

  beforeEach(() => {
    prismaStub.toolPermissions = [];
    prismaStub.toolPermissionFindMany.mockClear();
    prismaStub.toolPermissionFindUnique.mockClear();
    prismaStub.toolPermissionFindFirst.mockClear();
    prismaStub.toolPermissionDelete.mockClear();
    prismaStub.toolPermissionDeleteMany.mockClear();
    prismaStub.workspaceFindMany.mockClear();
  });

  it("listFullGrants：只列 full 会话并 join 标题；查询失败行回落「会话 #id」不整表失败", async () => {
    const svc = makeGrantSvc(grantSessions({ 1: "任务A", 3: "任务C" }));
    svc.permissions.set(1, "full");
    svc.permissions.set(2, "full"); // 查无行（mock titles 无该键）→ 回落文案
    svc.permissions.set(3, "full");
    svc.permissions.set(4, "default"); // 非 full 不列出
    const list = (await handlerOf("permission:listFullGrants")()) as Array<{
      sessionId: number;
      title: string;
    }>;
    expect(list).toEqual([
      { sessionId: 1, title: "任务A" },
      { sessionId: 2, title: "会话 #2" },
      { sessionId: 3, title: "任务C" },
    ]);
  });

  it("revokeAllFull：全部 set 回 default 并审计 count；空集再调 no-op 不审计", async () => {
    const svc = makeGrantSvc(grantSessions({}));
    svc.permissions.set(1, "full");
    svc.permissions.set(2, "full");
    await handlerOf("permission:revokeAllFull")();
    expect(svc.permissions.get(1)).toBe("default");
    expect(svc.permissions.get(2)).toBe("default");
    expect(svc.auditEvents).toEqual([
      {
        eventType: "permission.full-revoked",
        decision: "info",
        detail: { count: 2 },
      },
    ]);
    // 再调（已空）：no-op 不再审计
    await handlerOf("permission:revokeAllFull")();
    expect(svc.auditEvents).toHaveLength(1);
  });

  it("revokeAllFull：auditSink 缺席（未接线）静默照常收回", async () => {
    const svc = makeGrantSvc(grantSessions({}), false);
    svc.permissions.set(1, "full");
    await handlerOf("permission:revokeAllFull")();
    expect(svc.permissions.get(1)).toBe("default");
  });

  it("listRemembered：按时间倒序并 join 工作空间名；join 失败行回落 #workspaceId", async () => {
    prismaStub.toolPermissions = [
      {
        id: 7,
        workspaceId: 5,
        toolName: "bash",
        createdAt: new Date("2026-09-01T08:00:00Z"),
      },
      {
        id: 8,
        workspaceId: 6,
        toolName: "write",
        createdAt: new Date("2026-09-02T08:00:00Z"),
      },
    ];
    makeGrantSvc(grantSessions({}, { 5: "我的空间", 6: "fail" }));
    const list = (await handlerOf("permission:listRemembered")(
      null,
      TOKEN,
    )) as Array<{
      id: number;
      workspaceName: string;
      toolName: string;
      createdAt: string;
    }>;
    // v12：先收敛本人空间 id，再限定 toolPermission 范围
    expect(prismaStub.workspaceFindMany).toHaveBeenCalledWith({
      where: { userId: 1 },
      select: { id: true },
    });
    expect(prismaStub.toolPermissionFindMany).toHaveBeenCalledWith({
      where: { workspaceId: { in: [5, 6] } },
      orderBy: { createdAt: "desc" },
    });
    // 参数级审批批：pattern/lastUsedAt 增量可选段随行透出
    expect(list).toEqual([
      {
        id: 7,
        workspaceName: "我的空间",
        toolName: "bash",
        createdAt: "2026-09-01T08:00:00.000Z",
        pattern: undefined,
        lastUsedAt: null,
      },
      {
        id: 8,
        workspaceName: "#6",
        toolName: "write",
        createdAt: "2026-09-02T08:00:00.000Z",
        pattern: undefined,
        lastUsedAt: null,
      },
    ]);
  });

  it("revokeRemembered：删单行并审计 tool/workspace；不存在 id 幂等 no-op 不审计", async () => {
    prismaStub.toolPermissions = [
      {
        id: 7,
        workspaceId: 5,
        toolName: "bash",
        createdAt: new Date(),
      },
    ];
    const svc = makeGrantSvc(grantSessions({}, { 5: "我的空间" }));
    await handlerOf("permission:revokeRemembered")(null, 7, TOKEN);
    // v12：findFirst 限定本人空间（非本人空间的记忆行不可撤销）
    expect(prismaStub.toolPermissionFindFirst).toHaveBeenCalledWith({
      where: { id: 7, workspaceId: { in: [5, 6] } },
    });
    expect(prismaStub.toolPermissionDelete).toHaveBeenCalledWith({
      where: { id: 7 },
    });
    expect(svc.auditEvents).toEqual([
      {
        eventType: "permission.remembered-revoked",
        decision: "info",
        detail: { tool: "bash", workspace: "我的空间" },
      },
    ]);
    // 不存在 id：no-op 成功，不重复删也不审计
    await expect(
      handlerOf("permission:revokeRemembered")(null, 99, TOKEN),
    ).resolves.toBeUndefined();
    expect(prismaStub.toolPermissionDelete).toHaveBeenCalledTimes(1);
    expect(svc.auditEvents).toHaveLength(1);
  });

  it("revokeAllRemembered：deleteMany 全表并审计 count；空表 no-op 不审计", async () => {
    prismaStub.toolPermissions = [
      {
        id: 7,
        workspaceId: 5,
        toolName: "bash",
        createdAt: new Date(),
      },
      {
        id: 8,
        workspaceId: 6,
        toolName: "write",
        createdAt: new Date(),
      },
    ];
    const svc = makeGrantSvc(grantSessions({}));
    await handlerOf("permission:revokeAllRemembered")(null, TOKEN);
    // v12：deleteMany 限定本人空间（不再是全表裸删）
    expect(prismaStub.toolPermissionDeleteMany).toHaveBeenCalledWith({
      where: { workspaceId: { in: [5, 6] } },
    });
    expect(svc.auditEvents).toEqual([
      {
        eventType: "permission.remembered-revoked-all",
        decision: "info",
        detail: { count: 2 },
      },
    ]);
    // 空表再调：no-op 不再审计
    prismaStub.toolPermissions = [];
    await handlerOf("permission:revokeAllRemembered")(null, TOKEN);
    expect(svc.auditEvents).toHaveLength(1);
  });
});

describe("ChatService.handoverSummary（批 12 转办交接摘要）", () => {
  /** 会话归属/读取 stub（handoverSummary 只消费这两个面） */
  const handoverSessions = () => ({
    assertSessionOwned: vi.fn().mockResolvedValue(undefined),
    getSession: vi
      .fn()
      .mockResolvedValue({ id: 1, currentModelId: 7, userId: 1 }),
  });
  const chatRows = () => [
    {
      id: 1,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "把项目交接出去" }]),
      error: null,
    },
    {
      id: 2,
      sessionId: 1,
      role: "assistant",
      blocks: JSON.stringify([{ type: "text", text: "好的，整理交接文档" }]),
      error: null,
    },
  ];
  const enabledModel = {
    id: 7,
    providerId: 3,
    modelId: "gpt-x",
    enabled: true,
  };
  const providerRow = {
    type: "openai-compatible",
    baseUrl: "https://api.demo.com",
    apiKey: null,
    extraHeaders: null,
    enabled: true,
  };

  it("正常：读消息 → 模型补全（会话当前模型）→ 返回剥围栏后 markdown", async () => {
    prismaStub.messages = chatRows();
    prismaStub.modelFindMany.mockResolvedValueOnce([enabledModel]);
    assembleReads.provider.findUnique.mockResolvedValueOnce(providerRow);
    const modelText = vi.fn(
      async () => "```markdown\n## 工作目标\n接管项目\n```",
    );
    const service = new ChatService(
      handoverSessions() as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      modelText,
    );

    const result = await service.handoverSummary(1, 1);

    const [system, prompt] = modelText.mock.calls[0];
    expect(system).toContain("工作交接助手");
    expect(prompt).toContain("用户：把项目交接出去");
    expect(prompt).toContain("助手：好的，整理交接文档");
    expect(result).toContain("## 工作目标");
    expect(result).not.toContain("```");
  });

  it("无消息：明确报错，不调模型", async () => {
    prismaStub.messages = [];
    const modelText = vi.fn();
    const service = new ChatService(
      handoverSessions() as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      modelText,
    );

    await expect(service.handoverSummary(1, 1)).rejects.toThrow("会话暂无消息");
    expect(modelText).not.toHaveBeenCalled();
  });

  it("无可用模型：明确报错（候选序全落空）", async () => {
    prismaStub.messages = chatRows();
    // 无启用模型：会话模型 7 不在启用集 → 候选序空
    prismaStub.modelFindMany.mockResolvedValueOnce([]);
    const service = new ChatService(handoverSessions() as never);

    await expect(service.handoverSummary(1, 1)).rejects.toThrow(
      "未配置可用模型",
    );
  });

  it("模型调用失败：错误原样上抛（前端 toast）", async () => {
    prismaStub.messages = chatRows();
    prismaStub.modelFindMany.mockResolvedValueOnce([enabledModel]);
    assembleReads.provider.findUnique.mockResolvedValueOnce(providerRow);
    const service = new ChatService(
      handoverSessions() as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      vi.fn(async () => {
        throw new Error("TIMEOUT");
      }),
    );

    await expect(service.handoverSummary(1, 1)).rejects.toThrow("TIMEOUT");
  });
});

describe("ChatService.send workspace 图片附件收编（T11 文件窗图片 tab）", () => {
  /**
   * 空间绑定目录在数据根外：附件绝对路径落在空间内时收编（复制）进
   * attachments 根，ImageBlock 存数据根相对路径——不收编会被
   * imageAttachmentBlocks 白名单 + readImageAsDataUrl 防越根校验降级成
   * 「[图片 … 无法读取]」占位（模型收不到图、气泡永久失效）。
   * getEffectiveModelId=null：appendMessage 落库后 NO_MODEL 拒绝，不触网
   */
  const makeSendService = (workspaceRow: unknown) => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        userId: 1,
        assistantId: null,
        archivedAt: null,
        workspaceId: 7,
      }),
      getWorkspace: vi.fn().mockResolvedValue(workspaceRow),
      appendMessage: vi.fn().mockResolvedValue(undefined),
      autotitleIfDefault: vi.fn().mockResolvedValue(undefined),
      getEffectiveModelId: vi.fn().mockResolvedValue(null),
    };
    return {
      sessions,
      service: new ChatService(sessions as unknown as SessionRepository),
    };
  };

  const sendBlocksOf = (sessions: {
    appendMessage: Mock;
  }): Array<{ type: string; text?: string; imagePath?: string }> =>
    JSON.parse(sessions.appendMessage.mock.calls[0][0].blocks);

  it("空间内图片收编进 attachments：落库 ImageBlock（相对数据根），不降级占位", async () => {
    const wsDir = await mkdtemp(nodePath.join(tmpdir(), "tianshu-ws-"));
    const img = nodePath.join(wsDir, "img", "shot.png");
    await mkdir(nodePath.dirname(img), { recursive: true });
    await writeFile(img, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const { sessions, service } = makeSendService({
      id: 7,
      directoryPath: wsDir,
    });
    await expect(
      service.send(
        { sessionId: 1, content: "这是什么图", images: [{ absPath: img }] },
        1,
      ),
    ).rejects.toThrow("NO_MODEL"); // 用户消息已先行落库，模型解析才失败
    const blocks = sendBlocksOf(sessions);
    expect(blocks[0]).toEqual({ type: "text", text: "这是什么图" });
    // name 随收编副本（ws-<时间戳>-<随机>.png，同粘贴截图 paste-* 命名语义）
    expect(blocks[1]).toMatchObject({
      type: "image",
      mime: "image/png",
    });
    expect(String(blocks[1].name)).toMatch(/^ws-\d{14}-[0-9a-f]{8}\.png$/);
    // imagePath 为 attachments/ 下相对数据根路径：展示（file:readMessageImage）
    // 与模型回喂（loadImage）读回通道全兼容，且收编副本真实落盘
    expect(blocks[1].imagePath?.startsWith(`attachments${nodePath.sep}`)).toBe(
      true,
    );
    const copied = nodePath.join(appDataHome(), blocks[1].imagePath!);
    expect((await stat(copied)).isFile()).toBe(true);
  });

  it("空间未绑定目录 / 路径在空间外：维持白名单降级占位（安全语义不变）", async () => {
    const wsDir = await mkdtemp(nodePath.join(tmpdir(), "tianshu-ws-"));
    const foreign = await mkdtemp(nodePath.join(tmpdir(), "tianshu-notws-"));
    await writeFile(nodePath.join(foreign, "x.png"), Buffer.from([0x89]));
    for (const [row, images] of [
      [
        { id: 7, directoryPath: null },
        [{ absPath: nodePath.join(foreign, "x.png") }],
      ],
      [
        { id: 7, directoryPath: wsDir },
        [{ absPath: nodePath.join(foreign, "x.png") }],
      ],
    ] as const) {
      const { sessions, service } = makeSendService(row);
      await expect(
        service.send(
          { sessionId: 1, content: "问", images: images as never },
          1,
        ),
      ).rejects.toThrow("NO_MODEL");
      expect(sendBlocksOf(sessions)[1]).toEqual({
        type: "text",
        text: "[图片 x.png 无法读取]",
      });
    }
  });

  it("授权路径（选择器/拖拽经 external-file-gate 登记）在空间外也收编成 ImageBlock", async () => {
    resetExternalGrants();
    const wsDir = await mkdtemp(nodePath.join(tmpdir(), "tianshu-ws-"));
    const foreign = await mkdtemp(nodePath.join(tmpdir(), "tianshu-notws-"));
    const img = nodePath.join(foreign, "picked.png");
    await writeFile(img, Buffer.from([0x89, 0x50, 0x00, 0x0d]));
    // 选择器 = 用户显式给出：pickAndRead 返回前登记授权（同产线链路）
    grantExternalPaths([img]);
    const { sessions, service } = makeSendService({
      id: 7,
      directoryPath: wsDir,
    });
    await expect(
      service.send(
        { sessionId: 1, content: "这是什么图", images: [{ absPath: img }] },
        1,
      ),
    ).rejects.toThrow("NO_MODEL");
    // 收编副本命中白名单 → 正常 ImageBlock（不再降级占位）
    expect(sendBlocksOf(sessions)[1]).toMatchObject({
      type: "image",
      mime: "image/png",
    });
    resetExternalGrants();
  });
});

describe("ChatService 自动压缩（spec §18 项 2）", () => {
  it("COMPACT_DIRECTIVE 含 search_history 回捞锚点指令（spec 2026-11-02：日期/路径原样保留）", () => {
    expect(COMPACT_DIRECTIVE).toContain("search_history");
    expect(COMPACT_DIRECTIVE).toContain("发生日期与路径保留原样");
    // 自动压缩指令 = 前缀 + 手动指令全文（锚点增补随之继承）
    expect(AUTO_COMPACT_DIRECTIVE).toContain("search_history");
  });

  /** createChatModel 模块 mock 的可覆写入口（默认形态与 vi.mock 工厂一致） */
  const createChatModelMock = createChatModel as unknown as Mock;
  const restoreModelFactory = () =>
    createChatModelMock.mockImplementation(() => ({ invoke: invokeStub }));

  const providerRow = {
    id: 1,
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    extraHeaders: null,
  };

  /**
   * 全链路替身：模型行（contextWindow/maxTokens 可调）+ provider 行 +
   * sessions 仓储 stub（send/compact 触及的方法全覆盖）。prismaStub.messages
   * 为静态种子（appendMessage 不回写）；appendMessage 每次返回自增 id 的
   * 行对象（从 100 起）——摘要轮的压缩点与失败回滚的范围都取落库行 id
   */
  const makeAutoService = () => {
    let nextId = 100;
    const takeId = () => nextId++;
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        userId: 1,
        assistantId: null,
        archivedAt: null,
        workspaceId: null,
        projectId: null,
        mode: null,
        compactedUpToId: null,
        summary: null,
        title: "会话",
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(5),
      getWorkspace: vi.fn().mockResolvedValue(null),
      setSessionModel: vi.fn().mockResolvedValue(undefined),
      appendMessage: vi.fn(async () => ({ id: takeId() })),
      autotitleIfDefault: vi.fn().mockResolvedValue(undefined),
      updateSummary: vi.fn().mockResolvedValue(undefined),
      renameSession: vi.fn().mockResolvedValue(undefined),
    };
    return {
      sessions,
      takeId,
      service: new ChatService(sessions as unknown as SessionRepository),
      /** contextWindow 传 null 模拟未配置 */
      setModelRow: (contextWindow: number | null) => {
        assembleReads.model.findUnique.mockResolvedValue({
          id: 5,
          providerId: 1,
          modelId: "m",
          temperature: null,
          topP: null,
          maxTokens: 100,
          contextWindow,
        });
      },
    };
  };

  /** 大块历史种子：3 条 2 万 CJK 字符文本（校准基线 2 万 token/条，len/2
   *  回退 1 万/条——两口径均超小窗预算）。B4 批 Task 2 起夹具 CJK 化（原
   *  ASCII 重复串在 tiktoken 下压缩至 ~2500 token/条，触发算术不再确定） */
  const seedHistory = () => [
    {
      id: 1,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "问".repeat(20000) }]),
      error: null,
    },
    {
      id: 2,
      sessionId: 1,
      role: "assistant",
      blocks: JSON.stringify([{ type: "text", text: "答".repeat(20000) }]),
      error: null,
    },
    {
      id: 3,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "述".repeat(20000) }]),
      error: null,
    },
    {
      id: 900,
      sessionId: 1,
      role: "assistant",
      blocks: JSON.stringify([{ type: "text", text: "种子摘要" }]),
      error: null,
    },
  ];

  /** 脚本化模型接管 createChatModel：各次流式调用按累积序消费脚本；字符串即
   *  单段 text 的普通轮，StepScript 原样（出错 / 挂起待停止 / 零块的空轮） */
  const useScriptedTurns = (...turns: Array<string | StepScript>) => {
    const { model } = scriptedChatModel(
      turns.map((turn) =>
        typeof turn === "string"
          ? { steps: [{ kind: "text" as const, delta: turn }] }
          : turn,
      ),
    );
    createChatModelMock.mockImplementation(() => model);
    return model;
  };

  const useScriptedModel = (...texts: string[]) => useScriptedTurns(...texts);

  /** 出错的摘要轮脚本：推完「半截」后上游抛错（残文不得回填，CH2） */
  const failingSummary = (): StepScript => ({
    steps: [{ kind: "text", delta: "半截" }],
    error: new Error("boom"),
  });

  /** 订阅 chat 流 chunk 收集压缩提示面（CH5）：notices 收 notice、errors 收
   *  终态 error（quiet 标记断言用）、terminals 按发生序收 error 与 notice
   *  （次序断言用）；用例末 off() 退订 */
  const emittedNotices = () => {
    const notices: Extract<ChatStreamChunk, { type: "notice" }>[] = [];
    const errors: Extract<ChatStreamChunk, { type: "error" }>[] = [];
    const terminals: ChatStreamChunk[] = [];
    const off = onChatChunk((_sessionId, chunk) => {
      if (chunk.type === "notice") {
        notices.push(chunk);
        terminals.push(chunk);
      }
      if (chunk.type === "error") {
        errors.push(chunk);
        terminals.push(chunk);
      }
    });
    return { notices, errors, terminals, off };
  };

  /** 静默终态 error（quiet）推出那一刻的状态快照：回滚删行是否已发生、本会话
   *  是否还有可恢复的 thread——渲染层收到终态 error 即重拉会话状态，此刻读到
   *  的必须恒是回滚后的状态；用例末 off() 退订 */
  const stateOnQuietError = () => {
    const seen: Array<{ deletes: number; pending: unknown }> = [];
    const off = onChatChunk((_sessionId, chunk) => {
      if (chunk.type === "error" && chunk.quiet) {
        seen.push({
          deletes: prismaStub.messageDeleteMany.mock.calls.length,
          pending: latestPendingChatTurn(1),
        });
      }
    });
    return { seen, off };
  };

  /** 等到流里出现首个指定类型的 chunk（摘要轮起流后才按「停止」） */
  const firstChunkOf = (type: ChatStreamChunk["type"]) =>
    new Promise<ChatStreamChunk>((resolve) => {
      const off = onChatChunk((_sessionId, chunk) => {
        if (chunk.type === type) {
          off();
          resolve(chunk);
        }
      });
    });

  /** appendMessage 落库的指定角色首块文本（按调用序） */
  const persistedTextsOf = (
    sessions: { appendMessage: Mock },
    role: "user" | "assistant",
  ): string[] =>
    sessions.appendMessage.mock.calls
      .filter((call) => call[0].role === role)
      .map(
        (call) =>
          (JSON.parse(call[0].blocks)[0] as { text?: string }).text ?? "",
      );

  /** 把 sessions.getSession 的返回行换成「缺省行 + 覆盖值」（压缩态 / 保留窗口夹具共用） */
  const useSessionState = async (
    sessions: ReturnType<typeof makeAutoService>["sessions"],
    overrides: Record<string, unknown>,
  ) => {
    sessions.getSession.mockResolvedValue({
      ...(await sessions.getSession()),
      ...overrides,
    });
  };

  /** 会话已是压缩态（静态替身行：压缩点 2 + 旧摘要）——摘要视图 / 原子化的夹具 */
  const COMPACTED_SESSION_STATE = { compactedUpToId: 2, summary: "旧摘要" };

  /** seedHistory 夹具（窗口 10000）下的保留窗口（CH11）：首轮（1、2，各 2 万 CJK
   *  字符）超出预算——待摘要；末轮（3、900）进窗口。回填断言按此补第四参 */
  const KEPT_LAST_TURN = { fromId: 2, toId: 900 };

  /** 压缩点（2）之后再追加一轮短问答（id 901 / 902）：已压缩会话的夹具要有
   *  待摘要的行才会真的压缩——点之后只有一轮时全部进得了保留窗口，前置段跳过 */
  const appendTurnAfterPoint = () => {
    prismaStub.messages.push(
      {
        id: 901,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "追问" }]),
        error: null,
      },
      {
        id: 902,
        sessionId: 1,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text: "回答" }]),
        error: null,
      },
    );
  };

  /** 冷却带外的历史涨幅：追加一条 2 万 CJK 字符的消息（校准基线 2 万 token /
   *  回退 1 万）——压缩后成本再涨 ≥ 20% */
  const growHistory = () => {
    prismaStub.messages.splice(3, 0, {
      id: 4,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "增".repeat(20000) }]),
      error: null,
    });
  };

  beforeEach(() => {
    prismaStub.messages = seedHistory();
    prismaStub.messageDeleteMany.mockClear();
    // messageFindMany 是模块级替身，调用记录跨用例累计：historyWheres() 之类读
    // 调用记录的断言只对本用例的读有效（不清则前面用例推过的 where 会让
    // toContainEqual 恒真）
    prismaStub.messageFindMany.mockClear();
    assembleReads.provider.findUnique.mockResolvedValue(providerRow);
    assembleReads.assistant.findUnique.mockResolvedValue(null);
    skillScanStub.skills = [];
  });

  afterEach(() => {
    restoreModelFactory();
    assembleReads.model.findUnique.mockReset();
    assembleReads.provider.findUnique.mockReset();
    assembleReads.assistant.findUnique.mockReset();
  });

  it("成功：只回填一次、不清态；摘要取本轮正文、压缩点取本轮 assistant 行 id", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容", "回答");
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    // 只回填一次：摘要 = 本轮 assistant 正文、压缩点 = 本轮 assistant 行 id
    // （第 2 次 appendMessage，指令行是第 1 次）、保留窗口 = 末轮（CH11）；
    // 不再有成对的清态
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要内容", 101, KEPT_LAST_TURN],
    ]);
    // 落库顺序：[自动压缩]指令 user → 摘要 assistant → 原用户消息 → 回答
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
    expect(persistedTextsOf(sessions, "assistant")).toEqual([
      "摘要内容",
      "回答",
    ]);
    // 时序：摘要 assistant 行先落库、再回填；回填先于原用户消息落库（压缩先于原发送）
    const [summaryOrder] = sessions.updateSummary.mock.invocationCallOrder;
    const appendOrders = sessions.appendMessage.mock.invocationCallOrder;
    expect(appendOrders[1]).toBeLessThan(summaryOrder);
    expect(summaryOrder).toBeLessThan(appendOrders[2]);
  });

  it("原子化：已压缩会话的压缩轮期间旧摘要不动，成功后才换成新摘要", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容", "回答");
    await useSessionState(sessions, COMPACTED_SESSION_STATE);
    // 点之后的两轮：上一轮（3、900）超出预算——待摘要；末轮进保留窗口
    appendTurnAfterPoint();
    // 每次落库时点的回填次数快照：摘要 assistant 行落库时还没回填（旧摘要
    // 原样在库），原用户消息落库时已回填恰好一次
    const summaryCallsOnAppend: number[] = [];
    const baseAppend = sessions.appendMessage.getMockImplementation()!;
    sessions.appendMessage.mockImplementation(async (p) => {
      summaryCallsOnAppend.push(sessions.updateSummary.mock.calls.length);
      return baseAppend(p);
    });
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(summaryCallsOnAppend).toEqual([0, 0, 1, 1]);
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要内容", 101, { fromId: 900, toId: 902 }],
    ]);
    expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
  });

  it("模型出错：不回填、回滚本轮行、提示 AUTO_COMPACT_FAILED(modelError)，原消息照常发送", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedTurns(failingSummary(), "回答");
    const emitted = emittedNotices();
    try {
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
    } finally {
      emitted.off();
    }
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    // 回滚范围：本会话 id ≥ 指令行 id（指令 user 行 100 + 残文 assistant 行）
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledTimes(1);
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 100 } },
    });
    expect(emitted.notices).toEqual([
      {
        type: "notice",
        code: "AUTO_COMPACT_FAILED",
        level: "error",
        reason: "modelError",
        detail: expect.stringContaining("boom"),
      },
    ]);
    // 摘要轮自己的终态 error 不出主进程（ST2：这次发送的终态是原回答轮的
    // finish）——原因只由 notice 说明
    expect(emitted.errors).toEqual([]);
    // 回滚只删库、不改 appendMessage 的调用记录
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
  });

  it("空摘要：reason empty，回滚", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    // 摘要轮只吐空白（零 chunk 的脚本会被 LangChain 判成「空响应」错误，走
    // modelError 而不是 empty）——text 块拼完去空白后为空
    useScriptedTurns({ steps: [{ kind: "text", delta: " \n " }] }, "回答");
    const emitted = emittedNotices();
    try {
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
    } finally {
      emitted.off();
    }
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(emitted.notices).toEqual([
      expect.objectContaining({
        type: "notice",
        code: "AUTO_COMPACT_FAILED",
        reason: "empty",
      }),
    ]);
    // 摘要轮正常收尾：不补发终态 error（它自己的 finish 也不出主进程——ST2）
    expect(emitted.errors).toEqual([]);
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledTimes(1);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
  });

  it("被停止：提示 AUTO_COMPACT_STOPPED、回滚、本会话自动压缩暂停；手动压缩成功后恢复", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    const internal = service as unknown as {
      aborts: Map<number, AbortController>;
    };
    // 摘要轮脚本：首段推送后挂起直至「停止」；其后依次是 第二次发送的回答、
    // 手动压缩的摘要、第三次发送的摘要与回答（被停止的原发送跑空轮、不消费脚本）
    const hold = new AbortController();
    const model = useScriptedTurns(
      {
        steps: [
          { kind: "text", delta: "半" },
          { kind: "text", delta: "截" },
        ],
        holdForAbort: hold.signal,
      },
      "回答1",
      "摘要内容",
      "摘要内容",
      "回答2",
    );
    const emitted = emittedNotices();
    try {
      const sending = service.send({ sessionId: 1, content: "用户问题" }, 1);
      // send 在首个 await 前注册中止控制器：把它镜像到脚本的挂起信号上
      const registered = internal.aborts.get(1)!;
      registered.signal.addEventListener("abort", () => hold.abort());
      // 摘要轮起流后按「停止」
      await firstChunkOf("text-delta");
      await service.stop(1);
      await sending;
      expect(emitted.notices).toEqual([
        { type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" },
      ]);
      // 被停止的摘要轮正常收尾：不补发终态 error（它自己的 finish 也不出主
      // 进程——ST2）
      expect(emitted.errors).toEqual([]);
      // 被停止的原发送带着已中止的信号跑空轮：不调模型（既有行为，脚本不消费）
      expect(model.calls).toBe(1);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      // 回滚：指令行 100 + 残文 assistant 行 101 一起删掉
      expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
        where: { sessionId: 1, id: { gte: 100 } },
      });
      expect(prismaStub.messageDeleteMany).toHaveBeenCalledTimes(1);
      expect(persistedTextsOf(sessions, "user")).toEqual([
        AUTO_COMPACT_DIRECTIVE,
        "用户问题",
      ]);
      // 暂停生效：第二次超限发送不再自动压，只多一条用户消息
      await service.send({ sessionId: 1, content: "问题2" }, 1);
      expect(persistedTextsOf(sessions, "user")).toEqual([
        AUTO_COMPACT_DIRECTIVE,
        "用户问题",
        "问题2",
      ]);
      // 手动压缩成功：暂停解除并写冷却基线（行 id：100 指令 / 101 残文 / 102
      // 用户问题 / 103 问题2 / 104 答 / 105 指令 / 106 摘要）
      await service.compact(1, 1);
      expect(sessions.updateSummary.mock.calls).toEqual([
        [1, "摘要内容", 106, KEPT_LAST_TURN],
      ]);
      // 历史涨出冷却带 → 自动压缩恢复
      growHistory();
      await service.send({ sessionId: 1, content: "问题3" }, 1);
      expect(persistedTextsOf(sessions, "user")).toEqual([
        AUTO_COMPACT_DIRECTIVE,
        "用户问题",
        "问题2",
        COMPACT_DIRECTIVE,
        AUTO_COMPACT_DIRECTIVE,
        "问题3",
      ]);
      expect(internal.aborts.has(1)).toBe(false);
    } finally {
      emitted.off();
    }
  });

  it("失败退避：失败后跳过 1 次超限发送，再失败跳过 2 次", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    // 摘要脚本在第 1 / 3 / 6 次发送出错，其余轮回答（第 2 / 4 / 5 次发送被
    // 退避跳过：没有摘要轮，只消费一次回答）
    useScriptedTurns(
      failingSummary(),
      "答1",
      "答2",
      failingSummary(),
      "答3",
      "答4",
      "答5",
      failingSummary(),
      "答6",
    );
    const emitted = emittedNotices();
    try {
      for (const n of [1, 2, 3, 4, 5, 6]) {
        await service.send({ sessionId: 1, content: `问题${n}` }, 1);
      }
    } finally {
      emitted.off();
    }
    // 指令行出现在第 1、3、6 次发送（第 2 次跳 1 次，第 4、5 次跳 2 次）
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "问题1",
      "问题2",
      AUTO_COMPACT_DIRECTIVE,
      "问题3",
      "问题4",
      "问题5",
      AUTO_COMPACT_DIRECTIVE,
      "问题6",
    ]);
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(
      emitted.notices.filter((n) => n.code === "AUTO_COMPACT_FAILED"),
    ).toHaveLength(3);
  });

  it("未达阈值（contextWindow 充裕）：不压缩，直接落库用户消息", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(1000000);
    useScriptedModel("回答");
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题"]);
    expect(persistedTextsOf(sessions, "assistant")).toEqual(["回答"]);
  });

  it("压缩指令轮豁免检测：手动/自动指令原文直发不再触发压缩", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    const model = useScriptedModel("回答", "回答");
    // 手动指令原文（超限历史 + 小窗也不触发——防摘要轮递归）
    await service.send({ sessionId: 1, content: COMPACT_DIRECTIVE }, 1);
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    // 自动指令原文（自动压缩轮的重放同样豁免）
    await service.send({ sessionId: 1, content: AUTO_COMPACT_DIRECTIVE }, 1);
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(model.calls).toBe(2);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      COMPACT_DIRECTIVE,
      AUTO_COMPACT_DIRECTIVE,
    ]);
  });

  it("contextWindow 未配置：不检测不压缩（与 truncateHistory 现状一致）", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(null);
    useScriptedModel("回答");
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题"]);
  });

  it("冷却带：压缩后成本未涨 20% 不再压；涨过后再压", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要1", "答1", "答2", "摘要2", "答3");
    // 首发触发（种子静态：压缩后即时成本与触发成本同值）——每次压缩一次回填
    await service.send({ sessionId: 1, content: "问题1" }, 1);
    expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
    // 再发：成本未涨 20% → 冷却跳过（无回填，只有原消息轮）
    await service.send({ sessionId: 1, content: "问题2" }, 1);
    expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "问题1",
      "问题2",
    ]);
    // 历史再涨 ≥20% → 解除冷却再压
    growHistory();
    await service.send({ sessionId: 1, content: "问题3" }, 1);
    expect(sessions.updateSummary).toHaveBeenCalledTimes(2);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "问题1",
      "问题2",
      AUTO_COMPACT_DIRECTIVE,
      "问题3",
    ]);
  });

  it("压缩无效只提示一次：压完仍 ≥ 80% 窗口进入无效态提示一条，之后仍无效不再提示", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要1", "答1", "摘要2", "答2");
    const emitted = emittedNotices();
    try {
      // 静态种子：压缩后即时成本仍 ≥ 80% 窗口 → 首次进入无效态提示一次
      await service.send({ sessionId: 1, content: "问题1" }, 1);
      expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
      expect(emitted.notices).toEqual([
        { type: "notice", code: "AUTO_COMPACT_INEFFECTIVE", level: "warning" },
      ]);
      // 涨出冷却带再压一次：仍无效，但不再提示
      growHistory();
      await service.send({ sessionId: 1, content: "问题2" }, 1);
      expect(sessions.updateSummary).toHaveBeenCalledTimes(2);
      expect(emitted.notices).toHaveLength(1);
    } finally {
      emitted.off();
    }
  });

  it("可压缩正文不足 256 token：不压", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(500);
    useScriptedModel("回答", "摘要内容", "回答");
    // 探测真身照跑，只旁路记录返回值——钉「不压」是可压缩正文不足而不是没到阈值
    const probe = vi.spyOn(
      service as unknown as {
        probeSendCost: (
          params: { sessionId: number; content: string },
          userId: number,
        ) => Promise<CompactionProbe | null>;
      },
      "probeSendCost",
    );
    // 窗口 500：成本过 80% 阈值（400），但历史只有一条短消息——压了也腾不出空间
    prismaStub.messages = [
      {
        id: 1,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "问".repeat(40) }]),
        error: null,
      },
    ];
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题"]);
    const first = await probe.mock.results[0].value;
    expect(first!.cost).toBeGreaterThanOrEqual(400);
    expect(first!.historyTokens).toBeLessThan(256);
    // 对照组：同一窗口下换回大历史种子 → 压
    prismaStub.messages = seedHistory();
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      "用户问题",
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
    expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
  });

  it("探测期间被「停止」：不压——不落指令行、不触发 PreCompact、不提示、不暂停，原发送照常收尾", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    // 首次发送的探测超限但「停止」落在探测期间（原发送带着已中止的信号跑
    // 空轮、不消费脚本）；第二次发送照常探测 → 压缩 → 回答
    useScriptedModel("摘要内容", "回答2");
    const internal = service as unknown as {
      aborts: Map<number, AbortController>;
    };
    const probe = vi.spyOn(
      service as unknown as {
        probeSendCost(
          params: { sessionId: number; content: string },
          userId: number,
        ): Promise<CompactionProbe | null>;
      },
      "probeSendCost",
    );
    probe.mockImplementationOnce(async () => {
      internal.aborts.get(1)?.abort();
      return {
        cost: 9000,
        contextWindow: 10000,
        historyTokens: 5000,
        modelKey: "openai-compatible:m:10000",
      };
    });
    const preCompact = vi.spyOn(hooks(), "preCompact");
    const emitted = emittedNotices();
    try {
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      // 不压：没有指令行、没有 PreCompact、没有提示、不回填
      expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题"]);
      expect(preCompact).not.toHaveBeenCalled();
      expect(emitted.notices).toEqual([]);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      // 不暂停：修复前这一轮会被判「被停止」记进策略，之后的超限发送不再自动压
      await service.send({ sessionId: 1, content: "问题2" }, 1);
      expect(persistedTextsOf(sessions, "user")).toEqual([
        "用户问题",
        AUTO_COMPACT_DIRECTIVE,
        "问题2",
      ]);
      expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
      expect(preCompact).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 1, trigger: "auto" }),
      );
    } finally {
      emitted.off();
      preCompact.mockRestore();
      probe.mockRestore();
    }
  });

  it("回滚删行抛错：只记日志、不做转录对账、失败提示照发、原发送照常进行", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedTurns(failingSummary(), "回答");
    prismaStub.messageDeleteMany.mockRejectedValueOnce(new Error("DB 删失败"));
    const warnSpy = vi.spyOn(Log, "warn").mockImplementation(() => {});
    const transcripts = sessionTranscripts();
    const sync = vi
      .spyOn(transcripts, "sync")
      .mockImplementation(async () => null);
    const emitted = emittedNotices();
    try {
      await expect(
        service.send({ sessionId: 1, content: "用户问题" }, 1),
      ).resolves.toBeUndefined();
      expect(prismaStub.messageDeleteMany).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("压缩回滚删行失败"),
        expect.any(Error),
      );
      // 删行都没成功，不对账（库里的行还在）
      expect(sync).not.toHaveBeenCalled();
      expect(emitted.notices).toEqual([
        expect.objectContaining({
          type: "notice",
          code: "AUTO_COMPACT_FAILED",
          reason: "modelError",
        }),
      ]);
    } finally {
      emitted.off();
      sync.mockRestore();
      warnSpy.mockRestore();
    }
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
    expect(persistedTextsOf(sessions, "assistant")).toEqual(["半截", "回答"]);
    expect(
      (service as unknown as { aborts: Map<number, unknown> }).aborts.has(1),
    ).toBe(false);
  });

  it("自动路径的触发来源是 auto：PreCompact 与转录 compact_boundary 都带 trigger auto", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容", "回答");
    const preCompact = vi.spyOn(hooks(), "preCompact");
    const recordCompact = vi.spyOn(sessionTranscripts(), "recordCompact");
    try {
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
      expect(preCompact).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 1, trigger: "auto" }),
      );
      expect(recordCompact).toHaveBeenCalledWith(1, "auto");
    } finally {
      preCompact.mockRestore();
      recordCompact.mockRestore();
    }
  });

  it("压缩轮摘要落库抛错：回滚期间注册在场、原发送期间注册不缺位（spec §19 项 2）", async () => {
    const { sessions, service, setModelRow, takeId } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容", "回答");
    const internal = service as unknown as {
      aborts: Map<number, AbortController>;
    };
    // 每次 appendMessage 落库时点的注册表快照：预期四次（压缩指令 user →
    // 摘要 assistant 抛错 → 原用户消息 → 回答）注册全在场——修复前第
    // 3/4 次缺位（吞错 catch 未重注册，原发送期间 stop/并发守卫失效）
    const registeredOnAppend: boolean[] = [];
    sessions.appendMessage.mockImplementation(async () => {
      registeredOnAppend.push(internal.aborts.has(1));
      if (registeredOnAppend.length === 2) {
        throw new Error("DB 写失败");
      }
      return { id: takeId() };
    });
    // 回滚删行时点的注册表快照：回滚的 I/O 窗口里并发流进不来
    const registeredOnRollback: boolean[] = [];
    prismaStub.messageDeleteMany.mockImplementation(async () => {
      registeredOnRollback.push(internal.aborts.has(1));
      return { count: 0 };
    });
    const emitted = emittedNotices();
    try {
      await expect(
        service.send({ sessionId: 1, content: "用户问题" }, 1),
      ).resolves.toBeUndefined();
    } finally {
      emitted.off();
    }
    expect(registeredOnAppend).toEqual([true, true, true, true]);
    expect(registeredOnRollback).toEqual([true]);
    // 编排器抛错拿不到 assistant 行 id：按「id ≥ 指令行 100」的范围回滚
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 100 } },
    });
    expect(emitted.notices).toEqual([
      {
        type: "notice",
        code: "AUTO_COMPACT_FAILED",
        level: "error",
        reason: "exception",
        detail: "DB 写失败",
      },
    ]);
    // 异常逃逸路径编排器不推终态 chunk；发送前自动压缩的摘要轮也不补发静默
    // error（ST2）——这一轮以 round-end(compaction) 过界收口、终态是原回答轮的
    // finish（过界在回滚之后的时点断言见「一次发送一次终态（ST）」）
    expect(emitted.errors).toEqual([]);
    expect(emitted.terminals.map((chunk) => chunk.type)).toEqual(["notice"]);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
    // 摘要 assistant 落库「尝试」仍在调用记录中（实现抛错于记录之后），
    // 实际写入失败；原发送的回答轮正常落库
    expect(persistedTextsOf(sessions, "assistant")).toEqual([
      "摘要内容",
      "回答",
    ]);
  });

  it("手动 /compact 摘要轮落库抛错：回滚后本会话不再有可恢复的 thread（否则客户端出「从中断处继续」）", async () => {
    const { sessions, service, setModelRow, takeId } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容");
    sessions.appendMessage.mockImplementation(async (params) => {
      if (params.role === "assistant") {
        throw new Error("DB 写失败");
      }
      return { id: takeId() };
    });
    const emitted = emittedNotices();
    const onQuietError = stateOnQuietError();
    try {
      // 判定失败不是异常：compact() 正常 resolve，指令行回滚
      await expect(service.compact(1, 1)).resolves.toBeUndefined();
    } finally {
      emitted.off();
      onQuietError.off();
    }
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 100 } },
    });
    expect(emitted.notices).toEqual([
      expect.objectContaining({
        type: "notice",
        code: "COMPACT_FAILED",
        reason: "exception",
      }),
    ]);
    // 摘要轮以异常逃逸收场：编排器保留本轮 thread 供恢复——回滚把它清掉
    expect(latestPendingChatTurn(1)).toBeNull();
    // 时点：静默 error 推出的那一刻回滚已经做完（行已删、thread 已清），
    // 且它先于 notice——手动路径与自动路径共用结算，次序一致
    expect(onQuietError.seen).toEqual([{ deletes: 1, pending: null }]);
    expect(emitted.terminals.map((chunk) => chunk.type)).toEqual([
      "error",
      "notice",
    ]);
  });

  it("回填抛错改判 exception：回滚、提示原因 exception；摘要轮已正常收尾（finish 按 ST2 不下发），不补发第二条终态 error", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedTurns("摘要内容", "回答");
    sessions.updateSummary.mockRejectedValueOnce(new Error("DB 写摘要失败"));
    const emitted = emittedNotices();
    try {
      await expect(
        service.send({ sessionId: 1, content: "用户问题" }, 1),
      ).resolves.toBeUndefined();
    } finally {
      emitted.off();
    }
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 100 } },
    });
    // 补发终态 error 的判据是「回执带 error」而不是「判定是 exception」：这
    // 条路径的摘要轮正常收尾——自动路径下它的 finish 按 ST2 不下发，回滚之后
    // 只发 round-end(compaction)——没有补发的终态 error，只有 notice
    expect(emitted.errors).toEqual([]);
    expect(emitted.terminals).toEqual([
      {
        type: "notice",
        code: "AUTO_COMPACT_FAILED",
        level: "error",
        reason: "exception",
        detail: "DB 写摘要失败",
      },
    ]);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
  });

  it("手动 /compact：成功只回填一次；写冷却基线——下一次发送不再立刻自动压", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容", "回答");
    await service.compact(1, 1);
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要内容", 101, KEPT_LAST_TURN],
    ]);
    expect(persistedTextsOf(sessions, "user")).toEqual([COMPACT_DIRECTIVE]);
    expect(persistedTextsOf(sessions, "assistant")).toEqual(["摘要内容"]);
    // 冷却基线已写：静态种子下成本没涨出冷却带 → 超限发送不再立刻自动压
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      COMPACT_DIRECTIVE,
      "用户问题",
    ]);
    expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
    expect(
      (service as unknown as { aborts: Map<number, unknown> }).aborts.has(1),
    ).toBe(false);
  });

  it("手动 /compact 失败：提示 COMPACT_FAILED、回滚、compact() 正常 resolve", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedTurns(failingSummary(), "摘要内容", "回答");
    const emitted = emittedNotices();
    try {
      await expect(service.compact(1, 1)).resolves.toBeUndefined();
    } finally {
      emitted.off();
    }
    expect(sessions.updateSummary).not.toHaveBeenCalled();
    expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
      where: { sessionId: 1, id: { gte: 100 } },
    });
    expect(emitted.notices).toEqual([
      {
        type: "notice",
        code: "COMPACT_FAILED",
        level: "error",
        reason: "modelError",
        detail: expect.stringContaining("boom"),
      },
    ]);
    // 槽位最终清理归 compact()；手动的失败不进策略——之后的超限发送照常自动压
    expect(
      (service as unknown as { aborts: Map<number, unknown> }).aborts.has(1),
    ).toBe(false);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(persistedTextsOf(sessions, "user")).toEqual([
      COMPACT_DIRECTIVE,
      AUTO_COMPACT_DIRECTIVE,
      "用户问题",
    ]);
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要内容", 103, KEPT_LAST_TURN],
    ]);
  });

  it("摘要视图：已压缩会话的前置段读全量历史——不按压缩点过滤（CH1 / CH10）", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容");
    await useSessionState(sessions, COMPACTED_SESSION_STATE);
    appendTurnAfterPoint();
    const readsBefore = prismaStub.messageFindMany.mock.calls.length;
    await service.compact(1, 1);
    expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
    // 装配的历史读（select 带 id）只有两次：前置段一次，不带压缩点过滤（model
    // 视图为 { sessionId, id: { gt } }）——迭代式压缩的计划输入是会话的全部
    // 原始行；结算的探测一次（model 视图）。摘要请求轮不读历史
    const assemblyWheres = prismaStub.messageFindMany.mock.calls
      .slice(readsBefore)
      .filter((call) => call[0]?.select?.id)
      .map((call) => call[0]?.where);
    expect(assemblyWheres).toEqual([
      { sessionId: 1 },
      { sessionId: 1, id: { gt: 2 } },
    ]);
  });

  it("摘要视图：压缩轮的 system 不带旧摘要（旧摘要经 <previous-summary> 给出）；普通发送轮照旧（model 视图不变）", async () => {
    const { sessions, service, setModelRow } = makeAutoService();
    setModelRow(10000);
    const model = useScriptedModel("摘要内容", "回答");
    await useSessionState(sessions, COMPACTED_SESSION_STATE);
    appendTurnAfterPoint();
    await service.compact(1, 1);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    const systemOf = (call: number) =>
      String(model.callsLog[call].messages[0].content);
    // 摘要轮 = 专用请求：system 是固定的摘要提示词，不是「旧摘要 + 压缩点
    // 之后」；旧摘要以 <previous-summary> 进 user 消息（迭代式）
    expect(systemOf(0)).toBe(SUMMARY_SYSTEM_PROMPT);
    expect(String(model.callsLog[0].messages[1].content)).toContain(
      "<previous-summary>\n旧摘要\n</previous-summary>",
    );
    // 发送轮（model 视图）：压缩点之前的行不回喂、旧摘要经 system 注入
    expect(systemOf(1)).toContain("【此前对话摘要】\n旧摘要");
    const wheres = historyWheres();
    expect(wheres).toContainEqual({ sessionId: 1 });
    expect(wheres).toContainEqual({ sessionId: 1, id: { gt: 2 } });
  });

  /** 问答种子（id 1..count，user / assistant 交替）：保留窗口用例按 id 钉回喂面 */
  const seedRows = (count = 8) =>
    Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      sessionId: 1,
      role: i % 2 === 0 ? "user" : "assistant",
      blocks: JSON.stringify([{ type: "text", text: `行${i + 1}` }]),
      error: null,
    }));

  /** 压缩态会话替身的覆盖值（压缩点 6 + 摘要）；保留窗口两列由用例给定、在其后展开 */
  const WINDOWED_SESSION_STATE = { compactedUpToId: 6, summary: "摘要" };

  /** 第 call 次模型调用（缺省首次）收到的对话消息（system 除外）文本，按出现序
   *  （字符串 content 原样、多块 content JSON 化） */
  const fedTexts = (
    model: ReturnType<typeof useScriptedModel>,
    call = 0,
  ): string[] => {
    const messages = model.callsLog[call]!.messages;
    return messages
      .filter((m) => m.type !== "system")
      .map((m) =>
        typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      );
  };

  /** 回喂历史里的「行N」标记，按出现序——回喂历史的 id 面（时间行只加在 user 行
   *  头部，不影响标记） */
  const fedRows = (
    model: ReturnType<typeof useScriptedModel>,
    call = 0,
  ): string[] =>
    fedTexts(model, call).flatMap((text) =>
      [...text.matchAll(/行(\d+)/g)].map((m) => `行${m[1]}`),
    );

  /** 模型视图历史查询推到 SQL 的 where（按调用序） */
  const historyWheres = () =>
    prismaStub.messageFindMany.mock.calls.map((call) => call[0]?.where);

  describe("模型历史带保留窗口（CH11）", () => {
    beforeEach(() => {
      prismaStub.messages = seedRows();
    });

    it("模型历史带保留窗口：压缩点之前的保留窗口里的消息也回到历史", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(1000000);
      const model = useScriptedModel("回答");
      await useSessionState(sessions, {
        ...WINDOWED_SESSION_STATE,
        compactedKeptFromId: 3,
        compactedKeptToId: 5,
      });
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      // 范围 (3, 5] ∪ (6, ∞)：4、5 回到历史；1–3 只剩摘要，6（摘要行）不回喂
      expect(fedRows(model)).toEqual(["行4", "行5", "行7", "行8"]);
      // 读取范围下推到 SQL：压缩点之后 ∪ 保留窗口，两个分支
      expect(historyWheres()).toContainEqual({
        sessionId: 1,
        OR: [{ id: { gt: 6 } }, { id: { gt: 3, lte: 5 } }],
      });
    });

    it("再压缩：窗口下界落在上一次压缩点上——上一轮的指令行与摘要行不回到历史", async () => {
      // 第二次压缩后（种子奇数 user / 偶数 assistant）：上一轮的指令行（5）与
      // 摘要行（6 = 上一次压缩点）在窗口下界 6 之下——范围是开区间 (6, 8]；
      // 本轮的指令行（9）与摘要行（10 = 新压缩点）在窗口上界之上
      prismaStub.messages = seedRows(12);
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(1000000);
      const model = useScriptedModel("回答");
      await useSessionState(sessions, {
        compactedUpToId: 10,
        summary: "新摘要",
        compactedKeptFromId: 6,
        compactedKeptToId: 8,
      });
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      // 范围 (6, 8] ∪ (10, ∞)：5、6（上一轮）与 9、10（本轮）都不回喂
      expect(fedRows(model)).toEqual(["行7", "行8", "行11", "行12"]);
    });

    it.each([
      [
        "compactedKeptFromId",
        { compactedKeptFromId: null, compactedKeptToId: 5 },
      ],
      [
        "compactedKeptToId",
        { compactedKeptFromId: 3, compactedKeptToId: null },
      ],
    ])(
      "两个新列任一为空（存量会话）：历史只取压缩点之后——%s 为空",
      async (_column, kept) => {
        const { sessions, service, setModelRow } = makeAutoService();
        setModelRow(1000000);
        const model = useScriptedModel("回答");
        await useSessionState(sessions, { ...WINDOWED_SESSION_STATE, ...kept });
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
        expect(fedRows(model)).toEqual(["行7", "行8"]);
        // 与改动前逐字相同：顶层 id 区间、没有 OR
        expect(historyWheres()).toContainEqual({ sessionId: 1, id: { gt: 6 } });
      },
    );

    it.each([
      ["窗口上界越过压缩点", { compactedKeptFromId: 3, compactedKeptToId: 9 }],
      ["窗口为空区间", { compactedKeptFromId: 5, compactedKeptToId: 5 }],
      ["窗口两端倒置", { compactedKeptFromId: 7, compactedKeptToId: 5 }],
    ])("窗口与压缩点的次序不成立：按旧行为读——%s", async (_case, kept) => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(1000000);
      const model = useScriptedModel("回答");
      await useSessionState(sessions, { ...WINDOWED_SESSION_STATE, ...kept });
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      // 宁可不带窗口，也不把旧的指令行与摘要行（6）带回模型历史
      expect(fedRows(model)).toEqual(["行7", "行8"]);
      expect(historyWheres()).toContainEqual({ sessionId: 1, id: { gt: 6 } });
    });

    it("保留窗口里的旧压缩指令行不回喂（读取侧兜底）：紧贴窗口下界的（跨骑）与夹在两个保留组之间的都不出现，窗口内其余行照常、压缩点之后的行照旧、where 形状不变", async () => {
      /** 问答行（奇数 user / 偶数 assistant），正文「行N」 */
      const chatRow = (id: number) => ({
        id,
        sessionId: 1,
        role: id % 2 === 1 ? "user" : "assistant",
        blocks: JSON.stringify([{ type: "text", text: `行${id}` }]),
        error: null,
      });
      /** 批 1 之前失败的压缩留下的：指令行 + 带 error 的半截摘要 */
      const leftover = (id: number, directive: string) => [
        {
          id,
          sessionId: 1,
          role: "user",
          blocks: JSON.stringify([{ type: "text", text: directive }]),
          error: null,
        },
        {
          id: id + 1,
          sessionId: 1,
          role: "assistant",
          blocks: JSON.stringify([{ type: "text", text: "半截摘要" }]),
          error: "boom",
        },
      ];
      // 窗口 (2, 10]、压缩点 12。前置段算计划时把指令行剔出了候选，下界落在 2：
      // 指令行 3 紧贴窗口下界之内（跨骑），指令行 7 夹在两个都被保留的组之间——
      // 窗口是 id 区间，两行都在范围里。11 / 12 是上一轮的指令与摘要（压缩点
      // 之前，本就不读）；15 在压缩点之后（与改动前一致：照旧回喂）
      prismaStub.messages = [
        chatRow(1),
        chatRow(2),
        ...leftover(3, AUTO_COMPACT_DIRECTIVE),
        chatRow(5),
        chatRow(6),
        ...leftover(7, COMPACT_DIRECTIVE),
        chatRow(9),
        chatRow(10),
        {
          id: 11,
          sessionId: 1,
          role: "user",
          blocks: JSON.stringify([{ type: "text", text: COMPACT_DIRECTIVE }]),
          error: null,
        },
        chatRow(12),
        chatRow(13),
        chatRow(14),
        ...leftover(15, COMPACT_DIRECTIVE),
        chatRow(17),
        chatRow(18),
      ];
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(1000000);
      const model = useScriptedModel("回答");
      await useSessionState(sessions, {
        compactedUpToId: 12,
        summary: "摘要",
        compactedKeptFromId: 2,
        compactedKeptToId: 10,
      });
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      const fed = fedTexts(model);
      // 窗口内的两条旧指令行都不出现（soft：两条各自判红，不因第一条失败而漏判另一条）
      expect
        .soft(fed.filter((text) => text.includes("[自动压缩]")))
        .toEqual([]);
      expect
        .soft(fed.filter((text) => text === COMPACT_DIRECTIVE))
        .toHaveLength(1);
      // 窗口内其余行照常回喂（半截摘要带 error 本就不回喂）；压缩点之后的行照旧
      expect(fedRows(model)).toEqual([
        "行5",
        "行6",
        "行9",
        "行10",
        "行13",
        "行14",
        "行17",
        "行18",
      ]);
      // 窗口本身不变：读取范围照旧是 压缩点之后 ∪ 保留窗口
      expect(historyWheres()).toContainEqual({
        sessionId: 1,
        OR: [{ id: { gt: 12 } }, { id: { gt: 2, lte: 10 } }],
      });
    });
  });

  describe("压缩轮接线：前置段、摘要请求与保留窗口（CH9–CH13）", () => {
    /** 对话行：text 为正文；extra 追加在正文之后（工具调用块等） */
    const row = (
      id: number,
      role: "user" | "assistant",
      text: string,
      extra: Array<Record<string, unknown>> = [],
    ) => ({
      id,
      sessionId: 1,
      role,
      blocks: JSON.stringify([{ type: "text", text }, ...extra]),
      error: null,
    });

    /** 四轮短对话（id 1..8）：全部进得了大窗口的保留窗口预算 */
    const fourTurns = () =>
      Array.from({ length: 4 }, (_, i) => [
        row(i * 2 + 1, "user", `问${i + 1}`),
        row(i * 2 + 2, "assistant", `答${i + 1}`),
      ]).flat();

    /** 首次模型调用收到的摘要请求：system、对话消息条数（system 除外）、
     *  user 消息文本与注入的工具名 */
    const summaryRequestOf = (model: ReturnType<typeof useScriptedModel>) => {
      const [call] = model.callsLog;
      const conversation = call.messages.filter((m) => m.type !== "system");
      return {
        system: String(call.messages[0].content),
        historyLength: conversation.length,
        userTexts: conversation.map((m) =>
          typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        ),
        toolNames: call.toolNames,
      };
    };

    /** 中止槽位是否仍注册着会话 1 */
    const slotHeld = (service: ChatService) =>
      (service as unknown as { aborts: Map<number, unknown> }).aborts.has(1);

    /** 探测旁路：给超限探测让策略判定压缩（绕开真实的预算探测——用例要钉的
     *  是压缩轮里的事，不是探测） */
    const bypassProbe = (service: ChatService) =>
      vi
        .spyOn(
          service as unknown as {
            probeSendCost(
              params: { sessionId: number; content: string },
              userId: number,
            ): Promise<CompactionProbe | null>;
          },
          "probeSendCost",
        )
        .mockResolvedValue({
          cost: 9000,
          contextWindow: 10000,
          historyTokens: 5000,
          modelKey: "openai-compatible:m:10000",
        });

    /** 自动压缩策略的结算面（真实对象，供透传 spy） */
    const policyOf = (service: ChatService) =>
      (
        service as unknown as {
          compactionPolicy: {
            recordFailure(): void;
            recordAborted(): void;
            recordSuccess(): void;
          };
        }
      ).compactionPolicy;

    it("手动压缩·没有可摘要的内容：不落指令行、不跑摘要轮、发 COMPACT_NOT_NEEDED、压缩态不动、不触发 PreCompact", async () => {
      // 大窗：四轮短对话全部进得了保留窗口（至少保留最后一轮）——没有可摘要的行
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(200000);
      prismaStub.messages = fourTurns();
      const model = useScriptedModel("摘要内容");
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const emitted = emittedNotices();
      try {
        await expect(service.compact(1, 1)).resolves.toBeUndefined();
        expect(preCompact).not.toHaveBeenCalled();
        expect(emitted.notices).toEqual([
          { type: "notice", code: "COMPACT_NOT_NEEDED", level: "info" },
        ]);
      } finally {
        emitted.off();
        preCompact.mockRestore();
      }
      expect(persistedTextsOf(sessions, "user")).toEqual([]);
      expect(model.calls).toBe(0);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
      expect(slotHeld(service)).toBe(false);
    });

    it("归档会话的 /compact 不触发 PreCompact：会话校验先于一切，被拒的请求零副作用", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      await useSessionState(sessions, { archivedAt: new Date() });
      const model = useScriptedModel("摘要内容");
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const emitted = emittedNotices();
      try {
        await expect(service.compact(1, 1)).rejects.toThrow("ARCHIVED_SESSION");
        // 次序对齐前 PreCompact 先于会话校验：归档会话的 /compact 会触发 hook
        expect(preCompact).not.toHaveBeenCalled();
        expect(emitted.notices).toEqual([]);
      } finally {
        emitted.off();
        preCompact.mockRestore();
      }
      expect(persistedTextsOf(sessions, "user")).toEqual([]);
      expect(model.calls).toBe(0);
      expect(slotHeld(service)).toBe(false);
    });

    it("未配模型的会话 /compact：reject NO_MODEL、不落指令行、不触发 PreCompact、不发失败提示（预检业务码回到前置段）", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      sessions.getEffectiveModelId.mockResolvedValue(null);
      const model = useScriptedModel("摘要内容");
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const emitted = emittedNotices();
      try {
        // 业务码由前置段的装配报出（不是摘要轮编排器抛错的 exception 判定）
        await expect(service.compact(1, 1)).rejects.toThrow("NO_MODEL");
        expect(preCompact).not.toHaveBeenCalled();
        expect(emitted.notices).toEqual([]);
      } finally {
        emitted.off();
        preCompact.mockRestore();
      }
      expect(persistedTextsOf(sessions, "user")).toEqual([]);
      expect(model.calls).toBe(0);
      expect(slotHeld(service)).toBe(false);
    });

    it("未配模型的会话自动压缩：前置段抛错折成 AUTO_COMPACT_FAILED(exception) 并退避，原发送照常", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      sessions.getEffectiveModelId.mockResolvedValue(null);
      useScriptedModel("回答");
      // 探测对装配抛错返回 null（不检测不压缩）——旁路探测，钉前置段自己的
      // 抛错路径；两次发送都给同一个超限探测
      const probe = bypassProbe(service);
      const emitted = emittedNotices();
      // 全部 chunk（终审修复波 A：这条路径过界之后原发送在模型解析处抛错，
      // 经 ST4 (b) 补推一个静默 error 终态——序列要有断言）
      const chunks: ChatStreamChunk[] = [];
      const offChunks = onChatChunk((_sessionId, chunk) => chunks.push(chunk));
      try {
        // 原发送照常放行：它自己也因未配模型以同一业务码失败（用户消息已落库）
        await expect(
          service.send({ sessionId: 1, content: "用户问题" }, 1),
        ).rejects.toThrow("NO_MODEL");
        expect(marksOf(chunks)).toEqual([
          "round-end:compaction",
          "notice:AUTO_COMPACT_FAILED",
          "error(quiet):UNKNOWN",
        ]);
        await expect(
          service.send({ sessionId: 1, content: "问题2" }, 1),
        ).rejects.toThrow("NO_MODEL");
      } finally {
        emitted.off();
        offChunks();
        probe.mockRestore();
      }
      // 第二次发送被退避跳过（没有过界）、在模型解析处首轮就抛错：不补推——
      // 序列不再增长
      expect(marksOf(chunks)).toHaveLength(3);
      expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题", "问题2"]);
      // 第一次发送提示一次；第二次被退避跳过（没有第二条提示）
      expect(emitted.notices).toEqual([
        {
          type: "notice",
          code: "AUTO_COMPACT_FAILED",
          level: "error",
          reason: "exception",
          detail: "NO_MODEL",
        },
      ]);
    });

    it("手动压缩·成功：模型收到的是摘要请求——系统提示词固定、一条 user 消息、不带工具；落库的指令行文案不变", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      const model = useScriptedModel("摘要内容");
      await service.compact(1, 1);
      const request = summaryRequestOf(model);
      expect(request.system).toBe(SUMMARY_SYSTEM_PROMPT);
      expect(request.historyLength).toBe(1);
      expect(request.userTexts[0]).toContain("<conversation>");
      expect(request.userTexts[0]).toContain("整理成一份上下文摘要");
      // 发给模型的指令是另一套（只在摘要请求里）；落库的指令 user 行文案不变
      expect(request.userTexts[0]).not.toContain(COMPACT_DIRECTIVE);
      expect(request.toolNames).toEqual([]);
      expect(persistedTextsOf(sessions, "user")).toEqual([COMPACT_DIRECTIVE]);
    });

    it("成功：压缩态一次写入，带保留窗口；摘要正文尾部带文件清单", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      // 首轮带 read / write 工具调用（工具结果超窗）——待摘要；末轮短——进保留窗口
      prismaStub.messages = [
        row(1, "user", "帮我改 b.ts"),
        row(2, "assistant", "先读", [
          {
            type: "tool_call",
            toolCallId: "t1",
            toolName: "read",
            args: { path: "src/a.ts" },
            state: "done",
            output: "源码".repeat(10000),
          },
          {
            type: "tool_call",
            toolCallId: "t2",
            toolName: "write",
            args: { path: "src/b.ts" },
            state: "done",
          },
        ]),
        row(3, "user", "继续"),
        row(4, "assistant", "改好了"),
      ];
      useScriptedModel("摘要内容");
      await service.compact(1, 1);
      // 第四参 = 保留窗口 (2, 4]；文件清单取自全部工具调用块，追加在正文之后
      expect(sessions.updateSummary.mock.calls).toEqual([
        [
          1,
          "摘要内容\n\n<read-files>\nsrc/a.ts\n</read-files>\n\n<modified-files>\nsrc/b.ts\n</modified-files>",
          101,
          { fromId: 2, toId: 4 },
        ],
      ]);
    });

    it("再压缩（迭代式）：请求以 <previous-summary> 开头；待摘要不含上一次压缩点之前的原始历史", async () => {
      prismaStub.messages = seedRows(8);
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(1000000);
      // 上一次压缩点 6、保留窗口 (4, 5]；点之后只有一轮（7、8）且进得了新窗口——
      // 待摘要 = 上一次的保留窗口（行 5）
      await useSessionState(sessions, {
        compactedUpToId: 6,
        summary: "旧摘要",
        compactedKeptFromId: 4,
        compactedKeptToId: 5,
      });
      const model = useScriptedModel("新摘要");
      await service.compact(1, 1);
      const [text] = summaryRequestOf(model).userTexts;
      expect(
        text.startsWith("<previous-summary>\n旧摘要\n</previous-summary>"),
      ).toBe(true);
      expect(text).toContain("<conversation>");
      expect(text).toContain("行5");
      // 压缩点之前的原始历史（1–4）与点之后的保留窗口（6–8）都不进摘要
      for (const n of [1, 2, 3, 4, 6, 7, 8]) {
        expect(text).not.toContain(`行${n}`);
      }
      // 新窗口的下界落在上一次压缩点上：旧的指令行与摘要行不回到模型历史
      expect(sessions.updateSummary.mock.calls).toEqual([
        [1, "新摘要", 101, { fromId: 6, toId: 8 }],
      ]);
    });

    it("历史里的旧压缩指令行（批 1 之前失败留下的）：不进摘要请求、不落在保留窗口里", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(100000);
      // 中间一轮超大（超出保留窗口预算）：它之前的行待摘要，末轮进窗口
      prismaStub.messages = [
        row(1, "user", "问1"),
        row(2, "assistant", "答1"),
        row(3, "user", COMPACT_DIRECTIVE),
        { ...row(4, "assistant", "半截摘要"), error: "boom" },
        row(5, "user", "巨".repeat(50000)),
        row(6, "assistant", "答2"),
        row(7, "user", "问3"),
        row(8, "assistant", "答3"),
      ];
      const model = useScriptedModel("摘要内容");
      await service.compact(1, 1);
      const [text] = summaryRequestOf(model).userTexts;
      expect(text).toContain("问1");
      expect(text).not.toContain(COMPACT_DIRECTIVE);
      expect(text).not.toContain("半截摘要");
      // 保留窗口 (6, 8]：指令行 3 在窗口之外
      expect(sessions.updateSummary.mock.calls[0][3]).toEqual({
        fromId: 6,
        toId: 8,
      });
    });

    it("保留窗口里的消息回到下一次发送的模型历史，窗口之前的不在", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(50000);
      prismaStub.messages = [
        row(1, "user", "巨".repeat(30000)),
        row(2, "assistant", "巭".repeat(30000)),
        row(3, "user", "行3"),
        row(4, "assistant", "行4"),
        row(5, "user", "行5"),
        row(6, "assistant", "行6"),
      ];
      // 回填写进会话态（生产由 updateSummary 落库）：之后的发送按新压缩态读历史
      sessions.updateSummary.mockImplementation(
        async (_id: number, summary: string, upToId: number, kept) => {
          await useSessionState(sessions, {
            summary,
            compactedUpToId: upToId,
            compactedKeptFromId: kept?.fromId,
            compactedKeptToId: kept?.toId,
          });
        },
      );
      const model = useScriptedModel("摘要内容", "回答");
      await service.compact(1, 1);
      expect(sessions.updateSummary.mock.calls[0][3]).toEqual({
        fromId: 2,
        toId: 6,
      });
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      // 范围 (2, 6] ∪ (压缩点 101, ∞)：3–6 回到历史，1–2 只剩摘要
      expect(fedRows(model, 1)).toEqual(["行3", "行4", "行5", "行6"]);
      expect(historyWheres()).toContainEqual({
        sessionId: 1,
        OR: [{ id: { gt: 101 } }, { id: { gt: 2, lte: 6 } }],
      });
    });

    it("自动压缩·没有可摘要的内容：不落指令行、不计失败；压完仍超限时提示一次压缩无效", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      prismaStub.messages = fourTurns();
      useScriptedModel("答1", "答2");
      // 探测旁路：历史短小但要走压缩（四轮都进得了保留窗口——前置段跳过）
      const probe = bypassProbe(service);
      // 策略结算面（透传 spy）：跳过不计失败、不暂停，按成功结算一次
      const policy = policyOf(service);
      const recordFailure = vi.spyOn(policy, "recordFailure");
      const recordAborted = vi.spyOn(policy, "recordAborted");
      const recordSuccess = vi.spyOn(policy, "recordSuccess");
      const emitted = emittedNotices();
      try {
        await service.send({ sessionId: 1, content: "问题1" }, 1);
        await service.send({ sessionId: 1, content: "问题2" }, 1);
        expect(recordFailure).not.toHaveBeenCalled();
        expect(recordAborted).not.toHaveBeenCalled();
        // 按成功结算一次（写冷却基线——第二次发送在冷却带内不再进压缩轮）
        expect(recordSuccess).toHaveBeenCalledTimes(1);
        // 压完仍 ≥ 80% 窗口：「压缩无效」提示一次，没有失败提示
        expect(emitted.notices).toEqual([
          {
            type: "notice",
            code: "AUTO_COMPACT_INEFFECTIVE",
            level: "warning",
          },
        ]);
      } finally {
        emitted.off();
        probe.mockRestore();
        recordFailure.mockRestore();
        recordAborted.mockRestore();
        recordSuccess.mockRestore();
      }
      expect(persistedTextsOf(sessions, "user")).toEqual(["问题1", "问题2"]);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
    });

    it("前置段期间被停止：不落指令行、不触发 PreCompact、不跑摘要轮；自动路径按被停止结算（recordAborted + AUTO_COMPACT_STOPPED）", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      prismaStub.messages = seedHistory();
      const model = useScriptedModel("摘要内容", "回答");
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const recordAborted = vi.spyOn(policyOf(service), "recordAborted");
      // 每次历史读返回之前先按「停止」：手动压缩的第一次读、自动路径的第一次读
      // （探测已旁路）都是前置段的装配读——模拟装配期间被停止；原发送的空轮
      // 若再读，重复 abort 同一个控制器是空操作
      const probe = bypassProbe(service);
      const read = prismaStub.messageFindMany.getMockImplementation()!;
      prismaStub.messageFindMany.mockImplementation(async (args) => {
        service.stop(1);
        return read(args);
      });
      const emitted = emittedNotices();
      try {
        // 手动：被停止不提示，compact() 正常收尾
        await expect(service.compact(1, 1)).resolves.toBeUndefined();
        expect(emitted.notices).toEqual([]);
        // 自动：按被停止结算（暂停 + 提示）；原发送带着已中止的信号跑空轮
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
        expect(recordAborted).toHaveBeenCalledTimes(1);
        expect(emitted.notices).toEqual([
          { type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" },
        ]);
        // 两条路径都没为一次不会发生的压缩发信号（spy 断言须在还原之前）
        expect(preCompact).not.toHaveBeenCalled();
      } finally {
        emitted.off();
        preCompact.mockRestore();
        recordAborted.mockRestore();
        probe.mockRestore();
        prismaStub.messageFindMany.mockImplementation(read);
      }
      expect(model.calls).toBe(0);
      expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题"]);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
      expect(slotHeld(service)).toBe(false);
    });

    it("手动压缩·已压缩会话、压缩点之后没有新行：跳过——COMPACT_NOT_NEEDED、不落指令行、不跑摘要轮、不触发 PreCompact", async () => {
      // 压缩点 2 之后就一轮（3、900），全部进得了保留窗口——连续压缩的第二次
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      await useSessionState(sessions, COMPACTED_SESSION_STATE);
      const model = useScriptedModel("摘要内容");
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const emitted = emittedNotices();
      try {
        await expect(service.compact(1, 1)).resolves.toBeUndefined();
        expect(preCompact).not.toHaveBeenCalled();
        expect(emitted.notices).toEqual([
          { type: "notice", code: "COMPACT_NOT_NEEDED", level: "info" },
        ]);
      } finally {
        emitted.off();
        preCompact.mockRestore();
      }
      expect(persistedTextsOf(sessions, "user")).toEqual([]);
      expect(model.calls).toBe(0);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
      expect(slotHeld(service)).toBe(false);
    });

    it("前置段期间被停止、计划恰是没有可摘要的内容：中止优先于跳过——自动路径按被停止结算（recordAborted + AUTO_COMPACT_STOPPED），不按成功结算、不弹「压缩无效」", async () => {
      // 大窗 + 四轮短对话：计划是 nothing（同「自动压缩·没有可摘要的内容」）
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(200000);
      prismaStub.messages = fourTurns();
      useScriptedModel("答1");
      const policy = policyOf(service);
      const recordAborted = vi.spyOn(policy, "recordAborted");
      const recordSuccess = vi.spyOn(policy, "recordSuccess");
      const probe = bypassProbe(service);
      // 前置段装配读返回之前先按「停止」（停法同上一条）
      const read = prismaStub.messageFindMany.getMockImplementation()!;
      prismaStub.messageFindMany.mockImplementation(async (args) => {
        service.stop(1);
        return read(args);
      });
      const emitted = emittedNotices();
      try {
        await service.send({ sessionId: 1, content: "问题1" }, 1);
        expect(recordAborted).toHaveBeenCalledTimes(1);
        expect(recordSuccess).not.toHaveBeenCalled();
        // 只有被停止提示：没有「压缩无效」（按成功结算 skipped 才会弹）
        expect(emitted.notices).toEqual([
          { type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" },
        ]);
        // 手动：被停止不提示——不是「不需要压缩」
        await expect(service.compact(1, 1)).resolves.toBeUndefined();
        expect(emitted.notices).toEqual([
          { type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" },
        ]);
        expect(recordAborted).toHaveBeenCalledTimes(1);
      } finally {
        emitted.off();
        recordAborted.mockRestore();
        recordSuccess.mockRestore();
        probe.mockRestore();
        prismaStub.messageFindMany.mockImplementation(read);
      }
      expect(persistedTextsOf(sessions, "user")).toEqual(["问题1"]);
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      expect(slotHeld(service)).toBe(false);
    });

    it("PreCompact 评估期间被停止：不落指令行、不跑摘要轮、不回滚；自动路径按被停止结算（recordAborted + AUTO_COMPACT_STOPPED）", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      prismaStub.messages = seedHistory();
      const model = useScriptedModel("摘要内容", "回答");
      const probe = bypassProbe(service);
      const recordAborted = vi.spyOn(policyOf(service), "recordAborted");
      // PreCompact 评估期间按「停止」：手动压缩与自动路径各停掉自己的注册控制器
      const preCompact = vi
        .spyOn(hooks(), "preCompact")
        .mockImplementation(async () => {
          service.stop(1);
        });
      const emitted = emittedNotices();
      try {
        // 自动：按被停止结算（暂停 + 提示）；原发送带着已中止的信号跑空轮
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
        // 手动：被停止不提示，compact() 正常收尾
        await expect(service.compact(1, 1)).resolves.toBeUndefined();
        expect(recordAborted).toHaveBeenCalledTimes(1);
        expect(emitted.notices).toEqual([
          { type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" },
        ]);
        expect(preCompact).toHaveBeenCalledTimes(2);
      } finally {
        emitted.off();
        preCompact.mockRestore();
        recordAborted.mockRestore();
        probe.mockRestore();
      }
      expect(model.calls).toBe(0);
      // 没有指令行（只有原发送的用户消息）、没有回滚删行、压缩态不动
      expect(persistedTextsOf(sessions, "user")).toEqual(["用户问题"]);
      expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
      expect(sessions.updateSummary).not.toHaveBeenCalled();
      expect(slotHeld(service)).toBe(false);
    });

    it("前置段把生效模型的引用与当前时间传给共享包：摘要预算按该族校准计、摘要请求带当前时间行", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      const model = useScriptedModel("摘要内容");
      prepareCompactionCalls.inputs.length = 0;
      const before = Date.now();
      await service.compact(1, 1);
      const after = Date.now();
      expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
      // 共享包的压缩计划恰算一次：模型引用 = 生效模型（服务商类型 + 模型 id），
      // now = 前置段那一刻的当前时间
      expect(prepareCompactionCalls.inputs).toHaveLength(1);
      const [input] = prepareCompactionCalls.inputs;
      expect(input?.calibration).toEqual({
        providerType: providerRow.type,
        modelName: "m",
      });
      expect(input?.now).toBeInstanceOf(Date);
      const now = (input?.now as Date).getTime();
      expect(now).toBeGreaterThanOrEqual(before);
      expect(now).toBeLessThanOrEqual(after);
      // 模型实收的摘要请求带着时间行（CH12：日期原样保留的基准）
      expect(summaryRequestOf(model).userTexts[0]).toContain("当前时间：");
    });
  });

  /**
   * 首步溢出恢复（CH15）：用户发送的回合首步即溢出（零可见块 + 错误码
   * CONTEXT_OVERFLOW）→ 编排器暂挂（不落行、不推终态）→ 服务层走一次压缩轮
   * （trigger auto、不进自动压缩策略的账）→ 成功后发提示、不落新输入重跑本回合
   * （regenerate、不再暂挂）；失败 / 没有可摘要的内容照常报带建议的溢出错误；
   * 被停止推 finish + warning 提示。恢复发生在用户消息落库之后——用例的历史
   * 种子装成真库（落库回写、回滚删行、压缩态写回会话）
   */
  describe("首步溢出恢复（CH15）", () => {
    type Made = ReturnType<typeof makeAutoService>;
    /** appendMessage 的带参替身视图（夹具里的原类型不带参数） */
    type Appender = Mock<(p: AppendMessageParams) => Promise<{ id: number }>>;
    type PolicyFace = {
      recordFailure(): void;
      recordAborted(): void;
      recordSuccess(): void;
    };

    /** 首步溢出的上游报错（Anthropic 形态：HTTP 400 + prompt is too long） */
    const overflowError = () =>
      Object.assign(
        new Error("prompt is too long: 215001 tokens > 200000 maximum"),
        { status: 400 },
      );
    /** 首步即溢出的脚本步：零可见块后上游抛错 */
    const overflowTurn = (): StepScript => ({
      steps: [],
      error: overflowError(),
    });
    const sendTooLong = (service: ChatService) =>
      service.send({ sessionId: 1, content: "这条消息放不下" }, 1);
    /** 待摘要的长历史：一轮超长问答（两条 4 万 CJK 字符——两种计数口径下都超出
     *  保留窗口预算 20000）；其后就是用户这条消息（id 100），进保留窗口 */
    const longTurn = () => [
      {
        id: 1,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "巨".repeat(40000) }]),
        error: null,
      },
      {
        id: 2,
        sessionId: 1,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text: "巭".repeat(40000) }]),
        error: null,
      },
    ];

    /** appendMessage 回写历史种子（缺省替身只发行 id）：恢复发生在用户消息落库
     *  之后，压缩的前置段与重跑的历史读都要读到新落的行。成功轮编排器传的
     *  error 是空串——这里与种子行一样记 null（读通道按 error: null 过滤） */
    const appendIntoHistory = (made: Made) => {
      const appendMock = made.sessions.appendMessage as unknown as Appender;
      appendMock.mockImplementation(async (p) => {
        const id = made.takeId();
        prismaStub.messages.push({
          id,
          sessionId: p.sessionId,
          role: p.role,
          blocks: p.blocks,
          error: p.error || null,
        });
        return { id };
      });
    };

    /** 回滚删行真的删（缺省替身只回 count）：sessionId 过滤 + id ≥ 指令行 / id in；
     *  afterEach 还原缺省实现 */
    const deleteForReal = async (
      args: MessageDeleteManyArgs,
    ): Promise<{ count: number }> => {
      const { where } = args;
      const inScope = (row: (typeof prismaStub.messages)[number]) =>
        (where.sessionId === undefined || row.sessionId === where.sessionId) &&
        ("in" in where.id
          ? where.id.in.includes(row.id)
          : row.id >= where.id.gte);
      const before = prismaStub.messages.length;
      prismaStub.messages = prismaStub.messages.filter((row) => !inScope(row));
      return { count: before - prismaStub.messages.length };
    };

    const useHistoryDb = (made: Made) => {
      appendIntoHistory(made);
      prismaStub.messageDeleteMany.mockImplementation(deleteForReal);
    };

    /** 摘要轮落第一条 assistant 行时抛错（编排器 try 体内逃逸——没有终态 chunk，
     *  结算处在回滚之后补发静默 error）：只拦第一条 assistant 行，暂挂轮 fail()
     *  落的错误行照常写；其余沿用 useHistoryDb 装的回写实现 */
    const failFirstAssistantRow = (made: Made) => {
      const appendMock = made.sessions.appendMessage as unknown as Appender;
      const append = appendMock.getMockImplementation()!;
      let assistantRows = 0;
      appendMock.mockImplementation(async (p) => {
        if (p.role === "assistant" && assistantRows++ === 0) {
          throw new Error("ROW_WRITE_FAILED");
        }
        return append(p);
      });
    };

    /** 压缩态回填写进会话替身（生产里 updateSummary 落库）：重跑按新压缩态读历史 */
    const commitIntoSession = (sessions: Made["sessions"]) => {
      sessions.updateSummary.mockImplementation(
        async (
          _id: number,
          summary: string,
          upToId: number,
          kept?: { fromId: number; toId: number },
        ) => {
          await useSessionState(sessions, {
            summary,
            compactedUpToId: upToId,
            compactedKeptFromId: kept?.fromId,
            compactedKeptToId: kept?.toId,
          });
        },
      );
    };

    /** 自动压缩策略的三个结算面 spy（透传真实对象）：钉「恢复用的压缩不进策略的
     *  账」；restore 逐个还原 */
    const policySpies = (service: ChatService) => {
      const policy = (service as unknown as { compactionPolicy: PolicyFace })
        .compactionPolicy;
      const spies = {
        recordFailure: vi.spyOn(policy, "recordFailure"),
        recordAborted: vi.spyOn(policy, "recordAborted"),
        recordSuccess: vi.spyOn(policy, "recordSuccess"),
      };
      return {
        ...spies,
        restore: () => Object.values(spies).forEach((spy) => spy.mockRestore()),
      };
    };

    /** 主模型行（id 5）带备选 id 7；备选是另一家同用户的服务商（id 2）下的 llm */
    const modelRowsWithFallback: Record<number, Record<string, unknown>> = {
      5: {
        id: 5,
        providerId: 1,
        modelId: "m",
        type: "llm",
        temperature: null,
        topP: null,
        maxTokens: 100,
        contextWindow: 200000,
        fallbackModelId: 7,
      },
      7: {
        id: 7,
        providerId: 2,
        modelId: "fb",
        type: "llm",
        temperature: null,
        topP: null,
        maxTokens: null,
        contextWindow: null,
        fallbackModelId: null,
      },
    };
    const providerRowsWithFallback: Record<number, Record<string, unknown>> = {
      1: providerRow,
      2: {
        id: 2,
        type: "openai-compatible",
        baseUrl: "http://fb",
        apiKey: null,
        extraHeaders: null,
        contextWindow: null,
        userId: 1,
      },
    };

    /** 模型行 / 服务商行的 findUnique 按 id 分发（备选模型与主模型共用
     *  createChatModel 替身——同一脚本序列） */
    const withFallbackModel = () => {
      assembleReads.model.findUnique.mockImplementation(
        async ({ where }: { where: { id: number } }) =>
          modelRowsWithFallback[where.id],
      );
      assembleReads.provider.findUnique.mockImplementation(
        async ({ where }: { where: { id: number } }) =>
          providerRowsWithFallback[where.id],
      );
    };

    /** 终态 chunk 的标签（非终态不出现）：finish / error(quiet):码 / notice:码 /
     *  round-end:原因（过界——恢复用的压缩轮静默，一次发送的流里既没有第二个
     *  终态、也不该有过界） */
    const terminalLabel = (chunk: ChatStreamChunk): string[] =>
      chunk.type === "finish"
        ? ["finish"]
        : chunk.type === "error"
          ? [`error${chunk.quiet ? "(quiet)" : ""}:${chunk.errorCode}`]
          : chunk.type === "notice"
            ? [`notice:${chunk.code}`]
            : chunk.type === "round-end"
              ? [`round-end:${chunk.reason}`]
              : [];

    /** 流里指定类型的 chunk（类型谓词收窄——notice.code / text-delta.text 可直接读） */
    const chunksOfType = <T extends ChatStreamChunk["type"]>(
      chunks: ChatStreamChunk[],
      type: T,
    ): Extract<ChatStreamChunk, { type: T }>[] =>
      chunks.filter(
        (chunk): chunk is Extract<ChatStreamChunk, { type: T }> =>
          chunk.type === type,
      );

    /** chunk 流的读法（纯函数，不含订阅）。恢复用的压缩轮对控制端静默——摘要轮
     *  的增量与它自己的终态（含 quiet error）不出主进程，一次发送的流里只有一个
     *  终态；errorChunks 只收不带 quiet 的 error、errors 收全部 error */
    const streamReads = (chunks: ChatStreamChunk[]) => {
      const of = <T extends ChatStreamChunk["type"]>(type: T) =>
        chunksOfType(chunks, type);
      const textOf = (chunk: { text: string }) => chunk.text;
      return {
        chunks,
        notices: () => of("notice"),
        noticeCodes: () => of("notice").map((notice) => notice.code),
        errors: () => of("error"),
        errorChunks: () => of("error").filter((chunk) => !chunk.quiet),
        finishCount: () => of("finish").length,
        terminals: () => chunks.flatMap(terminalLabel),
        /** 全部文本增量拼成的正文（摘要轮的增量不得出现在这里） */
        text: () => of("text-delta").map(textOf).join(""),
        /** 第一个 JSON 文本含给定片段的 chunk 下标（-1 = 没出现） */
        chunkIndex: (needle: string) =>
          chunks.findIndex((chunk) => JSON.stringify(chunk).includes(needle)),
      };
    };

    /** chat 流 chunk 的订阅（本组用例共用）：按发生序收全部 chunk，读法见
     *  streamReads；用例末 off() 退订 */
    const streamTap = () => {
      const chunks: ChatStreamChunk[] = [];
      const off = onChatChunk((_sessionId, chunk) => chunks.push(chunk));
      return { off, ...streamReads(chunks) };
    };

    const rowText = (row: { blocks: string }): string =>
      (JSON.parse(row.blocks)[0] as { text?: string }).text ?? "";
    /** 本次流程里落的行（夹具的落库行 id 从 100 起、种子行都在 100 以下；回滚
     *  删掉的行不在） */
    const appendedRows = () =>
      prismaStub.messages.filter((row) => row.id >= 100);
    /** 本次落的用户行（压缩指令行除外） */
    const userRows = () =>
      appendedRows()
        .filter(
          (row) => row.role === "user" && !isCompactDirective(rowText(row)),
        )
        .map(rowText);
    /** 本次落的压缩指令行 */
    const directiveRows = () =>
      appendedRows()
        .filter(
          (row) => row.role === "user" && isCompactDirective(rowText(row)),
        )
        .map(rowText);
    /** 库里带错误的 assistant 行 */
    const errorRows = () =>
      prismaStub.messages.filter(
        (row) => row.role === "assistant" && !!row.error,
      );
    /** updateSummary 的保留窗口（第四参） */
    const keptOfUpdate = (sessions: Made["sessions"]) =>
      sessions.updateSummary.mock.calls[0]?.[3];
    /** 中止槽位是否仍注册着会话 1 */
    const abortSlotHeld = (service: ChatService) =>
      (service as unknown as { aborts: Map<number, unknown> }).aborts.has(1);

    /** 服务里真实的自动压缩策略（钉暂停态与解除） */
    const policyOf = (
      service: ChatService,
    ): {
      recordAborted(id: number): void;
      isPaused(id: number): boolean;
      decide(id: number, probe: CompactionProbe): unknown;
    } => (service as unknown as { compactionPolicy: unknown }).compactionPolicy;

    /** 超限且正文充足的探测结果（200000 窗口）：策略判定的输入——不是 paused /
     *  退避 / 冷却带的话回 compact */
    const overProbe: CompactionProbe = {
      cost: 170000,
      contextWindow: 200000,
      historyTokens: 80000,
      modelKey: "openai-compatible:m:200000",
    };

    /** 手动压缩之后往历史里再放一轮超长问答：下一次首步溢出才有可摘要的内容
     *  （行 id 接着本次流程的自增序，排在压缩点之后） */
    const seedLongExchange = (made: Made) => {
      const row = (role: "user" | "assistant", char: string) => ({
        id: made.takeId(),
        sessionId: 1,
        role,
        blocks: JSON.stringify([{ type: "text", text: char.repeat(40000) }]),
        error: null,
      });
      prismaStub.messages.push(row("user", "巨"), row("assistant", "巭"));
    };

    /** 转录门面与其回合钩子的类型（记录替身的签名） */
    type TranscriptFacade = ReturnType<typeof sessionTranscripts>;
    type TurnHooks = ReturnType<TranscriptFacade["turnHooks"]>;
    type TurnEndInput = TranscriptTurnEndInput & { turnKey: string };
    /** 回合钩子的记录型包装：原钩子照调，按发生序记 turn_start(回合种类) /
     *  turn_end(状态)；turn_end 落下之后可挂回调（「停止」落在暂挂轮收尾窗口里
     *  的计时点） */
    const recordingTurnHooks = (
      hooks: TurnHooks,
      events: string[],
      onTurnEnd?: (input: TranscriptTurnEndInput) => Promise<void>,
    ) => ({
      turnStart: (id: number, input: TranscriptTurnStartInput) => {
        events.push(`turn_start(${input.kind})`);
        return hooks.turnStart(id, input);
      },
      turnEnd: async (id: number, input: TurnEndInput) => {
        await hooks.turnEnd(id, input);
        events.push(`turn_end(${input.status})`);
        await onTurnEnd?.(input);
      },
    });

    /** 门面的 turnHooks 换成返回记录型钩子的 spy（原方法先绑定，避免递归）；
     *  交回 spy 供 restore */
    const spyTurnHooks = (
      facade: TranscriptFacade,
      events: string[],
      onTurnEnd?: (input: TranscriptTurnEndInput) => Promise<void>,
    ) => {
      const turnHooks = facade.turnHooks.bind(facade);
      return vi
        .spyOn(facade, "turnHooks")
        .mockImplementation(() =>
          recordingTurnHooks(turnHooks(), events, onTurnEnd),
        );
    };

    /** 门面的 recordCompact 换成记 compact_boundary(触发来源) 的 spy（原方法照
     *  调）；交回 spy 供 restore */
    const spyRecordCompact = (facade: TranscriptFacade, events: string[]) => {
      const recordCompact = facade.recordCompact.bind(facade);
      return vi
        .spyOn(facade, "recordCompact")
        .mockImplementation((id, trigger) => {
          events.push(`compact_boundary(${trigger})`);
          return recordCompact(id, trigger);
        });
    };

    /** 转录门面的时序记录（本组用例共用）：turn_start 带回合种类、turn_end 带
     *  状态、compact_boundary 带触发来源，按发生序；turn_end 落下之后可挂回调；
     *  restore 还原两个 spy */
    const tapTranscript = (
      onTurnEnd?: (input: TranscriptTurnEndInput) => Promise<void>,
    ) => {
      const events: string[] = [];
      const facade = sessionTranscripts();
      const turnHooksSpy = spyTurnHooks(facade, events, onTurnEnd);
      const compactSpy = spyRecordCompact(facade, events);
      return {
        events,
        restore: () => {
          turnHooksSpy.mockRestore();
          compactSpy.mockRestore();
        },
      };
    };

    afterEach(() => {
      // 回滚删行还原缺省替身（只回 count）——其余用例的断言依赖它
      prismaStub.messageDeleteMany.mockImplementation(async () => ({
        count: 0,
      }));
    });

    it("首步溢出 → 压缩成功 → 重跑成功：不落错误行、提示一次、重跑按新摘要读历史、用户行只落一次、不进自动压缩策略的账", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      const policy = policySpies(made.service);
      const model = useScriptedTurns(
        overflowTurn(),
        "摘要正文",
        "重跑后的回答",
      );
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(3);
        // 没有 error 终态；恢复用的压缩轮对控制端静默——终态序列 = 恢复提示 →
        // 重跑轮的 finish（一次发送只有一个终态），摘要轮的增量不出主进程
        expect(tap.errorChunks()).toEqual([]);
        expect(tap.errors()).toEqual([]);
        expect(tap.finishCount()).toBe(1);
        expect(tap.terminals()).toEqual([
          "notice:CONTEXT_OVERFLOW_RECOVERED",
          "finish",
        ]);
        expect(tap.text()).toBe("重跑后的回答");
        expect(tap.noticeCodes()).toEqual(["CONTEXT_OVERFLOW_RECOVERED"]);
        expect(tap.notices()).toEqual([
          { type: "notice", code: "CONTEXT_OVERFLOW_RECOVERED", level: "info" },
        ]);
        // 提示在重跑之前：重跑的回答出现在提示之后
        expect(tap.chunkIndex("CONTEXT_OVERFLOW_RECOVERED")).toBeLessThan(
          tap.chunkIndex("重跑后的回答"),
        );
        // 第 3 次调用 = 新摘要 + 用户这条消息（旧的原始历史不在）
        expect(String(model.callsLog[2].messages[0].content)).toContain(
          "摘要正文",
        );
        const fed = fedTexts(model, 2);
        expect(fed).toHaveLength(1);
        expect(fed[0]).toContain("这条消息放不下");
        expect(fed[0]).not.toContain("巨");
        // 用户行只落一次；指令行是自动压缩指令；压缩态一次写入、窗口含用户这条
        // 消息（id 100，压缩点 = 摘要行 102）
        expect(userRows()).toEqual(["这条消息放不下"]);
        expect(directiveRows()).toEqual([AUTO_COMPACT_DIRECTIVE]);
        expect(made.sessions.updateSummary).toHaveBeenCalledTimes(1);
        expect(made.sessions.updateSummary.mock.calls[0].slice(0, 3)).toEqual([
          1,
          "摘要正文",
          102,
        ]);
        expect(keptOfUpdate(made.sessions)).toEqual({ fromId: 2, toId: 100 });
        expect(errorRows()).toEqual([]);
        // 不进自动压缩策略的账
        expect(policy.recordFailure).not.toHaveBeenCalled();
        expect(policy.recordAborted).not.toHaveBeenCalled();
        expect(policy.recordSuccess).not.toHaveBeenCalled();
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
        policy.restore();
      }
    });

    it("压缩失败 → 照常报 CONTEXT_OVERFLOW：终态 error 一次、错误行落库、回滚、不发失败提示", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      const policy = policySpies(made.service);
      const model = useScriptedTurns(overflowTurn(), failingSummary());
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(2);
        // 终态序列 = 暂挂轮照普通错误轮推的终态 error 一次（摘要轮自己的 quiet
        // error 不再外发——一次发送只有一个终态）；摘要轮的残文不出主进程
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        expect(tap.errors()).toHaveLength(1);
        expect(tap.text()).toBe("");
        expect(tap.errorChunks()).toHaveLength(1);
        expect(tap.errorChunks()[0]).toMatchObject({
          errorCode: "CONTEXT_OVERFLOW",
        });
        expect(tap.errorChunks()[0].message).toContain("prompt is too long");
        // 带错误的 assistant 行恰一条（摘要轮的残文行已随指令行回滚）
        expect(errorRows()).toHaveLength(1);
        expect(errorRows()[0]).toMatchObject({
          blocks: "[]",
          error: expect.stringContaining("prompt is too long"),
        });
        expect(tap.noticeCodes()).toEqual([]);
        // 回滚：删本会话 id ≥ 指令行（101）的行；最终行里没有指令行
        expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
          where: { sessionId: 1, id: { gte: 101 } },
        });
        expect(directiveRows()).toEqual([]);
        expect(userRows()).toEqual(["这条消息放不下"]);
        expect(made.sessions.updateSummary).not.toHaveBeenCalled();
        expect(policy.recordFailure).not.toHaveBeenCalled();
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
        policy.restore();
      }
    });

    it("摘要轮编排器抛错 → 回滚后补发的静默 error 同样不外发：整条流只有 error CONTEXT_OVERFLOW 一次，指令行已回滚", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      // 摘要轮落 assistant 行时编排器抛错（try 体内逃逸——没有终态 chunk；结算处
      // 在回滚之后补发静默 error）：只拦第一条 assistant 行，暂挂轮 fail() 落的
      // 错误行照常写
      failFirstAssistantRow(made);
      // 摘要轮的模型调用本身成功（残文「半截摘要」）——唯一的失败是落行
      const model = useScriptedTurns(overflowTurn(), "半截摘要", "不该重跑");
      const tap = streamTap();
      const transcript = tapTranscript();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(2);
        // 整条 chunk 流只有暂挂轮的终态 error：摘要轮的残文、它自己的收尾与回滚
        // 后补发的静默 error 都不出主进程
        expect(tap.chunks).toEqual([
          {
            type: "error",
            errorCode: "CONTEXT_OVERFLOW",
            message: "prompt is too long: 215001 tokens > 200000 maximum",
          },
        ]);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        expect(tap.noticeCodes()).toEqual([]);
        // 回滚：删本会话 id ≥ 指令行（101）的行——指令行与半截摘要行都不在库里；
        // 压缩态没写；错误行照常落
        expect(prismaStub.messageDeleteMany).toHaveBeenCalledWith({
          where: { sessionId: 1, id: { gte: 101 } },
        });
        expect(directiveRows()).toEqual([]);
        expect(appendedRows().map((row) => row.role)).toEqual([
          "user",
          "assistant",
        ]);
        expect(made.sessions.updateSummary).not.toHaveBeenCalled();
        expect(errorRows()).toHaveLength(1);
        expect(errorRows()[0]).toMatchObject({
          blocks: "[]",
          error: expect.stringContaining("prompt is too long"),
        });
        expect(abortSlotHeld(made.service)).toBe(false);
        // 转录照旧留痕：摘要轮以 interrupted 收尾（静默只管 chunk）
        expect(transcript.events).toEqual([
          "turn_start(send)",
          "turn_end(error)",
          "turn_start(compact)",
          "turn_end(interrupted)",
        ]);
      } finally {
        transcript.restore();
        tap.off();
      }
    });

    it("压缩被停止 → finish + warning 提示，不重跑，本会话的自动压缩随之暂停；恢复段全程持有中止槽位", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      const policy = policySpies(made.service);
      const internal = made.service as unknown as {
        aborts: Map<number, AbortController>;
        snapshots: Map<number, { text: string }>;
      };
      // 摘要轮脚本：首段推送后挂起直至「停止」
      const hold = new AbortController();
      const model = useScriptedTurns(overflowTurn(), {
        steps: [
          { kind: "text", delta: "半" },
          { kind: "text", delta: "截" },
        ],
        holdForAbort: hold.signal,
      });
      const tap = streamTap();
      try {
        const sending = sendTooLong(made.service);
        // send 在首个 await 前注册中止控制器：恢复段重注册的是同一个——镜像到
        // 脚本的挂起信号上
        const registered = internal.aborts.get(1)!;
        registered.signal.addEventListener("abort", () => hold.abort());
        // 摘要轮起流后按「停止」——恢复用的压缩轮对控制端静默，流里没有它的
        // 增量可等：以脚本模型的第 2 次调用（摘要轮）已发生为计时点
        await vi.waitFor(() => expect(model.calls).toBe(2));
        // 让出一拍：首段「半」已推出（脚本在第二段前挂起，摘要轮仍在进行）
        await new Promise((resolve) => setTimeout(resolve, 0));
        // 摘要轮已推出「半」：既不进流，也不进「切回会话恢复」的流态快照
        expect(internal.snapshots.get(1)?.text ?? "").toBe("");
        // 恢复段全程持有槽位——此刻（压缩轮里）槽位里就是本流的控制器；槽位
        // 空着的话 stop 落空、压缩会成功并重跑，下面的断言即红
        expect(internal.aborts.get(1)).toBe(registered);
        await made.service.stop(1);
        await sending;
        expect(model.calls).toBe(2);
        // 终态序列 = 暂挂轮的 finish → 被停止提示；摘要轮的增量（「半」）与
        // 它自己的收尾都不出主进程，没有 error
        expect(tap.finishCount()).toBe(1);
        expect(tap.terminals()).toEqual([
          "finish",
          "notice:CONTEXT_OVERFLOW_RECOVER_STOPPED",
        ]);
        expect(tap.text()).toBe("");
        expect(tap.errors()).toEqual([]);
        expect(tap.notices()).toEqual([
          {
            type: "notice",
            code: "CONTEXT_OVERFLOW_RECOVER_STOPPED",
            level: "warning",
          },
        ]);
        // 没有重跑：库里只有用户行（指令行与残文摘要行已回滚）、压缩态不动
        expect(userRows()).toEqual(["这条消息放不下"]);
        expect(directiveRows()).toEqual([]);
        expect(errorRows()).toEqual([]);
        expect(made.sessions.updateSummary).not.toHaveBeenCalled();
        // 被停止 → 置暂停（与本会话之后的自动压缩共享；失败 / 成功不进账）
        expect(policy.recordAborted).toHaveBeenCalledTimes(1);
        expect(policy.recordAborted).toHaveBeenCalledWith(1);
        expect(policyOf(made.service).isPaused(1)).toBe(true);
        expect(policyOf(made.service).decide(1, overProbe)).toEqual({
          action: "skip",
          reason: "paused",
        });
        expect(policy.recordFailure).not.toHaveBeenCalled();
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
        policy.restore();
      }
    });

    it("压缩成功后、提交压缩态的窗口里才落下的停止：不发恢复提示、不重跑——与被停止同一个结局，压缩态保留", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      // 摘要轮已正常收尾（结局判成功），「停止」落在提交压缩态的 I/O 窗口里
      const commit = made.sessions.updateSummary.getMockImplementation()!;
      made.sessions.updateSummary.mockImplementation(async (...args) => {
        await commit(...args);
        await made.service.stop(1);
      });
      const model = useScriptedTurns(overflowTurn(), "摘要正文");
      // 每个回合起流都构造一次模型：重跑没发生 = 构造次数 = 暂挂轮 + 摘要轮
      const factory = createChatModel as unknown as Mock;
      factory.mockClear();
      const policy = policySpies(made.service);
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(2);
        expect(factory).toHaveBeenCalledTimes(2);
        // 终态序列 = 暂挂轮的 finish → 被停止提示；没有恢复提示、没有 error，
        // 摘要轮的增量与收尾不出主进程
        expect(tap.terminals()).toEqual([
          "finish",
          "notice:CONTEXT_OVERFLOW_RECOVER_STOPPED",
        ]);
        expect(tap.text()).toBe("");
        expect(tap.errors()).toEqual([]);
        // 压缩态已提交就保留（它本来就是成功的）：不回滚
        expect(made.sessions.updateSummary).toHaveBeenCalledTimes(1);
        expect((await made.sessions.getSession()).summary).toContain(
          "摘要正文",
        );
        expect(directiveRows()).toEqual([AUTO_COMPACT_DIRECTIVE]);
        expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
        // 与被停止同一个结局：置暂停
        expect(policy.recordAborted).toHaveBeenCalledWith(1);
        expect(policyOf(made.service).isPaused(1)).toBe(true);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
        policy.restore();
      }
    });

    it("重跑仍溢出 → 普通错误轮，不再恢复（每次用户发送至多恢复一次）", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      const model = useScriptedTurns(
        overflowTurn(),
        "摘要正文",
        overflowTurn(),
      );
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(3);
        expect(tap.terminals()).toEqual([
          "notice:CONTEXT_OVERFLOW_RECOVERED",
          "error:CONTEXT_OVERFLOW",
        ]);
        expect(tap.errors()).toHaveLength(1);
        expect(errorRows()).toHaveLength(1);
        expect(tap.noticeCodes()).toEqual(["CONTEXT_OVERFLOW_RECOVERED"]);
        expect(made.sessions.updateSummary).toHaveBeenCalledTimes(1);
        // 成功的压缩不回滚：指令行与摘要行留在库里
        expect(directiveRows()).toEqual([AUTO_COMPACT_DIRECTIVE]);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
      }
    });

    it("用户这条消息本身就超窗（单轮会话）→ 没有可摘要的内容：不重跑、照常报错、不落指令行", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = [];
      useHistoryDb(made);
      const model = useScriptedTurns(overflowTurn());
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(1);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        expect(tap.errorChunks()).toHaveLength(1);
        expect(tap.noticeCodes()).toEqual([]);
        expect(directiveRows()).toEqual([]);
        expect(prismaStub.messageDeleteMany).not.toHaveBeenCalled();
        expect(errorRows()).toHaveLength(1);
        expect(userRows()).toEqual(["这条消息放不下"]);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
      }
    });

    it("已产出内容后溢出：不进恢复——普通错误轮落半截行与错误、无提示", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      const model = useScriptedTurns({
        steps: [{ kind: "text", delta: "半截回答" }],
        error: overflowError(),
      });
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(1);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        expect(tap.noticeCodes()).toEqual([]);
        expect(errorRows()).toHaveLength(1);
        expect(rowText(errorRows()[0])).toBe("半截回答");
        expect(errorRows()[0].error).toContain("prompt is too long");
        expect(directiveRows()).toEqual([]);
      } finally {
        tap.off();
      }
    });

    it("非 send 轮不进恢复：重新生成的回合首步溢出是普通错误轮", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = seedRows(2);
      useHistoryDb(made);
      const model = useScriptedTurns(overflowTurn());
      const tap = streamTap();
      try {
        await made.service.regenerate(1, 1);
        expect(model.calls).toBe(1);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        expect(tap.noticeCodes()).toEqual([]);
        expect(directiveRows()).toEqual([]);
        expect(errorRows()).toHaveLength(1);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
      }
    });

    it("备选模型也溢出：结局同样是首步溢出，进恢复", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      withFallbackModel();
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      // 主、备共用脚本模型：主一次溢出 → 备一次溢出（fallbackUsed）→ 摘要 → 重跑
      const model = useScriptedTurns(
        overflowTurn(),
        overflowTurn(),
        "摘要正文",
        "重跑后的回答",
      );
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(4);
        expect(tap.terminals()).toEqual([
          "notice:CONTEXT_OVERFLOW_RECOVERED",
          "finish",
        ]);
        expect(tap.noticeCodes()).toEqual(["CONTEXT_OVERFLOW_RECOVERED"]);
        expect(tap.errors()).toEqual([]);
        expect(errorRows()).toEqual([]);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
      }
    });

    it("备选也溢出且没有可摘要的内容：报出的溢出错误保留 [fallback retried] 尾缀", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      withFallbackModel();
      prismaStub.messages = [];
      useHistoryDb(made);
      const model = useScriptedTurns(overflowTurn(), overflowTurn());
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(2);
        expect(tap.errorChunks()).toHaveLength(1);
        expect(tap.errorChunks()[0]).toMatchObject({
          errorCode: "CONTEXT_OVERFLOW",
        });
        expect(tap.errorChunks()[0].message).toMatch(
          /^prompt is too long.*\[fallback retried\]$/,
        );
        expect(errorRows()[0].error).toBe(tap.errorChunks()[0].message);
      } finally {
        tap.off();
      }
    });

    it("自动压缩处于暂停的会话：首步溢出不自动恢复——只报带建议的溢出错误，不提示、不落指令行", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      policyOf(made.service).recordAborted(1);
      // 脚本多给两步：恢复若照跑，调用次数与终态序列都会不同
      const model = useScriptedTurns(
        overflowTurn(),
        "摘要正文",
        "重跑后的回答",
      );
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const prepared = prepareCompactionCalls.inputs.length;
      const tap = streamTap();
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(1);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        expect(tap.errors()).toHaveLength(1);
        expect(tap.errors()[0]).toMatchObject({
          errorCode: "CONTEXT_OVERFLOW",
        });
        expect(tap.noticeCodes()).toEqual([]);
        // 没有提示、不落指令行、不触发 PreCompact、前置段也不装配
        expect(directiveRows()).toEqual([]);
        expect(preCompact).not.toHaveBeenCalled();
        expect(prepareCompactionCalls.inputs).toHaveLength(prepared);
        expect(made.sessions.updateSummary).not.toHaveBeenCalled();
        // 错误行照常落库
        expect(errorRows()).toHaveLength(1);
        expect(userRows()).toEqual(["这条消息放不下"]);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
        preCompact.mockRestore();
      }
    });

    it("暂停中的会话：手动压缩成功之后暂停解除，下一次首步溢出的恢复重新可用", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      policyOf(made.service).recordAborted(1);
      const model = useScriptedTurns(
        overflowTurn(),
        "手动摘要",
        overflowTurn(),
        "恢复摘要",
        "重跑后的回答",
      );
      const tap = streamTap();
      try {
        // 暂停中：不恢复，照常报错
        await sendTooLong(made.service);
        expect(model.calls).toBe(1);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW"]);
        // 手动压缩成功（终态序列照旧对流可见——静默只对恢复用的压缩轮）：
        // 暂停解除
        await made.service.compact(1, 1);
        expect(model.calls).toBe(2);
        expect(tap.terminals()).toEqual(["error:CONTEXT_OVERFLOW", "finish"]);
        expect(policyOf(made.service).isPaused(1)).toBe(false);
        // 压缩之后又聊了一轮长对话，再次首步溢出：恢复重新可用
        seedLongExchange(made);
        await sendTooLong(made.service);
        expect(model.calls).toBe(5);
        expect(tap.terminals().slice(2)).toEqual([
          "notice:CONTEXT_OVERFLOW_RECOVERED",
          "finish",
        ]);
        expect(made.sessions.updateSummary).toHaveBeenCalledTimes(2);
        // 手动压缩的摘要对流可见、恢复用的摘要静默：流里的正文只有它们
        expect(tap.text()).toBe("手动摘要重跑后的回答");
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        tap.off();
      }
    });

    it("「停止」落在暂挂轮收尾的窗口里（首步溢出交回之后、turn_end 落下期间）：不进压缩轮、前置段也不装配，按被停止结局收尾并置暂停", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      const policy = policySpies(made.service);
      const model = useScriptedTurns(
        overflowTurn(),
        "摘要正文",
        "重跑后的回答",
      );
      const preCompact = vi.spyOn(hooks(), "preCompact");
      const prepared = prepareCompactionCalls.inputs.length;
      const tap = streamTap();
      // 暂挂轮的 turn_end 落下时按「停止」——编排器已算定暂挂、尚未交回服务层
      const transcript = tapTranscript(async (input) => {
        if (input.status === "error") {
          await made.service.stop(1);
        }
      });
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(1);
        expect(tap.terminals()).toEqual([
          "finish",
          "notice:CONTEXT_OVERFLOW_RECOVER_STOPPED",
        ]);
        expect(tap.errors()).toEqual([]);
        expect(tap.text()).toBe("");
        // 没有重跑、没有压缩：指令行不落、PreCompact 不触发、前置段不装配
        expect(directiveRows()).toEqual([]);
        expect(preCompact).not.toHaveBeenCalled();
        expect(prepareCompactionCalls.inputs).toHaveLength(prepared);
        expect(made.sessions.updateSummary).not.toHaveBeenCalled();
        expect(errorRows()).toEqual([]);
        // 被停止结局：置暂停
        expect(policy.recordAborted).toHaveBeenCalledWith(1);
        expect(policyOf(made.service).isPaused(1)).toBe(true);
        expect(policy.recordFailure).not.toHaveBeenCalled();
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        transcript.restore();
        tap.off();
        preCompact.mockRestore();
        policy.restore();
      }
    });

    it("恢复路径上的钩子与转录次序：PreCompact(auto) → 压缩态提交 → compact_boundary(auto) → noteCompact → 重跑轮起点 → 重跑轮正常完成后评估 Stop 且能续跑一轮", async () => {
      const made = makeAutoService();
      made.setModelRow(200000);
      prismaStub.messages = longTurn();
      useHistoryDb(made);
      commitIntoSession(made.sessions);
      const model = useScriptedTurns(
        overflowTurn(),
        "摘要正文",
        "重跑后的回答",
        "续跑后的回答",
      );
      const host = hooks();
      const preCompact = vi.spyOn(host, "preCompact");
      const noteCompact = vi.spyOn(host, "noteCompact");
      const onTurnStart = vi.spyOn(host, "onTurnStart");
      const residentContext = vi.spyOn(host, "residentContext");
      // 重跑轮正常完成后的 Stop 评估回一条续跑指令（再之后回 null——不无限续跑）
      const stop = vi
        .spyOn(host, "stop")
        .mockResolvedValueOnce({ continuation: "继续说说" });
      const tap = streamTap();
      const transcript = tapTranscript();
      /** 某个 spy 首次调用的全局序号（跨 spy 比先后） */
      const firstOrder = (spy: { mock: { invocationCallOrder: number[] } }) =>
        spy.mock.invocationCallOrder[0];
      try {
        await sendTooLong(made.service);
        expect(model.calls).toBe(4);
        // 恢复提示 → 重跑轮过界（它的 finish 按续跑扣下，ST3）→ 续跑轮的
        // finish（摘要轮的增量与收尾静默：无终态、也不过界）
        expect(tap.terminals()).toEqual([
          "notice:CONTEXT_OVERFLOW_RECOVERED",
          "round-end:continuation",
          "finish",
        ]);
        expect(tap.text()).toBe("重跑后的回答续跑后的回答");
        // PreCompact 载荷带 trigger auto；压缩态提交 → 转录 compact_boundary →
        // noteCompact → 重跑轮起点（回合种类 regenerate；门面据 noteCompact
        // 在这个起点补发 SessionStart(source=compact)——映射本身在 hooks 单测）
        expect(preCompact).toHaveBeenCalledWith(
          expect.objectContaining({ sessionId: 1, trigger: "auto" }),
        );
        expect(preCompact.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
        const commit = made.sessions.updateSummary.mock.invocationCallOrder[0];
        expect(firstOrder(preCompact)).toBeLessThan(commit);
        expect(commit).toBeLessThan(firstOrder(noteCompact));
        expect(noteCompact).toHaveBeenCalledWith(1);
        expect(firstOrder(noteCompact)).toBeLessThan(
          onTurnStart.mock.invocationCallOrder[1],
        );
        expect(onTurnStart.mock.calls.map(([input]) => input.turnKind)).toEqual(
          ["send", "regenerate"],
        );
        // 重跑轮正常完成后评估 Stop（stop_hook_active false）→ 续跑一轮（合成
        // user 轮进模型输入、回合种类 stopHook、沿用常驻上下文不再评估起点）
        expect(stop).toHaveBeenCalledTimes(2);
        expect(stop.mock.calls[0][0]).toMatchObject({
          sessionId: 1,
          stopHookActive: false,
        });
        expect(stop.mock.calls[1][0]).toMatchObject({ stopHookActive: true });
        expect(fedTexts(model, 3)).toContain("继续说说");
        expect(residentContext).toHaveBeenCalledWith(1);
        expect(onTurnStart).toHaveBeenCalledTimes(2);
        // 转录行序：暂挂轮 → 摘要轮（静默只管 chunk，留痕照旧）→ 压缩边界 →
        // 重跑轮 → 续跑轮
        expect(transcript.events).toEqual([
          "turn_start(send)",
          "turn_end(error)",
          "turn_start(compact)",
          "turn_end(completed)",
          "compact_boundary(auto)",
          "turn_start(regenerate)",
          "turn_end(completed)",
          "turn_start(stopHook)",
          "turn_end(completed)",
        ]);
        expect(abortSlotHeld(made.service)).toBe(false);
      } finally {
        transcript.restore();
        tap.off();
        [preCompact, noteCompact, onTurnStart, residentContext, stop].forEach(
          (spy) => spy.mockRestore(),
        );
      }
    });
  });

  describe("一次发送一次终态（ST）", () => {
    /** 订阅 chat 流收全部 chunk：终态与过界的序列、增量与过界那一刻的状态
     *  快照（onCrossing 在每个 round-end 推出时读）都从这里读；用例末 off() 退订 */
    const streamMarks = (onCrossing?: () => Record<string, unknown>) => {
      const chunks: ChatStreamChunk[] = [];
      const seen: Record<string, unknown>[] = [];
      const off = onChatChunk((_sessionId, chunk) => {
        chunks.push(chunk);
        if (chunk.type === "round-end") seen.push(onCrossing?.() ?? {});
      });
      return {
        chunks,
        seen,
        off,
        marks: () => marksOf(chunks),
        /** 首个含给定片段的 text-delta 下标（-1 = 没出现） */
        textIndex: (needle: string) =>
          chunks.findIndex(
            (chunk) =>
              chunk.type === "text-delta" && chunk.text.includes(needle),
          ),
      };
    };

    /** 过界那一刻库里的状态：回滚删行是否已发生、本会话是否还有可恢复的
     *  thread（渲染层收到终态 / 过界后的重取读到的必须是结算后的状态） */
    const settledState = () => ({
      deletes: prismaStub.messageDeleteMany.mock.calls.length,
      pending: latestPendingChatTurn(1),
    });

    /** 中止槽位里的本流控制器（「停止」镜像到脚本挂起信号上用） */
    const abortOf = (service: ChatService) =>
      (
        service as unknown as { aborts: Map<number, AbortController> }
      ).aborts.get(1)!;

    /** 让自动压缩「有效」的夹具（成功路径的序列里只有过界与终态）：待摘要的
     *  两轮超长（id 1 / 2）+ 末轮短（保留窗口只留它），且压缩态写回会话替身
     *  ——压缩后的即时成本降到窗口之下，结算不弹「压缩无效」（缺省种子是静态
     *  的，压完探测仍 ≥ 80% 窗口，每次成功都会多一条 AUTO_COMPACT_INEFFECTIVE） */
    const useEffectiveCompaction = (
      sessions: ReturnType<typeof makeAutoService>["sessions"],
    ) => {
      const text = (id: number, role: "user" | "assistant", body: string) => ({
        id,
        sessionId: 1,
        role,
        blocks: JSON.stringify([{ type: "text", text: body }]),
        error: null,
      });
      prismaStub.messages = [
        text(1, "user", "问".repeat(20000)),
        text(2, "assistant", "答".repeat(20000)),
        text(3, "user", "追问"),
        text(900, "assistant", "回答"),
      ];
      sessions.updateSummary.mockImplementation(
        async (
          _id: number,
          summary: string,
          upToId: number,
          kept?: { fromId: number; toId: number },
        ) => {
          await useSessionState(sessions, {
            summary,
            compactedUpToId: upToId,
            compactedKeptFromId: kept?.fromId,
            compactedKeptToId: kept?.toId,
          });
        },
      );
    };

    it("发送前自动压缩成功：摘要轮不发终态，提交之后发 round-end(compaction)，其后是回答轮的增量与唯一的 finish", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      useEffectiveCompaction(sessions);
      useScriptedModel("摘要内容", "回答");
      const stream = streamMarks(() => ({
        committed: sessions.updateSummary.mock.calls.length,
      }));
      try {
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
      } finally {
        stream.off();
      }
      // 序列恰为：过界 → 唯一的终态（摘要轮自己的 finish 不出主进程）
      expect(stream.marks()).toEqual(["round-end:compaction", "finish"]);
      // 过界发出时会话的摘要已提交
      expect(stream.seen).toEqual([{ committed: 1 }]);
      // 摘要轮的增量照发（不是静默），过界夹在摘要增量与回答增量之间
      const crossingAt = stream.chunks.findIndex(
        (chunk) => chunk.type === "round-end",
      );
      expect(stream.textIndex("摘要内容")).toBeLessThan(crossingAt);
      expect(crossingAt).toBeLessThan(stream.textIndex("回答"));
    });

    it("自动压缩失败回滚：没有 quiet error；round-end(compaction) 在回滚之后、AUTO_COMPACT_FAILED 提示之前；原发送照常，末尾一个 finish", async () => {
      const { service, setModelRow } = makeAutoService();
      setModelRow(10000);
      useScriptedTurns(failingSummary(), "回答");
      const stream = streamMarks(settledState);
      try {
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
      } finally {
        stream.off();
      }
      // 此前摘要轮的终态是带 quiet 的 error（渲染层据此收尾）——现在没有
      expect(stream.marks()).toEqual([
        "round-end:compaction",
        "notice:AUTO_COMPACT_FAILED",
        "finish",
      ]);
      // 过界发出时回滚已经做完：残文行已删、残留 thread 已清
      expect(stream.seen).toEqual([{ deletes: 1, pending: null }]);
      expect(stream.textIndex("回答")).toBeGreaterThan(
        stream.textIndex("半截"),
      );
    });

    it("自动压缩被停止：没有摘要轮的 finish；round-end(compaction) 之后是 AUTO_COMPACT_STOPPED 提示与原发送的 finish", async () => {
      const { service, setModelRow } = makeAutoService();
      setModelRow(10000);
      const hold = new AbortController();
      useScriptedTurns(
        {
          steps: [
            { kind: "text", delta: "半" },
            { kind: "text", delta: "截" },
          ],
          holdForAbort: hold.signal,
        },
        "回答",
      );
      const stream = streamMarks(settledState);
      try {
        const sending = service.send({ sessionId: 1, content: "用户问题" }, 1);
        abortOf(service).signal.addEventListener("abort", () => hold.abort());
        // 摘要轮起流后按「停止」；被停止的原发送带着已中止的信号跑空轮
        await firstChunkOf("text-delta");
        await service.stop(1);
        await sending;
      } finally {
        stream.off();
      }
      expect(stream.marks()).toEqual([
        "round-end:compaction",
        "notice:AUTO_COMPACT_STOPPED",
        "finish",
      ]);
      expect(stream.seen).toEqual([{ deletes: 1, pending: null }]);
    });

    it("摘要轮编排器抛错：补发的静默 error 不外发；回滚之后才有 round-end(compaction)，其后是提示与原发送的 finish", async () => {
      const { sessions, service, setModelRow, takeId } = makeAutoService();
      setModelRow(10000);
      useScriptedModel("摘要内容", "回答");
      // 摘要 assistant 行落库抛错 → 编排器异常逃逸（此前服务层在回滚后补发
      // 一条静默 error 收尾流态）
      let appends = 0;
      sessions.appendMessage.mockImplementation(async () => {
        appends += 1;
        if (appends === 2) throw new Error("DB 写失败");
        return { id: takeId() };
      });
      const stream = streamMarks(settledState);
      try {
        await expect(
          service.send({ sessionId: 1, content: "用户问题" }, 1),
        ).resolves.toBeUndefined();
      } finally {
        stream.off();
      }
      expect(stream.marks()).toEqual([
        "round-end:compaction",
        "notice:AUTO_COMPACT_FAILED",
        "finish",
      ]);
      expect(stream.seen).toEqual([{ deletes: 1, pending: null }]);
    });

    it("发送前自动压缩之后用户消息落库抛错：补推 quiet 的 error 终态后上抛——终态恰一个", async () => {
      const { sessions, service, setModelRow, takeId } = makeAutoService();
      setModelRow(10000);
      useEffectiveCompaction(sessions);
      useScriptedModel("摘要内容");
      let appends = 0;
      sessions.appendMessage.mockImplementation(async () => {
        appends += 1;
        // 第 3 次落库 = 原发送的用户消息（前两次：指令行、摘要 assistant 行）
        if (appends === 3) throw new Error("DB 写失败");
        return { id: takeId() };
      });
      const stream = streamMarks();
      try {
        await expect(
          service.send({ sessionId: 1, content: "用户问题" }, 1),
        ).rejects.toThrow("DB 写失败");
      } finally {
        stream.off();
      }
      // 过界之后本流抛错逃逸：补推一条带 quiet 的终态 error 让没发起这次
      // 发送的控制端也能收尾（发起端由 IPC 拒绝收尾，quiet 让它不弹第二次）
      expect(stream.marks()).toEqual([
        "round-end:compaction",
        "error(quiet):UNKNOWN",
      ]);
      const last = stream.chunks.at(-1);
      expect(last).toMatchObject({
        type: "error",
        message: "DB 写失败",
        quiet: true,
      });
    });

    it("手动 /compact 不变：摘要轮自己的 finish 照发、没有 round-end（它的终态就是这次操作的终态）", async () => {
      const { service, setModelRow } = makeAutoService();
      setModelRow(10000);
      useScriptedModel("摘要内容");
      const stream = streamMarks();
      try {
        await expect(service.compact(1, 1)).resolves.toBeUndefined();
      } finally {
        stream.off();
      }
      expect(stream.marks()).toEqual(["finish"]);
    });

    it("评估要求续跑、而终态发射时信号已中止：这一轮的 finish 照发一次，不补推、不发 round-end——终态恰一个", async () => {
      const { service, setModelRow } = makeAutoService();
      // 大窗：不触发发送前自动压缩，只看 Stop 续跑这一段
      setModelRow(200000);
      useScriptedModel("回答");
      // 续跑指令到 onContinue 的入参处才被读出来：读取那一刻置位中止信号——
      // 评估已登记续跑意图，而编排器推终态时信号已中止：发射口不扣这条
      // finish（照发），回合包装层按 finishHeld 为假不补推
      const stop = vi.spyOn(hooks(), "stop").mockResolvedValueOnce({
        get continuation() {
          abortOf(service).abort();
          return "继续";
        },
      });
      const stream = streamMarks();
      try {
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
      } finally {
        stream.off();
        stop.mockRestore();
      }
      expect(stream.marks()).toEqual(["finish"]);
    });

    it("ST10 快照：过界那一刻（下一轮首个增量之前）chat:status 回「流式中 + 空快照」——摘要轮的增量不在里面", async () => {
      const { sessions, service, setModelRow } = makeAutoService();
      setModelRow(10000);
      useEffectiveCompaction(sessions);
      useScriptedModel("摘要内容", "回答");
      /** 过界回调里同步读到的事实：槽位在册（流式中）与 status() 的快照字段
       *  （status 在调用那一刻同步取快照，resumableTurn 的探测之后才 await） */
      const crossing: Array<{
        slot: boolean;
        status: Promise<ChatStatusResult>;
      }> = [];
      /** 摘要轮首个增量到达时的快照（证明快照确实累积过内容） */
      let midRound: Promise<ChatStatusResult> | undefined;
      const stream = streamMarks(() => {
        crossing.push({
          slot: abortOf(service) !== undefined,
          status: service.status(1),
        });
        return {};
      });
      const offDelta = onChatChunk((_sessionId, chunk) => {
        if (chunk.type === "text-delta" && chunk.text === "摘要内容") {
          midRound ??= service.status(1);
        }
      });
      try {
        await service.send({ sessionId: 1, content: "用户问题" }, 1);
      } finally {
        stream.off();
        offDelta();
      }
      expect(stream.marks()).toEqual(["round-end:compaction", "finish"]);
      expect(crossing).toHaveLength(1);
      expect(crossing[0].slot).toBe(true);
      await expect(midRound).resolves.toMatchObject({
        streaming: true,
        text: "摘要内容",
      });
      // 过界之后、下一轮首个增量之前：流式中，快照是空的（每轮 onStreamEnd 清）
      await expect(crossing[0].status).resolves.toMatchObject({
        streaming: true,
        text: "",
        thinking: "",
        tools: { order: [] },
      });
    });
  });

  it("chat:compact handler 接线不变：IPC 直达手动压缩且指令无前缀", async () => {
    const { sessions, setModelRow } = makeAutoService();
    setModelRow(10000);
    useScriptedModel("摘要内容");
    // 最新注册的 chat:compact handler 即本 service 构造时注册的那个
    const handler = (ipcMain.handle as unknown as Mock).mock.calls
      .filter(([name]) => name === "chat:compact")
      .at(-1)![1] as (
      event: { sender: unknown },
      sessionId: number,
      token: string,
    ) => Promise<void>;
    await handler({ sender: undefined }, 1, TOKEN);
    // 一次回填：摘要 = 本轮正文、压缩点 = 本轮 assistant 行 id（101）、保留窗口 = 末轮
    expect(sessions.updateSummary.mock.calls).toEqual([
      [1, "摘要内容", 101, KEPT_LAST_TURN],
    ]);
    expect(persistedTextsOf(sessions, "user")).toEqual([COMPACT_DIRECTIVE]);
  });
});

// ---------- 批5 fallback：loadFallbackModel 归属/可用面解析 ----------
// 修复环 Round 1：返回完整 plan（chatModel/contextWindow/params）——备选
// 按自身行参数构造与截断；构造抛错（comfyui 备选 provider 等）降级 undefined

/** 备选 attempt 运行时 plan 形状（loadFallbackModel 产物） */
type FallbackPlan = {
  chatModel: BaseChatModelLike;
  contextWindow: number;
  params: ChatModelParams;
};

/** 模型行 + 服务商行夹具（同用户 llm 备选） */
const fbRows = (modelOver: Record<string, unknown> = {}) => {
  assembleReads.model.findUnique.mockResolvedValue({
    id: 9,
    providerId: 2,
    modelId: "fb-model",
    type: "llm",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
    fallbackModelId: null,
    ...modelOver,
  });
  assembleReads.provider.findUnique.mockResolvedValue({
    id: 2,
    type: "openai-compatible",
    baseUrl: "http://fb",
    apiKey: null,
    extraHeaders: null,
    contextWindow: null,
    userId: 1,
  });
};

describe("loadFallbackModel（备用模型运行时解析）", () => {
  it("fallbackModelId 空 → undefined；备选非 llm/跨用户/行缺失 → undefined", async () => {
    const svc = new ChatService({} as unknown as SessionRepository);
    const load = (m: { fallbackModelId: number | null }, uid = 1) =>
      (
        svc as unknown as {
          loadFallbackModel: (
            m: { fallbackModelId: number | null },
            uid: number,
            layers: Array<ChatModelParams | undefined>,
          ) => Promise<FallbackPlan | undefined>;
        }
      ).loadFallbackModel(m, uid, []);

    expect(await load({ fallbackModelId: null })).toBeUndefined();

    // 备选模型行缺失
    assembleReads.model.findUnique.mockResolvedValue(null);
    expect(await load({ fallbackModelId: 9 })).toBeUndefined();

    // 非 llm 备选不可兜底对话
    assembleReads.model.findUnique.mockResolvedValue({
      id: 9,
      providerId: 2,
      modelId: "embed-x",
      type: "embedding",
    });
    expect(await load({ fallbackModelId: 9 })).toBeUndefined();

    // 跨用户备选拒绝（v12 隔离）
    fbRows();
    assembleReads.provider.findUnique.mockResolvedValue({
      id: 2,
      type: "openai-compatible",
      baseUrl: "http://fb",
      apiKey: null,
      extraHeaders: null,
      userId: 2,
    });
    expect(await load({ fallbackModelId: 9 }, 1)).toBeUndefined();
  });

  it("修复环：构造按备选行参数（模型基层换备选行，assistant/overrides 上层保留）、窗口取备选 effectiveContextWindow", async () => {
    fbRows({
      temperature: 0.2,
      maxTokens: 2048,
      contextWindow: 8192,
    });
    (createChatModel as ReturnType<typeof vi.fn>).mockClear();
    const svc = new ChatService({} as unknown as SessionRepository);
    const plan = await (
      svc as unknown as {
        loadFallbackModel: (
          m: { fallbackModelId: number | null },
          uid: number,
          layers: Array<ChatModelParams | undefined>,
        ) => Promise<FallbackPlan | undefined>;
      }
    ).loadFallbackModel(
      { fallbackModelId: 9 },
      1,
      // 上层：assistant maxTokens 覆盖备选基层；temperature 未设（备选 0.2 生效）
      [{ maxTokens: 4096 }],
    );
    expect(plan).toBeDefined();
    // 构造参数：备选行 temperature + 上层 maxTokens（mergeParams 后层优先）
    expect(createChatModel).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "openai-compatible",
        baseUrl: "http://fb",
      }),
      "fb-model",
      expect.objectContaining({ temperature: 0.2, maxTokens: 4096 }),
    );
    // plan：窗口取备选行 8192（四层链 model 显式），params 同构造参数
    expect(plan?.contextWindow).toBe(8192);
    expect(plan?.params).toEqual({ temperature: 0.2, maxTokens: 4096 });
  });

  it("修复环：备选行 contextWindow 空时经目录层回填（provider 层后于目录）", async () => {
    fbRows({ modelId: "gpt-4o" }); // 目录：128K
    assembleReads.provider.findUnique.mockResolvedValue({
      id: 2,
      type: "openai-compatible",
      baseUrl: "http://fb",
      apiKey: null,
      extraHeaders: null,
      contextWindow: 8192,
      userId: 1,
    });
    const svc = new ChatService({} as unknown as SessionRepository);
    const plan = await (
      svc as unknown as {
        loadFallbackModel: (
          m: { fallbackModelId: number | null },
          uid: number,
          layers: Array<ChatModelParams | undefined>,
        ) => Promise<FallbackPlan | undefined>;
      }
    ).loadFallbackModel({ fallbackModelId: 9 }, 1, []);
    expect(plan?.contextWindow).toBe(128_000);
  });

  it("修复环 Minor 2：构造抛错（comfyui 备选 provider 等）降级 undefined，不毁主路径", async () => {
    fbRows();
    assembleReads.provider.findUnique.mockResolvedValue({
      id: 2,
      type: "comfyui",
      baseUrl: "http://127.0.0.1:8188",
      apiKey: null,
      extraHeaders: null,
      userId: 1,
    });
    (createChatModel as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw Object.assign(new Error("ComfyUI 服务商无对话能力"), {
        code: "COMFYUI_NOT_CHAT",
      });
    });
    const svc = new ChatService({} as unknown as SessionRepository);
    const plan = await (
      svc as unknown as {
        loadFallbackModel: (
          m: { fallbackModelId: number | null },
          uid: number,
          layers: Array<ChatModelParams | undefined>,
        ) => Promise<FallbackPlan | undefined>;
      }
    ).loadFallbackModel({ fallbackModelId: 9 }, 1, []);
    expect(plan).toBeUndefined();
  });
});

/**
 * 批9（2026-11-05）记忆域：assembleContext 的 userId 隔离画像注入 +
 * 注入预算裁剪（P6）+ usage 面板「记忆占用」透出。option 行经 optionReads
 * 注入（loadPersonalization(userId) 现查现读）；session 行带 userId
 * （归属比对 + 画像命名空间取用同一 id）。
 */
describe("ChatService.assembleContext（批9 记忆 userId 隔离 + 预算治理）", () => {
  const modelRow = {
    id: 1,
    providerId: 2,
    modelId: "m",
    temperature: null,
    topP: null,
    maxTokens: null,
    contextWindow: null,
  };
  const providerRow = {
    id: 2,
    type: "openai-compatible",
    baseUrl: "https://x.example/v1",
    apiKey: "k",
    extraHeaders: null,
  };

  const makeSvc = (sessionUserId: number, contextWindow: number | null) => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: 1,
        workspaceId: 1,
        mode: null,
        compactedUpToId: null,
        summary: null,
        projectId: null,
        userId: sessionUserId,
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(1),
      getWorkspace: vi.fn().mockResolvedValue(null),
    };
    assembleReads.model.findUnique.mockResolvedValue({
      ...modelRow,
      contextWindow,
    });
    assembleReads.provider.findUnique.mockResolvedValue(providerRow);
    assembleReads.assistant.findUnique.mockResolvedValue({
      id: 1,
      systemPrompt: "助手指令",
      temperature: null,
      topP: null,
      maxTokens: null,
    });
    prismaStub.messages = [];
    skillScanStub.skills = [];
    return new ChatService(sessions as unknown as SessionRepository);
  };

  const assemble = (service: ChatService, userId: number) =>
    (
      service as unknown as {
        assembleContext: (
          sessionId: number,
          userId: number,
        ) => Promise<{
          systemWithSummary: string | undefined;
          personalizationTokens: number;
        }>;
      }
    ).assembleContext(1, userId);

  beforeEach(() => {
    vi.clearAllMocks();
    optionReads.rows.length = 0;
  });

  it("A 画像进 A 对话、B 画像不进 A 对话（userId 隔离核心断言）", async () => {
    optionReads.rows.push(
      { name: "personalization.1.memoryProfile", value: "## 工作背景\nA 画像" },
      { name: "personalization.2.memoryProfile", value: "## 工作背景\nB 画像" },
    );
    const a = await assemble(makeSvc(1, null), 1);
    expect(a.systemWithSummary).toContain("A 画像");
    expect(a.systemWithSummary).not.toContain("B 画像");
    const b = await assemble(makeSvc(2, null), 2);
    expect(b.systemWithSummary).toContain("B 画像");
    expect(b.systemWithSummary).not.toContain("A 画像");
  });

  it("大窗口（无 contextWindow 行）→ 画像全量注入不裁剪（行为与批前一致）", async () => {
    const profile = `## 工作背景\n${"长画像".repeat(100)}`;
    optionReads.rows.push({
      name: "personalization.1.memoryProfile",
      value: profile,
    });
    const ctx = await assemble(makeSvc(1, null), 1);
    // 全量注入（131072 默认窗口 → 预算 ~15.7K token，画像 300 token 不裁）
    expect(ctx.systemWithSummary).toContain("长画像".repeat(100));
    expect(ctx.personalizationTokens).toBeGreaterThan(0);
  });

  it("小窗口超预算 → 画像按段优先级裁剪（persona 先占预算，画像让位）", async () => {
    optionReads.rows.push({
      name: "personalization.1.memoryProfile",
      value:
        "## 工作背景\n[2026-11-01] - 稳定背景\n\n## 个人背景\n[2026-11-01] - 个人\n\n## 当前关注\n[2026-11-01] - 关注\n\n## 近期动态\n[2026-11-01] - 动态",
    });
    // 8K 窗口 → 预算保底 2048 token；persona 4000 字（2000 t）+ 手动
    // 记忆 1500 字（750 t）= 2750 t 独占超预算 → 画像余量为负整段清空
    // （优先序：persona/手动记忆 > 画像）
    optionReads.rows.push(
      { name: "personalization.persona", value: "人".repeat(5000) },
      { name: "personalization.memory", value: "手".repeat(1500) },
    );
    const ctx = await assemble(makeSvc(1, 8192), 1);
    expect(ctx.systemWithSummary).toContain("人".repeat(4000));
    expect(ctx.systemWithSummary).toContain("手".repeat(1500));
    // 画像段被裁空（预算被 persona 优先占满）
    expect(ctx.systemWithSummary).not.toContain("【用户画像记忆】");
  });

  it("usage 面板透出「记忆占用」（个性化段 token，getUsageBreakdown memory 字段）", async () => {
    optionReads.rows.push(
      { name: "personalization.persona", value: "我的固定人设" },
      { name: "personalization.1.memoryProfile", value: "## 工作背景\nA 画像" },
    );
    const service = makeSvc(1, null);
    const usage = await service.getUsageBreakdown(1, 1);
    expect(usage).not.toBeNull();
    expect(usage?.memory).toBeGreaterThan(0);
    // 无个性化行 → 不携带 memory 字段（灰态不透出）
    optionReads.rows.length = 0;
    const bare = await makeSvc(1, null).getUsageBreakdown(1, 1);
    expect(bare?.memory).toBeUndefined();
  });
});

/**
 * ＋菜单「添加文件」选读一体 IPC（多模态图片批修复）：图片扩展跳过
 * 512KB/NUL 文本守卫（真实 PNG 必含 NUL 曾被判「二进制文件不支持」丢弃），
 * 返回 image 标记交渲染层挂图片 pill 走多模态通道；文本行为不变。
 */
describe("ChatService pickAndRead 图片放行", () => {
  const handlerOf = (channel: string) => {
    const calls = (ipcMain.handle as unknown as Mock).mock.calls.filter(
      ([name]) => name === channel,
    );
    const latest = calls[calls.length - 1];
    if (!latest) {
      throw new Error(`IPC 未注册: ${channel}`);
    }
    return latest[1] as () => unknown;
  };

  beforeEach(() => {
    (ipcMain.handle as unknown as Mock).mockClear();
  });

  it("图片（含 NUL 字节）返回 image 标记不读内容；同批文本照常读", async () => {
    const dir = await mkdtemp(nodePath.join(tmpdir(), "pick-read-"));
    const png = nodePath.join(dir, "invoice.png");
    const txt = nodePath.join(dir, "note.md");
    await writeFile(png, Buffer.from([0x89, 0x50, 0x00, 0x0d]));
    await writeFile(txt, "# hi");
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: false,
      filePaths: [png, txt],
    } as never);
    new ChatService({} as never);
    const picked = (await handlerOf("file:pickAndRead")()) as Array<
      Record<string, unknown>
    >;
    expect(picked).toHaveLength(2);
    expect(picked[0]).toEqual({ path: png, content: "", image: true });
    expect(picked[1]).toEqual({ path: txt, content: "# hi" });
  });

  it("取消选择返回空数组", async () => {
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    } as never);
    new ChatService({} as never);
    expect(await handlerOf("file:pickAndRead")()).toEqual([]);
  });
});

/** A1 批 Task 5：审批挂起落库可恢复——重启重建 + 决议续跑消息级链路 */
describe("ChatService 审批挂起持久化（A1 批 Task 5）", () => {
  const restoredRow = (
    overrides: Partial<{ toolCallId: string; sessionId: number }> = {},
  ) => ({
    toolCallId: "r-1",
    sessionId: 1,
    userId: null,
    toolName: "bash",
    argSummary: "bash → git push",
    messageId: null,
    ...overrides,
  });

  /** 续跑链 sessions stub：send 走到用户消息落库后在模型解析处失败（NO_MODEL） */
  const makeResumeService = () => {
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        assistantId: null,
        compactedUpToId: null,
        userId: 1,
        workspaceId: null,
      }),
      setSessionModel: vi.fn().mockResolvedValue(undefined),
      appendMessage: vi.fn().mockResolvedValue({}),
      autotitleIfDefault: vi.fn().mockResolvedValue(undefined),
      getEffectiveModelId: vi.fn().mockResolvedValue(null),
    };
    return {
      sessions,
      service: new ChatService(sessions as unknown as SessionRepository),
    };
  };

  beforeEach(() => {
    prismaStub.approvalPendingRows = [];
    prismaStub.approvalPendingCreate.mockClear();
    prismaStub.approvalPendingDeleteMany.mockClear();
    prismaStub.approvalPendingFindMany.mockClear();
  });

  it("重启恢复：restorePendingApprovals 扫行重建，status 透出待审卡", async () => {
    prismaStub.approvalPendingRows = [
      restoredRow(),
      restoredRow({ toolCallId: "r-2", sessionId: 2 }),
    ];
    const { service } = makeResumeService();
    await service.restorePendingApprovals();
    expect((await service.status(1)).pendingApprovals).toEqual([
      {
        toolCallId: "r-1",
        toolName: "bash",
        argSummary: "bash → git push",
      },
    ]);
    // 会话维度隔离：会话 2 的待审不串台
    expect(
      (await service.status(2)).pendingApprovals.map((i) => i.toolCallId),
    ).toEqual(["r-2"]);
    expect((await service.status(3)).pendingApprovals).toEqual([]);
  });

  it("恢复行决议（批准）：删行 + 决议指令作为新用户输入走既有 send 链路", async () => {
    prismaStub.approvalPendingRows = [restoredRow()];
    const { service, sessions } = makeResumeService();
    await service.restorePendingApprovals();
    expect(service.respondApproval("r-1", true)).toBe(true);
    // 决议续跑（消息级重建）：[审批决议] 指令落 user 消息行——归属 userId
    // 取会话行（行内 userId 为空回落行值）
    await vi.waitFor(() =>
      expect(sessions.appendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 1,
          role: "user",
        }),
      ),
    );
    const blocks = JSON.parse(
      (sessions.appendMessage.mock.calls[0]?.[0] as { blocks: string }).blocks,
    ) as Array<{ type: string; text?: string }>;
    expect(blocks.at(-1)?.type).toBe("text");
    expect(blocks.at(-1)?.text).toContain("[审批决议]");
    expect(blocks.at(-1)?.text).toContain("已批准");
    expect(blocks.at(-1)?.text).toContain("bash → git push");
    // 双源一致性（Review Focus 4）：挂起行随决议删除
    await vi.waitFor(() =>
      expect(prismaStub.approvalPendingRows).toHaveLength(0),
    );
    expect((await service.status(1)).pendingApprovals).toEqual([]);
  });

  it("恢复行决议（拒绝）：续跑指令含拒绝语义", async () => {
    prismaStub.approvalPendingRows = [restoredRow()];
    const { service, sessions } = makeResumeService();
    await service.restorePendingApprovals();
    expect(service.respondApproval("r-1", false)).toBe(true);
    await vi.waitFor(() => expect(sessions.appendMessage).toHaveBeenCalled());
    const blocks = JSON.parse(
      (sessions.appendMessage.mock.calls[0]?.[0] as { blocks: string }).blocks,
    ) as Array<{ type: string; text?: string }>;
    expect(blocks.at(-1)?.text).toContain("已拒绝");
    await vi.waitFor(() =>
      expect(prismaStub.approvalPendingRows).toHaveLength(0),
    );
  });

  it("恢复行决议后会话已删：静默放弃续跑（不 throw 不落库）", async () => {
    prismaStub.approvalPendingRows = [restoredRow({ sessionId: 404 })];
    const sessions = {
      getSession: vi.fn().mockResolvedValue(null),
      appendMessage: vi.fn(),
    };
    const service = new ChatService(sessions as unknown as SessionRepository);
    await service.restorePendingApprovals();
    expect(service.respondApproval("r-1", true)).toBe(true);
    await vi.waitFor(() =>
      expect(prismaStub.approvalPendingRows).toHaveLength(0),
    );
    expect(sessions.appendMessage).not.toHaveBeenCalled();
  });

  it("决议续跑 send 失败（并发流守卫）：错误 chunk 回传会话不逃逸", async () => {
    prismaStub.approvalPendingRows = [restoredRow()];
    const { service } = makeResumeService();
    await service.restorePendingApprovals();
    // 模拟并发流在册：send 首句即拒 CONCURRENT_REQUEST
    const internal = service as unknown as {
      aborts: Map<number, AbortController>;
    };
    internal.aborts.set(1, new AbortController());
    expect(service.respondApproval("r-1", true)).toBe(true);
    // resumeRestoredApproval 自吞错（fire-and-forget）：微任务排空即收尾
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(internal.aborts.has(1)).toBe(true);
    await vi.waitFor(() =>
      expect(prismaStub.approvalPendingRows).toHaveLength(0),
    );
  });
});

/**
 * 成员流式转发链（A2 批 Task 2）：memberHost.onChunk 装配后，成员循环
 * chunk 经主理人流（this.emit 全窗口广播）到达渲染层——memberUpdate 包装
 * 增量到达、成员文本不漏入主 text-delta 流、dispatch 工具块照旧（协议
 * 不变的渲染面锚）。全链路替身：createChatModel 同一 scripted 模型按
 * 调用序消费脚本（主理人 → 成员 → 主理人终答）
 */
describe("ChatService 成员流式转发（A2 批 Task 2 memberUpdate）", () => {
  type MemberUpdateChunk = Extract<ChatStreamChunk, { type: "member-update" }>;

  it("专家团 send：成员 chunk 包装 memberUpdate 经主理人流推送，成员文本不漏入主文本流", async () => {
    // 渲染层广播捕获：伪窗口 webContents.send 收集 chat:stream:1 chunk
    const sent: Array<[string, unknown]> = [];
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
      {
        webContents: {
          isDestroyed: () => false,
          send: (...args: [string, unknown]) => {
            sent.push(args);
          },
        },
      },
    ] as never);
    // 脚本三段：主理人 dispatch 工具调用 → 成员文本 → 主理人终答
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
      { steps: [{ kind: "text" as const, delta: "成员结论" }] },
      {
        steps: [{ kind: "text" as const, delta: "最终回答" }],
        usage: { input: 9, output: 9 },
      },
    ]);
    (createChatModel as unknown as Mock).mockImplementation(() => model);
    assembleReads.model.findUnique.mockResolvedValue({
      id: 5,
      providerId: 1,
      modelId: "m",
      temperature: null,
      topP: null,
      maxTokens: null,
      contextWindow: null,
    });
    assembleReads.provider.findUnique.mockResolvedValue({
      id: 1,
      type: "openai-compatible",
      baseUrl: "https://x.example/v1",
      apiKey: "k",
      extraHeaders: null,
    });
    assembleReads.assistant.findUnique.mockResolvedValue({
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
          systemPrompt: "宏观分析……",
        },
      ]),
    });
    prismaStub.messages = [];
    const sessions = {
      getSession: vi.fn().mockResolvedValue({
        id: 1,
        userId: 1,
        assistantId: 1,
        archivedAt: null,
        workspaceId: null,
        projectId: null,
        mode: null,
        compactedUpToId: null,
        summary: null,
        title: "已命名",
      }),
      getEffectiveModelId: vi.fn().mockResolvedValue(5),
      getWorkspace: vi.fn().mockResolvedValue(null),
      setSessionModel: vi.fn().mockResolvedValue(undefined),
      appendMessage: vi.fn().mockResolvedValue(undefined),
      autotitleIfDefault: vi.fn().mockResolvedValue(undefined),
      updateSummary: vi.fn().mockResolvedValue(undefined),
      renameSession: vi.fn().mockResolvedValue(undefined),
    };
    const service = new ChatService(sessions as unknown as SessionRepository);

    await service.send({ sessionId: 1, content: "分头调研" }, 1);

    const chunks = sent
      .filter(([channel]) => channel === "chat:stream:1")
      .map(([, chunk]) => chunk as ChatStreamChunk);
    const memberUpdates = chunks.filter(
      (chunk): chunk is MemberUpdateChunk => chunk.type === "member-update",
    );
    // 成员文本经 memberUpdate 到达渲染层（memberId/名/轮次/任务/渐进文本）
    expect(memberUpdates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          memberId: "macro-analyst",
          memberName: "顾大局",
          round: 1,
          phase: "text",
          text: "成员结论",
          task: "评估宏观",
        }),
      ]),
    );
    // 收敛 done 翻转与 finish 收尾在场
    expect(memberUpdates.some((chunk) => chunk.done)).toBe(true);
    expect(chunks.some((chunk) => chunk.type === "finish")).toBe(true);
    // 主文本流零污染：text-delta 仅主理人终答（成员文本只进 memberUpdate）
    expect(
      chunks
        .filter((chunk) => chunk.type === "text-delta")
        .map((chunk) => (chunk as { text: string }).text)
        .join(""),
    ).toBe("最终回答");
    // dispatch 工具块照旧进主工具流（协议不变的渲染面锚）
    expect(
      chunks.some(
        (chunk) =>
          chunk.type === "tool-update" &&
          chunk.toolName === "dispatch" &&
          chunk.state === "done",
      ),
    ).toBe(true);
  });

  afterEach(() => {
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([]);
    (createChatModel as unknown as Mock).mockImplementation(() => ({
      invoke: invokeStub,
    }));
  });
});

// ---------------------------------------------------------------------------
// B4 批 Task 2：usage 回读校准接线（T5 管道前半段预埋）+ C4 catalog vision
// 消费（非 vision 模型含 image 块告警恰一次/会话，spec Goal 6 / 设计决定 7）。
// 断言经 clamp 吸收 baseline 具体值（1e6 → 样本比率恒 clamp 上界 3）——
// 钉「接线在位 + actual=usage.input + familyKey 形态」；baseline 原始口径
// （未乘校准比率）由 core token-count.test.ts 组④强锚钉（比率≠1 下同参
// 基线逐字节不变）
// ---------------------------------------------------------------------------
import {
  calibrationRatio,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
  registerCatalogOverlay,
  clearCatalogOverlay,
  lookupModelCatalog,
} from "@tianshu/core";
import { z } from "zod";
import Log from "../../electron/commons/Log";

/** T2 套件 provider 行（openai-compatible 网关形态，与 autoCompact 套件同形） */
const t2ProviderRow = {
  id: 1,
  type: "openai-compatible",
  baseUrl: "https://x.example/v1",
  apiKey: "k",
  extraHeaders: null,
};

/** 最小 send 链路替身（autoCompact 套件同形；窗口拉大免自动压缩干扰） */
const makeT2Service = (modelId = "m", contextWindow = 1_000_000) => {
  const sessions = {
    getSession: vi.fn().mockResolvedValue({
      id: 1,
      userId: 1,
      assistantId: null,
      archivedAt: null,
      workspaceId: null,
      projectId: null,
      mode: null,
      compactedUpToId: null,
      summary: null,
      title: "会话",
    }),
    getEffectiveModelId: vi.fn().mockResolvedValue(5),
    getWorkspace: vi.fn().mockResolvedValue(null),
    setSessionModel: vi.fn().mockResolvedValue(undefined),
    appendMessage: vi.fn().mockResolvedValue(undefined),
    autotitleIfDefault: vi.fn().mockResolvedValue(undefined),
    updateSummary: vi.fn().mockResolvedValue(undefined),
    renameSession: vi.fn().mockResolvedValue(undefined),
  };
  assembleReads.model.findUnique.mockResolvedValue({
    id: 5,
    providerId: 1,
    modelId,
    temperature: null,
    topP: null,
    maxTokens: 100,
    contextWindow,
  });
  assembleReads.provider.findUnique.mockResolvedValue(t2ProviderRow);
  assembleReads.assistant.findUnique.mockResolvedValue(null);
  return new ChatService(sessions as unknown as SessionRepository);
};

/** 复位模型工厂 mock 至默认形态（afterEach 通用收尾） */
const restoreT2Mocks = () => {
  (createChatModel as unknown as Mock).mockReset();
  (createChatModel as unknown as Mock).mockImplementation(() => ({
    invoke: invokeStub,
  }));
  assembleReads.model.findUnique.mockReset();
  assembleReads.provider.findUnique.mockReset();
  assembleReads.assistant.findUnique.mockReset();
};

describe("ChatService usage 回读校准接线（B4 T2 预埋）", () => {
  const createChatModelMock = createChatModel as unknown as Mock;
  const FAMILY_KEY = modelFamilyKey("openai-compatible", "m");

  beforeEach(() => {
    // EMA 表复位（校准接线面必须从干净态观测样本写入；计数编码态随
    // 复位回退——本组断言经 clamp 吸收 baseline，与计数口径无关）
    resetTokenCountingForTests();
    prismaStub.llmCallEventCreates = [];
    prismaStub.llmCalibrationUpserts = [];
    prismaStub.messages = [
      {
        id: 1,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "你好" }]),
        error: null,
      },
    ];
  });

  afterEach(restoreT2Mocks);

  it("带 usage 的成功轮写样本：actual=usage.input，EMA 比率经 clamp 上界移动", async () => {
    const service = makeT2Service();
    // 预置 3 样本使比率激活于 1（第 4 样本起 EMA 可观测移动）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "回答" }],
        usage: { input: 1_000_000, output: 5 },
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    // actual=1e6 → 样本比率 1e6/baseline 恒越 clamp 上界 3（小 payload
    // 基线有界）→ EMA 1×0.7+3×0.3=1.6，与 baseline 具体值无关
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(1.6, 5);
  });

  it("无 usage 块（错误轮）不写样本：比率保持预置值", async () => {
    const service = makeT2Service();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "半截" }],
        error: Object.assign(new Error("boom"), { status: 500 }),
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
  });

  it("uncached 总和口径（B4 T5 强制输入 2）：actual = input+cacheRead+cacheCreation", async () => {
    const service = makeT2Service();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "回答" }],
        // 可辨性构造：裸 input 10（除以有界 baseline ~几十 ≤ 0.3 → 越下界
        // EMA 0.79）；总和 10+1e6 恒越上界 3 → EMA 1.6——两口径结果可辨
        usage: { input: 10, output: 5, cacheRead: 1_000_000 },
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(1.6, 5);
    // 埋点行缓存列透传（usage 块 → recordLlmCall）
    expect(prismaStub.llmCallEventCreates.at(-1)).toMatchObject({
      scene: "chat",
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 1_000_000,
      cacheCreationTokens: 0,
    });
  });

  it("旧形状 usage 块（无缓存字段）：埋点行缓存列缺席不落（协议向后兼容）", async () => {
    const service = makeT2Service();
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "回答" }],
        usage: { input: 8, output: 2 },
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    const row = prismaStub.llmCallEventCreates.at(-1) as Record<
      string,
      unknown
    >;
    expect(row.inputTokens).toBe(8);
    // 缺席 = undefined 值透传（Prisma 对 undefined 字段按缺列处理）
    expect(row.cacheReadTokens).toBeUndefined();
    expect(row.cacheCreationTokens).toBeUndefined();
  });

  it("fallback 轮不写样本（T2 ⚠️ 路由钉）：备选模型 usage 不作主模型样本", async () => {
    const service = makeT2Service();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    // 主模型行带 fallbackModelId=9 → 备选行/备选 provider 链
    assembleReads.model.findUnique
      .mockResolvedValueOnce({
        id: 5,
        providerId: 1,
        modelId: "m",
        temperature: null,
        topP: null,
        maxTokens: 100,
        contextWindow: 1_000_000,
        fallbackModelId: 9,
      })
      .mockResolvedValue({
        id: 9,
        providerId: 2,
        modelId: "fb",
        type: "llm",
        temperature: null,
        topP: null,
        maxTokens: null,
        contextWindow: null,
        fallbackModelId: null,
      });
    assembleReads.provider.findUnique
      .mockResolvedValueOnce(t2ProviderRow)
      .mockResolvedValue({
        id: 2,
        type: "openai-compatible",
        baseUrl: "http://fb",
        apiKey: null,
        extraHeaders: null,
        contextWindow: null,
        userId: 1,
      });
    // 主模型配置类错误（零产出，不重试不污染）→ 切备选成功（带大 usage）
    const main = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "x" }],
        error: Object.assign(new Error("bad key"), { status: 401 }),
      },
    ]);
    const fb = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "备选回答" }],
        usage: { input: 1_000_000, output: 3 },
      },
    ]);
    createChatModelMock
      .mockImplementationOnce(() => main.model)
      .mockImplementationOnce(() => fb.model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    // fallbackUsed 分支守卫：主族比率不动（备选 usage 不入样本）
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
  });

  it("首步配对（校准持久化批 F-2）：工具循环两轮 usage 首步≠总量——actual=首步和（EMA 0.79），非回合累计（1.6）", async () => {
    const service = makeT2Service();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    // echo 工具注册进真 registry（mcp 伪工具同款惯例）：模型工具调用回喂
    // 驱动第二次模型调用（N=2 步工具循环——首步配对锚的现场）
    const echo: ToolDefinition<{ text: string }> = {
      name: "echo",
      description: "测试回显工具",
      parameters: z.object({ text: z.string() }),
      kind: "read",
      execute: vi.fn(async (_ctx, args) => `echo: ${args.text}`),
    };
    registerTools([echo]);
    try {
      // 可辨性构造：首步 input 10（/有界 baseline ≤0.3 → clamp 下界 → EMA
      // 0.79）；末轮 input 2e5 → 回合累计 200010（/baseline ≥3 → clamp 上界
      // → EMA 1.6）——首步配对与累计口径两结果可辨；变异验证：actual 改回
      // 累计口径本锚红（报告 RED-GREEN 证据）
      const { model } = scriptedChatModel([
        {
          steps: [
            {
              kind: "tool",
              toolCallId: "t1",
              toolName: "echo",
              input: { text: "ping" },
            },
          ],
          usage: { input: 10, output: 3 },
        },
        {
          steps: [{ kind: "text", delta: "pong" }],
          usage: { input: 200_000, output: 9 },
        },
      ]);
      createChatModelMock.mockImplementation(() => model);
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      // N=2 步工具循环成真（工具结果回喂驱动第二次模型调用）
      expect(model.calls).toBe(2);
      expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(0.79, 5);
    } finally {
      unregisterTools("echo");
    }
  });

  it("单轮等价锚（校准持久化批 F-2）：usage 块无首步字段——actual=总量三值和（缓存字段并入可辨）", async () => {
    const service = makeT2Service();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    // 可辨性构造：裸 input 10 → 若回退面误丢总量缓存字段（actual=10 →
    // 0.79 红）；总量三值和 10+2e5=200010 → ≥3 clamp 上界 → EMA 1.6
    //（现状口径——单轮首步=总量语义等价，字段缺席回退总量）
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "回答" }],
        usage: { input: 10, output: 5, cacheRead: 200_000 },
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(1.6, 5);
  });

  it("即写锚（校准持久化批）：采样后 llmCalibration 族行 upsert——familyKey 唯一 + 行与内存 EMA 同源", async () => {
    const service = makeT2Service();
    // 预置 2 样本 → 发送第 3 样本入 EMA → 行 samples=3（3 样本门槛达线，
    // 比率重启回灌后立即生效的存续口径）
    recordUsageSample(FAMILY_KEY, 100, 100);
    recordUsageSample(FAMILY_KEY, 100, 100);
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "回答" }],
        usage: { input: 100, output: 5 },
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(prismaStub.llmCalibrationUpserts).toHaveLength(1);
    const upsert = prismaStub.llmCalibrationUpserts[0] as {
      where: { familyKey: string };
      create: Record<string, unknown>;
    };
    expect(upsert.where).toEqual({ familyKey: FAMILY_KEY });
    expect(upsert.create).toMatchObject({
      familyKey: FAMILY_KEY,
      providerType: "openai-compatible",
      modelName: "m",
      samples: 3,
    });
    // 行 ratio = 内存 EMA 当前值（即写读侧 calibrationStateSnapshot 同源）
    expect(upsert.create.ratio).toBeCloseTo(calibrationRatio(FAMILY_KEY), 10);
  });

  it("即写失败自吞（校准持久化批）：upsert 拒绝不影响主链路——send 完成、样本照常入 EMA", async () => {
    const service = makeT2Service();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    prismaStub.llmCalibrationUpsert.mockRejectedValueOnce(new Error("db gone"));
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "回答" }],
        usage: { input: 1_000_000, output: 5 },
      },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    // 主链路不受即写失败影响：样本照常入 EMA（1.6 可辨构造）
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(1.6, 5);
  });
});

describe("ChatService 非 vision 模型 image 块告警（B4 T2 vision 消费）", () => {
  const createChatModelMock = createChatModel as unknown as Mock;

  /** image 块历史种子（ImageBlock 协议形状：imagePath 相对数据根） */
  const imageHistory = () => [
    {
      id: 1,
      sessionId: 1,
      role: "user",
      blocks: JSON.stringify([
        { type: "text", text: "这是什么图" },
        { type: "image", imagePath: "attachments/a.png", mime: "image/png" },
      ]),
      error: null,
    },
    {
      id: 2,
      sessionId: 1,
      role: "assistant",
      blocks: JSON.stringify([{ type: "text", text: "看不出" }]),
      error: null,
    },
  ];

  beforeEach(() => {
    prismaStub.messages = imageHistory();
    resetTokenCountingForTests();
  });

  afterEach(restoreT2Mocks);

  it("目录未声明 vision（deepseek-chat 静态表无 vision 字段）→ Log.warn 恰一次/会话", async () => {
    const warnSpy = vi.spyOn(Log, "warn").mockImplementation(() => {});
    const service = makeT2Service("deepseek-chat");
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "回答" }] },
      { steps: [{ kind: "text", delta: "再答" }] },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "再看一次" }, 1);
    const visionWarns = warnSpy.mock.calls.filter((call) =>
      String(call.join(" ")).includes("视觉"),
    );
    expect(visionWarns).toHaveLength(1);
    // 同会话第二发不再告警（一次/会话）
    await service.send({ sessionId: 1, content: "第三问" }, 1);
    expect(
      warnSpy.mock.calls.filter((call) =>
        String(call.join(" ")).includes("视觉"),
      ),
    ).toHaveLength(1);
    warnSpy.mockRestore();
  });

  it("未知模型（目录未收录，overlay 未拉取态）不误告警", async () => {
    const warnSpy = vi.spyOn(Log, "warn").mockImplementation(() => {});
    const service = makeT2Service("totally-unknown-model");
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "回答" }] },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(
      warnSpy.mock.calls.filter((call) =>
        String(call.join(" ")).includes("视觉"),
      ),
    ).toHaveLength(0);
    warnSpy.mockRestore();
  });

  it("vision 模型（gpt-4o 目录 vision: true）不告警", async () => {
    const warnSpy = vi.spyOn(Log, "warn").mockImplementation(() => {});
    const service = makeT2Service("gpt-4o");
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "回答" }] },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "用户问题" }, 1);
    expect(
      warnSpy.mock.calls.filter((call) =>
        String(call.join(" ")).includes("视觉"),
      ),
    ).toHaveLength(0);
    warnSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// B2 批 Task 3（C4 tools 路由，Review Focus 3）：catalog 显式
// `tools === false` 模型装配面零注入（模型收不到 tools，纯聊天跑）+
// Log.warn 恰一次/会话（键 sessionId，形态对齐上方 visionWarnedSessions
// 先例——send 全链二次 send 不再 warn）；undefined（已收录未声明 gemma3）/
// 未收录（m）夹具工具注入与现状一致（零漂移）。catalog 静态表无
// tools:false 形态——夹具经 registerCatalogOverlay 注入条目。
// ---------------------------------------------------------------------------
describe("ChatService C4 tools 路由零注入（B2 批 Task 3）", () => {
  const NO_TOOLS_MODEL = "no-tools-model";
  const createChatModelMock = createChatModel as unknown as Mock;

  beforeEach(() => {
    resetTokenCountingForTests();
    prismaStub.messages = [
      {
        id: 1,
        sessionId: 1,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "你好" }]),
        error: null,
      },
    ];
  });

  afterEach(restoreT2Mocks);
  // overlay 进程级全局（catalog 目录覆盖层）：用后清理防泄漏后续用例
  afterEach(() => {
    clearCatalogOverlay();
  });

  it("显式 tools:false：send 全链零注入（模型未绑定任何工具名）+ warn 恰一次/会话（二次 send 不再 warn）", async () => {
    registerCatalogOverlay({ [NO_TOOLS_MODEL]: { tools: false } });
    const warnSpy = vi.spyOn(Log, "warn").mockImplementation(() => {});
    const service = makeT2Service(NO_TOOLS_MODEL);
    const { model } = scriptedChatModel([
      { steps: [{ kind: "text", delta: "回答" }] },
      { steps: [{ kind: "text", delta: "再答" }] },
    ]);
    createChatModelMock.mockImplementation(() => model);
    await service.send({ sessionId: 1, content: "第一问" }, 1);
    // 零注入：模型调用未绑定任何工具名（内置 + MCP + dispatch 全禁——纯聊天跑）
    expect(model.callsLog.length).toBeGreaterThan(0);
    expect(model.callsLog.every((c) => c.toolNames.length === 0)).toBe(true);
    expect(
      warnSpy.mock.calls.filter((call) =>
        String(call.join(" ")).includes("工具调用"),
      ),
    ).toHaveLength(1);
    // 二次 send（同会话）：仍纯聊天，告警集去重不再 warn
    await service.send({ sessionId: 1, content: "第二问" }, 1);
    expect(model.callsLog.slice(1).every((c) => c.toolNames.length === 0)).toBe(
      true,
    );
    expect(
      warnSpy.mock.calls.filter((call) =>
        String(call.join(" ")).includes("工具调用"),
      ),
    ).toHaveLength(1);
    warnSpy.mockRestore();
  });

  it("undefined（gemma3 已收录未声明）/未收录（m）夹具：send 全链照常注入工具 + 零告警（零漂移锚）", async () => {
    const warnSpy = vi.spyOn(Log, "warn").mockImplementation(() => {});
    // 已收录未声明：gemma3 无 tools 字段（夹具前提锚）
    expect(lookupModelCatalog("gemma3")?.tools).toBeUndefined();
    for (const modelId of ["gemma3", "m"]) {
      const service = makeT2Service(modelId);
      const { model } = scriptedChatModel([
        { steps: [{ kind: "text", delta: "回答" }] },
      ]);
      createChatModelMock.mockImplementation(() => model);
      await service.send({ sessionId: 1, content: "用户问题" }, 1);
      expect(model.callsLog.length).toBeGreaterThan(0);
      expect(model.callsLog[0].toolNames).toContain("read_skill");
      expect(
        warnSpy.mock.calls.filter((call) =>
          String(call.join(" ")).includes("工具调用"),
        ),
      ).toHaveLength(0);
    }
    warnSpy.mockRestore();
  });
});
