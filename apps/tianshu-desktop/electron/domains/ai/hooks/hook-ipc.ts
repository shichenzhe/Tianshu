/**
 * Hook IPC 通道（HK 批，spec 2026-12-19 §5.3 / §5.10）：设置页的列表 / 批准 /
 * 拒绝 / 近期运行 / 打开配置五项。批准与拒绝是审阅的唯一人口（handleUser
 * 校验登录态；模型没有任何工具能触达）。业务在 hook-service.ts；门面以错误
 * 码拒绝，渲染层经 mapIpcError 映射文案。
 */
import { handleUser } from "../../../commons/ipc-user";
import type { HookScope } from "@tianshu/core/hooks";
import type { HookService } from "./hook-service";

let registered: HookService | null = null;

/** 进程内幂等注册（Application.ts 装配 HookService 后调用） */
export function registerHookIpc(service: HookService): void {
  if (registered === service) {
    return;
  }
  registered = service;
  handleUser("hooks:list", (_event, userId, workspaceId: number | null) =>
    service.list(workspaceId, userId),
  );
  handleUser(
    "hooks:approve",
    (_event, userId, fingerprint: string, workspaceId: number | null) =>
      service.approve(fingerprint, userId, workspaceId),
  );
  handleUser(
    "hooks:reject",
    (_event, userId, fingerprint: string, workspaceId: number | null) =>
      service.reject(fingerprint, userId, workspaceId),
  );
  handleUser("hooks:recentRuns", () => service.recentRuns());
  handleUser(
    "hooks:openConfig",
    (_event, userId, target: HookScope, workspaceId: number | null) =>
      service.openConfig(target, workspaceId, userId),
  );
}
