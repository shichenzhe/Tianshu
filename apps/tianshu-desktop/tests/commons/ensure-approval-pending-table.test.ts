/**
 * 审批挂起表（A1 批 Task 5，消息级重建折中）：ensureApprovalPendingTable
 * 启动幂等建表 + 会话索引 + toolCallId 唯一约束（不走 v1 快照，monitor 先例
 * ——指纹变化会触发旧库 drop 重建）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  dialog: { showSaveDialog: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

// 副作用导入会 require 原生 better-sqlite3，测试环境替换为空模块解除依赖
vi.mock("../../electron/commons/sqlite-stmt-cache", () => ({}));

// adapter 仅被构造不真正连库：库操作全部落在下方 mock 的 PrismaClient 上
vi.mock("@prisma/adapter-better-sqlite3", () => ({
  PrismaBetterSqlite3: class MockPrismaBetterSqlite3 {
    constructor(public url: string) {}
  },
}));

const executeRawCalls = vi.hoisted(() => [] as unknown[]);

vi.mock("../../electron/generated/prisma/client", () => ({
  PrismaClient: class MockPrismaClient {
    $queryRawUnsafe = vi.fn(async () => []);
    $executeRawUnsafe = vi.fn(async (sql: string) => {
      executeRawCalls.push(sql);
      return 0;
    });
  },
}));

beforeEach(() => {
  executeRawCalls.length = 0;
});

describe("ensureApprovalPendingTable", () => {
  it("建表 + 会话索引 + toolCallId 唯一约束，全部幂等 IF NOT EXISTS", async () => {
    const { ensureApprovalPendingTable } =
      await import("../../electron/infrastructure/migrations/steps");
    await ensureApprovalPendingTable();
    const sqls = executeRawCalls.map((s: unknown) => String(s));
    const createTable = sqls.filter((s) =>
      s.includes("CREATE TABLE IF NOT EXISTS approvalPending"),
    );
    expect(createTable).toHaveLength(1);
    // 列齐备（brief 契约：toolCallId/sessionId/userId/toolName/argSummary/
    // createdAt/messageId）
    expect(createTable[0]).toContain("toolCallId TEXT NOT NULL");
    expect(createTable[0]).toContain("sessionId INTEGER NOT NULL");
    expect(createTable[0]).toContain("userId INTEGER");
    expect(createTable[0]).toContain("toolName TEXT NOT NULL");
    expect(createTable[0]).toContain("argSummary TEXT NOT NULL");
    expect(createTable[0]).toContain("messageId INTEGER");
    expect(createTable[0]).toContain("createdAt DATETIME NOT NULL");
    expect(createTable[0]).toContain("UNIQUE (toolCallId)");
    // 会话维度索引（审批消费批 T2 强制输入收编）：单列最左前缀被复合覆盖
    // ——ensure 改发复合 CREATE + 单列 DROP IF EXISTS（幂等容不在场）
    expect(
      sqls.filter((s) =>
        s.includes(
          "CREATE INDEX IF NOT EXISTS approvalPending_sessionId_toolName_argsDigest_idx ON approvalPending (sessionId, toolName, argsDigest)",
        ),
      ),
    ).toHaveLength(1);
    expect(
      sqls.filter((s) =>
        s.includes("DROP INDEX IF EXISTS approvalPending_sessionId_idx"),
      ),
    ).toHaveLength(1);
    expect(
      sqls.filter((s) =>
        s.includes("CREATE INDEX IF NOT EXISTS approvalPending_sessionId_idx"),
      ),
    ).toHaveLength(0);
  });
});
