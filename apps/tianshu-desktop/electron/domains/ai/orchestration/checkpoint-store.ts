/**
 * checkpoints.db 独立库装配层（A1 批 Task 2，2026-11-25）：graph 执行链
 * LangGraph checkpointer 的库装配——官方 SqliteSaver 以外部 better-sqlite3
 * 实例注入（选型 ruling：不用 fromConnString，连接管理收仓内），库文件落
 * 数据根 database/ 分组（paths.checkpointsDbPath，与主库 local.db 同目录
 * 两文件各自 WAL 互不干扰）。
 *
 * 生命周期：懒建单例（首访问 mkdir 父目录 + 建连接 + saver；重复访问零
 * 重建）+ 复用 + 进程退出关闭（Application quit 钩子，close 幂等，关后
 * 再访问即重开）。saver 首次使用幂等建 checkpoints/writes 两表并开 WAL
 * （包内 setup 行为，本层不重复设 pragma）。
 *
 * thread_id 沿 executor invoke 既有确定性映射 graph-{graphId}-run-{runId}
 * （threadIdOfRun 可反解）；deleteThreadByRun 供 run 清理面按 thread 清
 * checkpoint 行。chat 面每轮独立 thread（A2 批 Task 3，spec 2026-11-26
 * 裁定 1）：chat-{sessionId}-turn-{turnKey}（turnKey 为 chat.service 发送
 * 时分配的 uuid）——deleteChatThread 供发送路径终态清理（裁定 3：正常完/
 * 主动停止/审批超时拒绝即终态删 thread，意外中断保留供恢复探测），
 * deleteChatThreadsBySession 供会话删除面前缀批清（裁定 1/6：会话全量
 * thread 一次清，graph 命名空间不受波及）。
 *
 * 清理联动（批 1 deferred ② 收口）：purgeRunExternals 供 run 删除面
 * （automation-retention / deleteTasks / deleteGraph）在 DB 行删除事务
 * 成功后调用——checkpoint thread 按 thread_id 删 + run-assets/{runId}
 * 外置目录删（A3 T4 writeRunAsset 产物，此前无清理路径）；全程吞错记
 * warn，清理失败绝不炸删除主链。
 */
import { existsSync, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { checkpointsDbPath, workflowAssetsDir } from "../../../commons/paths";
import Log from "../../../commons/Log";

/** run 级 thread_id（executor invoke 注入形态单源；可反解 */
export function threadIdOfRun(graphId: number, runId: number): string {
  return `graph-${graphId}-run-${runId}`;
}

/** 聊天每轮 thread_id（A2 批 Task 3 裁定 1）：turnKey 为 chat.service
 * 发送时分配的 uuid（assistant 行落库在流收尾后，行 id 无法先行承载；
 * 恢复探测与会话批清均按 chat-{sessionId}-turn- 前缀可枚举，无需映射表） */
export function chatThreadId(sessionId: number, turnKey: string): string {
  return `chat-${sessionId}-turn-${turnKey}`;
}

/** 中断可恢复轮探测载荷（A2 批 Task 4 裁定 3）：turnKey 回填 chat:resumeTurn；
 *  interruptedAt 为最新 checkpoint 时间（ISO，尽力估计——uuid v6 时间戳） */
export interface PendingChatTurn {
  threadId: string;
  turnKey: string;
  interruptedAt: string | null;
}

/** uuid v6 时间戳（checkpoint_id 形态，RFC 9562：time_high<<28|time_mid<<12
 *  |time_low，60 bit × 100ns，格里高利 1582-10-15 历元）→ Unix 毫秒；
 *  非 uuid 形态/解析失败返回 null。本机标定实测与 Date.now() 同毫秒级一致 */
function checkpointIdToUnixMs(id: string): number | null {
  const hex = id.replace(/-/g, "");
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

/** 探测惰性前置：库文件未物化（存量安装从未跑过带 saver 的流）或表未建
 *  时不为此建空库（deleteThreadByRun 同款 F-4 裁定）；返回 null = 不可探测 */
function probeReady(): Database.Database | null {
  if (!store && !existsSync(checkpointsDbPath())) {
    return null;
  }
  const current = ensureStore();
  if (!checkpointsTableExists(current.db)) {
    return null;
  }
  return current.db;
}

/** 该会话最新 pending 聊天轮探测（A2 批 Task 4 裁定 3 恢复语义）。形态 =
 *  前缀 GLOB 扫 + checkpoint 时间序：thread_id GLOB chat-{sessionId}-turn-*
 *  命中该会话全部轮（段边界精确），按 MAX(checkpoint_id)（uuid v6 字典序
 *  = 时序）取最新轮。「非清理态」无须额外标记——终态轮在 streamAndPersist
 *  finally 已删，存在即 pending。全程吞错记 warn（探测挂在 status 面不炸） */
export function latestPendingChatTurn(
  sessionId: number,
): PendingChatTurn | null {
  try {
    const db = probeReady();
    if (!db) {
      return null;
    }
    const prefix = chatThreadId(sessionId, "");
    const row = db
      .prepare(
        "SELECT thread_id AS tid, MAX(checkpoint_id) AS cid FROM checkpoints WHERE thread_id GLOB ? GROUP BY thread_id ORDER BY cid DESC LIMIT 1",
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
    Log.warn(`chat pending 轮探测失败 (session ${sessionId})`, e);
    return null;
  }
}

/** 单 thread 最新 checkpoint 时间（ISO；thread 缺席/库未物化/解析失败
 *  null）——resumeTurn 幽灵缝过滤（thread 时间早于会话行 = id 复用孤儿）
 *  用；与 latestPendingChatTurn 同源时间语义 */
export async function chatThreadLastCheckpointAt(
  threadId: string,
): Promise<string | null> {
  try {
    const db = probeReady();
    if (!db) {
      return null;
    }
    const row = db
      .prepare(
        "SELECT MAX(checkpoint_id) AS cid FROM checkpoints WHERE thread_id = ?",
      )
      .get(threadId) as { cid: string } | undefined;
    if (!row?.cid) {
      return null;
    }
    return checkpointIdToIso(row.cid);
  } catch (e) {
    Log.warn(`chat thread checkpoint 时间探测失败 (${threadId})`, e);
    return null;
  }
}

interface CheckpointStore {
  db: Database.Database;
  saver: SqliteSaver;
}

let store: CheckpointStore | null = null;

/** 懒建并取当前 store（单例；重复访问零重建） */
function ensureStore(): CheckpointStore {
  if (!store) {
    const dbPath = checkpointsDbPath();
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new Database(dbPath);
    store = { db, saver: new SqliteSaver(db) };
  }
  return store;
}

/** saver 懒建单例（装配层 graphCompileOptions port 经此注入 compile 口） */
export function getCheckpointSaver(): SqliteSaver {
  return ensureStore().saver;
}

/** checkpoints 表是否已建（saver setup 首次使用前缺席——避免对空库
 * deleteThread 报 no such table；sqlite_master 探测零副作用） */
function checkpointsTableExists(db: Database.Database): boolean {
  const row = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'checkpoints'",
    )
    .get();
  return row !== undefined;
}

/** 删 run 级 checkpoint thread（连带 writes 行，包内 deleteThread 事务）；
 * 表未建（从未跑过图）时静默无操作。清理面惰性：库文件未物化（存量
 * 安装从未跑过带 saver 的图）不为此建空库（review F-4） */
export async function deleteThreadByRun(
  graphId: number,
  runId: number,
): Promise<void> {
  if (!store && !existsSync(checkpointsDbPath())) {
    return;
  }
  const current = ensureStore();
  if (!checkpointsTableExists(current.db)) {
    return;
  }
  await current.saver.deleteThread(threadIdOfRun(graphId, runId));
}

/** 删单轮聊天 thread（发送路径终态清理面，A2 批 Task 3 裁定 3：正常完/
 * 主动停止/审批超时拒绝为终态——收尾主动清；意外中断不调用本函数，
 * thread 保留供恢复探测）；表未建/库未物化时静默无操作（deleteThreadByRun
 * 同款惰性，不为此物化空库） */
export async function deleteChatThread(threadId: string): Promise<void> {
  if (!store && !existsSync(checkpointsDbPath())) {
    return;
  }
  const current = ensureStore();
  if (!checkpointsTableExists(current.db)) {
    return;
  }
  await current.saver.deleteThread(threadId);
}

/** 会话删除面批清（裁定 1/6）：该会话全部聊天 thread 一次清。形态为
 * list——checkpoints 表 SELECT DISTINCT thread_id（前缀 chat-{sessionId}-
 * turn- 命中，段边界精确：chat-12-turn- 不误伤 chat-123-turn-）后逐
 * thread 走包内 deleteThread（checkpoints/writes 两表清理单源在包）。
 * 全程吞错记 warn（挂删除主链——purgeRunExternals 同语义：路径解析/库
 * 访问等任何失败绝不炸会话删除），graph 命名空间与他会话 thread 不受波及 */
export async function deleteChatThreadsBySession(
  sessionId: number,
): Promise<void> {
  try {
    if (!store && !existsSync(checkpointsDbPath())) {
      return;
    }
    const current = ensureStore();
    if (!checkpointsTableExists(current.db)) {
      return;
    }
    const rows = current.db
      .prepare(
        // GLOB 而非 LIKE（T3 review M-1）：thread_id 含小写字母时 LIKE 不触发
        // SQLite 前缀优化（EXPLAIN 实证 covering index 全扫），GLOB 走索引
        // 范围；thread_id 全小写/数字/连字符，大小写敏感无语义差。段边界
        // 精确性同 LIKE（chat-12-turn-* 不误伤 chat-123-turn-*）
        "SELECT DISTINCT thread_id AS tid FROM checkpoints WHERE thread_id GLOB ?",
      )
      .all(`${chatThreadId(sessionId, "")}*`) as Array<{ tid: string }>;
    for (const row of rows) {
      try {
        await current.saver.deleteThread(row.tid);
      } catch (e) {
        Log.warn(`chat thread 批清失败 (session ${sessionId})`, e);
      }
    }
  } catch (e) {
    Log.warn(`chat thread 批清失败 (session ${sessionId})`, e);
  }
}

/** 删 run-assets/{runId} 外置目录（超长 IO 外置产物，A3 T4）；目录缺席
 * 静默（force），失败吞错记 warn */
export async function removeRunAssets(runIds: number[]): Promise<void> {
  for (const runId of runIds) {
    try {
      await rm(path.join(workflowAssetsDir(), "run-assets", String(runId)), {
        recursive: true,
        force: true,
      });
    } catch (e) {
      Log.warn(`run-assets 目录清理失败 (run ${runId})`, e);
    }
  }
}

/** run 删除面统一外置清理：graphId 非 null 删 checkpoint thread（prompt
 * run 无 thread）+ 全量删 run-assets 目录；逐项吞错 */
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
      Log.warn(`checkpoint thread 清理失败 (run ${run.id})`, e);
    }
  }
  await removeRunAssets(runs.map((run) => run.id));
}

/** 进程退出关闭（Application quit 钩子）；幂等，关后再访问即重开 */
export function closeCheckpointStore(): void {
  if (!store) {
    return;
  }
  try {
    store.db.close();
  } catch (e) {
    Log.warn("checkpoints.db 关闭失败", e);
  }
  store = null;
}
