/**
 * run-artifacts 单测（DR 批2 Task 2，DR37）：清理旧记录要动运行产物目录
 * （uitest/runs/<runId>/），文件系统操作全部收在 run-artifacts.ts 这一个
 * 出口（仓储经 RunArtifacts 接口注入，仓储测试里换成假的）。本文件对真
 * 临时目录测 nodeRunArtifacts 的三个方法——
 * - listRunDirIds：只认名字是正整数（自增主键的形状）的子目录，升序；
 *   非整数名、带前导零的、超出 32 位 Int 上界的、同名文件、不存在的目录
 *   都不算；
 * - dirBytes：递归求和文件字节数，目录不存在回 0；
 * - removeDir：连内容一起删，目录不存在不抛（rmSync force）。
 * DR 批2 终审修复（F-M7）：listRunDirIds 只把 ENOENT 归空——其余错误照抛
 * （传一个文件路径当 runsDir → ENOTDIR），包文案是仓储的事（uitest-repo.test）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { nodeRunArtifacts } from "../../electron/domains/ai/uitest/run-artifacts";

describe("run-artifacts（DR 批2 Task 2，DR37）", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-run-artifacts-"));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("listRunDirIds：只认名字是整数的子目录，升序；忽略非整数名、超出 Int 上界的与文件；目录不存在回空", () => {
    // 2147483647 是 32 位 Int 的上界（testRun.id 放得下的最大值）——认；
    // 2147483648 起放不进 Int 列，认了会让孤儿判定的 findMany 抛 Int 校验错
    for (const name of [
      "12",
      "3",
      "abc",
      "1a",
      "007",
      "2147483647",
      "2147483648",
    ]) {
      fs.mkdirSync(path.join(root, name));
    }
    fs.writeFileSync(path.join(root, "9"), "x");
    expect(nodeRunArtifacts.listRunDirIds(root)).toEqual([3, 12, 2147483647]);
    expect(nodeRunArtifacts.listRunDirIds(path.join(root, "nope"))).toEqual([]);
  });

  it("listRunDirIds：runsDir 不是目录（传了一个文件）→ 抛 ENOTDIR，不归空（只有 ENOENT 才归空）", () => {
    fs.writeFileSync(path.join(root, "a-file"), "x");
    expect(() =>
      nodeRunArtifacts.listRunDirIds(path.join(root, "a-file")),
    ).toThrow("ENOTDIR");
  });

  it("dirBytes：递归求和；目录不存在回 0", () => {
    // 夹具建两层目录要 recursive（非递归的 mkdirSync 对父目录不存在的路径抛 ENOENT）
    fs.mkdirSync(path.join(root, "5", "nested"), { recursive: true });
    fs.writeFileSync(path.join(root, "5", "a.png"), Buffer.alloc(300));
    fs.writeFileSync(path.join(root, "5", "nested", "b.png"), Buffer.alloc(20));
    expect(nodeRunArtifacts.dirBytes(path.join(root, "5"))).toBe(320);
    expect(nodeRunArtifacts.dirBytes(path.join(root, "6"))).toBe(0);
  });

  it("removeDir：目录连同内容消失；目录不存在不抛", () => {
    fs.mkdirSync(path.join(root, "5", "nested"), { recursive: true });
    fs.writeFileSync(path.join(root, "5", "a.png"), "x");
    nodeRunArtifacts.removeDir(path.join(root, "5"));
    expect(fs.existsSync(path.join(root, "5"))).toBe(false);
    expect(() =>
      nodeRunArtifacts.removeDir(path.join(root, "5")),
    ).not.toThrow();
  });
});
