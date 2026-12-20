/**
 * hook 配置文件落盘助手（HK 批，spec 2026-12-19 §5.2）：「打开配置」在文件
 * 缺席时写入的骨架与工作空间本地档的 .gitignore 维护。纯 fs 操作、独立于
 * 门面（可直测）；门面经 createConfigFile 依赖注入装配。
 * 工作空间作用域先验后写（裁定 R68）：仓库可提交符号链接（macOS / Linux
 * 检出即真链接）——`.tianshu` 目录、配置文件与 `.gitignore` 须是真实目录与
 * 常规文件，否则界面的「建骨架 / 维护 .gitignore / 系统打开」会被引向工作
 * 空间之外（`shell.openPath` 会启动链接指向的应用、整文件回写会改写链接
 * 目标）。只防仓库内容——不防有本机写权限、能在 lstat 与写之间换文件的
 * 本地进程。
 * HK 批 3 Task 2（裁定 R73）：自桌面 hook-config-files.ts 原样上收，桌面与服务端共用。
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { HookScope } from "./config";

/** 界面「打开配置」在文件缺席时写入的骨架 */
const HOOK_CONFIG_SKELETON = '{\n  "hooks": {}\n}\n';

/** 工作空间里的配置目录须是真实目录：符号链接一律拒绝 */
async function assertRealDirectory(dir: string): Promise<void> {
  if (!(await fs.lstat(dir)).isDirectory()) {
    throw new Error(
      `${dir} 是符号链接——为防仓库内容把写入引向工作空间之外，界面不在其中创建文件`,
    );
  }
}

/** 工作空间里的配置文件 / .gitignore 须是常规文件：符号链接与非常规文件拒绝
 *  （lstat 不跟随链接；Windows 上符号链接与 junction 的 isFile / isDirectory
 *  同样为 false——判定跨平台成立） */
async function assertRegularFile(filePath: string): Promise<void> {
  if (!(await fs.lstat(filePath)).isFile()) {
    throw new Error(
      `${filePath} 是符号链接或非常规文件——为防仓库内容把打开 / 写入引向工作空间之外，已拒绝`,
    );
  }
}

/** 建配置文件：父目录 + 骨架（已存在不覆盖）；workspaceLocal 同时写 .gitignore */
export async function createHookConfigFile(
  filePath: string,
  scope: HookScope,
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  if (scope !== "user") {
    await assertRealDirectory(dir);
  }
  await fs
    .writeFile(filePath, HOOK_CONFIG_SKELETON, { flag: "wx" })
    .catch((error: unknown) => {
      if (!isErrno(error, "EEXIST")) {
        throw error;
      }
    });
  if (scope !== "user") {
    await assertRegularFile(filePath);
  }
  if (scope === "workspaceLocal") {
    await ensureGitignore(path.join(dir, ".gitignore"));
  }
}

/** 工作空间本地配置不入库（spec §5.2）：界面创建该文件时同时写 .gitignore。
 *  追加写而非整文件回写；.gitignore 若是符号链接 / 非常规文件则拒绝（R68） */
export async function ensureGitignore(gitignorePath: string): Promise<void> {
  const ENTRY = "settings.local.json";
  let current: string;
  try {
    await assertRegularFile(gitignorePath);
    current = await fs.readFile(gitignorePath, "utf8");
  } catch (error: unknown) {
    if (!isErrno(error, "ENOENT")) {
      throw error;
    }
    await fs.writeFile(gitignorePath, `${ENTRY}\n`, { flag: "wx" });
    return;
  }
  if (current.split(/\r?\n/).includes(ENTRY)) {
    return;
  }
  const prefix = current === "" || current.endsWith("\n") ? "" : "\n";
  await fs.appendFile(gitignorePath, `${prefix}${ENTRY}\n`);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}
