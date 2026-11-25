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
 * thread_id 沿 executor invoke 既有映射 graph-{graphId}-run-{runId}。
 *
 * 清理联动（批 1 deferred ② 收口）：purgeRunExternals 供 run 删除面
 * （automation-retention / deleteTasks / deleteGraph）在 DB 行删除事务
 * 成功后调用——checkpoint thread + run-assets/{runId} 外置目录，全程
 * 吞错记 warn。
 */
// eslint 并检适配（GA-T4 备案先例 db-client.ts 整文件豁免同款）：
// better-sqlite3 默认导入在 eslint projectService 下判 any（tsc 正常，
// traceResolution 命中 @types/better-sqlite3@9.6.0），函数内 require 的
// 懒加载形态叠加该判型——unsafe-*/no-require-imports 系均为该环境噪音
//（require 懒加载即本文件的 ABI 安全机制本体，见头注释）；豁免不改
// 运行时行为
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-require-imports */
import { mkdirSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import { graphExecutorRuntime } from './executor-runtime';
import type DatabaseType from 'better-sqlite3';
// F-5 备案：better-sqlite3 无自带 .d.ts，本行类型解析依赖根 node_modules
// @types/better-sqlite3（desktop devDep 提升）+ tsconfig noImplicitAny:false
// （缺席侧如 Docker builder 树静默 any 而非 TS7016）——未来收紧该开关时
// Docker 构建需先补 @types 随行。
import type { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';

const logger = new Logger('checkpoint-store');

/** run 级 thread_id（executor invoke 注入形态单源；可反解） */
export function threadIdOfRun(graphId: number, runId: number): string {
  return `graph-${graphId}-run-${runId}`;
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
    const Database = require('better-sqlite3');
    const { SqliteSaver } = require('@langchain/langgraph-checkpoint-sqlite');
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
