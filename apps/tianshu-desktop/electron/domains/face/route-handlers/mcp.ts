/** mcp 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, type ServerFaceDeps } from "../deps";
import { FaceMcpError } from "../mcp-tap";
import { McpSavePayload } from "@tianshu/protocol";
import {
  asInt,
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

export async function handleMcpQuery(): Promise<RouteResult> {
  const mcps = faceDeps().mcps;
  if (!mcps) return bizError("5000", "连接器面未装配");
  return withUserId((userId) =>
    mcps
      .list(userId)
      .then((rows) => ok(rows))
      .catch((error: unknown) => bizErrorFrom(error)),
  );
}

/** MCP 批：连接器启停（归属校验在装配层 repo） */
export async function handleMcpSetEnabled(body: unknown): Promise<RouteResult> {
  const mcps = faceDeps().mcps;
  if (!mcps) return bizError("5000", "连接器面未装配");
  const id = asInt((body as { id?: unknown } | null)?.id);
  const enabled = (body as { enabled?: unknown } | null)?.enabled;
  if (id === null || typeof enabled !== "boolean") {
    return bizError("5000", "参数不合法");
  }
  return withUserId((userId) =>
    mcps
      .setEnabled(id, enabled, userId)
      .then(() => ok(null))
      .catch((error: unknown) => bizErrorFrom(error)),
  );
}

// —— A4 MCP 五端点（spec 2026-10-26 §1.4）：FaceMcpError 稳定码透传信封
//  （query/setEnabled 阶段 0 语义不动，见上方 handleMcpQuery/SetEnabled）——
/** MCP 面通用桥：未装配/调用/错误信封 */
export async function mcpHandler(
  call: (
    mcps: NonNullable<ServerFaceDeps["mcps"]>,
    userId: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  const mcps = faceDeps().mcps;
  if (!mcps) return bizError("5000", "连接器面未装配");
  return withUserId(async (userId) => {
    try {
      return ok(await call(mcps, userId));
    } catch (error) {
      if (error instanceof FaceMcpError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

export function handleMcpStatuses(): Promise<RouteResult> {
  return mcpHandler((mcps, userId) => mcps.statuses(userId));
}

/** mcp/save 载荷：name/url 必填字符串；id 可选正整数；headers 键值全字符
 *  串对象|null；enabled 可选布尔（字段三态/stdio 拒/url 校验在 tap——
 *  MCP_* 稳定码） */
export function parseMcpSavePayload(body: unknown): McpSavePayload | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const p = body as Record<string, unknown>;
  if (typeof p.name !== "string" || p.name === "") return null;
  if (typeof p.url !== "string" || p.url === "") return null;
  if (p.id !== undefined && !Number.isInteger(p.id)) return null;
  if (
    p.headers !== undefined &&
    p.headers !== null &&
    (typeof p.headers !== "object" ||
      Array.isArray(p.headers) ||
      Object.values(p.headers).some((v) => typeof v !== "string"))
  ) {
    return null;
  }
  if (p.enabled !== undefined && typeof p.enabled !== "boolean") return null;
  return body as McpSavePayload;
}

export function handleMcpSave(body: unknown): Promise<RouteResult> {
  const payload = parseMcpSavePayload(body);
  if (!payload) {
    return Promise.resolve(bizError("5000", "save 载荷不合法"));
  }
  return mcpHandler((mcps, userId) => mcps.save(payload, userId));
}

export function handleMcpDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "连接器不存在"));
  }
  return mcpHandler((mcps, userId) => mcps.remove(id, userId).then(() => null));
}

export function handleMcpReconnect(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "连接器不存在"));
  }
  return mcpHandler((mcps, userId) =>
    mcps.reconnect(id, userId).then(() => null),
  );
}

export function handleMcpDetail(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "连接器不存在"));
  }
  return mcpHandler((mcps, userId) => mcps.detail(id, userId));
}
