// src-react/domains/ai/uitest/hooks/use-case-list-view.ts
/**
 * 用例页的视图状态放在地址上（DR 批4 Task 12；规格 DR2，裁定 B4-29 / B4-31；台账
 * P3-82 / P3-92）：目录范围、统计条、搜索、四个筛选条件、排序都是地址 /module/ai/
 * uitest/cases 的查询参数（lib/case-list-route 的七个键）——刷新、深链接、从详情页
 * 返回都保持。任何变化都经 update(patch) 写回，一律 replace：筛选是同一页的视图
 * 状态，后退应该离开用例页，而不是在各个筛选之间一步步倒（同运行记录页的 R-22）。
 * - 写回以页面最近一次渲染拿到的 URL 参数为底（react-router 7 的 setSearchParams
 *   的函数式更新拿到的 prev 就是它）；搜索不防抖（useSearchInput）——每击一键即写，
 *   输入法合成期间不写。
 * - query 按 searchParams 记忆、filter 按 query 记忆：useSearchParams 给的
 *   searchParams 在地址不变时引用稳定；不记的话每次重渲染都是新对象，下游 rows 的
 *   useMemo 每帧重筛重排。
 * - clearFilter：清掉搜索与四个筛选条件、统计条回「全部」；目录范围与排序不动。
 *   先把搜索框 reset（输入框清空）再写地址——输入框里只有空白时地址上的搜索词本来
 *   就是空串，单靠「输入框跟着地址」清不掉它（DR 批4 修复波 C1-4）。
 */
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type {
  CaseFilter,
  CaseSort,
  CaseSortKey,
  FolderScope,
  HealthChip,
} from "../lib/case-table";
import {
  DEFAULT_CASE_LIST_QUERY,
  nextSort,
  parseCaseListQuery,
  toCaseFilter,
  toCaseListSearchParams,
  type CaseListQuery,
} from "../lib/case-list-route";
import { useSearchInput, type SearchInputState } from "./use-search-input";

/** 视图状态：地址上解析出来的值，与写回地址的入口 */
export interface CaseViewState {
  scope: FolderScope;
  setScope: (scope: FolderScope) => void;
  filter: CaseFilter;
  setFilter: (next: CaseFilter) => void;
  chip: HealthChip;
  setChip: (chip: HealthChip) => void;
  sort: CaseSort;
  toggleSort: (key: CaseSortKey) => void;
  /** 清掉搜索与四个筛选条件、统计条回「全部」；目录范围与排序不动 */
  clearFilter: () => void;
}

/** 视图状态 + 搜索框的受控输入（工具条接线用；reset 只在 clearFilter 里用，不外露） */
export type CaseListViewState = CaseViewState & Omit<SearchInputState, "reset">;

/** 清筛选的补丁：搜索、四个筛选条件、统计条回缺省（目录范围与排序不在内） */
const {
  scope: _scope,
  sort: _sort,
  ...CLEAR_FILTER_PATCH
} = DEFAULT_CASE_LIST_QUERY;

export function useCaseListView(): CaseListViewState {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => parseCaseListQuery(searchParams), [searchParams]);
  const filter = useMemo(() => toCaseFilter(query), [query]);

  /** 筛选变化的写回：以页面最近一次渲染拿到的 URL 参数为底，一律 replace */
  const update = useCallback(
    (patch: Partial<CaseListQuery>) =>
      setSearchParams(
        (prev) =>
          toCaseListSearchParams({
            ...parseCaseListQuery(prev),
            ...patch,
          }),
        { replace: true },
      ),
    [setSearchParams],
  );
  const search = useSearchInput(query.search, (value) =>
    update({ search: value }),
  );
  const setScope = useCallback(
    (next: FolderScope) => update({ scope: next }),
    [update],
  );
  // CaseFilter 的五个字段就是地址上的五个键，整体写回
  const setFilter = useCallback((next: CaseFilter) => update(next), [update]);
  const setChip = useCallback(
    (next: HealthChip) => update({ chip: next }),
    [update],
  );
  const toggleSort = useCallback(
    (key: CaseSortKey) => update({ sort: nextSort(query.sort, key) }),
    [update, query.sort],
  );
  const clearFilter = useCallback(() => {
    search.reset();
    update(CLEAR_FILTER_PATCH);
  }, [search.reset, update]);

  return {
    scope: query.scope,
    setScope,
    filter,
    setFilter,
    chip: query.chip,
    setChip,
    sort: query.sort,
    toggleSort,
    clearFilter,
    text: search.text,
    onChange: search.onChange,
    onCompositionStart: search.onCompositionStart,
    onCompositionEnd: search.onCompositionEnd,
    onBlur: search.onBlur,
  };
}
