// 会话压缩加固批 2（设计 2026-12-30-session-compaction-hardening §6 CH11）：session
// 表保留窗口两列「schema/迁移成对」契约锚（migration-mirror.spec 同款手法）——
// 主 schema（SQLite 单源）、PG 派生 schema、SQLite 迁移 21_compaction_kept_window、
// PG 派生迁移四面的两列名 / nullable / 目录同名 / SQL 形态逐字一致。迁移 SQL
// 断言代替跑真迁移（临时库面由 db push 以 schema 为单一事实源覆盖），任一面
// 缺列 / 改名 / 带 NOT NULL 或默认值 / 一端缺席即红。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/core/ → 上两级；derive-pg.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

// 两端迁移目录同名：两面都经同一个目录名拼路径——任一端缺席即读文件失败
// （目录名集成对由 check:migrations 另守）
const MIGRATION_DIR = '21_compaction_kept_window';

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations',
  MIGRATION_DIR,
  'migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations',
  MIGRATION_DIR,
  'migration.sql',
);

// 保留窗口两列（桌面 v25 同形态；桌面开发期原编号 v24）
const KEPT_WINDOW_COLUMNS = ['compactedKeptFromId', 'compactedKeptToId'];

/** model 块体（无嵌套花括号，闭于行首 `}`；表不在场即红） */
function modelBlock(schema: string, name: string): string {
  const m = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
  expect(m).not.toBeNull();
  return m![1];
}

/** 迁移文件的语句序列：去掉注释与空行——文件头的中文注释两端措辞可不同，
 *  语句须逐字一致（本迁移两端都是裸可空整数列，没有方言差） */
function statementsOf(sql: string): string[] {
  return sql
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('--'));
}

describe('session 保留窗口两列迁移成对（会话压缩加固批 2）', () => {
  it.each([
    { kind: 'schema 主源', path: join(PROJECT_ROOT, 'prisma/schema.prisma') },
    {
      kind: 'PG 派生 schema',
      path: join(PROJECT_ROOT, 'prisma/pg/schema.prisma'),
    },
  ])('$kind：SessionRecord 两列在场且 nullable（Int?）', (face) => {
    const session = modelBlock(
      readFileSync(face.path, 'utf8'),
      'SessionRecord',
    );
    for (const col of KEPT_WINDOW_COLUMNS) {
      expect(session).toMatch(new RegExp(`^\\s*${col}\\s+Int\\?`, 'm'));
    }
  });

  it.each([
    { kind: 'SQLite', path: SQLITE_MIGRATION },
    { kind: 'PG', path: PG_MIGRATION },
  ])('$kind 迁移：两列 ALTER 在场、可空且无默认值（只加列不回填）', (face) => {
    const statements = statementsOf(readFileSync(face.path, 'utf8')).join('\n');
    for (const col of KEPT_WINDOW_COLUMNS) {
      expect(statements).toContain(
        `ALTER TABLE "session" ADD COLUMN "${col}" INTEGER;`,
      );
    }
    expect(statements).not.toMatch(/NOT NULL|DEFAULT/);
  });

  it('两端目录同名、语句逐字一致（注释头之外无方言差）', () => {
    expect(statementsOf(readFileSync(PG_MIGRATION, 'utf8'))).toEqual(
      statementsOf(readFileSync(SQLITE_MIGRATION, 'utf8')),
    );
  });
});
