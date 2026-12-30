/**
 * 中心工作流库行状态接线（2026-12-30 移动端接入批）：五态判定纯函数单份
 * 在 @tianshu/core/dist/graph-team-library（桌面渲染层与移动端共用，P-46/
 * P-58 裁定随迁），本文件只做接线——无头端图行（GraphRecord 镜像三列）
 * → 状态行表 → core 判定。纯函数、不碰 React。
 */
import type { GraphRecord } from "@tianshu/protocol";
import {
  mirrorStateOfEntry,
  needsPullConfirm,
  type GraphTeamLibraryState,
  type GraphTeamStatusRow,
} from "@tianshu/core/dist/graph-team-library";

export type TeamLibraryState = GraphTeamLibraryState;

/** 无头端图行 → 状态行表（键是图 id 字符串；纯本地图不进表——不在表里即
 *  判 local/未拉取） */
export function statusIndexOf(
  graphs: readonly GraphRecord[],
): Record<string, GraphTeamStatusRow> {
  const index: Record<string, GraphTeamStatusRow> = {};
  for (const g of graphs) {
    if (g.centralId != null) {
      index[String(g.id)] = {
        centralId: g.centralId,
        centralVersion: g.centralVersion ?? null,
        lastSyncedLocalVersion: g.lastSyncedLocalVersion ?? null,
        localVersion: g.version,
      };
    }
  }
  return index;
}

/** 中心条目的镜像状态（null = 无头端没有它的镜像） */
export function entryStateOf(
  graphs: readonly GraphRecord[],
  entry: { id: string; version: number },
): TeamLibraryState | null {
  return mirrorStateOfEntry(statusIndexOf(graphs), entry);
}

/** 拉取前要不要先确认（本地有未同步改动的两种状态——再拉会丢本地改动） */
export function entryNeedsConfirm(state: TeamLibraryState | null): boolean {
  return needsPullConfirm(state);
}
