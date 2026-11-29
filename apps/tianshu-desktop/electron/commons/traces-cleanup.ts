/**
 * traces/ 90 天保留期清扫（卫生批 Task 4）：exportTrace 落盘的
 * {runId}.json（C2 批 Task 4 OTel span 树，graph.repo.exportTrace 单写
 * 点）append-only 无人清理——循事件表 90 天裁剪先例
 * （electron/commons/prisma-client.ts ensureEventStatMaintenance：四埋点/
 * 监控表 createdAt < 90 天 cutoff deleteMany）同构落文件面：按文件
 * mtime < 90 天 cutoff 逐文件删。
 *
 * 行为契约：
 * - 仅触碰 *.json（本域写入形状 {runId}.json）；其余条目不动；
 * - 目录缺失（从未导出过 trace 的存量环境）静默 0；
 * - 单文件 stat/rm 失败不中断清扫（下轮启动再清），回值=成功删除数；
 * - Application 启动链 fire-and-forget（失败仅日志不阻塞启动，与
 *   ensureEventStatMaintenance / sweepStaleTempStorageStates 同语义）。
 *
 * dir/now 注入面供单测确定性（mkdtemp 隔离目录 + 固定时钟）；缺省
 * tracesDir() / Date.now()。
 */
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { tracesDir } from "./paths";

/** 保留期与事件表裁剪同值（ensureEventStatMaintenance 的 90 天） */
const TRACES_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** sweepStaleTraces 注入面（缺省走产线路径与时钟） */
export interface SweepStaleTracesOptions {
  /** 覆盖目录（缺省 tracesDir()；测试注入隔离目录） */
  dir?: string;
  /** 基准时钟 ms（缺省 Date.now()；测试注入确定时钟） */
  now?: number;
}

export async function sweepStaleTraces(
  options: SweepStaleTracesOptions = {},
): Promise<number> {
  const dir = options.dir ?? tracesDir();
  const cutoff = (options.now ?? Date.now()) - TRACES_RETENTION_MS;
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return 0;
  }
  let deleted = 0;
  for (const name of entries) {
    if (!name.endsWith(".json")) {
      continue;
    }
    const file = path.join(dir, name);
    const st = await stat(file).catch(() => null);
    if (!st || st.mtimeMs >= cutoff) {
      continue;
    }
    const ok = await rm(file, { force: true }).then(
      () => true,
      () => false,
    );
    if (ok) {
      deleted += 1;
    }
  }
  return deleted;
}
