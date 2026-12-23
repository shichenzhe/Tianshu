// src-react/domains/ai/uitest/views/RunsView.tsx
/**
 * 运行记录页（DR 批2 Task 8；路由 /module/ai/uitest/runs，在模块壳下；规格 DR2、
 * DR35、DR36、DR37、DR68、DR78，裁定 R-22 至 R-24）：统计条 + 工具条 + 表格 + 分页，
 * 「清理旧记录…」开 PruneRunsDialog。表格与分页在 components/runs-table.tsx，三个非
 * 就绪态在 components/runs-states.tsx。
 * - 筛选在 URL（R-22）：query = parseRunListQuery(searchParams)；任何筛选变化都经
 *   update(patch) 写回（replace）——换统计格、换触发方式、换时间范围、改搜索词都把页码
 *   置回 1。写回以页面最近一次渲染拿到的 URL 参数为底：react-router 7 的 setSearchParams
 *   的函数式更新拿到的「prev」是创建这个 setter 的那次渲染的 URL（useCallback 闭包），
 *   不是调用那一刻的——所以页面不让防抖的定时器攥着敲键那一拍的 write，而是经每次渲染
 *   更新的 ref 取最新一份（useRunSearch），防抖窗口内改过的筛选不会被冲掉。
 * - 搜索框是受控输入（useRunSearch）：输入即时上屏、300 毫秒后写回 URL（q 去首尾
 *   空格）；URL 的 q 外来地变了（后退、深链接）输入框跟着变，还没到点的防抖作废，合成
 *   标记也一并清掉（浏览器可能因此不再发 compositionend，标记不能留成 true）；输入法
 *   合成期间不排计时器（拼音中间态不进 URL、不触发取数），compositionend 时以元素此刻
 *   的值补排——上屏的词到点写回，不依赖 input 与 compositionend 的先后（原样提交时
 *   React 对值未变的 input 不发 onChange，补排只能走 compositionend 这条路）；合成没等
 *   到 compositionend 输入框就失焦时由 blur 兜底（清标记、按输入框此刻的值补排，与
 *   用例页 useSearchInput 的 C1-7 对称）；卸载时清定时器。
 * - 取数：workspaceId 取工作空间列表第一条；键 ["uitest","runs","list",workspaceId,
 *   chip,triggerType,range,search,page]——放语义筛选、不放算出来的时间下界（R-24：
 *   相对时间每次渲染都会变，放进键会不停重取）；placeholderData 保留上一份（翻页不闪
 *   白）；一个工作空间都没有时查询不启用、也不算加载中，页面按空页显示——占位的
 *   旧列表不留在页面上（workspaceId 从有到无时列表查询换了键、不再启用），「清理旧
 *   记录…」禁用。目录名用 useFolderList：首次读取失败并入出错判定（否则所有行的第二
 *   行都静默显示「未分组」），有数据之后的重取失败 toast 一次原因——与用例页共用
 *   一份提示（hooks/use-background-failure-notice）。刷新由全局失效负责
 *   （lib/query-invalidate-events：runStarted 失效
 *   ["uitest","runs"]、runFinished 失效 ["uitest"]），页面不订阅事件。
 * - 四态：读取中 / 出错且没有数据（重试）/ 空（没有筛选：「还没有运行记录」；有筛选：
 *   「没有符合筛选条件的运行记录」+ 清除筛选）/ 就绪。出错 = 有查询失败且手上没有
 *   数据：首次读取就失败的查询（工作空间、运行列表、目录列表任一——目录列表首次
 *   失败时运行列表有数据也进出错态，见上），以及换键（翻页 / 换筛选）后的取数失败
 *   ——占位数据只在新键 pending 期间顶着，失败即落空、同样进出错态（DR 批4 修复波
 *   B-4 的探针结论）。同键的后台重取失败手上还有数据：运行列表静默，目录列表 toast
 *   一次原因。数据到手后的三种形态里统计条与工具条都在——空态也要能改筛选、能清理。
 *   占位数据本身是空的、或页码已超出总页数（回退在途）时，表格区显示读取态而不是空态。
 * - 统计条：runChips(counts)；点亮的格再点一次、点「全部」都回「全部」。
 * - 回到最后一页（R-23）：数据到手后这一页空了、页码却超出总页数 → 把页码写成总页数
 *   （清理把记录全删光时回第 1 页——totalPages 至少 1）。
 * - 清理：工具条开对话框；真删成功后页面失效七个前缀（usePruneSettled）——运行列表
 *   ["uitest","runs"]、对话框的预览 ["uitest","prunePreview"]（预览键不在 runs 下，
 *   得单列）、主进程重算了最近结果的用例列表与运行统计 ["uitest","cases"] /
 *   ["uitest","runStats"]（R-8），以及被清掉的运行在缓存里的详情 / trace / 截图
 *   ["uitest","run"] / ["uitest","trace"] / ["uitest","screenshot"]。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestFolderRow,
  type UitestRunListPage,
  type UitestRunListRow,
} from "../api/uitest.api";
import { PruneRunsDialog } from "../components/prune-runs-dialog";
import { RunsToolbar } from "../components/runs-toolbar";
import { RunsPagination, RunTable } from "../components/runs-table";
import {
  NoMatchState,
  NoRunsState,
  RunsLoadError,
  RunsLoading,
} from "../components/runs-states";
import { StatChips } from "../components/stat-chips";
import { useBackgroundFailureNotice } from "../hooks/use-background-failure-notice";
import { folderNamesOf, useFolderList } from "../hooks/use-folder-list";
import { useWorkspaceList } from "../hooks/use-uitest-workspace";
import {
  DEFAULT_RUN_LIST_QUERY,
  RUNS_LIST_KEY_PREFIX,
  RUN_CHIPS,
  parseRunListQuery,
  runChips,
  runLocation,
  toRunListInput,
  toRunListSearchParams,
  totalPages,
  type RunChip,
  type RunListQuery,
} from "../lib/run-list";

/** 搜索写回 URL 的防抖窗口（R-22） */
const SEARCH_DEBOUNCE_MS = 300;

/** 筛选变化的写回：以页面最近一次渲染拿到的 URL 参数为底，一律 replace */
type WriteQuery = (patch: Partial<RunListQuery>) => void;

/** 还没有数据时的空页（一个工作空间都没有、查询不启用） */
const EMPTY_PAGE: UitestRunListPage = {
  rows: [],
  total: 0,
  counts: { passed: 0, failed: 0, error: 0, running: 0 },
};

// —— 取数 ——

interface RunListState {
  workspaceId: number | undefined;
  /** 本页数据（翻页期间是上一页的占位）；undefined = 还没有数据 */
  data: UitestRunListPage | undefined;
  /** 首次读取中（工作空间未到，或启用中的运行列表 / 目录列表任一未到） */
  loading: boolean;
  /** 这一页空着但还没落定（占位数据是空的、或回退在途）：表格区显示读取态 */
  pagePending: boolean;
  /** 手上没有数据时失败的查询的原因——首次读取就失败、或换键（翻页 / 换筛选）后
   *  取数失败的（工作空间、运行列表、目录列表里有一个）；null = 没有这种失败。同键
   *  的后台重取失败（手上还有数据）不在这里 */
  error: Error | null;
  /** 目录列表（表格第二行的目录名）；有数据之后的重取失败由页面提示 */
  folders: UseQueryResult<UitestFolderRow[]>;
  refetch: () => Promise<void>;
}

/** 列表查询：键里放语义筛选（R-24）；翻页 / 换筛选期间拿上一页的数据顶着，不闪白 */
function useRunListQuery(query: RunListQuery, workspaceId: number | undefined) {
  return useQuery({
    queryKey: [
      ...RUNS_LIST_KEY_PREFIX,
      workspaceId,
      query.chip,
      query.triggerType,
      query.range,
      query.search,
      query.page,
    ],
    // enabled 为假时 queryFn 不会跑——这里的断言只为过类型
    queryFn: () =>
      UitestApi.runListAll(toRunListInput(query, workspaceId as number)),
    placeholderData: (previous) => previous,
    enabled: workspaceId !== undefined,
  });
}

/** 这一页空着但还没落定：占位数据本身是空的（翻页 / 换筛选期间顶着的那份——R-23 回退
 *  后的新页就是这样），或页码已超出总页数（回退马上要把页码写回去）。两者都按读取态
 *  显示，不让「还没有运行记录 / 没有符合筛选条件」一闪 */
function isEmptyPending(
  query: RunListQuery,
  runs: ReturnType<typeof useRunListQuery>,
): boolean {
  const data = runs.data;
  return (
    data !== undefined &&
    data.rows.length === 0 &&
    (runs.isPlaceholderData || query.page > totalPages(data.total))
  );
}

/** 跨用例的运行查询；一个工作空间都没有时列表与目录查询不启用、永远 pending——不算
 *  加载中。加载判据含目录列表（DR 批4 Task 16，台账 P3-140；与用例页 useCaseTable
 *  同一判据）：目录还没到时不出页面——否则运行列表先到的那一帧，所有行的第二行
 *  都先显示「未分组」。出错 = 有查询失败且手上没有数据：首次读取就失败的（工作空间、
 *  运行列表、目录列表任一都进出错态——工作空间失败不出加载态，目录列表首次失败时
 *  运行列表有数据也进出错态，否则所有行的第二行都静默显示「未分组」），以及换键
 *  （翻页 / 换筛选）后的取数失败——占位数据只在新键 pending 期间顶着，失败即落空。
 *  同键的后台重取失败（手上还有数据）：运行列表静默，目录列表 toast 一次原因
 *  （useFolderFailureNotice） */
function useRunList(query: RunListQuery): RunListState {
  const workspaces = useWorkspaceList();
  const workspaceId = workspaces.data?.[0]?.id;
  const enabled = workspaceId !== undefined;
  const runs = useRunListQuery(query, workspaceId);
  const folders = useFolderList(workspaceId, { enabled });
  const failed = [workspaces, runs, folders].find(
    (item) => item.error !== null && item.data === undefined,
  );
  // 没启用的查询不参与重拉：refetch 对禁用的查询照样发请求（use-case-table 同理）
  const refetchable = enabled ? [workspaces, runs, folders] : [workspaces];
  return {
    workspaceId,
    data: runs.data,
    loading:
      workspaces.isPending ||
      (enabled && (runs.isPending || folders.isPending)),
    // 一个工作空间都没有时列表查询永远不落定：按空页显示，不是读取态
    pagePending: enabled && isEmptyPending(query, runs),
    error: failed === undefined ? null : failed.error,
    folders,
    refetch: async () => {
      await Promise.all(refetchable.map((item) => item.refetch()));
    },
  };
}

/** 目录列表有数据之后的重取失败：toast 一次原因，页面照旧——与用例页同一件事，
 *  两页共用 hooks/use-background-failure-notice（DR 批4 Task 12 收成一份，台账
 *  P3-92）；这里只是从目录查询算出 notice（有数据、且出了错才有）再转调 */
function useFolderFailureNotice(
  folders: UseQueryResult<UitestFolderRow[]>,
): void {
  useBackgroundFailureNotice(
    folders.error !== null && folders.data !== undefined
      ? {
          message: mapIpcError(folders.error),
          attempt: folders.errorUpdateCount,
        }
      : null,
    "uitest:runs.folderLoadFailed",
  );
}

// —— 筛选写回 URL ——

/** URL 查询参数 → 筛选，与写回 */
function useRunsQuery(): {
  query: RunListQuery;
  update: WriteQuery;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  const update = useCallback<WriteQuery>(
    (patch) =>
      setSearchParams(
        (prev) =>
          toRunListSearchParams({ ...parseRunListQuery(prev), ...patch }),
        { replace: true },
      ),
    [setSearchParams],
  );
  return { query: parseRunListQuery(searchParams), update };
}

/** 跨渲染活着的：还没到点的防抖计时器、自己刚写回 URL 的 q、是否在输入法合成中 */
interface PendingSearch {
  timer: ReturnType<typeof setTimeout> | null;
  /** 自己刚写回 URL 的 q——URL 的 q 等于它时不算「外来的变化」 */
  own: string | null;
  /** 输入法合成中（compositionstart 到 compositionend）：合成期间的输入不排计时器 */
  composing: boolean;
}

/** 定时器到点时要用的最新一份：页面的写回函数与 URL 上此刻的 q。每次渲染更新——
 *  定时器闭包不能攥着敲键那一拍的 write：它以那一拍的 URL 为底，防抖窗口内改过的
 *  筛选（换了统计格、触发方式、时间范围）会被冲掉 */
interface SearchLatest {
  write: WriteQuery;
  search: string;
}

function cancelPending(pending: PendingSearch): void {
  if (pending.timer !== null) clearTimeout(pending.timer);
  pending.timer = null;
}

/** URL 的 q 外来地变了（后退、清筛选、深链接）：输入框跟着变，还没到点的防抖
 *  作废，合成标记一并清掉——合成中途来了外来的 q，浏览器可能因此不再发
 *  compositionend，标记留成 true 的话之后的输入永远不排。自己写回的那一次不算——
 *  输入框保留用户敲的原样（含首尾空格） */
function useFollowUrlSearch(
  search: string,
  pending: PendingSearch,
  setText: (text: string) => void,
): void {
  useEffect(() => {
    if (pending.own === search) {
      pending.own = null;
      return;
    }
    cancelPending(pending);
    pending.composing = false;
    setText(search);
  }, [search, pending, setText]);
}

/** 输入变了：文字即时上屏；不在输入法合成中才排计时器——SEARCH_DEBOUNCE_MS 后把去
 *  首尾空格的 q 写回 URL（页码回 1），期间再输入就重新计时。到点时以最新一份为准：
 *  写回的词与 URL 上的一样就不写（页码不动） */
function scheduleSearch(
  value: string,
  pending: PendingSearch,
  setText: (text: string) => void,
  latest: { current: SearchLatest },
): void {
  setText(value);
  cancelPending(pending);
  if (pending.composing) return;
  const search = value.trim();
  pending.timer = setTimeout(() => {
    pending.timer = null;
    const { write, search: current } = latest.current;
    if (search === current) return;
    pending.own = search;
    write({ search, page: 1 });
  }, SEARCH_DEBOUNCE_MS);
}

interface SearchInput {
  text: string;
  onChange: (value: string) => void;
  /** 输入法合成开始：作废还没到点的计时器，合成期间的输入不排 */
  onCompositionStart: () => void;
  /** 输入法合成结束（带输入框此刻的值）：据此补排——上屏的词到点写回 */
  onCompositionEnd: (value: string) => void;
  /** 失焦兜底（带输入框此刻的值）：合成标记还挂着时清标记并补排；否则不做事 */
  onBlur: (value: string) => void;
  /** 清筛选：输入框清空、还没到点的防抖作废（URL 上本来就没有这个 q，靠 q 变化
   *  跟随的那条路盖不到它） */
  reset: () => void;
}

/** 防抖要跨渲染活着的两样东西：计时器等状态（pending），与每次渲染更新的最新一份
 *  （latest——定时器到点时读它，不读敲键那一拍的闭包） */
function useSearchRefs(query: RunListQuery, write: WriteQuery) {
  const pending = useRef<PendingSearch>({
    timer: null,
    own: null,
    composing: false,
  }).current;
  const latest = useRef<SearchLatest>({ write, search: query.search });
  latest.current = { write, search: query.search };
  return { pending, latest };
}

/** 搜索框的受控输入 + 防抖写回（R-22） */
function useRunSearch(query: RunListQuery, write: WriteQuery): SearchInput {
  const [text, setText] = useState(query.search);
  const { pending, latest } = useSearchRefs(query, write);
  useFollowUrlSearch(query.search, pending, setText);
  // 卸载时清掉还没到点的计时器
  useEffect(() => () => cancelPending(pending), [pending]);
  return {
    text,
    onChange: (value) => scheduleSearch(value, pending, setText, latest),
    onCompositionStart: () => startComposition(pending),
    onCompositionEnd: (value) =>
      endComposition(value, pending, setText, latest),
    onBlur: (value) => blurFallback(value, pending, setText, latest),
    reset: () => resetSearch(pending, setText),
  };
}

/** 输入法合成开始：作废还没到点的计时器，合成期间的输入不排 */
function startComposition(pending: PendingSearch): void {
  pending.composing = true;
  cancelPending(pending);
}

/** 输入法合成结束：清掉标记，以输入框此刻的值（上屏的词）补排。不依赖 input 与
 *  compositionend 的先后——之后的 input 会把计时器重新起算（同一个词，到点只写
 *  一次）；之前没有 input 排得上（合成中不排；原样提交时 React 对值未变的 input
 *  根本不发 onChange），所以只能在这里排 */
function endComposition(
  value: string,
  pending: PendingSearch,
  setText: (text: string) => void,
  latest: { current: SearchLatest },
): void {
  pending.composing = false;
  scheduleSearch(value, pending, setText, latest);
}

/** 合成标记的失焦兜底（DR 批4 修复波，与用例页 useSearchInput 的 C1-7 对称）：合成
 *  没等到 compositionend 输入框就失焦（窗口失焦、切页等没把合成收尾的情形）时标记
 *  会一直挂着，之后的输入全不排、地址再也不更新。标记还挂着时清掉并按输入框此刻的
 *  值补排；没挂着时什么都不做（不打断到点中的防抖）。Chromium 失焦时 compositionend
 *  先到、blur 后到——那种情况下补排仍是 compositionend 那一次，blur 不重复排 */
function blurFallback(
  value: string,
  pending: PendingSearch,
  setText: (text: string) => void,
  latest: { current: SearchLatest },
): void {
  if (!pending.composing) return;
  pending.composing = false;
  scheduleSearch(value, pending, setText, latest);
}

/** 清筛选：输入框清空、还没到点的防抖作废 */
function resetSearch(
  pending: PendingSearch,
  setText: (text: string) => void,
): void {
  cancelPending(pending);
  pending.own = null;
  pending.composing = false;
  setText(DEFAULT_RUN_LIST_QUERY.search);
}

/** 回到最后一页（R-23）：数据到手后这一页空了、页码却超出总页数 → 把页码写成
 *  总页数（至少 1——全删光回第 1 页） */
function useLastPageFallback(
  page: number,
  data: UitestRunListPage | undefined,
  write: WriteQuery,
): void {
  const last = data === undefined ? 1 : totalPages(data.total);
  const overshoot = data !== undefined && data.rows.length === 0 && page > last;
  useEffect(() => {
    if (overshoot) write({ page: last });
  }, [overshoot, last, write]);
}

/** 清理成功后的收尾（真删之后页面据此失效）：运行列表（["uitest","runs"]）、对话框
 *  的预览（["uitest","prunePreview"]——预览键不在 ["uitest","runs"] 下，不单列的话
 *  staleTime 内重开对话框还是删前那份预览）、主进程重算了最近结果的用例列表与运行
 *  统计（R-8），以及被清掉的运行在缓存里的详情 / trace / 截图（["uitest","run"] /
 *  ["uitest","trace"] / ["uitest","screenshot"] 三个前缀——不失效的话 staleTime 内经
 *  历史回到那一页会是整页幽灵页，而不是「这次运行不存在或已被清理」） */
function usePruneSettled(): () => void {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      ["uitest", "runs"],
      ["uitest", "prunePreview"],
      ["uitest", "cases"],
      ["uitest", "runStats"],
      ["uitest", "run"],
      ["uitest", "trace"],
      ["uitest", "screenshot"],
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

/** 页面的全部状态：取数（RunListState）+ URL 筛选、搜索框、目录名、对话框 */
interface RunsPageState extends RunListState {
  query: RunListQuery;
  update: WriteQuery;
  search: SearchInput;
  folderNames: ReadonlyMap<number, string>;
  pruneOpen: boolean;
  setPruneOpen: (open: boolean) => void;
  onPruned: () => void;
}

function useRunsPage(): RunsPageState {
  const { query, update } = useRunsQuery();
  const list = useRunList(query);
  useFolderFailureNotice(list.folders);
  const search = useRunSearch(query, update);
  useLastPageFallback(query.page, list.data, update);
  const [pruneOpen, setPruneOpen] = useState(false);
  const folderNames = useMemo(
    () => folderNamesOf(list.folders.data),
    [list.folders.data],
  );
  const onPruned = usePruneSettled();
  // 取数的字段原样带上
  return {
    ...list,
    query,
    update,
    search,
    folderNames,
    pruneOpen,
    setPruneOpen,
    onPruned,
  };
}

// —— 页面 ——

export default function RunsView(): JSX.Element {
  const state = useRunsPage();
  if (state.loading) return <RunsLoading />;
  // 首次读取就失败的查询（工作空间 / 运行列表 / 目录列表之一）→ 出错态带重试。
  // 目录列表失败时运行列表可能已有数据，也进这里：表格的第二行会全是「未分组」
  if (state.error !== null) {
    return (
      <RunsLoadError error={state.error} onRetry={() => void state.refetch()} />
    );
  }
  return <RunsPane state={state} />;
}

/** 数据到手后的页面：统计条、工具条、表格（或读取态 / 空态）、分页、清理对话框 */
function RunsPane({ state }: { state: RunsPageState }): JSX.Element {
  const navigate = useNavigate();
  // 一个工作空间都没有时按空页显示：workspaceId 从有到无（别处删光了唯一的工作
  // 空间）后列表查询换了键、不再启用，placeholderData 还让上一份（旧工作空间的）
  // 列表留在页面上
  const page =
    state.workspaceId === undefined ? EMPTY_PAGE : (state.data ?? EMPTY_PAGE);
  // 行点击：进这次运行的结果页，来路带上用例 id（运行被清理时结果页据此给「打开
  // 用例」——地址经 runLocation 拼，state.caseId 是契约）
  const openRun = (row: UitestRunListRow) => {
    const target = runLocation(row.id, row.caseId);
    navigate(target.pathname, { state: target.state });
  };
  const noWorkspace = state.workspaceId === undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <RunsControls state={state} page={page} pruneDisabled={noWorkspace} />
      <RunsBody state={state} page={page} onOpen={openRun} />
      {/* 没有工作空间就不挂对话框：入口已经禁用，不必拿一个走不到的 0 去建预览
          查询、发真请求（DR 批4 Task 16，台账 P3-140） */}
      {state.workspaceId !== undefined && (
        <PruneRunsDialog
          open={state.pruneOpen}
          onOpenChange={state.setPruneOpen}
          workspaceId={state.workspaceId}
          onPruned={state.onPruned}
        />
      )}
    </div>
  );
}

function RunsControls({
  state,
  page,
  pruneDisabled,
}: {
  state: RunsPageState;
  page: UitestRunListPage;
  /** 没有工作空间：「清理旧记录…」禁用（对话框拿不到工作空间） */
  pruneDisabled: boolean;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const { query, update, search } = state;
  return (
    <>
      <StatChips
        chips={runChips(page.counts, t)}
        active={query.chip}
        onChange={(key) => update({ chip: toRunChip(key), page: 1 })}
      />
      <RunsToolbar
        search={search.text}
        onSearchChange={search.onChange}
        onSearchCompositionStart={search.onCompositionStart}
        onSearchCompositionEnd={search.onCompositionEnd}
        onSearchBlur={search.onBlur}
        triggerType={query.triggerType}
        onTriggerTypeChange={(triggerType) => update({ triggerType, page: 1 })}
        range={query.range}
        onRangeChange={(range) => update({ range, page: 1 })}
        pruneDisabled={pruneDisabled}
        onPruneClick={() => state.setPruneOpen(true)}
      />
    </>
  );
}

/** 表格与分页，或读取态，或两种空态之一 */
function RunsBody({
  state,
  page,
  onOpen,
}: {
  state: RunsPageState;
  page: UitestRunListPage;
  onOpen: (row: UitestRunListRow) => void;
}): JSX.Element {
  const { query, update, search } = state;
  if (page.rows.length === 0) {
    // 空着但还没落定（占位 / 回退在途）：读取态，不闪空态
    if (state.pagePending) return <RunsLoading />;
    // 清筛选把输入框里还没写回 URL 的搜索词一并清掉
    const clearFilters = () => {
      search.reset();
      update(DEFAULT_RUN_LIST_QUERY);
    };
    return isFiltered(query) ? (
      <NoMatchState onClear={clearFilters} />
    ) : (
      <NoRunsState />
    );
  }
  return (
    <>
      <RunTable
        rows={page.rows}
        folderNames={state.folderNames}
        onOpen={onOpen}
      />
      <RunsPagination
        page={query.page}
        pages={totalPages(page.total)}
        total={page.total}
        onPrev={() => update({ page: query.page - 1 })}
        onNext={() => update({ page: query.page + 1 })}
      />
    </>
  );
}

/** 统计格的 key → 状态格；点亮的格再点一次（null）与不认识的取值都回「全部」 */
function toRunChip(key: string | null): RunChip {
  if (key === null) return "all";
  return RUN_CHIPS.find((chip) => chip !== "all" && chip === key) ?? "all";
}

/** 筛选有没有条件在生效（页码不算——它不筛掉任何记录） */
function isFiltered(query: RunListQuery): boolean {
  return (
    query.chip !== "all" ||
    query.triggerType !== null ||
    query.range !== "all" ||
    query.search !== ""
  );
}
