// C2 批 Task 1：llmCallEvent/toolCallEvent 图三关联键「schema/迁移成对」
// 契约锚——主 schema（SQLite 单源）、SQLite 迁移、PG 派生迁移三面列名
// 一致且 nullable（chat/automation 场景恒 NULL，graph per-step 事件挂节点
// 用）。迁移 SQL 断言代替跑真迁移（临时库面由 db push 以 schema 为单一
// 事实源覆盖——test-db.ts 头注释口径），防漂移靠本锚：任一面缺列/改名
// 即红。B4 批 migration-cache-tokens.spec 同款形态。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// server 根（test/core/ → 上两级；derive-pg.spec 同款）
const PROJECT_ROOT = join(__dirname, '..', '..');

const SQLITE_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/migrations/11_monitor_graph_keys/migration.sql',
);
const PG_MIGRATION = join(
  PROJECT_ROOT,
  'prisma/pg/migrations/11_monitor_graph_keys/migration.sql',
);

// 两表 × 三键的 ALTER 断言面（列名/类型两端一致）
const EXPECTED_ALTERS = [
  'ADD COLUMN "graphRunId" INTEGER',
  'ADD COLUMN "graphNodeId" TEXT',
  'ADD COLUMN "nodeRound" INTEGER',
];

const expectTableColumns = (
  sql: string,
  table: string,
  label: string,
): void => {
  // jest 版 expect 不收断言消息参（@types/jest 形态）——缺列时报 diff 自明
  for (const alter of EXPECTED_ALTERS) {
    expect(`${label}: ${sql}`).toContain(`ALTER TABLE "${table}" ${alter}`);
  }
};

describe('事件表图三关联键迁移成对（C2 T1）', () => {
  it('schema 主源两表六列在场且可空（SQLite 单源）', () => {
    const schema = readFileSync(
      join(PROJECT_ROOT, 'prisma/schema.prisma'),
      'utf8',
    );
    for (const table of ['llmCallEvent', 'toolCallEvent']) {
      const model = schema.match(
        new RegExp(`model ${table} \\{[\\s\\S]*?\\n\\}`),
      );
      expect(model).not.toBeNull();
      expect(model![0]).toMatch(/graphRunId\s+Int\?/);
      expect(model![0]).toMatch(/graphNodeId\s+String\?/);
      expect(model![0]).toMatch(/nodeRound\s+Int\?/);
    }
  });

  it('SQLite 迁移成对：两表六 ALTER 在场', () => {
    const sql = readFileSync(SQLITE_MIGRATION, 'utf8');
    expectTableColumns(sql, 'llmCallEvent', 'SQLite 迁移');
    expectTableColumns(sql, 'toolCallEvent', 'SQLite 迁移');
  });

  it('PG 迁移成对：两表六 ALTER 在场（方言变体同语义）', () => {
    const sql = readFileSync(PG_MIGRATION, 'utf8');
    expectTableColumns(sql, 'llmCallEvent', 'PG 迁移');
    expectTableColumns(sql, 'toolCallEvent', 'PG 迁移');
  });
});
