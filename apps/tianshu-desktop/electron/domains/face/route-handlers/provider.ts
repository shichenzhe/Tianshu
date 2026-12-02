/** provider 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps } from "../deps";
import { ProviderSavePayload } from "@tianshu/protocol";
import { bizError, ok, withUserId, type RouteResult } from "../route-utils";

export async function handleProviderQuery(): Promise<RouteResult> {
  return withUserId(async (userId) =>
    ok(await faceDeps().providers.listBundle(userId)),
  );
}

/** provider/save：批量 upsert（providers→models 顺序应用无事务——spec §1.2
 * 差异声明；任一项失败即停返回该项错误；成功后回脱敏 bundle） */
export async function handleProviderSave(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { providers?: unknown; models?: unknown };
  if (!Array.isArray(p.providers) && !Array.isArray(p.models)) {
    return bizError("5000", "providers/models 至少一项为数组");
  }
  return withUserId(async (userId) => {
    try {
      return ok(
        await faceDeps().providers.save(p as ProviderSavePayload, userId),
      );
    } catch (e) {
      return bizError(
        "5000",
        e instanceof Error ? `保存失败：${e.message}` : "保存失败",
      );
    }
  });
}

/** provider/delete：批量删除（providerIds 级联 / modelIds 单删——桥本地
 * repo，归属校验在 repo；返回删除后全量） */
export async function handleProviderDelete(
  body: unknown,
): Promise<RouteResult> {
  const p = (body ?? {}) as { providerIds?: unknown; modelIds?: unknown };
  const providerIds = Array.isArray(p.providerIds)
    ? p.providerIds.filter((v): v is number => typeof v === "number")
    : [];
  const modelIds = Array.isArray(p.modelIds)
    ? p.modelIds.filter((v): v is number => typeof v === "number")
    : [];
  if (providerIds.length === 0 && modelIds.length === 0) {
    return bizError("5000", "providerIds/modelIds 至少一项非空");
  }
  return withUserId(async (userId) => {
    await faceDeps().providers.deleteProviders(providerIds, userId);
    await faceDeps().providers.deleteModels(modelIds, userId);
    return ok(await faceDeps().providers.listBundle(userId));
  });
}

/** provider/test：轻探上游模型清单（与 headless 同口径——结构化结果转
 * ok/message；不发起对话计费） */
export async function handleProviderTest(body: unknown): Promise<RouteResult> {
  const providerId = (body as { providerId?: unknown } | null)?.providerId;
  if (typeof providerId !== "number") {
    return bizError("5000", "providerId 参数不合法");
  }
  return withUserId(async (userId) => {
    const result = await faceDeps().providers.listRemote(providerId, userId);
    return ok({ ok: result.success, message: result.message });
  });
}

/** provider/fetchModels：上游模型清单拉取（连通失败结构化非异常） */
export async function handleProviderFetchModels(
  body: unknown,
): Promise<RouteResult> {
  const providerId = (body as { providerId?: unknown } | null)?.providerId;
  if (typeof providerId !== "number") {
    return bizError("5000", "providerId 参数不合法");
  }
  return withUserId((userId) =>
    faceDeps()
      .providers.listRemote(providerId, userId)
      .then((result) => ok(result)),
  );
}
