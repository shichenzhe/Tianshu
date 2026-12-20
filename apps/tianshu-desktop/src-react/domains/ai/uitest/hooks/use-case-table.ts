// src-react/domains/ai/uitest/hooks/use-case-table.ts
/**
 * 用例页的数据与视图状态（DR 批1 Task 13，规格 2026-12-19 DR14–DR17、DR21、
 * DR28）：四个查询并行——用例、目录、运行统计、工作空间列表（当前工作空间
 * 照旧取列表首个；还没解析出来时前三个查询不启用）。目录范围、筛选、统计条、
 * 排序、多选都收在这里，页面与表格只读结果。
 * - rows 是经目录范围 → 筛选 → 统计条 → 排序之后的行；summary 只按目录范围内
 *   的全部行算，不受搜索、筛选和统计条影响（统计条要一直显示「一共多少」）。
 * - 运行统计查询失败不当成空集：空集会被读成「没有运行」。首次加载就失败的
 *   查询（没有数据可显示）进出错态（error 是它的原因），由页面显示「加载
 *   失败 + 重试」；已有数据时后台重拉失败不压掉页面（backgroundError，页面
 *   留着数据并提示原因——运行结束后的失效重拉失败一次，不能把可用的表格翻
 *   成出错页，DR 批1 Task 14）。
 * - 目录范围、筛选、统计条任一变化就清空已选——避免「选了却看不见」（DR21）。
 * - 统计条点的是「运行中」而这一格已经不在统计条上（它计数为 0 就不显示：
 *   运行结束了，或切到一个没有运行中用例的目录）时，生效的格回落到「全部」
 *   ——不回落的话筛选还在生效、页面上却看不到任何点亮的格。回落分两层：
 *   派生的生效格（effect 落地前的一帧不出现空表）+ 一个把点中的格真正改写成
 *   「全部」的 effect（不复活：批量运行里两个用例之间主进程要关浏览器，重拉
 *   必然落在一帧「没有运行中的用例」上——只派生的话下一个用例开跑、这一格
 *   回到统计条上时筛选会自动扣回「运行中」并再清一次已选，表格在全部行与
 *   单个运行行之间来回跳）。用户点的「运行中」在运行结束后被改回「全部」
 *   是合理的：那一格计数为 0 就不显示，界面上已经没有可点的控件来取消它。
 * - 用例行集变了（选中的用例在别处被删、重拉后不在列表里）时把已选收敛为
 *   与当前行集的交集（selection.retain）——批量条的计数与发给批量通道的
 *   caseIds 都不含看不见的 id。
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
import { useFolderList } from "./use-folder-list";

/** 已有数据时的后台重拉失败（不进出错态）：原因与这是该查询第几次失败——
 *  页面按它提示，同一原因连着失败两次也各提示一次（点「刷新」失败不能像
 *  没反应） */
export interface BackgroundFailure {
  message: string;
  attempt: number;
}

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
  /** 第一个「没有数据可显示」的查询失败的原因（首次加载失败）；没有则 null */
  error: string | null;
  /** 已有数据时后台重拉失败（页面留着数据并提示原因）；没有这样的失败则 null */
  backgroundError: BackgroundFailure | null;
  /** 有查询在途（刷新按钮转圈） */
  fetching: boolean;
  /** 启用中的查询一起重拉（刷新、重试）；没启用的不动 */
  refetch: () => Promise<void>;
  scope: FolderScope;
  setScope: (scope: FolderScope) => void;
  filter: CaseFilter;
  setFilter: (next: CaseFilter) => void;
  /** 生效的统计条格：点的是 "running" 而这一格已不在统计条上时是 "all"
   *  （派生回落；随后 effect 把点中的格也改写成 "all"） */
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
  backgroundError: BackgroundFailure | null;
  fetching: boolean;
  refetch: () => Promise<void>;
}

/** 首次加载就失败的查询（还没有数据可显示）→ 出错态 */
function failedWithoutData(
  all: UseQueryResult<unknown>[],
): UseQueryResult<unknown> | undefined {
  return all.find((query) => query.error !== null && query.data === undefined);
}

/** 已有数据、后台重拉失败的查询 → 不压掉页面，交给页面提示原因 */
function failedWithData(
  all: UseQueryResult<unknown>[],
): UseQueryResult<unknown> | undefined {
  return all.find((query) => query.error !== null && query.data !== undefined);
}

/** 四个查询并行（DR28）。在途是四个查询的汇总：任一在途即在途；失败分两种
 *  （failedWithoutData / failedWithData）；重拉只拉启用中的 */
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
  // 目录列表与三个对话框、旧详情页共用一份查询定义（use-folder-list）
  const foldersQuery = useFolderList(workspaceId, { enabled });
  const statsQuery = useQuery({
    queryKey: ["uitest", "runStats", workspaceId],
    queryFn: () => UitestApi.caseRunStats(ws),
    enabled,
  });

  const all: UseQueryResult<unknown>[] = [
    workspacesQuery,
    casesQuery,
    foldersQuery,
    statsQuery,
  ];
  // 没启用的查询不参与重拉（一个工作空间都没有时的后三个）：refetch() 对禁用
  // 的查询照样发请求，拿不到工作空间 id 只会被主进程拒掉、页面翻成出错态
  const refetchable = enabled ? all : [workspacesQuery];
  const failed = failedWithoutData(all);
  const stale = failedWithData(all);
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
    // attempt 是该查询第几次失败：同一原因连着失败两次，页面也各提示一次
    backgroundError:
      stale === undefined
        ? null
        : {
            message: mapIpcError(stale.error),
            attempt: stale.errorUpdateCount,
          },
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

/** 目录范围、筛选、生效的统计条格、工作空间任一变化（四者合起来的键变了）
 *  就清空已选——换工作空间时前三者可能都没变，别的空间的 id 不能留在已选里 */
function useClearSelectionOnChange(clear: () => void, viewKey: string): void {
  useEffect(() => {
    clear();
  }, [viewKey, clear]);
}

/** 用例行集变了就把已选收敛为交集：剪掉已不在列表里的 id（幽灵选中） */
function useRetainSelection(
  retain: (ids: number[]) => void,
  cases: UitestCaseRow[],
): void {
  useEffect(() => {
    retain(cases.map((row) => row.id));
  }, [retain, cases]);
}

/** 点的是「运行中」而这一格已不在统计条上（计数为 0 不显示）时回落到
 *  「全部」：派生——effect 落地前的一帧不出现空表 */
function effectiveChip(chip: HealthChip, summary: CaseSummary): HealthChip {
  return chip === "running" && summary.running === 0 ? "all" : chip;
}

/** 同一个回落的改写一半：把点中的格真正置成「全部」，这一格回到统计条上时
 *  不复活（成因见文件头注释） */
function useChipFallback(
  pickedChip: HealthChip,
  running: number,
  setChip: (chip: HealthChip) => void,
): void {
  useEffect(() => {
    if (pickedChip === "running" && running === 0) setChip("all");
  }, [pickedChip, running, setChip]);
}

export function useCaseTable(): UseCaseTableResult {
  const queries = useCaseQueries();
  const [scope, setScope] = useState<FolderScope>("all");
  const [filter, setFilter] = useState<CaseFilter>(EMPTY_CASE_FILTER);
  const [pickedChip, setChip] = useState<HealthChip>("all");
  const [sort, setSort] = useState<CaseSort>(DEFAULT_CASE_SORT);
  const selection = useRowSelection();
  const { clear, retain } = selection;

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
  useRetainSelection(retain, cases);

  const scoped = useMemo(
    () => scopeCases(cases, folders, scope),
    [cases, folders, scope],
  );
  const summary = useMemo(
    () => summarizeCases(scoped, statsById, runningCaseIds),
    [scoped, statsById, runningCaseIds],
  );
  const chip = effectiveChip(pickedChip, summary);
  useChipFallback(pickedChip, summary.running, setChip);
  useClearSelectionOnChange(
    clear,
    JSON.stringify([queries.workspaceId, scope, filter, chip]),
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
    backgroundError: queries.backgroundError,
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
