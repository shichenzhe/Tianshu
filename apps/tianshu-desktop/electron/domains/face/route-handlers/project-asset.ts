/** project-asset 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { asInt, bizError, faceHandler, type RouteResult } from "../route-utils";
import { asName } from "./library";
import { asAssetFilePath, asAssetPath } from "./project";

export function handleProjectAssetList(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const folderPath = p.path === undefined ? "" : asAssetPath(p.path);
  if (projectId === null || folderPath === null) {
    return Promise.resolve(bizError("5000", "projectId/path 参数不合法"));
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) =>
      face.list(userId, projectId, folderPath === "" ? undefined : folderPath),
  );
}

export function handleProjectAssetCreateFolder(
  body: unknown,
): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const parentPath = asAssetPath(p.parentPath);
  const name = asName(p.name);
  if (projectId === null || parentPath === null || name === null) {
    return Promise.resolve(
      bizError("5000", "projectId/parentPath/name 参数不合法"),
    );
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) => face.createFolder(userId, projectId, parentPath, name),
  );
}

export function handleProjectAssetRename(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const relPath = asAssetPath(p.path);
  const newName = asName(p.newName);
  if (projectId === null || relPath === null || newName === null) {
    return Promise.resolve(
      bizError("5000", "projectId/path/newName 参数不合法"),
    );
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) => face.rename(userId, projectId, relPath, newName),
  );
}

export function handleProjectAssetDelete(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const relPath = asAssetPath(p.path);
  if (projectId === null || relPath === null) {
    return Promise.resolve(bizError("5000", "projectId/path 参数不合法"));
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) => face.remove(userId, projectId, relPath).then(() => null),
  );
}

export function handleProjectAssetStorage(body: unknown): Promise<RouteResult> {
  const projectId = asInt((body as { projectId?: unknown } | null)?.projectId);
  if (projectId === null) {
    return Promise.resolve(bizError("5000", "projectId 参数不合法"));
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) => face.storage(userId, projectId),
  );
}

export function handleProjectAssetReadImage(
  body: unknown,
): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const relPath = asAssetFilePath(p.path);
  if (projectId === null || relPath === null) {
    return Promise.resolve(bizError("5000", "projectId/path 参数不合法"));
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) => face.readImage(userId, projectId, relPath),
  );
}

export function handleProjectAssetUpload(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const parentPath = asAssetPath(p.parentPath);
  const name = asName(p.name);
  const base64 = typeof p.base64 === "string" ? p.base64 : null;
  if (projectId === null || parentPath === null || name === null || !base64) {
    return Promise.resolve(
      bizError("5000", "projectId/parentPath/name/base64 参数不合法"),
    );
  }
  return faceHandler(
    (d) => d.projectAsset,
    "projectAsset",
    (face, userId) => face.upload(userId, projectId, parentPath, name, base64),
  );
}
