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
 * 文件在用例里现建于 uitest/har/12/，afterEach 删掉（uitest-ipc.test 的 HAR
 * 夹具同款）；electron app 照 uitest-ipc.test 替身（数据根取
 * TIANSHU_DATA_ROOT，由 tests/setup.ts 指到临时目录）。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-har-files/${key}`),
    isPackaged: false,
  },
}));

import { appDataHome } from "../../electron/commons/paths";
import {
  isHarFileName,
  resolveHarPath,
  resolveHarReplayInput,
} from "../../electron/domains/ai/uitest/har-files";

/** 与 uitestHarDir() 同值（断言里另算一遍，不让实现与测试共用同一个拼法） */
const HAR_DIR = path.join(appDataHome(), "uitest", "har");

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

  /** 用例 12 的 HAR 目录里现建一个文件，回它的绝对路径 */
  function writeHar(fileName: string): string {
    const file = path.join(HAR_DIR, "12", fileName);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ log: { entries: [] } }));
    return file;
  }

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
