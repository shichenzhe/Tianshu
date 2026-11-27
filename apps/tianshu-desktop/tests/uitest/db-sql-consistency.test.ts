/**
 * schema ↔ vN SQL 漂移回归（一期合后跟进批起）：v2 三表（testCase/
 * testRun/testStepResult 全列对齐）+ v3 两列（uitest 二期定时回归
 * automationTask.uitestTargetJson / automationRun.uitestResultJson，
 * ALTER ADD COLUMN 增量）——prisma/schema.prisma 与 electron/
 * infrastructure/script/vN/upgrade-table.sql 必须逐列对齐——列名序列 /
 * 类型映射 / 可空性（`?` ↔ NULL|NOT NULL）/ 默认值存在性（@default ↔
 * DEFAULT，autoincrement ↔ PRIMARY KEY AUTOINCREMENT）/ 索引（@@index ↔
 * CREATE INDEX）。防将来 schema 改了忘同步 vN SQL——老库升级路径只走
 * vN 脚本（v1 快照不回写，CREATE TABLE IF NOT EXISTS 不补列；ALTER
 * ADD COLUMN 无 IF NOT EXISTS，靠 db_version 一次性执行保证幂等），
 * 漂移即红。两文件文本正则解析；SQL 方言以各 vN 文件实际风格为准
 * （建表列行逗号收尾、`);` 收口、索引独立 CREATE INDEX 语句）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const schemaText = readFileSync(
  path.resolve(__dirname, "../../prisma/schema.prisma"),
  "utf8",
);
const sqlText = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v2/upgrade-table.sql",
  ),
  "utf8",
);
const v3SqlText = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v3/upgrade-table.sql",
  ),
  "utf8",
);

/** prisma 标量类型 → v2 SQL 列类型（v2 文件实际方言） */
const SQL_TYPE_BY_PRISMA: Record<string, string> = {
  Int: "INTEGER",
  String: "TEXT",
  Boolean: "BOOLEAN",
  DateTime: "DATETIME",
};

/** SQL 列行可匹配的类型枚举（与 SQL_TYPE_BY_PRISMA 值域一致） */
const SQL_TYPES = Object.values(SQL_TYPE_BY_PRISMA).join("|");

interface SchemaField {
  name: string;
  type: string;
  nullable: boolean;
  /** 行内属性串（@id / @default(...) / @updatedAt 等，注释已剥） */
  attrs: string;
}

interface SqlColumn {
  name: string;
  sqlType: string;
  notNull: boolean;
  hasDefault: boolean;
  autoincrement: boolean;
}

/** 取指定 model 块正文（非贪婪到首个行首 `}`） */
function modelBlock(model: string): string {
  const m = schemaText.match(
    new RegExp(`model ${model} \\{([\\s\\S]*?)\\n\\}`),
  );
  if (!m) throw new Error(`schema.prisma 缺 model ${model}`);
  return m[1];
}

/** schema 模型字段序列（剥行内 // 注释；跳过空行与 @@ 级属性） */
function schemaFields(model: string): SchemaField[] {
  const fields: SchemaField[] = [];
  for (const rawLine of modelBlock(model).split("\n")) {
    const line = rawLine.replace(/\/\/.*$/, "").trim();
    if (line.length === 0 || line.startsWith("@@")) continue;
    const m = line.match(/^(\w+)\s+(\w+)(\?)?\s*(.*)$/);
    if (!m) {
      throw new Error(`schema.prisma model ${model} 无法解析行: ${rawLine}`);
    }
    fields.push({
      name: m[1],
      type: m[2],
      nullable: m[3] === "?",
      attrs: m[4],
    });
  }
  return fields;
}

/** schema 模型 @@index 的列组列表（每个索引一组的列名序） */
function schemaIndexColumns(model: string): string[][] {
  const out: string[][] = [];
  for (const rawLine of modelBlock(model).split("\n")) {
    const m = rawLine.trim().match(/^@@index\(\[(\w+(?:,\s*\w+)*)\]\)$/);
    if (m) out.push(m[1].split(",").map((col) => col.trim()));
  }
  return out;
}

/** v2 SQL 建表列序列（CREATE TABLE IF NOT EXISTS <t> ( ... ); 拆列行） */
function sqlColumns(table: string): SqlColumn[] {
  const m = sqlText.match(
    new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\);`),
  );
  if (!m) throw new Error(`upgrade-table.sql 缺 ${table} 建表语句`);
  const columns: SqlColumn[] = [];
  for (const rawLine of m[1].split("\n")) {
    const line = rawLine.trim().replace(/,$/, "");
    if (line.length === 0) continue;
    const c = line.match(
      new RegExp(
        `^(\\w+)\\s+(${SQL_TYPES})(?:\\s+PRIMARY KEY AUTOINCREMENT)?\\s+(NOT NULL|NULL)(?:\\s+DEFAULT\\s+(\\S+))?$`,
      ),
    );
    if (!c) {
      throw new Error(`upgrade-table.sql ${table} 无法解析列行: ${rawLine}`);
    }
    columns.push({
      name: c[1],
      sqlType: c[2],
      notNull: c[3] === "NOT NULL",
      hasDefault: c[4] !== undefined,
      autoincrement: line.includes("PRIMARY KEY AUTOINCREMENT"),
    });
  }
  return columns;
}

describe("prisma schema ↔ v2 upgrade-table.sql 三表对齐", () => {
  for (const table of ["testCase", "testRun", "testStepResult"] as const) {
    it(`${table}: 列名序列/类型/可空性/默认值逐列一致`, () => {
      const schema = schemaFields(table);
      const sql = sqlColumns(table);
      expect(
        schema.length,
        "schema 字段数与 v2 SQL 列数不一致（漂移须两侧同步）",
      ).toBeGreaterThan(0);
      expect(sql.map((c) => c.name)).toEqual(schema.map((f) => f.name));
      schema.forEach((field, i) => {
        const col = sql[i];
        // 类型映射（prisma 标量 → SQLite 方言）
        expect(col.sqlType, `列 ${field.name} 类型不一致`).toBe(
          SQL_TYPE_BY_PRISMA[field.type],
        );
        // 可空性：`?` ↔ NULL / 无 `?` ↔ NOT NULL
        expect(col.notNull, `列 ${field.name} 可空性不一致`).toBe(
          !field.nullable,
        );
        // 默认值存在性：autoincrement ↔ PRIMARY KEY AUTOINCREMENT（无
        // DEFAULT 子句）；其余 @default(...) ↔ DEFAULT
        const isAutoincrement = field.attrs.includes(
          "@default(autoincrement())",
        );
        expect(col.autoincrement, `列 ${field.name} 自增主键不一致`).toBe(
          isAutoincrement,
        );
        if (isAutoincrement) {
          expect(col.hasDefault, `列 ${field.name} 不应带 DEFAULT`).toBe(false);
        } else {
          expect(
            col.hasDefault,
            `列 ${field.name} @default/DEFAULT 存在性不一致`,
          ).toBe(field.attrs.includes("@default("));
        }
      });
    });

    it(`${table}: @@index ↔ CREATE INDEX 对齐`, () => {
      const indexes = schemaIndexColumns(table);
      expect(
        indexes.length,
        "schema 索引缺失或解析失效（漂移检查口径须复核）",
      ).toBeGreaterThan(0);
      for (const cols of indexes) {
        // 名称按 prisma 默认约定 <table>_<列依次_>_index（v2 文件即此风格）
        const expected = `CREATE INDEX IF NOT EXISTS ${table}_${cols.join("_")}_index ON ${table} (${cols.join(", ")})`;
        expect(sqlText.includes(expected), `v2 SQL 缺索引: ${expected}`).toBe(
          true,
        );
      }
    });
  }
});

/** v3 ALTER ADD COLUMN 列（表名/列名/SQL 类型/可空性/默认值存在性） */
interface SqlAlterColumn {
  table: string;
  name: string;
  sqlType: string;
  notNull: boolean;
  hasDefault: boolean;
}

/** v3 SQL 增量语句序列（ALTER TABLE ... ADD COLUMN ...; 逐行解析） */
function sqlAlterColumns(text: string): SqlAlterColumn[] {
  const out: SqlAlterColumn[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim().replace(/;$/, "");
    if (!/^ALTER TABLE /i.test(line)) continue;
    const c = line.match(
      new RegExp(
        `^ALTER TABLE (\\w+) ADD COLUMN (\\w+)\\s+(${SQL_TYPES})(?:\\s+(NOT NULL|NULL))?(?:\\s+DEFAULT\\s+(\\S+))?$`,
        "i",
      ),
    );
    if (!c) {
      throw new Error(`v3 upgrade-table.sql 无法解析增量语句行: ${rawLine}`);
    }
    out.push({
      table: c[1],
      name: c[2],
      sqlType: c[3].toUpperCase(),
      notNull: (c[4] ?? "").toUpperCase() === "NOT NULL",
      hasDefault: c[5] !== undefined,
    });
  }
  return out;
}

describe("prisma schema ↔ v3 upgrade-table.sql 两新列对齐", () => {
  const V3_COLUMNS = [
    { table: "automationTask", field: "uitestTargetJson" },
    { table: "automationRun", field: "uitestResultJson" },
  ] as const;

  it("ALTER ADD COLUMN 语句与 schema 字段逐列一致（类型/可空性/无默认值）", () => {
    const alters = sqlAlterColumns(v3SqlText);
    expect(
      alters.length,
      "v3 SQL 增量语句数与漂移检查口径不一致（须两侧同步）",
    ).toBe(V3_COLUMNS.length);
    for (const { table, field } of V3_COLUMNS) {
      const col = alters.find((c) => c.table === table && c.name === field);
      expect(col, `v3 SQL 缺 ${table}.${field} ADD COLUMN`).toBeDefined();
      const field0 = schemaFields(table).find((f) => f.name === field);
      expect(
        field0,
        `schema.prisma model ${table} 缺字段 ${field}`,
      ).toBeDefined();
      // 类型映射（prisma 标量 → SQLite 方言）
      expect(col!.sqlType, `列 ${field} 类型不一致`).toBe(
        SQL_TYPE_BY_PRISMA[field0!.type],
      );
      // 可空性：`?` ↔ NULL / 无 `?` ↔ NOT NULL
      expect(col!.notNull, `列 ${field} 可空性不一致`).toBe(!field0!.nullable);
      // 默认值存在性（v3 两列均为可空无默认）
      expect(col!.hasDefault, `列 ${field} @default/DEFAULT 存在性不一致`).toBe(
        field0!.attrs.includes("@default("),
      );
    }
  });
});
