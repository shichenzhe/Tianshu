// 校准持久化批 Task 3：llmCalibration 「schema/迁移成对」契约锚——主
// schema（SQLite 单源）、PG 派生迁移、SQLite 迁移三面一致（表/列/具名
// 唯一索引）。迁移 SQL 断言代替跑真迁移（migration-cache-tokens.spec
// 同款——临时库面由 db push 以 schema 为单一事实源覆盖，test-db.ts 头
// 注释口径），防漂移靠本锚：任一面缺列/改名即红。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/core/ → 上两级；migration-cache-tokens.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/17_llm_calibration/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/17_llm_calibration/migration.sql',
);

describe('llmCalibration 校准状态迁移成对（校准持久化批 T3）', () => {
  it('schema 主源模型在场且七字段齐（SQLite 单源——familyKey 唯一/ratio Float/@updatedAt）', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    expect(schema).toMatch(
      /model llmCalibration \{[\s\S]*?familyKey\s+String\s+@unique/,
    );
    expect(schema).toMatch(/model llmCalibration \{[\s\S]*?samples\s+Int\b/);
    expect(schema).toMatch(/model llmCalibration \{[\s\S]*?ratio\s+Float\b/);
    expect(schema).toMatch(
      /model llmCalibration \{[\s\S]*?updatedAt\s+DateTime @updatedAt/,
    );
  });

  it('SQLite 迁移成对：建表 + 族键唯一索引在场', () => {
    const sql = readFileSync(SQLITE_MIGRATION, 'utf8');
    expect(sql).toContain('CREATE TABLE "llmCalibration"');
    expect(sql).toContain('"familyKey" TEXT NOT NULL');
    expect(sql).toContain('"samples" INTEGER NOT NULL');
    expect(sql).toContain('"ratio" REAL NOT NULL');
    expect(sql).toContain('"updatedAt" DATETIME NOT NULL');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "llmCalibration_familyKey_key" ON "llmCalibration"("familyKey")',
    );
  });

  it('PG 迁移成对：建表（SERIAL/DOUBLE PRECISION 方言变体同语义）+ 族键唯一索引在场', () => {
    const sql = readFileSync(PG_MIGRATION, 'utf8');
    expect(sql).toContain('CREATE TABLE "llmCalibration"');
    expect(sql).toContain('"id" SERIAL NOT NULL');
    expect(sql).toContain('"ratio" DOUBLE PRECISION NOT NULL');
    expect(sql).toContain('"updatedAt" TIMESTAMP(3) NOT NULL');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "llmCalibration_familyKey_key" ON "llmCalibration"("familyKey")',
    );
  });
});
