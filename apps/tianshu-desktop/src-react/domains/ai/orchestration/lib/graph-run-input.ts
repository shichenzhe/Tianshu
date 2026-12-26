/**
 * 试运行输入表单的纯函数（工作流列表第 2 批，自 GraphTestRunDialog 原样挪出）：
 * 编辑器的试运行弹窗与列表页的运行抽屉共用同一份字段清单、缺省值、判满与载荷
 * 构造。字段经 parseInputSchema 归一（typed 输入，切片 D）；纯函数、不碰 React。
 */
import {
  parseInputSchema,
  type GraphInputValue,
  type JsonContainer,
  type NormalizedInputField,
} from "../api/graph.schema";

/** 与 run-display.ts 同款 t 签名（纯函数，文案走 i18n 便于测试复用） */
export type RunText = (key: string, opts?: Record<string, unknown>) => string;

/** 库内 graphJson → 输入字段清单；没有 inputSchema 或 JSON 坏了按无变量 */
export function fieldsOfGraphJson(graphJson: string): NormalizedInputField[] {
  let schema: unknown;
  try {
    schema = (JSON.parse(graphJson) as { inputSchema?: unknown }).inputSchema;
  } catch {
    return [];
  }
  return schema && typeof schema === "object"
    ? parseInputSchema(schema as Record<string, unknown>)
    : [];
}

/** fields 在场原样返回；缺席按 legacy variables 兜底成必填的 string 字段 */
export function resolvedFieldsOf(
  fields?: NormalizedInputField[],
  variables?: string[],
): NormalizedInputField[] {
  return (
    fields ??
    parseInputSchema(
      Object.fromEntries((variables ?? []).map((key) => [key, "string"])),
    )
  );
}

/** 执行日的日期 yyyy-MM-dd，按本地时区的日历日算（date 的 default "today" 在
 *  initialFieldValue 展开）。此前取 UTC 日期——东八区每天零点到八点新表单里是
 *  昨天。与共享包 graph-inputs.ts 的 todayIso 各留一份（渲染层不 import 主进程
 *  代码），相等测试钉住两份对同一个时刻给出同一个日期 */
function todayLocal(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** default 预填（date 的 "today" 魔法值在此展开为当天，入口归一兜底同值）；
 *  json 容器 default 预填为紧凑 JSON 文本（表单态文本、提交时 parse） */
export function initialFieldValue(
  field: NormalizedInputField,
): GraphInputValue {
  if (field.default !== undefined) {
    if (field.type === "json") {
      return field.default !== null && typeof field.default === "object"
        ? JSON.stringify(field.default)
        : "";
    }
    return field.default === "today" && field.type === "date"
      ? todayLocal()
      : field.default;
  }
  return field.type === "boolean" ? false : "";
}

/** json 文本 parse 为容器（fieldFilled 判满与提交 parse 同源）；标量
 *  JSON 文本（number/boolean/null）与非法文本均返回 null——与入口归一
 *  的容器互斥语义一致 */
export function parseJsonContainer(
  text: string,
): Record<string, unknown> | unknown[] | null {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, unknown> | unknown[])
      : null;
  } catch {
    return null;
  }
}

/** 字段是否有值（required 判满用）：boolean 恒有值；number 接受原生数值
 *  或可载数字串；json 须为可 parse 为容器的文本；其余非空串即可 */
export function fieldFilled(
  field: NormalizedInputField,
  value: GraphInputValue,
): boolean {
  if (field.type === "boolean") {
    return true;
  }
  if (field.type === "number") {
    return (
      typeof value === "number" ||
      (typeof value === "string" &&
        value.trim() !== "" &&
        Number.isFinite(Number(value)))
    );
  }
  if (field.type === "json") {
    return typeof value === "string" && parseJsonContainer(value) !== null;
  }
  return String(value).trim() !== "";
}

export function initialValuesOf(
  fields: readonly NormalizedInputField[],
): Record<string, GraphInputValue> {
  return Object.fromEntries(
    fields.map((field) => [field.key, initialFieldValue(field)]),
  );
}

/** json 字段的上送值：fieldFilled 已保证可 parse 为容器（判满与提交同一把尺） */
function jsonPayloadOf(value: GraphInputValue): JsonContainer {
  return parseJsonContainer(String(value)) as JsonContainer;
}

/** 只上送有值的字段；json 字段 parse 成容器，非法文本按没填处理、不上送 */
export function runInputsOf(
  fields: readonly NormalizedInputField[],
  values: Record<string, GraphInputValue>,
): Record<string, unknown> {
  // optional 空串不上送（入口 default 兜底）；json 字段过了 fieldFilled 即可
  // parse 为容器，上送容器原生值——解析不了的文本在上面已按没填滤掉
  return Object.fromEntries(
    fields
      .filter((f) => fieldFilled(f, values[f.key] ?? ""))
      .map((f) => {
        if (f.type === "json") {
          return [f.key, jsonPayloadOf(values[f.key] ?? "")];
        }
        return [f.key, values[f.key]];
      }),
  );
}

export function inputsComplete(
  fields: readonly NormalizedInputField[],
  values: Record<string, GraphInputValue>,
  workspaceId: number | null,
): boolean {
  return (
    workspaceId !== null &&
    fields.every((f) => !f.required || fieldFilled(f, values[f.key] ?? ""))
  );
}
