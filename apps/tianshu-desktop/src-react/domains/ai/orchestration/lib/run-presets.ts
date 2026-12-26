/**
 * 运行输入记忆的纯函数（工作流列表第 3 批，设计 §6）：上送载荷 → 表单态、运行行
 * inputJson 的防御性解析、预设 id、错误映射。表单态里 json 字段的值是 JSON 文本
 * （GraphRunInputForm 的约定），载荷里是容器——两边的换算只在这里做。
 */
import {
  mapIpcError,
  unwrapIpcError,
} from "@/domains/ai/chat/lib/error-message";
import type {
  GraphInputValue,
  NormalizedInputField,
} from "../api/graph.schema";
import { initialFieldValue, type RunText } from "./graph-run-input";

/** 每个图的预设上限——与主进程 graph-run-presets.ts 的 PRESET_LIMIT 同值（主进程会再
 *  校验；run-presets.test 钉两处相等）。渲染层不能 import 主进程代码 */
export const PRESET_LIMIT = 20;

/** 预设名称的长度上限（字符）——与主进程的 PRESET_NAME_LIMIT 同值 */
export const PRESET_NAME_LIMIT = 50;

export function newPresetId(): string {
  return `p_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/** 上送载荷 → 表单态：载荷里有、清单里也有、类型对得上的才回填；缺的取缺省；
 *  多出来的键丢掉（预设或上次输入是字段改掉之前存的） */
export function formValuesOf(
  fields: readonly NormalizedInputField[],
  inputs: Record<string, unknown> | null | undefined,
): Record<string, GraphInputValue> {
  return Object.fromEntries(
    fields.map((field) => [field.key, formValueOf(field, inputs?.[field.key])]),
  );
}

function formValueOf(
  field: NormalizedInputField,
  value: unknown,
): GraphInputValue {
  if (value === undefined) {
    return initialFieldValue(field);
  }
  if (field.type === "json") {
    return jsonFormValueOf(field, value);
  }
  if (field.type === "boolean") {
    return typeof value === "boolean" ? value : initialFieldValue(field);
  }
  if (field.type === "number") {
    return typeof value === "number" && Number.isFinite(value)
      ? value
      : initialFieldValue(field);
  }
  return typeof value === "string" ? value : initialFieldValue(field);
}

/** json 字段的表单值：容器转紧凑 JSON 文本，标量（含 null）取缺省 */
function jsonFormValueOf(
  field: NormalizedInputField,
  value: unknown,
): GraphInputValue {
  return value !== null && typeof value === "object"
    ? JSON.stringify(value)
    : initialFieldValue(field);
}

/** 运行行的 inputJson → 输入对象。列是 64KB 截断过的，可能不再是合法 JSON；
 *  空对象与不是对象的值都算没有 */
export function parseRunInputs(
  raw: string | null | undefined,
): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return null;
    }
    const entries = Object.entries(parsed);
    return entries.length > 0 ? Object.fromEntries(entries) : null;
  } catch {
    return null;
  }
}

/** 对象（数组不算——inputs 是键值记录） */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 预设读写失败的文案：两个业务码各有键，其余交给出错的通用映射 */
export function mapRunPresetError(e: unknown, t: RunText): string {
  const message = unwrapIpcError(e);
  if (message === "GRAPH_PRESET_LIMIT") {
    return t("chat:orchestration.drawer.presetLimit", { limit: PRESET_LIMIT });
  }
  if (message === "GRAPH_PRESET_INVALID") {
    return t("chat:orchestration.drawer.presetInvalid");
  }
  return mapIpcError(e);
}
