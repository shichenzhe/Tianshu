/** workspace 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps } from "../deps";
import { FaceWorkspaceError } from "../workspace-tap";
import { WorkspaceSavePayload } from "@tianshu/protocol";
import {
  asInt,
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

/** workspace/query：工作空间概要列表（HD-A1 单 UI 远程态侧栏分组树） */
export async function handleWorkspaceQuery(): Promise<RouteResult> {
  const workspaces = faceDeps().workspaces;
  if (!workspaces) {
    return bizError("5000", "workspace 面未装配");
  }
  return withUserId(async (userId) => ok(await workspaces.list(userId)));
}

// —— A8 工作空间写面三端点（spec 2026-10-26 §1.2）：FaceWorkspaceError 稳定
// 码透传信封（WORKSPACE_NOT_FOUND/WORKSPACE_INVALID）；name 语义守卫在 tap；
// delete 返回 null（硬级联语义 repo 内聚，不删磁盘）——
/** workspace 写面调用信封：FaceWorkspaceError 稳定码透传，未知错误 5000 兜底 */
export async function workspaceCall(
  run: (userId: number) => Promise<unknown>,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    try {
      return ok(await run(userId));
    } catch (error) {
      if (error instanceof FaceWorkspaceError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

/** workspace/create|update 载荷形态校验：对象 + id/name/icon/defaultModelId
 *  字段形态（name 空串语义校验在 tap → WORKSPACE_INVALID，与桌面本地同口径） */
export function parseWorkspaceSavePayload(
  body: unknown,
): WorkspaceSavePayload | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const p = body as Record<string, unknown>;
  if (p.id !== undefined && !Number.isInteger(p.id)) return null;
  if (p.name !== undefined && typeof p.name !== "string") return null;
  if (p.icon !== undefined && typeof p.icon !== "string") return null;
  if (p.defaultModelId !== undefined && !Number.isInteger(p.defaultModelId)) {
    return null;
  }
  return body as WorkspaceSavePayload;
}

export function handleWorkspaceCreate(body: unknown): Promise<RouteResult> {
  const payload = parseWorkspaceSavePayload(body);
  if (!payload || typeof payload.name !== "string") {
    return Promise.resolve(bizError("5000", "create 载荷不合法"));
  }
  const create = faceDeps().workspaces?.create;
  if (!create) {
    return Promise.resolve(bizError("5000", "workspace 写面未装配"));
  }
  return workspaceCall((userId) => create(userId, payload));
}

export function handleWorkspaceUpdate(body: unknown): Promise<RouteResult> {
  const payload = parseWorkspaceSavePayload(body);
  const id = payload ? asInt(payload.id) : null;
  if (!payload || id === null) {
    return Promise.resolve(bizError("5000", "update 载荷不合法"));
  }
  const update = faceDeps().workspaces?.update;
  if (!update) {
    return Promise.resolve(bizError("5000", "workspace 写面未装配"));
  }
  return workspaceCall((userId) => update(userId, { ...payload, id }));
}

export function handleWorkspaceDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "工作空间不存在"));
  }
  const remove = faceDeps().workspaces?.remove;
  if (!remove) {
    return Promise.resolve(bizError("5000", "workspace 写面未装配"));
  }
  return workspaceCall((userId) => remove(userId, id).then(() => null));
}
