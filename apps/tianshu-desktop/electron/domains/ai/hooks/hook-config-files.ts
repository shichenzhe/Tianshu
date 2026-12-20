/**
 * hook 配置文件落盘助手（HK 批，spec 2026-12-19 §5.2）：「打开配置」在文件
 * 缺席时写入的骨架与工作空间本地档的 .gitignore 维护。纯 fs 操作、独立于
 * 门面（可直测）；门面经 createConfigFile 依赖注入装配。
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { HookScope } from "@tianshu/core/hooks";

/** 界面「打开配置」在文件缺席时写入的骨架 */
const HOOK_CONFIG_SKELETON = '{\n  "hooks": {}\n}\n';

/** 建配置文件：父目录 + 骨架（已存在不覆盖）；workspaceLocal 同时写 .gitignore */
export async function createHookConfigFile(
  filePath: string,
  scope: HookScope,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs
    .writeFile(filePath, HOOK_CONFIG_SKELETON, { flag: "wx" })
    .catch((error: unknown) => {
      if (!isErrno(error, "EEXIST")) {
        throw error;
      }
    });
  if (scope === "workspaceLocal") {
    await ensureGitignore(path.join(path.dirname(filePath), ".gitignore"));
  }
}

/** 工作空间本地配置不入库（spec §5.2）：界面创建该文件时同时写 .gitignore */
export async function ensureGitignore(gitignorePath: string): Promise<void> {
  const ENTRY = "settings.local.json";
  const current = await fs
    .readFile(gitignorePath, "utf8")
    .catch((error: unknown) =>
      isErrno(error, "ENOENT") ? "" : Promise.reject(error),
    );
  if (current.split(/\r?\n/).includes(ENTRY)) {
    return;
  }
  const next =
    current === "" || current.endsWith("\n") ? current : `${current}\n`;
  await fs.writeFile(gitignorePath, `${next}${ENTRY}\n`);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}
