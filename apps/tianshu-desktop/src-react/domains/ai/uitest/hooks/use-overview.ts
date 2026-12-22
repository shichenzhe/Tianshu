// src-react/domains/ai/uitest/hooks/use-overview.ts
/**
 * 概览页的取数与时间范围（DR 批4 Task 7；规格 DR48、DR78；裁定 B4-11、B4-17、B4-21）。
 * - 时间范围在地址上（B4-11）：?days=30；近 7 天不写参数（lib/overview-view 的
 *   parseOverviewDays / toOverviewSearch 互逆，不认识的值回落 7 天）。切范围用
 *   replace——视图开关，不该在历史里堆一层。
 * - 取数：workspaceId 取工作空间列表第一条（useWorkspaceList，与用例页、运行记录页
 *   同一份查询）；概览键 ["uitest","cases","overview",workspaceId,days]（overviewKey）
 *   ——挂在用例列表前缀下，用例写操作之后的失效顺带盖到；uitest:runStarted 不失效
 *   它（开跑不改变概览上任何一个数字），runFinished 的 ["uitest"] 整体失效盖得到。
 *   谁失效概览的全貌见 lib/overview-view 头注释；本批不新接失效线。
 * - 四态的口径照运行记录页的 useRunList：loading 是「工作空间未到，或启用中的概览
 *   查询还没有任何数据可显示（含占位数据）」；error 只算首次读取就失败的查询（工作
 *   空间或概览——没有数据可显示）；有数据之后的重取失败不进出错态，页面照旧。一个
 *   工作空间都没有时概览查询不启用、永远 pending——不算加载中，noWorkspace 为 true
 *   （工作空间列表到了且是空的），页面落用例页的引导空态（DR3）。
 * - 占位数据（placeholderData 保留上一份，与运行记录页 RunsView 的列表查询同一做法）：
 *   概览查询的键带时间范围与工作空间，换范围 / 换工作空间都是换键——新键取数期间
 *   上一份数据顶着，所以切时间范围时仪表盘原地更新、不闪读取态（占位期间 loading
 *   为 false、fetching 为 true，下拉已是新范围、数字到齐才换）；工作空间切换时同样
 *   会短暂保留旧空间的数字（本地查询，通常几十毫秒）。noWorkspace 只看工作空间列表
 *   （workspaceId 解析得出来没有），不看占位数据——一个工作空间都没有时即便概览
 *   查询手里还有上一份数据，页面也落空态（views/OverviewView 的分流同样不看它）。
 *   换键后新键取数失败而手里有占位数据时，按「有数据之后的重取失败」处理：页面照旧、
 *   不进出错态（运行记录页换筛选失败同款）。
 * - refetch 重拉启用中的查询：没启用的查询不参与（refetch 对禁用的查询照样发请求，
 *   RunsView 同理）——出错态的「重试」与空态的「刷新」都走它。
 */
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  UitestOverviewApi,
  type OverviewDays,
  type UitestOverview,
} from "../api/uitest-overview.api";
import {
  overviewKey,
  parseOverviewDays,
  toOverviewSearch,
} from "../lib/overview-view";
import { useWorkspaceList } from "./use-uitest-workspace";

export interface OverviewPageState {
  workspaceId: number | undefined;
  days: OverviewDays;
  /** 换时间范围：写地址（replace），查询随地址重取 */
  setDays: (days: OverviewDays) => void;
  data: UitestOverview | undefined;
  /** 工作空间未到，或启用中的概览查询还没有任何数据可显示（含占位数据——换键取数
   *  期间上一份顶着，不算加载中；一个工作空间都没有时也不算） */
  loading: boolean;
  /** 首次读取就失败的那一个查询的原因（工作空间或概览） */
  error: Error | null;
  /** 工作空间列表到了且是空的（只看工作空间列表，不看概览的占位数据） */
  noWorkspace: boolean;
  /** 概览查询取数中：已有数据后的后台重取，或换键期间占位数据顶着的新键取数
   *  （空态的「刷新」转圈用） */
  fetching: boolean;
  refetch: () => Promise<void>;
}

/** 概览查询：键带 workspaceId 与时间范围；工作空间未到时不取（enabled 为假时
 *  queryFn 不会跑——这里的断言只为过类型）。placeholderData 保留上一份：换键
 *  （切范围、换工作空间）期间新键取数时上一份数据顶着，不闪读取态 */
function useOverviewQuery(
  workspaceId: number | undefined,
  days: OverviewDays,
): UseQueryResult<UitestOverview> {
  return useQuery({
    queryKey: overviewKey(workspaceId as number, days),
    queryFn: () => UitestOverviewApi.overview(workspaceId as number, days),
    placeholderData: (previous) => previous,
    enabled: workspaceId !== undefined,
  });
}

/** 跨用例的概览；出错只算首次读取就失败的（没有数据可显示）。有数据之后的重取
 *  失败：页面照旧，这里不报 */
export function useOverviewPage(): OverviewPageState {
  const [searchParams, setSearchParams] = useSearchParams();
  const days = parseOverviewDays(searchParams);
  const workspaces = useWorkspaceList();
  const workspaceId = workspaces.data?.[0]?.id;
  const enabled = workspaceId !== undefined;
  const overview = useOverviewQuery(workspaceId, days);
  const failed = [workspaces, overview].find(
    (item) => item.error !== null && item.data === undefined,
  );
  // 没启用的查询不参与重拉：refetch 对禁用的查询照样发请求（RunsView 同理）
  const refetchable = enabled ? [workspaces, overview] : [workspaces];
  const setDays = useCallback(
    (next: OverviewDays) =>
      setSearchParams(toOverviewSearch(next), { replace: true }),
    [setSearchParams],
  );
  return {
    workspaceId,
    days,
    setDays,
    data: overview.data,
    loading: workspaces.isPending || (enabled && overview.isPending),
    error: failed === undefined ? null : failed.error,
    noWorkspace: workspaces.isSuccess && !enabled,
    fetching: overview.isFetching,
    refetch: async () => {
      await Promise.all(refetchable.map((item) => item.refetch()));
    },
  };
}
