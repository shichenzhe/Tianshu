/**
 * HAR 回放的文件面（DR 批3 Task 3，DR46 / 裁定 B3-10）：渲染层只传文件名，
 * 路径由主进程按 <数据根>/uitest/har/<caseId>/ 拼出来——「运行 ▾」菜单挑
 * 一份录制回放（uitest:runCase 的第五个位置参数 harName）不经渲染层给路径。
 * - isHarFileName：文件名守卫——非空字符串、不含 / 与 \、不含 NUL、不是
 *   . 或 ..、以 .har 结尾（大小写不限）、且 basename 等于自身才认。规则
 *   单份（DR 批3 Task 5）：uitest:runCase 的 harName 与 uitest_har 工具的
 *   fileName 都过它，不再各写一份；
 * - resolveHarPath：<uitestHarDir>/<caseId>/<文件名>（调用方先过守卫）；
 * - resolveHarReplayInput：uitest:runCase 两个 HAR 入参（harReplayPath /
 *   harName）合成一个回放路径——都没给回 undefined；只给 harReplayPath 原样
 *   回（既有透传面，不碰文件系统；桌面 E2E 在用，DR67 两者并存）；都给了
 *   报错；harName 过守卫、文件须存在（不存在的在建立 run 行之前报；存在性
 *   检查与 replayCase 随后的读盘之间文件被删时读盘报错原样上抛——同样在
 *   建立 run 行之前）。
 * - listHarFiles（DR 批3 Task 5，DR66/DR67）：某个用例 HAR 目录里的全部
 *   .har 文件，按修改时间从新到旧——详情页的录制清单（uitest:harList）与
 *   uitest_har 工具的清单段共用这一次列举（工具段自己再按文件名排）。
 * - deleteHarFiles（清欠批 2026-12-28）：删单个或清空该用例的 HAR 目录
 *   （uitest:harDelete 的文件面；rm force 幂等，目录不存在视为已删）。
 * 穿越守卫的「两个分隔符任一出现即拒」：basename 按平台分隔符解析，
 * `..\x.har` 在 Linux 是合法文件名恒等原串而放行、流转到 Windows 消费侧即
 * 真穿越——所以不能只靠 basename；basename 复检并进来是为 Windows 上带盘符
 * 的 `C:x.har`（不含分隔符，但 basename 不等原串）。含 NUL 的名字传给 fs
 * 会被截断成前半段，先拒。
 * 归属校验不在这里（本模块不碰仓储）：调用方先验用例归属、再调
 * resolveHarReplayInput / listHarFiles——反过来的话，报错文案的差别（「HAR
 * 文件不存在」对「用例不存在或无权访问」）会成为别人 HAR 文件的存在性探针
 * （uitest:runCase 处理器照此排序，uitest-ipc.test 钉住）。
 */
import { existsSync, type Dirent } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { uitestHarDir } from "../../../commons/paths";

/** HAR 文件名后缀（大小写不限） */
const HAR_EXTENSION = /\.har$/i;

/**
 * 是不是一个可以安全拼进 <数据根>/uitest/har/<caseId>/ 的 HAR 文件名：
 * 非空字符串、不含 / 与 \、不含 NUL、不是 . 或 ..、以 .har 结尾（大小写
 * 不限）、basename 等于自身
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
    !value.includes("\0") &&
    // 不含分隔符时两个平台只有 Windows 的盘符形态（`C:x.har`）不等
    path.basename(value) === value &&
    HAR_EXTENSION.test(value)
  );
}

/** 该用例的 HAR 目录：<uitestHarDir>/<caseId>/（录制器落盘、runCase 取回放、
 *  详情页列清单共用这一个拼法） */
export function harCaseDir(caseId: number): string {
  return path.join(uitestHarDir(), String(caseId));
}

/** 该用例某个 HAR 文件的绝对路径——调用方先过 isHarFileName */
export function resolveHarPath(caseId: number, fileName: string): string {
  return path.join(harCaseDir(caseId), fileName);
}

/** 目录里的一个 .har 文件（uitest:harList 的一行） */
export interface HarFileInfo {
  name: string;
  /** 字节数 */
  size: number;
  /** 文件修改时间——录制落盘的时刻 */
  recordedAt: Date;
}

/** ENOENT（目录不存在、或列举之后取属性之前文件已被删）；别的读错误不算 */
function isEnoent(cause: unknown): boolean {
  return (cause as { code?: unknown } | null)?.code === "ENOENT";
}

/**
 * 目录里全部 .har 文件，按修改时间从新到旧（同一时刻的按文件名升序）；
 * 目录不存在回空数组（详情页据此显示「还没有录制」）。只认普通文件——
 * 子目录与符号链接不列，名字要过 isHarFileName。列举与取属性之间被删掉
 * 的文件跳过（stat 的 ENOENT）；别的读错误（权限等，含取属性时的）原样
 * 上抛——不吞成空，空会被读成「没有录制」
 */
export async function listHarFiles(caseDir: string): Promise<HarFileInfo[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(caseDir, { withFileTypes: true });
  } catch (cause) {
    if (isEnoent(cause)) return [];
    throw cause;
  }
  const files: HarFileInfo[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isHarFileName(entry.name)) continue;
    const info = await stat(path.join(caseDir, entry.name)).catch(
      (cause: unknown) => {
        if (isEnoent(cause)) return null;
        throw cause;
      },
    );
    if (info !== null) {
      files.push({
        name: entry.name,
        size: info.size,
        recordedAt: info.mtime,
      });
    }
  }
  return files.sort(
    (a, b) =>
      b.recordedAt.getTime() - a.recordedAt.getTime() ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
}

/**
 * 删除该用例的 HAR 录制（清欠批 2026-12-28）：fileName 给定删单个文件
 * （rm force——不存在视为已删，幂等，正被某次运行回放引用时删掉、读盘
 * 报错原样上抛的口径见 resolveHarReplayInput 头注）；缺省清空整个用例
 * 目录（recursive force——目录是 HAR 专用目录，非 .har 残留一并删）。
 * 目录本就不存在同样视为已删。fileName 的合法性（isHarFileName）由调用
 * 方先验——这里不做守卫，与 resolveHarPath 同口径。
 */
export async function deleteHarFiles(
  caseDir: string,
  fileName?: string,
): Promise<void> {
  const target =
    fileName === undefined ? caseDir : path.join(caseDir, fileName);
  await rm(target, { recursive: true, force: true });
}

/**
 * uitest:runCase 的两个 HAR 入参合成一个回放路径：都没给回 undefined；都给
 * 了报错；harName 过文件名守卫，文件须存在（抛错文案见头注所列——「HAR
 * 文件不存在：<文件名>」）。只给 harReplayPath 时原样回——调用方先验用例
 * 归属（见头注）；类型在这里也兜一道：非字符串不当作路径（处理器的
 * 「harReplayPath 必须为字符串」在前，本函数不靠它）
 */
export async function resolveHarReplayInput(
  caseId: number,
  harReplayPath: unknown,
  harName: unknown,
): Promise<string | undefined> {
  if (harName === undefined) {
    // 没给 harName：harReplayPath 原样透传（字符串才是路径）
    return typeof harReplayPath === "string" ? harReplayPath : undefined;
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
