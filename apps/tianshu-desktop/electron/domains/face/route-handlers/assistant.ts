/** assistant 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, type ServerFaceDeps } from "../deps";
import { FaceExpertError } from "../expert-tap";
import { AssistantSavePayload, ExpertImportPayload } from "@tianshu/protocol";
import {
  asInt,
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

/** assistant/query：专家概要列表（远控台会话选专家） */
export async function handleAssistantQuery(): Promise<RouteResult> {
  return withUserId(async (userId) =>
    ok(await faceDeps().assistants.list(userId)),
  );
}

// —— A2 专家写面五端点（spec 2026-10-26 §1.2）：FaceExpertError 稳定码透传
// 信封，控制端判 ASSISTANT_* / EXPERT_MARKET_NOT_FOUND 勿落 5000 兜底——
/** 专家面通用桥：调用/错误信封同 libraryHandler 口径 */
export async function expertHandler(
  call: (
    experts: ServerFaceDeps["assistants"],
    userId: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    try {
      return ok(await call(faceDeps().assistants, userId));
    } catch (error) {
      if (error instanceof FaceExpertError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

/** assistant/detail：{id} → 归属校验完整记录（systemPrompt/专家团全量） */
export function handleAssistantDetail(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "专家不存在"));
  }
  return expertHandler((experts, userId) => experts.detail(userId, id));
}

/** assistant/save 载荷：对象 + id/name/systemPrompt 形态校验（字段三态在
 *  tap——undefined 保留/null 清空；不传 members/expertType 保留原值） */
export function parseAssistantSavePayload(
  body: unknown,
): AssistantSavePayload | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const p = body as Record<string, unknown>;
  if (p.id !== undefined && !Number.isInteger(p.id)) return null;
  if (p.name !== undefined && typeof p.name !== "string") return null;
  if (p.systemPrompt !== undefined && typeof p.systemPrompt !== "string") {
    return null;
  }
  return body as AssistantSavePayload;
}

export function handleAssistantSave(body: unknown): Promise<RouteResult> {
  const payload = parseAssistantSavePayload(body);
  if (!payload) {
    return Promise.resolve(bizError("5000", "save 载荷不合法"));
  }
  return expertHandler((experts, userId) => experts.save(userId, payload));
}

export function handleAssistantDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "专家不存在"));
  }
  return expertHandler((experts, userId) =>
    experts.remove(userId, id).then(() => null),
  );
}

/** assistant/marketList：市场概要（无 systemPrompt，静态数据无需用户态） */
export function handleAssistantMarketList(): Promise<RouteResult> {
  return expertHandler((experts) => experts.marketList());
}

export function handleAssistantMarketDetail(
  body: unknown,
): Promise<RouteResult> {
  const slug = (body as { slug?: unknown } | null)?.slug;
  if (typeof slug !== "string" || slug === "") {
    return Promise.resolve(bizError("5000", "slug 参数不合法"));
  }
  return expertHandler((experts) => experts.marketDetail(slug));
}

/** assistant/export：{id} → 归属校验导出 JSON 文本（builtin 同样可导） */
export function handleAssistantExport(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "专家不存在"));
  }
  return expertHandler((experts, userId) => experts.export(userId, id));
}

/** assistant/import：{json} → parse 校验新建（ASSISTANT_INVALID 带原因） */
export function handleAssistantImport(body: unknown): Promise<RouteResult> {
  const json = (body as { json?: unknown } | null)?.json;
  if (typeof json !== "string" || json === "") {
    return Promise.resolve(bizError("5000", "json 参数不合法"));
  }
  return expertHandler((experts, userId) =>
    experts.import(userId, { json } as ExpertImportPayload),
  );
}
