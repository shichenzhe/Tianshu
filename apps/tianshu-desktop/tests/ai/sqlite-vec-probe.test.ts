// sqlite-vec 探测单测（B3 批 Task 1）：dev 环境（node-ABI better-sqlite3
// 副本）下扩展加载与 vec0 虚拟表往返。skip 语义分两层——模块整体未安装
// （平台子包缺失/未装依赖）skip 不 fail；模块在而 load/vec0 失败则 fail
// （安装链已破坏，必须暴露）。
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

type SqliteVecModule = {
  load: (db: unknown) => unknown;
  getLoadablePath: () => string;
};

async function tryImportSqliteVec(): Promise<SqliteVecModule | null> {
  try {
    // 动态 import 让「未装依赖」落在 skip 而非收集期报错
    return (await import("sqlite-vec")) as SqliteVecModule;
  } catch {
    return null;
  }
}

describe("sqlite-vec 探测（B3 Task 1）", () => {
  it(
    "dev 环境加载扩展并完成 vec0 KNN 往返",
    { timeout: 30_000 },
    async (ctx) => {
      const sqliteVec = await tryImportSqliteVec();
      if (!sqliteVec) {
        return void ctx.skip("sqlite-vec 未安装——跳过探测");
      }
      // 二进制缺失（平台子包未随装）同样 skip：loadable 路径不存在
      let loadablePath: string;
      try {
        loadablePath = sqliteVec.getLoadablePath();
      } catch {
        return void ctx.skip("平台子包缺失（getLoadablePath 失败）——跳过探测");
      }
      expect(fs.existsSync(loadablePath)).toBe(true);

      const dbPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "vec-probe-")),
        "probe.db",
      );
      const db = new Database(dbPath);
      try {
        sqliteVec.load(db);
        db.exec("CREATE VIRTUAL TABLE vec_probe USING vec0(a float[4])");
        // vec0 主键（rowid）要求严格 INTEGER 绑定——JS number 参数需经
        // CAST 收敛（better-sqlite3 默认绑定过不了 vec0 类型闸），向量走
        // Float32Array 原生绑定
        const insert = db.prepare(
          "INSERT INTO vec_probe(rowid, a) VALUES (CAST(? AS INTEGER), ?)",
        );
        insert.run(1, new Float32Array([1, 0, 0, 0]));
        insert.run(2, new Float32Array([0, 1, 0, 0]));
        const rows = db
          .prepare(
            "SELECT rowid, distance FROM vec_probe WHERE a MATCH ? ORDER BY distance LIMIT 2",
          )
          .all(new Float32Array([1, 0, 0, 0])) as Array<{
          rowid: number;
          distance: number;
        }>;
        expect(rows).toHaveLength(2);
        expect(rows[0].rowid).toBe(1);
        expect(rows[0].distance).toBeLessThan(rows[1].distance);
      } finally {
        db.close();
        fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
      }
    },
  );
});
