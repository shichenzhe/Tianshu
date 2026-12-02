/** files 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, type ServerFaceDeps } from "../deps";
import { FaceFilesError } from "../files-tap";
import {
  asInt,
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

/** files 三端点桥（FA-T2，spec §3.1）：FaceFilesError 稳定码透传信封——
 *  控制端判 FILES_* 勿落 5000 兜底 */
export async function filesHandler(
  call: (
    files: NonNullable<ServerFaceDeps["files"]>,
    userId: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  const files = faceDeps().files;
  if (!files) {
    return bizError("5000", "files 面未装配");
  }
  return withUserId(async (userId) => {
    try {
      return ok(await call(files, userId));
    } catch (error) {
      if (error instanceof FaceFilesError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

export function handleFilesList(body: unknown): Promise<RouteResult> {
  const workspaceId = asInt(
    (body as { workspaceId?: unknown } | null)?.workspaceId,
  );
  if (workspaceId == null) {
    return Promise.resolve(bizError("5000", "workspaceId 参数不合法"));
  }
  return filesHandler((files, userId) => files.list(userId, workspaceId));
}

export function handleFilesRead(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { workspaceId?: unknown; path?: unknown };
  const workspaceId = asInt(p.workspaceId);
  if (workspaceId == null || typeof p.path !== "string" || p.path === "") {
    return Promise.resolve(bizError("5000", "workspaceId/path 参数不合法"));
  }
  return filesHandler((files, userId) =>
    files.read(userId, workspaceId, p.path as string),
  );
}

export function handleFilesUploadImage(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { name?: unknown; base64?: unknown };
  if (
    typeof p.name !== "string" ||
    p.name === "" ||
    typeof p.base64 !== "string" ||
    p.base64 === ""
  ) {
    return Promise.resolve(bizError("5000", "name/base64 参数不合法"));
  }
  return filesHandler((files) =>
    files.uploadImage({ name: p.name as string, base64: p.base64 as string }),
  );
}
