/**
 * C2 批 Task 1：llmCallEvent/toolCallEvent 图三关联键（graphRunId/
 * graphNodeId/nodeRound）幂等补列回归（B4 批缓存两列真库重放同款形态）。
 * v1 快照不加列（指纹变化会触发旧库 drop 重建），旧库列缺席由
 * ensureMonitorTables 启动补齐——本测试预建旧结构复现升级现场：C2 之前
 * 两事件表 DDL（llm 含缓存两列/meta、tool 无关联键）→ 建表语句幂等跑
 * （CREATE TABLE IF NOT EXISTS 不补列）→ pragma 补列 → 幂等二跑。
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// 数据根直控（压过 tests/setup.ts 全局隔离根）：须在 prisma-client 顶层
// 副作用（连库路径计算）之前定值
const dataRoot = path.join(
  os.tmpdir(),
  `tianshu-monitor-graph-keys-${process.pid}`,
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

// better-sqlite3 探测（ensure-monitor-cache-columns.test.ts 先例）：动态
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
  await import("../../electron/commons/prisma-client");

const dbFile = path.join(dataRoot, "app", "database", "local.db");

/** C2 之前的 llmCallEvent 建表 SQL（升级现场：含缓存两列/meta、无图三键） */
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
    cacheReadTokens INTEGER,
    cacheCreationTokens INTEGER,
    durationMs INTEGER,
    meta TEXT,
    createdAt DATETIME NOT NULL
  )
`;

/** C2 之前的 toolCallEvent 建表 SQL（升级现场：无图三键） */
const LEGACY_TOOL_CALL_EVENT_DDL = `
  CREATE TABLE toolCallEvent (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    userId INTEGER,
    scene TEXT NOT NULL,
    toolName TEXT NOT NULL,
    state TEXT NOT NULL,
    durationMs INTEGER,
    sessionId INTEGER,
    createdAt DATETIME NOT NULL
  )
`;

const GRAPH_KEY_COLUMNS = ["graphRunId", "graphNodeId", "nodeRound"] as const;

const columnNames = (table: string): string[] =>
  realDb.current
    .prepare(`SELECT name FROM pragma_table_info('${table}')`)
    .all()
    .map((row) => (row as { name: string }).name);

describe.skipIf(!Database)(
  "ensureMonitorTables（图三关联键幂等补列）",
  () => {
    beforeAll(async () => {
      await fs.mkdir(path.dirname(dbFile), { recursive: true });
      realDb.current = new Database(dbFile);
      realDb.current.exec(LEGACY_LLM_CALL_EVENT_DDL);
      realDb.current.exec(LEGACY_TOOL_CALL_EVENT_DDL);
    });

    it("旧库前置自检：两事件表均无图三键列", () => {
      for (const table of ["llmCallEvent", "toolCallEvent"]) {
        const names = columnNames(table);
        for (const col of GRAPH_KEY_COLUMNS) {
          expect(names).not.toContain(col);
        }
      }
    });

    it("补列后两表图三键在场且可写（带键落行含值）", async () => {
      await ensureMonitorTables();
      for (const table of ["llmCallEvent", "toolCallEvent"]) {
        const names = columnNames(table);
        for (const col of GRAPH_KEY_COLUMNS) {
          expect(names).toContain(col);
        }
      }
      realDb.current
        .prepare(
          "INSERT INTO llmCallEvent (scene, inputTokens, outputTokens, graphRunId, graphNodeId, nodeRound, createdAt) VALUES ('graph', 10, 2, 7, 'node-1', 2, CURRENT_TIMESTAMP)",
        )
        .run();
      const llmRow = realDb.current
        .prepare(
          "SELECT graphRunId, graphNodeId, nodeRound FROM llmCallEvent WHERE scene = 'graph'",
        )
        .get() as {
        graphRunId: number;
        graphNodeId: string;
        nodeRound: number;
      };
      expect(llmRow.graphRunId).toBe(7);
      expect(llmRow.graphNodeId).toBe("node-1");
      expect(llmRow.nodeRound).toBe(2);
      realDb.current
        .prepare(
          "INSERT INTO toolCallEvent (scene, toolName, state, graphRunId, graphNodeId, nodeRound, createdAt) VALUES ('graph', 'web_search', 'done', 7, 'node-1', 2, CURRENT_TIMESTAMP)",
        )
        .run();
      const toolRow = realDb.current
        .prepare(
          "SELECT graphRunId, graphNodeId, nodeRound FROM toolCallEvent WHERE scene = 'graph'",
        )
        .get() as {
        graphRunId: number;
        graphNodeId: string;
        nodeRound: number;
      };
      expect(toolRow.graphRunId).toBe(7);
      expect(toolRow.graphNodeId).toBe("node-1");
      expect(toolRow.nodeRound).toBe(2);
    });

    it("缺席三键落行三列 NULL（chat 面现状零变化）", () => {
      realDb.current
        .prepare(
          "INSERT INTO llmCallEvent (scene, inputTokens, outputTokens, createdAt) VALUES ('chat', 100, 5, CURRENT_TIMESTAMP)",
        )
        .run();
      realDb.current
        .prepare(
          "INSERT INTO toolCallEvent (scene, toolName, state, createdAt) VALUES ('chat', 'dispatch', 'done', CURRENT_TIMESTAMP)",
        )
        .run();
      const llmRow = realDb.current
        .prepare(
          "SELECT graphRunId, graphNodeId, nodeRound FROM llmCallEvent WHERE scene = 'chat'",
        )
        .get() as {
        graphRunId: number | null;
        graphNodeId: string | null;
        nodeRound: number | null;
      };
      expect(llmRow.graphRunId).toBeNull();
      expect(llmRow.graphNodeId).toBeNull();
      expect(llmRow.nodeRound).toBeNull();
      const toolRow = realDb.current
        .prepare(
          "SELECT graphRunId, graphNodeId, nodeRound FROM toolCallEvent WHERE scene = 'chat'",
        )
        .get() as {
        graphRunId: number | null;
        graphNodeId: string | null;
        nodeRound: number | null;
      };
      expect(toolRow.graphRunId).toBeNull();
      expect(toolRow.graphNodeId).toBeNull();
      expect(toolRow.nodeRound).toBeNull();
    });

    it("幂等：二跑零异常、结构不变", async () => {
      await ensureMonitorTables();
      const llmBefore = columnNames("llmCallEvent");
      const toolBefore = columnNames("toolCallEvent");
      await expect(ensureMonitorTables()).resolves.toBeUndefined();
      expect(columnNames("llmCallEvent")).toEqual(llmBefore);
      expect(columnNames("toolCallEvent")).toEqual(toolBefore);
    });
  },
);
