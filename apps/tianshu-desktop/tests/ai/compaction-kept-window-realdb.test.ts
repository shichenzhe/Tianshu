/**
 * 迁移 v25 的两列经模型面写读（真库）：钉住「生成的 Prisma 客户端已随 schema 重新
 * 生成」——替身测试与迁移重放都看不到「客户端不认识新列」这种漏；另跑一次模型
 * 历史读取范围的 OR 查询（压缩点之后 ∪ 保留窗口）——替身测试只验过手写的
 * Prisma 语义模拟器。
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

describe("v25 的两列（真库）", () => {
  it("v25：session 的两列经模型面写读，缺省为 null", async () => {
    const created = await prisma.session.create({ data: { workspaceId: 1 } });
    expect(created).toMatchObject({
      compactedKeptFromId: null,
      compactedKeptToId: null,
    });
    const updated = await prisma.session.update({
      where: { id: created.id },
      data: { compactedKeptFromId: 3, compactedKeptToId: 6 },
    });
    expect(updated).toMatchObject({
      compactedKeptFromId: 3,
      compactedKeptToId: 6,
    });
  });

  it("两列在库上", async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM pragma_table_info('session')",
    );
    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(["compactedKeptFromId", "compactedKeptToId"]),
    );
  });
});

/** 一行消息（单 text 块「行<id>」）：读取范围用例按 id 钉命中面 */
const chatRow = (id: number, sessionId: number) => ({
  id,
  sessionId,
  role: "user",
  blocks: JSON.stringify([{ type: "text", text: `行${id}` }]),
});

/** 读取范围的夹具：本会话占行 1–8 里除 3、7 之外的位置，另一个会话的行落在
 *  3、7——都在查询范围内，必须被顶层的 sessionId 过滤掉。行 id 显式指定（自增
 *  列允许指定值），按会话 id 取一段互不重叠的区间；交回 id 基址 */
const seedRange = async (session: { id: number }, other: { id: number }) => {
  const base = session.id * 100;
  await prisma.message.createMany({
    data: [1, 2, 4, 5, 6, 8].map((n) => chatRow(base + n, session.id)),
  });
  await prisma.message.createMany({
    data: [3, 7].map((n) => chatRow(base + n, other.id)),
  });
  return base;
};

describe("模型历史的读取范围（真库）", () => {
  it("压缩点之后 ∪ 保留窗口：与装配同形的 OR 查询恰好命中窗口内的行与压缩点之后的行", async () => {
    const session = await prisma.session.create({ data: { workspaceId: 1 } });
    const other = await prisma.session.create({ data: { workspaceId: 1 } });
    const base = await seedRange(session, other);
    // 压缩点 6、保留窗口 (2, 4]
    await prisma.session.update({
      where: { id: session.id },
      data: {
        summary: "摘要",
        compactedUpToId: base + 6,
        compactedKeptFromId: base + 2,
        compactedKeptToId: base + 4,
      },
    });
    // 与装配同形的 where（chat-context-assembly 的 modelHistoryWhere：压缩点之后
    // ∪ 保留窗口，两个分支都是 id 区间）
    const where = {
      sessionId: session.id,
      OR: [{ id: { gt: base + 6 } }, { id: { gt: base + 2, lte: base + 4 } }],
    };
    const found = await prisma.message.findMany({
      where,
      orderBy: { id: "asc" },
      select: { id: true },
    });
    // 窗口内的行（4；3 是别的会话）+ 压缩点之后的行（8；7 是别的会话）；窗口之前
    // （1、2）与窗口到压缩点之间（5、6）都不在
    expect(found.map((row) => row.id)).toEqual([base + 4, base + 8]);
  });
});
