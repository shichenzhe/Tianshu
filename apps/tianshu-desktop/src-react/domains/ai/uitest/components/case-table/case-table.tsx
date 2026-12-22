// src-react/domains/ai/uitest/components/case-table/case-table.tsx
/**
 * 用例表格（DR 批1 Task 13，规格 2026-12-19 DR16–DR21）：<table> 语义。
 * 列：复选框、名称（第二行是标签与「团队只读」「不稳定」「已停用」徽标；停用
 * 的行名称变灰）、目录、优先级、步骤数、最近结果、近 10 次、耗时、最近运行、
 * 行操作（表头的读屏名是 table.columnActions「操作」——列头说的是这一列是
 * 什么，不是每行那个「⋯」按钮的名字，DR 批4 Task 14 / 台账 P3-70）。没有值的
 * 格显示「-」；目录已不存在的行落在「未分组」（目录名经 lib/display 的
 * folderName，与运行记录表共用——DR 批4 Task 12）。
 * - 可排序的列（名称 / 优先级 / 步骤 / 最近结果 / 最近运行）表头是按钮，点
 *   一下调 onSort（useCaseTable 的 toggleSort）；<th> 上带 aria-sort——当前列
 *   是 ascending / descending，其余可排序列是 none。空值恒在最后由
 *   lib/case-table 的 sortCases 保证。
 * - 最近结果格 data-testid="last-result-<id>"：StatusPill(row.lastRunStatus ??
 *   "never")——「运行中」不当成最近结果，正在运行的行在旁边另加一个转圈的
 *   「运行中」，上一次跑完的结果照旧显示（DR20）。近 10 次格是 LastRunsBar
 *   （statuses 已是新到旧，原样传）。耗时读运行统计的 lastDurationMs。
 * - 「最近结果」与「最近运行」两格可点（DR20，DR 批2 Task 9）：有最近一次
 *   运行（lastRunId 非空）时格里的徽标 / 时间包成按钮
 *   （data-testid="last-result-link-<id>" / "last-run-link-<id>"，两格自身是
 *   "last-result-<id>" / "last-run-<id>"），点了进那次运行的结果页，来路 state
 *   带用例 id——那次运行已被清理时结果页靠它给「打开用例」；点击不冒泡成
 *   「进详情」。两个按钮都有键盘焦点环；「最近运行」的按钮带 aria-label
 *   （时间是裸时间串，自己不说明是什么）。转圈的「运行中」不在按钮里
 *   ——进行中的那次运行还没写进 lastRunId，要看实时画面走运行记录页。
 * - 多选（DR21）：行复选框 data-testid="case-check-<id>"、表头 case-check-all
 *   （全选当前过滤结果，全选 / 半选 / 未选三态）。复选框与行尾按钮的点击不
 *   冒泡成「进详情」——在操作格上拦，Portal 里的菜单项、对话框里的点击沿
 *   React 树冒上来也一并拦住。
 * - 行点击进详情，团队只读行也能点进去（DR18）。用例名是指向详情页的链接
 *   （data-testid="case-name-link-<id>"，DR 批4 Task 14：键盘用户 Tab 到名称上回车
 *   即进详情）——链接自己拦掉冒泡，点名称时整行的导航不再发一次。行尾悬停（或
 *   键盘聚焦进来）露出「运行」与「⋯」（CaseRowMenu）；两处「运行」共用页面传
 *   下来的 launcher（runLauncher，hooks/use-run-launcher）在行里适配出的那份
 *   RunCaseAction：入口守卫、结局提示与跑完后的失效都在 launcher 里；行尾按钮
 *   在途用 aria-disabled + aria-busy 而不是原生 disabled（聚焦它的键盘用户不在
 *   运行开始时失焦，台账 P3-90），连点由 launcher 的入口守卫挡。
 * - 表头粘住（sticky）配的是分离边框模型，行分隔线挂在 td / th 上而不是 tr
 *   ——见表格处的说明；表头类串引 runs-classes 的 STICKY_HEADER_CLASS（DR 批4
 *   Task 12 起与运行记录表、凭据表共用一份）。jsdom 不应用 CSS，这条只有代码
 *   依据、待目视。
 * - 行是 memo 组件（DR 批1 终审修复）：行收的都是稳定引用（行对象、目录名
 *   表、运行统计、布尔值、稳定的 toggle 与 rowActions），输入没变的行在
 *   翻另一行的复选框、某一行自己开跑时不再重渲染——行里有复选框、菜单、
 *   对话框根和两处 JSON 解析，上百行时这是表格重渲染的大头。launcher 的在途
 *   集合（runningIds）在表里派生成 Set，行只收布尔值 launching 与引用稳定的
 *   runLauncher.run——于是一行开跑只有那一行重渲染。
 */
import {
  memo,
  useMemo,
  type AriaAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Ellipsis,
  Loader2,
  Play,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableBody,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import type {
  UitestCaseRow,
  UitestCaseRunStat,
  UitestFolderRow,
  UitestRunStatus,
} from "../../api/uitest.api";
import {
  caseTags,
  isPublished,
  toPriority,
  type CaseSort,
  type CaseSortKey,
} from "../../lib/case-table";
import { countSteps, folderName } from "../../lib/display";
import { RUNS_PATH } from "../../lib/run-list";
import type { RowSelection } from "../../hooks/use-row-selection";
import type { RunLauncher } from "../../hooks/use-run-launcher";
import { LastRunsBar } from "../last-runs-bar";
import { STICKY_HEADER_CLASS } from "../runs-classes";
import { StatusPill } from "../status-pill";
import {
  CaseRowMenu,
  type CaseRowActions,
  type RunCaseAction,
} from "./case-row-menu";

export interface CaseTableProps {
  rows: UitestCaseRow[];
  folders: UitestFolderRow[];
  statsById: ReadonlyMap<number, UitestCaseRunStat>;
  runningCaseIds: number[];
  sort: CaseSort;
  onSort: (key: CaseSortKey) => void;
  selection: RowSelection;
  /** 行菜单需要的页面上下文（工作空间、团队连接、复制与移动对话框的入口） */
  rowActions: CaseRowActions;
  /** 行尾「运行」与行菜单「运行」的共用出口（hooks/use-run-launcher） */
  runLauncher: RunLauncher;
}

const EMPTY_CELL = "-";
const NO_STATUSES: UitestRunStatus[] = [];

export function CaseTable({
  rows,
  folders,
  statsById,
  runningCaseIds,
  sort,
  onSort,
  selection,
  rowActions,
  runLauncher,
}: CaseTableProps) {
  const folderNames = useMemo(
    () => new Map(folders.map((folder) => [folder.id, folder.name])),
    [folders],
  );
  const runningIds = useMemo(() => new Set(runningCaseIds), [runningCaseIds]);
  // launcher 的在途集合 → 每行一个布尔值（集合变了才换新 Set；行是 memo 组件）
  const launchingIds = useMemo(
    () => new Set(runLauncher.runningIds),
    [runLauncher.runningIds],
  );
  // 表头复选框的三态：按当前过滤结果里被选中的行数算
  const selectedHere = rows.filter((row) =>
    selection.isSelected(row.id),
  ).length;
  const headChecked: boolean | "indeterminate" =
    selectedHere === 0
      ? false
      : selectedHere === rows.length
        ? true
        : "indeterminate";

  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border/50">
      {/* 粘住的表头要配分离边框模型：Tailwind preflight 给 table 的是
          border-collapse: collapse，粘住的 thead 的下边框会随滚动走掉。但
          分离模型里 tr 上的边框一律被忽略（CSS 2.1 §17.6.1），而表格基件
          （components/ui/table.tsx）的边框挂在 tr 上——所以这里把边框挪到
          单元格：关掉 tr 的边框，th / td 各带上同款 border-b（颜色照基件：
          表头 primary/10、表体 primary/8），末行的 td 去掉。基件本身不动 */}
      <table className="w-full caption-bottom text-sm border-separate border-spacing-0">
        <CaseTableHead
          sort={sort}
          onSort={onSort}
          allChecked={headChecked}
          onToggleAll={() => selection.toggleAll(rows.map((row) => row.id))}
        />
        <TableBody>
          {rows.map((row) => (
            <CaseTableRow
              key={row.id}
              row={row}
              folderNames={folderNames}
              stat={statsById.get(row.id)}
              running={runningIds.has(row.id)}
              selected={selection.isSelected(row.id)}
              onToggle={selection.toggle}
              launching={launchingIds.has(row.id)}
              runCase={runLauncher.run}
              rowActions={rowActions}
            />
          ))}
        </TableBody>
      </table>
    </div>
  );
}

// —— 表头 ——

function CaseTableHead({
  sort,
  onSort,
  allChecked,
  onToggleAll,
}: {
  sort: CaseSort;
  onSort: (key: CaseSortKey) => void;
  /** 表头复选框的三态（全选 / 半选 / 未选） */
  allChecked: boolean | "indeterminate";
  /** 表头复选框：全选或取消全选当前过滤结果 */
  onToggleAll: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <TableHeader className={STICKY_HEADER_CLASS}>
      <TableRow className="border-b-0 hover:bg-transparent">
        <TableHead className="w-10">
          <Checkbox
            data-testid="case-check-all"
            aria-label={t("uitest:table.selectAll")}
            checked={allChecked}
            onCheckedChange={onToggleAll}
          />
        </TableHead>
        <SortableHead
          label={t("uitest:table.columnCase")}
          column="name"
          sort={sort}
          onSort={onSort}
        />
        <TableHead>{t("uitest:table.columnFolder")}</TableHead>
        <SortableHead
          label={t("uitest:table.columnPriority")}
          column="priority"
          sort={sort}
          onSort={onSort}
        />
        <SortableHead
          label={t("uitest:table.columnSteps")}
          column="steps"
          sort={sort}
          onSort={onSort}
        />
        <SortableHead
          label={t("uitest:table.columnLastResult")}
          column="lastStatus"
          sort={sort}
          onSort={onSort}
        />
        <TableHead>{t("uitest:table.columnLastRuns")}</TableHead>
        <TableHead>{t("uitest:table.columnDuration")}</TableHead>
        <SortableHead
          label={t("uitest:table.columnLastRunAt")}
          column="lastRunAt"
          sort={sort}
          onSort={onSort}
        />
        <TableHead className="w-20">
          <span className="sr-only">{t("uitest:table.columnActions")}</span>
        </TableHead>
      </TableRow>
    </TableHeader>
  );
}

function SortableHead({
  label,
  column,
  sort,
  onSort,
}: {
  label: string;
  column: Exclude<CaseSortKey, "default">;
  sort: CaseSort;
  onSort: (key: CaseSortKey) => void;
}) {
  const active = sort.key === column;
  const ariaSort: AriaAttributes["aria-sort"] = !active
    ? "none"
    : sort.dir === "asc"
      ? "ascending"
      : "descending";
  return (
    <TableHead aria-sort={ariaSort} className="p-0">
      <button
        type="button"
        data-testid={`sort-${column}`}
        onClick={() => onSort(column)}
        className="flex h-10 w-full cursor-pointer items-center gap-1 px-2 text-left text-xs font-medium uppercase tracking-wide text-primary/70 hover:text-primary"
      >
        {label}
        <SortIcon active={active} dir={sort.dir} />
      </button>
    </TableHead>
  );
}

/** 排序指示：没排的列是淡的上下箭头，排了的列是朝上（升序）或朝下（降序） */
function SortIcon({ active, dir }: { active: boolean; dir: CaseSort["dir"] }) {
  if (!active) {
    return (
      <ChevronsUpDown className="size-3.5 opacity-40" aria-hidden="true" />
    );
  }
  return dir === "asc" ? (
    <ArrowUp className="size-3.5" aria-hidden="true" />
  ) : (
    <ArrowDown className="size-3.5" aria-hidden="true" />
  );
}

// —— 行 ——

interface CaseTableRowProps {
  row: UitestCaseRow;
  folderNames: ReadonlyMap<number, string>;
  stat: UitestCaseRunStat | undefined;
  running: boolean;
  selected: boolean;
  /** 行复选框：切换这一行的选中（useRowSelection 的 toggle，引用稳定） */
  onToggle: (id: number) => void;
  /** 这一行发起的运行还没跑完（在 launcher 的在途集合里） */
  launching: boolean;
  /** 发起这一行的运行（launcher 的 run，引用稳定）；在途时由 launcher 的入口
   *  守卫挡下 */
  runCase: RunLauncher["run"];
  rowActions: CaseRowActions;
}

/** 行内的点击不冒泡成「进详情」 */
function stopRowClick(event: MouseEvent<HTMLElement>): void {
  event.stopPropagation();
}

/** 表体行的边框挂在单元格上（分离边框模型不看 tr 的边框——见表格处的说明）；
 *  末行的 td 不带下边框 */
const BODY_ROW_BORDER_CLASS =
  "border-b-0 [&_td]:border-b [&_td]:border-primary/8 [&:last-child_td]:border-b-0";

const CaseTableRow = memo(function CaseTableRow({
  row,
  folderNames,
  stat,
  running,
  selected,
  onToggle,
  launching,
  runCase,
  rowActions,
}: CaseTableRowProps) {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  // 行尾按钮与菜单共用的那一份：从 launcher 适配出来——在途状态是布尔值、run 是
  // 稳定引用，只有这一行的在途变了它才换新（其余行的 memo 不受影响）
  const run = useMemo<RunCaseAction>(
    () => ({
      running: launching,
      run: async () => {
        await runCase(row.id);
      },
    }),
    [launching, runCase, row.id],
  );
  const priority = toPriority(row.priority);
  return (
    <TableRow
      data-testid={`case-row-${row.id}`}
      className={cn("group cursor-pointer", BODY_ROW_BORDER_CLASS)}
      onClick={() => navigate(`/module/ai/uitest/case/${row.id}`)}
    >
      <TableCell className="w-10" onClick={stopRowClick}>
        <Checkbox
          data-testid={`case-check-${row.id}`}
          aria-label={row.name}
          checked={selected}
          onCheckedChange={() => onToggle(row.id)}
        />
      </TableCell>
      <NameCell row={row} flaky={stat?.flaky === true} />
      <TableCell className="max-w-[160px] truncate text-muted-foreground">
        {folderName(row.folderId, folderNames, t)}
      </TableCell>
      <TableCell className="text-muted-foreground">
        {priority === null ? EMPTY_CELL : t(`uitest:priority.p${priority}`)}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {t("uitest:table.stepsCount", { count: countSteps(row.stepsJson) })}
      </TableCell>
      <LastResultCell row={row} running={running} />
      <TableCell>
        <LastRunsBar statuses={stat?.statuses ?? NO_STATUSES} />
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDuration(stat?.lastDurationMs ?? undefined)}
      </TableCell>
      <TableCell
        data-testid={`last-run-${row.id}`}
        className="text-muted-foreground tabular-nums"
      >
        <LastRunLink
          row={row}
          testId={`last-run-link-${row.id}`}
          label={t("uitest:list.lastRunLinkLabel")}
        >
          {row.lastRunAt === null ? EMPTY_CELL : formatDateTime(row.lastRunAt)}
        </LastRunLink>
      </TableCell>
      <RowActionsCell row={row} run={run} rowActions={rowActions} />
    </TableRow>
  );
});

/** 名称格：第一行名称是指向详情页的链接（停用的行变灰），第二行标签与徽标。
 *  链接自己拦掉冒泡——整行的 onClick 留给鼠标点行上别处，点名称不导航两次 */
function NameCell({ row, flaky }: { row: UitestCaseRow; flaky: boolean }) {
  return (
    <TableCell className="max-w-[280px]">
      <Link
        to={`/module/ai/uitest/case/${row.id}`}
        data-testid={`case-name-link-${row.id}`}
        className={cn(
          "block truncate font-medium text-foreground hover:text-primary hover:underline",
          !row.enabled && "text-muted-foreground",
        )}
        title={row.name}
        onClick={stopRowClick}
      >
        {row.name}
      </Link>
      <RowBadges row={row} flaky={flaky} />
    </TableCell>
  );
}

/** 名称下的标签与徽标：团队只读、不稳定、已停用；一个都没有时不占高度 */
function RowBadges({ row, flaky }: { row: UitestCaseRow; flaky: boolean }) {
  const { t } = useTranslation(["uitest"]);
  // 与搜索 / 标签筛选同一批标签（去空格、去重）：重复标签只出一个徽标
  const tags = caseTags(row);
  const published = isPublished(row);
  if (tags.length === 0 && !published && !flaky && row.enabled) return null;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-1">
      {published && (
        <Badge
          data-testid="team-readonly-badge"
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t("uitest:list.teamReadonlyBadge")}
        </Badge>
      )}
      {flaky && <StatusPill status="flaky" />}
      {!row.enabled && (
        <Badge variant="outline" className="px-1.5 py-0 text-muted-foreground">
          {t("uitest:table.disabledBadge")}
        </Badge>
      )}
      {tags.map((tag) => (
        <Badge
          key={tag}
          variant="secondary"
          className="px-1.5 py-0 font-normal"
        >
          {tag}
        </Badge>
      ))}
    </div>
  );
}

/** 「最近结果」与「最近运行」两格共用的跳转（DR20）：有最近一次运行
 *  （lastRunId 非空）就把内容包成进那次运行结果页的按钮，没有就原样渲染
 *  （从未跑过的行两格都不可点）。点击不冒泡成「进详情」。键盘焦点环两格
 *  都有；可访问名只有「最近运行」格给 label（时间是裸时间串，自己不说明是
 *  什么）——「最近结果」格的名字就是徽标文字（通过 / 失败），不另给 */
function LastRunLink({
  row,
  testId,
  label,
  children,
}: {
  row: UitestCaseRow;
  testId: string;
  /** 按钮的可访问名（aria-label）；不给就用内容 */
  label?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const runId = row.lastRunId;
  if (runId === null) return children;
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      className="cursor-pointer rounded hover:text-primary focus-visible:ring-1 focus-visible:ring-primary"
      onClick={(event) => {
        stopRowClick(event);
        navigate(`${RUNS_PATH}/${runId}`, { state: { caseId: row.id } });
      }}
    >
      {children}
    </button>
  );
}

/** 最近结果：上一次跑完的结果（有最近一次运行时可点进那次运行，DR20）；
 *  正在运行时旁边另加转圈的「运行中」——它不在按钮里 */
function LastResultCell({
  row,
  running,
}: {
  row: UitestCaseRow;
  running: boolean;
}) {
  return (
    <TableCell data-testid={`last-result-${row.id}`}>
      <div className="flex items-center gap-1.5">
        <LastRunLink row={row} testId={`last-result-link-${row.id}`}>
          <StatusPill status={row.lastRunStatus ?? "never"} />
        </LastRunLink>
        {running && <StatusPill status="running" />}
      </div>
    </TableCell>
  );
}

/** 行操作格：悬停这一行或键盘聚焦进来才露出的「运行」与「⋯」；菜单开着
 *  时焦点在 Portal 里的菜单项上（不在这一格内），触发器带 data-state=open，
 *  菜单开着期间保持露出（DR 批1 终审修复）。行级操作在途期间同样保持露出
 *  ——aria-busy 在「⋯」触发器上（P3-87），行内「运行」在途时在「运行」按钮上
 *  （同一句 has-[[aria-busy=true]] 盖到）；jsdom 不应用 CSS，真浏览器效果待目视 */
function RowActionsCell({
  row,
  run,
  rowActions,
}: {
  row: UitestCaseRow;
  run: RunCaseAction;
  rowActions: CaseRowActions;
}) {
  const { t } = useTranslation(["uitest"]);
  const runLabel = t("uitest:rowMenu.run");
  const buttonClass = "h-7 w-7 hover:bg-primary-subtle hover:text-primary";
  return (
    <TableCell className="w-20" onClick={stopRowClick}>
      <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 has-[[aria-busy=true]]:opacity-100">
        {/* 「运行」在途不用原生 disabled（P3-90）：聚焦它的键盘用户不在运行开始时
            失焦，连点由 launcher 的入口守卫挡；Button 基类只有 disabled: 的禁用
            外观，这里补 aria-: 的同款 */}
        <IconTooltip label={runLabel}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(buttonClass, "aria-disabled:opacity-50")}
            aria-label={runLabel}
            aria-disabled={run.running ? true : undefined}
            aria-busy={run.running ? true : undefined}
            onClick={() => void run.run()}
          >
            {run.running ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Play aria-hidden="true" />
            )}
          </Button>
        </IconTooltip>
        {/* 「⋯」触发器在途时带 aria-disabled（不用原生 disabled，理由见
            case-row-menu.tsx）：Button 基类只有 disabled: 的禁用外观，这里补
            aria-: 的同款 */}
        <CaseRowMenu row={row} run={run} {...rowActions}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              buttonClass,
              "aria-disabled:pointer-events-none aria-disabled:opacity-50",
            )}
            aria-label={t("uitest:table.rowMenu")}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </CaseRowMenu>
      </div>
    </TableCell>
  );
}
