/**
 * AR-T2 S1（spec 2026-12-05-audit-remediation §2）：迁移注册表结构不变量。
 * 真库重放形态（ensure-mcp-columns.test.ts 先例）：临时 TIANSHU_DATA_ROOT
 * 压过全局隔离根 + electron mock（registry→SqlFileExecutor→prisma-client
 * 的 import 链有顶层连库副作用，须前置定值）。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(os.tmpdir(), `tianshu-mig-registry-${process.pid}`);
process.env.TIANSHU_DATA_ROOT = dataRoot;

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => dataRoot),
    getAppPath: vi.fn(() => dataRoot),
    isPackaged: true,
  },
}));

vi.mock("../../electron/commons/sqlite-stmt-cache", () => ({}));
vi.mock("@prisma/adapter-better-sqlite3", () => ({
  PrismaBetterSqlite3: class MockPrismaBetterSqlite3 {
    constructor(public url: string) {}
  },
}));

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

const { MIGRATIONS } =
  await import("../../electron/infrastructure/migrations/registry");
import { Constants } from "../../electron/Constants";

/** beforeAll 开的那个真库句柄；describe 被 skipIf 跳过时保持 null */
let openedDb: import("better-sqlite3").Database | null = null;

describe.skipIf(!Database)("AR-T2 迁移注册表结构不变量", () => {
  beforeAll(async () => {
    const dbFile = path.join(dataRoot, "app", "database", "local.db");
    await fs.mkdir(path.dirname(dbFile), { recursive: true });
    realDb.current = new Database(dbFile);
    openedDb = realDb.current;
  });

  it("版本号从 1 起严格连续递增、无空洞无重复", () => {
    expect(MIGRATIONS.map((m) => m.version)).toEqual(
      MIGRATIONS.map((_, i) => i + 1),
    );
  });

  it("注册表终版 == Constants.DATABASE_VERSION（联动契约——AR-T2 自 migration-replay.test.ts 迁入：只改 Constants 不扩 registry 即显式失败）", () => {
    expect(MIGRATIONS[MIGRATIONS.length - 1]!.version).toBe(
      Constants.DATABASE_VERSION,
    );
  });

  it("id 唯一且非空、up 均为函数", () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of MIGRATIONS) {
      expect(m.id).toBeTruthy();
      expect(typeof m.up).toBe("function");
    }
  });

  it("v1 快照步骤可执行（script 目录源码态解析 + 建库表落地）", async () => {
    await MIGRATIONS[0]!.up();
    const tables = realDb.current
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('session','option','db_version','testCase')",
      )
      .all()
      .map((r) => (r as { name: string }).name)
      .sort();
    // 边界钉死：v1 只建业务基表——db_version 归 runner 的 initTable、
    // testCase 归 v2（步骤职责边界即回归护栏）
    expect(tables).toEqual(["option", "session"]);
  });
});

// 本文件的 dataRoot 压过了全局 setup 的隔离根，而 setup 的 afterAll 只删它自己
// 那一个——这里不删，每跑一轮就漏一个目录。删之前先关真库句柄：Windows 上
// SQLite 打开的文件不许删（EBUSY），不关的话 rm 整个目录被拒、目录照漏。挂在
// describe 外：describe 被 skipIf 跳过时数据根仍由 import 链的 ensureTianshuData
// 建了出来，一样要删
afterAll(async () => {
  openedDb?.close();
  // 删不掉只是多留一个临时目录，不该让测试文件报红
  await fs
    .rm(dataRoot, { recursive: true, force: true })
    .catch(() => undefined);
});
