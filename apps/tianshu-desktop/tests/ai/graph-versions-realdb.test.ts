/**
 * 迁移 v22 的版本表经模型面写读（真库）：钉住「生成的 Prisma 客户端已随 schema 重新
 * 生成」——替身测试与迁移重放都看不到「客户端不认识新表」这种漏。另钉唯一索引
 * (graphId, version) 在库上挡重复编号。
 * 下半部分是 recordGraphVersion 在真库上的行为（工作流版本历史批，设计 §5.2）：
 * 编号从 1 连续递增、留最近 50 版、并发两次记版本不产生重复编号。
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
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import prisma from "../../electron/commons/prisma-client";
import { Constants } from "../../electron/Constants";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import { recordGraphVersion } from "../../electron/domains/ai/orchestration/graph-versions";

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
