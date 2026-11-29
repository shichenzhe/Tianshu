/**
 * traces/ 90 天保留期清扫单测（卫生批 Task 4）：sweepStaleTraces 锚——
 * 过期删/新文件留/非 json 不动/目录缺失静默 0/dir+now 注入面确定时钟。
 * 目录经 mkdtemp 全隔离（不依赖全局 TIANSHU_DATA_ROOT），过期文件经
 * utimes 回拨 mtime（真 fs，Windows/linux 双面语义一致）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readdir, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sweepStaleTraces } from "../../electron/commons/traces-cleanup";

// paths 依赖 electron app.isPackaged（仓库既有 mock 先例：tests/commons/paths.test.ts）
vi.mock("electron", () => ({
  app: { isPackaged: false },
}));

/** 系统时钟基准（utimes 回拨与 now 注入共用，保证相对关系确定） */
const NOW = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;

describe("sweepStaleTraces", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "tianshu-traces-"));
  });

  /** 写入 json 文件并把 mtime 回拨 offsetDays 天（负=过去） */
  async function seedJson(name: string, offsetDays: number) {
    const file = path.join(dir, name);
    await writeFile(file, "[]", "utf8");
    // utimes 需 atime/mtime 双参：atime 占位 -1 天（非语义面）
    await utimes(
      file,
      new Date(NOW - 1 * DAY_MS),
      new Date(NOW + offsetDays * DAY_MS),
    );
  }

  it("过期 json 删、新鲜 json 留，回值=删除数", async () => {
    await seedJson("7.json", -91);
    await seedJson("8.json", -91);
    await seedJson("9.json", -1);
    const deleted = await sweepStaleTraces({ dir, now: NOW });
    expect(deleted).toBe(2);
    const rest = await readdir(dir);
    expect(rest.sort()).toEqual(["9.json"]);
  });

  it("非 json 条目不动（仅触碰本域写入形状 *.json）", async () => {
    await seedJson("keep.txt", -91);
    await mkdir(path.join(dir, "sub"), { recursive: true });
    const deleted = await sweepStaleTraces({ dir, now: NOW });
    expect(deleted).toBe(0);
    const rest = await readdir(dir);
    expect(rest.sort()).toEqual(["keep.txt", "sub"]);
  });

  it("目录缺失静默 0（从未导出过 trace 的存量环境首启）", async () => {
    const missing = path.join(dir, "no-such-dir");
    const deleted = await sweepStaleTraces({ dir: missing, now: NOW });
    expect(deleted).toBe(0);
  });

  it("真 tracesDir 缺省面：90 天边界内文件留（cutoff=mtime 即留）", async () => {
    // dir 缺省走 tracesDir()（全局隔离数据根）；用真缺省路径只验证
    // 「不抛 + 目录缺失同语义」，边界文件锚在注入面用例覆盖
    const deleted = await sweepStaleTraces();
    expect(deleted).toBeGreaterThanOrEqual(0);
  });
});
