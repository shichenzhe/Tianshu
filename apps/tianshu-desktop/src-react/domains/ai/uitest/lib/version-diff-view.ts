// src-react/domains/ai/uitest/lib/version-diff-view.ts
/**
 * 版本历史的展示小工具（DR 批3 Task 12；规格 DR47、DR63，裁定 B3-4）：core 的
 * summarizeVersionDiff 回结构化计数、不回句子（core 零依赖、没有 i18n）——
 * 变化摘要的句子在渲染层这里拼，成品文案由调用方经 t() 取
 * （uitest:detail.versions.summary.*）。
 * - describeVersionSummary：步骤三类按 新增、删除、修改 的次序，只出非零的；元信息
 *   「改了{{字段名}}」、配置「配置 {{键}}」跟在后面；各段之间用 summary.sep、字段名
 *   与键之间用 summary.listSep 连（分隔符随语言走——zh 是「，」「、」，en 是 ", "）；
 *   一段都没有出「没有变化」。记了一版但摘要全零是会出现的：版本行按原文比、差异
 *   按语义比——只把标签换了顺序的保存就是一行全零摘要。
 * - versionSourceKey / metaFieldLabelKey：文案 key 的拼接单份——列表的来源徽标、
 *   「信息变化」的字段名与摘要共用，别各写各的。
 * - metaFieldValue / configKeyValue：「信息变化」里某个变了字段在某一版的显示值
 *   （core 的差异只给字段名 / 键名，值从这里取）。
 * 带 {{n}} 的三条不走 i18next 的复数形式（键集合测试要求两份语言文件的键相同，
 * 不能用 _one / _other 后缀键）。零 React 依赖；不改入参。
 */
import type { TFunction } from "i18next";
import type {
  CaseVersionContent,
  CaseVersionSummary,
  VersionMetaField,
} from "@tianshu/core/uitest/version-diff";
import type { UitestCaseVersionSource } from "../api/uitest.api";
import { parseCaseTags } from "./display";

/** 摘要一组的文案 key 前缀 */
const SUMMARY_KEY = "uitest:detail.versions.summary";

/** 来源 → 文案 key（uitest:versionSource.*） */
export function versionSourceKey(source: UitestCaseVersionSource): string {
  return `uitest:versionSource.${source}`;
}

/** 元信息字段 → 文案 key（uitest:detail.versions.field.*） */
export function metaFieldLabelKey(field: VersionMetaField): string {
  return `uitest:detail.versions.field.${field}`;
}

/** 一类步骤变化的那一段；计数为 0 不出 */
function stepPart(t: TFunction, key: string, count: number): string | null {
  return count > 0 ? t(`${SUMMARY_KEY}.${key}`, { n: count }) : null;
}

/** 相对上一版的变化摘要（一句话）：core 的结构化计数翻成成品文案 */
export function describeVersionSummary(
  t: TFunction,
  summary: CaseVersionSummary,
): string {
  const parts = [
    stepPart(t, "added", summary.stepsAdded),
    stepPart(t, "removed", summary.stepsRemoved),
    stepPart(t, "changed", summary.stepsChanged),
  ].filter((part): part is string => part !== null);
  const listSep = t(`${SUMMARY_KEY}.listSep`);
  if (summary.meta.length > 0) {
    const fields = summary.meta
      .map((field) => t(metaFieldLabelKey(field)))
      .join(listSep);
    parts.push(t(`${SUMMARY_KEY}.meta`, { fields }));
  }
  if (summary.configKeys.length > 0) {
    parts.push(
      t(`${SUMMARY_KEY}.config`, { keys: summary.configKeys.join(listSep) }),
    );
  }
  return parts.length === 0
    ? t(`${SUMMARY_KEY}.none`)
    : parts.join(t(`${SUMMARY_KEY}.sep`));
}

/** 空值的占位（与 formatDuration 的缺省同一记号） */
const PLACEHOLDER = "—";

/** 元信息字段在某一版里的显示值（「信息变化」的「旧 / 新」）：空值显示「—」；
 *  标签按 parseCaseTags 解析出的数组、逗号连接 */
export function metaFieldValue(
  field: VersionMetaField,
  content: CaseVersionContent,
): string {
  switch (field) {
    case "name":
      return content.name || PLACEHOLDER;
    case "baseUrl":
      return content.baseUrl || PLACEHOLDER;
    case "description":
      return content.description || PLACEHOLDER;
    case "tags": {
      const tags = parseCaseTags(content.tagsJson);
      return tags.length > 0 ? tags.join(", ") : PLACEHOLDER;
    }
  }
}

/** 某个配置顶层键在某一版里的 JSON 值；这一版没有这个键（或配置解析不了）显示「—」。
 *  只认自有键（终审修复波 V-04）：`in` 走原型链，键名撞上 "toString" 这类名字时
 *  没有这个键的一侧会取到原型上的函数 */
export function configKeyValue(configJson: string | null, key: string): string {
  const record = configRecord(configJson);
  return Object.hasOwn(record, key) ? JSON.stringify(record[key]) : PLACEHOLDER;
}

/** 配置 JSON → 顶层键值表；null、解析不了的、不是对象的都当 {}（core 的差异同口径） */
function configRecord(configJson: string | null): Record<string, unknown> {
  if (configJson === null) return {};
  try {
    const parsed: unknown = JSON.parse(configJson);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
