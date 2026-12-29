/**
 * har-files 单测（DR 批3 Task 3，DR46 / 裁定 B3-10）：HAR 回放的文件名守卫、
 * 路径拼装与 uitest:runCase 两个 HAR 入参的合成——渲染层只传文件名，路径由
 * 主进程按 <数据根>/uitest/har/<caseId>/ 拼出来。
 * - isHarFileName：非空字符串、不含 / 与 \、不含 NUL、不是 . 或 ..、basename
 *   等于自身、以 .har 结尾（大小写不限）才认（DR 批3 Task 5 起规则单份：
 *   uitest_har 的 fileName 也过它，另拒含 NUL 的——basename 复检的平台差异
 *   不在这里钉）；
 * - resolveHarPath：<uitestHarDir>/<caseId>/<文件名>；
 * - resolveHarReplayInput：都没给回 undefined；只给 harReplayPath 原样回
 *   （既有透传面，不碰文件系统）；都给了报错；harName 过文件名守卫，文件
 *   须存在。归属校验不在这个模块里（调用方先验——通道面的次序在
 *   uitest-ipc.test 钉）。
 * - listHarFiles（DR 批3 终审修复波 F-02）：逐文件取属性只把 ENOENT 当
 *   「文件已不在」跳过，别的读错误（EACCES 等）原样上抛——此前一律吞成
 *   跳过，与头注不符，权限错会被读成「没有录制」。取属性经 vi.mock 包一层
 *   可注入失败的 stat（真 fs 其余透传）。
 * - deleteHarFiles（清欠批 2026-12-28）：删单个（rm force 幂等）或清空整
 *   个用例目录（recursive force，非 .har 残留一并删）；目录不存在视为已删。
 *   fileName 守卫不在这里（调用方先验，resolveHarPath 同口径）。
 * 文件在用例里现建于 uitest/har/12/，afterEach 删掉（uitest-ipc.test 的 HAR
 * 夹具同款）；electron app 照 uitest-ipc.test 替身（数据根取
 * TIANSHU_DATA_ROOT，由 tests/setup.ts 指到临时目录）。
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type * as Fsp from "node:fs/promises";
import { stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-har-files/${key}`),
    isPackaged: false,
  },
}));
// stat 包成 vi.fn（透传真实现）：listHarFiles 的「别的读错误上抛」要能注入
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof Fsp>();
  return { ...actual, stat: vi.fn(actual.stat) };
});

import { appDataHome } from "../../electron/commons/paths";
import {
  deleteHarFiles,
  isHarFileName,
  listHarFiles,
  resolveHarPath,
  resolveHarReplayInput,
} from "../../electron/domains/ai/uitest/har-files";

/** 与 uitestHarDir() 同值（断言里另算一遍，不让实现与测试共用同一个拼法） */
const HAR_DIR = path.join(appDataHome(), "uitest", "har");

/** 用例 12 的 HAR 目录里现建一个文件，回它的绝对路径 */
function writeHar(fileName: string): string {
  const file = path.join(HAR_DIR, "12", fileName);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ log: { entries: [] } }));
  return file;
}

describe("isHarFileName（DR46 / 裁定 B3-10）", () => {
  it("认 .har 文件名（扩展名大小写不限）", () => {
    expect(isHarFileName("a.har")).toBe(true);
    expect(isHarFileName("A.HAR")).toBe(true);
  });

  it("拒绝带路径的：../、..\\、子目录、. 与 ..", () => {
    for (const bad of [
      "../x.har",
      "..\\x.har",
      "sub/x.har",
      "sub\\x.har",
      ".",
      "..",
    ]) {
      expect(isHarFileName(bad), bad).toBe(false);
    }
  });

  it("拒绝不是 .har 的与空串", () => {
    for (const bad of ["x.txt", "x", ""]) {
      expect(isHarFileName(bad), bad).toBe(false);
    }
  });

  it("拒绝不是字符串的", () => {
    for (const bad of [5, null, undefined, {}]) {
      expect(isHarFileName(bad), String(bad)).toBe(false);
    }
  });

  // DR 批3 Task 5：守卫成单份规则（uitest_har 的 fileName 也过它）——含 NUL
  // 的名字在传给 fs 时会被截断成前半段，先拒；basename 复检并进来（带盘符
  // 的 `C:x.har` 在 Windows 上 basename 不等原串，同拒——平台相关，不在这里钉）
  it("拒绝含 NUL 的文件名", () => {
    for (const bad of ["a\0.har", "\0", "a\0"]) {
      expect(isHarFileName(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("resolveHarPath", () => {
  it("拼出 <uitestHarDir>/<caseId>/<文件名>", () => {
    expect(resolveHarPath(12, "a.har")).toBe(path.join(HAR_DIR, "12", "a.har"));
  });
});

describe("resolveHarReplayInput（uitest:runCase 两个 HAR 入参的合成）", () => {
  afterEach(() => {
    rmSync(HAR_DIR, { recursive: true, force: true });
  });

  it("都没给 → undefined", async () => {
    expect(
      await resolveHarReplayInput(12, undefined, undefined),
    ).toBeUndefined();
  });

  it("只给 harReplayPath → 原样回（既有透传面：不查文件、不拼路径）", async () => {
    expect(await resolveHarReplayInput(12, "/elsewhere/x.har", undefined)).toBe(
      "/elsewhere/x.har",
    );
  });

  it("harName 与 harReplayPath 同给 → 抛「harReplayPath 与 harName 只能给一个」", async () => {
    await expect(
      resolveHarReplayInput(12, "/elsewhere/x.har", "a.har"),
    ).rejects.toThrow("harReplayPath 与 harName 只能给一个");
  });

  it("harName 带路径 → 抛「harName 必须是 .har 文件名（不含路径）」", async () => {
    await expect(
      resolveHarReplayInput(12, undefined, "../x.har"),
    ).rejects.toThrow("harName 必须是 .har 文件名（不含路径）");
  });

  it("harName 的文件不存在 → 抛「HAR 文件不存在：<文件名>」", async () => {
    await expect(resolveHarReplayInput(12, undefined, "x.har")).rejects.toThrow(
      "HAR 文件不存在：x.har",
    );
  });

  it("harName 的文件存在 → 回 <uitestHarDir>/<caseId>/<文件名>", async () => {
    writeHar("a.har");
    expect(await resolveHarReplayInput(12, undefined, "a.har")).toBe(
      path.join(HAR_DIR, "12", "a.har"),
    );
  });
});

describe("listHarFiles（DR 批3 终审修复波 F-02：取属性的读错误不吞）", () => {
  afterEach(() => {
    rmSync(HAR_DIR, { recursive: true, force: true });
    vi.mocked(stat).mockReset();
    // mockReset 把 vi.fn(impl) 还原成透传真 fs 的实现（vitest 3 起的语义）
  });

  /** 带 code 的 IO 错误（fs 拒绝的形状） */
  const ioError = (code: string) =>
    Object.assign(new Error(`${code}: permission denied, stat`), { code });

  it("取属性遇到 EACCES → 原样上抛（只有 ENOENT 才当文件不在）", async () => {
    writeHar("a.har");
    vi.mocked(stat).mockRejectedValueOnce(ioError("EACCES"));
    await expect(listHarFiles(path.join(HAR_DIR, "12"))).rejects.toThrow(
      "EACCES",
    );
  });

  it("取属性遇到 ENOENT（列举之后被删）→ 跳过这一条，其余照列", async () => {
    writeHar("a.har");
    writeHar("gone.har");
    // 只对那一个文件报 ENOENT（列举次序因文件系统而异，不能靠「第一个」）
    const realStat = (await vi.importActual<typeof Fsp>("node:fs/promises"))
      .stat;
    vi.mocked(stat).mockImplementation(((target: string) =>
      target.endsWith("gone.har")
        ? Promise.reject(ioError("ENOENT"))
        : realStat(target)) as typeof stat);
    const rows = await listHarFiles(path.join(HAR_DIR, "12"));
    expect(rows.map((row) => row.name)).toEqual(["a.har"]);
  });
});

describe("deleteHarFiles（清欠批 2026-12-28：HAR 清理机制）", () => {
  afterEach(() => {
    rmSync(HAR_DIR, { recursive: true, force: true });
  });

  it("删单个：目标文件从盘上消失，其余不动", async () => {
    writeHar("a.har");
    writeHar("b.har");
    await deleteHarFiles(path.join(HAR_DIR, "12"), "a.har");
    expect(existsSync(path.join(HAR_DIR, "12", "a.har"))).toBe(false);
    expect(existsSync(path.join(HAR_DIR, "12", "b.har"))).toBe(true);
  });

  it("清空（不给 fileName）：整个用例目录被删，非 .har 的残留一并删（目录是 HAR 专用目录）", async () => {
    writeHar("a.har");
    writeHar("b.har");
    writeFileSync(path.join(HAR_DIR, "12", "stray.txt"), "x");
    await deleteHarFiles(path.join(HAR_DIR, "12"));
    expect(existsSync(path.join(HAR_DIR, "12"))).toBe(false);
  });

  it("单删不存在的文件：不抛（rm force 幂等）", async () => {
    writeHar("b.har");
    await expect(
      deleteHarFiles(path.join(HAR_DIR, "12"), "gone.har"),
    ).resolves.toBeUndefined();
    expect(existsSync(path.join(HAR_DIR, "12", "b.har"))).toBe(true);
  });

  it("目录不存在：不抛（幂等）", async () => {
    await expect(
      deleteHarFiles(path.join(HAR_DIR, "99")),
    ).resolves.toBeUndefined();
    await expect(
      deleteHarFiles(path.join(HAR_DIR, "99"), "a.har"),
    ).resolves.toBeUndefined();
  });
});
