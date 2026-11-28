/**
 * vitest 全局 setup：把天枢数据根重定向到临时目录。路径解析
 * （commons/paths）经 os.homedir() 落真实 ~/.tianshu——jwt-secret
 * 落盘、日志等副作用会污染用户数据根，测试必须隔离。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureTokenCounting } from "@tianshu/core";

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-test-"));
process.env.TIANSHU_DATA_ROOT = testRoot;

// B4 批 Task 2 init 三点之一（desktop vitest）：js-tiktoken 懒加载预热
// （fire-and-forget——共享 token-count 模块级 init promise；用例需校准
// 态时 await ensureTokenCounting() 即刻复用，未 await 用例在前 ~2s 内
// 走 len/2 回退口径，确定性不受影响）
void ensureTokenCounting();

process.on("exit", () => {
  fs.rmSync(testRoot, { recursive: true, force: true });
});
