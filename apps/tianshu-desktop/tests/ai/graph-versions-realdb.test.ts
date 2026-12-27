/**
 * 迁移 v22 的版本表经模型面写读（真库）：钉住「生成的 Prisma 客户端已随 schema 重新
 * 生成」——替身测试与迁移重放都看不到「客户端不认识新表」这种漏。另钉唯一索引
 * (graphId, version) 在库上挡重复编号。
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
