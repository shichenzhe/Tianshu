import fs from "node:fs";
import path from "node:path";
import { app } from "electron"; // 用于 Electron 应用的全局功能
import { PrismaClient } from "../generated/prisma/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { databaseDir } from "./paths";
import { ensureTianshuData } from "./tianshu-data";
// 副作用导入：statement 缓存补丁须在 adapter 创建 Database 实例前生效
// （Node 24 代运行时 Statement GC finalizer 竞态崩溃，详见补丁文件头注释）
import "./sqlite-stmt-cache";

// 判断当前环境是否是开发环境
const isDevelopment = !app.isPackaged;
// 建库前先完成数据根装配与历史迁移（含自定义根冷迁移——SQLite 运行中
// 不可搬，必须赶在打开连接之前；打包器模块顺序不可依赖，消费者自查，
// 见 tianshu-data.ts 头注释）
ensureTianshuData();
const databasePath = databaseDir();

if (!fs.existsSync(databasePath)) {
  fs.mkdirSync(databasePath, { recursive: true });
}

const dbFilePath = path.join(databasePath, "local.db").replace(/\\/g, "/");
process.env.DATABASE_URL = `file:${dbFilePath}`;
console.info("db version:", process.env.DATABASE_URL);

const adapter = new PrismaBetterSqlite3({ url: dbFilePath });
const prisma = new PrismaClient({
  adapter,
  // info 级会启用 query 事件（每条 SQL 一条日志）：后台定时器与聊天热路径
  // 常年产生数万条/天，生产环境纯开销——仅开发环境保留方便调试
  log: isDevelopment ? ["info", "warn", "error"] : ["warn", "error"],
});

// SQLite 调优（WAL + NORMAL 同步）：应用有多个后台写源（chat 落库、
// automation 定时 tick、audit 批量 flush），默认 DELETE 日志模式下读写
// 互斥会周期性互卡；WAL 持久化到库文件头（幂等），失败仅记日志不阻塞启动
void prisma
  .$queryRawUnsafe("PRAGMA journal_mode=WAL")
  .then(() => prisma.$queryRawUnsafe("PRAGMA synchronous=NORMAL"))
  .catch((e) => console.error("SQLite PRAGMA 调优失败:", e));

// —— schema 迁移性 ensure 已整体迁 electron/infrastructure/migrations/
// steps.ts 并编为 v8..v17 版本步骤（AR-T2 S2，2026-12-05）；本文件只剩
// prisma 单例装配与运行时维护项 ——

/**
 * 埋点/监控事件表 90 天保留期裁剪（M12 运行时维护段——AR-T2 S2 从
 * ensureEventStatMaintenance 拆出：索引补建是迁移（steps.ts
 * ensureEventStatIndexes/v17），裁剪防 append-only 表无界增长是每次启动
 * 的维护动作，fire-and-forget 失败仅日志）。须在事件表建成（迁移 v11）
 * 之后调用。
 */
export async function pruneExpiredEventStats(): Promise<void> {
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  await prisma.skillStat.deleteMany({ where: { createdAt: { lt: cutoff } } });
  await prisma.automationStat.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  // 监控事件表（token/工具监控）同享 90 天保留期：与埋点表同为
  // append-only 高频写入，不裁剪会无界增长
  await prisma.llmCallEvent.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  await prisma.toolCallEvent.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
}

export default prisma;
