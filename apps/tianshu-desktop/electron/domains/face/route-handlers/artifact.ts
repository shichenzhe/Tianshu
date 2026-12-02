/** artifact 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { FaceArtifactError } from "../artifact-tap";
import { faceDeps, type ServerFaceDeps } from "../deps";
import { asInt, bizError, withUserId, type RouteResult } from "../route-utils";

export async function artifactHandler(
  call: (
    artifact: NonNullable<ServerFaceDeps["artifact"]>,
    userId: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  const artifact = faceDeps().artifact;
  if (!artifact) {
    return bizError("5000", "本地产物面未装配");
  }
  return withUserId(async (userId) => {
    try {
      return { status: 200, body: await call(artifact, userId) };
    } catch (e) {
      if (e instanceof FaceArtifactError) {
        return bizError(e.code, e.message);
      }
      return bizError("5000", e instanceof Error ? e.message : String(e));
    }
  });
}

export function handleArtifactList(): Promise<RouteResult> {
  return artifactHandler((artifact, userId) => artifact.list(userId));
}

export function handleArtifactToggleFavorite(
  body: unknown,
): Promise<RouteResult> {
  const p = (body ?? {}) as { workspaceId?: unknown; relPath?: unknown };
  const workspaceId = asInt(p.workspaceId);
  const relPath =
    typeof p.relPath === "string" && p.relPath !== "" ? p.relPath : null;
  if (workspaceId == null || relPath === null) {
    return Promise.resolve(bizError("5000", "workspaceId/relPath 参数不合法"));
  }
  return artifactHandler((artifact, userId) =>
    artifact.toggleFavorite(userId, workspaceId, relPath),
  );
}

export function handleArtifactRead(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { workspaceId?: unknown; relPath?: unknown };
  const workspaceId = asInt(p.workspaceId);
  const relPath =
    typeof p.relPath === "string" && p.relPath !== "" ? p.relPath : null;
  if (workspaceId == null || relPath === null) {
    return Promise.resolve(bizError("5000", "workspaceId/relPath 参数不合法"));
  }
  return artifactHandler((artifact, userId) =>
    artifact.read(userId, workspaceId, relPath),
  );
}
