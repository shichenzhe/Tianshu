import { engineOf, overriddenDbUrl, type DbEngine } from './db-url';

/**
 * 图运行节点详情表建表（图执行留痕去会话化 2026-10-28，终审 C2）：
 * 启动幂等补建——ensureDatabase 的 migrate deploy 只覆盖「缺库/空壳
 * 首启」，存量部署升级库就绪即跳过（快路径），graphRunNode 建表无路径
 * （图执行 no such table 100% run failed、删图/删任务事务首句 deleteMany
 * 抛错回滚、retention 持续报错）。DDL 与 mirror electron/commons/
 * prisma-client.ts 的 ensureGraphRunNodeTable 逐字同源；schema.prisma
 * 模型保留（新库 0_init 基线迁移建表用）。须在 ensureDatabase 之后调用。
 * C3-b（A3 批 Task 5，2026-11-25）：加 round 列 + 唯一键三列化
 * (runId, nodeId, round)——环图重入逐轮落新行；存量库补列走 pragma
 * 判缺 → ALTER ADD（默认 1 回填旧行即首轮），旧二列唯一索引拆除重建
 * 为三列（与 6_graph_run_node_round 增量迁移同款 DDL）。
 */
/** 结构最小面：仅需执行原生 DDL/探测（PrismaService / 测试桩同构满足） */
interface RawExecutor {
  $executeRawUnsafe(sql: string): Promise<number>;
  /** 列存在性探测（pragma_table_info 列名清单；PrismaService 泛型签名
   * 对本具体形天然可赋值） */
  $queryRawUnsafe(sql: string): Promise<Array<{ name: string }>>;
}

export async function ensureGraphRunNodeTable(
  db: RawExecutor,
  engine: DbEngine = engineOf(overriddenDbUrl()),
): Promise<void> {
  // PG 主库无「存量升级库」面：ensureDatabase 的 PG 分支每次启动都跑派生
  // schema migrate deploy（幂等，graphRunNode 表/索引/唯一约束在 0_init
  // 基线迁移内全覆盖）；本 DDL
  // 是 SQLite 方言（AUTOINCREMENT 在 PG 解析期即语法错——表已存在也躲不过
  // IF NOT EXISTS 的解析），postgres 态跳过，DDL 单源交给基线迁移。
  if (engine === 'postgres') {
    return;
  }
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS graphRunNode (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      runId INTEGER NOT NULL,
      nodeId TEXT NOT NULL,
      round INTEGER NOT NULL DEFAULT 1,
      nodeName TEXT,
      status TEXT NOT NULL,
      input TEXT,
      output TEXT,
      errorJson TEXT,
      toolCallsJson TEXT,
      promptTokens INTEGER,
      completionTokens INTEGER,
      durationMs INTEGER NOT NULL,
      startedAt TEXT NOT NULL,
      outputImage TEXT,
      errorOutput TEXT,
      fallbackJson TEXT,
      CONSTRAINT graphRunNode_runId_nodeId_round_key UNIQUE (runId, nodeId, round)
    )
  `);
  // 存量库补列（mirror ensureRunSessionColumns 惯例）：旧表无 round，
  // ALTER 补齐（DEFAULT 1 回填——旧行即首轮）
  const columns = await db.$queryRawUnsafe(
    "SELECT name FROM pragma_table_info('graphRunNode')",
  );
  if (!columns.some((col) => col.name === 'round')) {
    await db.$executeRawUnsafe(
      'ALTER TABLE graphRunNode ADD COLUMN round INTEGER NOT NULL DEFAULT 1',
    );
  }
  // 唯一键三列化：拆旧二列索引（IF EXISTS 容新建库/已迁移库）+ 幂等建
  // 三列索引（新建表 DDL 内联约束即同名索引，此处 IF NOT EXISTS 短路）
  await db.$executeRawUnsafe(
    'DROP INDEX IF EXISTS graphRunNode_runId_nodeId_key',
  );
  await db.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS graphRunNode_runId_nodeId_round_key ON graphRunNode (runId, nodeId, round)',
  );
  await db.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS graphRunNode_runId_idx ON graphRunNode (runId)',
  );
}
