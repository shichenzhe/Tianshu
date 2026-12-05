// 迁移注册表（AR-T2 S1，spec 2026-12-05-audit-remediation §2）：
// script/v1..v7 与 ensure* 散点的单一收编点。执行语义与 Application
// 既有 for-loop 等价——v1 快照文件零改动（sha256 指纹不变，不触发
// snapshot-guard 任何分支）。v8+ 由 S2 追加（ensure* 收编为代码步骤）。
import fs from "node:fs";
import path from "node:path";
import SqlFileExecutor from "../../commons/sql-file-executor";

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
];
