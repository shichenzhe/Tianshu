/**
 * 审批消费批 Task 1：approvalPending argsDigest 幂等补列回归（C2 批
 * ensure-monitor-graph-keys.test.ts 同款形态）。v1 快照不加列（指纹变化
 * 会触发旧库 drop 重建），旧库列缺席由 ensureApprovalPendingTable 启动
 * 补齐——本测试预建旧结构复现升级现场：A1 批建表 DDL（无 argsDigest）→
 * 旧行先落（升级前挂起跨升级残留）→ 建表语句幂等跑（CREATE TABLE IF NOT
 * EXISTS 不补列）→ pragma 补列 → 旧行摘要 NULL/新行带摘要含值 → 幂等二跑。
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// 数据根直控（压过 tests/setup.ts 全局隔离根）：须在 prisma-client 顶层
// 副作用（连库路径计算）之前定值
const dataRoot = path.join(
  os.tmpdir(),
  `tianshu-approval-args-digest-${process.pid}`,
);
process.env.TIANSHU_DATA_ROOT = dataRoot;

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => dataRoot),
    getAppPath: vi.fn(() => dataRoot),
    isPackaged: true,
  },
}));

// 副作用导入会 require 原生 better-sqlite3，测试环境替换为空模块解除依赖
vi.mock("../../electron/commons/sqlite-stmt-cache", () => ({}));

// adapter 仅被构造不真正连库：raw 语句经下方 mock 转发真库
vi.mock("@prisma/adapter-better-sqlite3", () => ({
  PrismaBetterSqlite3: class MockPrismaBetterSqlite3 {
    constructor(public url: string) {}
  },
}));

// better-sqlite3 探测（ensure-monitor-graph-keys.test.ts 先例）：动态
// import 经 vitest alias 命中 .native-node 的 node-ABI 副本，缺失/坏时跳过
let Database: typeof import("better-sqlite3").default;
try {
  const mod = await import("better-sqlite3");
  Database = ((mod as { default?: unknown }).default ??
    mod) as typeof import("better-sqlite3").default;
  const probe = new Database(":memory:");
  probe.close();
} catch {
  Database = undefined as unknown as typeof import("better-sqlite3").default;
}

// 真库连接：mock PrismaClient 的 raw 面绑定于此
const realDb = vi.hoisted(() => ({
  current: null as unknown as import("better-sqlite3").Database,
}));

vi.mock("../../electron/generated/prisma/client", () => ({
  PrismaClient: class MockPrismaClient {
    $queryRawUnsafe = vi.fn(async (sql: string) =>
      realDb.current.prepare(sql).all(),
    );
    $executeRawUnsafe = vi.fn(async (sql: string) => {
      realDb.current.prepare(sql).run();
      return 0;
    });
  },
}));

// 动态 import（静态会被提升到 env 赋值前触发 prisma-client 顶层连库副作用）
const { ensureApprovalPendingTable } =
  await import("../../electron/infrastructure/migrations/steps");

const dbFile = path.join(dataRoot, "app", "database", "local.db");

/** 审批消费批之前的建表 SQL（升级现场：A1 批 DDL，无 argsDigest 列） */
const LEGACY_APPROVAL_PENDING_DDL = `
  CREATE TABLE approvalPending (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    toolCallId TEXT NOT NULL,
    sessionId INTEGER NOT NULL,
    userId INTEGER,
    toolName TEXT NOT NULL,
    argSummary TEXT NOT NULL,
    messageId INTEGER,
    createdAt DATETIME NOT NULL,
    CONSTRAINT approvalPending_toolCallId_key UNIQUE (toolCallId)
  )
`;

const columnNames = (table: string): string[] =>
  realDb.current
    .prepare(`SELECT name FROM pragma_table_info('${table}')`)
    .all()
    .map((row) => (row as { name: string }).name);

const indexNames = (): string[] =>
  (
    realDb.current
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'approvalPending'",
      )
      .all() as Array<{ name: string }>
  ).map((row) => row.name);

describe.skipIf(!Database)(
  "ensureApprovalPendingTable（argsDigest 幂等补列）",
  () => {
    beforeAll(async () => {
      await fs.mkdir(path.dirname(dbFile), { recursive: true });
      realDb.current = new Database(dbFile);
      realDb.current.exec(LEGACY_APPROVAL_PENDING_DDL);
    });

    it("旧库前置自检：argsDigest 列缺席", () => {
      expect(columnNames("approvalPending")).not.toContain("argsDigest");
    });

    it("旧行先落（升级前挂起跨升级残留），补列后旧行摘要 NULL", async () => {
      realDb.current
        .prepare(
          "INSERT INTO approvalPending (toolCallId, sessionId, toolName, argSummary, createdAt) VALUES ('tc-legacy', 1, 'bash', 'bash → ls', CURRENT_TIMESTAMP)",
        )
        .run();
      await ensureApprovalPendingTable();
      expect(columnNames("approvalPending")).toContain("argsDigest");
      const row = realDb.current
        .prepare(
          "SELECT argsDigest FROM approvalPending WHERE toolCallId = 'tc-legacy'",
        )
        .get() as { argsDigest: string | null };
      expect(row.argsDigest).toBeNull();
    });

    it("补列后新行带摘要可写可读 + sessionId 复合索引在场", async () => {
      await ensureApprovalPendingTable();
      expect(columnNames("approvalPending")).toContain("argsDigest");
      expect(indexNames()).toContain(
        "approvalPending_sessionId_toolName_argsDigest_idx",
      );
      realDb.current
        .prepare(
          "INSERT INTO approvalPending (toolCallId, sessionId, toolName, argSummary, argsDigest, createdAt) VALUES ('tc-new', 2, 'bash', 'bash → ls', 'a3b28e181957b9ec', CURRENT_TIMESTAMP)",
        )
        .run();
      const row = realDb.current
        .prepare(
          "SELECT argsDigest FROM approvalPending WHERE toolCallId = 'tc-new'",
        )
        .get() as { argsDigest: string };
      expect(row.argsDigest).toBe("a3b28e181957b9ec");
    });

    it("sessionId 单列索引收编（审批消费批 T2 强制输入）：存量库 DROP、不存在时不炸", async () => {
      // 模拟 T1 后 T2 前存量库：单列索引在场（T1 既有 ensure 行为）
      realDb.current
        .prepare(
          "CREATE INDEX IF NOT EXISTS approvalPending_sessionId_idx ON approvalPending (sessionId)",
        )
        .run();
      expect(indexNames()).toContain("approvalPending_sessionId_idx");
      await ensureApprovalPendingTable();
      // 最左前缀被复合覆盖——单列收编拆除、复合保留
      expect(indexNames()).not.toContain("approvalPending_sessionId_idx");
      expect(indexNames()).toContain(
        "approvalPending_sessionId_toolName_argsDigest_idx",
      );
      // 索引已不在场时再跑不炸（IF EXISTS 幂等）
      await expect(ensureApprovalPendingTable()).resolves.toBeUndefined();
      expect(indexNames()).not.toContain("approvalPending_sessionId_idx");
    });

    it("幂等：二跑零异常、结构不变", async () => {
      await ensureApprovalPendingTable();
      const columnsBefore = columnNames("approvalPending");
      const indexesBefore = indexNames();
      await expect(ensureApprovalPendingTable()).resolves.toBeUndefined();
      expect(columnNames("approvalPending")).toEqual(columnsBefore);
      expect(indexNames()).toEqual(indexesBefore);
    });
  },
);
