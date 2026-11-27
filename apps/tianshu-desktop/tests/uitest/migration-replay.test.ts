/**
 * v1→v4 迁移链真 SQLite 顺序重放（三期 T7 rider，T3 scratch 实证方法学
 * 收编常驻回归）：漂移测试（db-sql-consistency）只文本正则解析不执行
 * SQL——本文件补执行面：node:sqlite（:memory:，plain node ABI 无涉，
 * v1-fullschema.test.ts 先例）按版本顺序重放 v1..v4 全部 upgrade-table.sql
 * 语句，PRAGMA 断言三期增量真实成库——credentialRecord 八列全就位（kind
 * 默认 'storageState'、lastUsedAt 可空）、userId 索引在场、testCase.
 * credentialId / testStepResult.diffImageRelPath 两 ALTER 落列可写。
 * 模拟新装路径（v1 全量建表→v2/v3/v4 增量）；老库升级同构（差异仅起点
 * 版本，增量脚本语句集相同）。ALTER ADD COLUMN 无 IF NOT EXISTS，重复
 * 执行会炸——幂等由 db_version 一次性推进保证（Application.initDatabase
 * 语义），此处不重放两次。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const SCRIPT_DIR = path.resolve(
  __dirname,
  "../../electron/infrastructure/script",
);
const CURRENT_VERSION = 4;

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

/** v1 起逐版本顺序重放全部增量脚本 → 内存库（新装路径同构） */
function replayV1ToCurrent(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (let v = 1; v <= CURRENT_VERSION; v++) {
    const sql = readFileSync(
      path.join(SCRIPT_DIR, `v${v}`, "upgrade-table.sql"),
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

describe("v1→v4 迁移链真 SQLite 顺序重放（三期增量 PRAGMA 断言）", () => {
  const db = replayV1ToCurrent();

  it("credentialRecord 八列全就位（列名序列/kind 默认/lastUsedAt 可空）", () => {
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
    ]);
    const kind = cols.find((c) => c.name === "kind");
    expect(kind?.dflt_value).toBe("'storageState'");
    const lastUsedAt = cols.find((c) => c.name === "lastUsedAt");
    expect(lastUsedAt?.notnull).toBe(0);
    expect(lastUsedAt?.dflt_value).toBeNull();
  });

  it("credentialRecord_userId_index 在场；凭据行可插入（lastUsedAt 缺省 NULL）", () => {
    const indexes = (
      db.prepare("PRAGMA index_list(credentialRecord)").all() as Array<{
        name: string;
      }>
    ).map((i) => i.name);
    expect(indexes).toContain("credentialRecord_userId_index");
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
});
