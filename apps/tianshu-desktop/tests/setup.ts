/**
 * vitest 全局 setup：把天枢数据根重定向到临时目录。路径解析
 * （commons/paths）经 os.homedir() 落真实 ~/.tianshu——jwt-secret
 * 落盘、日志等副作用会污染用户数据根，测试必须隔离。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
// 只引 token-count 这一个模块。本文件每个测试文件各跑一遍；从主入口
// （@tianshu/core）引会把整个共享包拉进每个文件的 setup——实测每文件约
// 1.4 秒、全量一轮累计约 1000 秒，而 686 个测试文件里自己用到主入口的
// 只有 57 个
import { ensureTokenCounting } from "@tianshu/core/token-count";

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-test-"));
process.env.TIANSHU_DATA_ROOT = testRoot;

// B4 批 Task 2 init 三点之一（desktop vitest）：js-tiktoken 懒加载预热
// （fire-and-forget——共享 token-count 模块级 init promise；用例需校准
// 态时 await ensureTokenCounting() 即刻复用，未 await 用例在前 ~2s 内
// 走 len/2 回退口径，确定性不受影响）
void ensureTokenCounting();

/** 删本次数据根。Windows 上文件仍被占用时删不掉——不抛，留给下一个钩子 */
function removeTestRoot(): void {
  try {
    fs.rmSync(testRoot, { recursive: true, force: true });
  } catch {
    // 删不掉只是多留一个临时目录，不该让测试文件报红
  }
}

// 本文件每个测试文件各跑一遍，数据根随该文件的用例结束即可删。原先只挂在
// process.on("exit") 上，而 vitest 的工作进程跑完即被收掉、不走 exit 钩子——
// 每跑一轮漏一批（2026-12-22 盘点时积到近十万个目录）。exit 钩子留着兜底。
afterAll(removeTestRoot);
process.on("exit", removeTestRoot);
