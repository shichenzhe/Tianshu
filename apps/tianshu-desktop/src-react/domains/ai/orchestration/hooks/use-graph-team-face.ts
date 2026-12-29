// src-react/domains/ai/orchestration/hooks/use-graph-team-face.ts
/**
 * 列表页的团队共享面组装（工作流团队共享批 Task 7 / 8 / 9）：把连接与能力门、镜像状态、
 * 发布流、同步流（冲突对话框 + 密钥确认）、拉取更新（确认框 + 只看结果对话框）、拉取对话框
 * 的开合、中心版本链对话框的开合拼成页面直接消费的一个对象。
 * - 远程主机（设计 §8）：table 为 undefined——表格不出标记与行菜单，连接清单 /
 *   状态 / 中心列表都不取；拉取入口的开关也是关着的。
 * - 表格的入口（GraphTableTeamProps）：onPublish（发布流）、onSync（同步流）、
 *   onPullUpdate（拉取更新）、onCentralVersions（中心版本链对话框，Task 9）都已接线；
 *   镜像状态在不在手（mirrorStatusKnown，裁定 P-59）与在途的拉取更新是哪一行也交给表格。
 * - 拉取入口 openPull：没连接 / 旧服务端在按钮处 toast（lib/graph-team-messages），
 *   有连接才开框；连接掉线（清单读完且没有连接）时 pullOpen 复位——页面那一拍按闸卸掉
 *   对话框、不经 closePull，不复位的话连接回来会不请自来地重新弹出。镜像状态行表、它在不在
 *   手、重取入口经页面交给拉取对话框（对话框不另起查询、不读缓存）：不可用时 fail-closed。
 * - 中心版本链 open（Task 9，裁定 P-54）：centralId 取镜像状态行——不是镜像行就什么都
 *   不做（纯本地行的菜单里本来没有这一项）；连接前置同其它团队动作（没连接 / 旧服务端
 *   toast，清单还在读时静默）；开框请求带着那一行的「⋯」触发器作关框后的焦点去向。
 * - conflictPullUpdate：冲突对话框的「确认拉取更新」——框内已二次确认，关掉冲突框直接
 *   走拉取更新（焦点去向沿用冲突框记下的「⋯」触发器）；主进程覆盖闸点名时由拉取更新的
 *   数据面开确认框（裁定 P-62 的第三条路）。
 * - 文案函数只有一个源：页面给的 options.t 用于拉取入口与中心版本链的前置；发布 / 同步 /
 *   拉取更新 / 拉取对话框各数据面自己 useTranslation(["chat"])——同一个 i18n 实例、
 *   同一份资源，不是第二套翻译。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import type { GraphRecord } from "../api/orchestration.api";
import type { GraphTeamStatusResult } from "../api/graph-team-library.api";
import type {
  GraphRowMenuOpenOptions,
  GraphTableTeamProps,
} from "../components/graph-table";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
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

/** 中心版本链对话框的一次开框请求：哪张图、它关联的中心条目、发往哪台无头端、关框后
 *  焦点还给谁（components/graph-central-versions-dialog 的数据入参） */
export interface GraphCentralVersionsTarget {
  graph: GraphRecord;
  centralId: string;
  connId: string;
  returnFocusTo?: ReturnFocusTarget;
}

export interface GraphTeamCentralVersions {
  /** 非空 = 对话框开着（页面据此挂对话框） */
  target: GraphCentralVersionsTarget | null;
  /** 行菜单「中心版本历史」 */
  open: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) => void;
  /** 对话框关框 */
  close: () => void;
}

export interface GraphTeamFace {
  /** 目标连接与能力门（loading：连接清单还在读——入口禁用、前置静默） */
  conn: GraphTeamConn;
  /** 某一行的镜像状态行（不是本人的 / 不存在的图、或状态未到位时 undefined）——
   *  中心版本链对话框从这里取 centralId，不必再接线 */
  statusOf: GraphTeamStates["statusOf"];
  /** 镜像状态行表原样——页面把它经 prop 交给「从团队拉取」对话框：按 centralId 找镜像行，
   *  本地有未同步改动的先确认（裁定 P-58）。对话框不另起查询、不读缓存 */
  mirrorStatus: GraphTeamStatusResult | undefined;
  /** 镜像状态行表在不在手（裁定 P-59）：页面经 prop 交给拉取对话框 fail-closed、交给表格
   *  禁用「发布到团队」 */
  mirrorStatusKnown: boolean;
  /** 重取镜像状态（拉取对话框里的「重试」经 prop 调它） */
  refetchMirrorStatus: () => void;
  /** 给表格的团队共享面；远程主机为 undefined */
  table: GraphTableTeamProps | undefined;
  publish: GraphTeamPublish;
  /** 同步流（行菜单「同步到团队」+ 冲突对话框 + 密钥确认） */
  sync: GraphTeamSync;
  /** 拉取更新（行菜单确认框 + 只看结果对话框） */
  pullUpdate: GraphTeamPullUpdate;
  /** 冲突对话框「确认拉取更新」：关掉冲突框，直接走拉取更新 */
  conflictPullUpdate: () => void;
  /** 中心版本链对话框（行菜单「中心版本历史」） */
  centralVersions: GraphTeamCentralVersions;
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

/** 发布流、同步流、拉取更新、中心版本链四个数据面 */
type TeamFlows = Pick<
  GraphTeamFace,
  "publish" | "sync" | "pullUpdate" | "centralVersions"
>;

/** 四个流 + 表格入口 */
type TeamActions = Pick<
  GraphTeamFace,
  | "table"
  | "publish"
  | "sync"
  | "pullUpdate"
  | "conflictPullUpdate"
  | "centralVersions"
>;

/** 表格入口的各处理函数（teamTableOf 把它们拼成 GraphTableTeamProps） */
interface TeamRowHandlers {
  stateOf: GraphTableTeamProps["stateOf"];
  loading: boolean;
  mirrorStatusKnown: boolean;
  /** 在途的拉取更新是哪一张图（那一行的「⋯」转圈） */
  pullingGraphId: number | null;
  publish: GraphTeamPublish["publish"];
  sync: GraphTeamSync["sync"];
  /** 行菜单「拉取更新」 */
  pullUpdate: GraphTeamPullUpdate["request"];
  /** 行菜单「中心版本历史」 */
  centralVersions: GraphTeamCentralVersions["open"];
}

/** 团队共享面：远程主机整面不取；本地主机组装表格入口、四个流与两个开合 */
export function useGraphTeamFace(options: GraphTeamFaceOptions): GraphTeamFace {
  const library = useTeamLibrary(options);
  const actions = useTeamActions(library, options.t);
  const pull = usePullDialog(library.conn, options.t);
  return {
    conn: library.conn,
    statusOf: library.statusOf,
    mirrorStatus: library.mirrorStatus,
    mirrorStatusKnown: library.mirrorStatusKnown,
    refetchMirrorStatus: library.refetchMirrorStatus,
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

/** 发布流、同步流、拉取更新、中心版本链四个数据面 + 表格入口 + 冲突框的「确认拉取更新」 */
function useTeamActions(library: TeamLibrary, t: TFunction): TeamActions {
  const { conn } = library;
  const publish = useGraphTeamPublish(conn);
  const sync = useGraphTeamSync(conn);
  const pullUpdate = useGraphTeamPullUpdate(conn, library.statusOf);
  const centralVersions = useCentralVersionsDialog(library, t);
  const flows: TeamFlows = { publish, sync, pullUpdate, centralVersions };
  const table = useTeamTable(
    library.enabled,
    teamRowHandlers(library, flows, pullUpdate.pullingGraphId),
  );
  const conflictPullUpdate = useConflictPullUpdate(sync, pullUpdate.pullUpdate);
  return { table, ...flows, conflictPullUpdate };
}

/** 表格入口的各处理函数：行状态 / 连接加载态 / 镜像状态在不在手来自数据面，四个动作来自
 *  四个流，在途的拉取更新是哪一行来自拉取更新 */
function teamRowHandlers(
  library: TeamLibrary,
  flows: TeamFlows,
  pullingGraphId: number | null,
): TeamRowHandlers {
  return {
    stateOf: library.stateOf,
    loading: library.conn.loading,
    mirrorStatusKnown: library.mirrorStatusKnown,
    pullingGraphId,
    publish: flows.publish.publish,
    sync: flows.sync.sync,
    pullUpdate: flows.pullUpdate.request,
    centralVersions: flows.centralVersions.open,
  };
}

/** 表格的入口：远程主机 undefined；本地主机按各处理函数拼（任一变了就重拼） */
function useTeamTable(
  enabled: boolean,
  handlers: TeamRowHandlers,
): GraphTableTeamProps | undefined {
  return useMemo(
    () => (enabled ? teamTableOf(handlers) : undefined),
    [
      enabled,
      handlers.stateOf,
      handlers.loading,
      handlers.mirrorStatusKnown,
      handlers.pullingGraphId,
      handlers.publish,
      handlers.sync,
      handlers.pullUpdate,
      handlers.centralVersions,
    ],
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

/** 「中心版本历史」的开框请求：centralId 取镜像状态行——不是镜像行回 null（纯本地行的
 *  菜单里本来没有这一项）；连接前置同其它团队动作（没连接 / 旧服务端 toast，清单还在读时
 *  静默）→ null；带着那一行的「⋯」触发器作关框后的焦点去向 */
function centralVersionsTarget(
  library: TeamLibrary,
  t: TFunction,
  graph: GraphRecord,
  options?: GraphRowMenuOpenOptions,
): GraphCentralVersionsTarget | null {
  const centralId = library.statusOf(graph.id)?.centralId ?? null;
  if (centralId === null) {
    return null;
  }
  const connId = teamConnIdOrToast(library.conn, t);
  return connId === null
    ? null
    : { graph, centralId, connId, returnFocusTo: options?.returnFocusTo };
}

/** 中心版本链对话框的开合：open 记下开框请求，close 清掉 */
function useCentralVersionsDialog(
  library: TeamLibrary,
  t: TFunction,
): GraphTeamCentralVersions {
  const [target, setTarget] = useState<GraphCentralVersionsTarget | null>(null);
  const open = useCallback(
    (graph: GraphRecord, options?: GraphRowMenuOpenOptions) => {
      const next = centralVersionsTarget(library, t, graph, options);
      if (next !== null) {
        setTarget(next);
      }
    },
    [library.statusOf, library.conn, t],
  );
  const close = useCallback(() => setTarget(null), []);
  return { target, open, close };
}

/** 「从团队拉取」对话框的开合：没连接 / 旧服务端在按钮处 toast，有连接才开框。连接清单读完
 *  且没有连接 → 复位：页面在 connId 变 null 那一拍按闸卸掉对话框、不经 closePull，不复位的话
 *  连接回来会不请自来地重新弹出 */
function usePullDialog(
  conn: GraphTeamConn,
  t: TFunction,
): Pick<GraphTeamFace, "pullOpen" | "openPull" | "closePull"> {
  const [pullOpen, setPullOpen] = useState(false);
  const loading = conn.loading;
  const connId = conn.connId;
  useEffect(() => {
    if (!loading && connId === null) {
      setPullOpen(false);
    }
  }, [loading, connId]);
  const openPull = useCallback(() => {
    if (teamConnIdOrToast(conn, t) !== null) {
      setPullOpen(true);
    }
  }, [conn, t]);
  const closePull = useCallback(() => setPullOpen(false), []);
  return { pullOpen, openPull, closePull };
}

/** 表格的入口对象：行状态 + 镜像状态在不在手 + 在途的拉取更新 + 「发布到团队」「同步到团队」
 *  「拉取更新」「中心版本历史」（都带关框后的焦点去向）；「拉取更新」按行状态决定确认句
 *  （两边都改带丢改动的警告）；连接清单还在读时触发器禁用 */
function teamTableOf(input: TeamRowHandlers): GraphTableTeamProps {
  return {
    stateOf: input.stateOf,
    loading: input.loading,
    mirrorStatusKnown: input.mirrorStatusKnown,
    pullingGraphId: input.pullingGraphId,
    onPublish: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      void input.publish(graph, options),
    onSync: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      void input.sync(graph, options),
    onPullUpdate: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      input.pullUpdate(graph, input.stateOf(graph.id), options),
    onCentralVersions: input.centralVersions,
  };
}
