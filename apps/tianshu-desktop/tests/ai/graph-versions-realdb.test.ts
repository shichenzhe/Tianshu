/**
 * 迁移 v22 的版本表经模型面写读（真库）：钉住「生成的 Prisma 客户端已随 schema 重新
 * 生成」——替身测试与迁移重放都看不到「客户端不认识新表」这种漏。另钉唯一索引
 * (graphId, version) 在库上挡重复编号。
 * 下半部分是 recordGraphVersion 在真库上的行为（工作流版本历史批，设计 §5.2）：
 * 编号从 1 连续递增、留最近 50 版、并发两次记版本不产生重复编号。
 * 末段是三个通道走真仓库（终审 A-M4）：列表的次序与摘要、恢复经仓库的 updateGraph
 * 写回的就是那一版（版本行与图行逐字节相同）、删图连带删版本行。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 失败即停闸（早于一切 import 的副作用）：数据根由 tests/setup.ts 指到临时目录——
// 环境变量缺席时路径解析会落到真实的 ~/.tianshu
const dataRoot = vi.hoisted(() => {
  const root = process.env.TIANSHU_DATA_ROOT;
  if (!root) {
    throw new Error(
      "真库测试要求 TIANSHU_DATA_ROOT 指向临时数据根（tests/setup.ts 负责）",
    );
  }
  return root;
});

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `${dataRoot}/electron-user-data`),
    getAppPath: vi.fn(() => `${dataRoot}/electron-app`),
    isPackaged: false,
    getName: vi.fn(() => "tianshu"),
    getVersion: vi.fn(() => "0.0.0-test"),
    on: vi.fn(),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// 真仓库（graph.repo.ts）的构造函数把工具与通道登记进真模块（registerTools、
// handleUser → 上面替身的 ipcMain.handle）；它的重依赖链（graph-executor：LangChain、
// chat.service；automation-event-bus：automation-runner）与外置产物清理
// （checkpoint-store：原生 better-sqlite3）整体替身，同 graph-repo.test.ts
vi.mock("../../electron/domains/ai/orchestration/graph-executor", () => ({
  executeGraphRun: vi.fn(),
  runGraphToResult: vi.fn(),
  polishNodePrompt: vi.fn(),
}));
vi.mock("../../electron/domains/ai/orchestration/checkpoint-store", () => ({
  purgeRunExternals: vi.fn(),
}));
vi.mock("../../electron/domains/ai/automation/automation-event-bus", () => ({
  publishAutomationEvent: vi.fn(),
}));

import prisma from "../../electron/commons/prisma-client";
import { Constants } from "../../electron/Constants";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import {
  listGraphVersions,
  recordGraphVersion,
  rollbackGraphVersion,
  type GraphUpdater,
} from "../../electron/domains/ai/orchestration/graph-versions";
import GraphRepository from "../../electron/domains/ai/orchestration/graph.repo";

beforeAll(async () => {
  await runMigrations(Constants.DATABASE_VERSION);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("v22 的版本表（真库）", () => {
  it("版本行经模型面写读；唯一索引 (graphId, version) 挡重复编号", async () => {
    const graph = await prisma.graphDefinition.create({
      data: { name: "甲", graphJson: "{}", userId: 3 },
    });
    const row = await prisma.graphDefinitionVersion.create({
      data: {
        userId: 3,
        graphId: graph.id,
        version: 1,
        source: "human",
        name: "甲",
        graphJson: "{}",
      },
    });
    expect(row).toMatchObject({
      graphId: graph.id,
      version: 1,
      source: "human",
      description: null,
    });
    await expect(
      prisma.graphDefinitionVersion.create({
        data: {
          userId: 3,
          graphId: graph.id,
          version: 1,
          source: "human",
          name: "乙",
          graphJson: "{}",
        },
      }),
    ).rejects.toThrow();
  });
});

describe("recordGraphVersion（真库）", () => {
  /** 建一行图（不记版本——记版本由用例自己调） */
  async function createGraph(name: string) {
    return prisma.graphDefinition.create({
      data: { name, graphJson: "{}", userId: 3 },
    });
  }

  /** 改个名（图当前这一行与最新一版不同，记版本才会落新的一行） */
  async function rename(graphId: number, name: string) {
    await prisma.graphDefinition.update({
      where: { id: graphId },
      data: { name },
    });
  }

  /** 这个图的全部版本行，编号升序 */
  async function versionsOf(graphId: number) {
    return prisma.graphDefinitionVersion.findMany({
      where: { graphId },
      orderBy: { version: "asc" },
    });
  }

  it("编号从 1 连续递增；内容没变不记；唯一索引 (graphId, version) 在库上", async () => {
    const graph = await createGraph("甲");
    await rename(graph.id, "乙");
    await recordGraphVersion(graph.id, 3, "human");
    await rename(graph.id, "丙");
    await recordGraphVersion(graph.id, 3, "tool");
    // 内容没变：来源不同也不记
    await recordGraphVersion(graph.id, 3, "human");

    const rows = await versionsOf(graph.id);
    expect(rows.map((row) => row.version)).toEqual([1, 2]);
    expect(rows.map((row) => row.name)).toEqual(["乙", "丙"]);
    expect(rows.map((row) => row.source)).toEqual(["human", "tool"]);
    expect(rows.map((row) => row.graphJson)).toEqual(["{}", "{}"]);

    // 唯一索引在库上：同一图同一编号再写一行被挡
    await expect(
      prisma.graphDefinitionVersion.create({
        data: {
          userId: 3,
          graphId: graph.id,
          version: 2,
          source: "human",
          name: "丙",
          graphJson: "{}",
        },
      }),
    ).rejects.toThrow();
  });

  it("留最近 50 版：改名 52 次各记一版，剩 50 行、最小版本号是 3", async () => {
    const graph = await createGraph("图 0");
    for (let i = 1; i <= 52; i += 1) {
      await rename(graph.id, `图 ${i}`);
      await recordGraphVersion(graph.id, 3, "human");
    }
    const rows = await versionsOf(graph.id);
    expect(rows).toHaveLength(50);
    expect(rows[0].version).toBe(3);
    expect(rows[rows.length - 1].version).toBe(52);
  });

  it("并发两次记版本：不抛，库里的版本号不重复", async () => {
    const graph = await createGraph("并发");
    await recordGraphVersion(graph.id, 3, "human");
    // 图已改、最新一版还是旧内容：两次记版本都会想落新的一行
    await rename(graph.id, "并发（改）");
    await Promise.all([
      recordGraphVersion(graph.id, 3, "human"),
      recordGraphVersion(graph.id, 3, "tool"),
    ]);

    // Log.warn 可能被调也可能没有（落在哪一行取决于两次读最新版谁先谁后），不断言它
    const nums = (await versionsOf(graph.id)).map((row) => row.version);
    expect(new Set(nums).size).toBe(nums.length);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
  });
});

describe("列表、恢复与删图级联走真仓库（真库）", () => {
  // 构造函数只登记工具与通道、不碰库；私有的写入口（TS 的 private 只在类型面）绑回
  // 实例后交给恢复——与仓库构造函数交给 graph-versions.ts 的是同一个方法
  const repo = new GraphRepository();
  const updateGraph = (
    repo as unknown as { updateGraph: GraphUpdater }
  ).updateGraph.bind(repo);

  /** 链式图：开始 → nodeIds 依次 → END（节点的名字与 id 同名） */
  function chainGraph(nodeIds: string[]): string {
    const nodes = [
      { id: "start", name: "开始", kind: "start", variables: [] },
      ...nodeIds.map((id) => ({
        id,
        name: id,
        kind: "llm",
        modelId: 3,
        prompt: `提示词 ${id}`,
        tools: false,
        outputMode: "text",
      })),
    ];
    const ids = ["start", ...nodeIds, "END"];
    const edges = ids.slice(1).map((to, i) => ({ from: ids[i], to }));
    return JSON.stringify({ version: 1, inputSchema: {}, nodes, edges });
  }

  it("记三版 → 列表新的在前、带摘要；恢复写回的就是那一版（版本行与图行逐字节相同）；删图后版本行全没了", async () => {
    // 仓库的每次写入各记一版：建图记第 1 版（开始 → draft）、加一个节点记第 2 版
    // （开始 → draft → review）、改名记第 3 版
    const v1 = await repo["createGraph"](
      { name: "日报", graphJson: chainGraph(["draft"]) },
      3,
    );
    const graphId = v1.id;
    const twoNodes = chainGraph(["draft", "review"]);
    const v2 = await updateGraph(
      graphId,
      { name: "日报", graphJson: twoNodes, version: v1.version },
      3,
      "human",
    );
    const v3 = await updateGraph(
      graphId,
      { name: "周报", graphJson: twoNodes, version: v2.version },
      3,
      "human",
    );

    // 列表新的在前；第 1 版没有摘要（节点数取自快照，开始节点算在内），第 2 版多一个
    // 节点（连线加两条、删一条），第 3 版只改名
    const items = await listGraphVersions(graphId, 3);
    expect(items.map((item) => [item.version, item.source, item.name])).toEqual(
      [
        [3, "human", "周报"],
        [2, "human", "日报"],
        [1, "human", "日报"],
      ],
    );
    expect(items[2].nodeCount).toBe(2);
    expect(items[2].summary).toBeNull();
    expect(items[1].summary).toEqual({
      nodesAdded: 1,
      nodesRemoved: 0,
      nodesChanged: 0,
      edgesAdded: 2,
      edgesRemoved: 1,
      edgesChanged: 0,
      graphChanged: false,
    });
    expect(items[0].summary).toEqual({
      nodesAdded: 0,
      nodesRemoved: 0,
      nodesChanged: 0,
      edgesAdded: 0,
      edgesRemoved: 0,
      edgesChanged: 0,
      graphChanged: true,
    });

    // 恢复到第 1 版：经仓库的 updateGraph 带乐观锁版本号落库，并记第 4 版（来源 rollback）
    const restored = await rollbackGraphVersion(
      graphId,
      items[2].id,
      v3.version,
      3,
      updateGraph,
    );
    const rows = await prisma.graphDefinitionVersion.findMany({
      where: { graphId },
      orderBy: { version: "asc" },
    });
    expect(rows.map((row) => [row.version, row.source])).toEqual([
      [1, "human"],
      [2, "human"],
      [3, "human"],
      [4, "rollback"],
    ]);
    // 新版本行的 graphJson 与目标版本逐字节相同；图行也变成那份（名称一并回去）
    expect(rows[3].graphJson).toBe(rows[0].graphJson);
    expect(rows[3].name).toBe("日报");
    expect(restored.graphJson).toBe(rows[0].graphJson);
    const graphRow = await prisma.graphDefinition.findUniqueOrThrow({
      where: { id: graphId },
    });
    expect(graphRow.graphJson).toBe(rows[0].graphJson);
    expect(graphRow.name).toBe("日报");
    expect(graphRow.version).toBe(v3.version + 1);

    // 删图：版本行在 deleteGraph 的事务里连带删光
    await repo["deleteGraph"](graphId, 3);
    expect(
      await prisma.graphDefinitionVersion.count({ where: { graphId } }),
    ).toBe(0);
    expect(await prisma.graphDefinition.count({ where: { id: graphId } })).toBe(
      0,
    );
  });
});
