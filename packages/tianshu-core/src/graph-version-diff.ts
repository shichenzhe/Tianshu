/**
 * 工作流版本历史（2026-12-27，方案 A：完整快照表）任务 2：两版的对比与摘要——
 * 列表每行与上一行比出摘要、详情带完整差异，都是读取时现算、不落库。只从
 * graph-schema 取 normalizeGraph 与类型：桌面主进程与渲染层都按子路径
 * @tianshu/core/graph-version-diff 值导入——barrel（index.ts）那一行导出
 * 目前没有消费者，留着只为与其余模块一致。
 * - 两份图先过 normalizeGraph 再比：只是补齐开始节点 / END 连线前后的两版
 *   没有差异；值一律按 JSON 规范形比（canonicalJsonValue），键序与空白不算。
 * - 图级比名称、描述（null 与空串等价）、输入变量、END 节点位置，次序固定。
 * - 节点以 id 认（改了 id 算删一个加一个），逐个顶层字段比，字段名原样给出。
 * - 连线以起点、终点、分支端口三者一对一配对；没配上的里同一对起终点的
 *   一删一加配成一条 changed（条件变化），其余照旧是新增 / 删除。
 * - 条目次序：新增与修改照这一版的次序，删除跟在后面、照上一版的次序。
 * - 调用方保证两份图的 nodes / edges 是数组（解析不出的版本不进来比）。
 */
import {
  type GraphEdge,
  type GraphJson,
  type GraphNode,
  normalizeGraph,
} from "./graph-schema";

export interface FieldChange {
  /** 字段名，原样（prompt、modelId、position、name、inputSchema…） */
  field: string;
  before: unknown;
  after: unknown;
}
export type NodeDiffEntry =
  | { op: "added"; after: GraphNode }
  | { op: "removed"; before: GraphNode }
  | { op: "changed"; id: string; name: string; fields: FieldChange[] };
export type EdgeDiffEntry = {
  op: "added" | "removed" | "changed";
  from: string;
  to: string;
  before?: GraphEdge;
  after?: GraphEdge;
};
export interface GraphVersionDiff {
  /** 图级的顶层字段：name / description / inputSchema / endPosition */
  graph: FieldChange[];
  nodes: NodeDiffEntry[];
  edges: EdgeDiffEntry[];
}
export interface GraphVersionSummary {
  nodesAdded: number;
  nodesRemoved: number;
  nodesChanged: number;
  edgesAdded: number;
  edgesRemoved: number;
  edgesChanged: number;
  graphChanged: boolean;
}
/** 一版的内容（版本行的名称、描述与解析后的图） */
export interface GraphVersionContent {
  name: string;
  description: string | null;
  graph: GraphJson;
}

/** 字段的取值表（字段名在运行时给） */
type Values = Record<string, unknown>;
/** 连线表（归一后的图里的 edges 直接传进来） */
type EdgeList = readonly GraphEdge[];
/** 连线一对一配对后两侧没配上的，各照原次序 */
interface UnpairedEdges {
  removed: EdgeList;
  added: EdgeList;
}
/** 「没变」的判定：按字段名分流 */
type Same = (field: string, before: unknown, after: unknown) => boolean;

/** JSON.stringify 的 replacer：对象的键按字典序重排（数组不动、保序） */
function sortedKeys(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return value;
  const source = value as Values;
  return Object.fromEntries(
    Object.keys(source)
      .sort()
      .map((key) => [key, source[key]]),
  );
}

/** 值的 JSON 规范形：键按字典序、无空白、丢 undefined（比较用，不出界面）。
 *  顶层的 undefined 没有 JSON 形态，给字符串 "undefined"——JSON 值的规范形里
 *  字符串带引号，不会与它相撞 */
export function canonicalJsonValue(value: unknown): string {
  return JSON.stringify(value, sortedKeys) ?? "undefined";
}

/** 按规范形相同（缺键与 undefined 等价） */
const canonicalSame: Same = (_field, before, after) =>
  canonicalJsonValue(before) === canonicalJsonValue(after);

/** 键值表里变了的字段，按 order 的次序出条目；before / after 原样给 */
function changedFields(
  before: Values,
  after: Values,
  order: readonly string[],
  same: Same,
): FieldChange[] {
  return order
    .filter((field) => !same(field, before[field], after[field]))
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

/** 图级字段的条目次序：固定 name、description、inputSchema、endPosition */
const GRAPH_INFO_FIELDS = ["name", "description", "inputSchema", "endPosition"];

/** 图级字段的取值：名称、描述与图的顶层字段，都原样 */
const graphInfoValues = (content: GraphVersionContent): Values => ({
  name: content.name,
  description: content.description,
  ...content.graph,
});

/** 图级字段的「没变」：name 按字符串、description 的 null 与空串等价、
 *  inputSchema / endPosition 按规范形 */
function graphInfoSame(
  field: string,
  before: unknown,
  after: unknown,
): boolean {
  if (field === "name") return before === after;
  if (field === "description") return (before ?? "") === (after ?? "");
  return canonicalSame(field, before, after);
}

function diffGraphInfo(
  before: GraphVersionContent,
  after: GraphVersionContent,
): FieldChange[] {
  return changedFields(
    graphInfoValues(before),
    graphInfoValues(after),
    GRAPH_INFO_FIELDS,
    graphInfoSame,
  );
}

/** 节点当键值表读（GraphNode 的类型面没有索引签名） */
const fieldsOf = (node: GraphNode): Values => node as Values;

/** 节点字段的条目次序：这一版的键序在前，只留在上一版里的键跟在后面 */
function fieldOrder(before: GraphNode, after: GraphNode): string[] {
  const afterKeys = new Set(Object.keys(after));
  return [
    ...Object.keys(after),
    ...Object.keys(before).filter((key) => !afterKeys.has(key)),
  ];
}

/** 节点的 changed 条目：字段都没变就没有条目；name 取这一版的节点名 */
function nodeChange(before: GraphNode, after: GraphNode): NodeDiffEntry[] {
  const fields = changedFields(
    fieldsOf(before),
    fieldsOf(after),
    fieldOrder(before, after),
    canonicalSame,
  );
  return fields.length === 0
    ? []
    : [{ op: "changed", id: after.id, name: after.name, fields }];
}

const removedNode = (before: GraphNode): NodeDiffEntry => ({
  op: "removed",
  before,
});

/** 节点以 id 认：这一版照次序走（在上一版里的比字段、不在的是新增），
 *  删除跟在后面、照上一版的次序 */
function diffNodes(
  before: readonly GraphNode[],
  after: readonly GraphNode[],
): NodeDiffEntry[] {
  const byId = new Map(before.map((node) => [node.id, node] as const));
  const afterIds = new Set(after.map((node) => node.id));
  const entries: NodeDiffEntry[] = [];
  for (const node of after) {
    const prev = byId.get(node.id);
    if (prev === undefined) entries.push({ op: "added", after: node });
    else entries.push(...nodeChange(prev, node));
  }
  return [
    ...entries,
    ...before.filter((node) => !afterIds.has(node.id)).map(removedNode),
  ];
}

/** 连线的配对键：起点、终点、分支端口（没有条件就是空）——键相同的连线内容相同 */
const edgeKey = (edge: GraphEdge): string =>
  JSON.stringify([edge.from, edge.to, edge.condition?.value ?? ""]);

/** 同一个配对键的连线在表里的下标，照出现次序 */
function edgeIndexes(edges: EdgeList): Map<string, number[]> {
  const buckets = new Map<string, number[]>();
  edges.forEach((edge, index) => {
    const queue = buckets.get(edgeKey(edge)) ?? [];
    queue.push(index);
    buckets.set(edgeKey(edge), queue);
  });
  return buckets;
}

/** 按配对键一对一配对（同一个键重复出现就按次序配）：没配上的两侧各一组 */
function unpairedEdges(before: EdgeList, after: EdgeList): UnpairedEdges {
  const pool = edgeIndexes(before);
  const matched = new Set<number>();
  const added: GraphEdge[] = [];
  for (const edge of after) {
    const index = pool.get(edgeKey(edge))?.shift();
    if (index === undefined) added.push(edge);
    else matched.add(index);
  }
  return {
    removed: before.filter((_edge, i) => !matched.has(i)),
    added,
  };
}

const sameEndpoints = (a: GraphEdge, b: GraphEdge): boolean =>
  a.from === b.from && a.to === b.to;

/** 连线条目：新增只带 after、删除只带 before；changed 两头都带——before 是
 *  被删的那条、after 是新加的那条 */
const addedEdge = (after: GraphEdge): EdgeDiffEntry => ({
  op: "added",
  from: after.from,
  to: after.to,
  after,
});
const removedEdge = (before: GraphEdge): EdgeDiffEntry => ({
  op: "removed",
  from: before.from,
  to: before.to,
  before,
});
const changedEdge = (before: GraphEdge, after: GraphEdge): EdgeDiffEntry => ({
  op: "changed",
  from: after.from,
  to: after.to,
  before,
  after,
});

/** 连线的比对：先按配对键一对一配对；没配上的里同一对起终点的一删一加配成
 *  changed，配不上的照旧是新增 / 删除。新增与修改照这一版的次序，删除跟在
 *  后面、照上一版的次序 */
function diffEdges(before: EdgeList, after: EdgeList): EdgeDiffEntry[] {
  const { removed, added } = unpairedEdges(before, after);
  const open = removed.slice();
  const entries: EdgeDiffEntry[] = [];
  for (const edge of added) {
    const index = open.findIndex((waiting) => sameEndpoints(waiting, edge));
    if (index < 0) entries.push(addedEdge(edge));
    else entries.push(changedEdge(open.splice(index, 1)[0], edge));
  }
  return [...entries, ...open.map(removedEdge)];
}

/** 两份图先过 normalizeGraph（补开始节点、叶子连 END）再比 */
const normalized = (content: GraphVersionContent): GraphVersionContent => ({
  ...content,
  graph: normalizeGraph(content.graph),
});

/** prev 为空（第 1 版）返回 null。两份图先过 normalizeGraph 再比 */
export function diffGraphVersions(
  prev: GraphVersionContent | null,
  next: GraphVersionContent,
): GraphVersionDiff | null {
  if (prev === null) return null;
  const before = normalized(prev);
  const after = normalized(next);
  return {
    graph: diffGraphInfo(before, after),
    nodes: diffNodes(before.graph.nodes, after.graph.nodes),
    edges: diffEdges(before.graph.edges, after.graph.edges),
  };
}

export function summarizeGraphVersionDiff(
  diff: GraphVersionDiff,
): GraphVersionSummary {
  const count = (entries: ReadonlyArray<{ op: string }>, op: string): number =>
    entries.filter((entry) => entry.op === op).length;
  return {
    nodesAdded: count(diff.nodes, "added"),
    nodesRemoved: count(diff.nodes, "removed"),
    nodesChanged: count(diff.nodes, "changed"),
    edgesAdded: count(diff.edges, "added"),
    edgesRemoved: count(diff.edges, "removed"),
    edgesChanged: count(diff.edges, "changed"),
    graphChanged: diff.graph.length > 0,
  };
}
