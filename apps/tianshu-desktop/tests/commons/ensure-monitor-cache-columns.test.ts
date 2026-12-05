/**
 * B4 批 Task 5：llmCallEvent 缓存计量两列幂等补列回归（ensureMcpColumns
 * 同款真库重放形态）。v1 快照不加列（指纹变化会触发旧库 drop 重建），
 * 旧库列缺席由 ensureMonitorTables 启动补齐——本测试预建旧结构复现升级
 * 现场：B4 之前 llmCallEvent DDL（含 meta、无 cacheReadTokens/
 * cacheCreationTokens）→ 建表语句幂等跑（CREATE TABLE IF NOT EXISTS
 * 不补列）→ pragma 补列 → 幂等二跑。
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// 数据根直控（压过 tests/setup.ts 全局隔离根）：须在 prisma-client 顶层
// 副作用（连库路径计算）之前定值
const dataRoot = path.join(os.tmpdir(), `tianshu-monitor-cache-${process.pid}`);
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

// better-sqlite3 探测（ensure-run-session-columns.test.ts 先例）：动态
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
const { ensureMonitorTables } =
  await import("../../electron/infrastructure/migrations/steps");

const dbFile = path.join(dataRoot, "app", "database", "local.db");

/** B4 之前的 llmCallEvent 建表 SQL（升级现场：含 meta、无缓存计量两列） */
const LEGACY_LLM_CALL_EVENT_DDL = `
  CREATE TABLE llmCallEvent (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    userId INTEGER,
    scene TEXT NOT NULL,
    modelId INTEGER,
    sessionId INTEGER,
    graphId INTEGER,
    inputTokens INTEGER NOT NULL,
    outputTokens INTEGER NOT NULL,
    durationMs INTEGER,
    meta TEXT,
    createdAt DATETIME NOT NULL
  )
`;

const columnNames = (): string[] =>
  realDb.current
    .prepare("SELECT name FROM pragma_table_info('llmCallEvent')")
    .all()
    .map((row) => (row as { name: string }).name);

describe.skipIf(!Database)(
  "ensureMonitorTables（缓存计量两列幂等补列）",
  () => {
    beforeAll(async () => {
      await fs.mkdir(path.dirname(dbFile), { recursive: true });
      realDb.current = new Database(dbFile);
      realDb.current.exec(LEGACY_LLM_CALL_EVENT_DDL);
    });

    it("旧库前置自检：无 cacheReadTokens/cacheCreationTokens 列", () => {
      const names = columnNames();
      expect(names).not.toContain("cacheReadTokens");
      expect(names).not.toContain("cacheCreationTokens");
    });

    it("补列后缓存两列存在且可写", async () => {
      await ensureMonitorTables();
      const names = columnNames();
      expect(names).toContain("cacheReadTokens");
      expect(names).toContain("cacheCreationTokens");
      realDb.current
        .prepare(
          "INSERT INTO llmCallEvent (scene, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, createdAt) VALUES ('chat', 100, 5, 300, 50, CURRENT_TIMESTAMP)",
        )
        .run();
      const row = realDb.current
        .prepare(
          "SELECT cacheReadTokens, cacheCreationTokens FROM llmCallEvent WHERE scene = 'chat'",
        )
        .get() as { cacheReadTokens: number; cacheCreationTokens: number };
      expect(row.cacheReadTokens).toBe(300);
      expect(row.cacheCreationTokens).toBe(50);
    });

    it("幂等：二跑零异常、结构不变", async () => {
      await ensureMonitorTables();
      const before = columnNames();
      await expect(ensureMonitorTables()).resolves.toBeUndefined();
      expect(columnNames()).toEqual(before);
    });
  },
);
