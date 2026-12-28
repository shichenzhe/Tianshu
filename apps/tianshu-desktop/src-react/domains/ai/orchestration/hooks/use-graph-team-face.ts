// src-react/domains/ai/orchestration/hooks/use-graph-team-face.ts
/**
 * 列表页的团队共享面组装（工作流团队共享批 Task 7）：把连接与能力门、镜像状态、
 * 发布流、拉取对话框的开合拼成页面直接消费的一个对象。
 * - 远程主机（设计 §8）：table 为 undefined——表格不出标记与行菜单，连接清单 /
 *   状态 / 中心列表都不取；拉取入口的开关也是关着的。
 * - 表格的入口（GraphTableTeamProps）：onPublish 已接线（发布流）；onSync /
 *   onPullUpdate / onCentralVersions 留给后续批次（同步流 / 中心版本链对话框），
 *   在那之前表格把对应菜单项渲染成禁用。
 * - 拉取入口 openPull：没连接 / 旧服务端在按钮处 toast（lib/graph-team-messages），
 *   有连接才开框。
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
import { useGraphTeamLibrary } from "./use-graph-team-library";
import {
  useGraphTeamPublish,
  type GraphTeamPublish,
} from "./use-graph-team-publish";

export interface GraphTeamFace {
  /** 目标连接与能力门 */
  conn: GraphTeamConn;
  /** 给表格的团队共享面；远程主机为 undefined */
  table: GraphTableTeamProps | undefined;
  publish: GraphTeamPublish;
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

/** 团队共享面：远程主机整面不取；本地主机组装表格入口、发布流与拉取开合 */
export function useGraphTeamFace(options: GraphTeamFaceOptions): GraphTeamFace {
  const { isRemote, graphIds, t } = options;
  const enabled = !isRemote;
  const conn = useGraphTeamConn(enabled);
  const library = useGraphTeamLibrary({
    graphIds,
    enabled,
    connId: conn.connId,
    supported: !conn.unsupported,
  });
  const publish = useGraphTeamPublish(conn);
  const table = useTeamTable(enabled, library.stateOf, publish.publish);
  const pull = usePullDialog(conn, t);
  return { conn, table, publish, ...pull };
}

/** 表格的入口：远程主机 undefined；本地主机 = 行状态 + 「发布到团队」 */
function useTeamTable(
  enabled: boolean,
  stateOf: GraphTableTeamProps["stateOf"],
  publish: GraphTeamPublish["publish"],
): GraphTableTeamProps | undefined {
  return useMemo(
    () => (enabled ? teamTableOf(stateOf, publish) : undefined),
    [enabled, stateOf, publish],
  );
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

/** 表格的入口对象：行状态 + 「发布到团队」（带关框后的焦点去向） */
function teamTableOf(
  stateOf: GraphTableTeamProps["stateOf"],
  publish: GraphTeamPublish["publish"],
): GraphTableTeamProps {
  return {
    stateOf,
    onPublish: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) =>
      void publish(graph, options),
  };
}
