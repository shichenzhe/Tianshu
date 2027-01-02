/**
 * checkpoints.db 独立库装配层（A1 批 Task 2，2026-11-25）——desktop
 * electron/domains/ai/orchestration/checkpoint-store.ts 的 server mirror：
 * 官方 SqliteSaver 以外部 better-sqlite3 实例注入（选型 ruling：不用
 * fromConnString），库文件落数据根直下 checkpoints.db（executor-runtime
 * 三目录同根派生：TIANSHU_DATA_ROOT > config 数据根 > ~/.tianshu-server）。
 *
 * server 独有 ABI 面（desktop 无此分叉）：本进程为系统 Node，而 monorepo
 * 主树 node_modules 的 better-sqlite3 常驻 Electron ABI（双 ABI 根治
 * 2026-11-04）——native/SqliteSaver 均函数内懒 require。ABI 不配的失败
 * 点在**构造器**而非 require（bindings 包把 dlopen 延迟到 new Database，
 * monorepo 运行时 require 成功、构造抛 ERR_DLOPEN_FAILED）；Docker
 * bundle 白名单未随行时 require 层即 MODULE_NOT_FOUND——两段失败均被
 * 接住：warn 一次并降级停用 saver（getCheckpointSaver 返回 undefined，
 * 装配面注空 compile 参数，未接路径行为零变化）；jest 经 moduleNameMapper
 * 指桌面 .native-node node-ABI 副本（与 desktop vitest alias 同一策略）。
 *
 * 生命周期：懒建单例 + 复用 + 进程退出关闭（GraphModule onModuleDestroy，
 * close 幂等）；saver 首次使用幂等建 checkpoints/writes 两表并开 WAL。
 * thread_id 双命名空间共库隔离：graph run 沿 executor invoke 既有映射
 * graph-{graphId}-run-{runId}；chat 面每轮独立 thread（resumeTurn 远程化批
 * Task 1，desktop electron/domains/ai/orchestration/checkpoint-store.ts 同名
 * 函数族逐行同构 mirror——A2 批 Task 3 裁定 1）：chat-{sessionId}-turn-
 * {turnKey}（turnKey 为发送路径分配的 uuid）——deleteChatThread 供发送路径
 * 终态清理（裁定 3：正常完/主动停止/审批超时拒绝即终态删 thread，意外中断
 * 保留供恢复探测），deleteChatThreadsBySession 供会话删除面前缀批清（裁定
 * 1/6：会话全量 thread 一次清，graph 命名空间不受波及），
 * latestPendingChatTurn/chatThreadLastCheckpointAt 供恢复探测（T2 探测面/
 * resumeTurn 端点消费）。chat 面探测/清理增 graph 运行时未装守卫（desktop
 * 无此分叉，见 chatStoreReady 头注释）。
 *
 * 清理联动（批 1 deferred ② 收口）：purgeRunExternals 供 run 删除面
 * （automation-retention / deleteTasks / deleteGraph）在 DB 行删除事务
 * 成功后调用——checkpoint thread + run-assets/{runId} 外置目录，全程
 * 吞错记 warn。
 */
// typed-lint（LD 批，台账 P2-2）：better-sqlite3 经 @langchain/langgraph-checkpoint-sqlite
// 传递而来、类型 @types/better-sqlite3 由服务端 devDependencies 自己声明；LD 批起
// 没有 vendor-decls 的 any 声明——require 懒加载三行与 require-await 逐行豁免（理由见各指令行）
import { mkdirSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import { graphExecutorRuntime } from './executor-runtime';
import type DatabaseType from 'better-sqlite3';
// F-5：better-sqlite3 无自带 .d.ts，上行类型解析依赖 @types/better-sqlite3
// ——LD 批起由服务端 devDependencies 自己声明，Docker builder 同样装得到
// （此前靠 desktop devDep 提升、镜像 context 无 desktop）；tsconfig
// noImplicitAny:false 下缺 @types 仍静默 any 而非 TS7016——未来收紧该
// 开关时缺席即硬错。
import type { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';

const logger = new Logger('checkpoint-store');

/** run 级 thread_id（executor invoke 注入形态单源；可反解） */
export function threadIdOfRun(graphId: number, runId: number): string {
  return `graph-${graphId}-run-${runId}`;
}

/** 聊天每轮 thread_id（desktop A2 批 Task 3 裁定 1 mirror）：turnKey 为
 *  发送路径分配的 uuid（assistant 行落库在流收尾后，行 id 无法先行承载；
 *  恢复探测与会话批清均按 chat-{sessionId}-turn- 前缀可枚举，无需映射表） */
export function chatThreadId(sessionId: number, turnKey: string): string {
  return `chat-${sessionId}-turn-${turnKey}`;
}

/** 中断可恢复轮探测载荷（desktop A2 批 Task 4 裁定 3 mirror）：turnKey
 *  回填 resumeTurn 端点（T2）；interruptedAt 为最新 checkpoint 时间
 *  （ISO，尽力估计——uuid v6 时间戳） */
export interface PendingChatTurn {
  threadId: string;
  turnKey: string;
  interruptedAt: string | null;
}

/** uuid v6 时间戳（checkpoint_id 形态，RFC 9562：time_high<<28|time_mid<<12
 *  |time_low，60 bit × 100ns，格里高利 1582-10-15 历元）→ Unix 毫秒；
 *  非 uuid 形态/解析失败返回 null。本机标定实测与 Date.now() 同毫秒级一致 */
function checkpointIdToUnixMs(id: string): number | null {
  const hex = id.replace(/-/g, '');
  if (hex.length !== 32) {
    return null;
  }
  try {
    const ticks =
      (BigInt(`0x${hex.slice(0, 8)}`) << 28n) |
      (BigInt(`0x${hex.slice(8, 12)}`) << 12n) |
      BigInt(`0x${hex.slice(13, 16)}`);
    const ms = Number(ticks / 10000n) - 12219292800000;
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

/** checkpoint_id（uuid v6 字典序 = 时序）→ ISO 时间（解析失败 null） */
function checkpointIdToIso(id: string): string | null {
  const ms = checkpointIdToUnixMs(id);
  return ms === null ? null : new Date(ms).toISOString();
}

/** chat 面就绪探测（desktop probeReady 同语义位，server 适配形）：库文件
 *  未物化（存量安装从未跑过带 saver 的流）或表未建时不为此建空库（F-4
 *  裁定）；ABI 降级（saverUnavailable sticky）与 graph 域运行时未装
 *  （graphExecutorRuntime() 未安装即抛——测试直构 runner 等 chat 独立
 *  形态）静默不可用（desktop 无运行时中介层此分叉，差异披露 task-1-report）。
 *  返回 null = 不可探测/无操作 */
function chatStoreReady(): CheckpointStore | null {
  if (store) {
    // 既有连接在座：仅表缺席（从未跑过带 saver 的流）不可探测
    return checkpointsTableExists(store.db) ? store : null;
  }
  try {
    if (!existsSync(graphExecutorRuntime().checkpointsDbPath())) {
      return null;
    }
  } catch {
    // 运行时未装（executor-runtime 未安装即抛）→ 静默不可用
    return null;
  }
  const saver = getCheckpointSaver();
  // getCheckpointSaver 成功即 store 已物化（saver 自 store.saver 取）——
  // as 重放宽早返回分支留下的 null 收窄
  const reloaded = store as CheckpointStore | null;
  if (!saver || !reloaded || !checkpointsTableExists(reloaded.db)) {
    return null;
  }
  return reloaded;
}

/** 该会话最新 pending 聊天轮探测（desktop A2 批 Task 4 裁定 3 恢复语义
 *  mirror）。形态 = 前缀 GLOB 扫 + checkpoint 时间序：thread_id GLOB
 *  chat-{sessionId}-turn-* 命中该会话全部轮（段边界精确），按
 *  MAX(checkpoint_id)（uuid v6 字典序 = 时序）取最新轮。「非清理态」无须
 *  额外标记——终态轮在 streamAndPersist finally 已删，存在即 pending。全程
 *  吞错记 warn（探测挂在 status 面不炸） */
export function latestPendingChatTurn(
  sessionId: number,
): PendingChatTurn | null {
  try {
    const current = chatStoreReady();
    if (!current) {
      return null;
    }
    const prefix = chatThreadId(sessionId, '');
    const row = current.db
      .prepare(
        'SELECT thread_id AS tid, MAX(checkpoint_id) AS cid FROM checkpoints WHERE thread_id GLOB ? GROUP BY thread_id ORDER BY cid DESC LIMIT 1',
      )
      .get(`${prefix}*`) as { tid: string; cid: string } | undefined;
    if (!row) {
      return null;
    }
    return {
      threadId: row.tid,
      turnKey: row.tid.slice(prefix.length),
      interruptedAt: checkpointIdToIso(row.cid),
    };
  } catch (e) {
    logger.warn(`chat pending 轮探测失败 (session ${sessionId})`, e);
    return null;
  }
}

/** 单 thread 最新 checkpoint 时间（ISO；thread 缺席/库未物化/解析失败
 *  null）——resumeTurn 幽灵缝过滤（thread 时间早于会话行 = id 复用孤儿）
 *  用；与 latestPendingChatTurn 同源时间语义 */
// eslint-disable-next-line @typescript-eslint/require-await -- 签名与桌面同名函数族逐行同构，消费面 await 形态保持；函数体全同步
export async function chatThreadLastCheckpointAt(
  threadId: string,
): Promise<string | null> {
  try {
    const current = chatStoreReady();
    if (!current) {
      return null;
    }
    const row = current.db
      .prepare(
        'SELECT MAX(checkpoint_id) AS cid FROM checkpoints WHERE thread_id = ?',
      )
      .get(threadId) as { cid: string } | undefined;
    if (!row?.cid) {
      return null;
    }
    return checkpointIdToIso(row.cid);
  } catch (e) {
    logger.warn(`chat thread checkpoint 时间探测失败 (${threadId})`, e);
    return null;
  }
}

interface CheckpointStore {
  db: DatabaseType.Database;
  saver: SqliteSaver;
}

/** 懒加载面（ABI 见文件头注释；type-only import 零运行时载荷） */
interface SaverModules {
  Database: typeof DatabaseType;
  SqliteSaver: new (db: DatabaseType.Database) => SqliteSaver;
}

let store: CheckpointStore | null = null;
let saverModules: SaverModules | undefined;
/** 降级标记（载入或构造任一段失败置位；sticky——置位后本进程不再尝试，
 * 防每次图编译重试构造 + warn 刷屏，review R-1） */
let saverUnavailable = false;

function loadSaverModules(): SaverModules | undefined {
  if (saverModules) {
    return saverModules;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- 同步懒加载：缺依赖时由 catch 降级；本文件是漂移清单里的永久分叉，不为类型收窄动代码行
    const Database = require('better-sqlite3');
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- 同步懒加载：缺依赖时由 catch 降级；本文件是漂移清单里的永久分叉，不为类型收窄动代码行
    const { SqliteSaver } = require('@langchain/langgraph-checkpoint-sqlite');
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- 承接上两行的 any 值，按 SaverModules 的结构类型落位
    saverModules = { Database, SqliteSaver };
  } catch (e) {
    saverUnavailable = true;
    logger.warn(
      `SqliteSaver 不可用（better-sqlite3 载入失败，checkpoints 停用降级）: ${e}`,
    );
  }
  return saverModules;
}

/** saver 懒建单例；载入/构造任一段失败降级 undefined（装配面注空
 * compile 参数）。降级 sticky 收口于此（review R-1）：标记检查先于
 * 模块缓存取用——构造失败分支 saverModules 已缓存，若靠
 * loadSaverModules 内部检查会先命中缓存而绕过标记，导致每次调用
 * 重试构造 + 重复 warn。路径解析在 try 外：运行时未装配属配置错误，
 * 按现状上抛由调用面处置 */
export function getCheckpointSaver(): SqliteSaver | undefined {
  if (store) {
    return store.saver;
  }
  if (saverUnavailable) {
    return undefined;
  }
  const mods = loadSaverModules();
  if (!mods) {
    return undefined;
  }
  const dbPath = graphExecutorRuntime().checkpointsDbPath();
  try {
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new mods.Database(dbPath);
    store = { db, saver: new mods.SqliteSaver(db) };
    return store.saver;
  } catch (e) {
    // 构造期失败与载入期同款降级（review F-1）：monorepo 主树
    // Electron ABI 副本于系统 Node 即此形态——require 成功而
    // new Database 抛 ERR_DLOPEN_FAILED，不接住即穿透 compile 口
    // 使每次图运行 failed
    saverUnavailable = true;
    logger.warn(
      `SqliteSaver 不可用（checkpoints.db 打开/构造失败，checkpoints 停用降级）: ${e}`,
    );
    return undefined;
  }
}

/** checkpoints 表是否已建（saver setup 首次使用前缺席——避免对空库
 * deleteThread 报 no such table；sqlite_master 探测零副作用） */
function checkpointsTableExists(db: DatabaseType.Database): boolean {
  const row = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'checkpoints'",
    )
    .get();
  return row !== undefined;
}

/** 删 run 级 checkpoint thread（连带 writes 行，包内 deleteThread 事务）；
 * saver 停用（降级）或表未建时静默无操作。清理面惰性：库文件未物化
 * （存量安装从未跑过带 saver 的图）不为此建空库（review F-4） */
export async function deleteThreadByRun(
  graphId: number,
  runId: number,
): Promise<void> {
  if (!store && !existsSync(graphExecutorRuntime().checkpointsDbPath())) {
    return;
  }
  const current = getCheckpointSaver();
  if (!current || !store || !checkpointsTableExists(store.db)) {
    return;
  }
  await current.deleteThread(threadIdOfRun(graphId, runId));
}

/** 删单轮聊天 thread（desktop A2 批 Task 3 裁定 3 mirror）：发送路径终态
 *  清理面——正常完/主动停止/审批超时拒绝为终态（chat-runner streamAndPersist
 *  finally），意外中断不调用本函数，thread 保留供恢复探测；表未建/库未物化
 *  /运行时未装时静默无操作（deleteThreadByRun 同款惰性，不为此物化空库） */
export async function deleteChatThread(threadId: string): Promise<void> {
  const current = chatStoreReady();
  if (!current) {
    return;
  }
  await current.saver.deleteThread(threadId);
}

/** 会话删除面批清（desktop 裁定 1/6 mirror）：该会话全部聊天 thread 一次
 *  清。形态为 list——checkpoints 表 SELECT DISTINCT thread_id（前缀
 *  chat-{sessionId}-turn- 命中，段边界精确：chat-12-turn- 不误伤
 *  chat-123-turn-）后逐 thread 走包内 deleteThread（checkpoints/writes 两表
 *  清理单源在包）。全程吞错记 warn（挂删除主链——purgeRunExternals 同语义：
 *  路径解析/库访问等任何失败绝不炸会话删除），graph 命名空间与他会话
 *  thread 不受波及 */
export async function deleteChatThreadsBySession(
  sessionId: number,
): Promise<void> {
  try {
    const current = chatStoreReady();
    if (!current) {
      return;
    }
    const rows = current.db
      .prepare(
        // GLOB 而非 LIKE（desktop T3 review M-1 同款）：thread_id 含小写
        // 字母时 LIKE 不触发 SQLite 前缀优化（EXPLAIN 实证 covering index
        // 全扫），GLOB 走索引范围；thread_id 全小写/数字/连字符，大小写
        // 敏感无语义差。段边界精确性同 LIKE（chat-12-turn-* 不误伤
        // chat-123-turn-*）
        'SELECT DISTINCT thread_id AS tid FROM checkpoints WHERE thread_id GLOB ?',
      )
      .all(`${chatThreadId(sessionId, '')}*`) as Array<{ tid: string }>;
    for (const row of rows) {
      try {
        await current.saver.deleteThread(row.tid);
      } catch (e) {
        logger.warn(`chat thread 批清失败 (session ${sessionId})`, e);
      }
    }
  } catch (e) {
    logger.warn(`chat thread 批清失败 (session ${sessionId})`, e);
  }
}

/** 删 run-assets/{runId} 外置目录（超长 IO 外置产物，A3 T4）；目录缺席
 * 静默（force），失败吞错记 warn */
export async function removeRunAssets(runIds: number[]): Promise<void> {
  const assetsRoot = graphExecutorRuntime().workflowAssetsDir();
  for (const runId of runIds) {
    try {
      await rm(join(assetsRoot, 'run-assets', String(runId)), {
        recursive: true,
        force: true,
      });
    } catch (e) {
      logger.warn(`run-assets 目录清理失败 (run ${runId})`, e);
    }
  }
}

/** run 删除面统一外置清理：graphId 非 null 删 checkpoint thread（prompt
 * run 无 thread）+ 全量删 run-assets 目录；逐项吞错（运行时未装配等
 * 环境性失败记 warn 不炸删除主链） */
export async function purgeRunExternals(
  runs: Array<{ id: number; graphId: number | null }>,
): Promise<void> {
  if (runs.length === 0) {
    return;
  }
  for (const run of runs) {
    if (run.graphId == null) {
      continue;
    }
    try {
      await deleteThreadByRun(run.graphId, run.id);
    } catch (e) {
      logger.warn(`checkpoint thread 清理失败 (run ${run.id})`, e);
    }
  }
  try {
    await removeRunAssets(runs.map((run) => run.id));
  } catch (e) {
    logger.warn('run-assets 清理失败', e);
  }
}

/** 进程退出关闭（GraphModule onModuleDestroy）；幂等，关后再访问即重开 */
export function closeCheckpointStore(): void {
  if (!store) {
    return;
  }
  try {
    store.db.close();
  } catch (e) {
    logger.warn('checkpoints.db 关闭失败', e);
  }
  store = null;
}
