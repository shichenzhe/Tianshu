// src-react/domains/ai/uitest/hooks/use-case-table.ts
/**
 * 用例页的数据与视图状态（DR 批1 Task 13，规格 2026-12-19 DR14–DR17、DR21、
 * DR28）：四个查询并行——用例、目录、运行统计、工作空间列表（当前工作空间
 * 照旧取列表首个；还没解析出来时前三个查询不启用）。目录范围、筛选、统计条、
 * 排序、多选都收在这里，页面与表格只读结果。
 * - rows 是经目录范围 → 筛选 → 统计条 → 排序之后的行；summary 只按目录范围内
 *   的全部行算，不受搜索、筛选和统计条影响（统计条要一直显示「一共多少」）。
 * - 运行统计查询失败不当成空集：空集会被读成「没有运行」。任一查询失败都
 *   进出错态（error 是第一个失败的查询的原因），由页面显示「加载失败 + 重试」。
 * - 目录范围、筛选、统计条任一变化就清空已选——避免「选了却看不见」（DR21）。
 * - 选中的目录已经不在目录列表里（别处删了）时回到「全部用例」，目录范围不
 *   悬在一个不存在的目录上。
 * - 换一列排序时的起始方向：名称 A→Z；其余是各自的「要紧的在前」（P0 在前、
 *   步骤多的在前、失败在前、新的在前）。再点同一列就在升降序之间切换。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestCaseRunStat,
  type UitestCaseRunStats,
  type UitestFolderRow,
} from "../api/uitest.api";
import {
  DEFAULT_CASE_SORT,
  EMPTY_CASE_FILTER,
  allTags,
  filterCases,
  matchesChip,
  scopeCases,
  sortCases,
  summarizeCases,
  type CaseFilter,
  type CaseSort,
  type CaseSortKey,
  type CaseSummary,
  type FolderScope,
  type HealthChip,
} from "../lib/case-table";
import { useRowSelection, type RowSelection } from "./use-row-selection";

export interface UseCaseTableResult {
  /** 当前工作空间（工作空间列表首个）；一个工作空间都没有时 undefined */
  workspaceId: number | undefined;
  cases: UitestCaseRow[];
  folders: UitestFolderRow[];
  /** caseRunStats 的出参；还没加载到时 undefined */
  stats: UitestCaseRunStats | undefined;
  runningCaseIds: number[];
  statsById: ReadonlyMap<number, UitestCaseRunStat>;
  /** 首次加载中（还没有可显示的数据） */
  loading: boolean;
  /** 第一个失败的查询的原因；四个查询都成功时 null */
  error: string | null;
  /** 有查询在途（刷新按钮转圈） */
  fetching: boolean;
  /** 启用中的查询一起重拉（刷新、重试）；没启用的不动 */
  refetch: () => Promise<void>;
  scope: FolderScope;
  setScope: (scope: FolderScope) => void;
  filter: CaseFilter;
  setFilter: (next: CaseFilter) => void;
  chip: HealthChip;
  setChip: (chip: HealthChip) => void;
  sort: CaseSort;
  toggleSort: (key: CaseSortKey) => void;
  /** 目录范围、筛选、统计条、排序之后的行 */
  rows: UitestCaseRow[];
  /** 目录范围内全部行的计数（不受筛选和统计条影响） */
  summary: CaseSummary;
  /** 标签筛选的选项（DR15）：全部用例标签的并集，不随目录范围变——选项跟着
   *  范围缩水的话，切到一个没有该标签的目录后筛选仍在生效、按钮上却看不出
   *  （下拉里也没了可取消的那一项） */
  tagOptions: string[];
  selection: RowSelection;
}

const NO_ROWS: UitestCaseRow[] = [];
const NO_FOLDERS: UitestFolderRow[] = [];
const NO_IDS: number[] = [];
const NO_STATS: UitestCaseRunStat[] = [];

/** 换到一列时的起始方向 */
const FIRST_CLICK_DIR: Record<CaseSortKey, CaseSort["dir"]> = {
  default: "desc",
  name: "asc",
  priority: "desc",
  steps: "desc",
  lastStatus: "desc",
  lastRunAt: "desc",
};

/** 点一次可排序表头之后的排序：当前列切换升降序，其它列从头开始 */
function nextSort(prev: CaseSort, key: CaseSortKey): CaseSort {
  if (prev.key === key) {
    return { key, dir: prev.dir === "desc" ? "asc" : "desc" };
  }
  return { key, dir: FIRST_CLICK_DIR[key] };
}

interface CaseQueries {
  workspaceId: number | undefined;
  casesQuery: UseQueryResult<UitestCaseRow[]>;
  foldersQuery: UseQueryResult<UitestFolderRow[]>;
  statsQuery: UseQueryResult<UitestCaseRunStats>;
  loading: boolean;
  error: string | null;
  fetching: boolean;
  refetch: () => Promise<void>;
}

/** 四个查询并行（DR28）。出错与在途是四个查询的汇总：任一失败即出错态，
 *  任一在途即在途；重拉只拉启用中的 */
function useCaseQueries(): CaseQueries {
  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
  const workspaceId = workspacesQuery.data?.[0]?.id;
  const enabled = workspaceId !== undefined;
  const ws = workspaceId as number;
  const casesQuery = useQuery({
    queryKey: ["uitest", "cases", workspaceId],
    queryFn: () => UitestApi.caseList(ws),
    enabled,
  });
  const foldersQuery = useQuery({
    queryKey: ["uitest", "folders", workspaceId],
    queryFn: () => UitestApi.folderList(ws),
    enabled,
  });
  const statsQuery = useQuery({
    queryKey: ["uitest", "runStats", workspaceId],
    queryFn: () => UitestApi.caseRunStats(ws),
    enabled,
  });

  const all = [workspacesQuery, casesQuery, foldersQuery, statsQuery];
  // 没启用的查询不参与重拉（一个工作空间都没有时的后三个）：refetch() 对禁用
  // 的查询照样发请求，拿不到工作空间 id 只会被主进程拒掉、页面翻成出错态
  const refetchable = enabled ? all : [workspacesQuery];
  const failed = all.find((query) => query.error !== null);
  return {
    workspaceId,
    casesQuery,
    foldersQuery,
    statsQuery,
    // 没有工作空间时后三个查询不启用、永远 pending——不算加载中
    loading:
      workspacesQuery.isPending ||
      (enabled &&
        (casesQuery.isPending ||
          foldersQuery.isPending ||
          statsQuery.isPending)),
    error: failed === undefined ? null : mapIpcError(failed.error),
    fetching: all.some((query) => query.isFetching),
    refetch: async () => {
      await Promise.all(refetchable.map((query) => query.refetch()));
    },
  };
}

/** 选中的目录已经不在目录列表里（别处删了）→ 回到「全部用例」。目录还没
 *  加载到时不动 */
function useScopeFallback(
  scope: FolderScope,
  setScope: (scope: FolderScope) => void,
  folders: UitestFolderRow[] | undefined,
): void {
  useEffect(() => {
    if (
      folders !== undefined &&
      typeof scope === "number" &&
      !folders.some((folder) => folder.id === scope)
    ) {
      setScope("all");
    }
  }, [folders, scope, setScope]);
}

/** 目录范围、筛选、统计条任一变化（三者合起来的键变了）就清空已选 */
function useClearSelectionOnChange(clear: () => void, viewKey: string): void {
  useEffect(() => {
    clear();
  }, [viewKey, clear]);
}

export function useCaseTable(): UseCaseTableResult {
  const queries = useCaseQueries();
  const [scope, setScope] = useState<FolderScope>("all");
  const [filter, setFilter] = useState<CaseFilter>(EMPTY_CASE_FILTER);
  const [chip, setChip] = useState<HealthChip>("all");
  const [sort, setSort] = useState<CaseSort>(DEFAULT_CASE_SORT);
  const selection = useRowSelection();
  const { clear } = selection;

  const cases = queries.casesQuery.data ?? NO_ROWS;
  const folders = queries.foldersQuery.data ?? NO_FOLDERS;
  const stats = queries.statsQuery.data;
  const runningCaseIds = stats?.runningCaseIds ?? NO_IDS;
  const statsById = useMemo(
    () =>
      new Map(
        (stats?.stats ?? NO_STATS).map((stat) => [stat.caseId, stat] as const),
      ),
    [stats],
  );

  useScopeFallback(scope, setScope, queries.foldersQuery.data);
  useClearSelectionOnChange(clear, JSON.stringify([scope, filter, chip]));

  const scoped = useMemo(
    () => scopeCases(cases, folders, scope),
    [cases, folders, scope],
  );
  const summary = useMemo(
    () => summarizeCases(scoped, statsById, runningCaseIds),
    [scoped, statsById, runningCaseIds],
  );
  // 标签选项按全部用例算，不按目录范围内的行算：见 UseCaseTableResult.tagOptions
  const tagOptions = useMemo(() => allTags(cases), [cases]);
  const rows = useMemo(
    () =>
      sortCases(
        filterCases(scoped, filter).filter((row) =>
          matchesChip(row, chip, statsById, runningCaseIds),
        ),
        sort,
        statsById,
      ),
    [scoped, filter, chip, sort, statsById, runningCaseIds],
  );
  const toggleSort = useCallback(
    (key: CaseSortKey) => setSort((prev) => nextSort(prev, key)),
    [],
  );

  return {
    workspaceId: queries.workspaceId,
    cases,
    folders,
    stats,
    runningCaseIds,
    statsById,
    loading: queries.loading,
    error: queries.error,
    fetching: queries.fetching,
    refetch: queries.refetch,
    scope,
    setScope,
    filter,
    setFilter,
    chip,
    setChip,
    sort,
    toggleSort,
    rows,
    summary,
    tagOptions,
    selection,
  };
}
