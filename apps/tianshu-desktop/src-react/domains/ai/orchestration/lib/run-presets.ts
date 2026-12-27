/**
 * 运行输入记忆的纯函数（工作流列表第 3 批，设计 §6）：上送载荷 → 表单态、运行行
 * inputJson 的防御性解析、这一行算不算带着输入（「用相同输入再跑一次」出不出）、预设 id、
 * 错误映射。表单态里 json 字段的值是 JSON 文本（GraphRunInputForm 的约定），载荷里是
 * 容器——两边的换算只在这里做。
 */
import {
  mapIpcError,
  unwrapIpcError,
} from "@/domains/ai/chat/lib/error-message";
import {
  normalizeGraphInputs,
  type GraphInputValue,
  type NormalizedInputField,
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

/** 回填规则（formValuesOf 的开关）。execDateAsToday：默认值是执行日（"today"）的日期
 *  字段取当天、不回填载荷里的日期——带出上次输入与载入预设时打开：表单每次上送都带着
 *  这格当天的值、主进程原样记成上次输入，照原样回填的话隔天带出的是上一次运行那天的
 *  日期；预设里存的日期与「执行日」这个默认值互相矛盾，同样跳过。「用相同输入再跑
 *  一次」关闭——用户要的就是那一次的输入，日期也是 */
export interface FormFillOptions {
  execDateAsToday?: boolean;
}

/** 上送载荷 → 表单态：载荷里有、清单里也有、类型对得上的才回填；缺的取缺省；
 *  多出来的键丢掉、enum 的存值不在当前候选里也不回填（预设或上次输入是字段改掉
 *  之前存的）。开关见 FormFillOptions */
export function formValuesOf(
  fields: readonly NormalizedInputField[],
  inputs: Record<string, unknown> | null | undefined,
  options?: FormFillOptions,
): Record<string, GraphInputValue> {
  const execDateAsToday = options?.execDateAsToday === true;
  return Object.fromEntries(
    fields.map((field) => [
      field.key,
      formValueOf(field, ownValueOf(inputs, field.key), execDateAsToday),
    ]),
  );
}

function formValueOf(
  field: NormalizedInputField,
  value: unknown,
  execDateAsToday: boolean,
): GraphInputValue {
  if (execDateAsToday && isExecDateField(field)) {
    return initialFieldValue(field);
  }
  if (value === undefined || enumValueGone(field, value)) {
    return initialFieldValue(field);
  }
  return typedFormValueOf(field, value);
}

/** enum 字段的存值是字符串、却不在当前候选里（预设或上次输入存下之后候选改过）：
 *  那个旧值不回填。判据与入口归一（normalizeGraphInputs）同款——没有候选也算不在 */
function enumValueGone(field: NormalizedInputField, value: unknown): boolean {
  return (
    field.type === "enum" &&
    typeof value === "string" &&
    !field.enumValues?.includes(value)
  );
}

/** 载荷里这个键自己的值：没给载荷、或载荷里没有这个键是 undefined。只认自有键——
 *  下标读会读到继承属性（字段键是 __proto__ 而载荷里没有时读到 Object.prototype，
 *  json 字段会被填成 "{}"）。回填与判「带着输入」共用这一处读法 */
function ownValueOf(
  inputs: Record<string, unknown> | null | undefined,
  key: string,
): unknown {
  return inputs && Object.hasOwn(inputs, key) ? inputs[key] : undefined;
}

/** 载荷里的值类型对得上字段的类型：json 收容器（对象或数组）、boolean 收布尔、number 收
 *  有限数、其余（string / enum / date）收字符串。回填（typedFormValueOf）按它收；判「这一行
 *  带着输入」（rerunInputsOf）另按入口归一的规则把值转回类型，转回的值本来就对得上这里 */
function isTypedValue(
  field: NormalizedInputField,
  value: unknown,
): value is GraphInputValue {
  if (field.type === "json") {
    return value !== null && typeof value === "object";
  }
  if (field.type === "boolean") {
    return typeof value === "boolean";
  }
  if (field.type === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }
  return typeof value === "string";
}

/** 载荷里有值时按类型回填：json 容器转文本，标量类型对得上原样收、对不上取缺省 */
function typedFormValueOf(
  field: NormalizedInputField,
  value: unknown,
): GraphInputValue {
  if (!isTypedValue(field, value)) {
    return initialFieldValue(field);
  }
  return field.type === "json" ? JSON.stringify(value) : value;
}

/** 默认值是执行日（"today"）的日期字段——展开为当天（initialFieldValue） */
function isExecDateField(field: NormalizedInputField): boolean {
  return field.type === "date" && field.default === "today";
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

/** 这一行算不算「带着输入」——「用相同输入再跑一次」出不出（合并后补充修复，2026-12-27）：
 *  运行行的 inputJson 里至少有一个当前声明的字段带着值，才回 `{ ...解析出的原对象,
 *  ...转回后的声明字段 }`（交给 formValuesOf 去挑）；否则回 null。
 *  - 声明字段的值先按入口归一的规则转回类型（normalizeGraphInputs，规则单份）：webhook
 *    触发的运行把请求体的非字符串值 JSON 化成字符串存（`{"n": 1}` 存成 `{"n":"1"}`），那次
 *    运行用的就是转回后的值——数字 / 布尔 / 容器 / 归一后的日期串 / 字符串；
 *  - 键不是载荷的自有属性（下标读会读到继承属性——字段键是 __proto__ 而载荷里没有时会
 *    读到 Object.prototype）、值是空串 / null / undefined（归一对缺值会填默认值，这里不要）、
 *    或归一不通过：这个字段不算带着输入。没在载荷里的声明字段不补默认值。
 *  执行核给每次运行都存输入：事件触发存的是事件载荷（{outcome}）——图没有声明同名变量时
 *  这些行原先也出按钮，点了表单一点没变却提示「已载入那次运行的输入」 */
export function rerunInputsOf(
  fields: readonly NormalizedInputField[],
  raw: string | null | undefined,
): Record<string, unknown> | null {
  const inputs = parseRunInputs(raw);
  if (!inputs) {
    return null;
  }
  const carried = carriedInputsOf(fields, inputs);
  return carried ? { ...inputs, ...carried } : null;
}

/** 声明字段里在载荷中带着值的那些（键 → 转回后的值，判据见 carriedValueOf）；一个都没有
 *  是 null。用 Object.fromEntries 落键——字段键是 __proto__ 时下标赋值会改掉原型 */
function carriedInputsOf(
  fields: readonly NormalizedInputField[],
  inputs: Record<string, unknown>,
): Record<string, GraphInputValue> | null {
  const carried: [string, GraphInputValue][] = [];
  for (const field of fields) {
    const value = carriedValueOf(field, inputs);
    if (value !== undefined) {
      carried.push([field.key, value]);
    }
  }
  return carried.length > 0 ? Object.fromEntries(carried) : null;
}

/** 声明字段在载荷里带着的值（按入口归一的规则转回类型）；不算带着输入时是 undefined
 *  （判据见 rerunInputsOf） */
function carriedValueOf(
  field: NormalizedInputField,
  inputs: Record<string, unknown>,
): GraphInputValue | undefined {
  const raw = ownValueOf(inputs, field.key);
  if (raw === "" || raw === null || raw === undefined) {
    return undefined;
  }
  const result = normalizeGraphInputs([field], { [field.key]: raw });
  return result.ok ? result.inputs[field.key] : undefined;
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
