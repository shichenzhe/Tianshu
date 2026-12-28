// src-react/domains/ai/orchestration/hooks/use-graph-team-library.ts
/**
 * 工作流列表的团队共享数据面（工作流团队共享批 Task 7，裁定 P-8 / P-47）：镜像
 * 状态与中心库列表两个查询，拼成「某一行的镜像状态」。
 * - 状态查询：键固定 ["graphTeamLibrary","status"]，图 id 清单在查询函数里（一次
 *   IPC 问全部图）；键不带 id 是为了缓存不随图集合膨胀，所以图集合变了（新建 /
 *   删除 / 拉取落地）由这里的副作用重取一次——否则刚拉下来的镜像行会按「没有
 *   状态行」显示成纯本地。远程主机不取。
 * - 中心列表：键 ["graphTeamLibrary","centralList",connId]；只在有连接且服务端
 *   支持 graphLibrary 时取。它的用途是「中心当前版本」（按 centralId 对上）——
 *   列表不在手（没连接 / 旧服务端 / 读取失败）时 centralVersionNow 为 undefined，
 *   行状态永不判成「中心有更新」（libraryRowState）。不做轮询（设计 §7.4）。
 * - 写面之后的失效（发布 / 同步 / 拉取）走 invalidateGraphTeamWrites：先等图列表
 *   重取完再失效状态——状态查询按调用那一刻的 id 清单取，拉取落地会多出新行。四个写面
 *   的「结局处理 → finally 失效」收成 settleGraphTeamWrite 一个包装器。
 *   app 级的 graphs-changed 广播同样失效这两个键（lib/query-invalidate-events）。
 * - 镜像状态在不在手（裁定 P-59，mirrorStatusKnown）：零本地图 = 合法的「未镜像」；有本地图
 *   而状态查询在途 / 出错且没有数据 = 不可用——拉取对话框 fail-closed、「发布到团队」禁用；
 *   刷新失败但手里有陈旧数据算已知（陈旧的行表只可能漏判「本地有改」，主进程另有闸）。
 */
import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import type { GraphLibraryEntry } from "@tianshu/protocol";
import GraphLibraryApi, {
  GRAPH_TEAM_STATUS_KEY,
  GRAPHS_QUERY_KEY,
  GraphTeamLibraryApi,
  graphTeamCentralListKey,
  libraryRowState,
  type GraphTeamLibraryState,
  type GraphTeamStatusResult,
} from "../api/graph-team-library.api";
import { failedText } from "../lib/graph-team-messages";

export interface GraphTeamLibraryOptions {
  /** 当前列表里的全部图 id */
  graphIds: readonly number[];
  /** 本地主机才取（远程主机的工作流不出共享面） */
  enabled: boolean;
  /** 团队连接；null = 没有 */
  connId: string | null;
  /** 服务端支持 graphLibrary（旧服务端不取中心列表） */
  supported: boolean;
}

/** 按图 id 查镜像状态（两个函数都随两份查询数据变、不随渲染变） */
export interface GraphTeamStates {
  /** 镜像状态行表原样（键是 graphId 的字符串；状态未到位 / 不取时 undefined）——拉取
   *  对话框按 centralId 找镜像行、判「拉取前要不要先确认」用（api 的 mirrorStateOfEntry，
   *  裁定 P-58）：列表页把这一份经 prop 传给对话框，对话框不再起一份查询、不读缓存 */
  mirrorStatus: GraphTeamStatusResult | undefined;
  /** 镜像状态行表在不在手（裁定 P-59）：零本地图 = 合法的「未镜像」（true）；有本地图而
   *  状态查询在途 / 出错且没有数据 → false——拉取对话框 fail-closed（「拉取」禁用 + 理由 +
   *  「重试」）、行菜单「发布到团队」禁用；刷新失败但手里有陈旧数据算已知（true） */
  mirrorStatusKnown: boolean;
  /** 重取镜像状态（拉取对话框里的「重试」经 prop 调它） */
  refetchMirrorStatus: () => void;
  /** 某一行的镜像状态行（不是本人的 / 不存在的图、或状态未到位时 undefined） */
  statusOf: (graphId: number) => GraphTeamStatusResult[string] | undefined;
  /** 某一行的镜像状态（含「中心有更新」判定；中心列表不在手时只判本地可判的） */
  stateOf: (graphId: number) => GraphTeamLibraryState;
}

/** 中心库列表查询（拉取对话框与「中心当前版本」共用同一份缓存）。alwaysRefetchOnMount：
 *  拉取对话框每次开框都重取（别的成员可能刚发布 / 删了条目）——对话框按开合条件挂载 */
export function useGraphTeamCentralList(
  connId: string | null,
  enabled: boolean,
  alwaysRefetchOnMount = false,
) {
  return useQuery({
    queryKey: graphTeamCentralListKey(connId ?? ""),
    queryFn: () => GraphLibraryApi.list(connId ?? ""),
    enabled: enabled && connId !== null,
    retry: false,
    refetchOnMount: alwaysRefetchOnMount ? "always" : undefined,
  });
}

/** 图集合变了：状态查询重取（键固定、id 在查询函数里，React Query 自己不会察觉）。
 *  挂载那一次：查询还没有数据（首屏）时 invalidateQueries（refetchQueries 缺省
 *  cancelRefetch: true）只对已有数据的查询取消重取，对在途的首次取数只是复用——不重复发。
 *  缓存里有陈旧数据时就不止一次（编辑器保存 → 回列表）：挂载本身已按 refetchOnMount 发了
 *  一次，这个副作用再把它取消重发——每次挂载两次状态调用，结果一样、只是多一次 IPC */
function useRefetchStatusOnGraphsChanged(
  queryClient: QueryClient,
  active: boolean,
  idsKey: string,
): void {
  useEffect(() => {
    if (active && idsKey !== "") {
      void queryClient.invalidateQueries({ queryKey: GRAPH_TEAM_STATUS_KEY });
    }
  }, [queryClient, active, idsKey]);
}

/** 团队共享写面之后：先等图列表重取完（拉取落地会多出新行），再失效镜像状态 */
export async function invalidateGraphTeamWrites(
  queryClient: QueryClient,
): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: GRAPHS_QUERY_KEY });
  await queryClient.invalidateQueries({ queryKey: GRAPH_TEAM_STATUS_KEY });
}

/** 写面请求的收尾（发布 / 同步 / 拉取 / 拉取更新四个数据面共用）：task 发请求并做结局
 *  处理，回「有没有写过」；抛错 → toast「<动作>失败：<原因>」且算写过（抛错之前可能已经
 *  写了行——界面不信回包、只信重取）；最后写过才失效图列表与镜像状态。回「有没有写过」
 *  （阻断 / 闸命中 / 第一次撞冲突 = 没写，调用方据此不再做别的） */
export async function settleGraphTeamWrite(
  ctx: { t: TFunction; queryClient: QueryClient },
  failedKey: string,
  task: () => Promise<boolean>,
): Promise<boolean> {
  let wrote = true;
  try {
    wrote = await task();
  } catch (e) {
    toast.error(failedText(ctx.t, failedKey, e));
  } finally {
    if (wrote) {
      await invalidateGraphTeamWrites(ctx.queryClient);
    }
  }
  return wrote;
}

/** 状态行表 + 中心当前版本表 → 行表原样 + 按图 id 查询的两个函数（镜像状态在不在手、
 *  重取入口由 useGraphTeamLibrary 另补） */
function resolveStates(
  status: GraphTeamStatusResult | undefined,
  entries: readonly GraphLibraryEntry[] | undefined,
): Pick<GraphTeamStates, "mirrorStatus" | "statusOf" | "stateOf"> {
  const centralVersion = new Map(
    (entries ?? []).map((entry) => [entry.id, entry.version] as const),
  );
  const statusOf = (graphId: number) => status?.[String(graphId)];
  return {
    mirrorStatus: status,
    statusOf,
    stateOf: (graphId) => {
      const row = statusOf(graphId);
      const now = row?.centralId
        ? centralVersion.get(row.centralId)
        : undefined;
      return libraryRowState(row, now);
    },
  };
}

/** 镜像状态查询（键固定、图 id 清单在查询函数里）+ 图集合变了的重取 */
function useMirrorStatus(graphIds: readonly number[], active: boolean) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: GRAPH_TEAM_STATUS_KEY,
    queryFn: () => GraphTeamLibraryApi.status(graphIds),
    enabled: active,
  });
  useRefetchStatusOnGraphsChanged(queryClient, active, graphIds.join(","));
  return status;
}

/** 数据面：两个查询 + 行状态 + 镜像状态在不在手。本地主机的列表页用；远程主机整面不取 */
export function useGraphTeamLibrary(
  options: GraphTeamLibraryOptions,
): GraphTeamStates & {
  centralList: ReturnType<typeof useGraphTeamCentralList>;
} {
  const { graphIds, enabled, connId, supported } = options;
  const status = useMirrorStatus(graphIds, enabled && graphIds.length > 0);
  const centralList = useGraphTeamCentralList(connId, enabled && supported);
  const states = useMemo(
    () => resolveStates(status.data, centralList.data),
    [status.data, centralList.data],
  );
  const refetch = status.refetch;
  const refetchMirrorStatus = useCallback(() => {
    void refetch();
  }, [refetch]);
  return {
    ...states,
    mirrorStatusKnown: graphIds.length === 0 || status.data !== undefined,
    refetchMirrorStatus,
    centralList,
  };
}
