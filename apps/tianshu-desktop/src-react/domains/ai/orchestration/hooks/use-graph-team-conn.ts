// src-react/domains/ai/orchestration/hooks/use-graph-team-conn.ts
/**
 * 工作流团队共享的目标连接与能力门（工作流团队共享批 Task 7，裁定 P-24）：
 * - connId：发布 / 拉取 / 同步发往哪台无头端——与 uitest 用例页同一口径
 *   （uitest 的 firstTeamConnection：已配置成员身份且已连接者取首个），查询键
 *   ["server","connections"] 与主机页同一份缓存。null = 没有可用连接：动作面
 *   toast「请先连接无头服务端」、不调通道（编排口的 connId 必填）。
 * - unsupported：连接上报了能力清单且不含 graphLibrary（旧服务端）——中心列表
 *   不取（「中心有更新」未知，只判本地可判的状态），要问服务端的动作 toast
 *   「当前服务端不支持工作流团队共享」。清单为空视为未知、不拦（宁响勿哑：真发
 *   下去由服务端的 404 报错）。
 * - 入口显隐只看主机（远程主机的工作流不出入口，设计 §8）——与这里两个值无关。
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import ServerApi from "@/domains/ai/server/api/server.api";
import { firstTeamConnection } from "@/domains/ai/uitest/hooks/use-team-conn-id";

/** 团队共享能力键（连接运行时上报值——勿 import CAPABILITIES 常量做客户端判定） */
const GRAPH_LIBRARY_CAPABILITY = "graphLibrary";

export interface GraphTeamConn {
  /** 发布 / 拉取 / 同步的目标连接；null = 没有可用连接 */
  connId: string | null;
  /** 目标连接是不支持工作流团队共享的旧服务端 */
  unsupported: boolean;
  /** 连接清单还在读（首屏的一瞬）：此刻 connId 为空不算「没连接」——动作前置静默、入口禁用 */
  loading: boolean;
}

/** 能力门：上报了能力清单且不含 graphLibrary → 不支持 */
export function graphLibraryUnsupported(
  capabilities: readonly string[],
): boolean {
  return (
    capabilities.length > 0 && !capabilities.includes(GRAPH_LIBRARY_CAPABILITY)
  );
}

function teamConnOf(
  connections: Parameters<typeof firstTeamConnection>[0],
  loading: boolean,
): GraphTeamConn {
  const conn = firstTeamConnection(connections);
  return {
    connId: conn?.id ?? null,
    unsupported: conn !== null && graphLibraryUnsupported(conn.capabilities),
    loading,
  };
}

/** 工作流团队共享的目标连接与能力门；enabled 为假时不取连接清单（远程主机的列表页） */
export function useGraphTeamConn(enabled = true): GraphTeamConn {
  const connsQuery = useQuery({
    queryKey: ["server", "connections"],
    queryFn: () => ServerApi.listConnections(),
    enabled,
  });
  // 不取的查询永远 pending：loading 只在真的在读时为真
  const loading = enabled && connsQuery.isPending;
  return useMemo(
    () => teamConnOf(connsQuery.data?.connections, loading),
    [connsQuery.data, loading],
  );
}
