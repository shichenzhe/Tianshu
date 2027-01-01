/**
 * schema ↔ vN SQL 漂移回归（一期合后跟进批起）：v2 三表（testCase/
 * testRun/testStepResult 全列对齐）+ v3 两列（uitest 二期定时回归
 * automationTask.uitestTargetJson / automationRun.uitestResultJson，
 * ALTER ADD COLUMN 增量）+ v4 三处（三期凭据 vault credentialRecord
 * 建表全列 + testCase.credentialId / testStepResult.diffImageRelPath
 * 两 ALTER）+ v5 一列（四期中心用例库 testCase.centralId）+ v6 一列与
 * 一个唯一索引（四期四线团队凭据 vault credentialRecord.teamCredentialId
 * 与并发防重）+ v7 一表（llmCalibration 建表与族键唯一索引）。v18 起带
 * 版本的代码步骤（migrations/steps.ts——不走 script/vN 文件面，读源文本
 * 断言）：v18 testCase 中心缓存并发防重唯一索引、v19 testCase.configJson
 * 一列、v20（DR 批1）testFolder / testCaseVersion 两张新表（列名序列 +
 * 唯一索引 / 索引）与八个新列（testCase 五列 + testRun 三列的 ALTER 与
 * pragma 列守卫）、v21（工作流列表第 3 批）三个新列（automationRun 的
 * inputJson / degraded 与 graphDefinition 的 runPresetsJson）与
 * automationRun 两条覆盖索引、v22（工作流版本历史批）graphDefinitionVersion
 * 新表（建表列逐列对齐 + 唯一索引 / 索引）、v23（工作流团队共享批）
 * graphDefinition 三个镜像列（ALTER 与 pragma 列守卫）与防并发双拉唯一索引、
 * v24（uitest AI 判定批）testStepResult 复核结论两列（reviewStatus /
 * reviewText）与 testRun 诊断文本一列（diagnosisText）、v25（会话压缩加固批
 * 2）session 两个保留窗口列（ALTER 与 pragma 列守卫）（v21–v25 的对照在
 * 文件末尾的 describe）——prisma/
 * schema.prisma 与 electron/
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
import { TESTCASE_CENTRAL_UNIQUE_INDEX } from "../../electron/infrastructure/migrations/constants";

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
const v4SqlText = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v4/upgrade-table.sql",
  ),
  "utf8",
);
const v5SqlText = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v5/upgrade-table.sql",
  ),
  "utf8",
);
const v6SqlText = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v6/upgrade-table.sql",
  ),
  "utf8",
);
const v7SqlText = readFileSync(
  path.resolve(
    __dirname,
    "../../electron/infrastructure/script/v7/upgrade-table.sql",
  ),
  "utf8",
);
// v18 起带版本代码步骤（migrations/steps.ts）的 SQL 也入对照——索引不在
// script/vN 文件面，读 steps.ts 源文本断言（P2-2 v18 唯一索引）
const stepsText = readFileSync(
  path.resolve(__dirname, "../../electron/infrastructure/migrations/steps.ts"),
  "utf8",
);

/** prisma 标量类型 → v2 SQL 列类型（v2 文件实际方言；v7 ratio Float → REAL） */
const SQL_TYPE_BY_PRISMA: Record<string, string> = {
  Int: "INTEGER",
  String: "TEXT",
  Boolean: "BOOLEAN",
  DateTime: "DATETIME",
  Float: "REAL",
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

/** schema 模型 @@unique 的列组列表（行内 // 注释先剥——testCase P2-2 行带） */
function schemaUniqueColumns(model: string): string[][] {
  const out: string[][] = [];
  for (const rawLine of modelBlock(model).split("\n")) {
    const line = rawLine.replace(/\/\/.*$/, "").trim();
    const m = line.match(/^@@unique\(\[(\w+(?:,\s*\w+)*)\]\)$/);
    if (m) out.push(m[1].split(",").map((col) => col.trim()));
  }
  return out;
}

/** vN SQL 建表列序列（CREATE TABLE IF NOT EXISTS <t> ( ... ); 拆列行） */
function sqlColumns(table: string, text: string): SqlColumn[] {
  const m = text.match(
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

/**
 * 建表列逐列对齐断言（v2/v4 建表段共用）：列名序列/类型/可空性/自增
 * 主键/默认值存在性。skipFields = schema 侧剔除的后期增量列（v2 建表
 * 保持建表时形态，后期列由对应 vN ALTER 对照，见 V4_ADDED_COLUMNS）。
 */
function expectColumnsAligned(
  table: string,
  text: string,
  skipFields: string[] = [],
): void {
  const schema = schemaFields(table).filter(
    (f) => !skipFields.includes(f.name),
  );
  const sql = sqlColumns(table, text);
  expect(
    schema.length,
    "schema 字段数与 SQL 列数不一致（漂移须两侧同步）",
  ).toBeGreaterThan(0);
  expect(sql.map((c) => c.name)).toEqual(schema.map((f) => f.name));
  schema.forEach((field, i) => {
    const col = sql[i];
    // 类型映射（prisma 标量 → SQLite 方言）
    expect(col.sqlType, `列 ${field.name} 类型不一致`).toBe(
      SQL_TYPE_BY_PRISMA[field.type],
    );
    // 可空性：`?` ↔ NULL / 无 `?` ↔ NOT NULL
    expect(col.notNull, `列 ${field.name} 可空性不一致`).toBe(!field.nullable);
    // 默认值存在性：autoincrement ↔ PRIMARY KEY AUTOINCREMENT（无
    // DEFAULT 子句）；其余 @default(...) ↔ DEFAULT
    const isAutoincrement = field.attrs.includes("@default(autoincrement())");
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
}

/** @@index ↔ CREATE INDEX 对齐断言（v2/v4 建表段共用） */
function expectIndexesAligned(table: string, text: string): void {
  const indexes = schemaIndexColumns(table);
  expect(
    indexes.length,
    "schema 索引缺失或解析失效（漂移检查口径须复核）",
  ).toBeGreaterThan(0);
  for (const cols of indexes) {
    // 名称按本仓脚本约定 <table>_<列依次_>_index（v2/v4 文件即此风格）——不是
    // Prisma 缺省：唯一索引沿 Prisma 缺省 _key，Prisma 对无 map: 的 @@index 缺省
    // 后缀是 _idx；普通索引多数叫 _index（本仓脚本自 v1 起的惯例，v20 / v22
    // 沿用；少数沿 Prisma 缺省叫 _idx）
    const expected = `CREATE INDEX IF NOT EXISTS ${table}_${cols.join("_")}_index ON ${table} (${cols.join(", ")})`;
    expect(text.includes(expected), `SQL 缺索引: ${expected}`).toBe(true);
  }
}

/**
 * v2 后增量列（schema 已含；v2 建表保持建表时形态——老库已执行 v2，
 * 建表回写重复列会炸——v2 对照时从 schema 侧剔除，由对应版本的 ALTER 段
 * 单独对照）：v4 两列 + v5 一列（script/vN，本文件各 describe）+ v19 一列
 *（testCase.configJson）+ v20 八列（testCase 五列 / testRun 三列）+ v24 三列
 *（testStepResult 复核结论两列 / testRun 诊断文本一列）——v19 / v20 / v24
 * 是代码步骤，对照在文件末尾对应的 describe
 */
const POST_V2_ADDED_COLUMNS: Record<string, string[]> = {
  testCase: [
    "credentialId",
    "centralId",
    "configJson",
    "folderId",
    "priority",
    "lastRunId",
    "lastRunStatus",
    "version",
  ],
  testStepResult: ["diffImageRelPath", "reviewStatus", "reviewText"],
  testRun: ["failureCategory", "datasetIndex", "attempt", "diagnosisText"],
};

describe("prisma schema ↔ v2 upgrade-table.sql 三表对齐", () => {
  for (const table of ["testCase", "testRun", "testStepResult"] as const) {
    it(`${table}: 列名序列/类型/可空性/默认值逐列一致`, () => {
      expectColumnsAligned(table, sqlText, POST_V2_ADDED_COLUMNS[table] ?? []);
    });

    it(`${table}: @@index ↔ CREATE INDEX 对齐`, () => {
      expectIndexesAligned(table, sqlText);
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

/** ALTER ADD COLUMN 增量对照断言（v3/v4 段共用） */
function expectAlterColumnsAligned(
  text: string,
  columns: ReadonlyArray<{ table: string; field: string }>,
  label: string,
): void {
  const alters = sqlAlterColumns(text);
  expect(
    alters.length,
    `${label} SQL 增量语句数与漂移检查口径不一致（须两侧同步）`,
  ).toBe(columns.length);
  for (const { table, field } of columns) {
    const col = alters.find((c) => c.table === table && c.name === field);
    expect(col, `${label} SQL 缺 ${table}.${field} ADD COLUMN`).toBeDefined();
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
    // 默认值存在性（增量列均为可空无默认）
    expect(col!.hasDefault, `列 ${field} @default/DEFAULT 存在性不一致`).toBe(
      field0!.attrs.includes("@default("),
    );
  }
}

describe("prisma schema ↔ v3 upgrade-table.sql 两新列对齐", () => {
  const V3_COLUMNS = [
    { table: "automationTask", field: "uitestTargetJson" },
    { table: "automationRun", field: "uitestResultJson" },
  ] as const;

  it("ALTER ADD COLUMN 语句与 schema 字段逐列一致（类型/可空性/无默认值）", () => {
    expectAlterColumnsAligned(v3SqlText, V3_COLUMNS, "v3");
  });
});

describe("prisma schema ↔ v4 upgrade-table.sql 三处对照（三期凭据 vault + 视觉两列）", () => {
  it("credentialRecord：建表全列逐列一致（列名序列/类型/可空性/默认值/自增；teamCredentialId 后期增量列剔除，由 v6 ALTER 对照）", () => {
    expectColumnsAligned("credentialRecord", v4SqlText, ["teamCredentialId"]);
  });

  it("credentialRecord：@@index ↔ CREATE INDEX 对齐", () => {
    expectIndexesAligned("credentialRecord", v4SqlText);
  });

  it("两新列 ALTER ADD COLUMN 与 schema 字段逐列一致（类型/可空性/无默认值）", () => {
    expectAlterColumnsAligned(
      v4SqlText,
      [
        { table: "testCase", field: "credentialId" },
        { table: "testStepResult", field: "diffImageRelPath" },
      ],
      "v4",
    );
  });
});

describe("prisma schema ↔ v5 upgrade-table.sql centralId 增量（四期中心用例库）", () => {
  it("centralId ALTER ADD COLUMN 与 schema 字段逐列一致（类型/可空性/无默认值）", () => {
    expectAlterColumnsAligned(
      v5SqlText,
      [{ table: "testCase", field: "centralId" }],
      "v5",
    );
  });
});

describe("prisma schema ↔ v6 upgrade-table.sql teamCredentialId 增量（四期四线团队凭据 vault）", () => {
  it("teamCredentialId ALTER ADD COLUMN 与 schema 字段逐列一致（类型/可空性/无默认值）", () => {
    expectAlterColumnsAligned(
      v6SqlText,
      [{ table: "credentialRecord", field: "teamCredentialId" }],
      "v6",
    );
  });

  it("并发防重唯一索引对齐（评审 F-2）：@@unique([userId, teamCredentialId]) ↔ CREATE UNIQUE INDEX（prisma 默认名 <table>_<列>_key）", () => {
    expect(
      v6SqlText.includes(
        "CREATE UNIQUE INDEX IF NOT EXISTS credentialRecord_userId_teamCredentialId_key ON credentialRecord (userId, teamCredentialId)",
      ),
    ).toBe(true);
    // 清重先于索引（唯一索引落得上——存量重复行会炸 CREATE UNIQUE INDEX）
    const deletePos = v6SqlText.indexOf("DELETE FROM credentialRecord");
    const indexPos = v6SqlText.indexOf("CREATE UNIQUE INDEX");
    expect(deletePos).toBeGreaterThan(-1);
    expect(indexPos).toBeGreaterThan(deletePos);
  });
});

describe("prisma schema ↔ v7 upgrade-table.sql llmCalibration 建表（校准持久化批 Task 2）", () => {
  it("llmCalibration：建表全列逐列一致（列名序列/类型/可空性/默认值/自增）", () => {
    expectColumnsAligned("llmCalibration", v7SqlText);
  });

  it("族键唯一索引对齐：familyKey @unique ↔ CREATE UNIQUE INDEX（prisma 默认名 <table>_<列>_key）", () => {
    expect(
      v7SqlText.includes(
        "CREATE UNIQUE INDEX IF NOT EXISTS llmCalibration_familyKey_key ON llmCalibration (familyKey)",
      ),
    ).toBe(true);
  });
});

describe("prisma schema ↔ v18 代码步骤 testCase 中心缓存并发防重唯一索引（uitest P2 清账批 P2-2）", () => {
  it("@@unique([userId, workspaceId, centralId]) ↔ steps.ts ensureTestCaseCentralUniqueIndex 的 CREATE UNIQUE INDEX（prisma 默认名 <table>_<列>_key；三列含 workspaceId——评审 I1 查径三键 + I2 跨 workspace 副本合法）", () => {
    const uniqueCols = schemaUniqueColumns("testCase");
    expect(uniqueCols).toEqual([["userId", "workspaceId", "centralId"]]);
    // 索引名单源互钉（第三批 Task 3 补排）：常量值 = prisma @@unique 默认
    // 名推导（<table>_<列串>_key）——schema 改列则此处红，常量改名则
    // migration-runner/steps.ts 联动红
    expect(TESTCASE_CENTRAL_UNIQUE_INDEX).toBe(
      `testCase_${uniqueCols[0]!.join("_")}_key`,
    );
    expect(
      stepsText.includes(
        "CREATE UNIQUE INDEX IF NOT EXISTS ${TESTCASE_CENTRAL_UNIQUE_INDEX} ON testCase (userId, workspaceId, centralId)",
      ),
      "steps.ts v18 缺唯一索引 DDL（与 schema @@unique 漂移）",
    ).toBe(true);
    // 单源互钉：steps.ts 三处引常量（import + 在场检查 + DDL）——任一
    // 退回字面量即此处红
    expect(stepsText.match(/TESTCASE_CENTRAL_UNIQUE_INDEX/g)?.length ?? 0).toBe(
      3,
    );
  });

  it("建索引前清重先于索引（ensureRunSessionColumns 先例——存量竞态双行会让 CREATE UNIQUE INDEX 直接炸）", () => {
    const deletePos = stepsText.indexOf("DELETE FROM testCase");
    const indexPos = stepsText.indexOf(
      "CREATE UNIQUE INDEX IF NOT EXISTS ${TESTCASE_CENTRAL_UNIQUE_INDEX}",
    );
    expect(deletePos).toBeGreaterThan(-1);
    expect(indexPos).toBeGreaterThan(deletePos);
  });
});

describe("prisma schema ↔ v19 代码步骤 testCase.configJson 用例级配置列（uitest 工程版批 1 EN1）", () => {
  it("schema configJson String?（可空无默认）↔ steps.ts ensureTestCaseConfigColumn 的 ALTER ADD COLUMN TEXT（代码步骤不走 script/vN 文件面，读 steps.ts 源文本断言——v18 先例）", () => {
    const field = schemaFields("testCase").find((f) => f.name === "configJson");
    expect(field, "schema.prisma model testCase 缺 configJson").toBeDefined();
    expect(field!.type, "configJson 类型应为 String").toBe("String");
    expect(field!.nullable, "configJson 应可空（null=全缺省）").toBe(true);
    expect(field!.attrs.includes("@default(")).toBe(false);
    expect(
      stepsText.includes("ALTER TABLE testCase ADD COLUMN configJson TEXT"),
      "steps.ts v19 缺 configJson 补列 DDL（与 schema 漂移）",
    ).toBe(true);
    // 补列守卫单源互钉：pragma 判列在场短路（幂等重放安全——SQLite ALTER
    // ADD COLUMN 无 IF NOT EXISTS，裸重放会炸）
    expect(
      stepsText.includes("SELECT name FROM pragma_table_info('testCase')"),
      "steps.ts v19 缺 pragma 列存在性守卫",
    ).toBe(true);
  });
});

/** steps.ts 的 v20 段源文本（补列清单 UITEST_DESKTOP_UI_COLUMNS 起到文件
 *  末尾）——v20 的守卫断言只看这一段：v19 的 testCase 守卫与 v20 是同一
 *  字符串，拿整文件 includes 断言等于空断言（删掉 v20 的守卫它也照样绿） */
function v20StepsText(): string {
  const start = stepsText.indexOf("const UITEST_DESKTOP_UI_COLUMNS");
  if (start < 0) {
    throw new Error("steps.ts 缺 v20 补列清单 UITEST_DESKTOP_UI_COLUMNS");
  }
  return stepsText.slice(start);
}

describe("prisma schema ↔ v20 代码步骤（DR 批1：目录、版本历史两表与八列）", () => {
  const added: Array<
    [table: string, name: string, type: string, nullable: boolean, ddl: string]
  > = [
    [
      "testCase",
      "folderId",
      "Int",
      true,
      "ALTER TABLE testCase ADD COLUMN folderId INTEGER",
    ],
    [
      "testCase",
      "priority",
      "Int",
      true,
      "ALTER TABLE testCase ADD COLUMN priority INTEGER",
    ],
    [
      "testCase",
      "lastRunId",
      "Int",
      true,
      "ALTER TABLE testCase ADD COLUMN lastRunId INTEGER",
    ],
    [
      "testCase",
      "lastRunStatus",
      "String",
      true,
      "ALTER TABLE testCase ADD COLUMN lastRunStatus TEXT",
    ],
    [
      "testCase",
      "version",
      "Int",
      false,
      "ALTER TABLE testCase ADD COLUMN version INTEGER NOT NULL DEFAULT 1",
    ],
    [
      "testRun",
      "failureCategory",
      "String",
      true,
      "ALTER TABLE testRun ADD COLUMN failureCategory TEXT",
    ],
    [
      "testRun",
      "datasetIndex",
      "Int",
      true,
      "ALTER TABLE testRun ADD COLUMN datasetIndex INTEGER",
    ],
    [
      "testRun",
      "attempt",
      "Int",
      true,
      "ALTER TABLE testRun ADD COLUMN attempt INTEGER",
    ],
  ];

  it("八个新列：schema 字段（类型/可空/默认值）↔ steps.ts 的 ALTER 语句；两张表补列前都有 pragma 守卫", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(
        field!.attrs.includes("@default("),
        `${name} 的 @default 有无`,
      ).toBe(ddl.includes(" DEFAULT "));
      expect(stepsText.includes(ddl), `steps.ts v20 缺：${ddl}`).toBe(true);
    }
    // 守卫只认 v20 段（v20StepsText 注）：两张表各有一条 pragma 守卫查询
    const v20Text = v20StepsText();
    for (const table of ["testCase", "testRun"]) {
      expect(
        v20Text.includes(`SELECT name FROM pragma_table_info('${table}')`),
        `steps.ts v20 段缺 ${table} 的 pragma 列守卫`,
      ).toBe(true);
    }
  });

  it("testFolder / testCaseVersion：建表列序列与唯一索引、索引对齐（本仓脚本命名约定 <表>_<列>_key / _index）", () => {
    expect(schemaFields("testFolder").map((f) => f.name)).toEqual([
      "id",
      "userId",
      "workspaceId",
      "parentId",
      "name",
      "createdAt",
      "updatedAt",
    ]);
    expect(schemaFields("testCaseVersion").map((f) => f.name)).toEqual([
      "id",
      "userId",
      "caseId",
      "version",
      "source",
      "name",
      "baseUrl",
      "description",
      "tagsJson",
      "stepsJson",
      "configJson",
      "createdAt",
    ]);
    expect(schemaUniqueColumns("testFolder")).toEqual([
      ["userId", "workspaceId", "parentId", "name"],
    ]);
    expect(schemaUniqueColumns("testCaseVersion")).toEqual([
      ["caseId", "version"],
    ]);
    expect(schemaIndexColumns("testFolder")).toEqual([
      ["userId", "workspaceId"],
    ]);
    expect(schemaIndexColumns("testCaseVersion")).toEqual([
      ["userId", "caseId"],
    ]);
    for (const ddl of [
      "CREATE TABLE IF NOT EXISTS testFolder (",
      "CREATE UNIQUE INDEX IF NOT EXISTS testFolder_userId_workspaceId_parentId_name_key ON testFolder (userId, workspaceId, parentId, name)",
      "CREATE INDEX IF NOT EXISTS testFolder_userId_workspaceId_index ON testFolder (userId, workspaceId)",
      "CREATE TABLE IF NOT EXISTS testCaseVersion (",
      "CREATE UNIQUE INDEX IF NOT EXISTS testCaseVersion_caseId_version_key ON testCaseVersion (caseId, version)",
      "CREATE INDEX IF NOT EXISTS testCaseVersion_userId_caseId_index ON testCaseVersion (userId, caseId)",
    ]) {
      expect(stepsText.includes(ddl), `steps.ts v20 缺：${ddl}`).toBe(true);
    }
  });
});

/** steps.ts 的 v21 段源文本（v21 补列清单起到文件末尾）——守卫断言只看这一段，
 *  理由同 v20StepsText */
function v21StepsText(): string {
  const start = stepsText.indexOf("const RUN_INPUT_MEMORY_COLUMNS");
  if (start < 0) {
    throw new Error("steps.ts 缺 v21 补列清单 RUN_INPUT_MEMORY_COLUMNS");
  }
  return stepsText.slice(start);
}

describe("prisma schema ↔ v21 代码步骤（工作流列表第 3 批：运行行的当次输入与降级标记、图的输入预设、两条覆盖索引）", () => {
  const added: Array<
    [table: string, name: string, type: string, nullable: boolean, ddl: string]
  > = [
    [
      "automationRun",
      "inputJson",
      "String",
      true,
      "ALTER TABLE automationRun ADD COLUMN inputJson TEXT",
    ],
    [
      "automationRun",
      "degraded",
      "Boolean",
      false,
      "ALTER TABLE automationRun ADD COLUMN degraded BOOLEAN NOT NULL DEFAULT 0",
    ],
    [
      "graphDefinition",
      "runPresetsJson",
      "String",
      true,
      "ALTER TABLE graphDefinition ADD COLUMN runPresetsJson TEXT",
    ],
  ];

  it("三个新列：schema 字段（类型/可空/默认值）↔ steps.ts 的 ALTER 语句；两张表补列前都有 pragma 守卫", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(
        field!.attrs.includes("@default("),
        `${name} 的 @default 有无`,
      ).toBe(ddl.includes(" DEFAULT "));
      expect(stepsText.includes(ddl), `steps.ts v21 缺：${ddl}`).toBe(true);
    }
    // 守卫只认 v21 段（v21StepsText 注）：两张表各有一条 pragma 守卫查询
    const v21Text = v21StepsText();
    for (const table of ["automationRun", "graphDefinition"]) {
      expect(
        v21Text.includes(`SELECT name FROM pragma_table_info('${table}')`),
        `steps.ts v21 段缺 ${table} 的 pragma 列守卫`,
      ).toBe(true);
    }
  });

  it("两条覆盖索引：automationRun 的 @@index ↔ steps.ts 的 CREATE INDEX（prisma 默认名 <表>_<列>_idx）", () => {
    // automationRun 另有存量的 @@index([taskId]) / @@index([startedAt])（无 map，
    // 同样被 schemaIndexColumns 认领）——只断言含这两条，不比对整份清单。
    // 四列那条 taskId 排第二位：筛 taskId 为空的运行入口分组也能用上它的前缀
    expect(schemaIndexColumns("automationRun")).toEqual(
      expect.arrayContaining([
        ["graphId", "taskId", "triggerType", "startedAt"],
        ["taskId", "startedAt"],
      ]),
    );
    for (const ddl of [
      "CREATE INDEX IF NOT EXISTS automationRun_graphId_taskId_triggerType_startedAt_idx ON automationRun (graphId, taskId, triggerType, startedAt)",
      "CREATE INDEX IF NOT EXISTS automationRun_taskId_startedAt_idx ON automationRun (taskId, startedAt)",
    ]) {
      expect(v21StepsText().includes(ddl), `steps.ts v21 缺：${ddl}`).toBe(
        true,
      );
    }
  });
});

describe("prisma schema ↔ v22 代码步骤（工作流版本历史：graphDefinitionVersion 表与两个索引）", () => {
  it("建表列逐列对齐（列名序列 / 类型 / 可空性 / 自增主键 / 默认值）；两个索引的列组与建索引语句对齐（唯一索引是 Prisma 缺省名 _key、非唯一索引沿 v20 testCaseVersion 的先例叫 _index——Prisma 对无 map: 的 @@index 缺省是 _idx）", () => {
    expectColumnsAligned("graphDefinitionVersion", stepsText);
    expect(schemaUniqueColumns("graphDefinitionVersion")).toEqual([
      ["graphId", "version"],
    ]);
    expect(schemaIndexColumns("graphDefinitionVersion")).toEqual([
      ["userId", "graphId"],
    ]);
    for (const ddl of [
      "CREATE UNIQUE INDEX IF NOT EXISTS graphDefinitionVersion_graphId_version_key ON graphDefinitionVersion (graphId, version)",
      "CREATE INDEX IF NOT EXISTS graphDefinitionVersion_userId_graphId_index ON graphDefinitionVersion (userId, graphId)",
    ]) {
      expect(stepsText.includes(ddl), `steps.ts v22 缺：${ddl}`).toBe(true);
    }
  });
});

/** steps.ts 的 v23 段源文本（v23 补列清单起到文件末尾）——守卫断言只看这一段，
 *  理由同 v20StepsText */
function v23StepsText(): string {
  const start = stepsText.indexOf("const GRAPH_TEAM_LIBRARY_COLUMNS");
  if (start < 0) {
    throw new Error("steps.ts 缺 v23 补列清单 GRAPH_TEAM_LIBRARY_COLUMNS");
  }
  return stepsText.slice(start);
}

describe("prisma schema ↔ v23 代码步骤（工作流团队共享：graphDefinition 三个镜像列与防并发双拉唯一索引）", () => {
  const added: Array<
    [table: string, name: string, type: string, nullable: boolean, ddl: string]
  > = [
    [
      "graphDefinition",
      "centralId",
      "String",
      true,
      "ALTER TABLE graphDefinition ADD COLUMN centralId TEXT",
    ],
    [
      "graphDefinition",
      "centralVersion",
      "Int",
      true,
      "ALTER TABLE graphDefinition ADD COLUMN centralVersion INTEGER",
    ],
    [
      "graphDefinition",
      "lastSyncedLocalVersion",
      "Int",
      true,
      "ALTER TABLE graphDefinition ADD COLUMN lastSyncedLocalVersion INTEGER",
    ],
  ];

  it("三个镜像列：schema 字段（类型/可空/默认值）↔ steps.ts 的 ALTER 语句；补列前有 pragma 守卫", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(
        field!.attrs.includes("@default("),
        `${name} 的 @default 有无`,
      ).toBe(ddl.includes(" DEFAULT "));
      expect(stepsText.includes(ddl), `steps.ts v23 缺：${ddl}`).toBe(true);
    }
    // 守卫只认 v23 段（v20StepsText 注）：graphDefinition 有一条 pragma 守卫查询
    expect(
      v23StepsText().includes(
        "SELECT name FROM pragma_table_info('graphDefinition')",
      ),
      "steps.ts v23 段缺 graphDefinition 的 pragma 列守卫",
    ).toBe(true);
  });

  it("防并发双拉唯一索引：@@unique([userId, centralId]) ↔ steps.ts 的 CREATE UNIQUE INDEX（Prisma 缺省名 <表>_<列串>_key、无 map:）；原有的 userId 索引行不动", () => {
    expect(schemaUniqueColumns("graphDefinition")).toEqual([
      ["userId", "centralId"],
    ]);
    // v1 快照建的是 graphDefinition_userId_index（快照不回写）——schema 的 map 名必须留在原位
    expect(modelBlock("graphDefinition")).toContain(
      '@@index([userId], map: "graphDefinition_userId_index")',
    );
    for (const ddl of [
      "CREATE UNIQUE INDEX IF NOT EXISTS graphDefinition_userId_centralId_key ON graphDefinition (userId, centralId)",
    ]) {
      expect(stepsText.includes(ddl), `steps.ts v23 缺：${ddl}`).toBe(true);
      expect(v23StepsText().includes(ddl), `steps.ts v23 段缺：${ddl}`).toBe(
        true,
      );
    }
  });
});

/** steps.ts 的 v24 段源文本（v24 补列清单起到文件末尾）——守卫断言只看这一段，
 *  理由同 v20StepsText */
function v24StepsText(): string {
  const start = stepsText.indexOf("const UITEST_AI_JUDGMENT_COLUMNS");
  if (start < 0) {
    throw new Error("steps.ts 缺 v24 补列清单 UITEST_AI_JUDGMENT_COLUMNS");
  }
  return stepsText.slice(start);
}

describe("prisma schema ↔ v24 代码步骤（uitest AI 判定：testStepResult 复核结论两列与 testRun 诊断文本一列）", () => {
  const added: Array<
    [table: string, name: string, type: string, nullable: boolean, ddl: string]
  > = [
    [
      "testStepResult",
      "reviewStatus",
      "String",
      true,
      "ALTER TABLE testStepResult ADD COLUMN reviewStatus TEXT",
    ],
    [
      "testStepResult",
      "reviewText",
      "String",
      true,
      "ALTER TABLE testStepResult ADD COLUMN reviewText TEXT",
    ],
    [
      "testRun",
      "diagnosisText",
      "String",
      true,
      "ALTER TABLE testRun ADD COLUMN diagnosisText TEXT",
    ],
  ];

  it("三列：schema 字段（类型/可空/默认值）↔ steps.ts 的 ALTER 语句；两张表补列前都有 pragma 守卫", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(
        field!.attrs.includes("@default("),
        `${name} 的 @default 有无`,
      ).toBe(ddl.includes(" DEFAULT "));
      expect(stepsText.includes(ddl), `steps.ts v24 缺：${ddl}`).toBe(true);
    }
    // 守卫只认 v24 段（v20StepsText 注）：两张表各有一条 pragma 守卫查询
    const v24Text = v24StepsText();
    for (const table of ["testStepResult", "testRun"]) {
      expect(
        v24Text.includes(`SELECT name FROM pragma_table_info('${table}')`),
        `steps.ts v24 段缺 ${table} 的 pragma 列守卫`,
      ).toBe(true);
    }
  });
});

/** steps.ts 的 v25 段源文本（v25 补列清单起到文件末尾）——守卫断言只看这一段，
 *  理由同 v20StepsText */
function v25StepsText(): string {
  const start = stepsText.indexOf("const COMPACTION_KEPT_WINDOW_COLUMNS");
  if (start < 0) {
    throw new Error("steps.ts 缺 v25 补列清单 COMPACTION_KEPT_WINDOW_COLUMNS");
  }
  return stepsText.slice(start);
}

describe("prisma schema ↔ v25 代码步骤（会话压缩加固批 2：session 两个保留窗口列）", () => {
  const added: Array<
    [table: string, name: string, type: string, nullable: boolean, ddl: string]
  > = [
    [
      "session",
      "compactedKeptFromId",
      "Int",
      true,
      "ALTER TABLE session ADD COLUMN compactedKeptFromId INTEGER",
    ],
    [
      "session",
      "compactedKeptToId",
      "Int",
      true,
      "ALTER TABLE session ADD COLUMN compactedKeptToId INTEGER",
    ],
  ];

  it("两个保留窗口列：schema 字段（类型/可空/默认值）↔ v25 段的 ALTER 语句", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(
        field!.attrs.includes("@default("),
        `${name} 的 @default 有无`,
      ).toBe(ddl.includes(" DEFAULT "));
      // ALTER 只认 v25 段（v23 段读的是整个文件）：两列的 DDL 出现在这里才算数
      expect(v25StepsText().includes(ddl), `steps.ts v25 段缺：${ddl}`).toBe(
        true,
      );
    }
  });

  it("补列前有 pragma 守卫：v25 段含 session 的列存在性查询", () => {
    // 守卫只认 v25 段（v20StepsText 注，v20–v23 同法）：与两条 ALTER 同在
    // v25 补列清单里才算数，别的步骤碰巧带同一句不算
    expect(
      v25StepsText().includes("SELECT name FROM pragma_table_info('session')"),
      "steps.ts v25 段缺 session 的 pragma 列守卫",
    ).toBe(true);
  });
});
