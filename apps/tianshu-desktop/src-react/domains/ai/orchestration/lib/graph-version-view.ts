// src-react/domains/ai/orchestration/lib/graph-version-view.ts
/**
 * 工作流版本历史的展示纯函数（2026-12-27，方案 A：完整快照表）：查询键、来源与
 * 摘要一句话、差异里值的截断、输入变量的变化、恢复失败的文案与善后。零 React
 * 依赖，不改入参；文案键单份在 chat:orchestration.versions.*（界面在任务 6–8 接）。
 * - 摘要一句话：core 的 summarizeGraphVersionDiff 回结构化计数、不回句子——句子在
 *   渲染层这里拼，次序与分隔符照 uitest 的 lib/version-diff-view.ts。
 * - 带 {{n}} 的键不走 i18next 的复数形式（两份语言文件的键集合必须相同）。
 */
import type { TFunction } from "i18next";
import { canonicalJsonValue } from "@tianshu/core/graph-version-diff";
import {
  mapIpcError,
  unwrapIpcError,
} from "@/domains/ai/chat/lib/error-message";
import type {
  GraphVersionSource,
  GraphVersionSummary,
} from "../api/orchestration.api";

/** 版本列表的查询键——挂在 ["orchestration"] 前缀下：图变更的失效会带着刷新 */
export const graphVersionsKey = (graphId: number): readonly unknown[] => [
  "orchestration",
  "versions",
  graphId,
];

/** 某一版详情的查询键（versionId 是版本行的 id） */
export const graphVersionKey = (
  graphId: number,
  versionId: number,
): readonly unknown[] => ["orchestration", "version", graphId, versionId];

/** 版本历史一组文案 key 的前缀 */
const VERSIONS_KEY = "chat:orchestration.versions";

/** 摘要一组的文案 key */
const SUMMARY_KEY = `${VERSIONS_KEY}.summary`;

/** 来源 → 文案 key（chat:orchestration.versions.source.<source>） */
export function versionSourceKey(source: GraphVersionSource): string {
  return `${VERSIONS_KEY}.source.${source}`;
}

/** 六类增删改的文案 key 与计数，按句子里的次序：节点三类 → 连线三类 */
function countedParts(t: TFunction, summary: GraphVersionSummary): string[] {
  const counts: readonly (readonly [string, number])[] = [
    ["nodesAdded", summary.nodesAdded],
    ["nodesRemoved", summary.nodesRemoved],
    ["nodesChanged", summary.nodesChanged],
    ["edgesAdded", summary.edgesAdded],
    ["edgesRemoved", summary.edgesRemoved],
    ["edgesChanged", summary.edgesChanged],
  ];
  return counts.flatMap(([key, count]) =>
    count > 0 ? [t(`${SUMMARY_KEY}.${key}`, { n: count })] : [],
  );
}

/** 图信息那一段：摘要只带「变没变」（graphChanged 是布尔），fields 位置出的是这一类
 *  的名字——变了哪个字段在详情的差异里看 */
function graphPart(t: TFunction): string {
  return t(`${SUMMARY_KEY}.graph`, {
    fields: t(`${VERSIONS_KEY}.diff.graphTitle`),
  });
}

/** 相对上一版的变化摘要（一句话）：节点三类 → 连线三类 → 图信息，只出非零的；
 *  各段用 summary.sep 连；一段都没有出「没有变化」 */
export function describeVersionSummary(
  t: TFunction,
  summary: GraphVersionSummary,
): string {
  const parts = countedParts(t, summary);
  if (summary.graphChanged) {
    parts.push(graphPart(t));
  }
  return parts.length === 0
    ? t(`${SUMMARY_KEY}.none`)
    : parts.join(t(`${SUMMARY_KEY}.sep`));
}

/** 空值的占位（与 uitest 版本差异的显示值同一记号） */
const PLACEHOLDER = "—";

/** 差异里长值的显示上限（字符）：照失败详情截断的做法留首尾各半，取适合差异行阅读的长度 */
const DEFAULT_CLIP_MAX = 80;

/** 高代理：代理对（emoji、CJK 扩展区这类四字节字符在 UTF-16 里拆成的两个码元）的前一个 */
const isHighSurrogate = (unit: number): boolean =>
  unit >= 0xd800 && unit <= 0xdbff;
/** 低代理：代理对的后一个码元 */
const isLowSurrogate = (unit: number): boolean =>
  unit >= 0xdc00 && unit <= 0xdfff;

/** 头部留 head 个码元：切点落在一个高代理之后（把代理对切成了两半）就退一个码元 */
function clipHead(text: string, head: number): string {
  const cut = isHighSurrogate(text.charCodeAt(head - 1)) ? head - 1 : head;
  return text.slice(0, cut);
}

/** 尾部留最后 tail 个码元：起点落在一个低代理上（另一半在前头）就进一个码元 */
function clipTail(text: string, tail: number): string {
  const start = text.length - tail;
  return text.slice(isLowSurrogate(text.charCodeAt(start)) ? start + 1 : start);
}

/** 差异里一个值的显示文本：单行 JSON；超过 max 个字符留首尾（各半）、中间用省略号，
 *  切点不落在代理对中间（不切出半个 emoji）；没有内容的值（undefined / null / 空串）
 *  显示「—」——描述从 null 变成有字时，改前那一头是「—」而不是 null */
export function clipDiffValue(value: unknown, max = DEFAULT_CLIP_MAX): string {
  if (value === undefined || value === null || value === "") {
    return PLACEHOLDER;
  }
  const text = JSON.stringify(value) ?? PLACEHOLDER;
  if (text.length <= max) {
    return text;
  }
  const head = clipHead(text, Math.ceil(max / 2));
  return `${head}…${clipTail(text, Math.floor(max / 2))}`;
}

type Values = Record<string, unknown>;

/** inputSchema 的取值表：不是普通对象（缺、null、数组、标量）当 {} */
function schemaOf(value: unknown): Values {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Values)
    : {};
}

/** 输入变量的变化：新增 / 删除 / 改动各是哪些键——规范形比，与 core 的差异同口径
 *  （键序、空白不算；缺 required 与 required: true 算改）。新增与改动照 next 的
 *  键序，删除照 prev 的键序；只认自有键 */
export function describeInputSchemaChange(
  prev: unknown,
  next: unknown,
): { added: string[]; removed: string[]; changed: string[] } {
  const before = schemaOf(prev);
  const after = schemaOf(next);
  const same = (key: string) =>
    canonicalJsonValue(before[key]) === canonicalJsonValue(after[key]);
  return {
    added: Object.keys(after).filter((key) => !Object.hasOwn(before, key)),
    removed: Object.keys(before).filter((key) => !Object.hasOwn(after, key)),
    changed: Object.keys(after).filter(
      (key) => Object.hasOwn(before, key) && !same(key),
    ),
  };
}

/** 恢复失败的四种：冲突 / 快照过不了校验 / 版本已不在 / 其余 */
type RestoreFailure = "conflict" | "invalid" | "gone" | "other";

/** 主进程抛的三种业务串：VERSION_CONFLICT 与 GRAPH_VERSION_NOT_FOUND 去壳后整串相等；
 *  GRAPH_VERSION_INVALID:<错误码清单> 只认前缀——清单不进文案 */
function restoreFailure(e: unknown): RestoreFailure {
  const message = unwrapIpcError(e);
  if (message === "VERSION_CONFLICT") {
    return "conflict";
  }
  if (message === "GRAPH_VERSION_NOT_FOUND") {
    return "gone";
  }
  if (message.startsWith("GRAPH_VERSION_INVALID:")) {
    return "invalid";
  }
  return "other";
}

/** 恢复失败的文案：冲突一句专用的（保存冲突那句的结尾是「再次保存」，恢复撞上冲突后
 *  要做的是重新选择再恢复）；快照过不了校验、版本已不在各一句；其余交 mapIpcError
 *  （归属失败的原样透传，业务码照 chat:errors） */
export function mapRestoreError(e: unknown, t: TFunction): string {
  switch (restoreFailure(e)) {
    case "conflict":
      return t(`${VERSIONS_KEY}.restoreConflict`);
    case "invalid":
      return t(`${VERSIONS_KEY}.restoreInvalid`);
    case "gone":
      return t(`${VERSIONS_KEY}.versionGone`);
    default:
      return mapIpcError(e);
  }
}

/** 恢复失败之后要不要让图与版本的查询失效：冲突（工作流在别处改过，要重新加载最新
 *  版本）与版本已不在（列表已变）要；校验不通过与其余错误不动界面 */
export function shouldRefreshAfterRestoreError(e: unknown): boolean {
  const failure = restoreFailure(e);
  return failure === "conflict" || failure === "gone";
}
