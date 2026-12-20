// src-react/domains/ai/uitest/views/RunsView.tsx
/**
 * 运行记录页（DR 批2 Task 8；路由 /module/ai/uitest/runs，在模块壳下；规格 DR2、
 * DR35、DR36、DR37、DR68、DR78，裁定 R-22 至 R-24）：统计条 + 工具条 + 表格 + 分页，
 * 「清理旧记录…」开 PruneRunsDialog。
 * - 筛选在 URL（R-22）：query = parseRunListQuery(searchParams)；任何筛选变化都经
 *   setSearchParams(toRunListSearchParams({ ...当前, ...变化 }), { replace: true })
 *   写回——换统计格、换触发方式、换时间范围、改搜索词都把页码置回 1。写回读的是
 *   URL 此刻的参数（函数式更新），不读渲染时那一份：防抖的 300 毫秒里别的筛选
 *   可能已经变了。搜索框是受控输入（useRunSearch）：输入即时上屏、300 毫秒后写回
 *   URL（q 去首尾空格）；URL 的 q 外来地变了（后退、清筛选、深链接）输入框跟着变，
 *   还没到点的防抖作废；卸载时清定时器。
 * - 取数：workspaceId 取工作空间列表第一条；键 ["uitest","runs","list",workspaceId,
 *   chip,triggerType,range,search,page]——放语义筛选、不放算出来的时间下界（R-24：
 *   相对时间每次渲染都会变，放进键会不停重取）；placeholderData 保留上一份（翻页
 *   不闪白）；一个工作空间都没有时查询不启用、也不算加载中。目录名用
 *   useFolderList。刷新由全局失效负责（lib/query-invalidate-events：runStarted 失效
 *   ["uitest","runs"]、runFinished 失效 ["uitest"]），页面不订阅事件。
 * - 四态：读取中 / 出错且没有数据（重试；有数据时后台重取失败不惊动用户）/ 空
 *   （没有筛选：「还没有运行记录」；有筛选：「没有符合筛选条件的运行记录」+ 清除
 *   筛选）/ 就绪。数据到手后的三种形态里统计条与工具条都在——空态也要能改筛选、
 *   能清理。
 * - 统计条：runChips(counts)；点亮的格再点一次、点「全部」都回「全部」。
 * - 表格（DR36）：八列；行点击进运行结果页（navigate 带 state.caseId），行内用例名
 *   是做同一件事的 Link（键盘可达）——行处理器忽略来自链接的点击，只导航一次。
 *   表头粘住：照 CaseTable 用裸 <table> + 表格基件的头 / 行 / 格——基件 <Table> 自带
 *   一层 overflow-auto 包裹，粘住的表头要贴着真正的滚动容器。
 * - 回到最后一页（R-23）：数据到手后这一页空了、页码却超出总页数 → 把页码写成总
 *   页数（清理把记录全删光时回第 1 页——totalPages 至少 1）。
 * - 清理：工具条开对话框；真删成功后页面失效 ["uitest","runs"]（列表与预览），以及
 *   ["uitest","cases"] / ["uitest","runStats"]（主进程清理后会重算受影响用例的最近
 *   结果，R-8）。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent,
} from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  History,
  Loader2,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestRunListPage,
  type UitestRunListRow,
} from "../api/uitest.api";
import { EmptyState } from "../components/empty-state";
import { PruneRunsDialog } from "../components/prune-runs-dialog";
import { RunsToolbar } from "../components/runs-toolbar";
import { StatChips } from "../components/stat-chips";
import { StatusPill } from "../components/status-pill";
import { useFolderList } from "../hooks/use-folder-list";
import { useWorkspaceList } from "../hooks/use-uitest-workspace";
import { triggerTypeKey } from "../lib/display";
import {
  DEFAULT_RUN_LIST_QUERY,
  parseRunListQuery,
  runChips,
  toRunListInput,
  toRunListSearchParams,
  totalPages,
  type RunChip,
  type RunListQuery,
} from "../lib/run-list";

const RUNS_PATH = "/module/ai/uitest/runs";

/** 失败原因格的占位（没有原因） */
const EMPTY_CELL = "—";

/** 搜索写回 URL 的防抖窗口（R-22） */
const SEARCH_DEBOUNCE_MS = 300;

/** 规范里的悬停效果：悬停底色 / 文字 / 边框跟随主题 */
const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

/** 筛选变化的写回：以 URL 此刻的参数为底（函数式更新），一律 replace */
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
  /** 首次读取中（工作空间未到，或启用中的列表查询未到） */
  loading: boolean;
  /** 出错且没有数据时的错误（有数据时的失败不在这里）；null = 没有出错 */
  error: Error | null;
  refetch: () => Promise<void>;
}

/** 跨用例的运行查询：键里放语义筛选（R-24）；一个工作空间都没有时查询不启用、
 *  永远 pending——不算加载中；工作空间读取失败也算出错（否则页面停在加载态） */
function useRunList(query: RunListQuery): RunListState {
  const workspaces = useWorkspaceList();
  const workspaceId = workspaces.data?.[0]?.id;
  const enabled = workspaceId !== undefined;
  const runs = useQuery({
    queryKey: [
      "uitest",
      "runs",
      "list",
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
    enabled,
  });
  const failed = workspaces.isError ? workspaces : runs;
  // 没启用的查询不参与重拉：refetch 对禁用的查询照样发请求（use-case-table 同理）
  const refetchable = enabled ? [workspaces, runs] : [workspaces];
  return {
    workspaceId,
    data: runs.data,
    loading: workspaces.isPending || (enabled && runs.isPending),
    error: failed.error,
    refetch: async () => {
      await Promise.all(refetchable.map((item) => item.refetch()));
    },
  };
}

// —— 筛选写回 URL ——

/** 跨渲染活着的两样东西：还没到点的防抖计时器、自己刚写回 URL 的 q */
interface PendingSearch {
  timer: ReturnType<typeof setTimeout> | null;
  /** 自己刚写回 URL 的 q——URL 的 q 等于它时不算「外来的变化」 */
  own: string | null;
}

function cancelPending(pending: PendingSearch): void {
  if (pending.timer !== null) clearTimeout(pending.timer);
  pending.timer = null;
}

/** URL 的 q 外来地变了（后退、清筛选、深链接）：输入框跟着变，还没到点的防抖
 *  作废。自己写回的那一次不算——输入框保留用户敲的原样（含首尾空格） */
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
    setText(search);
  }, [search, pending, setText]);
}

/** 输入变了：文字即时上屏，SEARCH_DEBOUNCE_MS 后把去首尾空格的 q 写回 URL（页码
 *  回 1）；期间再输入就重新计时。写回的词与 URL 上的一样就不写（页码不动） */
function scheduleSearch(
  value: string,
  current: string,
  pending: PendingSearch,
  setText: (text: string) => void,
  write: WriteQuery,
): void {
  setText(value);
  cancelPending(pending);
  const search = value.trim();
  pending.timer = setTimeout(() => {
    pending.timer = null;
    if (search === current) return;
    pending.own = search;
    write({ search, page: 1 });
  }, SEARCH_DEBOUNCE_MS);
}

interface SearchInput {
  text: string;
  onChange: (value: string) => void;
  /** 清筛选：输入框清空、还没到点的防抖作废（URL 上本来就没有这个 q，靠 q 变化
   *  跟随的那条路盖不到它） */
  reset: () => void;
}

/** 搜索框的受控输入 + 防抖写回（R-22） */
function useRunSearch(query: RunListQuery, write: WriteQuery): SearchInput {
  const [text, setText] = useState(query.search);
  const pending = useRef<PendingSearch>({ timer: null, own: null }).current;
  useFollowUrlSearch(query.search, pending, setText);
  // 卸载时清掉还没到点的计时器
  useEffect(() => () => cancelPending(pending), [pending]);
  const reset = () => {
    cancelPending(pending);
    pending.own = null;
    setText(DEFAULT_RUN_LIST_QUERY.search);
  };
  return {
    text,
    onChange: (value) =>
      scheduleSearch(value, query.search, pending, setText, write),
    reset,
  };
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

/** 清理成功后的收尾（真删之后页面据此失效）：运行列表与预览（["uitest","runs"]），
 *  以及主进程重算了最近结果的用例列表与运行统计（R-8） */
function usePruneSettled(): () => void {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      ["uitest", "runs"],
      ["uitest", "cases"],
      ["uitest", "runStats"],
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

/** 页面的全部状态：URL 筛选、数据、搜索框、对话框 */
interface RunsPageState {
  query: RunListQuery;
  update: WriteQuery;
  search: SearchInput;
  data: UitestRunListPage | undefined;
  loading: boolean;
  error: Error | null;
  workspaceId: number | undefined;
  folderNames: ReadonlyMap<number, string>;
  refetch: () => Promise<void>;
  pruneOpen: boolean;
  setPruneOpen: (open: boolean) => void;
  onPruned: () => void;
}

function useRunsPage(): RunsPageState {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = parseRunListQuery(searchParams);
  const update = useCallback<WriteQuery>(
    (patch) =>
      setSearchParams(
        (prev) =>
          toRunListSearchParams({ ...parseRunListQuery(prev), ...patch }),
        { replace: true },
      ),
    [setSearchParams],
  );
  const list = useRunList(query);
  const folders = useFolderList(list.workspaceId, {
    enabled: list.workspaceId !== undefined,
  });
  const search = useRunSearch(query, update);
  useLastPageFallback(query.page, list.data, update);
  const [pruneOpen, setPruneOpen] = useState(false);
  return {
    query,
    update,
    search,
    data: list.data,
    loading: list.loading,
    error: list.error,
    workspaceId: list.workspaceId,
    folderNames: useMemo(
      () =>
        new Map((folders.data ?? []).map((folder) => [folder.id, folder.name])),
      [folders.data],
    ),
    refetch: list.refetch,
    pruneOpen,
    setPruneOpen,
    onPruned: usePruneSettled(),
  };
}

// —— 页面 ——

export default function RunsView(): JSX.Element {
  const state = useRunsPage();
  if (state.loading) return <RunsLoading />;
  if (state.error !== null && state.data === undefined) {
    return (
      <RunsLoadError error={state.error} onRetry={() => void state.refetch()} />
    );
  }
  return <RunsPane state={state} />;
}

/** 数据到手后的页面：统计条、工具条、表格（或空态）、分页、清理对话框 */
function RunsPane({ state }: { state: RunsPageState }): JSX.Element {
  const navigate = useNavigate();
  const page = state.data ?? EMPTY_PAGE;
  // 行点击：进这次运行的结果页，来路带上用例 id（运行被清理时结果页据此给「打开用例」）
  const openRun = (row: UitestRunListRow) =>
    navigate(`${RUNS_PATH}/${row.id}`, { state: { caseId: row.caseId } });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <RunsControls state={state} page={page} />
      <RunsBody state={state} page={page} onOpen={openRun} />
      <PruneRunsDialog
        open={state.pruneOpen}
        onOpenChange={state.setPruneOpen}
        workspaceId={state.workspaceId ?? 0}
        onPruned={state.onPruned}
      />
    </div>
  );
}

function RunsControls({
  state,
  page,
}: {
  state: RunsPageState;
  page: UitestRunListPage;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const { query, update } = state;
  return (
    <>
      <StatChips
        chips={runChips(page.counts, t)}
        active={query.chip}
        onChange={(key) => update({ chip: toRunChip(key), page: 1 })}
      />
      <RunsToolbar
        search={state.search.text}
        onSearchChange={state.search.onChange}
        triggerType={query.triggerType}
        onTriggerTypeChange={(triggerType) => update({ triggerType, page: 1 })}
        range={query.range}
        onRangeChange={(range) => update({ range, page: 1 })}
        onPruneClick={() => state.setPruneOpen(true)}
      />
    </>
  );
}

/** 表格与分页，或两种空态之一 */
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
  // 清筛选把输入框里还没写回 URL 的搜索词一并清掉
  const clearFilters = () => {
    search.reset();
    update(DEFAULT_RUN_LIST_QUERY);
  };
  if (page.rows.length === 0) {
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
const RUN_CHIP_KEYS: readonly RunChip[] = [
  "passed",
  "failed",
  "error",
  "running",
];

function toRunChip(key: string | null): RunChip {
  if (key === null) return "all";
  return RUN_CHIP_KEYS.find((chip) => chip === key) ?? "all";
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

// —— 四态里的三态 ——

function RunsLoading(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="runs-loading"
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t("uitest:runs.loading")}
    </div>
  );
}

function RunsLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="runs-error"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">{t("uitest:runs.loadFailed")}</p>
      {error !== null && (
        <p className="text-xs text-muted-foreground">{mapIpcError(error)}</p>
      )}
      <Button
        data-testid="runs-retry"
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}

/** 一个工作空间都没有、或还没有运行记录 */
function NoRunsState(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div data-testid="runs-empty" className="flex min-h-0 flex-1 flex-col">
      <EmptyState
        icon={<History className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:runs.empty")}
        description={t("uitest:runs.emptyHint")}
      />
    </div>
  );
}

/** 筛选把记录筛光了：清除筛选（搜索词、状态格、触发方式、时间范围、页码一起清） */
function NoMatchState({ onClear }: { onClear: () => void }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="runs-empty-filtered"
      className="flex min-h-0 flex-1 flex-col"
    >
      <EmptyState
        icon={<Search className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:runs.emptyFiltered")}
        actions={
          <Button
            data-testid="runs-clear-filter"
            variant="outline"
            className={HOVER_CLASS}
            onClick={onClear}
          >
            {t("uitest:runs.clearFilter")}
          </Button>
        }
      />
    </div>
  );
}

// —— 表格（DR36） ——

/** 表头八列的文案键，按列序 */
const COLUMN_KEYS = [
  "colStatus",
  "colCase",
  "colTrigger",
  "colReason",
  "colPassed",
  "colFailed",
  "colDuration",
  "colStartedAt",
] as const;

/** 表体行的边框挂在单元格上（分离边框模型不看 tr 的边框——见表格处的说明）；
 *  末行的 td 不带下边框（CaseTable 同款） */
const BODY_ROW_BORDER_CLASS =
  "border-b-0 [&_td]:border-b [&_td]:border-primary/8 [&:last-child_td]:border-b-0";

function RunTable({
  rows,
  folderNames,
  onOpen,
}: {
  rows: UitestRunListRow[];
  folderNames: ReadonlyMap<number, string>;
  onOpen: (row: UitestRunListRow) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border/50">
      {/* 粘住的表头要配分离边框模型（基件 <Table> 的边框挂在 tr 上，粘住的 thead 的
          下边框会随滚动走掉）：边框挪到单元格，照 CaseTable 的做法 */}
      <table className="w-full caption-bottom text-sm border-separate border-spacing-0">
        <TableHeader className="sticky top-0 z-10 bg-background [&_tr]:border-b-0 [&_th]:border-b [&_th]:border-primary/10">
          <TableRow className="border-b-0 hover:bg-transparent">
            {COLUMN_KEYS.map((key) => (
              <TableHead key={key}>{t(`uitest:runs.${key}`)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <RunTableRow
              key={row.id}
              row={row}
              folderNames={folderNames}
              onOpen={onOpen}
            />
          ))}
        </TableBody>
      </table>
    </div>
  );
}

/** 点击落在行内的链接上：链接自己导航（键盘也到得了），不再算「点行」——只导航一次 */
function isLinkClick(event: MouseEvent<HTMLElement>): boolean {
  return event.target instanceof Element && event.target.closest("a") !== null;
}

function RunTableRow({
  row,
  folderNames,
  onOpen,
}: {
  row: UitestRunListRow;
  folderNames: ReadonlyMap<number, string>;
  onOpen: (row: UitestRunListRow) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <TableRow
      data-testid={`run-row-${row.id}`}
      data-status={row.status}
      className={cn("cursor-pointer", BODY_ROW_BORDER_CLASS)}
      onClick={(event) => {
        if (!isLinkClick(event)) onOpen(row);
      }}
    >
      <TableCell>
        <StatusPill status={row.status} />
      </TableCell>
      <TableCell className="max-w-[280px]">
        <Link
          data-testid={`run-row-link-${row.id}`}
          to={`${RUNS_PATH}/${row.id}`}
          state={{ caseId: row.caseId }}
          className="block truncate font-medium text-foreground hover:text-primary hover:underline"
        >
          {row.caseName}
        </Link>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {folderName(row.folderId, folderNames, t)}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground">
        {t(triggerTypeKey(row.triggerType))}
      </TableCell>
      <ReasonCell row={row} />
      <TableCell className="text-muted-foreground tabular-nums">
        {row.passedSteps}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {row.failedSteps}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDuration(row.durationMs ?? undefined)}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDateTime(row.startedAt)}
      </TableCell>
    </TableRow>
  );
}

/** 这一行的目录名：没目录、或目录已不在列表里（别处删了）都算「未分组」 */
function folderName(
  folderId: number | null,
  folderNames: ReadonlyMap<number, string>,
  t: TFunction,
): string {
  return (
    (folderId === null ? undefined : folderNames.get(folderId)) ??
    t("uitest:folder.ungrouped")
  );
}

/** 失败原因：类别文案；没有显示 —。运行级错误（error）非空时挂在这一格的 title 上 */
function ReasonCell({ row }: { row: UitestRunListRow }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <TableCell className="text-muted-foreground" title={row.error || undefined}>
      {row.failureCategory === null
        ? EMPTY_CELL
        : t(`uitest:failureHint_${row.failureCategory}`)}
    </TableCell>
  );
}

// —— 分页 ——

function RunsPagination({
  page,
  pages,
  total,
  onPrev,
  onNext,
}: {
  page: number;
  pages: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="runs-prev"
        className={cn("h-7", HOVER_CLASS)}
        disabled={page <= 1}
        onClick={onPrev}
      >
        <ChevronLeft aria-hidden="true" />
        {t("uitest:runs.prev")}
      </Button>
      <span
        data-testid="runs-page-info"
        className="text-xs text-muted-foreground tabular-nums"
      >
        {t("uitest:runs.pageInfo", { page, pages, total })}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="runs-next"
        className={cn("h-7", HOVER_CLASS)}
        disabled={page >= pages}
        onClick={onNext}
      >
        {t("uitest:runs.next")}
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}
