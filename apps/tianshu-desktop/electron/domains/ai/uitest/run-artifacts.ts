/**
 * 运行产物目录助手（DR 批2 Task 2，DR37）：「清理旧记录」要动
 * uitest/runs/<runId>/ 目录——删候选运行的目录、顺带删孤儿目录（删用例
 * 后运行行没了、目录留下的那种），算释放的字节数。本模块是清理路径上
 * 文件系统操作的唯一出口：仓储 pruneRuns 经 RunArtifacts 接口消费（缺省
 * nodeRunArtifacts，仓储测试换成假的），仓储自身不直接遍历与删除目录。
 * - 只依赖 node:fs / node:path，不引 prisma / electron（仓储测试直接
 *   import 真实现、对真临时目录测）。
 * - 目录名即运行 id：名字是正整数（自增主键的形状，不带前导零）的子目录
 *   才算运行目录——非整数名的目录（如 not-a-run/）与同名文件一律不理。
 * - 字节数用 lstat 而不是 stat：符号链接 / 联接按链接本身计、不跟进去，
 *   与 rmSync 递归删时不跟随链接的行为一致（算进去的就是会被删掉的），
 *   链接成环也不会无限递归。
 */
import { lstatSync, readdirSync, rmSync, type Dirent } from "node:fs";
import path from "node:path";

export interface RunArtifacts {
  /** runsDir 下名字是整数的子目录的 id，升序；名字不是整数的、不是目录的都忽略；runsDir 不存在回空数组 */
  listRunDirIds(runsDir: string): number[];
  /** 目录内全部文件字节数之和（递归）；读不了的条目计 0；目录不存在回 0 */
  dirBytes(dir: string): number;
  /** 删目录及其内容；目录不存在时静默；其余失败抛错 */
  removeDir(dir: string): void;
}

/** 运行目录名的形状：正整数、不带前导零（SQLite 自增主键的十进制写法） */
const RUN_DIR_NAME = /^[1-9]\d*$/;

/** 一个路径的字节数：文件取 size，目录对直接子项递归求和；读不到的
 *  （不存在、无权限、被占用）整项计 0——清理的体积只是个约数，不为它抛错 */
function entryBytes(target: string): number {
  try {
    const stat = lstatSync(target);
    if (!stat.isDirectory()) return stat.size;
    return readdirSync(target).reduce(
      (sum, name) => sum + entryBytes(path.join(target, name)),
      0,
    );
  } catch {
    return 0;
  }
}

/** runsDir 的直接子项（runsDir 不存在回空——首次清理前目录可能还没建
 *  过）；其余错误照抛：目录读不了时宁可不清理，也不做「只删库行、目录
 *  留下」的半清理（ENOENT 判定的窄口径，uitest-ipc.ts 同款） */
function runDirEntries(runsDir: string): Dirent[] {
  try {
    return readdirSync(runsDir, { withFileTypes: true });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException | null)?.code === "ENOENT") return [];
    throw cause;
  }
}

export const nodeRunArtifacts: RunArtifacts = {
  listRunDirIds: (runsDir) =>
    runDirEntries(runsDir)
      .filter((entry) => entry.isDirectory() && RUN_DIR_NAME.test(entry.name))
      .map((entry) => Number(entry.name))
      .sort((a, b) => a - b),
  dirBytes: entryBytes,
  removeDir: (dir) => rmSync(dir, { recursive: true, force: true }),
};
