/** permission 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps } from "../deps";
import { FacePermissionError } from "../permission-tap";
import {
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

// —— A10 审批记忆五端点（spec 2026-10-26 §1.2）：FacePermissionError 稳定码
//  透传信封（仅 PERMISSION_INVALID——单条撤销幂等 no-op 不报错，桌面既定
//  语义）；形状校验在路由（id 非正整数 → PERMISSION_INVALID，与 tap 守卫
//  同码同语义）——
/** permission 面调用信封：FacePermissionError 稳定码透传，未知错误 5000 兜底 */
export async function permissionCall(
  run: (userId: number) => Promise<unknown>,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    try {
      return ok(await run(userId));
    } catch (error) {
      if (error instanceof FacePermissionError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

/** 正整数 id 形态校验（缺省/畸形/非正 → PERMISSION_INVALID 语义拦截） */
export function parsePermissionId(body: unknown): number | null {
  const id = (body as { id?: unknown } | null)?.id;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? id : null;
}

export function handlePermissionListRemembered(): Promise<RouteResult> {
  const permissions = faceDeps().permissions;
  if (!permissions)
    return Promise.resolve(bizError("5000", "permission 面未装配"));
  return permissionCall((userId) => permissions.listRemembered(userId));
}

export function handlePermissionRevokeRemembered(
  body: unknown,
): Promise<RouteResult> {
  const permissions = faceDeps().permissions;
  if (!permissions)
    return Promise.resolve(bizError("5000", "permission 面未装配"));
  const id = parsePermissionId(body);
  if (id === null) {
    return Promise.resolve(bizError("PERMISSION_INVALID", "id 必须是正整数"));
  }
  return permissionCall((userId) => permissions.revokeRemembered(userId, id));
}

export function handlePermissionRevokeAllRemembered(): Promise<RouteResult> {
  const permissions = faceDeps().permissions;
  if (!permissions)
    return Promise.resolve(bizError("5000", "permission 面未装配"));
  return permissionCall((userId) => permissions.revokeAllRemembered(userId));
}

export function handlePermissionListFullGrants(): Promise<RouteResult> {
  const permissions = faceDeps().permissions;
  if (!permissions)
    return Promise.resolve(bizError("5000", "permission 面未装配"));
  return permissionCall((userId) => permissions.listFullGrants(userId));
}

export function handlePermissionRevokeAllFull(): Promise<RouteResult> {
  const permissions = faceDeps().permissions;
  if (!permissions)
    return Promise.resolve(bizError("5000", "permission 面未装配"));
  return permissionCall((userId) => permissions.revokeAllFull(userId));
}
