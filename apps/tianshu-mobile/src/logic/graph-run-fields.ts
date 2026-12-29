/**
 * 图试运行输入面纯函数（输入记忆批，桌面蓝本 graph-run-input.ts 同语义的
 * 移动端薄壳）：字段清单经 core parseInputSchema 归一（单源，深路径导入
 * 零 node 依赖——core-import-guard 守卫闭包）；表单值模型为文本串
 * Record<string,string>（wire 照旧全串，服务端 normalizeGraphInputs 归一
 * 原生值），回填、判满与载荷构造在此单份。纯函数、不碰 React。
 */
import {
  parseInputSchema,
  type NormalizedInputField,
} from "@tianshu/core/dist/graph-inputs";

/** 输入字段（core 归一形态转出口——UI 与测试共用） */
export type InputField = NormalizedInputField;

/** 库内 graphJson → 输入字段清单；没有 inputSchema 或 JSON 坏了按无变量 */
export function fieldsOfGraphJson(graphJson: string): InputField[] {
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

/** 执行日 yyyy-MM-dd，按本地（进程时区）日历日算：date 的 default "today"
 *  在 initialValueOf 展开。与 core graph-inputs 的 todayIso / 桌面渲染层的
 *  todayLocal 各留一份（均未跨端导出；叶子模块纯函数各留一份的既有口径） */
function todayLocal(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 表单初值（回填口径）：上次输入优先；否则 default——date "today" 展开
 *  执行日、json 容器 default 展开为紧凑 JSON 文本、其余标量 default 转串
 *  （标量 json default 与桌面同款按没配处理）；无 default 时 boolean 落
 *  "false"、其余空串 */
export function initialValueOf(
  field: InputField,
  lastInputs?: Record<string, string> | null,
): string {
  const last = lastInputs?.[field.key];
  if (last !== undefined) {
    return last;
  }
  if (field.default !== undefined) {
    if (field.type === "json") {
      return field.default !== null && typeof field.default === "object"
        ? JSON.stringify(field.default)
        : "";
    }
    if (field.default === "today" && field.type === "date") {
      return todayLocal();
    }
    return String(field.default);
  }
  return field.type === "boolean" ? "false" : "";
}

/** json 文本 parse 为容器；空/标量/非法返回 null（桌面 parseJsonContainer
 *  同语义——判满与提交同一把尺） */
function parseJsonContainer(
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

/** 字段是否有值（提交口径）：boolean 恒有值；number 须可载数值；json 须
 *  可 parse 为容器；其余非空串（trim 后）即可——桌面 fieldFilled 同语义 */
function filledOf(field: InputField, value: string): boolean {
  if (field.type === "boolean") {
    return true;
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    return false;
  }
  if (field.type === "number") {
    return Number.isFinite(Number(trimmed));
  }
  if (field.type === "json") {
    return parseJsonContainer(trimmed) !== null;
  }
  return true;
}

/** 提交载荷（只送有值字段，桌面 runInputsOf 同语义；boolean 恒送 true/false；
 *  json 送原样文本——服务端 normalizeGraphInputs 文本 parse 归一容器，
 *  wire 照旧全串不动协议） */
export function runPayloadOf(
  fields: InputField[],
  values: Record<string, string>,
): Record<string, string> {
  const payload: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.key] ?? "";
    if (!filledOf(field, value)) {
      continue;
    }
    payload[field.key] = field.type === "boolean" ? value : value.trim();
  }
  return payload;
}

/** 提交前校验首项（null = 可提交）：必填缺值报 required；json 文本非容器
 *  报 invalidJson（选填也报——用户填了就有值意图；桌面此处静默丢弃，移动
 *  端出提示让用户改，是同语义下的显式化） */
export function firstIssueOf(
  fields: InputField[],
  values: Record<string, string>,
): { key: string; code: "required" | "invalidJson" } | null {
  for (const field of fields) {
    const value = values[field.key] ?? "";
    const filled = filledOf(field, value);
    if (field.required && !filled) {
      return { key: field.key, code: "required" };
    }
    if (!filled && field.type === "json" && value.trim() !== "") {
      return { key: field.key, code: "invalidJson" };
    }
  }
  return null;
}
