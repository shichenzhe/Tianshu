// 审批消费批 Task 1：approvalPending argsDigest「schema/迁移成对」契约锚
// （C2 批 migration-graph-keys.spec 同款形态）——主 schema（SQLite 单源）、
// SQLite 迁移 7a_、PG 派生迁移三面列名一致且 nullable（重放/续跑缺席参数
// 场景恒 NULL）。迁移 SQL 断言代替跑真迁移（临时库面由 db push 以 schema
// 为单一事实源覆盖——test-db.ts 头注释口径），防漂移靠本锚：任一面缺列/
// 改名即红。（目录名原 13_——迁移按目录名字典序应用，本迁移 ALTER 依赖
// 7_ 建表，2026-11-30 改名 7a_ 排到 7_ 后，头注释详。）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/core/ → 上两级；derive-pg.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/7a_approval_args_digest/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/7a_approval_args_digest/migration.sql',
);

const EXPECTED_ALTER = 'ADD COLUMN "argsDigest" TEXT';
const EXPECTED_INDEX = [
  'CREATE INDEX IF NOT EXISTS "approvalPending_sessionId_toolName_argsDigest_idx"',
  'ON "approvalPending" ("sessionId", "toolName", "argsDigest")',
];

describe('approvalPending argsDigest 迁移成对（审批消费批 T1）', () => {
  it('schema 主源列在场且可空（SQLite 单源）', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    const model = schema.match(/model ApprovalPending \{[\s\S]*?\n\}/);
    expect(model).not.toBeNull();
    expect(model![0]).toMatch(/argsDigest\s+String\?/);
    expect(model![0]).toMatch(/@@index\(\[sessionId, toolName, argsDigest\]\)/);
  });

  it('PG 派生 schema 成对：列与复合索引在场', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/pg/schema.prisma'),
      'utf8',
    );
    const model = schema.match(/model ApprovalPending \{[\s\S]*?\n\}/);
    expect(model).not.toBeNull();
    expect(model![0]).toMatch(/argsDigest\s+String\?/);
    expect(model![0]).toMatch(/@@index\(\[sessionId, toolName, argsDigest\]\)/);
  });

  it('SQLite 迁移成对：ALTER 与复合索引在场', () => {
    const sql = readFileSync(SQLITE_MIGRATION, 'utf8');
    expect(sql).toContain(`ALTER TABLE "approvalPending" ${EXPECTED_ALTER}`);
    for (const fragment of EXPECTED_INDEX) {
      expect(sql).toContain(fragment);
    }
  });

  it('PG 迁移成对：ALTER 与复合索引在场（方言变体同语义）', () => {
    const sql = readFileSync(PG_MIGRATION, 'utf8');
    expect(sql).toContain(`ALTER TABLE "approvalPending" ${EXPECTED_ALTER}`);
    for (const fragment of EXPECTED_INDEX) {
      expect(sql).toContain(fragment);
    }
  });
});
