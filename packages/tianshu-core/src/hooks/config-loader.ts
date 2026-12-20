/**
 * hook 配置文件加载（HK 批，spec 2026-12-19 §5.2）：三处作用域文件的读取与
 * mtime + size 缓存——每次取用先 stat（开销可忽略），未变直接回缓存；文件
 * 缺席 = missing；读失败 = error（readFailed）。解析在本模块的纯函数
 * （parseHookConfigFile）。缓存键含 cwd：同一文件在不同工作空间的变量展开与
 * 指纹不同（裁定 R1）。HK 批 3 Task 2（裁定 R73）：自桌面 hook-config-loader.ts
 * 上收；用户级配置文件路径由宿主经 userConfigPath 注入（桌面 = 数据根分组
 * 目录下 settings.json；服务端 = 数据根下 settings.json）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  parseHookConfigFile,
  type HookScope,
  type ParsedHookFile,
} from "./config";

export type HookConfigLoadFn = (
  scope: HookScope,
  cwd: string,
) => Promise<ParsedHookFile>;

interface StatLike {
  mtimeMs: number;
  size: number;
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  file: ParsedHookFile;
}

export interface HookConfigLoaderDeps {
  /** 用户级配置文件路径（宿主决定） */
  userConfigPath: () => string;
  readFile?: (filePath: string) => Promise<string>;
  stat?: (filePath: string) => Promise<StatLike>;
}

/** 作用域 → 配置文件路径（用户级 = 宿主给定的 settings.json） */
export function hookConfigPath(
  scope: HookScope,
  cwd: string,
  userConfigPath: string,
): string {
  if (scope === "user") {
    return userConfigPath;
  }
  const name =
    scope === "workspaceLocal" ? "settings.local.json" : "settings.json";
  return path.join(cwd, ".tianshu", name);
}

export function createHookConfigLoader(
  deps: HookConfigLoaderDeps,
): HookConfigLoadFn {
  const readFile =
    deps.readFile ?? ((filePath: string) => fs.readFile(filePath, "utf8"));
  const stat = deps.stat ?? ((filePath: string) => fs.stat(filePath));
  const cache = new Map<string, CacheEntry>();
  return async (scope, cwd) => {
    const filePath = hookConfigPath(scope, cwd, deps.userConfigPath());
    const key = `${filePath}\u0000${cwd}`;
    try {
      const info = await stat(filePath);
      const hit = cache.get(key);
      if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) {
        return hit.file;
      }
      const file = parseHookConfigFile({
        scope,
        path: filePath,
        text: await readFile(filePath),
        cwd,
      });
      cache.set(key, { mtimeMs: info.mtimeMs, size: info.size, file });
      return file;
    } catch (error) {
      return cacheFailure(cache, key, scope, filePath, error);
    }
  };
}

/** stat / read 失败：ENOENT = 文件不存在；其余按读失败落错误清单 */
function cacheFailure(
  cache: Map<string, CacheEntry>,
  key: string,
  scope: HookScope,
  filePath: string,
  error: unknown,
): ParsedHookFile {
  const missing =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT";
  const file: ParsedHookFile = missing
    ? {
        scope,
        path: filePath,
        state: "missing",
        hooks: [],
        errors: [],
        warnings: [],
      }
    : {
        scope,
        path: filePath,
        state: "error",
        hooks: [],
        errors: [
          {
            path: "",
            code: "readFailed",
            detail: error instanceof Error ? error.message : String(error),
          },
        ],
        warnings: [],
      };
  cache.set(key, { mtimeMs: -1, size: -1, file });
  return file;
}
