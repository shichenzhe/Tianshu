// 工作流团队共享移动端接入批（2026-12-30）：GraphDefinition 镜像三列
// 「schema/迁移成对」契约锚（migration.spec 同款手法，T1 先例）——主 schema
// （SQLite 单源）、SQLite 迁移 20_graph_team_library_mirror、PG 派生迁移
// 三面一致（三列/nullable/唯一索引名）。迁移 SQL 断言代替跑真迁移（临时库
// 面由 db push 以 schema 为单一事实源覆盖），任一面缺列/改名/丢索引即红。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/graph-library/ → 上两级；migration.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/20_graph_team_library_mirror/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/20_graph_team_library_mirror/migration.sql',
);

// 设计 §7.1 逐列清单（桌面 v23 同形态）
const MIRROR_COLUMNS = [
  'centralId',
  'centralVersion',
  'lastSyncedLocalVersion',
];

/** 两面共用断言体（方言差只在 NULL 语义注释，SQL 形态两端逐字一致） */
function assertMirrorMigration(sql: string): void {
  expect(sql).toContain(
    'ALTER TABLE "graphDefinition" ADD COLUMN "centralId" TEXT;',
  );
  expect(sql).toContain(
    'ALTER TABLE "graphDefinition" ADD COLUMN "centralVersion" INTEGER;',
  );
  expect(sql).toContain(
    'ALTER TABLE "graphDefinition" ADD COLUMN "lastSyncedLocalVersion" INTEGER;',
  );
  // 防并发双拉唯一索引（桌面 v23 同名）
  expect(sql).toContain(
    'CREATE UNIQUE INDEX "graphDefinition_userId_centralId_key" ON "graphDefinition"("userId", "centralId");',
  );
}

describe('graphLibrary 镜像三列迁移成对（移动端接入批 2026-12-30）', () => {
  it('schema 主源 GraphDefinition 三列在场且 nullable（String? / Int?）+ @@unique([userId, centralId]) 显式 map', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    const m = schema.match(/model GraphDefinition \{([\s\S]*?)\n\}/);
    expect(m).not.toBeNull();
    const graph = m![1];
    for (const col of MIRROR_COLUMNS) {
      expect(graph).toMatch(new RegExp(`^\\s*${col}\\s+\\S+\\?`, 'm'));
    }
    expect(graph).toMatch(/centralId\s+String\?/);
    expect(graph).toMatch(/centralVersion\s+Int\?/);
    expect(graph).toMatch(/lastSyncedLocalVersion\s+Int\?/);
    expect(graph).toContain('@@unique([userId, centralId]');
    expect(graph).toContain('"graphDefinition_userId_centralId_key"');
  });

  it.each([
    { kind: 'SQLite', path: SQLITE_MIGRATION },
    { kind: 'PG', path: PG_MIGRATION },
  ])('$kind 迁移成对：三列 ALTER + 唯一索引在场', (face) => {
    const sql = readFileSync(face.path, 'utf8');
    assertMirrorMigration(sql);
  });
});
