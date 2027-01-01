// 迁移注册表（AR-T2 S1，spec 2026-12-05-audit-remediation §2）：
// script/v1..v7 与 ensure* 散点的单一收编点。执行语义与 Application
// 既有 for-loop 等价——v1 快照文件零改动（sha256 指纹不变，不触发
// snapshot-guard 任何分支）。v8+ 由 S2 追加（ensure* 收编为代码步骤）。
import fs from "node:fs";
import path from "node:path";
import SqlFileExecutor from "../../commons/sql-file-executor";
import * as steps from "./steps";

export interface Migration {
  version: number;
  id: string;
  /** 幂等 up：失败不落账（下次启动重放——幂等性保证重放安全） */
  up: () => Promise<void>;
}

/** script 目录双形态解析（一次探测）：
 *  打包态——vite syncElectronAssets 把 infrastructure/script 复制到与
 *  bundle 同级的 dist-electron/script（Application 恒跑 bundle 内故其
 *  __dirname 锚成立；本模块源码位于 infrastructure/ 下，两形态目录深度
 *  不同）；源码态（vitest）——electron/infrastructure/script。双缺返回
 *  null，首步执行时清晰抛错（勿静默跳过——缺 script 的迁移是结构性
 *  故障）。 */
let cachedScriptBase: string | null | undefined;
function resolveScriptBase(): string | null {
  if (cachedScriptBase !== undefined) return cachedScriptBase;
  const candidates = [
    path.join(__dirname, "script"),
    path.join(__dirname, "..", "script"),
  ];
  cachedScriptBase = candidates.find((p) => fs.existsSync(p)) ?? null;
  return cachedScriptBase;
}

/** script/vN 目录执行（upgrade-table.sql 必跑；upgrade-data.sql 缺席容忍
 *  ——SqlFileExecutor 对不存在文件静默返回，data 错误沿既有语义记日志不
 *  中止——Application.initDatabase 296-313 行为原样继承） */
function runScriptDir(dir: string): () => Promise<void> {
  return async () => {
    const base = resolveScriptBase();
    if (!base) {
      throw new Error(
        "迁移 script 目录不可达（打包态 dist-electron/script 或源码态 infrastructure/script 均缺失）",
      );
    }
    const executor = new SqlFileExecutor();
    await executor.executeFile(path.join(base, dir, "upgrade-table.sql"));
    try {
      await executor.executeFile(path.join(base, dir, "upgrade-data.sql"));
    } catch (e) {
      console.error(`upgrade data error (${dir})`, e);
    }
  };
}

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, id: "v1-snapshot", up: runScriptDir("v1") },
  { version: 2, id: "v2-uitest-tables", up: runScriptDir("v2") },
  { version: 3, id: "v3-uitest-columns", up: runScriptDir("v3") },
  { version: 4, id: "v4-uitest-credential", up: runScriptDir("v4") },
  { version: 5, id: "v5-uitest-central-id", up: runScriptDir("v5") },
  { version: 6, id: "v6-uitest-team-credential", up: runScriptDir("v6") },
  { version: 7, id: "v7-llm-calibration", up: runScriptDir("v7") },
  // —— S2 收编（AR-T2，2026-12-05）：原散点 ensure* 迁为版本步骤。存量库
  //  db_version=7 → 从 v8 起补跑（幂等 SQL 对已应用效果 no-op）；全新库
  //  v1..终版全量重放。顺序钉死既有阶梯约束：runSessionColumns(15) 先于
  //  legacy 清理(16)——cleanup 的 where 引用新列；monitor(11) 先于事件
  //  索引(17)——索引依赖表在场。事件表 90 天裁剪是运行时维护非迁移，
  //  在 prisma-client.pruneExpiredEventStats。
  { version: 8, id: "artifact-table", up: steps.ensureArtifactTable },
  {
    version: 9,
    id: "provider-context-window",
    up: steps.ensureProviderColumns,
  },
  { version: 10, id: "mcp-oauth-column", up: steps.ensureMcpColumns },
  { version: 11, id: "monitor-tables", up: steps.ensureMonitorTables },
  { version: 12, id: "graph-run-node", up: steps.ensureGraphRunNodeTable },
  { version: 13, id: "approval-pending", up: steps.ensureApprovalPendingTable },
  { version: 14, id: "llm-calibration", up: steps.ensureLlmCalibrationTable },
  { version: 15, id: "run-session-columns", up: steps.ensureRunSessionColumns },
  {
    version: 16,
    id: "legacy-graph-run-sessions",
    up: steps.cleanupGraphRunSessions,
  },
  { version: 17, id: "event-stat-indexes", up: steps.ensureEventStatIndexes },
  // v18（uitest P2 清账批 P2-2，2026-12-06）：testCase 中心缓存并发防重
  // 唯一索引（建前清重，ensureRunSessionColumns 先例形态）
  {
    version: 18,
    id: "uitest-central-unique-index",
    up: steps.ensureTestCaseCentralUniqueIndex,
  },
  // v19（uitest 工程版批 1，EN1 2026-12-07）：testCase 用例级配置列
  {
    version: 19,
    id: "uitest-case-config",
    up: steps.ensureTestCaseConfigColumn,
  },
  // v20（uitest 桌面端界面重做 DR 批1，2026-12-19）：用例目录/版本历史两
  // 表 + testCase 五列 + testRun 三列 + 三类回填
  {
    version: 20,
    id: "uitest-desktop-ui",
    up: steps.ensureUitestDesktopUi,
  },
  // v21（工作流列表第 3 批，2026-12-26）：automationRun 的 inputJson / degraded、
  // graphDefinition 的 runPresetsJson 三列 + 两条只扫索引的索引 + 降级标记回填
  {
    version: 21,
    id: "run-input-memory",
    up: steps.ensureRunInputMemory,
  },
  // v22（工作流版本历史批，2026-12-27）：graphDefinitionVersion 版本历史表 + 唯一索引
  // (graphId, version) + 索引 (userId, graphId)；只建表，不回填存量图
  {
    version: 22,
    id: "graph-version-history",
    up: steps.ensureGraphVersionHistory,
  },
  // v23（工作流团队共享批，2026-12-28）：graphDefinition 三个镜像列（centralId /
  // centralVersion / lastSyncedLocalVersion）+ 防并发双拉唯一索引 (userId, centralId)；
  // 只加列与索引，不回填存量图
  {
    version: 23,
    id: "graph-team-library",
    up: steps.ensureGraphTeamLibrary,
  },
  // v24（uitest AI 判定批，2026-12-31）：testStepResult 复核结论两列 +
  // testRun 诊断文本一列；只加列，不回填
  {
    version: 24,
    id: "uitest-ai-judgment",
    up: steps.ensureUitestAiJudgment,
  },
  // v25（会话压缩加固批 2，2026-12-31）：session 两个保留窗口列
  // （compactedKeptFromId / compactedKeptToId）；只加列，不回填存量会话。
  // 改号说明：这一步开发期原编号 v24，与同日另一条分支的 v24（uitest-ai-judgment）
  // 撞号后顺移为 v25。迁移执行器只按版本号记账（runner.ts）——已经按旧编号跑过它的
  // 开发库不会再跑 v24，会缺 uitest 的三列；所以这一步连同 v24 的补列一起重跑。
  // 两步都幂等（addMissingColumns：pragma 判缺才 ALTER），对 v23 及更早的库、按任一
  // 编号跑过 v24 的库、全新库都补齐。真库重放见 tests/infrastructure/migration-v25.test.ts
  {
    version: 25,
    id: "compaction-kept-window",
    up: async () => {
      await steps.ensureUitestAiJudgment();
      await steps.ensureCompactionKeptWindow();
    },
  },
];
