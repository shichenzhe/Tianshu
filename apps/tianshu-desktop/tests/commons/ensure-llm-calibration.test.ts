/**
 * 校准持久化批 Task 2：llmCalibration 表与校准 EMA 状态持久化链回归。
 * 真库形态（ensure-approval-args-digest.test.ts 先例）：mock PrismaClient
 * raw 面（SQL+参数转发）+ 手搭 llmCalibration delegate 全部落到真
 * better-sqlite3（vitest alias 命中 .native-node node-ABI 副本）——
 * 断言落在真库结构/行数据上：
 * ①ensureTable 旧库补表（prisma-client 所连主库无表 → ensure 建表+族键
 *   唯一索引）+ 重复跑幂等（新库路径同款 DDL，IF NOT EXISTS 短路）；
 * ②v7 脚本建表路径（独立库 SQL 原文重放）：表/索引就位、重放幂等、
 *   ensure↔v7 两创建者 DDL 同构共存；
 * ③回灌存续锚：写行 → 重置内存 EMA（模拟重启）→ loadCalibrationStateFromDb
 *   → calibrationRatio 生效（samples≥3 直效 / <3 门槛恒 1 / 无效行跳过）；
 * ④即写锚：recordUsageSample 后 saveCalibrationState 落族行（familyKey
 *   唯一，重复采样 upsert 同一行 samples 递增）；
 * ⑤DB 层唯一约束：同族键双 INSERT 炸唯一索引。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";

// 数据根直控（压过 tests/setup.ts 全局隔离根）：须在 prisma-client 顶层
// 副作用（连库路径计算）之前定值
const dataRoot = path.join(
  os.tmpdir(),
  `tianshu-llm-calibration-${process.pid}`,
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

// 真库连接：mock PrismaClient 的 raw 面与 llmCalibration delegate 绑定于此
const realDb = vi.hoisted(() => ({
  current: null as unknown as import("better-sqlite3").Database,
}));

/** Date → SQLite DATETIME（ISO 串；better-sqlite3 不能绑 Date） */
const toSqlTime = (v: unknown): string | number =>
  v instanceof Date ? v.toISOString() : (v as string | number);

vi.mock("../../electron/generated/prisma/client", () => ({
  PrismaClient: class MockPrismaClient {
    $queryRawUnsafe = vi.fn(async (sql: string) =>
      realDb.current.prepare(sql).all(),
    );
    $executeRawUnsafe = vi.fn(async (sql: string, ...values: unknown[]) => {
      realDb.current.prepare(sql).run(...(values as never[]));
      return 0;
    });
    // llmCalibration delegate（手搭，语义对齐 prisma upsert：族键冲突即
    // 就地刷新）——saveCalibrationState/loadCalibrationStateFromDb 经此
    // 走真库 SQL
    llmCalibration = {
      upsert: vi.fn(
        async (args: {
          where: { familyKey: string };
          create: Record<string, unknown>;
        }) => {
          const c = args.create;
          realDb.current
            .prepare(
              `INSERT INTO llmCalibration
               (familyKey, providerType, modelName, samples, ratio, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(familyKey) DO UPDATE SET
               samples = excluded.samples,
               ratio = excluded.ratio,
               updatedAt = excluded.updatedAt`,
            )
            .run(
              c.familyKey,
              c.providerType,
              c.modelName,
              c.samples,
              c.ratio,
              toSqlTime(c.updatedAt),
            );
          return {};
        },
      ),
      findMany: vi.fn(async () =>
        realDb.current
          .prepare(
            "SELECT familyKey, providerType, modelName, samples, ratio FROM llmCalibration",
          )
          .all(),
      ),
    };
  },
}));

// 动态 import（静态会被提升到 env 赋值前触发 prisma-client 顶层连库副作用）
const { ensureLlmCalibrationTable } =
  await import("../../electron/infrastructure/migrations/steps");
const { saveCalibrationState, loadCalibrationStateFromDb } =
  await import("../../electron/domains/ai/calibration-store");
const {
  calibrationRatio,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} = await import("@tianshu/core");

const dbFile = path.join(dataRoot, "app", "database", "local.db");
/** v7 脚本路径独立库（新装/升级现场）：与 prisma-client 所连主库分离 */
const dbFile2 = path.join(dataRoot, "app", "database", "v7-replay.db");

const columnNames = (table: string, db = realDb.current): string[] =>
  db
    .prepare(`SELECT name FROM pragma_table_info('${table}')`)
    .all()
    .map((row) => (row as { name: string }).name);

const indexNames = (table: string, db = realDb.current): string[] =>
  (
    db
      .prepare(`SELECT name FROM pragma_index_list('${table}')`)
      .all() as Array<{ name: string }>
  ).map((row) => row.name);

/** v7 增量 SQL 原文（新装/升级路径的真实建表语句） */
const v7Sql = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v7/upgrade-table.sql",
  ),
  "utf8",
);

const EXPECTED_COLUMNS = [
  "id",
  "familyKey",
  "providerType",
  "modelName",
  "samples",
  "ratio",
  "updatedAt",
];

describe.skipIf(!Database)(
  "llmCalibration 表与校准持久化链（校准持久化批 Task 2）",
  () => {
    beforeAll(async () => {
      await fs.mkdir(path.dirname(dbFile), { recursive: true });
      realDb.current = new Database(dbFile);
    });

    beforeEach(() => {
      // EMA 内存态复位：持久化链必须从干净内存态观测回灌/即写
      resetTokenCountingForTests();
    });

    it("ensure 旧库补表：无表主库 → ensure 建表+族键唯一索引就位", async () => {
      expect(columnNames("llmCalibration")).toEqual([]);
      await ensureLlmCalibrationTable();
      expect(columnNames("llmCalibration")).toEqual(EXPECTED_COLUMNS);
      expect(indexNames("llmCalibration")).toContain(
        "llmCalibration_familyKey_key",
      );
    });

    it("ensure 幂等：重复跑零异常、结构不变", async () => {
      const columnsBefore = columnNames("llmCalibration");
      const indexesBefore = indexNames("llmCalibration");
      await expect(ensureLlmCalibrationTable()).resolves.toBeUndefined();
      expect(columnNames("llmCalibration")).toEqual(columnsBefore);
      expect(indexNames("llmCalibration")).toEqual(indexesBefore);
    });

    it("v7 脚本建表路径：SQL 原文重放建表（新装/升级现场）、重放幂等、与 ensure DDL 同构共存", () => {
      const legacy = new Database(dbFile2);
      try {
        expect(columnNames("llmCalibration", legacy)).toEqual([]);
        legacy.exec(v7Sql);
        expect(columnNames("llmCalibration", legacy)).toEqual(EXPECTED_COLUMNS);
        expect(indexNames("llmCalibration", legacy)).toContain(
          "llmCalibration_familyKey_key",
        );
        // 全 IF NOT EXISTS 增量（无 ALTER）：重放幂等（v7 无 ALTER 面的
        // 钉子——将来 v7 引入 ALTER 时此处显式红，须比照 v2-v6 语义改测）
        legacy.exec(v7Sql);
        expect(columnNames("llmCalibration", legacy)).toEqual(EXPECTED_COLUMNS);
        expect(indexNames("llmCalibration", legacy)).toContain(
          "llmCalibration_familyKey_key",
        );
      } finally {
        legacy.close();
      }
    });

    it("回灌存续锚：写行 → 重置内存 EMA → loadCalibrationStateFromDb → 比率生效（门槛/无效行口径不变）", async () => {
      const insert = realDb.current.prepare(
        "INSERT INTO llmCalibration (familyKey, providerType, modelName, samples, ratio, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
      );
      insert.run(
        "openai-compatible/cal-a",
        "openai-compatible",
        "cal-a",
        3,
        0.5,
        "2026-11-30T00:00:00.000Z",
      );
      insert.run(
        "openai-compatible/cal-b",
        "openai-compatible",
        "cal-b",
        0,
        9,
        "2026-11-30T00:00:00.000Z",
      );
      insert.run(
        "openai-compatible/cal-c",
        "openai-compatible",
        "cal-c",
        2,
        0.9,
        "2026-11-30T00:00:00.000Z",
      );
      await loadCalibrationStateFromDb();
      // samples≥3：比率立即生效（3 样本门槛存续——回灌语义=状态恢复）
      expect(calibrationRatio("openai-compatible/cal-a")).toBe(0.5);
      // 无效行（samples=0）：core loadCalibrationState 拒收，比率恒 1
      expect(calibrationRatio("openai-compatible/cal-b")).toBe(1);
      // samples<3：门槛口径不变，比率恒 1
      expect(calibrationRatio("openai-compatible/cal-c")).toBe(1);
    });

    it("即写锚：采样后 saveCalibrationState 落族行；重复采样 upsert 同一行（samples 递增）", async () => {
      const FAM = modelFamilyKey("openai-compatible", "cal-a");
      // 3 样本 → 比率 0.5（recordUsageSample 100→50）
      for (let i = 0; i < 3; i++) {
        recordUsageSample(FAM, 100, 50);
      }
      saveCalibrationState("openai-compatible", "cal-a");
      const row = () =>
        realDb.current
          .prepare("SELECT * FROM llmCalibration WHERE familyKey = ?")
          .get(FAM) as {
          id: number;
          familyKey: string;
          providerType: string;
          modelName: string;
          samples: number;
          ratio: number;
        };
      const first = row();
      expect(first).toMatchObject({
        familyKey: FAM,
        providerType: "openai-compatible",
        modelName: "cal-a",
        samples: 3,
        ratio: 0.5,
      });
      // 再采样（100→200，样本比率 2 在 clamp 域内不截）→ EMA
      // 0.5×0.7+2×0.3=0.95 → 同一行 upsert 刷新（familyKey 唯一，非新行）
      recordUsageSample(FAM, 100, 200);
      saveCalibrationState("openai-compatible", "cal-a");
      const second = row();
      expect(second.id).toBe(first.id);
      const rowCount = realDb.current
        .prepare("SELECT COUNT(*) AS n FROM llmCalibration WHERE familyKey = ?")
        .get(FAM) as { n: number };
      expect(rowCount.n).toBe(1);
      expect(second.samples).toBe(4);
      expect(second.ratio).toBeCloseTo(0.95, 10);
      // 内存态与落库行一致（重启回灌闭环的读侧同源）
      expect(calibrationRatio(FAM)).toBeCloseTo(0.95, 10);
    });

    it("DB 层唯一约束：同族键双 INSERT 炸唯一索引", () => {
      const insert = realDb.current.prepare(
        "INSERT INTO llmCalibration (familyKey, providerType, modelName, samples, ratio, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
      );
      insert.run(
        "openai-compatible/dup",
        "openai-compatible",
        "dup",
        1,
        1,
        "2026-11-30T00:00:00.000Z",
      );
      expect(() =>
        insert.run(
          "openai-compatible/dup",
          "openai-compatible",
          "dup",
          2,
          2,
          "2026-11-30T00:00:00.000Z",
        ),
      ).toThrow();
    });
  },
);
