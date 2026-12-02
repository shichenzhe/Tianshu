/** skillhub 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, type ServerFaceDeps } from "../deps";
import { FaceSkillHubError } from "../skillhub-tap";
import { SkillHubListPayload } from "@tianshu/protocol";
import {
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

/** skillhub 面通用桥：未装配/调用/错误信封（SKILLHUB_UNAVAILABLE 透传） */
export async function skillhubHandler(
  call: (hub: NonNullable<ServerFaceDeps["skillhub"]>) => Promise<unknown>,
): Promise<RouteResult> {
  const hub = faceDeps().skillhub;
  if (!hub) {
    return bizError("5000", "skillhub 面未装配");
  }
  return withUserId(async () => {
    try {
      return ok(await call(hub));
    } catch (error) {
      if (error instanceof FaceSkillHubError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

/** skillhub/list 载荷：可选 keyword/category/sortBy 字符串 + page/pageSize
 *  正整数 + order asc|desc（缺省/畸形项省略，宿主侧默认值兜底） */
export function parseSkillHubListPayload(body: unknown): SkillHubListPayload {
  const p = (body ?? {}) as Record<string, unknown>;
  const str = (key: string): string | undefined =>
    typeof p[key] === "string" ? (p[key] as string) : undefined;
  const int = (key: string): number | undefined => {
    const value = p[key];
    return typeof value === "number" && Number.isInteger(value)
      ? value
      : undefined;
  };
  return {
    ...(str("keyword") ? { keyword: str("keyword") } : {}),
    ...(str("category") ? { category: str("category") } : {}),
    ...(int("page") ? { page: int("page") } : {}),
    ...(int("pageSize") ? { pageSize: int("pageSize") } : {}),
    ...(str("sortBy") ? { sortBy: str("sortBy") } : {}),
    ...(p.order === "asc" || p.order === "desc"
      ? { order: p.order as "asc" | "desc" }
      : {}),
  };
}

export function handleSkillHubList(body: unknown): Promise<RouteResult> {
  return skillhubHandler((hub) => hub.list(parseSkillHubListPayload(body)));
}

export function handleSkillHubTop(): Promise<RouteResult> {
  return skillhubHandler((hub) => hub.top());
}

export function handleSkillHubCategories(): Promise<RouteResult> {
  return skillhubHandler((hub) => hub.categories());
}

export function handleSkillHubInstall(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { slug?: unknown; overwrite?: unknown };
  if (typeof p.slug !== "string" || p.slug === "") {
    return Promise.resolve(bizError("5000", "slug 参数不合法"));
  }
  const overwrite = p.overwrite === true;
  return skillhubHandler((hub) => hub.install(p.slug as string, overwrite));
}

/** skillhub/detail（detail 批）：slug 校验同 install 口径 */
export function handleSkillHubDetail(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { slug?: unknown };
  if (typeof p.slug !== "string" || p.slug === "") {
    return Promise.resolve(bizError("5000", "slug 参数不合法"));
  }
  return skillhubHandler((hub) => hub.detail(p.slug as string));
}
