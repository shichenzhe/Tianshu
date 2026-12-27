/**
 * graph.repo 纯派生与保存期校验单测（IPC/DB 副作用走冒烟）。
 * repo 顶层 import prisma-client（模块加载即建 SQLite 连接）、Log、
 * electron ipcMain——vitest 里 import 即崩，沿用 automation-repo.test.ts
 * 的 mock 三件套隔离；graph-executor / automation-event-bus 重依赖链
 * （LangChain、chat.service）整体模块 mock。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-repo-test-user-data-${process.pid}`),
  },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    graphDefinition: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    automationTask: { findMany: vi.fn(), findFirst: vi.fn() },
    automationRun: {
      count: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      deleteMany: vi.fn(),
      groupBy: vi.fn(),
    },
    graphRunNode: { findMany: vi.fn(), deleteMany: vi.fn() },
    // 版本历史表（工作流版本历史批）：记一版的读 / 写；删图连带删——$transaction 把
    // prisma 自己当 tx 交回去，删除级联的 tx.graphDefinitionVersion.deleteMany 走的就是它
    graphDefinitionVersion: {
      findFirst: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    session: { updateMany: vi.fn() },
    workspace: { findFirst: vi.fn() },
    $transaction: vi.fn(async (callback) => callback(prisma)),
    $executeRawUnsafe: vi.fn(async () => 1),
  },
}));
vi.mock("../../electron/domains/ai/orchestration/graph-executor", () => ({
  executeGraphRun: vi.fn(),
  // run_workflow 工具装配引用（repo 构造期消费）
  runGraphToResult: vi.fn(),
  polishNodePrompt: vi.fn(),
}));
// A1 批 Task 2 清理联动：deleteGraph 事务后 purge 外置产物——mock 收口
const purgeRunExternals = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/ai/orchestration/checkpoint-store", () => ({
  purgeRunExternals,
}));
vi.mock("../../electron/domains/ai/automation/automation-event-bus", () => ({
  publishAutomationEvent: vi.fn(),
}));
vi.mock("../../electron/domains/ai/orchestration/webhook-server", () => ({
  unregisterWebhook: vi.fn(),
  registerWebhook: vi.fn(),
  getWebhookRegistration: vi.fn(),
  stopWebhookServer: vi.fn(),
  ensureWebhookServer: vi.fn(async () => 27400),
  setWebhookDisabledTools: vi.fn(),
  parseBody: vi.fn(),
}));
/** 通道处理器登记表替身：按通道名取 handleUser 的内层处理器 */
const channelHandlers = vi.hoisted(
  () => new Map<string, (...args: unknown[]) => unknown>(),
);
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: (...args: unknown[]) => unknown) => {
    channelHandlers.set(channel, handler);
  },
}));

import GraphRepository, {
  toGraphRecord,
  type GraphCreateParams,
  type GraphUpdateParams,
} from "../../electron/domains/ai/orchestration/graph.repo";
import prisma from "../../electron/commons/prisma-client";
import Log from "../../electron/commons/Log";
import { executeGraphRun } from "../../electron/domains/ai/orchestration/graph-executor";
import { app, BrowserWindow, dialog } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { graphTestInflight } from "../../electron/domains/ai/orchestration/graph-inflight";
import { inflight } from "../../electron/domains/ai/automation/automation-inflight";
import { unregisterWebhook } from "../../electron/domains/ai/orchestration/webhook-server";
import { publishAutomationEvent } from "../../electron/domains/ai/automation/automation-event-bus";
import { buildWorkflowBundle } from "../../electron/domains/ai/orchestration/workflow-bundle";
import { normalizeGraph, validateGraph } from "@tianshu/core/graph-schema";

/** 测试用户 id（graphDefinition 按 userId 隔离，repo 方法末位参数） */
const UID = 1;

/** 执行核替身：像真的一样在运行行创建后回调 onRunId（runTest 等着它兑现——不回调
 *  的话 await repo.runTest(...) 会一直挂着） */
const runsOk = async (params: { onRunId?: (runId: number) => void }) => {
  params.onRunId?.(1);
  return "success" as const;
};

/** 执行核替身：运行行一建好就回调 onRunId（发射口的回包等它），执行到 settle() 才收尾。
 *  续跑的回包排在运行行创建之后、执行收尾之前——要观察「回包时互斥占位还在、执行
 *  收尾后才释放」，执行就不能像 runsOk 那样立刻收尾（工作流列表第 3 批起 resumeRun 等回包） */
function runsUntilSettle() {
  let settle!: () => void;
  const gate = new Promise<void>((resolve) => (settle = resolve));
  const run = async (params: { onRunId?: (runId: number) => void }) => {
    params.onRunId?.(1);
    await gate;
    return "success" as const;
  };
  return { run, settle };
}

// 导入/导出用例以 mock 的 userData 为落盘工作目录（pid 隔离路径每轮
// 新建）——真实 app 该目录必然存在，测试侧对齐前置（历史固定路径靠
// 残留目录「碰巧存在」是预存红的根因之一）
await fs.mkdir(app.getPath("userData"), { recursive: true });

/** 合法图（双节点串行，唯一入口 collect）——校验通过用例的基准 */
const validGraphJson = JSON.stringify({
  version: 1,
  inputSchema: {},
  nodes: [
    {
      id: "collect",
      name: "collect",
      kind: "llm",
      modelId: 3,
      prompt: "汇总要点",
      tools: false,
      outputMode: "text",
    },
    {
      id: "report",
      name: "report",
      kind: "llm",
      modelId: 3,
      prompt: "成文",
      tools: false,
      outputMode: "text",
    },
  ],
  edges: [
    { from: "collect", to: "report" },
    { from: "report", to: "END" },
  ],
});

const graphRow = {
  id: 5,
  name: "调研成文",
  description: null,
  graphJson: validGraphJson,
  version: 1,
  enabled: true,
  userId: UID,
  createdAt: new Date("2026-10-01T00:00:00Z"),
  updatedAt: new Date("2026-10-01T00:00:00Z"),
};

describe("toGraphRecord 派生", () => {
  it("nodeCount 由 graphJson.nodes 派生；description null → undefined", () => {
    const rec = toGraphRecord(graphRow);
    expect(rec.nodeCount).toBe(2);
    expect(rec.description).toBeUndefined();
    expect(rec.createdAt).toBe("2026-10-01T00:00:00.000Z");
  });

  it("历史脏行坏 JSON 容错 nodeCount=0，不炸列表", () => {
    expect(toGraphRecord({ ...graphRow, graphJson: "{oops" }).nodeCount).toBe(
      0,
    );
  });
});

describe("listGraphRuns 顶层筛选", () => {
  const runRow = {
    id: 30,
    taskId: null,
    graphId: 5,
    graphTrace: null,
    sessionId: null,
    attempt: 1,
    triggerType: "manual",
    status: "success",
    durationMs: 10,
    promptTokens: null,
    completionTokens: null,
    error: null,
    startedAt: new Date("2026-11-20T01:00:00.000Z"),
    finishedAt: new Date("2026-11-20T01:00:01.000Z"),
  };

  beforeEach(() => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.automationRun.count).mockResolvedValue(21);
    vi.mocked(prisma.automationRun.findMany).mockResolvedValue([
      runRow,
    ] as never);
  });

  it("topLevelOnly 将同一顶层谓词用于 total 与第二页 items", async () => {
    const repo = new GraphRepository();

    const page = await repo.listGraphRuns(5, 2, UID, true);

    const where = {
      graphId: 5,
      taskId: null,
      triggerType: { not: "subflow" },
    };
    expect(prisma.automationRun.count).toHaveBeenCalledWith({ where });
    expect(prisma.automationRun.findMany).toHaveBeenCalledWith({
      where,
      orderBy: { startedAt: "desc" },
      skip: 20,
      take: 20,
    });
    expect(page.total).toBe(21);
    expect(page.items.map((run) => run.id)).toEqual([30]);
  });

  it("普通图历史不带 topLevelOnly 时保留原图口径", async () => {
    const repo = new GraphRepository();

    const page = await repo.listGraphRuns(5, 1, UID);

    expect(prisma.automationRun.count).toHaveBeenCalledWith({
      where: { graphId: 5 },
    });
    expect(prisma.automationRun.findMany).toHaveBeenCalledWith({
      where: { graphId: 5 },
      orderBy: { startedAt: "desc" },
      skip: 0,
      take: 20,
    });
    expect(page.total).toBe(21);
  });
});

/** 最小的一行运行记录（toGraphRunRecord 读到的每个字段都有） */
const runRow = (over: Partial<Record<string, unknown>>) => ({
  id: 1,
  taskId: null,
  graphId: 5,
  graphTrace: null,
  sessionId: null,
  attempt: 1,
  triggerType: "manual",
  status: "success",
  durationMs: 1,
  promptTokens: null,
  completionTokens: null,
  error: null,
  startedAt: new Date("2026-12-26T08:00:00.000Z"),
  finishedAt: null,
  workspaceId: null,
  inputJson: null,
  ...over,
});

describe("listGraphRuns 带当次输入（工作流列表第 3 批）", () => {
  it("每行带 inputJson 与 workspaceId；没有的行不带这两个键", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.automationRun.count).mockResolvedValue(2);
    vi.mocked(prisma.automationRun.findMany).mockResolvedValue([
      runRow({ id: 1, inputJson: '{"q":"x"}', workspaceId: 9 }),
      runRow({ id: 2 }),
    ] as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      name: "日报",
    } as never);
    const repo = new GraphRepository();
    const page = await repo.listGraphRuns(5, 1, UID);
    expect(page.items[0]).toMatchObject({
      id: 1,
      inputJson: '{"q":"x"}',
      workspaceId: 9,
    });
    expect(page.items[1]).toMatchObject({ id: 2 });
    expect(page.items[1]).not.toHaveProperty("inputJson");
    expect(page.items[1]).not.toHaveProperty("workspaceId");
  });
});

describe("deleteGraph 删除引用检查", () => {
  it("被本人 graph 任务引用 → GRAPH_IN_USE:引用任务名清单，不进事务", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.automationTask.findMany).mockResolvedValue([
      { name: "早报图任务" },
      { name: "周报图任务" },
    ] as never);
    // 引用链扩展查询（eventJson 非空任务 / 其他图 graphJson）补空 mock
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([] as never);
    const repo = new GraphRepository();
    await expect(repo["deleteGraph"](5, UID)).rejects.toThrowError(
      "GRAPH_IN_USE:早报图任务,周报图任务",
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("非本人图 → graph not found，不进事务（run 无 userId 列，防跨用户删运行史）", async () => {
    // mock 历史跨用例累积（文件无自动 reset，先例用 mockClear 清零）
    vi.mocked(prisma.automationTask.findMany).mockClear();
    vi.mocked(prisma.automationRun.deleteMany).mockClear();
    vi.mocked(prisma.$transaction).mockClear();
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(null);
    const repo = new GraphRepository();
    await expect(repo["deleteGraph"](9, UID)).rejects.toThrowError(
      "graph 9 not found",
    );
    expect(prisma.automationTask.findMany).not.toHaveBeenCalled();
    expect(prisma.automationRun.deleteMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("无引用 → 事务先删节点行(runId 集合连带，去会话化 2026-10-28)再删 run(graphId) 后删图(id+userId 限定)", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.automationTask.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([] as never);
    // 图下两 run（节点行级联的 run id 集合来源）
    vi.mocked(prisma.automationRun.findMany).mockClear();
    vi.mocked(prisma.automationRun.findMany).mockResolvedValue([
      { id: 11 },
      { id: 12 },
    ] as never);
    vi.mocked(prisma.graphRunNode.deleteMany).mockClear();
    vi.mocked(prisma.automationRun.deleteMany).mockClear();
    vi.mocked(prisma.graphDefinitionVersion.deleteMany).mockClear();
    const repo = new GraphRepository();
    await repo["deleteGraph"](5, UID);
    // 节点行先取 id 集合再同事务删除（graphRunNode 无 graphId 列）
    expect(prisma.automationRun.findMany).toHaveBeenCalledWith({
      where: { graphId: 5 },
      select: { id: true },
    });
    expect(prisma.graphRunNode.deleteMany).toHaveBeenCalledWith({
      where: { runId: { in: [11, 12] } },
    });
    expect(prisma.automationRun.deleteMany).toHaveBeenCalledWith({
      where: { graphId: 5 },
    });
    expect(prisma.graphDefinition.deleteMany).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // 版本行随图在同一事务里删，排在删图行之前（没有外键，手工级联）
    expect(prisma.graphDefinitionVersion.deleteMany).toHaveBeenCalledWith({
      where: { graphId: 5 },
    });
    expect(
      vi.mocked(prisma.graphDefinitionVersion.deleteMany).mock
        .invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(prisma.graphDefinition.deleteMany).mock.invocationCallOrder[0],
    );
    // 级联顺序：节点行删除先于 run 删除（run 删后 id 集合即失效）
    expect(
      vi.mocked(prisma.graphRunNode.deleteMany).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(prisma.automationRun.deleteMany).mock.invocationCallOrder[0],
    );
    // A1 批 Task 2：事务成功后清本图全部 run 的外置产物（thread 前缀
    // graph-5-run-* + run-assets 目录；graphId 恒为本图 id）
    expect(purgeRunExternals).toHaveBeenCalledTimes(1);
    expect(purgeRunExternals).toHaveBeenCalledWith([
      { id: 11, graphId: 5 },
      { id: 12, graphId: 5 },
    ]);
  });

  it("被其他图 subflow/iterate 节点引用 → GRAPH_IN_USE 带图名清单", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    const callerGraph = (graphId: number) => ({
      id: 7,
      name: "父工作流",
      graphJson: JSON.stringify({
        version: 1,
        inputSchema: {},
        nodes: [
          {
            id: "call",
            name: "调用",
            kind: "subflow",
            graphId,
            inputs: [],
          },
        ],
        edges: [{ from: "call", to: "END" }],
      }),
    });
    vi.mocked(prisma.automationTask.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([
      callerGraph(5),
    ] as never);
    vi.mocked(prisma.$transaction).mockClear();
    const repo = new GraphRepository();
    await expect(repo["deleteGraph"](5, UID)).rejects.toThrowError(
      /GRAPH_IN_USE:.*父工作流/,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("被任务 eventJson（taskFinished→graph）引用 → GRAPH_IN_USE 带任务名", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    // 第一查（targetKind 引用）空；第二查（eventJson 非空行）命中
    vi.mocked(prisma.automationTask.findMany).mockImplementation((async (args: {
      where?: { targetKind?: string };
    }) =>
      args?.where?.targetKind === "graph"
        ? []
        : [
            {
              name: "链式任务",
              eventJson: JSON.stringify({
                source: "taskFinished",
                targetType: "graph",
                targetId: 5,
              }),
            },
          ]) as never);
    const repo = new GraphRepository();
    await expect(repo["deleteGraph"](5, UID)).rejects.toThrowError(
      /GRAPH_IN_USE:.*链式任务/,
    );
  });

  it("删除成功前清理 webhook 注册（option 行 + 内存路由不残留）", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.automationTask.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([] as never);
    vi.mocked(unregisterWebhook).mockClear();
    const repo = new GraphRepository();
    await repo["deleteGraph"](5, UID);
    expect(unregisterWebhook).toHaveBeenCalledWith(5, UID);
  });
});

describe("updateGraph 乐观锁", () => {
  it("version 不符 updateMany count=0 → VERSION_CONFLICT，不回读", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinition.updateMany).mockResolvedValue({
      count: 0,
    });
    const repo = new GraphRepository();
    await expect(
      repo["updateGraph"](
        5,
        { name: "改名", graphJson: validGraphJson, version: 1 },
        UID,
      ),
    ).rejects.toThrowError("VERSION_CONFLICT");
    // 乐观锁 where 含 version；冲突即拒，不回读行
    expect(prisma.graphDefinition.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5, userId: UID, version: 1 },
        data: expect.objectContaining({ version: { increment: 1 } }),
      }),
    );
    expect(prisma.graphDefinition.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it("他人图 → graph not found，不进入乐观锁更新", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.graphDefinition.updateMany).mockClear();
    const repo = new GraphRepository();
    await expect(
      repo["updateGraph"](
        9,
        { name: "改名", graphJson: validGraphJson, version: 1 },
        UID,
      ),
    ).rejects.toThrowError("graph 9 not found");
    expect(prisma.graphDefinition.updateMany).not.toHaveBeenCalled();
  });
});

describe("createGraph 校验拒绝（保存期即拒）", () => {
  it("图无唯一入口 → 抛校验 issues，不落库", async () => {
    const bad = JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [
        {
          id: "a",
          name: "a",
          kind: "llm",
          modelId: 1,
          prompt: "x",
          tools: false,
          outputMode: "text",
        },
        {
          id: "b",
          name: "b",
          kind: "llm",
          modelId: 1,
          prompt: "y",
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [],
    });
    const repo = new GraphRepository();
    await expect(
      repo["createGraph"]({ name: "坏图", graphJson: bad }, UID),
    ).rejects.toThrowError("uniqueEntry");
    expect(prisma.graphDefinition.create).not.toHaveBeenCalled();
  });

  it("graphJson 非法 JSON → 抛可读错误；合法 → 规范化序列落库", async () => {
    const repo = new GraphRepository();
    await expect(
      repo["createGraph"]({ name: "坏图", graphJson: "{oops" }, UID),
    ).rejects.toThrowError("graphJson 不是合法 JSON");
    expect(prisma.graphDefinition.create).not.toHaveBeenCalled();
    vi.mocked(prisma.graphDefinition.create).mockResolvedValue(
      graphRow as never,
    );
    await repo["createGraph"](
      { name: "调研成文", description: "备注", graphJson: validGraphJson },
      UID,
    );
    expect(prisma.graphDefinition.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: "调研成文",
        description: "备注",
        userId: UID,
      }),
    });
  });
});

describe("落库后记一版（工作流版本历史批）", () => {
  /** 归属校验与记版本读到的图行都是这一行；这个图还没有版本 */
  function mockSavedGraph() {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinition.findUniqueOrThrow).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinitionVersion.findFirst).mockResolvedValue(null);
  }

  /** 记版本那一步 create 恰好被调一次时它收到的 data */
  function recorded() {
    const calls = vi.mocked(prisma.graphDefinitionVersion.create).mock.calls;
    expect(calls).toHaveLength(1);
    return calls[0][0].data;
  }

  /** 撤掉挂到版本表替身上的实现——这个文件的替身历史跨用例累积，挂起的 Promise
   *  （「回包在记版本之后」那条用的）不能留到后面的用例 */
  function resetVersionMocks() {
    for (const mock of [
      prisma.graphDefinitionVersion.findFirst,
      prisma.graphDefinitionVersion.create,
      prisma.graphDefinitionVersion.deleteMany,
    ]) {
      vi.mocked(mock).mockReset();
    }
  }

  beforeEach(() => {
    resetVersionMocks();
    mockSavedGraph();
    vi.mocked(prisma.graphDefinition.create).mockClear();
    vi.mocked(prisma.graphDefinition.create).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinition.updateMany).mockResolvedValue({
      count: 1,
    });
  });

  afterEach(resetVersionMocks);

  it("createGraph：合法图落库后记第 1 版、来源 human；带 saveSource: ai 的参数来源是 ai；别的值按 human", async () => {
    const repo = new GraphRepository();
    await repo["createGraph"](
      { name: "调研成文", graphJson: validGraphJson },
      UID,
    );
    expect(recorded()).toMatchObject({
      userId: UID,
      graphId: 5,
      version: 1,
      source: "human",
      name: "调研成文",
      description: null,
      graphJson: validGraphJson,
    });

    vi.mocked(prisma.graphDefinitionVersion.create).mockClear();
    await repo["createGraph"](
      { name: "调研成文", graphJson: validGraphJson, saveSource: "ai" },
      UID,
    );
    expect(recorded()).toMatchObject({ version: 1, source: "ai" });

    // 渲染层只该带 ai；带了别的值一律按手工（它只是版本历史里的来源标签）
    vi.mocked(prisma.graphDefinitionVersion.create).mockClear();
    const rogueSource = {
      name: "调研成文",
      graphJson: validGraphJson,
      saveSource: "tool",
    } as unknown as GraphCreateParams;
    await repo["createGraph"](rogueSource, UID);
    expect(recorded()).toMatchObject({ version: 1, source: "human" });
  });

  it("updateGraph：不传来源记 human；saveSource: ai 记 ai；显式传 rollback 记 rollback（恢复要用的那个口）", async () => {
    const repo = new GraphRepository();
    await repo["updateGraph"](
      5,
      { name: "调研成文", graphJson: validGraphJson, version: 1 },
      UID,
    );
    expect(recorded()).toMatchObject({
      userId: UID,
      graphId: 5,
      version: 1,
      source: "human",
    });

    vi.mocked(prisma.graphDefinitionVersion.create).mockClear();
    await repo["updateGraph"](
      5,
      {
        name: "调研成文",
        graphJson: validGraphJson,
        version: 1,
        saveSource: "ai",
      },
      UID,
    );
    expect(recorded()).toMatchObject({ source: "ai" });

    // 第四个参数是主进程内部的口（恢复用）：updateGraph 是私有方法，经类型断言调
    vi.mocked(prisma.graphDefinitionVersion.create).mockClear();
    const withSource = repo as unknown as {
      updateGraph: (
        id: number,
        p: GraphUpdateParams,
        userId: number,
        source: string,
      ) => Promise<unknown>;
    };
    await withSource.updateGraph(
      5,
      { name: "调研成文", graphJson: validGraphJson, version: 1 },
      UID,
      "rollback",
    );
    expect(recorded()).toMatchObject({ source: "rollback" });
  });

  it("VERSION_CONFLICT 与校验不过：不记版本", async () => {
    const repo = new GraphRepository();
    vi.mocked(prisma.graphDefinition.updateMany).mockResolvedValue({
      count: 0,
    });
    await expect(
      repo["updateGraph"](
        5,
        { name: "调研成文", graphJson: validGraphJson, version: 1 },
        UID,
      ),
    ).rejects.toThrowError("VERSION_CONFLICT");
    // 校验在落库之前：不合法的图连库都不进，更不记版本
    await expect(
      repo["updateGraph"](
        5,
        { name: "调研成文", graphJson: "{oops", version: 1 },
        UID,
      ),
    ).rejects.toThrowError("graphJson 不是合法 JSON");
    await expect(
      repo["createGraph"]({ name: "坏图", graphJson: "{oops" }, UID),
    ).rejects.toThrowError("graphJson 不是合法 JSON");
    expect(prisma.graphDefinitionVersion.create).not.toHaveBeenCalled();
  });

  it("记版本出错不挡保存：记版本的 create 拒绝，createGraph 照旧回记录、Log.warn 被调", async () => {
    vi.mocked(prisma.graphDefinitionVersion.create).mockRejectedValueOnce(
      new Error("database is locked"),
    );
    vi.mocked(Log.warn).mockClear();
    const repo = new GraphRepository();
    await expect(
      repo["createGraph"]({ name: "调研成文", graphJson: validGraphJson }, UID),
    ).resolves.toMatchObject({ id: 5, name: "调研成文" });
    expect(prisma.graphDefinition.create).toHaveBeenCalledTimes(1);
    expect(Log.warn).toHaveBeenCalledTimes(1);
  });

  it("保存的回包在记版本之后：记版本没兑现之前保存不回包（连着两次保存靠它排成先后）", async () => {
    let finishRecord: (value: unknown) => void = () => {};
    vi.mocked(prisma.graphDefinitionVersion.create).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishRecord = resolve;
        }) as never,
    );
    const repo = new GraphRepository();
    const savings = [
      () =>
        repo["createGraph"](
          { name: "调研成文", graphJson: validGraphJson },
          UID,
        ),
      () =>
        repo["updateGraph"](
          5,
          { name: "调研成文", graphJson: validGraphJson, version: 1 },
          UID,
        ),
    ];
    for (const saving of savings) {
      let settled = false;
      const pending = saving().then((record) => {
        settled = true;
        return record;
      });
      // 落库那几步都已兑现（各自的 await 都放行了），只差记版本
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(settled).toBe(false);
      finishRecord(undefined);
      await expect(pending).resolves.toMatchObject({ id: 5 });
    }
  });
});

describe("版本历史的三个通道（工作流版本历史批）", () => {
  /** 与仓库落库同一条链（校验 → 规范化 → 紧凑序列化）算出的规范形：版本行里的快照
   *  都是这么存下来的——手搭的图过一遍 schema 会补上缺省字段与开始节点，字节会变 */
  function storedForm(graph: object): string {
    const validated = validateGraph(graph);
    if (!validated.ok) {
      throw new Error(validated.issues.map((issue) => issue.code).join(","));
    }
    return JSON.stringify(normalizeGraph(validated.value));
  }

  /** 那一版存下的图：开始 → collect → END（比图当前这一行少一个节点 report），已是
   *  落库的规范形——恢复写回的必须是这一份快照、逐字节 */
  const snapshotJson = storedForm({
    version: 1,
    inputSchema: {},
    nodes: [
      { id: "start", name: "开始", kind: "start" },
      {
        id: "collect",
        name: "collect",
        kind: "llm",
        modelId: 3,
        prompt: "汇总要点",
      },
    ],
    edges: [
      { from: "start", to: "collect" },
      { from: "collect", to: "END" },
    ],
  });

  /** 恢复到的那一版：名称与描述都是旧的（与图当前这一行不同），图合法 */
  const versionRow = {
    id: 103,
    graphId: 5,
    userId: UID,
    version: 3,
    source: "human",
    name: "旧名字",
    description: "旧备注",
    graphJson: snapshotJson,
    createdAt: new Date("2026-12-20T00:00:00Z"),
  };

  /** 归属校验与记版本读到的图行都是这一行；版本表的单行查询：按 id 取到恢复目标
   *  那一行，记版本时读「最新一版」的查询（不带 id）回 null——这个图还没有版本 */
  function mockVersionTable() {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinition.findUniqueOrThrow).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.graphDefinitionVersion.findFirst).mockImplementation(
      (async (args: { where?: { id?: number } }) =>
        args?.where?.id === versionRow.id
          ? (versionRow as never)
          : null) as never,
    );
  }

  // 这个文件的替身历史跨用例累积：挂上去的实现不能留给后面的用例
  function resetVersionMocks() {
    for (const mock of [
      prisma.graphDefinitionVersion.findFirst,
      prisma.graphDefinitionVersion.create,
      prisma.graphDefinitionVersion.deleteMany,
    ]) {
      vi.mocked(mock).mockReset();
    }
  }

  afterEach(resetVersionMocks);

  it("三个版本通道登记在案；恢复走仓库的 updateGraph（库里版本号过期时 VERSION_CONFLICT 原样上抛；成功时记一版来源 rollback）", async () => {
    mockVersionTable();
    new GraphRepository();
    for (const channel of [
      "orchestration:graphVersions",
      "orchestration:graphVersionGet",
      "orchestration:graphVersionRollback",
    ]) {
      expect(channelHandlers.get(channel)).toBeDefined();
    }
    const rollback = channelHandlers.get(
      "orchestration:graphVersionRollback",
    ) as (
      event: unknown,
      userId: number,
      ...args: unknown[]
    ) => Promise<unknown>;

    // 库里的版本号已过期（入参的 expectedVersion 对不上）：updateGraph 的
    // VERSION_CONFLICT 原样上抛，不记版本
    vi.mocked(prisma.graphDefinition.updateMany).mockResolvedValue({
      count: 0,
    });
    vi.mocked(prisma.graphDefinitionVersion.create).mockClear();
    await expect(rollback({}, UID, 5, 103, 1)).rejects.toThrowError(
      "VERSION_CONFLICT",
    );
    expect(prisma.graphDefinitionVersion.create).not.toHaveBeenCalled();

    // 乐观锁对得上：名称与描述取那一版、带 expectedVersion 落库，再记一版来源
    // rollback；回包是 updateGraph 给的图记录。图写回的是那一版的快照串、逐字节
    // （不是图当前这一行的图——它多一个节点 report）
    vi.mocked(prisma.graphDefinition.updateMany).mockResolvedValue({
      count: 1,
    });
    await expect(rollback({}, UID, 5, 103, 1)).resolves.toMatchObject({
      id: 5,
      name: "调研成文",
    });
    expect(prisma.graphDefinition.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 5, userId: UID, version: 1 },
        data: expect.objectContaining({
          name: "旧名字",
          description: "旧备注",
          graphJson: snapshotJson,
          version: { increment: 1 },
        }),
      }),
    );
    expect(prisma.graphDefinitionVersion.create).toHaveBeenCalledTimes(1);
    expect(prisma.graphDefinitionVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        graphId: 5,
        version: 1,
        source: "rollback",
      }),
    });
  });
});

describe("runTest 草稿试运行", () => {
  it("draftJson 覆盖库内版本执行（试改后的图），运行仍归属原图", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(executeGraphRun).mockClear();
    vi.mocked(executeGraphRun).mockImplementation(runsOk);

    const draftJson = JSON.stringify({
      ...JSON.parse(validGraphJson),
      nodes: [
        {
          id: "collect",
          name: "collect",
          kind: "llm",
          modelId: 3,
          prompt: "草稿版提示词",
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [{ from: "collect", to: "END" }],
    });
    const repo = new GraphRepository();
    await repo.runTest(5, {}, 9, UID, draftJson);

    expect(executeGraphRun).toHaveBeenCalledTimes(1);
    const params = vi.mocked(executeGraphRun).mock.calls[0][0];
    expect(params.graph.id).toBe(5);
    expect(params.graph.graphJson).toBe(draftJson);
  });

  it("不传/空串 draftJson 回退库内版本（兼容旧调用）", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(executeGraphRun).mockClear();
    vi.mocked(executeGraphRun).mockImplementation(runsOk);

    const repo = new GraphRepository();
    await repo.runTest(5, {}, 9, UID);
    await repo.runTest(5, {}, 9, UID, "  ");
    for (const call of vi.mocked(executeGraphRun).mock.calls) {
      expect(call[0].graph.graphJson).toBe(validGraphJson);
    }
  });
});

describe("cancelTestRun 手工中断", () => {
  // inflight 为模块级共享 Map：用例间清零防串扰（生产清理由执行收尾
  // .finally 负责，测试里无执行链路）
  beforeEach(() => {
    graphTestInflight.clear();
  });

  it("有在途 → abort 触发且 inflight 清理由执行收尾负责（此处不删）", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    const abort = new AbortController();
    graphTestInflight.set(5, abort);
    const before = vi.fn();
    abort.signal.addEventListener("abort", before);
    const repo = new GraphRepository();
    await repo.cancelTestRun(5, UID);
    expect(before).toHaveBeenCalled();
    // reason 锚定：executor 靠 USER_CANCELLED 区分用户中断与超时/退出类 abort
    expect(abort.signal.reason).toBeInstanceOf(Error);
    expect((abort.signal.reason as Error).message).toBe("USER_CANCELLED");
    expect(graphTestInflight.has(5)).toBe(true);
  });
  it("无在途 → GRAPH_NOT_RUNNING", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    const repo = new GraphRepository();
    await expect(repo.cancelTestRun(5, UID)).rejects.toThrowError(
      "GRAPH_NOT_RUNNING",
    );
  });

  it("图不属于该用户 → GRAPH_NOT_FOUND（不触碰他人 inflight）", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(null);
    const others = new AbortController();
    graphTestInflight.set(404, others);
    const repo = new GraphRepository();
    await expect(repo.cancelTestRun(404, UID)).rejects.toThrowError(
      "GRAPH_NOT_FOUND",
    );
    expect(others.signal.aborted).toBe(false);
  });
});

describe("resumeRun 失败断点续跑（A1 批 Task 3）", () => {
  /** 可解快照（与库内版本不同——快照优先语义可观测） */
  const snapshotJson = JSON.stringify({
    ...JSON.parse(validGraphJson),
    nodes: [
      {
        id: "collect",
        name: "collect",
        kind: "llm",
        modelId: 3,
        prompt: "快照版提示词",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [{ from: "collect", to: "END" }],
  });
  /** 失败 run 行（graphId 归 graphRow.id=5；快照可解） */
  const failedRun = {
    id: 77,
    graphId: 5,
    workspaceId: 9,
    status: "failed",
    attempt: 1,
    triggerType: "manual",
    graphJsonSnapshot: snapshotJson,
    error: "node:report code: x",
  };

  beforeEach(() => {
    graphTestInflight.clear();
    vi.mocked(executeGraphRun).mockClear();
    vi.mocked(executeGraphRun).mockImplementation(runsOk);
  });

  it("失败 run → 快照覆盖发射：resumeFromRunId 透传、triggerType=retry、attempt 由 core 派生（params 传 1）", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue(
      failedRun as never,
    );
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    const run = runsUntilSettle();
    vi.mocked(executeGraphRun).mockImplementation(run.run);

    const repo = new GraphRepository();
    await repo.resumeRun(77, UID);

    expect(executeGraphRun).toHaveBeenCalledTimes(1);
    const params = vi.mocked(executeGraphRun).mock.calls[0][0];
    expect(params.resumeFromRunId).toBe(77);
    expect(params.graph.id).toBe(5);
    // 快照优先：目标 graphJson 用 run 行快照（checkpoint 状态的结构源）
    expect(params.graph.graphJson).toBe(snapshotJson);
    expect(params.triggerType).toBe("retry");
    expect(params.attempt).toBe(1);
    expect(params.inputs).toEqual({});
    expect(params.workspace).toEqual({ id: 9, directoryPath: null });
    // 互斥占位（清理由执行收尾 .finally 负责，此处不删）：回包时执行还没收尾，
    // 占位还在；执行收尾后才释放
    expect(graphTestInflight.has(5)).toBe(true);
    run.settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(graphTestInflight.has(5)).toBe(false);
  });

  it("快照坏 JSON（>64KB 截断等）→ 回落库内现行版本", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...failedRun,
      graphJsonSnapshot: `${snapshotJson.slice(0, 40)}{"截断"`,
    } as never);
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);

    const repo = new GraphRepository();
    await repo.resumeRun(77, UID);

    expect(vi.mocked(executeGraphRun).mock.calls[0][0].graph.graphJson).toBe(
      validGraphJson,
    );
  });

  it("非失败终态 → RUN_NOT_RESUMABLE 且不发射", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...failedRun,
      status: "success",
    } as never);
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    const repo = new GraphRepository();
    await expect(repo.resumeRun(77, UID)).rejects.toThrowError(
      "RUN_NOT_RESUMABLE",
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("run 不存在 / 非 graph run（graphId null）→ RUN_NOT_FOUND", async () => {
    vi.mocked(prisma.automationRun.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...failedRun, graphId: null } as never);
    const repo = new GraphRepository();
    await expect(repo.resumeRun(404, UID)).rejects.toThrowError(
      "RUN_NOT_FOUND",
    );
    await expect(repo.resumeRun(77, UID)).rejects.toThrowError("RUN_NOT_FOUND");
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("图不归该用户 → GRAPH_NOT_FOUND；工作空间缺 → WORKSPACE_NOT_FOUND", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue(
      failedRun as never,
    );
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(null);
    const repo = new GraphRepository();
    await expect(repo.resumeRun(77, UID)).rejects.toThrowError(
      "GRAPH_NOT_FOUND",
    );

    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue(null);
    await expect(repo.resumeRun(77, UID)).rejects.toThrowError(
      "WORKSPACE_NOT_FOUND",
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("图在途 → GRAPH_ALREADY_RUNNING（不重复发射）", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue(
      failedRun as never,
    );
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    graphTestInflight.set(5, new AbortController());
    const repo = new GraphRepository();
    await expect(repo.resumeRun(77, UID)).rejects.toThrowError(
      "GRAPH_ALREADY_RUNNING",
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
  });
});

describe("pickBinaryFile（binary 固化拷贝）", () => {
  it("选中文件 → 拷贝到 userData/workflow-assets 并返回拷贝路径（内容一致）", async () => {
    const source = path.join(
      path.dirname(app.getPath("userData")),
      `tianshu-pick-src-${Date.now()}.bin`,
    );
    await fs.writeFile(source, Buffer.from("snapshot-me"));
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: [source],
    } as never);
    try {
      const repo = new GraphRepository();
      const stored = await repo.pickBinaryFile();
      expect(stored).toContain("workflow-assets");
      expect(stored).toContain("tianshu-pick-src");
      expect(await fs.readFile(stored!, "utf-8")).toBe("snapshot-me");
    } finally {
      await fs.rm(source, { force: true });
    }
  });

  it("取消 → null（不产生拷贝）", async () => {
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: true,
      filePaths: [],
    } as never);
    const repo = new GraphRepository();
    expect(await repo.pickBinaryFile()).toBeNull();
  });

  it("超过 10MB → 拒绝拷贝", async () => {
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: ["/tmp/whatever-big.bin"],
    } as never);
    const statMock = vi.spyOn(fs, "stat").mockResolvedValue({
      size: 11 * 1024 * 1024,
    } as never);
    const repo = new GraphRepository();
    await expect(repo.pickBinaryFile()).rejects.toThrow(
      "HTTP_BINARY_TOO_LARGE",
    );
    statMock.mockRestore();
  });
});

const VALID_EXPORT_GRAPH = JSON.stringify({
  version: 1,
  inputSchema: {},
  nodes: [
    {
      id: "only",
      name: "only",
      kind: "code",
      language: "bash",
      script: "echo hi",
    },
  ],
  edges: [{ from: "only", to: "END" }],
});

describe("exportWorkflow / importWorkflow（导入导出）", () => {
  it("导出：另存对话框 → 写自包含 JSON（kind 标识 + name + graphJson 对象）", async () => {
    const target = path.join(
      app.getPath("userData"),
      `export-${Date.now()}.json`,
    );
    vi.mocked(dialog.showSaveDialog).mockResolvedValue({
      canceled: false,
      filePath: target,
    } as never);
    const repo = new GraphRepository();
    const saved = await repo.exportWorkflow({
      name: "我的流程",
      description: "导出说明",
      graphJson: VALID_EXPORT_GRAPH,
    });
    expect(saved).toBe(target);
    const doc = JSON.parse(await fs.readFile(target, "utf-8"));
    expect(doc.kind).toBe("tianshu-workflow");
    expect(doc.name).toBe("我的流程");
    expect(doc.graphJson.nodes[0].id).toBe("only");
    await fs.rm(target, { force: true });
  });

  it("导出取消 → null；导入取消 → null", async () => {
    vi.mocked(dialog.showSaveDialog).mockResolvedValue({
      canceled: true,
      filePath: undefined,
    } as never);
    const repo = new GraphRepository();
    expect(
      await repo.exportWorkflow({
        name: "x",
        graphJson: VALID_EXPORT_GRAPH,
      }),
    ).toBeNull();
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: true,
      filePaths: [],
    } as never);
    expect(await repo.importWorkflow()).toBeNull();
  });

  it("导入：包裹格式与裸 graphJson 都可解析；非法 JSON → ok:false 原因", async () => {
    const repo = new GraphRepository();
    const wrapped = path.join(
      app.getPath("userData"),
      `wrapped-${Date.now()}.json`,
    );
    await fs.writeFile(
      wrapped,
      JSON.stringify({
        kind: "tianshu-workflow",
        version: 1,
        name: "外部流程",
        description: "",
        graphJson: JSON.parse(VALID_EXPORT_GRAPH),
      }),
      "utf-8",
    );
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: [wrapped],
    } as never);
    const result = await repo.importWorkflow();
    expect(result).toMatchObject({
      ok: true,
      name: "外部流程",
    });
    expect((result as { graphJson: object }).graphJson).toBeTruthy();

    // 裸 graphJson：文件名兜底为 name
    const bare = wrapped.replace(".json", "-bare.json");
    await fs.writeFile(bare, VALID_EXPORT_GRAPH, "utf-8");
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: [bare],
    } as never);
    const bareResult = await repo.importWorkflow();
    expect(bareResult).toMatchObject({ ok: true });
    expect((bareResult as { name: string }).name).toContain("bare");

    // 非法 JSON
    const broken = wrapped.replace(".json", "-broken.json");
    await fs.writeFile(broken, "{not-json", "utf-8");
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: [broken],
    } as never);
    const bad = await repo.importWorkflow();
    expect(bad).toMatchObject({ ok: false });

    await fs.rm(wrapped, { force: true });
    await fs.rm(bare, { force: true });
    await fs.rm(broken, { force: true });
  });

  it("导入：非法图（校验不过）→ ok:false 带错误码", async () => {
    const invalid = path.join(
      app.getPath("userData"),
      `invalid-${Date.now()}.json`,
    );
    await fs.writeFile(
      invalid,
      JSON.stringify({
        kind: "tianshu-workflow",
        name: "坏图",
        graphJson: { version: 1, inputSchema: {}, nodes: [], edges: [] },
      }),
      "utf-8",
    );
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: [invalid],
    } as never);
    const repo = new GraphRepository();
    const result = await repo.importWorkflow();
    expect(result).toMatchObject({ ok: false });
    expect((result as { reason: string }).reason).toContain("图校验未通过");
    await fs.rm(invalid, { force: true });
  });

  it("导入：批量包里的图落库后记第 1 版、来源 import（版本历史的来源标签）", async () => {
    const bundle = path.join(
      app.getPath("userData"),
      `bundle-${Date.now()}.json`,
    );
    await fs.writeFile(
      bundle,
      JSON.stringify(
        buildWorkflowBundle([{ name: "包里的图", graphJson: validGraphJson }]),
      ),
      "utf-8",
    );
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: [bundle],
    } as never);
    // 名称去重要读现有图名；记版本读回的是刚建的那一行，这个图还没有版本
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([] as never);
    const importedRow = { ...graphRow, id: 61, name: "包里的图" };
    vi.mocked(prisma.graphDefinition.create).mockResolvedValue(
      importedRow as never,
    );
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      importedRow as never,
    );
    vi.mocked(prisma.graphDefinitionVersion.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.graphDefinitionVersion.create).mockReset();
    try {
      const repo = new GraphRepository();
      const result = await repo.importWorkflow(UID);
      expect(result).toMatchObject({
        ok: true,
        kind: "bundle",
        imported: ["包里的图"],
      });
      expect(prisma.graphDefinitionVersion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: UID,
          graphId: 61,
          version: 1,
          source: "import",
          name: "包里的图",
        }),
      });
    } finally {
      await fs.rm(bundle, { force: true });
    }
  });
});

describe("resumeRun 挂起审批恢复（A1 批 Task 4）", () => {
  /** 挂起 run 行（approve interrupt 终态；error null） */
  const interruptedRun = {
    ...{
      id: 77,
      graphId: 5,
      workspaceId: 9,
      status: "failed",
      attempt: 1,
      triggerType: "manual",
      graphJsonSnapshot: "{}",
      error: "node:report code: x",
    },
    id: 78,
    status: "interrupted",
    error: null,
  };

  beforeEach(() => {
    graphTestInflight.clear();
    inflight.clear();
    vi.mocked(executeGraphRun).mockClear();
    vi.mocked(executeGraphRun).mockImplementation(runsOk);
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue(
      interruptedRun as never,
    );
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
  });

  it("interrupted 缺 resumePayload → RUN_DECISION_REQUIRED 且不发射", async () => {
    const repo = new GraphRepository();
    await expect(repo.resumeRun(78, UID)).rejects.toThrowError(
      "RUN_DECISION_REQUIRED",
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("failed 带 resumePayload → RUN_NOT_INTERRUPTED 且不发射", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...interruptedRun,
      status: "failed",
    } as never);
    const repo = new GraphRepository();
    await expect(repo.resumeRun(78, UID, true)).rejects.toThrowError(
      "RUN_NOT_INTERRUPTED",
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("interrupted + resumePayload → 透传 resumePayload 发射（Command 恢复挂起）", async () => {
    const repo = new GraphRepository();
    await repo.resumeRun(78, UID, false);
    expect(executeGraphRun).toHaveBeenCalledTimes(1);
    const params = vi.mocked(executeGraphRun).mock.calls[0][0];
    expect(params.resumeFromRunId).toBe(78);
    expect(params.resumePayload).toBe(false);
    expect(params.triggerType).toBe("retry");
  });

  it("interrupted + resumePayload + taskId → 反解任务行传入（review NF-1 闭环：恢复 run 收尾推进调度相位）", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...interruptedRun,
      taskId: 88,
      // 调度起源（NF-9 门控面）：schedule/catchUp/retry 起因的挂起相位
      // 未消费、恢复推进成立
      triggerType: "schedule",
    } as never);
    const taskRow = { id: 88, userId: UID, scheduleJson: "{}" };
    vi.mocked(prisma.automationTask.findFirst).mockClear();
    vi.mocked(prisma.automationTask.findFirst).mockResolvedValue(
      taskRow as never,
    );
    const repo = new GraphRepository();
    await repo.resumeRun(78, UID, true);
    expect(prisma.automationTask.findFirst).toHaveBeenCalledWith({
      where: { id: 88, userId: UID },
    });
    const params = vi.mocked(executeGraphRun).mock.calls[0][0];
    expect(params.task).toBe(taskRow);
  });

  it.each(["manual", "event"])(
    "NF-9：%s 起源挂起（试跑/链式触发）→ 决议恢复不反解任务（task:null——manual/event 不消耗调度相位，恢复 run 的 retry 触发不得借道推进/once 不得静默 expired）",
    async (origin) => {
      vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
        ...interruptedRun,
        taskId: 88,
        triggerType: origin,
      } as never);
      vi.mocked(prisma.automationTask.findFirst).mockClear();
      const repo = new GraphRepository();
      await repo.resumeRun(78, UID, true);
      expect(prisma.automationTask.findFirst).not.toHaveBeenCalled();
      const params = vi.mocked(executeGraphRun).mock.calls[0][0];
      expect(params.task).toBeNull();
    },
  );

  it("interrupted 但任务行缺席（试运行挂起/任务已删）→ task=null 仍发射（试运行语义，不推进）", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...interruptedRun,
      taskId: 88,
      triggerType: "schedule",
    } as never);
    vi.mocked(prisma.automationTask.findFirst).mockResolvedValue(null);
    const repo = new GraphRepository();
    await repo.resumeRun(78, UID, true);
    const params = vi.mocked(executeGraphRun).mock.calls[0][0];
    expect(params.task).toBeNull();
  });

  it("failed 续跑（T3）→ 不反解任务行（相位已在原失败收尾消费，不双计）", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...interruptedRun,
      status: "failed",
      taskId: 88,
    } as never);
    vi.mocked(prisma.automationTask.findFirst).mockClear();
    const repo = new GraphRepository();
    await repo.resumeRun(78, UID);
    expect(prisma.automationTask.findFirst).not.toHaveBeenCalled();
    const params = vi.mocked(executeGraphRun).mock.calls[0][0];
    expect(params.task).toBeNull();
  });

  it("resumePayload 非布尔（IPC 乱值，review NF-4）→ RUN_DECISION_INVALID 且不查库不发射", async () => {
    const repo = new GraphRepository();
    await expect(repo.resumeRun(78, UID, "true" as never)).rejects.toThrowError(
      "RUN_DECISION_INVALID",
    );
    expect(prisma.automationTask.findFirst).not.toHaveBeenCalled();
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("NF-10：task 在座 → 恢复发射占共享任务 inflight（与图互斥同对注册），执行 settle 后 .finally 释放两表", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...interruptedRun,
      taskId: 88,
      triggerType: "schedule",
    } as never);
    vi.mocked(prisma.automationTask.findFirst).mockResolvedValue({
      id: 88,
      userId: UID,
    } as never);
    const run = runsUntilSettle();
    vi.mocked(executeGraphRun).mockImplementation(run.run);
    const repo = new GraphRepository();
    await repo.resumeRun(78, UID, true);
    // 收尾竞态免疫面：任务 inflight 占位在座（tick 的 inflight.has 守卫
    // 覆盖恢复 run 全生命周期，含 run 行翻终态→advanceTask 推相位的
    // 非原子窗口）；回包时执行还没收尾，两张表都还占着
    expect(inflight.has(88)).toBe(true);
    expect(graphTestInflight.has(5)).toBe(true);
    // executeGraphRun settle（settle 放行）后 .finally 释放两表——
    // 生命周期与 scheduler launch 同构，异常路径无泄漏
    run.settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inflight.has(88)).toBe(false);
    expect(graphTestInflight.has(5)).toBe(false);
  });

  it("NF-10：task=null（manual 起源/试运行/任务缺席）→ 不占任务 inflight", async () => {
    const repo = new GraphRepository();
    await repo.resumeRun(78, UID, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inflight.size).toBe(0);
  });

  it("NF-10：任务在途（inflight 已占）→ TASK_ALREADY_RUNNING 拒绝且不发射不占图互斥", async () => {
    vi.mocked(prisma.automationRun.findUnique).mockResolvedValue({
      ...interruptedRun,
      taskId: 88,
      triggerType: "schedule",
    } as never);
    vi.mocked(prisma.automationTask.findFirst).mockResolvedValue({
      id: 88,
      userId: UID,
    } as never);
    inflight.set(88, new AbortController());
    const repo = new GraphRepository();
    await expect(repo.resumeRun(78, UID, true)).rejects.toThrowError(
      "TASK_ALREADY_RUNNING",
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
    // 拒绝路径不占图互斥（graphTestInflight 未被触碰）
    expect(graphTestInflight.has(5)).toBe(false);
  });

  it("续跑通道回新运行的 id——运行行创建后才回包（工作流列表第 3 批）", async () => {
    vi.mocked(executeGraphRun).mockImplementation(async (params) => {
      params.onRunId?.(91);
      return "success";
    });
    new GraphRepository();
    const handler = channelHandlers.get("orchestration:resumeRun")!;
    await expect(handler({}, UID, 78, true)).resolves.toEqual({ runId: 91 });
  });

  it("创建运行行之前就出错：续跑通道拒绝，互斥占位随后释放", async () => {
    vi.mocked(executeGraphRun).mockImplementationOnce(async () => {
      throw new Error("建不了运行行");
    });
    const repo = new GraphRepository();
    await expect(repo.resumeRun(78, UID, true)).rejects.toThrow("建不了运行行");
    await vi.waitFor(() => expect(graphTestInflight.has(5)).toBe(false));
  });
});

describe("图变更广播的发送点（工作流列表第 1 批）", () => {
  it("试运行的发射口收尾后不再自己广播（运行行的创建 / 收尾由装配层广播）", async () => {
    const send = vi.fn();
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
      { webContents: { send } },
    ] as never);
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(executeGraphRun).mockImplementation(runsOk);
    const repo = new GraphRepository();
    await repo.runTest(5, {}, 9, UID);
    // 发射口是 fire-and-forget：等它的收尾链跑完
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("listGraphs 带最近运行（工作流列表第 1 批）", () => {
  it("每行挂上最近一次运行；没有运行记录的图不带 lastRun 这个键", async () => {
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([
      graphRow,
      { ...graphRow, id: 6 },
    ] as never);
    vi.mocked(prisma.automationRun.groupBy).mockResolvedValue([
      { graphId: 5, _max: { startedAt: new Date("2026-12-25T08:00:00.000Z") } },
    ] as never);
    vi.mocked(prisma.automationRun.findMany).mockResolvedValue([
      {
        id: 30,
        graphId: 5,
        status: "failed",
        startedAt: new Date("2026-12-25T08:00:00.000Z"),
        durationMs: 12,
        error: "node:collect x: y",
        degraded: false,
      },
    ] as never);
    // 这个文件的 mock 历史跨用例累积（先例：断言次数前先 mockClear）
    vi.mocked(prisma.automationRun.groupBy).mockClear();
    vi.mocked(prisma.automationRun.findMany).mockClear();
    const rows = await new GraphRepository().listGraphs(UID);
    expect(rows.map((row) => row.id)).toEqual([5, 6]);
    expect(rows[0].lastRun).toEqual({
      id: 30,
      status: "failed",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 12,
      error: "node:collect x: y",
      degraded: false,
    });
    expect("lastRun" in rows[1]).toBe(false);
    expect(prisma.automationRun.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.automationRun.findMany).toHaveBeenCalledTimes(1);
  });
});

describe("runTest 返回运行 id（工作流列表第 2 批）", () => {
  function mockOwnedGraph() {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
  }

  afterEach(() => graphTestInflight.clear());

  it("运行行创建后兑现：runTest 返回执行核回调的那个 runId", async () => {
    mockOwnedGraph();
    vi.mocked(executeGraphRun).mockImplementationOnce(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    const repo = new GraphRepository();
    await expect(repo.runTest(5, {}, 9, UID)).resolves.toBe(42);
  });

  it("运行行创建之前失败：runTest 以那个原因拒绝，在途表清掉", async () => {
    mockOwnedGraph();
    const boom = new Error("db locked");
    vi.mocked(executeGraphRun).mockImplementationOnce(async () => {
      throw boom;
    });
    const repo = new GraphRepository();
    await expect(repo.runTest(5, {}, 9, UID)).rejects.toBe(boom);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(graphTestInflight.has(5)).toBe(false);
  });

  it("通道 orchestration:runTest 的处理器返回 { runId }", async () => {
    mockOwnedGraph();
    vi.mocked(executeGraphRun).mockImplementationOnce(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    new GraphRepository();
    const handler = channelHandlers.get("orchestration:runTest");
    if (!handler) {
      throw new Error("orchestration:runTest 没有登记处理器");
    }
    await expect(handler({}, UID, 5, {}, 9)).resolves.toEqual({ runId: 42 });
  });
});

describe("输入记忆的通道接线（工作流列表第 3 批）", () => {
  const UPDATE_SQL =
    "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = ? AND userId = ?";

  beforeEach(() => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    // runTest 自查工作空间归属——本组自备这一行，不靠前面用例留下的替身实现
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
  });
  afterEach(() => graphTestInflight.clear());

  it("试运行受理后先记上次输入、再回包；回包里带运行 id", async () => {
    vi.mocked(executeGraphRun).mockImplementation(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    new GraphRepository();
    const handler = channelHandlers.get("orchestration:runTest")!;
    await expect(handler({}, UID, 5, { q: "你好" }, 9)).resolves.toEqual({
      runId: 42,
    });
    // 回包时上次输入已经记下（渲染层收到回包后重取输入记忆，取到的就是这次的输入）
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      UPDATE_SQL,
      JSON.stringify({
        lastInput: { inputs: { q: "你好" }, workspaceId: 9 },
        presets: [],
      }),
      5,
      UID,
    );
  });

  it("两个预设通道登记在案：读回当前值", async () => {
    new GraphRepository();
    const get = channelHandlers.get("orchestration:runPresetsGet")!;
    await expect(get({}, UID, 5)).resolves.toEqual({
      lastInput: null,
      presets: [],
    });
    expect(channelHandlers.get("orchestration:runPresetsSave")).toBeDefined();
  });
});

describe("试运行收尾发布 taskFinished（launchTestRun 的 then 段）", () => {
  function mockOwnedGraph() {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
  }

  beforeEach(() => {
    mockOwnedGraph();
    // 这个文件的替身历史跨用例累积：发布面的「没被调过」要先清
    vi.mocked(publishAutomationEvent).mockClear();
  });
  afterEach(() => graphTestInflight.clear());

  it("试运行成功收尾：发布 taskFinished（targetType graph、outcome success）", async () => {
    vi.mocked(executeGraphRun).mockImplementationOnce(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    const repo = new GraphRepository();
    await expect(repo.runTest(5, {}, 9, UID)).resolves.toBe(42);
    // 发射口是 fire-and-forget：等它的收尾链跑完（then 段发布、finally 段放互斥）
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(publishAutomationEvent).toHaveBeenCalledTimes(1);
    expect(publishAutomationEvent).toHaveBeenCalledWith({
      source: "taskFinished",
      targetType: "graph",
      targetId: 5,
      outcome: "success",
    });
  });

  it("试运行挂起（interrupted）：不发 taskFinished", async () => {
    vi.mocked(executeGraphRun).mockImplementationOnce(async (params) => {
      params.onRunId?.(43);
      return "interrupted";
    });
    const repo = new GraphRepository();
    await expect(repo.runTest(5, {}, 9, UID)).resolves.toBe(43);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 收尾链确实跑完了（finally 段已放互斥占位）——「没发」不是因为还没轮到 then 段
    expect(graphTestInflight.has(5)).toBe(false);
    expect(publishAutomationEvent).not.toHaveBeenCalled();
  });
});
