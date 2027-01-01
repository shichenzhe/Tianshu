// 迁移步骤（AR-T2 S2，spec 2026-12-05-audit-remediation §2）：原散点于
// commons/prisma-client.ts 的 schema 类 ensure 函数原样迁入（doc 注释随行
// 保留——历史沿革与裁定记录是这些幂等 SQL 的语义组成部分），由 registry
// 编为 v8..v17 版本步骤（v18+ 为发布后新增的带版本 step）。存量库
// db_version=7 → 从 v8 起补跑（幂等 SQL 对已应用效果 no-op）；全新库
// v1..终版全量重放。运行时维护项（事件表 90 天
// 裁剪）不属迁移，留在 prisma-client.ts 的 pruneExpiredEventStats。
import { isDegradedTraceEntry } from "@tianshu/core";
import prisma from "../../commons/prisma-client";
import { backfillRunSessionOwners } from "../../domains/ai/automation/run-session-owner";
import { TESTCASE_CENTRAL_UNIQUE_INDEX } from "./constants";
import {
  chunkRunIds,
  groupRunsByFailureCategory,
  warnSkippedRunIds,
  type RunFailureGroups,
  type RunFailureRow,
} from "./run-failure-category";

/**
 * 产物表建表（H7a）：启动幂等补建（与事件表索引同理，不走 v1 快照避免
 * 指纹变化触发旧库 drop 重建）。须在 initDatabase 建表之后调用。
 */
export async function ensureArtifactTable(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS artifact (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      userId INTEGER NOT NULL,
      workspaceId INTEGER NOT NULL,
      sessionId INTEGER NOT NULL,
      relPath TEXT NOT NULL,
      createdAt DATETIME NOT NULL,
      CONSTRAINT artifact_userId_workspaceId_relPath_key UNIQUE (userId, workspaceId, relPath)
    )
  `);
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS artifact_userId_idx ON artifact (userId)",
  );
}

/**
 * provider 表加列（provider 窗口批 2026-11-01）：服务商级默认上下文窗口
 * contextWindow。启动幂等补建（artifact/监控表先例，不走 v1 快照避免
 * 指纹变化触发旧库 drop 重建）——SQLite ALTER ADD COLUMN 无 IF NOT
 * EXISTS 形态，先查 pragma_table_info 判列存在再补。
 */
export async function ensureProviderColumns(): Promise<void> {
  const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('provider')",
  );
  if (columns.some((col) => col.name === "contextWindow")) return;
  await prisma.$executeRawUnsafe(
    "ALTER TABLE provider ADD COLUMN contextWindow INTEGER",
  );
}

/**
 * mcpServer 表加列（B1 MCP OAuth 批 2026-11-25）：oauthToken 密封授权态
 * 列。启动幂等补建（ensureProviderColumns 先例，不走 v1 快照避免指纹变化
 * 触发旧库 drop 重建）——SQLite ALTER ADD COLUMN 无 IF NOT EXISTS 形态，
 * 先查 pragma_table_info 判列存在再补。
 */
export async function ensureMcpColumns(): Promise<void> {
  const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('mcpServer')",
  );
  if (columns.some((col) => col.name === "oauthToken")) return;
  await prisma.$executeRawUnsafe(
    "ALTER TABLE mcpServer ADD COLUMN oauthToken TEXT",
  );
}

/**
 * 监控事件表建表（token/工具监控 spec §3.2）：启动幂等补建，不走 v1
 * 快照（指纹变化会触发旧库 drop 重建）。须在 initDatabase 之后调用。
 */
export async function ensureMonitorTables(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS llmCallEvent (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      userId INTEGER,
      scene TEXT NOT NULL,
      modelId INTEGER,
      sessionId INTEGER,
      graphId INTEGER,
      inputTokens INTEGER NOT NULL,
      outputTokens INTEGER NOT NULL,
      cacheReadTokens INTEGER,
      cacheCreationTokens INTEGER,
      graphRunId INTEGER,
      graphNodeId TEXT,
      nodeRound INTEGER,
      durationMs INTEGER,
      meta TEXT,
      createdAt DATETIME NOT NULL
    )
  `);
  // 旧库补列（ensureProviderColumns 先例）：CREATE TABLE IF NOT EXISTS
  // 不补列，pragma 判缺席后 ALTER——meta（专家团批）+ 缓存计量两列
  //（B4 批 prompt caching 计量）+ 图三关联键（C2 批 trace 粒度，server
  // 侧迁移成对）
  const llmColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('llmCallEvent')",
  );
  const ensureLlmColumn = async (
    column: string,
    ddl: string,
  ): Promise<void> => {
    if (!llmColumns.some((col) => col.name === column)) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE llmCallEvent ADD COLUMN ${ddl}`,
      );
    }
  };
  await ensureLlmColumn("meta", "meta TEXT");
  await ensureLlmColumn("cacheReadTokens", "cacheReadTokens INTEGER");
  await ensureLlmColumn("cacheCreationTokens", "cacheCreationTokens INTEGER");
  await ensureLlmColumn("graphRunId", "graphRunId INTEGER");
  await ensureLlmColumn("graphNodeId", "graphNodeId TEXT");
  await ensureLlmColumn("nodeRound", "nodeRound INTEGER");
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS toolCallEvent (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      userId INTEGER,
      scene TEXT NOT NULL,
      toolName TEXT NOT NULL,
      state TEXT NOT NULL,
      durationMs INTEGER,
      sessionId INTEGER,
      graphRunId INTEGER,
      graphNodeId TEXT,
      nodeRound INTEGER,
      createdAt DATETIME NOT NULL
    )
  `);
  // 旧库补列（同上惯例）：图三关联键（C2 批 trace 粒度）
  const toolColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('toolCallEvent')",
  );
  const ensureToolColumn = async (
    column: string,
    ddl: string,
  ): Promise<void> => {
    if (!toolColumns.some((col) => col.name === column)) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE toolCallEvent ADD COLUMN ${ddl}`,
      );
    }
  };
  await ensureToolColumn("graphRunId", "graphRunId INTEGER");
  await ensureToolColumn("graphNodeId", "graphNodeId TEXT");
  await ensureToolColumn("nodeRound", "nodeRound INTEGER");
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS llmCallEvent_userId_createdAt_idx ON llmCallEvent (userId, createdAt)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS toolCallEvent_userId_createdAt_idx ON toolCallEvent (userId, createdAt)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS toolCallEvent_userId_toolName_idx ON toolCallEvent (userId, toolName)",
  );
}

/**
 * 图运行节点详情表建表（图执行留痕去会话化 2026-10-28）：启动幂等补建，
 * 不走 v1 快照（指纹变化会触发旧库 drop 重建）。须在 initDatabase 之后调用。
 * C3-b（A3 批 Task 5，2026-11-25）：加 round 列 + 唯一键三列化
 * (runId, nodeId, round)——环图重入逐轮落新行；存量库补列走 ensureColumn
 * 惯例（pragma 判缺 → ALTER ADD，默认 1 回填旧行即首轮），旧二列唯一
 * 索引拆除重建为三列（SQLite 具名约束即同名索引，DROP INDEX 可拆）。
 */
export async function ensureGraphRunNodeTable(): Promise<void> {
  await prisma.$executeRawUnsafe(`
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
  // 存量库补列（b32a8a26 ensureColumn 惯例）：旧表无 round，ALTER 补齐
  // （DEFAULT 1 回填——旧行即首轮）
  const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('graphRunNode')",
  );
  if (!columns.some((col) => col.name === "round")) {
    await prisma.$executeRawUnsafe(
      "ALTER TABLE graphRunNode ADD COLUMN round INTEGER NOT NULL DEFAULT 1",
    );
  }
  // 唯一键三列化：拆旧二列索引（IF EXISTS 容新建库/已迁移库）+ 幂等建
  // 三列索引（新建表 DDL 内联约束即同名索引，此处 IF NOT EXISTS 短路）
  await prisma.$executeRawUnsafe(
    "DROP INDEX IF EXISTS graphRunNode_runId_nodeId_key",
  );
  await prisma.$executeRawUnsafe(
    "CREATE UNIQUE INDEX IF NOT EXISTS graphRunNode_runId_nodeId_round_key ON graphRunNode (runId, nodeId, round)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS graphRunNode_runId_idx ON graphRunNode (runId)",
  );
}

/**
 * 审批挂起表建表（A1 批 Task 5，消息级重建折中）：启动幂等补建，不走 v1
 * 快照（指纹变化会触发旧库 drop 重建，monitor 先例）。须在 initDatabase
 * 之后、ChatService 恢复扫描（restorePendingApprovals）之前调用。
 */
export async function ensureApprovalPendingTable(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS approvalPending (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      toolCallId TEXT NOT NULL,
      sessionId INTEGER NOT NULL,
      userId INTEGER,
      toolName TEXT NOT NULL,
      argSummary TEXT NOT NULL,
      messageId INTEGER,
      createdAt DATETIME NOT NULL,
      CONSTRAINT approvalPending_toolCallId_key UNIQUE (toolCallId)
    )
  `);
  // 旧库补列（ensureMonitorTables 先例）：CREATE TABLE IF NOT EXISTS 不补
  // 列，pragma 判缺席后 ALTER——argsDigest（审批消费批 T1，server 侧迁移
  // 7a_ 成对）
  const approvalColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('approvalPending')",
  );
  if (!approvalColumns.some((col) => col.name === "argsDigest")) {
    await prisma.$executeRawUnsafe(
      "ALTER TABLE approvalPending ADD COLUMN argsDigest TEXT",
    );
  }
  // 成员决议稳定键查询索引（审批消费批 T1，T2 二级键查表用）：(sessionId,
  // toolName, argsDigest) 复合。既有 sessionId 单列索引收编（审批消费批 T2
  // 强制输入）：最左前缀被复合覆盖成对 DROP——IF EXISTS 容新建库（v1 快照
  // 无 approvalPending，索引均由本 ensure 建，已无单列可拆）与既有库幂等
  await prisma.$executeRawUnsafe(
    "DROP INDEX IF EXISTS approvalPending_sessionId_idx",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS approvalPending_sessionId_toolName_argsDigest_idx ON approvalPending (sessionId, toolName, argsDigest)",
  );
}

/**
 * 校准 EMA 状态表建表（校准持久化批 Task 2，spec 2026-11-30 §3）：启动
 * 幂等补建，不走 v1 快照（指纹变化会触发旧库 drop 重建，monitor/审批
 * 先例）。DDL 与 script/v7/upgrade-table.sql 同款（v7 建表全 IF NOT
 * EXISTS 无 ALTER，两创建者任意先后幂等共存）。须在 initDatabase 之后、
 * 校准回灌（loadCalibrationStateFromDb）之前调用。
 */
export async function ensureLlmCalibrationTable(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS llmCalibration (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      familyKey TEXT NOT NULL,
      providerType TEXT NOT NULL,
      modelName TEXT NOT NULL,
      samples INTEGER NOT NULL,
      ratio REAL NOT NULL,
      updatedAt DATETIME NOT NULL
    )
  `);
  await prisma.$executeRawUnsafe(
    "CREATE UNIQUE INDEX IF NOT EXISTS llmCalibration_familyKey_key ON llmCalibration (familyKey)",
  );
}

const LEGACY_RUN_LINK_BATCH_SIZE = 500;

/**
 * v0.1.1 缺列事故修复（2026-11-24）：0.1.1 的 dd059b5c/4c85a37c 两提交
 * 误走 v1 快照加列（应走本 ensure 惯例），打包态旧库 CREATE TABLE IF NOT
 * EXISTS 不补列 + 快照守卫永不重置 → Prisma 按新 schema SELECT 显式列清
 * 单报 no such column，会话/工作流列表全空。此处对 v0.1.0 旧库幂等补齐：
 * session.automationTaskId/runGraphId、graphDefinition.aiSessionId、
 * automationRun.workspaceId 四列，两条 session 索引，及
 * automationRun.sessionId 唯一索引（建前查重——旧模型多 run 可共享同一
 * 会话，保留每组 startedAt 最新 run 的链接、其余置 null）。
 * 须在 cleanupGraphRunSessions 与业务查询之前执行。
 */
export async function ensureRunSessionColumns(): Promise<void> {
  const tableColumns = async (
    table: string,
  ): Promise<Array<{ name: string }>> =>
    prisma.$queryRawUnsafe(`SELECT name FROM pragma_table_info('${table}')`);
  const ensureColumn = async (
    table: string,
    column: string,
    ddl: string,
  ): Promise<void> => {
    const columns = await tableColumns(table);
    if (!columns.some((col) => col.name === column)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  };

  await ensureColumn("session", "automationTaskId", "automationTaskId INTEGER");
  await ensureColumn("session", "runGraphId", "runGraphId INTEGER");
  await ensureColumn("graphDefinition", "aiSessionId", "aiSessionId INTEGER");
  await ensureColumn("automationRun", "workspaceId", "workspaceId INTEGER");
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS session_automationTaskId_idx ON session (automationTaskId)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS session_runGraphId_idx ON session (runGraphId)",
  );

  // 唯一索引（缺建时）：先清多 run 共享会话的重复链接再上约束
  const runIndexes = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_index_list('automationRun')",
  );
  if (!runIndexes.some((idx) => idx.name === "automationRun_sessionId_key")) {
    await prisma.$executeRawUnsafe(`
      UPDATE automationRun
      SET sessionId = NULL
      WHERE sessionId IS NOT NULL
        AND id NOT IN (
          SELECT r.id FROM automationRun r
          WHERE r.sessionId IS NOT NULL
            AND r.id = (
              SELECT r2.id FROM automationRun r2
              WHERE r2.sessionId = r.sessionId
              ORDER BY r2.startedAt DESC, r2.id DESC
              LIMIT 1
            )
        )
    `);
    await prisma.$executeRawUnsafe(
      "CREATE UNIQUE INDEX IF NOT EXISTS automationRun_sessionId_key ON automationRun(sessionId)",
    );
  }
}

/**
 * 存量图运行会话清理（去会话化 2026-10-28 一次性迁移）：图 run 产生的
 * 会话+消息删除、run.sessionId 置 null（prompt 型 run graphId 恒 null
 * 不受影响）。幂等：清后判据不再命中。须在 initDatabase 之后调用。
 */
export async function cleanupGraphRunSessions(): Promise<void> {
  const runs = await prisma.automationRun.findMany({
    where: { graphId: { not: null }, sessionId: { not: null } },
    select: { id: true, sessionId: true },
  });
  const sessionIds = [
    ...new Set(
      runs.map((r) => r.sessionId).filter((id): id is number => id !== null),
    ),
  ];
  if (sessionIds.length > 0) {
    // 新模型下带分组列的是用户伴随会话，不属于 2026-10-28 旧图会话清理。
    const legacySessions = await prisma.session.findMany({
      where: {
        id: { in: sessionIds },
        automationTaskId: null,
        runGraphId: null,
      },
      select: { id: true },
    });
    const legacyIds = legacySessions.map((session) => session.id);
    if (legacyIds.length > 0) {
      const legacyRunIds = runs
        .filter(
          (run) => run.sessionId !== null && legacyIds.includes(run.sessionId),
        )
        .map((run) => run.id);
      await prisma.message.deleteMany({
        where: { sessionId: { in: legacyIds } },
      });
      await prisma.session.deleteMany({ where: { id: { in: legacyIds } } });
      for (
        let start = 0;
        start < legacyRunIds.length;
        start += LEGACY_RUN_LINK_BATCH_SIZE
      ) {
        const batch = legacyRunIds.slice(
          start,
          start + LEGACY_RUN_LINK_BATCH_SIZE,
        );
        await prisma.automationRun.updateMany({
          where: { id: { in: batch } },
          data: { sessionId: null },
        });
      }
    }
  }
  // 同在 initDatabase 后执行的存量数据迁移：只回填仍可反查任务的 prompt 会话。
  await backfillRunSessionOwners(prisma);
}

/**
 * 埋点事件表索引补建（M12 迁移段——AR-T2 S2 从 ensureEventStatMaintenance
 * 拆出）：索引不走 v1 建表脚本——v1 快照 sha256 变化会触发旧库 drop 重建
 * （开发期数据可弃的约定只对该语义兜底，不应因加索引而清库），幂等
 * CREATE INDEX IF NOT EXISTS 让新老库统一补齐且零数据影响。90 天保留期
 * 裁剪是运行时维护（pruneExpiredEventStats），不属迁移。
 * 须在 ensureMonitorTables（建事件表）之后。
 */
export async function ensureEventStatIndexes(): Promise<void> {
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS skillStat_name_createdAt_idx ON skillStat (name, createdAt)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS automationStat_createdAt_idx ON automationStat (createdAt)",
  );
}

/**
 * testCase 中心缓存并发防重唯一索引（uitest P2 清账批 P2-2，v18）：三列
 * (userId, workspaceId, centralId)——与 upsertCentralCache 查径同键（评审
 * I1 三键收窄；含 workspaceId：同 userId 跨 workspace 各持副本合法，评审
 * I2——两列索引会误伤该语义且 repo 的 P2002 重查三键查不中冲突行）。
 * SQLite 唯一索引 NULL 多行合法：私有行 centralId=null 不受影响。索引不
 * 走 v1 建表脚本（快照 sha256 变化触发旧库 drop 重建），幂等 ensure 形态
 * （ensureRunSessionColumns 先例）。建索引前清重（同先例）：本防线落地前
 * 的同键并发双行（竞态存量）保留 updatedAt 最新一行（中心内容行，陈旧
 * 行即审计所述「永久陈旧列表重复」病灶，下次拉取/同步即刷新幸存行）；
 * 清重前先收口被删行的 testRun 悬挂引用（改挂同键幸存行——caseId NOT
 * NULL 不可置空，见函数内 Ruling 注）；索引在场则整段短路（幂等重放
 * 零 DELETE 零 UPDATE 副作用）。
 */
export async function ensureTestCaseCentralUniqueIndex(): Promise<void> {
  const indexes = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_index_list('testCase')",
  );
  if (indexes.some((idx) => idx.name === TESTCASE_CENTRAL_UNIQUE_INDEX)) {
    return;
  }
  // 清重子行悬挂引用收口（第三批 Task 3 补排，先于清重本刀——被删集
  // 仍可查询）：被删行是同键组的陈旧副本，其 testRun 先改挂组内幸存
  // 行。Ruling：任务书原设「置 null」，现场核实 testRun.caseId 为
  // NOT NULL（schema 与 v2 DDL 双证）不可置空——同 intent 的可行机制
  // 取改挂（保运行史不丢 + 指针仍真：幸存/被删同 centralId 同内容谱
  // 系，运行史归并幸存行与用户感知一致；deleteCase 的硬删语义不适用
  //——用户没有删用例，维护迁移不灭史）。受「引用在被删行集合」限定：
  // 幸存行/私有行/别组的 run 原位不动
  await prisma.$executeRawUnsafe(`
    WITH doomed AS (
      SELECT t.id, t.userId, t.workspaceId, t.centralId
      FROM testCase t
      WHERE t.centralId IS NOT NULL
        AND t.id NOT IN (
          SELECT t2.id FROM testCase t2
          WHERE t2.centralId IS NOT NULL
            AND t2.id = (
              SELECT t3.id FROM testCase t3
              WHERE t3.userId = t2.userId
                AND t3.workspaceId = t2.workspaceId
                AND t3.centralId = t2.centralId
              ORDER BY t3.updatedAt DESC, t3.id DESC
              LIMIT 1
            )
        )
    )
    UPDATE testRun
    SET caseId = (
      SELECT keeper.id
      FROM testCase keeper
      JOIN doomed ON keeper.userId = doomed.userId
        AND keeper.workspaceId = doomed.workspaceId
        AND keeper.centralId = doomed.centralId
      WHERE doomed.id = testRun.caseId
      ORDER BY keeper.updatedAt DESC, keeper.id DESC
      LIMIT 1
    )
    WHERE caseId IN (SELECT id FROM doomed)
  `);
  await prisma.$executeRawUnsafe(`
    DELETE FROM testCase
    WHERE centralId IS NOT NULL
      AND id NOT IN (
        SELECT t.id FROM testCase t
        WHERE t.centralId IS NOT NULL
          AND t.id = (
            SELECT t2.id FROM testCase t2
            WHERE t2.userId = t.userId
              AND t2.workspaceId = t.workspaceId
              AND t2.centralId = t.centralId
            ORDER BY t2.updatedAt DESC, t2.id DESC
            LIMIT 1
          )
      )
  `);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS ${TESTCASE_CENTRAL_UNIQUE_INDEX} ON testCase (userId, workspaceId, centralId)`,
  );
}

/**
 * testCase 表加列（uitest 工程版批 1，EN1 2026-12-07）：用例级配置
 * configJson（vars/datasets/netMocks/viewport/locale/timezone/
 * stopOnFailure/retryCount/harReplay/stepScreenshots——第十键，DR 批3 DR73
 * 加）。启动幂等补建
 * （ensureProviderColumns 先例——SQLite ALTER ADD COLUMN 无 IF NOT
 * EXISTS 形态，先查 pragma_table_info 判列存在再补；不走 v1 快照避免
 * 指纹变化触发旧库 drop 重建）。
 */
export async function ensureTestCaseConfigColumn(): Promise<void> {
  const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('testCase')",
  );
  if (columns.some((col) => col.name === "configJson")) return;
  await prisma.$executeRawUnsafe(
    "ALTER TABLE testCase ADD COLUMN configJson TEXT",
  );
}

/** v20 补列清单的一行：[列名, ALTER 语句] */
type UitestDesktopUiColumn = readonly [column: string, ddl: string];

/**
 * v20 八个补列项（DR56）：每项 [所属表的 pragma 守卫查询, 该表的补列
 * 清单]——SQLite ALTER ADD COLUMN 无 IF NOT EXISTS 形态，先查
 * pragma_table_info 判列存在再补（v19 ensureTestCaseConfigColumn 同法）。
 * DDL 原文与 schema 字段（类型/可空/默认值）的对照由
 * tests/uitest/db-sql-consistency.test.ts 互钉。
 */
const UITEST_DESKTOP_UI_COLUMNS: ReadonlyArray<
  readonly [guardSql: string, columns: ReadonlyArray<UitestDesktopUiColumn>]
> = [
  [
    "SELECT name FROM pragma_table_info('testCase')",
    [
      ["folderId", "ALTER TABLE testCase ADD COLUMN folderId INTEGER"],
      ["priority", "ALTER TABLE testCase ADD COLUMN priority INTEGER"],
      ["lastRunId", "ALTER TABLE testCase ADD COLUMN lastRunId INTEGER"],
      ["lastRunStatus", "ALTER TABLE testCase ADD COLUMN lastRunStatus TEXT"],
      [
        "version",
        "ALTER TABLE testCase ADD COLUMN version INTEGER NOT NULL DEFAULT 1",
      ],
    ],
  ],
  [
    "SELECT name FROM pragma_table_info('testRun')",
    [
      [
        "failureCategory",
        "ALTER TABLE testRun ADD COLUMN failureCategory TEXT",
      ],
      ["datasetIndex", "ALTER TABLE testRun ADD COLUMN datasetIndex INTEGER"],
      ["attempt", "ALTER TABLE testRun ADD COLUMN attempt INTEGER"],
    ],
  ],
];

/**
 * v20 建表段（DR56）：testFolder 用例目录（可嵌套，parentId=0 为根；同一
 * 父目录下不重名——@@unique 四列）与 testCaseVersion 用例版本历史（每
 * 用例每版一行完整快照——@@unique (caseId, version)）。索引名：唯一索引沿
 * Prisma 缺省 `_key`；普通索引多数叫 `_index`（本仓脚本自 v1 起的惯例，v22 的
 * graphDefinitionVersion 沿用），不是 Prisma 缺省（Prisma 对无 map: 的 @@index
 * 缺省后缀是 `_idx`——本仓自 v1 起也有少数沿它，如 automationRun_startedAt_idx），
 * 与 schema @@unique / @@index 逐名对齐（db-sql-consistency 互钉）。两表只存在于
 * 桌面端，不随团队同步。
 */
async function ensureUitestDesktopUiTables(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS testFolder (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      userId INTEGER NOT NULL,
      workspaceId INTEGER NOT NULL,
      parentId INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      createdAt DATETIME NOT NULL,
      updatedAt DATETIME NOT NULL
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS testCaseVersion (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      userId INTEGER NOT NULL,
      caseId INTEGER NOT NULL,
      version INTEGER NOT NULL,
      source TEXT NOT NULL,
      name TEXT NOT NULL,
      baseUrl TEXT,
      description TEXT,
      tagsJson TEXT,
      stepsJson TEXT NOT NULL,
      configJson TEXT,
      createdAt DATETIME NOT NULL
    )
  `);
  await prisma.$executeRawUnsafe(
    "CREATE UNIQUE INDEX IF NOT EXISTS testFolder_userId_workspaceId_parentId_name_key ON testFolder (userId, workspaceId, parentId, name)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS testFolder_userId_workspaceId_index ON testFolder (userId, workspaceId)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE UNIQUE INDEX IF NOT EXISTS testCaseVersion_caseId_version_key ON testCaseVersion (caseId, version)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS testCaseVersion_userId_caseId_index ON testCaseVersion (userId, caseId)",
  );
}

/**
 * v20 补列段（DR56）：按 UITEST_DESKTOP_UI_COLUMNS 清单补列——每张表的
 * pragma 守卫只查一次，缺哪列才执行哪条 ALTER（列在场即短路，幂等重放
 * 不炸）。
 */
async function ensureUitestDesktopUiColumns(): Promise<void> {
  await addMissingColumns(UITEST_DESKTOP_UI_COLUMNS);
}

/** 按清单补列（v20 与 v21 共用）：每张表查一次现有列，缺的才 ALTER */
async function addMissingColumns(
  tables: ReadonlyArray<
    readonly [
      guardSql: string,
      columns: ReadonlyArray<readonly [column: string, ddl: string]>,
    ]
  >,
): Promise<void> {
  for (const [guardSql, columns] of tables) {
    const present = (
      await prisma.$queryRawUnsafe<Array<{ name: string }>>(guardSql)
    ).map((col) => col.name);
    for (const [column, ddl] of columns) {
      if (!present.includes(column)) {
        await prisma.$executeRawUnsafe(ddl);
      }
    }
  }
}

/**
 * v20 回填三——已有失败/异常运行的失败归类（DR57）：只取 status 为
 * failed/error 且 failureCategory 还为空的运行；归类文本取运行级 error，
 * 没有则取它第一条失败/异常步的 detail（相关子查询按 s.id 升序取一条
 * ——一个运行多条失败步不出重复行），交 classifyUitestFailure（七类词表
 * 单源，与 DR60 运行时写入同源）。id 归一、按类别分组、分批与被跳过 id
 * 的告警在不依赖数据库的 run-failure-category.ts（纯函数单测）；本层只
 * 取数与写回。写回不用绑定参数（真库重放测试的 Prisma 替身只收 SQL
 * 字符串）：类别是七个固定字符串、id 过安全整数校验，拼进 SQL 无注入面。
 */
async function backfillRunFailureCategory(): Promise<void> {
  const runs = await prisma.$queryRawUnsafe<RunFailureRow[]>(`
    SELECT r.id, r.error, (
      SELECT s.detail FROM testStepResult s
      WHERE s.runId = r.id AND s.status IN ('failed', 'error')
      ORDER BY s.id ASC LIMIT 1
    ) AS detail
    FROM testRun r
    WHERE r.status IN ('failed', 'error') AND r.failureCategory IS NULL
  `);
  const { idsByCategory, skippedIds } = groupRunsByFailureCategory(runs);
  warnSkippedRunIds(skippedIds);
  await writeFailureCategories(idsByCategory);
}

/** 分批写回：每个类别每批一条 UPDATE … IN (…) */
async function writeFailureCategories(
  idsByCategory: RunFailureGroups["idsByCategory"],
): Promise<void> {
  for (const [category, ids] of idsByCategory) {
    for (const batch of chunkRunIds(ids)) {
      await prisma.$executeRawUnsafe(
        `UPDATE testRun SET failureCategory = '${category}' WHERE id IN (${batch.join(", ")})`,
      );
    }
  }
}

/**
 * v20（uitest 桌面端界面重做 DR 批1，2026-12-19；spec 2026-12-19 §6
 * DR56/DR57）：用例库的存储地基，四批共用、一次做全（后三批不再动表）。
 * 全程幂等——建表 IF NOT EXISTS、补列 pragma 判缺、回填只处理还没填的
 * 行；不走 v1 快照（指纹变化触发旧库 drop 重建，ensureProviderColumns
 * 先例）；只用不带绑定参数的裸 SQL、不调模型面（真库重放测试
 * migration-runner.test.ts 的 Prisma 替身只有 raw 面）。段序：
 * ① 两张新表 + 索引（ensureUitestDesktopUiTables）；
 * ② 八个补列（ensureUitestDesktopUiColumns——testCase 五列 + testRun
 *   三列）；
 * ③ 回填一：最近结果两列——每个用例取运行 id 最大的一条已收口运行
 *   （`status <> 'running'`，与 recomputeLastRun「只看已收口的运行」同口径；
 *   DR 批1 终审修复：遗留的 running 运行不占位，否则升级那次启动在清扫
 *   跑完之前，所在用例的「最近结果」是 running；只有 running 运行的用例
 *   两列保持 NULL，交给启动清扫后的 recomputeLastRun。与 lastRunOfCase
 *   同序；既有 lastRunAt 不动）；
 * ④ 回填二：每个现有用例生成第 1 版——source=human，内容取当前状态，
 *   时间取 updatedAt；已有版本行的用例不重复生成；
 * ⑤ 回填三：已有失败/异常运行的失败归类（backfillRunFailureCategory）。
 */
export async function ensureUitestDesktopUi(): Promise<void> {
  await ensureUitestDesktopUiTables();
  await ensureUitestDesktopUiColumns();
  // 'running' 是 SQL 里的固定字面量（状态值集不入参——本步骤只用不带绑定
  // 参数的裸 SQL，见 ensureUitestDesktopUi 头注）
  await prisma.$executeRawUnsafe(`
    UPDATE testCase SET
      lastRunId = (SELECT r.id FROM testRun r WHERE r.caseId = testCase.id AND r.status <> 'running' ORDER BY r.id DESC LIMIT 1),
      lastRunStatus = (SELECT r.status FROM testRun r WHERE r.caseId = testCase.id AND r.status <> 'running' ORDER BY r.id DESC LIMIT 1)
    WHERE lastRunId IS NULL
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO testCaseVersion (userId, caseId, version, source, name, baseUrl, description, tagsJson, stepsJson, configJson, createdAt)
    SELECT t.userId, t.id, 1, 'human', t.name, t.baseUrl, t.description, t.tagsJson, t.stepsJson, t.configJson, t.updatedAt
    FROM testCase t
    WHERE NOT EXISTS (SELECT 1 FROM testCaseVersion v WHERE v.caseId = t.id)
  `);
  await backfillRunFailureCategory();
}

/** v21（工作流列表第 3 批，2026-12-26，设计 2026-12-24-graph-list-run-drawer-design §7
 *  与 §13 的已知限制）：automationRun 加 inputJson（当次输入）与 degraded（降级标记）、
 *  graphDefinition 加 runPresetsJson（上次输入与预设）；两条覆盖索引让工作流列表的
 *  「每个图的最近一次运行」、自动化页运行入口分组的同一条（筛 taskId 为空）与「每个任务
 *  的最近一次运行」只扫索引；存量运行行的降级标记回填一次。全程幂等——补列 pragma
 *  判缺、索引 IF NOT EXISTS、回填只看还没标的行；不走 v1 快照（同 v20 的理由：指纹变化
 *  会触发旧开发库 drop 重建）；只用不带绑定参数的裸 SQL、不调模型面（真库重放测试的
 *  Prisma 替身只有 raw 面）。已经在分支上跑过 v21 的开发库不会重建四列那条索引
 *  ——真正的闸是版本号（本步骤对库内版本已是 21 的库不再跑；IF NOT EXISTS 只是
 *  建索引语句自己的幂等写法）——旧列序的那条留在库上，无害，不另加迁移步骤 */
export async function ensureRunInputMemory(): Promise<void> {
  await addMissingColumns(RUN_INPUT_MEMORY_COLUMNS);
  await ensureRunListIndexes();
  await backfillRunDegraded();
}

/** v21 补列清单的一行：[查列的 SQL, [列名, ALTER 语句]…] */
const RUN_INPUT_MEMORY_COLUMNS: ReadonlyArray<
  readonly [
    guardSql: string,
    columns: ReadonlyArray<readonly [column: string, ddl: string]>,
  ]
> = [
  [
    "SELECT name FROM pragma_table_info('automationRun')",
    [
      ["inputJson", "ALTER TABLE automationRun ADD COLUMN inputJson TEXT"],
      [
        "degraded",
        "ALTER TABLE automationRun ADD COLUMN degraded BOOLEAN NOT NULL DEFAULT 0",
      ],
    ],
  ],
  [
    "SELECT name FROM pragma_table_info('graphDefinition')",
    [
      [
        "runPresetsJson",
        "ALTER TABLE graphDefinition ADD COLUMN runPresetsJson TEXT",
      ],
    ],
  ],
];

/** 四列那条把 taskId 排第二位：与 graphId 相邻，筛 taskId 为空的运行入口分组
 *  （graphId IN (…) AND taskId IS NULL）才有两个等值项落进索引前缀、走覆盖索引；
 *  排第三位时它用不上，规划器回到旧的单列索引加临时排序 */
async function ensureRunListIndexes(): Promise<void> {
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS automationRun_graphId_taskId_triggerType_startedAt_idx ON automationRun (graphId, taskId, triggerType, startedAt)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS automationRun_taskId_startedAt_idx ON automationRun (taskId, startedAt)",
  );
}

/** 存量运行行的降级标记回填一次，口径与收尾时写列的相同（core 的 isDegradedTraceEntry）。
 *  LIKE 预筛只读带 fallback 字段的行——JSON 字符串里的引号都带转义，这个片段只会出自
 *  条目自己的 fallback 字段；候选再在 JS 里按同一条规则判。id 是库里的整数、经
 *  Number.isInteger 把关后以字面量拼进 IN（每 500 个一批）——不带绑定参数 */
async function backfillRunDegraded(): Promise<void> {
  const candidates = await prisma.$queryRawUnsafe<
    Array<{ id: number; graphTrace: string }>
  >(`SELECT id, graphTrace FROM automationRun
      WHERE degraded = 0 AND graphTrace IS NOT NULL AND graphTrace LIKE '%"fallback":{%'`);
  const ids = candidates.flatMap((row) =>
    Number.isInteger(row.id) && traceHasDegraded(row.graphTrace)
      ? [row.id]
      : [],
  );
  for (let i = 0; i < ids.length; i += 500) {
    await prisma.$executeRawUnsafe(
      `UPDATE automationRun SET degraded = 1 WHERE id IN (${ids
        .slice(i, i + 500)
        .join(", ")})`,
    );
  }
}

/** 轨迹里是否有降级条目：坏 JSON / 不是数组 → false；只看数组里是对象的条目 */
function traceHasDegraded(raw: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  return (
    Array.isArray(parsed) &&
    parsed.some(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        isDegradedTraceEntry(
          entry as Parameters<typeof isDegradedTraceEntry>[0],
        ),
    )
  );
}

/** v22 建表语句：列与 schema 的 model graphDefinitionVersion 逐列对齐（可空列显式写
 *  NULL、createdAt 带 DEFAULT CURRENT_TIMESTAMP）。以 `);` 收尾——db-sql-consistency 的
 *  列解析靠它截取建表段 */
const GRAPH_VERSION_TABLE_DDL = `
  CREATE TABLE IF NOT EXISTS graphDefinitionVersion (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    userId INTEGER NULL,
    graphId INTEGER NOT NULL,
    version INTEGER NOT NULL,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NULL,
    graphJson TEXT NOT NULL,
    createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

/** v22（工作流版本历史，2026-12-27，设计 2026-12-24-graph-version-history-design §5.1）：
 *  工作流版本历史表 graphDefinitionVersion——每变一次存一份完整快照（名称 / 描述 / 整份
 *  图；记录在保存路径里，不在迁移里）；唯一索引 (graphId, version) 挡同图重复编号，索引
 *  (userId, graphId) 供按图取版本列表；索引名：唯一索引沿 Prisma 缺省名（<表>_<列串>_key），
 *  非唯一索引沿 v20 testCaseVersion 的先例叫 _index（Prisma 对无 map: 的 @@index 缺省是
 *  _idx），与 schema @@unique / @@index 逐名对齐（db-sql-consistency 互钉）。全程幂等
 *  ——建表与索引都 IF NOT EXISTS；不走 v1 快照（同 v20 的理由：指纹变化会触发旧开发库
 *  drop 重建）；只用不带绑定参数的裸 SQL、不调模型面（真库重放测试的 Prisma 替身只有
 *  raw 面）。不回填存量图（计划期裁定 13：未对外发版，不做存量数据的迁移——升级前已有
 *  的图在下一次保存时才记第 1 版）。表只在本地库（桌面端本地数据，不随团队同步） */
export async function ensureGraphVersionHistory(): Promise<void> {
  await prisma.$executeRawUnsafe(GRAPH_VERSION_TABLE_DDL);
  await prisma.$executeRawUnsafe(
    "CREATE UNIQUE INDEX IF NOT EXISTS graphDefinitionVersion_graphId_version_key ON graphDefinitionVersion (graphId, version)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS graphDefinitionVersion_userId_graphId_index ON graphDefinitionVersion (userId, graphId)",
  );
}

/** v23 补列清单的一行：[查列的 SQL, [列名, ALTER 语句]…] */
const GRAPH_TEAM_LIBRARY_COLUMNS: ReadonlyArray<
  readonly [
    guardSql: string,
    columns: ReadonlyArray<readonly [column: string, ddl: string]>,
  ]
> = [
  [
    "SELECT name FROM pragma_table_info('graphDefinition')",
    [
      ["centralId", "ALTER TABLE graphDefinition ADD COLUMN centralId TEXT"],
      [
        "centralVersion",
        "ALTER TABLE graphDefinition ADD COLUMN centralVersion INTEGER",
      ],
      [
        "lastSyncedLocalVersion",
        "ALTER TABLE graphDefinition ADD COLUMN lastSyncedLocalVersion INTEGER",
      ],
    ],
  ],
];

/** v23（工作流团队共享批，2026-12-28，设计 2026-12-28-graph-team-library-design §7.1）：
 *  graphDefinition 的三个镜像列，标记一张本地图与团队中心工作流库的关联——centralId
 *  （中心图的 uuid；NULL = 纯本地图，未发布也未从团队拉取）、centralVersion（上次同步 /
 *  拉取时中心的版本号，「中心有更新」= 它小于中心当前版本）、lastSyncedLocalVersion（上次
 *  对齐时本地的乐观锁 version，「本地有改」= 它不等于当前 version）；三列全可空无默认。另建
 *  唯一索引 (userId, centralId) 防并发双拉（同一用户的同一条中心图在本机只落一行）；索引名
 *  沿 Prisma 对 @@unique 的缺省名（<表>_<列串>_key），与 schema 逐名对齐（db-sql-consistency
 *  互钉）。全程幂等——补列 pragma 判缺（addMissingColumns，v20 / v21 同法）、索引 IF NOT
 *  EXISTS；不走 v1 快照（同 v20 的理由：指纹变化会触发旧开发库 drop 重建）；只用不带绑定
 *  参数的裸 SQL、不调模型面（真库重放测试的 Prisma 替身只有 raw 面）。不回填存量图（存量行
 *  三列保持 NULL = 纯本地，与「还没发布到团队」同义），也因此无需清重：存量行的 centralId
 *  全是 NULL，而 SQLite 的 UNIQUE 索引里 NULL 互不相等，建索引不会撞——与 v18 testCase
 *  建索引前先清重不同 */
export async function ensureGraphTeamLibrary(): Promise<void> {
  await addMissingColumns(GRAPH_TEAM_LIBRARY_COLUMNS);
  await prisma.$executeRawUnsafe(
    "CREATE UNIQUE INDEX IF NOT EXISTS graphDefinition_userId_centralId_key ON graphDefinition (userId, centralId)",
  );
}

/** v24 补列清单的一行：[查列的 SQL, [列名, ALTER 语句]…] */
const UITEST_AI_JUDGMENT_COLUMNS: ReadonlyArray<
  readonly [
    guardSql: string,
    columns: ReadonlyArray<readonly [column: string, ddl: string]>,
  ]
> = [
  [
    "SELECT name FROM pragma_table_info('testStepResult')",
    [
      [
        "reviewStatus",
        "ALTER TABLE testStepResult ADD COLUMN reviewStatus TEXT",
      ],
      ["reviewText", "ALTER TABLE testStepResult ADD COLUMN reviewText TEXT"],
    ],
  ],
  [
    "SELECT name FROM pragma_table_info('testRun')",
    [["diagnosisText", "ALTER TABLE testRun ADD COLUMN diagnosisText TEXT"]],
  ],
];

/** v24（uitest AI 判定批，2026-12-31，设计 2026-12-31-uitest-llm-judgment §5.1 AJ7）：
 *  复核结论两列（testStepResult.reviewStatus / reviewText——三态
 *  agrees/disagrees/undetermined 与 reason 原文，advisory 不翻 pass/fail）
 *  与诊断文本一列（testRun.diagnosisText，手动「AI 解释」的结论）。全程幂等
 *  ——补列 pragma 判缺（addMissingColumns，v20/v21/v23 同法）、只加列不回填
 *  （存量行保持 NULL = 无复核/无诊断，与「该功能未开启」同义）；不走 v1 快照
 *  （同 v20 理由：指纹变化会触发旧开发库 drop 重建）；只用不带绑定参数的裸
 *  SQL、不调模型面（真库重放测试的 Prisma 替身只有 raw 面）。 */
export async function ensureUitestAiJudgment(): Promise<void> {
  await addMissingColumns(UITEST_AI_JUDGMENT_COLUMNS);
}

/** v25 补列清单的一行：[查列的 SQL, [列名, ALTER 语句]…] */
const COMPACTION_KEPT_WINDOW_COLUMNS: ReadonlyArray<
  readonly [
    guardSql: string,
    columns: ReadonlyArray<readonly [column: string, ddl: string]>,
  ]
> = [
  [
    "SELECT name FROM pragma_table_info('session')",
    [
      [
        "compactedKeptFromId",
        "ALTER TABLE session ADD COLUMN compactedKeptFromId INTEGER",
      ],
      [
        "compactedKeptToId",
        "ALTER TABLE session ADD COLUMN compactedKeptToId INTEGER",
      ],
    ],
  ],
];

/** v25（会话压缩加固批 2，2026-12-31，设计 2026-12-30-session-compaction-hardening §6 CH11）：
 *  session 的两个保留窗口列——压缩把旧对话摘要成一段 summary 之后，最近几轮的原文
 *  仍然回到模型历史：范围是 (compactedKeptFromId, compactedKeptToId]，与压缩点之后的
 *  (compactedUpToId, ∞) 取并集；两列全可空无默认。读取方（chat-context-assembly）只在
 *  两列齐全且 from < to < 压缩点时带窗口——两列为空是存量会话（改动前没有窗口），
 *  次序不成立说明数据被手改坏，都按旧行为读（宁可不带窗口，也不把旧的指令行与摘要行
 *  带回模型历史）；清压缩态的路径（压缩点被删）两列随之置 null。全程幂等——补列 pragma
 *  判缺（addMissingColumns，v20–v23 同法）；不走 v1 快照（同 v20 的理由：指纹变化会触发
 *  旧开发库 drop 重建）；只用不带绑定参数的裸 SQL、不调模型面（真库重放测试的 Prisma
 *  替身只有 raw 面）。不回填存量会话（两列保持 NULL = 旧行为，下一次压缩起带窗口） */
export async function ensureCompactionKeptWindow(): Promise<void> {
  await addMissingColumns(COMPACTION_KEPT_WINDOW_COLUMNS);
}
