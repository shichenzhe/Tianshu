/**
 * AR-T2 S1（spec 2026-12-05-audit-remediation §2）：迁移 runner 真库重放
 * ——全新库全量 / 幂等重跑零步骤 / 失败中止落账断点续跑。mock 形态沿
 * migration-registry.test.ts（PrismaClient raw 面 + db_version 模型面
 * 绑定真库——db_version 表由 runner 的 initTable 落，与 v1 快照职责
 * 分界一致）。
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(os.tmpdir(), `tianshu-mig-runner-${process.pid}`);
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
    db_version = {
      findFirst: vi.fn(async () => {
        const rows = realDb.current
          .prepare("SELECT version FROM db_version ORDER BY id DESC LIMIT 1")
          .all() as Array<{ version: number }>;
        return rows.length ? rows[0] : null;
      }),
      create: vi.fn(async ({ data }: { data: { version: number } }) => {
        realDb.current
          .prepare("INSERT INTO db_version (version) VALUES (?)")
          .run(data.version);
        return data;
      }),
    };
  },
}));

const { runMigrations } = await import(
  "../../electron/infrastructure/migrations/runner"
);
const { MIGRATIONS } = await import(
  "../../electron/infrastructure/migrations/registry"
);
import type { Migration } from "../../electron/infrastructure/migrations/registry";

const FINAL = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/** 可真跑注册表：v16（cleanupGraphRunSessions）走 prisma 模型面（本 mock
 *  仅 raw 面 + db_version），以同 id no-op 替身——其语义由
 *  tests/commons/cleanup-graph-run-sessions.test.ts 专属分守；其余步骤
 *  （raw SQL 的 ensure 收编面）全部真跑。 */
const RUNNABLE: readonly Migration[] = MIGRATIONS.map((m) =>
  m.version === 16
    ? {
        ...m,
        up: async () => {
          /* stub：模型面步骤，见上注 */
        },
      }
    : m,
);

const tableExists = (name: string): boolean =>
  (
    realDb.current
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
      )
      .all(name) as Array<{ name: string }>
  ).length > 0;

const currentVersion = (): number | null => {
  const rows = realDb.current
    .prepare("SELECT version FROM db_version ORDER BY id DESC LIMIT 1")
    .all() as Array<{ version: number }>;
  return rows.length ? rows[0]!.version : null;
};

const openFreshDb = async (suffix: string): Promise<void> => {
  const dbFile = path.join(dataRoot, suffix, "database", "local.db");
  await fs.mkdir(path.dirname(dbFile), { recursive: true });
  realDb.current = new Database(dbFile);
};

describe.skipIf(!Database)("AR-T2 迁移 runner（真库重放）", () => {
  it("全新库：0 → 终版全量重放，逐步落账、v2 产物在场", async () => {
    await openFreshDb("app");
    const result = await runMigrations(FINAL, RUNNABLE);
    expect(result.from).toBe(0);
    expect(result.to).toBe(FINAL);
    expect(result.applied).toEqual(MIGRATIONS.map((m) => m.id));
    // v1 基表 + v2 testCase（步骤职责边界复核）+ initTable 的 db_version
    expect(tableExists("session")).toBe(true);
    expect(tableExists("testCase")).toBe(true);
    expect(currentVersion()).toBe(FINAL);
    // 逐步落账形态：db_version 行数 = 步骤数（非单行终值）
    const rows = realDb.current
      .prepare("SELECT version FROM db_version ORDER BY id")
      .all() as Array<{ version: number }>;
    expect(rows.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));
  });

  it("幂等重跑：已达终版再跑零步骤零副作用", async () => {
    const again = await runMigrations(FINAL, RUNNABLE);
    expect(again.applied).toEqual([]);
    expect(again.from).toBe(FINAL);
    expect(again.to).toBe(FINAL);
    expect(currentVersion()).toBe(FINAL);
  });

  it("存量库升级路径（AR-T2 S2 核心）：先跑 v1..v7 模拟 db_version=7 存量库 → v8..v17 幂等补跑无伤到达", async () => {
    await openFreshDb("app-3");
    await runMigrations(7, RUNNABLE);
    expect(currentVersion()).toBe(7);
    const upgraded = await runMigrations(FINAL, RUNNABLE);
    expect(upgraded.from).toBe(7);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(7).map((m) => m.id));
    expect(currentVersion()).toBe(FINAL);
    // ensure 收编步骤对存量库真实生效抽查：v10 mcpServer.oauthToken 落列
    const cols = realDb.current
      .prepare("SELECT name FROM pragma_table_info('mcpServer')")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(cols).toContain("oauthToken");
  });

  it("失败中止与断点续跑：坏步 throw 且版本停在失败前一步；干净 registry 续跑到终版", async () => {
    await openFreshDb("app-2");
    const bad: readonly Migration[] = [
      ...MIGRATIONS.slice(0, 2),
      {
        version: 3,
        id: "injected-boom",
        up: async () => {
          throw new Error("注入失败：步骤事务性验证");
        },
      },
    ];
    await expect(runMigrations(3, bad)).rejects.toThrow("注入失败");
    // v1/v2 已落账、坏步 v3 未落账——断点即失败前一步
    expect(currentVersion()).toBe(2);
    // 干净 registry 续跑：v3..终版补齐（幂等重放安全性）
    const resumed = await runMigrations(FINAL, RUNNABLE);
    expect(resumed.from).toBe(2);
    expect(resumed.to).toBe(FINAL);
    expect(resumed.applied).toEqual(MIGRATIONS.slice(2).map((m) => m.id));
    expect(currentVersion()).toBe(FINAL);
  });
});
