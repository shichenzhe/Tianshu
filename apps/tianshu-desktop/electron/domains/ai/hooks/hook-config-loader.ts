/**
 * hook 配置文件加载——桌面适配层（HK 批，spec 2026-12-19 §5.2；HK 批 3 Task 2
 * 裁定 R73：本体上收到 @tianshu/core/hooks，此处只绑定桌面专属的用户级配置
 * 路径——数据根分组目录下 settings.json）。
 */
import {
  createHookConfigLoader as createCoreHookConfigLoader,
  hookConfigPath as coreHookConfigPath,
  type HookConfigLoadFn,
  type HookScope,
} from "@tianshu/core/hooks";
import { userSettingsPath } from "../../../commons/paths";

export type { HookConfigLoadFn };

export interface HookConfigLoaderDeps {
  readFile?: (filePath: string) => Promise<string>;
  stat?: (filePath: string) => Promise<{ mtimeMs: number; size: number }>;
}

/** 作用域 → 配置文件路径（用户级 = 数据根分组目录下 settings.json） */
export function hookConfigPath(scope: HookScope, cwd: string): string {
  return coreHookConfigPath(scope, cwd, userSettingsPath());
}

export function createHookConfigLoader(
  deps: HookConfigLoaderDeps = {},
): HookConfigLoadFn {
  return createCoreHookConfigLoader({
    ...deps,
    userConfigPath: userSettingsPath,
  });
}
