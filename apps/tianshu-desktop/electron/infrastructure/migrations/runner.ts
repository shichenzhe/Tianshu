// 迁移 runner（AR-T2 S1，spec 2026-12-05-audit-remediation §2）：读
// db_version → 依序补跑 version>current 的步骤。每步 up() 成功后**立即**
// 追加 db_version 行（逐步落账——中断后下次启动从断点续跑）；失败不落账
// 并 throw 中止启动——步骤幂等保证失败重放安全（spec §2 事务语义勘误：
// 「每步单事务」由「幂等 + 逐步落账 + 失败中止」替代，理由：ensure 步骤
// 含 findMany 业务逻辑且消费模块级 prisma 单例，无法干净包进 $transaction；
// 幂等性本身正是 ensure 惯例存在的理由，重放即恢复）。
import prisma from "../../commons/prisma-client";
import VersionRepository from "../version/version.repo";
import { MIGRATIONS, type Migration } from "./registry";

export interface MigrationRunResult {
  from: number;
  to: number;
  applied: string[];
}

/** 单点迁移执行。migrations 参数仅供测试注入（生产面缺省用 MIGRATIONS） */
export async function runMigrations(
  targetVersion: number,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<MigrationRunResult> {
  const current = await VersionRepository.getCurrent();
  const pending = migrations
    .filter((m) => m.version > current && m.version <= targetVersion)
    .sort((a, b) => a.version - b.version);
  if (pending.length === 0) {
    return { from: current, to: current, applied: [] };
  }
  if (current === 0) {
    // 全新库：db_version 表尚不存在（v1 快照不建它——职责边界见
    // migration-registry.test.ts 边界钉死）
    await VersionRepository.initTable();
  }
  const applied: string[] = [];
  for (const migration of pending) {
    await migration.up();
    // 逐步落账：up 成功才写版本行——失败步骤不落账，下次启动重放（幂等）
    await prisma.db_version.create({ data: { version: migration.version } });
    applied.push(migration.id);
  }
  return { from: current, to: targetVersion, applied };
}
