/** 被控面路由工具（P2 追加批 2026-12-02 自 routes.ts 拆出）：响应
 * 包装（ok/bizError——starter 同构双仓协议契约）+ 仓储错误码映射 +
 * 请求体校验原语（asInt/withUserId）+ faceHandler 泛型工厂——全部
 * route-handlers/* 共用单份 */
import { faceDeps, type ServerFaceDeps } from "./deps";
import { FaceProjectError } from "./project-tap";

export interface RouteResult {
  status: number;
  body: unknown;
}

export type RouteHandler = (body: unknown) => Promise<RouteResult>;

/** 成功包装（starter ResponseInterceptor 同构；202 受理等状态码透传） */
export function ok(data: unknown, status = 200): RouteResult {
  return {
    status,
    body: { code: "2000", success: true, data, message: "success" },
  };
}

/** 业务错包装（starter HttpExceptionFilter 同构：HTTP 200 + 4xxx/5xxx） */
export function bizError(code: string, message: string): RouteResult {
  return { status: 200, body: { code, success: false, data: null, message } };
}

/** 仓储已知错误码 → 业务错映射；未知错误 5000 兜底不裸抛 */
export const REPO_ERROR_MESSAGES: Record<string, string> = {
  SESSION_NOT_FOUND: "会话不存在",
  WORKSPACE_NOT_FOUND: "工作空间不存在",
  PROJECT_NOT_FOUND: "项目不存在",
  PROJECT_NAME_EXISTS: "项目名已存在",
  PLAN_ITEM_NOT_FOUND: "计划事项不存在",
  PLAN_VIEW_LAST_ONE: "项目至少保留一个视图",
  ASSET_PATH_ESCAPE: "非法路径",
  ASSET_NOT_FOUND: "资产不存在",
  ASSET_NAME_INVALID: "名称无效",
  // A4 阶段 0：McpRepository.assertOwned 不存在/越权错误映射（旧裸
  // updateMany 路径静默成功属 bug，修正后经此返回 4040 而非 5000）
  MCP_SERVER_MISSING: "连接器不存在",
};

export function bizErrorFrom(error: unknown): RouteResult {
  const raw = error instanceof Error ? error.message : String(error);
  const message = REPO_ERROR_MESSAGES[raw];
  if (message) return bizError("4040", message);
  return bizError("5000", raw || "内部错误");
}

/** 请求体取正整数 id/number（缺省/畸形 → null，调用方决定业务错） */
export function asInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** 单用户解析失败统一口径：无用户 = 被控端未初始化（5000，非存在性泄露） */
export async function withUserId(
  fn: (userId: number) => Promise<RouteResult>,
): Promise<RouteResult> {
  const userId = await faceDeps().resolveUserId();
  if (userId == null) {
    return bizError("5000", "被控端尚未初始化用户");
  }
  return fn(userId);
}

// —— A7 项目域 23 端点桥（spec 2026-10-26 §2.2）：project 六段 / planItem
// 十段 / planView 一段 / projectAsset 六段——单端点直映射 tap 方法（Repository
// 级聚合不拆）；FaceProjectError 稳定码透传信封，控制端判 PROJECT_* 码勿落
// 5000 兜底；身份唯一来源 withUserId（载荷剔除 ownerId/createdById）——
/** A7 项目域通用桥：未装配/调用/错误信封同 libraryHandler 口径 */
export async function faceHandler<F>(
  pickFace: (deps: ServerFaceDeps) => F | undefined,
  faceName: string,
  call: (face: F, userId: number) => Promise<unknown>,
): Promise<RouteResult> {
  const face = pickFace(faceDeps());
  if (!face) return bizError("5000", `${faceName} 面未装配`);
  return withUserId(async (userId) => {
    try {
      return ok(await call(face, userId));
    } catch (error) {
      if (error instanceof FaceProjectError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}
