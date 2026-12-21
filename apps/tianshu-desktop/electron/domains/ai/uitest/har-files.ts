/**
 * HAR 回放的文件面（DR 批3 Task 3，DR46 / 裁定 B3-10）：渲染层只传文件名，
 * 路径由主进程按 <数据根>/uitest/har/<caseId>/ 拼出来——「运行 ▾」菜单挑
 * 一份录制回放（uitest:runCase 的第五个位置参数 harName）不经渲染层给路径。
 * - isHarFileName：文件名守卫——非空字符串、不含 / 与 \、不是 . 或 ..、
 *   以 .har 结尾（大小写不限）才认；
 * - resolveHarPath：<uitestHarDir>/<caseId>/<文件名>（调用方先过守卫）；
 * - resolveHarReplayInput：uitest:runCase 两个 HAR 入参（harReplayPath /
 *   harName）合成一个回放路径——都没给回 undefined；只给 harReplayPath 原样
 *   回（既有透传面，不碰文件系统；桌面 E2E 在用，DR67 两者并存）；都给了
 *   报错；harName 过守卫、文件须存在（不存在的在建立 run 行之前报；存在性
 *   检查与 replayCase 随后的读盘之间文件被删时读盘报错原样上抛——同样在
 *   建立 run 行之前）。
 * 穿越守卫与 uitest_har 工具里那份（uitest-tools.ts：fileName 含 / 或 \ 即
 * 拒）是同一条规则：basename 按平台分隔符解析，`..\x.har` 在 Linux 是合法
 * 文件名恒等原串而放行、流转到 Windows 消费侧即真穿越——所以两个分隔符
 * 任一出现即拒，两平台口径一致。Task 5 把工具的清单改成本文件的列举函数。
 * 归属校验不在这里（本模块不碰仓储）：调用方先验用例归属、再调
 * resolveHarReplayInput——反过来的话，报错文案的差别（「HAR 文件不存在」
 * 对「用例不存在或无权访问」）会成为别人 HAR 文件的存在性探针
 * （uitest:runCase 处理器照此排序，uitest-ipc.test 钉住）。
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { uitestHarDir } from "../../../commons/paths";

/** HAR 文件名后缀（大小写不限） */
const HAR_EXTENSION = /\.har$/i;

/**
 * 是不是一个可以安全拼进 <数据根>/uitest/har/<caseId>/ 的 HAR 文件名：
 * 非空字符串、不含 / 与 \、不是 . 或 ..、以 .har 结尾（大小写不限）
 */
export function isHarFileName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return (
    value.length > 0 &&
    // `.` 与 `..` 本就被后缀规则排除——显式列出只为与规则逐条对应
    value !== "." &&
    value !== ".." &&
    !value.includes("/") &&
    !value.includes("\\") &&
    HAR_EXTENSION.test(value)
  );
}

/** 该用例某个 HAR 文件的绝对路径——调用方先过 isHarFileName */
export function resolveHarPath(caseId: number, fileName: string): string {
  return path.join(uitestHarDir(), String(caseId), fileName);
}

/**
 * uitest:runCase 的两个 HAR 入参合成一个回放路径：都没给回 undefined；都给
 * 了报错；harName 过文件名守卫，文件须存在（抛错文案见头注所列——「HAR
 * 文件不存在：<文件名>」）。只给 harReplayPath 时原样回——调用方先验用例
 * 归属（见头注）
 */
export async function resolveHarReplayInput(
  caseId: number,
  harReplayPath: unknown,
  harName: unknown,
): Promise<string | undefined> {
  if (harName === undefined) {
    // 没给 harName：harReplayPath 原样透传（类型校验在处理器原位）
    return harReplayPath as string | undefined;
  }
  if (harReplayPath !== undefined) {
    throw new Error("harReplayPath 与 harName 只能给一个");
  }
  if (!isHarFileName(harName)) {
    throw new Error("harName 必须是 .har 文件名（不含路径）");
  }
  const resolved = resolveHarPath(caseId, harName);
  if (!existsSync(resolved)) {
    throw new Error(`HAR 文件不存在：${harName}`);
  }
  return resolved;
}
