// src-react/domains/ai/uitest/views/CaseListView.tsx
/**
 * 用例页（DR 批1 Task 13 重建，规格 2026-12-19 DR14–DR21、DR24、DR27、DR28、
 * DR71；Task 14 接上批量条与批量运行进度，DR22、DR23、DR69）：左栏目录树
 * （宽约 220px，可收起，状态经 useFolderTreeCollapsed 记在 localStorage）
 * + 右栏：顶部是批量运行进度条（有批量在跑才出），其下统计条、工具条、
 * 批量条、表格。自 DR 批1 起不再写旧的 zustand 用例 store（DR71——那个
 * 文件已随 DR 批3 Task 15 删除）。
 * - 取数、派生与多选在 useCaseTable，视图状态（目录范围、筛选、统计条、排序）在
 *   地址上（DR 批4 Task 12，useCaseListView——刷新、深链接、从详情页返回都保持，
 *   写入一律 replace）；页面把两处接起来：`const view = useCaseListView();
 *   const table = useCaseTable(view)`。这里只做四态切换与对话框编排。加载中 /
 *   出错态占满整块（目录树也不出）：
 *   首次加载失败的查询进出错态——「用例加载失败：原因」加「重试」，不静默
 *   伪装成空态；已有数据时后台重拉失败（运行结束后的失效重拉等）不进出
 *   错态，表格与进度条留在原处，只 toast 一次原因（同一原因再失败一次再
 *   提示一次——点「刷新」失败不能像没反应）。
 * - 空态两种（DR27）：目录范围里一个用例都没有（也没有筛选在生效）——图标、
 *   「还没有用例」、「新建用例」、一行提示、「去新建任务」链接，外加「刷新」
 *   （工具条随表格缺席，否则远程 / 他处新建的用例在本页没有手动重拉的手段）——这一种
 *   是 components/no-cases-state 的 NoCasesState（DR 批4 Task 7 起与概览页共用）；
 *   筛选或统计条把行筛光了——「没有符合条件的用例」加「清除筛选」。
 * - 统计条：全部 / 通过 / 失败 / 运行中（为 0 时不显示）/ 未运行 / 不稳定，
 *   计数按目录范围内的全部行算（不受搜索和筛选影响）；点亮的一格再点一次
 *   回到全部。
 * - 对话框：「新建用例 ▾」与空态的「新建用例」开新建对话框（目录取目录树
 *   当前选中的目录）；「复制用例…」开复制对话框——源用例默认是当前行，从
 *   工具条进来没有当前行；候选必须是未过滤的全量行（传筛选后的行会让源用例
 *   下拉列不全）；「移动到…」的对话框放在页面这一层，行菜单与批量条共用
 *   同一个（批量移动成功后经 onMoved 清空已选）。
 * - 对话框关框后还焦点（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：对话框经
 *   hooks/use-return-focus 还焦点；经菜单项打开的（工具条「新建用例 ▾」的两个
 *   菜单项、行菜单的复制 / 移动）由入口把触发器随 options.returnFocusTo 传进来、
 *   随开合状态存着——工具条下拉的触发器由这里持有（createMenuRef /
 *   duplicateMenuRef），行菜单的是它自己的 triggerRef；空态「新建用例」与批量条
 *   的按钮是普通按钮，不传、走缺省。
 * - 批量条（DR22）与进度条（DR23）的行为在 useBatchActions 与
 *   batch-run.store：运行 / 移动到… / 优先级… / 启用 / 停用 / 删除；团队
 *   只读行不参与启用、停用、删除（执行后提示跳过了几个），移动与优先级照常
 *   生效；一个在途标志管全部操作，在途时批量条按钮禁用。进度条挂在右栏
 *   顶部、不随空态分支卸载——切到一个没有用例的目录时正在跑的批量照样看得见；
 *   加载 / 出错态同样在（出错态下只能先点「重试」等列表恢复，正在跑的批量
 *   不能因此没有「停止」）。
 * - 目录树收起且范围不是「全部用例」时，工具条上给一枚「目录：X ✕」范围
 *   标签（收起后没有别处写着表格显示的是哪个目录）。
 * - 「清除筛选」只清搜索与四个筛选条件、统计条回「全部」；目录范围与排序不动
 *   （view.clearFilter）——搜索框随地址上的搜索词清空。
 * - 发布 / 同步的目标连接取自 hooks/use-team-conn-id 的 useTeamConnId
 *   （["server","connections"]，DR 批3 Task 10 起与用例详情页共用），经
 *   rowActions 传给每一行的菜单。
 * - 行内「运行」（DR23，DR 批4 Task 14）：右栏持有一份 launcher
 *   （useRowRunLauncher——hooks/use-run-launcher，概览「需要关注」行共用同一个
 *   hook），经 CaseTable 的 runLauncher 下传；入口守卫、结局提示在 launcher 里，
 *   跑完在这里失效用例列表（最近结果在行上）与运行统计（近 10 次）。
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleAlert, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { CreateCaseDialog } from "../components/case-table/create-case-dialog";
import { DuplicateCaseDialog } from "../components/case-table/duplicate-case-dialog";
import {
  FolderTree,
  useFolderTreeCollapsed,
} from "../components/case-table/folder-tree";
import { MoveToDialog } from "../components/case-table/move-to-dialog";
import { PriorityDialog } from "../components/case-table/priority-dialog";
import { BatchBar } from "../components/case-table/batch-bar";
import { BatchProgressBar } from "../components/case-table/batch-progress-bar";
import type { CaseRowActions } from "../components/case-table/case-row-menu";
import { CaseTable } from "../components/case-table/case-table";
import { CaseToolbar } from "../components/case-table/case-toolbar";
import { useConfirm } from "../components/confirm-dialog";
import { EmptyState } from "../components/empty-state";
import { NoCasesState } from "../components/no-cases-state";
import { StatChips, type Chip } from "../components/stat-chips";
import { HOVER_CLASS } from "../components/ui-classes";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestFolderRow,
  type UitestPriority,
} from "../api/uitest.api";
import { useBatchRunStore } from "../store/batch-run.store";
import {
  isPublished,
  toPriority,
  type CaseFilter,
  type CaseSummary,
  type FolderScope,
  type HealthChip,
} from "../lib/case-table";
import { useCaseTable, type UseCaseTableResult } from "../hooks/use-case-table";
import {
  useCaseListView,
  type CaseListViewState,
} from "../hooks/use-case-list-view";
import { useBackgroundFailureNotice } from "../hooks/use-background-failure-notice";
import { invalidateAfterCaseWrite } from "../hooks/invalidate-after-case-write";
import { useRunLauncher, type RunLauncher } from "../hooks/use-run-launcher";
import type { ReturnFocusTarget } from "../hooks/use-return-focus";
import { useTeamConnId } from "../hooks/use-team-conn-id";

export default function CaseListView() {
  // 视图状态在地址上；表格的取数、派生与多选读它
  const view = useCaseListView();
  const table = useCaseTable(view);
  const [collapsed, setCollapsed] = useFolderTreeCollapsed();
  const teamConnId = useTeamConnId();
  useBackgroundFailureNotice(table.backgroundError, "uitest:list.loadFailed");

  // 加载 / 出错态占满整块（目录树也不出），进度条仍挂在顶部
  if (table.loading) {
    return (
      <FullState cases={table.cases}>
        <LoadingState />
      </FullState>
    );
  }
  if (table.error !== null) {
    return (
      <FullState cases={table.cases}>
        <ErrorState
          message={table.error}
          onRetry={() => void table.refetch()}
        />
      </FullState>
    );
  }
  return (
    <div className="flex min-h-0 flex-1">
      {/* 一个工作空间都没有时目录树无事可做，不出 */}
      {table.workspaceId !== undefined && (
        <aside
          className={cn(
            "shrink-0 overflow-y-auto border-r border-border/50 p-2",
            !collapsed && "w-[220px]",
          )}
        >
          <FolderTree
            workspaceId={table.workspaceId}
            folders={table.folders}
            cases={table.cases}
            selected={table.scope}
            onSelect={table.setScope}
            collapsed={collapsed}
            onCollapsedChange={setCollapsed}
          />
        </aside>
      )}
      <CaseListPane
        table={table}
        view={view}
        teamConnId={teamConnId}
        folderTreeCollapsed={collapsed}
      />
    </div>
  );
}

/** 加载 / 出错态的壳：占满整块，顶部仍是批量运行进度条（DR23——进度条不随
 *  页面形态卸载；这两个状态下 cases 是空的，进度条只丢名称不丢功能） */
function FullState({
  cases,
  children,
}: {
  cases: UitestCaseRow[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <BatchProgressBar cases={cases} />
      {children}
    </div>
  );
}

/** 工具条的筛选有没有条件在生效（空白搜索等于没搜） */
function isFilterActive(filter: CaseFilter): boolean {
  return (
    filter.search.trim() !== "" ||
    filter.priorities.length > 0 ||
    filter.tags.length > 0 ||
    filter.onlyTeam ||
    filter.onlyPrivate
  );
}

/** 统计条的各格（DR14）：运行中为 0 时不显示这一格 */
function healthChips(summary: CaseSummary, t: TFunction): Chip[] {
  return [
    { key: "all", label: t("uitest:chips.all"), count: summary.total },
    { key: "passed", label: t("uitest:chips.passed"), count: summary.passed },
    { key: "failed", label: t("uitest:chips.failed"), count: summary.failed },
    ...(summary.running > 0
      ? [
          {
            key: "running",
            label: t("uitest:chips.running"),
            count: summary.running,
          },
        ]
      : []),
    { key: "never", label: t("uitest:chips.never"), count: summary.never },
    { key: "flaky", label: t("uitest:chips.flaky"), count: summary.flaky },
  ];
}

/** 页面层对话框的开合：对象 = 开着，带着关框后焦点还给谁（裁定 B4-22）。入口
 *  传了就随开合状态一起存着——经菜单项打开时是「⋯」或工具条下拉的触发器；
 *  没传是 undefined，对话框的 useReturnFocus 走缺省 */
interface DialogRequest {
  returnFocusTo?: ReturnFocusTarget;
}

/** 「移动到…」对话框的开合：要移动的用例 id 与移动成功后的回调（批量条借它
 *  清空已选；行菜单没有） */
interface MoveRequest extends DialogRequest {
  ids: number[];
  onMoved: (() => void) | null;
}

/** 复制用例对话框的开合：源用例——从行菜单进来是那一行，从工具条进来没有当前行
 *  （source 为 null，由用户在下拉里选） */
interface DuplicateRequest extends DialogRequest {
  source: UitestCaseRow | null;
}

/** 打开对话框的入口入参：returnFocusTo 是关框后焦点还给谁，不给走缺省 */
interface DialogOpenOptions {
  returnFocusTo?: ReturnFocusTarget;
}

/** 页面的三个对话框与行菜单要的入口。复制与移动的对话框开在这一层：复制要
 *  全量行做源下拉（传筛选后的行会让下拉列不全）；移动对话框批量条也要用，
 *  行菜单与批量条共用同一个（openMove 给 id 与成功回调） */
function useCaseDialogs(workspaceId: number, teamConnId: string | null) {
  const [create, setCreate] = useState<DialogRequest | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateRequest | null>(null);
  const [move, setMove] = useState<MoveRequest | null>(null);
  const openMove = useCallback(
    (ids: number[], onMoved?: () => void, options?: DialogOpenOptions): void =>
      setMove({
        ids,
        onMoved: onMoved ?? null,
        returnFocusTo: options?.returnFocusTo,
      }),
    [],
  );
  const rowActions = useMemo<CaseRowActions>(
    () => ({
      workspaceId,
      teamConnId,
      onDuplicate: (row, options) =>
        setDuplicate({ source: row, returnFocusTo: options?.returnFocusTo }),
      onMove: (row, options) => openMove([row.id], undefined, options),
    }),
    [workspaceId, teamConnId, openMove],
  );
  return {
    rowActions,
    openCreate: (options?: DialogOpenOptions): void =>
      setCreate({ returnFocusTo: options?.returnFocusTo }),
    openDuplicate: (
      source: UitestCaseRow | null,
      options?: DialogOpenOptions,
    ): void => setDuplicate({ source, returnFocusTo: options?.returnFocusTo }),
    create: {
      open: create !== null,
      onOpenChange: (open: boolean) => {
        if (!open) setCreate(null);
      },
      returnFocusTo: create?.returnFocusTo,
    },
    duplicate,
    setDuplicate,
    move,
    openMove,
    closeMove: () => setMove(null),
  };
}

// —— 行内「运行」 ——

/** 行内「运行」的共用出口（DR 批4 Task 14）：入口守卫与结局提示在 launcher 里
 *  （hooks/use-run-launcher），这里只给跑完之后的收尾——失效用例列表（最近结果
 *  在行上）与运行统计（近 10 次）。右栏持有一份，经 CaseTable 下传给每一行 */
function useRowRunLauncher(): RunLauncher {
  const queryClient = useQueryClient();
  return useRunLauncher({
    onFinished: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] }),
        queryClient.invalidateQueries({ queryKey: ["uitest", "runStats"] }),
      ]);
    },
  });
}

// —— 批量条的行为 ——

/** 选中行里要删的私有用例（团队只读行不删，R69）与被跳过的团队只读行数 */
function splitByOwnership(rows: UitestCaseRow[]): {
  privateRows: UitestCaseRow[];
  teamCount: number;
} {
  const privateRows = rows.filter((row) => !isPublished(row));
  return { privateRows, teamCount: rows.length - privateRows.length };
}

/** 选中各行共有的优先级（批量改优先级的初值）：各行一致（含都是「未设置」）
 *  就是那一个；不一致返回 undefined——对话框不预选、「确定」禁用到用户选了
 *  一个值（预选「未设置」的话，手滑一点确定会把它们全清成未设置） */
function sharedPriority(
  rows: UitestCaseRow[],
): UitestPriority | null | undefined {
  const first = rows.length > 0 ? toPriority(rows[0]!.priority) : null;
  return rows.every((row) => toPriority(row.priority) === first)
    ? first
    : undefined;
}

/** 逐个删除的结果：删掉的个数；第一个失败就停（后面的不再发） */
interface DeleteOutcome {
  deleted: number;
  failure: { cause: unknown } | null;
}

async function deleteEach(rows: UitestCaseRow[]): Promise<DeleteOutcome> {
  let deleted = 0;
  for (const row of rows) {
    try {
      if ((await UitestApi.caseDelete(row.id)) === 1) deleted += 1;
    } catch (cause) {
      return { deleted, failure: { cause } };
    }
  }
  return { deleted, failure: null };
}

interface BatchActionsDeps {
  table: UseCaseTableResult;
  /** 打开页面层的「移动到…」对话框（成功后回调） */
  openMove: (ids: number[], onMoved?: () => void) => void;
}

/** 批量条各按钮的行为（DR22）。改动用例的操作（移动、优先级、启停、删除）
 *  成功后失效用例列表并清空已选（删除还连带运行列表——删用例级联删运行行，
 *  invalidateAfterCaseWrite）；运行只是发起，选择保留。
 *  - 一个在途标志（busy）管全部操作：useConfirm 一确认就关框，删除逐个进行
 *    期间批量条按钮就是唯一的闸——在途时禁用，防连点再发一批。
 *  - 运行：runMany 的 invoke 挂到整批结束才返回，界面上的进度与结果提示
 *    一律走 uitest:batchProgress 事件（batch-run.store）；这里的 reject 只
 *    处理「没能发起」（如已有批量运行在进行中）。
 *  - 团队只读行：启用、停用的 id 原样交给主进程，由它计入 skipped；删除只
 *    对私有用例逐个发；移动与优先级对全部已选行生效、没有跳过。 */
function useBatchActions({ table, openMove }: BatchActionsDeps) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  // 「运行」正在发起：从点下到 invoke 落定（挂到整批结束）
  const [starting, setStarting] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  // 只订一个布尔值：每个 started / finished 事件都换新的 progress 对象，订
  // 整个对象会让面板层连同表格逐事件重渲染；进度条自己去读它要的
  const batchRunning = useBatchRunStore((state) => state.progress !== null);
  const { selected: selectedIds, clear } = table.selection;
  const selectedRows = useMemo(
    () => rowsOf(table.cases, selectedIds),
    [table.cases, selectedIds],
  );

  /** 启停成功后的收尾：失效用例列表、清空已选 */
  async function settle(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
    clear();
  }

  function reportFailure(cause: unknown): void {
    toast.error(t("uitest:list.actionFailed", { message: mapIpcError(cause) }));
  }

  function notifySkipped(count: number): void {
    if (count > 0) toast.info(t("uitest:batch.skippedTeam", { count }));
  }

  /** 发起批量运行（主进程同一时间只许一个手动批量——「运行」在已有批量在跑时
   *  不可用，见 batch-bar.tsx；发起失败与其它批量操作同一句提示） */
  async function run(): Promise<void> {
    setStarting(true);
    try {
      await UitestApi.runMany(selectedIds);
    } catch (cause) {
      reportFailure(cause);
    } finally {
      setStarting(false);
    }
  }

  /** 批量启停：主进程逐个写、不回滚，中途失败时已改的行库里已变——catch 里
   *  也失效列表，界面才不会停在旧值 */
  async function setEnabled(enabled: boolean): Promise<void> {
    setBusy(true);
    try {
      const { skipped } = await UitestApi.caseSetEnabled({
        caseIds: selectedIds,
        enabled,
      });
      notifySkipped(skipped);
      await settle();
    } catch (cause) {
      reportFailure(cause);
      await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
    } finally {
      setBusy(false);
    }
  }

  /** 删除前确认（红色确定）：标题与后果都按要删的私有用例数写 */
  async function confirmDelete(count: number): Promise<boolean> {
    return confirm({
      title: t("uitest:batch.deleteTitle", { count }),
      description: t("uitest:batch.deleteBody", { count }),
      destructive: true,
    });
  }

  /** 删除之后的收尾：失效用例列表与运行列表（删用例级联删运行行——不走 settle，
   *  启停用不着动运行列表）、清空已选、跳过提示；全部删掉报删了几个，中途失败报
   *  原因（已删掉的那几个不能再留在表格里） */
  async function reportDeleted(
    outcome: DeleteOutcome,
    teamCount: number,
  ): Promise<void> {
    await invalidateAfterCaseWrite(queryClient);
    clear();
    notifySkipped(teamCount);
    if (outcome.failure === null) {
      toast.success(t("uitest:batch.toastDeleted", { count: outcome.deleted }));
    } else {
      reportFailure(outcome.failure.cause);
    }
  }

  async function remove(): Promise<void> {
    const { privateRows, teamCount } = splitByOwnership(selectedRows);
    // 没有可删的行：不出「删除 0 个用例」的确认框，只提示跳过了几个
    if (privateRows.length === 0) {
      notifySkipped(teamCount);
      return;
    }
    if (!(await confirmDelete(privateRows.length))) return;
    setBusy(true);
    try {
      await reportDeleted(await deleteEach(privateRows), teamCount);
    } finally {
      setBusy(false);
    }
  }

  const priorityDialog = (
    <PriorityDialog
      open={priorityOpen}
      onOpenChange={setPriorityOpen}
      workspaceId={table.workspaceId ?? 0}
      caseIds={selectedIds}
      initial={sharedPriority(selectedRows)}
      onApplied={clear}
    />
  );

  return {
    busy,
    running: starting || batchRunning,
    // 「运行」不可用的原因只在「已有批量在跑」时给（批量条渲染成一行内联
    // 文字）；自己正在发起是另一回事
    runHint: batchRunning ? t("uitest:batch.runningHint") : null,
    count: selectedIds.length,
    hasTeamRows: selectedRows.some(isPublished),
    handlers: {
      onRun: () => void run(),
      onMove: () => openMove(selectedIds, clear),
      onPriority: () => setPriorityOpen(true),
      onEnable: () => void setEnabled(true),
      onDisable: () => void setEnabled(false),
      onDelete: () => void remove(),
      onClear: clear,
    },
    priorityDialog,
    confirmDialog: dialog,
  };
}

/** 用例列表里被选中的行（按 id 查；选中的 id 已不在列表里的不算——useCaseTable
 *  的 selection.retain 已经把这类 id 剪掉，这里的过滤只是按 id 取行） */
function rowsOf(cases: UitestCaseRow[], ids: number[]): UitestCaseRow[] {
  const wanted = new Set(ids);
  return cases.filter((row) => wanted.has(row.id));
}

/** 目录树收起时工具条上范围标签的文字：选中目录的名称；「未分组」。「全部
 *  用例」不出；目录已不在列表里（生效的范围随即回落「全部用例」）也不出 */
function scopeChipName(
  scope: FolderScope,
  folders: UitestFolderRow[],
  t: TFunction,
): string | null {
  if (scope === "none") return t("uitest:folder.ungrouped");
  if (typeof scope !== "number") return null;
  return folders.find((folder) => folder.id === scope)?.name ?? null;
}

/** 右栏：统计条、工具条、批量条、表格与两个空态；批量运行进度条在右栏顶部、
 *  两种页面形态之外（加载 / 出错态由 CaseListView 的 FullState 挂同一个）。
 *  view 是地址上的视图状态：搜索框的文字与输入法回调、清除筛选从这里取 */
function CaseListPane({
  table,
  view,
  teamConnId,
  folderTreeCollapsed,
}: {
  table: UseCaseTableResult;
  view: CaseListViewState;
  teamConnId: string | null;
  folderTreeCollapsed: boolean;
}) {
  const { t } = useTranslation(["uitest"]);
  // 对话框只在有工作空间时开得了（没有工作空间时「新建用例」禁用）
  const workspaceId = table.workspaceId ?? 0;
  // 工具条「新建用例 ▾」触发器的元素：经它的两个菜单项打开的对话框关框后焦点
  // 还到它（裁定 B4-22——菜单项选中那一刻聚焦的是即将卸载的菜单项）。空态的
  // 「新建用例」是普通按钮、工具条也不在，不走它们
  const createMenuRef = useRef<HTMLButtonElement>(null);
  const duplicateMenuRef = useRef<HTMLButtonElement>(null);
  const dialogs = useCaseDialogs(workspaceId, teamConnId);
  const batch = useBatchActions({ table, openMove: dialogs.openMove });
  const runLauncher = useRowRunLauncher();
  const filterActive = isFilterActive(table.filter) || table.chip !== "all";
  const refresh = () => void table.refetch();
  const scopeName = folderTreeCollapsed
    ? scopeChipName(table.scope, table.folders, t)
    : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3">
      {/* 进度条放在两种页面形态之外：切到一个没有用例的目录（落到空态）时
          正在跑的批量不能跟着消失（DR23——回到页面时进度条还在） */}
      <BatchProgressBar cases={table.cases} />
      {table.rows.length === 0 && !filterActive ? (
        <NoCasesState
          canCreate={table.workspaceId !== undefined}
          fetching={table.fetching}
          onRefresh={refresh}
          // 普通按钮打开：不传触发器，对话框自己记（包一层——onClick 的事件对象
          // 不能被当成 options 传进去）
          onCreate={() => dialogs.openCreate()}
        />
      ) : (
        <>
          <StatChips
            chips={healthChips(table.summary, t)}
            active={table.chip}
            onChange={(key) =>
              table.setChip(key === null ? "all" : (key as HealthChip))
            }
          />
          <CaseToolbar
            filter={table.filter}
            onFilterChange={table.setFilter}
            searchText={view.text}
            onSearchChange={view.onChange}
            onSearchCompositionStart={view.onCompositionStart}
            onSearchCompositionEnd={view.onCompositionEnd}
            onSearchBlur={view.onBlur}
            tagOptions={table.tagOptions}
            count={table.rows.length}
            fetching={table.fetching}
            onRefresh={refresh}
            canCreate={table.workspaceId !== undefined}
            onCreateBlank={() =>
              dialogs.openCreate({ returnFocusTo: createMenuRef })
            }
            onCreateDuplicate={() =>
              dialogs.openDuplicate(null, {
                returnFocusTo: duplicateMenuRef,
              })
            }
            createMenuRef={createMenuRef}
            duplicateMenuRef={duplicateMenuRef}
            scopeName={scopeName}
            onClearScope={() => table.setScope("all")}
          />
          {/* 表格之上：批量条（有选中行才出） */}
          <BatchBar
            count={batch.count}
            hasTeamRows={batch.hasTeamRows}
            busy={batch.busy}
            running={batch.running}
            runHint={batch.runHint}
            {...batch.handlers}
          />
          {table.rows.length === 0 ? (
            <NoMatchState onClear={view.clearFilter} />
          ) : (
            <CaseTable
              rows={table.rows}
              folders={table.folders}
              statsById={table.statsById}
              runningCaseIds={table.runningCaseIds}
              sort={table.sort}
              onSort={table.toggleSort}
              selection={table.selection}
              rowActions={dialogs.rowActions}
              runLauncher={runLauncher}
            />
          )}
        </>
      )}
      <CaseDialogs dialogs={dialogs} table={table} workspaceId={workspaceId} />
      {batch.priorityDialog}
      {batch.confirmDialog}
    </div>
  );
}

function CaseDialogs({
  dialogs,
  table,
  workspaceId,
}: {
  dialogs: ReturnType<typeof useCaseDialogs>;
  table: UseCaseTableResult;
  workspaceId: number;
}) {
  return (
    <>
      <CreateCaseDialog
        {...dialogs.create}
        workspaceId={workspaceId}
        defaultFolderId={typeof table.scope === "number" ? table.scope : null}
      />
      <DuplicateCaseDialog
        open={dialogs.duplicate !== null}
        onOpenChange={(open) => {
          if (!open) dialogs.setDuplicate(null);
        }}
        returnFocusTo={dialogs.duplicate?.returnFocusTo}
        source={dialogs.duplicate?.source ?? null}
        cases={table.cases}
        workspaceId={workspaceId}
      />
      <MoveToDialog
        open={dialogs.move !== null}
        onOpenChange={(open) => {
          if (!open) dialogs.closeMove();
        }}
        returnFocusTo={dialogs.move?.returnFocusTo}
        caseIds={dialogs.move?.ids ?? []}
        folders={table.folders}
        workspaceId={workspaceId}
        onMoved={dialogs.move?.onMoved ?? undefined}
      />
    </>
  );
}

// —— 四态里的三态 ——

function LoadingState() {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t("uitest:table.loading")}
    </div>
  );
}

function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">
        {t("uitest:list.loadFailed", { message })}
      </p>
      <Button variant="outline" className={HOVER_CLASS} onClick={onRetry}>
        {t("uitest:list.retry")}
      </Button>
    </div>
  );
}

/** 筛选或统计条把行筛光了：清除筛选（搜索与全部筛选、统计条一起清） */
function NoMatchState({ onClear }: { onClear: () => void }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <EmptyState
      icon={<Search className="h-12 w-12" aria-hidden="true" />}
      title={t("uitest:list.noMatch")}
      actions={
        <Button variant="outline" className={HOVER_CLASS} onClick={onClear}>
          {t("uitest:table.clearFilters")}
        </Button>
      }
    />
  );
}
