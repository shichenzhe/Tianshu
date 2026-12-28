// src-react/domains/ai/orchestration/lib/graph-central-version-view.ts
/**
 * 中心版本链的展示纯函数（工作流团队共享 Task 9，设计 §5.2 / §7.2；裁定 P-54 / P-55）：
 * 查询键、降序、缺省对照基准、两版对比。零 React 依赖，不改入参。
 * - 查询键都挂在 ["graphTeamLibrary"] 前缀下（与镜像状态 / 中心列表同族）：版本链
 *   ["graphTeamLibrary","centralVersions",connId,centralId]，某一版的详情再带版本号。
 * - 降序：接口约定倒序（新的在前），这里是兜底——界面按版本号从新到旧排，「当前」
 *   取最高的一版，不依赖回包次序。
 * - 缺省对照基准是选中版本的后一版（比它大的最小一版）：差异读作「基准 → 选中版本」，
 *   正是回滚到这一版会改动的部分；当前版本没有后一版，基准回落到它自己（没有差异）。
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

/** 缺省对照基准：选中版本的后一版（比它大的最小一版）；没有后一版——当前版本，或它
 *  不在链里——是它自己 */
export function defaultBaselineVersion(
  target: number,
  rows: readonly GraphLibraryVersionRow[],
): number {
  const later = rows
    .map((row) => row.version)
    .filter((version) => version > target);
  return later.length === 0 ? target : Math.min(...later);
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
