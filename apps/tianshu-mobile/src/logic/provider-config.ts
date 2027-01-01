import type { ModelSaveItem, ProviderSaveItem } from "@tianshu/protocol";
// 深路径导入（勿改成裸 @tianshu/core）：主 barrel 聚合 node:fs/node:crypto
// 等 Node-only 模块，RN 打包必炸（2026-11-06 实证）；model-type 为自包含
// 纯函数——由 src/core-import-guard.test.ts 守卫依赖闭包。model-catalog
// 同为纯模块（只依赖 param-merge，清欠批 4 补充修复的修复轮 F-11）
import { guessModelType } from "@tianshu/core/dist/model-type";
import { effectiveContextWindow } from "@tianshu/core/dist/model-catalog";

export interface ProviderFormValues {
  name: string;
  type: string;
  baseUrl: string;
  apiKey: string;
  extraHeaders: string;
  enabled: boolean;
  clearApiKey: boolean;
  clearExtraHeaders: boolean;
}

export interface ModelFormValues {
  modelId: string;
  name: string;
  type: string;
  temperature: string;
  topP: string;
  maxTokens: string;
  contextWindow: string;
}

export interface RemoteModelChoice {
  modelId: string;
  name?: string;
  imported: boolean;
}

type FormResult<T, E extends string> =
  { ok: true; item: T } | { ok: false; error: E };

function optionalNumber(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error("invalid-number");
  return value;
}

function optionalInt(raw: string): number | undefined {
  const value = optionalNumber(raw);
  if (value !== undefined && !Number.isInteger(value)) {
    throw new Error("invalid-number");
  }
  return value;
}

/**
 * 上下文窗口留空时按将要生效的窗口比（清欠批 4 补充修复的修复轮 F-11）：
 * 窗口留空（CW2）后运行时按 内置目录 → 服务商默认 → 128K 取，取到的值
 * 不大于输出上限（新建预填 64K）时扣掉输出预留后输入预算只剩 1、历史被
 * 截到只剩最后一条。生效链与运行时同一个函数（core model-catalog）；
 * 两栏都有值走既有 maxTokensLtContext，不进这里
 */
function exceedsEffectiveWindow(
  input: ModelFormValues,
  maxTokens: number | undefined,
  contextWindow: number | undefined,
  providerWindow: number | null | undefined,
): boolean {
  // 非 llm 态两栏隐藏，输出上限是表单预填值——不比（桌面同口径）
  if (input.type !== "llm") return false;
  if (maxTokens === undefined || contextWindow !== undefined) return false;
  const resolved = effectiveContextWindow(
    input.modelId.trim(),
    undefined,
    providerWindow ?? null,
  );
  return maxTokens >= resolved;
}

export function buildProviderSave(
  input: ProviderFormValues,
  editingId?: number,
): FormResult<ProviderSaveItem, "required" | "invalidJson"> {
  const name = input.name.trim();
  const baseUrl = input.baseUrl.trim();
  if (!name || !baseUrl) return { ok: false, error: "required" };
  const apiKey = input.apiKey.trim();
  const extraHeaders = input.extraHeaders.trim();
  if (extraHeaders) {
    try {
      const parsed: unknown = JSON.parse(extraHeaders);
      if (
        parsed === null ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        Object.values(parsed).some((value) => typeof value !== "string")
      ) {
        return { ok: false, error: "invalidJson" };
      }
    } catch {
      return { ok: false, error: "invalidJson" };
    }
  }
  const editedApiKey = input.clearApiKey ? null : apiKey || undefined;
  const editedHeaders = input.clearExtraHeaders
    ? null
    : extraHeaders || undefined;
  const secrets =
    editingId === undefined
      ? {
          ...(apiKey ? { apiKey } : {}),
          ...(extraHeaders ? { extraHeaders } : {}),
        }
      : {
          ...(editedApiKey !== undefined ? { apiKey: editedApiKey } : {}),
          ...(editedHeaders !== undefined
            ? { extraHeaders: editedHeaders }
            : {}),
        };
  return {
    ok: true,
    item: {
      ...(editingId === undefined ? {} : { id: editingId }),
      name,
      type: input.type,
      baseUrl,
      enabled: input.enabled,
      ...secrets,
    },
  };
}

/**
 * buildModelSave 的失败种类：两栏都有值、输出 ≥ 输入回 maxTokensLtContext；
 * 输入留空、输出 ≥ 生效窗口回 maxTokensLtEffectiveContext
 */
type ModelSaveError =
  | "required"
  | "invalidNumber"
  | "positiveIntRequired"
  | "maxTokensLtContext"
  | "maxTokensLtEffectiveContext";

export function buildModelSave(
  providerId: number,
  input: ModelFormValues,
  editingId?: number,
  /** 服务商级默认上下文窗口（主机不给或没配传 null / 不传） */
  providerWindow?: number | null,
): FormResult<ModelSaveItem, ModelSaveError> {
  const modelId = input.modelId.trim();
  if (!modelId) return { ok: false, error: "required" };
  try {
    const temperature = optionalNumber(input.temperature);
    const topP = optionalNumber(input.topP);
    const maxTokens = optionalInt(input.maxTokens);
    const contextWindow = optionalInt(input.contextWindow);
    if ((maxTokens ?? 1) <= 0 || (contextWindow ?? 1) <= 0) {
      return { ok: false, error: "positiveIntRequired" };
    }
    if (
      maxTokens !== undefined &&
      contextWindow !== undefined &&
      maxTokens >= contextWindow
    ) {
      return { ok: false, error: "maxTokensLtContext" };
    }
    if (
      exceedsEffectiveWindow(input, maxTokens, contextWindow, providerWindow)
    ) {
      return { ok: false, error: "maxTokensLtEffectiveContext" };
    }
    const editing = editingId !== undefined;
    const empty = <T>(value: T | undefined) =>
      value ?? (editing ? null : undefined);
    return {
      ok: true,
      item: {
        ...(editing ? { id: editingId } : {}),
        providerId,
        modelId,
        name: empty(input.name.trim() || undefined),
        type: input.type,
        temperature: empty(temperature),
        topP: empty(topP),
        maxTokens: empty(maxTokens),
        contextWindow: empty(contextWindow),
      },
    };
  } catch {
    return { ok: false, error: "invalidNumber" };
  }
}

export function prepareRemoteModels(
  models: Array<{ modelId: string; name?: string }>,
  existingIds: Set<string>,
): RemoteModelChoice[] {
  const seen = new Set<string>();
  const rows = models.flatMap((model) => {
    if (seen.has(model.modelId)) return [];
    seen.add(model.modelId);
    return [{ ...model, imported: existingIds.has(model.modelId) }];
  });
  return rows.sort((a, b) => Number(a.imported) - Number(b.imported));
}

export function buildRemoteModelSave(
  providerId: number,
  model: { modelId: string; name?: string },
): ModelSaveItem {
  return {
    providerId,
    modelId: model.modelId,
    name: model.name?.trim() || undefined,
    // 收编 @tianshu/core 单源（批5 小项）：原本地 inferModelType 双份已删
    // ——判定序对齐桌面版（whisper/asr 先于 tts）
    type: guessModelType(model.modelId),
    enabled: true,
  };
}

export async function importRemoteModels(
  providerId: number,
  rows: RemoteModelChoice[],
  selected: Set<string>,
  save: (item: ModelSaveItem) => Promise<boolean>,
): Promise<{ succeeded: Set<string>; failed: Set<string> }> {
  const succeeded = new Set<string>();
  const failed = new Set<string>();
  for (const row of rows) {
    if (row.imported || !selected.has(row.modelId)) continue;
    const saved = await save(buildRemoteModelSave(providerId, row));
    if (saved) succeeded.add(row.modelId);
    else failed.add(row.modelId);
  }
  return { succeeded, failed };
}
