/**
 * v1→当前 迁移链真 SQLite 顺序重放（三期 T7 rider，T3 scratch 实证方法学
 * 收编常驻回归）：漂移测试（db-sql-consistency）只文本正则解析不执行
 * SQL——本文件补执行面：node:sqlite（:memory:，plain node ABI 无涉，
 * v1-fullschema.test.ts 先例）按版本顺序重放 SQL 脚本步骤的全部
 * upgrade-table.sql 语句，PRAGMA 断言三期增量真实成库——credentialRecord
 * 八列全就位（kind 默认 'storageState'、lastUsedAt 可空）、userId 索引在
 * 场、testCase.credentialId / testStepResult.diffImageRelPath 两 ALTER 落
 * 列可写。模拟新装路径（v1 全量建表→v2 起增量）；老库升级同构（差异仅起
 * 点版本，增量脚本语句集相同）。ALTER ADD COLUMN 无 IF NOT EXISTS，重复
 * 执行会炸——幂等由 db_version 一次性推进保证（Application.initDatabase
 * 语义），此处不重放两次。
 * AR-T2（2026-12-05）后口径：迁移分两种形态——SQL 脚本步骤（script/vN
 * 目录，本测试重放面）与代码步骤（migrations/steps.ts，由
 * migration-runner.test.ts 真库重放验证）。本测试的目录契约收窄为「脚本
 * 目录从 v1 起连续且不越 Constants.DATABASE_VERSION」；注册表 ↔
 * DATABASE_VERSION 的联动断言在 migration-registry.test.ts（那边有
 * electron mock harness 可 import registry）。
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { Constants } from "../../electron/Constants";

const SCRIPT_DIR = path.resolve(
  __dirname,
  "../../electron/infrastructure/script",
);
// 版本号与 Constants 联动（先例 tests/security/domain-policy.test.ts 直引
// 纯常量；Constants.ts 零 electron 依赖，vitest 直引安全）
const CURRENT_VERSION = Constants.DATABASE_VERSION;

/** 脚本目录清单（vN 升序） */
function scriptDirs(): string[] {
  return readdirSync(SCRIPT_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^v\d+$/.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => Number(a.slice(1)) - Number(a.slice(1)));
}

/** 去注释行后按分号拆分（模拟 sql-file-executor 最小语义，v1 全量测试同款） */
function statements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** v1 起逐版本顺序重放全部脚本步骤 → 内存库（新装路径同构） */
function replayScriptSteps(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const dir of scriptDirs()) {
    const sql = readFileSync(
      path.join(SCRIPT_DIR, dir, "upgrade-table.sql"),
      "utf8",
    );
    for (const stmt of statements(sql)) {
      db.exec(stmt);
    }
  }
  return db;
}

interface ColumnInfo {
  name: string;
  notnull: number;
  dflt_value: unknown;
}

function columnsOf(db: DatabaseSync, table: string): ColumnInfo[] {
  return db.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfo[];
}

describe(`v1→v${CURRENT_VERSION} 迁移链真 SQLite 顺序重放（三期增量 PRAGMA 断言）`, () => {
  const db = replayScriptSteps();

  it("脚本目录从 v1 起连续且不越 Constants.DATABASE_VERSION（AR-T2 后收窄契约：无脚本目录的版本为代码步骤）", () => {
    const versions = scriptDirs().map((d) => Number(d.slice(1)));
    // 连续无空洞（v1 起严格 +1）
    expect(versions).toEqual(versions.map((_, i) => i + 1));
    // 不越总版本号（v8+ 代码步骤在 registry/steps.ts，不在目录面——
    // 其覆盖由 migration-runner.test.ts 真库重放验证）
    expect(Math.max(...versions)).toBeLessThanOrEqual(CURRENT_VERSION);
  });

  it("credentialRecord 九列全就位（列名序列/kind 默认/lastUsedAt 可空；v6 +teamCredentialId 可空）", () => {
    const cols = columnsOf(db, "credentialRecord");
    expect(cols.map((c) => c.name)).toEqual([
      "id",
      "userId",
      "name",
      "kind",
      "sealedBlob",
      "createdAt",
      "updatedAt",
      "lastUsedAt",
      "teamCredentialId",
    ]);
    const kind = cols.find((c) => c.name === "kind");
    expect(kind?.dflt_value).toBe("'storageState'");
    const lastUsedAt = cols.find((c) => c.name === "lastUsedAt");
    expect(lastUsedAt?.notnull).toBe(0);
    expect(lastUsedAt?.dflt_value).toBeNull();
    // v6 团队凭据引用列（四期四线 T3）：可空无默认——本地私有凭据行 null
    const teamCredentialId = cols.find((c) => c.name === "teamCredentialId");
    expect(teamCredentialId?.notnull).toBe(0);
    expect(teamCredentialId?.dflt_value).toBeNull();
  });

  it("credentialRecord_userId_index 在场；凭据行可插入（lastUsedAt 缺省 NULL）", () => {
    const indexes = (
      db.prepare("PRAGMA index_list(credentialRecord)").all() as Array<{
        name: string;
      }>
    ).map((i) => i.name);
    expect(indexes).toContain("credentialRecord_userId_index");
    // v6 并发防重唯一索引（评审 F-2）：@@unique 默认名 <table>_<列>_key
    expect(indexes).toContain("credentialRecord_userId_teamCredentialId_key");
    db.exec(
      "INSERT INTO credentialRecord (userId, name, sealedBlob, updatedAt) " +
        "VALUES (7, 'e2e 凭据', 'enc:v1:fake', '2026-11-27 00:00:00')",
    );
    expect(
      db
        .prepare("SELECT lastUsedAt, kind FROM credentialRecord WHERE id = 1")
        .get(),
    ).toEqual({ lastUsedAt: null, kind: "storageState" });
  });

  it("v4 两 ALTER 落列：testCase.credentialId / testStepResult.diffImageRelPath 可空", () => {
    const credentialId = columnsOf(db, "testCase").find(
      (c) => c.name === "credentialId",
    );
    expect(credentialId?.notnull).toBe(0);
    const diff = columnsOf(db, "testStepResult").find(
      (c) => c.name === "diffImageRelPath",
    );
    expect(diff?.notnull).toBe(0);
    expect(diff?.dflt_value).toBeNull();
  });

  it("v5 ALTER 落列：testCase.centralId 可空无默认（四期中心库缓存标记，R61/R68）", () => {
    const centralId = columnsOf(db, "testCase").find(
      (c) => c.name === "centralId",
    );
    expect(centralId, "v5 重放后 testCase 缺 centralId 列").toBeDefined();
    expect(centralId?.notnull).toBe(0);
    expect(centralId?.dflt_value).toBeNull();
  });
});

describe("v6 团队派生行唯一约束真 SQLite 语义（评审 F-2）", () => {
  it("并发双 upsert 防重：(userId, teamCredentialId) 重复插入炸唯一索引——恰一行", () => {
    const db = replayScriptSteps();
    const insert = db.prepare(
      "INSERT INTO credentialRecord (userId, name, sealedBlob, updatedAt, teamCredentialId) " +
        "VALUES (8, '团队登录态', 'enc:v1:fake', '2026-11-29 00:00:00', 'tv-1')",
    );
    expect(insert.run()).toBeTruthy();
    expect(() => insert.run()).toThrow();
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM credentialRecord WHERE userId = 8 AND teamCredentialId = 'tv-1'",
        )
        .get(),
    ).toEqual({ n: 1 });
  });

  it("NULL teamCredentialId 不参与唯一冲突：本地私有凭据行多行合法（SQLite 唯一索引 NULL 语义）", () => {
    const db = replayScriptSteps();
    const insert = db.prepare(
      "INSERT INTO credentialRecord (userId, name, sealedBlob, updatedAt) " +
        "VALUES (9, '私有凭据', 'enc:v1:fake', '2026-11-29 00:00:00')",
    );
    insert.run();
    expect(() => insert.run()).not.toThrow();
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM credentialRecord WHERE userId = 9 AND teamCredentialId IS NULL",
        )
        .get(),
    ).toEqual({ n: 2 });
  });
});

describe("v7 llmCalibration 校准 EMA 状态表（校准持久化批 Task 2）", () => {
  it("llmCalibration 七列全就位（列名序列/familyKey 与 ratio 非空）", () => {
    const db = replayScriptSteps();
    const cols = columnsOf(db, "llmCalibration");
    expect(cols.map((c) => c.name)).toEqual([
      "id",
      "familyKey",
      "providerType",
      "modelName",
      "samples",
      "ratio",
      "updatedAt",
    ]);
    const familyKey = cols.find((c) => c.name === "familyKey");
    expect(familyKey?.notnull).toBe(1);
    const ratio = cols.find((c) => c.name === "ratio");
    expect(ratio?.notnull).toBe(1);
    const updatedAt = cols.find((c) => c.name === "updatedAt");
    expect(updatedAt?.notnull).toBe(1);
  });

  it("familyKey 唯一索引在场：EMA 状态行可插入（REAL 比率），同键双插炸唯一约束", () => {
    const db = replayScriptSteps();
    const indexes = (
      db.prepare("PRAGMA index_list(llmCalibration)").all() as Array<{
        name: string;
      }>
    ).map((i) => i.name);
    expect(indexes).toContain("llmCalibration_familyKey_key");
    const insert = db.prepare(
      "INSERT INTO llmCalibration (familyKey, providerType, modelName, samples, ratio, updatedAt) " +
        "VALUES (?, ?, ?, ?, ?, ?)",
    );
    insert.run(
      "openai-compatible/gpt-4o",
      "openai-compatible",
      "gpt-4o",
      3,
      1.35,
      "2026-11-30T00:00:00.000Z",
    );
    expect(
      db
        .prepare(
          "SELECT samples, ratio FROM llmCalibration WHERE familyKey = 'openai-compatible/gpt-4o'",
        )
        .get(),
    ).toEqual({ samples: 3, ratio: 1.35 });
    expect(() =>
      insert.run(
        "openai-compatible/gpt-4o",
        "openai-compatible",
        "gpt-4o",
        4,
        1.4,
        "2026-11-30T00:00:00.000Z",
      ),
    ).toThrow();
  });
});
