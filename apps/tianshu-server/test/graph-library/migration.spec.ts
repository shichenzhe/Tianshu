// 工作流团队共享 graphLibrary（设计 2026-12-28）Task 1：CentralGraph /
// CentralGraphVersion「schema/迁移成对」契约锚——主 schema（SQLite 单源）、
// SQLite 迁移 19_graph_team_library、PG 派生迁移三面一致（表/列/索引/
// nullable/默认值）。迁移 SQL 断言代替跑真迁移（migration-llm-calibration
// .spec 同款——临时库面由 db push 以 schema 为单一事实源覆盖），防漂移靠
// 本锚：任一面缺列/改名/丢默认值即红。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/graph-library/ → 上两级；migration-llm-calibration.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/19_graph_team_library/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/19_graph_team_library/migration.sql',
);

// 设计 §5.1 逐列清单
const CENTRAL_GRAPH_COLUMNS = [
  'id',
  'name',
  'description',
  'graphJson',
  'tagsJson',
  'refsJson',
  'version',
  'createdByMemberId',
  'lastModifiedByMemberId',
  'lastModifiedAt',
  'createdAt',
  'updatedAt',
];
const CENTRAL_GRAPH_VERSION_COLUMNS = [
  'id',
  'graphId',
  'version',
  'name',
  'description',
  'graphJson',
  'refsJson',
  'modifiedByMemberId',
  'modifiedAt',
];

// 取 model 块体（无嵌套花括号，闭于行首 `}`）
function modelBlock(schema: string, name: string): string {
  const m = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`model ${name} not found in schema.prisma`);
  return m[1];
}

// 取 CREATE TABLE 块体（闭于 `);`）
function tableBlock(sql: string, table: string): string {
  const m = sql.match(
    new RegExp(`CREATE TABLE "${table}" \\([\\s\\S]*?\\n\\);`),
  );
  if (!m) throw new Error(`CREATE TABLE "${table}" missing`);
  return m[0];
}

describe('graphLibrary 中心库两表迁移成对（工作流团队共享 T1，设计 2026-12-28）', () => {
  it('schema 主源两模型在场且逐列齐（refsJson 默认 []、version 默认 1、两索引）', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    const graph = modelBlock(schema, 'CentralGraph');
    const graphVersion = modelBlock(schema, 'CentralGraphVersion');
    for (const col of CENTRAL_GRAPH_COLUMNS) {
      expect(graph).toMatch(new RegExp(`^\\s*${col}\\s+\\S`, 'm'));
    }
    for (const col of CENTRAL_GRAPH_VERSION_COLUMNS) {
      expect(graphVersion).toMatch(new RegExp(`^\\s*${col}\\s+\\S`, 'm'));
    }
    // 形态锚：nullable / 默认值 / 时间戳 / 索引（设计 §5.1 逐项）
    expect(graph).toMatch(/description\s+String\?/);
    expect(graph).toMatch(/tagsJson\s+String\?/);
    expect(graph).toMatch(/refsJson\s+String\s+@default\("\[\]"\)/);
    expect(graph).toMatch(/version\s+Int\s+@default\(1\)/);
    expect(graph).toMatch(/lastModifiedAt\s+DateTime\s+@default\(now\(\)\)/);
    expect(graph).toMatch(/createdAt\s+DateTime\s+@default\(now\(\)\)/);
    expect(graph).toMatch(/updatedAt\s+DateTime\s+@updatedAt/);
    expect(graph).toContain('@@index([lastModifiedAt])');
    expect(graphVersion).toMatch(/description\s+String\?/);
    expect(graphVersion).toMatch(/modifiedAt\s+DateTime\s+@default\(now\(\)\)/);
    expect(graphVersion).toContain('@@index([graphId, version])');
  });

  it('SQLite 迁移成对：两表 + 列/nullable/默认值 + 两普通索引在场', () => {
    const sql = readFileSync(SQLITE_MIGRATION, 'utf8');
    const graph = tableBlock(sql, 'CentralGraph');
    const graphVersion = tableBlock(sql, 'CentralGraphVersion');
    // CentralGraph：12 列（description/tagsJson nullable，其余 NOT NULL）
    expect(graph).toContain('"id" TEXT NOT NULL PRIMARY KEY');
    expect(graph).toContain('"name" TEXT NOT NULL');
    expect(graph).toContain('"description" TEXT');
    expect(graph).not.toContain('"description" TEXT NOT NULL');
    expect(graph).toContain('"graphJson" TEXT NOT NULL');
    expect(graph).toContain('"tagsJson" TEXT');
    expect(graph).not.toContain('"tagsJson" TEXT NOT NULL');
    expect(graph).toContain(`"refsJson" TEXT NOT NULL DEFAULT '[]'`);
    expect(graph).toContain('"version" INTEGER NOT NULL DEFAULT 1');
    expect(graph).toContain('"createdByMemberId" TEXT NOT NULL');
    expect(graph).toContain('"lastModifiedByMemberId" TEXT NOT NULL');
    expect(graph).toContain(
      '"lastModifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    expect(graph).toContain(
      '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    expect(graph).toContain('"updatedAt" DATETIME NOT NULL');
    // CentralGraphVersion：9 列（description nullable；refsJson 无默认值）
    expect(graphVersion).toContain('"id" TEXT NOT NULL PRIMARY KEY');
    expect(graphVersion).toContain('"graphId" TEXT NOT NULL');
    expect(graphVersion).toContain('"version" INTEGER NOT NULL');
    expect(graphVersion).toContain('"name" TEXT NOT NULL');
    expect(graphVersion).toContain('"description" TEXT');
    expect(graphVersion).not.toContain('"description" TEXT NOT NULL');
    expect(graphVersion).toContain('"graphJson" TEXT NOT NULL');
    expect(graphVersion).toContain('"refsJson" TEXT NOT NULL');
    expect(graphVersion).not.toContain('"refsJson" TEXT NOT NULL DEFAULT');
    expect(graphVersion).toContain('"modifiedByMemberId" TEXT NOT NULL');
    expect(graphVersion).toContain(
      '"modifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    // 两普通索引（{table}_{field}_idx 命名同 prisma 生成形态）
    expect(sql).toContain(
      'CREATE INDEX "CentralGraph_lastModifiedAt_idx" ON "CentralGraph"("lastModifiedAt")',
    );
    expect(sql).toContain(
      'CREATE INDEX "CentralGraphVersion_graphId_version_idx" ON "CentralGraphVersion"("graphId", "version")',
    );
  });

  it('PG 迁移成对：两表（TIMESTAMP(3) 方言变体同语义）+ 列/nullable/默认值 + 两索引在场', () => {
    const sql = readFileSync(PG_MIGRATION, 'utf8');
    const graph = tableBlock(sql, 'CentralGraph');
    const graphVersion = tableBlock(sql, 'CentralGraphVersion');
    expect(graph).toContain('"id" TEXT NOT NULL');
    expect(graph).toContain(
      'CONSTRAINT "CentralGraph_pkey" PRIMARY KEY ("id")',
    );
    expect(graph).toContain('"name" TEXT NOT NULL');
    expect(graph).toContain('"description" TEXT');
    expect(graph).not.toContain('"description" TEXT NOT NULL');
    expect(graph).toContain('"graphJson" TEXT NOT NULL');
    expect(graph).toContain('"tagsJson" TEXT');
    expect(graph).not.toContain('"tagsJson" TEXT NOT NULL');
    expect(graph).toContain(`"refsJson" TEXT NOT NULL DEFAULT '[]'`);
    expect(graph).toContain('"version" INTEGER NOT NULL DEFAULT 1');
    expect(graph).toContain('"createdByMemberId" TEXT NOT NULL');
    expect(graph).toContain('"lastModifiedByMemberId" TEXT NOT NULL');
    expect(graph).toContain(
      '"lastModifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    expect(graph).toContain(
      '"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    expect(graph).toContain('"updatedAt" TIMESTAMP(3) NOT NULL');
    expect(graphVersion).toContain('"id" TEXT NOT NULL');
    expect(graphVersion).toContain(
      'CONSTRAINT "CentralGraphVersion_pkey" PRIMARY KEY ("id")',
    );
    expect(graphVersion).toContain('"graphId" TEXT NOT NULL');
    expect(graphVersion).toContain('"version" INTEGER NOT NULL');
    expect(graphVersion).toContain('"name" TEXT NOT NULL');
    expect(graphVersion).toContain('"description" TEXT');
    expect(graphVersion).not.toContain('"description" TEXT NOT NULL');
    expect(graphVersion).toContain('"graphJson" TEXT NOT NULL');
    expect(graphVersion).toContain('"refsJson" TEXT NOT NULL');
    expect(graphVersion).not.toContain('"refsJson" TEXT NOT NULL DEFAULT');
    expect(graphVersion).toContain('"modifiedByMemberId" TEXT NOT NULL');
    expect(graphVersion).toContain(
      '"modifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "CentralGraph_lastModifiedAt_idx" ON "CentralGraph"("lastModifiedAt")',
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "CentralGraphVersion_graphId_version_idx" ON "CentralGraphVersion"("graphId", "version")',
    );
  });
});
