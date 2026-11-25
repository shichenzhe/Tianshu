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
 * checkpoint 行。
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
