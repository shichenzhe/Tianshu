// 审批消费批 Task 2：approvalPending sessionId 单列索引收编契约锚
// （migration-approval-args-digest.spec 同款形态）——T1 复合索引
// (sessionId, toolName, argsDigest) 落位后，最左前缀覆盖使单列索引冗余，
// 双端迁移成对 DROP（强制输入）。schema 两面（SQLite 单源 + PG 派生）与
// 迁移 7b_ 两面断言：复合索引在场、单列已从 schema 撤且迁移含幂等 DROP。
// 迁移 SQL 断言代替跑真迁移（test-db.ts 头注释口径），任一面漂移即红。
// （目录名原 14_——字典序依赖 7a_ 后落，2026-11-30 改名 7b_，头注释详。）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/core/ → 上两级）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/7b_approval_index_collapse/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/7b_approval_index_collapse/migration.sql',
);

const EXPECTED_DROP = 'DROP INDEX IF EXISTS "approvalPending_sessionId_idx"';
const EXPECTED_COMPOSITE = '@@index([sessionId, toolName, argsDigest])';

describe('approvalPending sessionId 单列索引收编成对（审批消费批 T2）', () => {
  it('schema 主源：复合索引在场，单列索引已撤（SQLite 单源）', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    const model = schema.match(/model ApprovalPending \{[\s\S]*?\n\}/);
    expect(model).not.toBeNull();
    expect(model![0]).toContain(EXPECTED_COMPOSITE);
    expect(model![0]).not.toMatch(/@@index\(\[sessionId\]\)/);
  });

  it('PG 派生 schema 成对：复合索引在场，单列索引已撤', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/pg/schema.prisma'),
      'utf8',
    );
    const model = schema.match(/model ApprovalPending \{[\s\S]*?\n\}/);
    expect(model).not.toBeNull();
    expect(model![0]).toContain(EXPECTED_COMPOSITE);
    expect(model![0]).not.toMatch(/@@index\(\[sessionId\]\)/);
  });

  it('SQLite 迁移成对：幂等 DROP 单列索引', () => {
    const sql = readFileSync(SQLITE_MIGRATION, 'utf8');
    expect(sql).toContain(EXPECTED_DROP);
  });

  it('PG 迁移成对：幂等 DROP 单列索引（方言变体同语义）', () => {
    const sql = readFileSync(PG_MIGRATION, 'utf8');
    expect(sql).toContain(EXPECTED_DROP);
  });
});
