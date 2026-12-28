// src-react/domains/ai/orchestration/lib/graph-central-version-view.ts
/**
 * 中心版本链的展示纯函数（工作流团队共享 Task 9，设计 §5.2 / §7.2；裁定 P-54 / P-55 /
 * P-56）：查询键、降序、对照基准的缺省与决议、两版对比。零 React 依赖，不改入参。
 * - 查询键都挂在 ["graphTeamLibrary"] 前缀下（与镜像状态 / 中心列表同族）：版本链
 *   ["graphTeamLibrary","centralVersions",connId,centralId]，某一版的详情再带版本号。
 * - 降序：接口约定倒序（新的在前），这里是兜底——界面按版本号从新到旧排，「当前」
 *   取最高的一版，不依赖回包次序。
 * - 缺省对照基准是当前版本（链里最高的一版）：差异读作「当前 → 选中版本」，正是回滚到
 *   这一版会改动的部分；选中的就是当前版本时基准是它的前一版（比它小的最大一版）；
 *   链里只有这一版时是它自己（没有差异）。
 * - 基准的决议：用户另选过且那一版还在链里就用另选的；另选的是「它自己」而链里后来
 *   长了别的版本（下拉里没有「它自己」这一项了）退回缺省。
 * - 两版对比在渲染层现算（中心侧只给快照、不算差异）：两份 graphJson 解析成对象且
 *   nodes / edges 都是数组才算解析得出，否则差异为 null——不把它当空图，免得显成
 *   「全部节点被删」（主进程 graph-versions 的 parseSnapshot 同款口径）。实参次序与
 *   本地版本历史一致：基准在前、选中版本在后。
 */
import type {
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from "@tianshu/protocol";
import {
  diffGraphVersions,
  type GraphVersionContent,
  type GraphVersionDiff,
} from "@tianshu/core/graph-version-diff";

/** 版本链的查询键（按连接 + 中心条目） */
export const centralVersionsKey = (connId: string, centralId: string) =>
  ["graphTeamLibrary", "centralVersions", connId, centralId] as const;

/** 某一版详情的查询键（版本链的键再带版本号） */
export const centralVersionKey = (
  connId: string,
  centralId: string,
  version: number,
) =>
  [
    "graphTeamLibrary",
    "centralVersionGet",
    connId,
    centralId,
    version,
  ] as const;

/** 版本链按版本号降序（新的在前）；不改入参 */
export function sortVersionsDesc(
  rows: readonly GraphLibraryVersionRow[],
): GraphLibraryVersionRow[] {
  return [...rows].sort((a, b) => b.version - a.version);
}

/** 缺省对照基准：选中的不是当前版本 → 当前版本（链里最高的）；选中的是当前版本 →
 *  它的前一版（比它小的最大一版）；链里只有这一版、或链是空的 → 它自己 */
export function defaultBaselineVersion(
  target: number,
  rows: readonly GraphLibraryVersionRow[],
): number {
  const versions = rows.map((row) => row.version);
  if (versions.length === 0) {
    return target;
  }
  const current = Math.max(...versions);
  if (target !== current) {
    return current;
  }
  const earlier = versions.filter((version) => version < target);
  return earlier.length === 0 ? target : Math.max(...earlier);
}

/** 基准下拉里有没有「它自己」这一项：链里只有选中那一版时才有（缺省基准就是它自己） */
export function selfBaselineOffered(
  target: number,
  rows: readonly GraphLibraryVersionRow[],
): boolean {
  return defaultBaselineVersion(target, rows) === target;
}

/** 对照基准的决议：另选的且还在链里 → 它；另选的是「它自己」而下拉里已没有这一项
 *  （链里后来长了别的版本，这一版不再是自己跟自己比）→ 缺省；没另选 / 另选的不在链里
 *  → 缺省。没有选中行（链没到位）是 undefined */
export function resolveBaselineVersion(
  picked: number | null,
  target: number | undefined,
  rows: readonly GraphLibraryVersionRow[],
): number | undefined {
  if (target === undefined) {
    return undefined;
  }
  const fallback = defaultBaselineVersion(target, rows);
  const inChain = picked !== null && rows.some((row) => row.version === picked);
  if (!inChain) {
    return fallback;
  }
  const staleSelf = picked === target && !selfBaselineOffered(target, rows);
  return staleSelf ? fallback : picked;
}

/** 快照里的图：解析成对象且 nodes / edges 都是数组才算解析得出；解析不出回 null */
function parseSnapshot(graphJson: string): GraphVersionContent["graph"] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(graphJson);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") {
    return null;
  }
  const { nodes, edges } = parsed as { nodes?: unknown; edges?: unknown };
  return Array.isArray(nodes) && Array.isArray(edges)
    ? (parsed as GraphVersionContent["graph"])
    : null;
}

/** 一版的详情 → 对比的入参（名称、描述与解析后的图）；解析不出回 null */
export function contentOf(
  detail: GraphLibraryVersionDetail,
): GraphVersionContent | null {
  const graph = parseSnapshot(detail.graphJson);
  return graph
    ? { name: detail.name, description: detail.description, graph }
    : null;
}

/** 两版对比：基准 → 选中版本（实参次序与本地版本历史一致）。任一版不在手、解析不出、
 *  或对比时抛错（数组里有非对象条目）→ null */
export function diffCentralVersions(
  baseline: GraphLibraryVersionDetail | undefined,
  target: GraphLibraryVersionDetail | undefined,
): GraphVersionDiff | null {
  if (!baseline || !target) {
    return null;
  }
  const before = contentOf(baseline);
  const after = contentOf(target);
  if (!before || !after) {
    return null;
  }
  try {
    return diffGraphVersions(before, after);
  } catch {
    return null;
  }
}
