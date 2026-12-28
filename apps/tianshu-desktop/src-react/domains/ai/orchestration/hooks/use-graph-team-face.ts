// src-react/domains/ai/orchestration/hooks/use-graph-team-face.ts
/**
 * 列表页的团队共享面组装（工作流团队共享批 Task 7 / 8）：把连接与能力门、镜像状态、
 * 发布流、同步流（冲突对话框）、拉取更新（确认框 + 只看结果对话框）、拉取对话框的开合
 * 拼成页面直接消费的一个对象。
 * - 远程主机（设计 §8）：table 为 undefined——表格不出标记与行菜单，连接清单 /
 *   状态 / 中心列表都不取；拉取入口的开关也是关着的。
 * - 表格的入口（GraphTableTeamProps）：onPublish（发布流）、onSync（同步流）、
 *   onPullUpdate（拉取更新）已接线；onCentralVersions 留给中心版本链对话框（Task 9），
 *   在那之前表格把那一项渲染成禁用。
 * - 拉取入口 openPull：没连接 / 旧服务端在按钮处 toast（lib/graph-team-messages），
 *   有连接才开框。
 * - conflictPullUpdate：冲突对话框的「确认拉取更新」——框内已二次确认，关掉冲突框直接
 *   走拉取更新（焦点去向沿用冲突框记下的「⋯」触发器）。
 * - 文案函数只有一个源：页面给的 options.t 用于拉取入口前置；发布 / 同步 / 拉取更新 /
 *   拉取对话框各数据面自己 useTranslation(["chat"])——同一个 i18n 实例、同一份资源，
 *   不是第二套翻译。
 */
import { useCallback, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import type { GraphRecord } from "../api/orchestration.api";
import type {
  GraphRowMenuOpenOptions,
  GraphTableTeamProps,
} from "../components/graph-table";
import { teamConnIdOrToast } from "../lib/graph-team-messages";
import { useGraphTeamConn, type GraphTeamConn } from "./use-graph-team-conn";
import {
  useGraphTeamLibrary,
  type GraphTeamStates,
} from "./use-graph-team-library";
import {
  useGraphTeamPublish,
  type GraphTeamPublish,
} from "./use-graph-team-publish";
import {
  useGraphTeamPullUpdate,
  type GraphTeamPullUpdate,
} from "./use-graph-team-pull-update";
import { useGraphTeamSync, type GraphTeamSync } from "./use-graph-team-sync";

export interface GraphTeamFace {
  /** 目标连接与能力门（loading：连接清单还在读——入口禁用、前置静默） */
  conn: GraphTeamConn;
  /** 某一行的镜像状态行（不是本人的 / 不存在的图、或状态未到位时 undefined）——
   *  中心版本链对话框（Task 9）从这里取 centralId，不必再接线 */
  statusOf: GraphTeamStates["statusOf"];
  /** 给表格的团队共享面；远程主机为 undefined */
  table: GraphTableTeamProps | undefined;
  publish: GraphTeamPublish;
  /** 同步流（行菜单「同步到团队」+ 冲突对话框） */
  sync: GraphTeamSync;
  /** 拉取更新（行菜单确认框 + 只看结果对话框） */
  pullUpdate: GraphTeamPullUpdate;
  /** 冲突对话框「确认拉取更新」：关掉冲突框，直接走拉取更新 */
  conflictPullUpdate: () => void;
  /** 「从团队拉取」对话框开着 */
  pullOpen: boolean;
  openPull: () => void;
  closePull: () => void;
}

export interface GraphTeamFaceOptions {
  isRemote: boolean;
  graphIds: readonly number[];
  t: TFunction;
}

/** 连接与能力门 + 两个查询 + 本地主机才出共享面的那个开关 */
type TeamLibrary = GraphTeamStates & {
  conn: GraphTeamConn;
  enabled: boolean;
};

/** 三个流 + 表格入口 */
type TeamActions = Pick<
  GraphTeamFace,
  "table" | "publish" | "sync" | "pullUpdate" | "conflictPullUpdate"
>;

/** 团队共享面：远程主机整面不取；本地主机组装表格入口、三个流与拉取开合 */
export function useGraphTeamFace(options: GraphTeamFaceOptions): GraphTeamFace {
  const library = useTeamLibrary(options);
  const actions = useTeamActions(library);
  const pull = usePullDialog(library.conn, options.t);
  return {
    conn: library.conn,
    statusOf: library.statusOf,
    ...actions,
    ...pull,
  };
}

/** 连接与能力门 + 镜像状态 / 中心列表两个查询（远程主机 enabled 为假，都不取） */
function useTeamLibrary(options: GraphTeamFaceOptions): TeamLibrary {
  const enabled = !options.isRemote;
  const conn = useGraphTeamConn(enabled);
  const library = useGraphTeamLibrary({
    graphIds: options.graphIds,
    enabled,
    connId: conn.connId,
    supported: !conn.unsupported,
  });
  return { conn, ...library, enabled };
}

/** 发布流、同步流、拉取更新三个数据面 + 表格入口 + 冲突框的「确认拉取更新」 */
function useTeamActions(library: TeamLibrary): TeamActions {
  const { conn } = library;
  const publish = useGraphTeamPublish(conn);
  const sync = useGraphTeamSync(conn);
  const pullUpdate = useGraphTeamPullUpdate(conn, library.statusOf);
  const table = useTeamTable(
    library.enabled,
    library.stateOf,
    conn.loading,
    publish.publish,
    sync.sync,
    pullUpdate.request,
  );
  const conflictPullUpdate = useConflictPullUpdate(sync, pullUpdate.pullUpdate);
  return { table, publish, sync, pullUpdate, conflictPullUpdate };
}

/** 表格的入口：远程主机 undefined；本地主机 = 行状态 + 发布 / 同步 / 拉取更新 */
function useTeamTable(
  enabled: boolean,
  stateOf: GraphTableTeamProps["stateOf"],
  loading: boolean,
  publish: GraphTeamPublish["publish"],
  sync: GraphTeamSync["sync"],
  requestPullUpdate: GraphTeamPullUpdate["request"],
): GraphTableTeamProps | undefined {
  return useMemo(
    () =>
      enabled
        ? teamTableOf(stateOf, loading, publish, sync, requestPullUpdate)
        : undefined,
    [enabled, stateOf, loading, publish, sync, requestPullUpdate],
  );
}

/** 冲突对话框「确认拉取更新」：关掉冲突框，直接走拉取更新（焦点去向沿用冲突框的） */
function useConflictPullUpdate(
  sync: GraphTeamSync,
  pullUpdate: GraphTeamPullUpdate["pullUpdate"],
): () => void {
  const { conflict, dismissConflict } = sync;
  return useCallback(() => {
    if (conflict === null) {
      return;
    }
    dismissConflict();
    void pullUpdate(conflict.graph, { returnFocusTo: conflict.returnFocusTo });
  }, [conflict, dismissConflict, pullUpdate]);
}

/** 「从团队拉取」对话框的开合：没连接 / 旧服务端在按钮处 toast，有连接才开框 */
function usePullDialog(
  conn: GraphTeamConn,
  t: TFunction,
): Pick<GraphTeamFace, "pullOpen" | "openPull" | "closePull"> {
  const [pullOpen, setPullOpen] = useState(false);
  const openPull = useCallback(() => {
    if (teamConnIdOrToast(conn, t) !== null) {
      setPullOpen(true);
    }
  }, [conn, t]);
  const closePull = useCallback(() => setPullOpen(false), []);
  return { pullOpen, openPull, closePull };
}

/** 表格的入口对象：行状态 + 「发布到团队」「同步到团队」「拉取更新」（都带关框后的焦点去向）；
 *  「拉取更新」按行状态决定确认句（两边都改带丢改动的警告）；连接清单还在读时触发器禁用 */
function teamTableOf(
  stateOf: GraphTableTeamProps["stateOf"],
  loading: boolean,
  publish: GraphTeamPublish["publish"],
  sync: GraphTeamSync["sync"],
  requestPullUpdate: GraphTeamPullUpdate["request"],
): GraphTableTeamProps {
  return {
    stateOf,
    loading,
    onPublish: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      void publish(graph, options),
    onSync: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      void sync(graph, options),
    onPullUpdate: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      requestPullUpdate(graph, stateOf(graph.id), options),
  };
}
