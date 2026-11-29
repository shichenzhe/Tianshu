// B4 批 Task 5：llmCallEvent 缓存计量两列「schema/迁移成对」契约锚——
// 主 schema（SQLite 单源）、PG 派生迁移、SQLite 迁移三面列名一致且
// nullable（旧块/非缓存族无计量面）。迁移 SQL 断言代替跑真迁移（临时库
// 面由 db push 以 schema 为单一事实源覆盖——test-db.ts 头注释口径），
// 防漂移靠本锚：任一面缺列/改名即红。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/core/ → 上两级；derive-pg.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/9_llm_call_cache_tokens/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/9_llm_call_cache_tokens/migration.sql',
);

const expectColumns = (sql: string, label: string): void => {
  // jest 版 expect 不收断言消息参（@types/jest 形态）——缺列时报 diff 自明
  expect(`${label}: ${sql}`).toContain('ADD COLUMN "cacheReadTokens" INTEGER');
  expect(`${label}: ${sql}`).toContain(
    'ADD COLUMN "cacheCreationTokens" INTEGER',
  );
};

describe('llmCallEvent 缓存计量迁移成对（B4 T5）', () => {
  it('schema 主源两列在场且可空（SQLite 单源）', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    expect(schema).toMatch(
      /model llmCallEvent \{[\s\S]*?cacheReadTokens\s+Int\?/,
    );
    expect(schema).toMatch(
      /model llmCallEvent \{[\s\S]*?cacheCreationTokens\s+Int\?/,
    );
  });

  it('SQLite 迁移成对：两 ALTER 在场', () => {
    expectColumns(readFileSync(SQLITE_MIGRATION, 'utf8'), 'SQLite 迁移');
  });

  it('PG 迁移成对：两 ALTER 在场（方言变体同语义）', () => {
    expectColumns(readFileSync(PG_MIGRATION, 'utf8'), 'PG 迁移');
  });
});
