/**
 * hook 执行器装配（HK 批，spec 2026-12-19 §5.7）：env = bash 工具同款子进程
 * 环境 + TIANSHU_PROJECT_DIR（工作空间绑定目录；未绑定为数据根分组目录）。
 * cwd 由门面逐次传入（runHooks 的 cwd 入参），不在此处装配。
 */
import {
  createCommandExecutor,
  createHttpExecutor,
  type HookExecutor,
  type HookType,
} from "@tianshu/core/hooks";
import { buildChildEnv } from "../agent/child-env";

export function hookChildEnv(cwd: string): NodeJS.ProcessEnv {
  return { ...(buildChildEnv() ?? process.env), TIANSHU_PROJECT_DIR: cwd };
}

export function createHookExecutors(): Record<HookType, HookExecutor> {
  return { command: createCommandExecutor(), http: createHttpExecutor() };
}
