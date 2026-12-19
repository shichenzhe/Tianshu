// src-react/domains/ai/uitest/views/CaseListView.tsx
/**
 * 用例页（DR 批1 Task 13 重建，规格 2026-12-19 DR14–DR21、DR24、DR27、DR28、
 * DR71）：左栏目录树（宽约 220px，可收起，状态经 useFolderTreeCollapsed 记在
 * localStorage）+ 右栏统计条、工具条、表格。批量条的位置留在表格上方
 * （Task 14 填）。自本批起不再写 uitest.store（DR71）。
 * - 数据与视图状态（目录范围、筛选、统计条、排序、多选）都在 useCaseTable；
 *   这里只做四态切换与对话框编排。加载中 / 出错态占满整块（目录树也不出）：
 *   四个查询任一失败即出错态——「用例加载失败：原因」加「重试」，不静默
 *   伪装成空态。
 * - 空态两种（DR27）：目录范围里一个用例都没有（也没有筛选在生效）——图标、
 *   「还没有用例」、「新建用例」、一行提示、「去新建任务」链接，外加「刷新」
 *   （工具条随表格缺席，否则远程 / 他处新建的用例在本页没有手动重拉的手段）；
 *   筛选或统计条把行筛光了——「没有符合条件的用例」加「清除筛选」。
 * - 统计条：全部 / 通过 / 失败 / 运行中（为 0 时不显示）/ 未运行 / 不稳定，
 *   计数按目录范围内的全部行算（不受搜索和筛选影响）；点亮的一格再点一次
 *   回到全部。
 * - 对话框：「新建用例 ▾」与空态的「新建用例」开新建对话框（目录取目录树
 *   当前选中的目录）；「复制用例…」开复制对话框——源用例默认是当前行，从
 *   工具条进来没有当前行；候选必须是未过滤的全量行（传筛选后的行会让源用例
 *   下拉列不全）；「移动到…」的对话框放在页面这一层，行菜单与批量条
 *   （Task 14）共用同一个。
 * - 发布 / 同步的目标连接照旧页面取（["server","connections"]），经
 *   rowActions 传给每一行的菜单。
 */
import { useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CircleAlert,
  FlaskConical,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import ServerApi from "@/domains/ai/server/api/server.api";
import { CreateCaseDialog } from "../components/case-table/create-case-dialog";
import { DuplicateCaseDialog } from "../components/case-table/duplicate-case-dialog";
import {
  FolderTree,
  useFolderTreeCollapsed,
} from "../components/case-table/folder-tree";
import { MoveToDialog } from "../components/case-table/move-to-dialog";
import type { CaseRowActions } from "../components/case-table/case-row-menu";
import { CaseTable } from "../components/case-table/case-table";
import { CaseToolbar } from "../components/case-table/case-toolbar";
import { EmptyState } from "../components/empty-state";
import { StatChips, type Chip } from "../components/stat-chips";
import type { UitestCaseRow } from "../api/uitest.api";
import {
  EMPTY_CASE_FILTER,
  type CaseFilter,
  type CaseSummary,
  type HealthChip,
} from "../lib/case-table";
import { useCaseTable, type UseCaseTableResult } from "../hooks/use-case-table";

export default function CaseListView() {
  const table = useCaseTable();
  const [collapsed, setCollapsed] = useFolderTreeCollapsed();
  const teamConnId = useTeamConnId();

  if (table.loading) return <LoadingState />;
  if (table.error !== null) {
    return (
      <ErrorState message={table.error} onRetry={() => void table.refetch()} />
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
      <CaseListPane table={table} teamConnId={teamConnId} />
    </div>
  );
}

/** 发布 / 同步的目标连接（R72 同源口径）：已配置 memberAk 且已连接者取首个；
 *  无则发布面 toast 连接提示（团队 tab 面板独立判定，本地面互不影响） */
function useTeamConnId(): string | null {
  const connsQuery = useQuery({
    queryKey: ["server", "connections"],
    queryFn: () => ServerApi.listConnections(),
  });
  return useMemo(() => {
    const usable = (connsQuery.data?.connections ?? []).filter(
      (c) =>
        typeof c.memberAk === "string" &&
        c.memberAk.length > 0 &&
        c.state === "connected",
    );
    return usable.length > 0 ? usable[0].id : null;
  }, [connsQuery.data]);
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

/** 页面的三个对话框与行菜单要的入口。复制与移动的对话框开在这一层：复制要
 *  全量行做源下拉（传筛选后的行会让下拉列不全）；移动对话框批量条（Task 14）
 *  也要用，行菜单与批量条共用同一个（moveIds 给 id） */
function useCaseDialogs(workspaceId: number, teamConnId: string | null) {
  const [createOpen, setCreateOpen] = useState(false);
  // 复制对话框开着的源用例；null = 关着。从行菜单进来是那一行，从工具条
  // 进来没有当前行（source 为 null，由用户在下拉里选）
  const [duplicate, setDuplicate] = useState<{
    source: UitestCaseRow | null;
  } | null>(null);
  // 「移动到…」的目标用例 id；null = 对话框关着
  const [moveIds, setMoveIds] = useState<number[] | null>(null);
  const rowActions = useMemo<CaseRowActions>(
    () => ({
      workspaceId,
      teamConnId,
      onDuplicate: (row) => setDuplicate({ source: row }),
      onMove: (row) => setMoveIds([row.id]),
    }),
    [workspaceId, teamConnId],
  );
  return {
    rowActions,
    openCreate: () => setCreateOpen(true),
    openDuplicate: (source: UitestCaseRow | null) => setDuplicate({ source }),
    create: { open: createOpen, onOpenChange: setCreateOpen },
    duplicate,
    setDuplicate,
    moveIds,
    setMoveIds,
  };
}

/** 右栏：统计条、工具条、表格与两个空态 */
function CaseListPane({
  table,
  teamConnId,
}: {
  table: UseCaseTableResult;
  teamConnId: string | null;
}) {
  const { t } = useTranslation(["uitest"]);
  // 对话框只在有工作空间时开得了（没有工作空间时「新建用例」禁用）
  const workspaceId = table.workspaceId ?? 0;
  const dialogs = useCaseDialogs(workspaceId, teamConnId);
  const filterActive = isFilterActive(table.filter) || table.chip !== "all";
  const refresh = () => void table.refetch();

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3">
      {table.rows.length === 0 && !filterActive ? (
        <NoCasesState
          canCreate={table.workspaceId !== undefined}
          fetching={table.fetching}
          onRefresh={refresh}
          onCreate={dialogs.openCreate}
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
            tagOptions={table.tagOptions}
            count={table.rows.length}
            fetching={table.fetching}
            onRefresh={refresh}
            canCreate={table.workspaceId !== undefined}
            onCreateBlank={dialogs.openCreate}
            onCreateDuplicate={() => dialogs.openDuplicate(null)}
          />
          {/* 批量条的位置：Task 14 在这里、表格之上渲染 BatchProgressBar 与 BatchBar */}
          {table.rows.length === 0 ? (
            <NoMatchState
              onClear={() => {
                table.setFilter(EMPTY_CASE_FILTER);
                table.setChip("all");
              }}
            />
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
            />
          )}
        </>
      )}
      <CaseDialogs dialogs={dialogs} table={table} workspaceId={workspaceId} />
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
        source={dialogs.duplicate?.source ?? null}
        cases={table.cases}
        workspaceId={workspaceId}
      />
      <MoveToDialog
        open={dialogs.moveIds !== null}
        onOpenChange={(open) => {
          if (!open) dialogs.setMoveIds(null);
        }}
        caseIds={dialogs.moveIds ?? []}
        folders={table.folders}
        workspaceId={workspaceId}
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
      <Button
        variant="outline"
        className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
        onClick={onRetry}
      >
        {t("uitest:list.retry")}
      </Button>
    </div>
  );
}

/** 一个用例都没有（DR27）：新建用例、去对话里让 AI 录制、刷新 */
function NoCasesState({
  canCreate,
  fetching,
  onRefresh,
  onCreate,
}: {
  canCreate: boolean;
  fetching: boolean;
  onRefresh: () => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <EmptyState
      icon={<FlaskConical className="h-12 w-12" aria-hidden="true" />}
      title={t("uitest:list.emptyTitle")}
      description={t("uitest:list.emptyHint")}
      actions={
        <>
          <Button onClick={onCreate} disabled={!canCreate}>
            <Plus aria-hidden="true" />
            {t("uitest:list.createButton")}
          </Button>
          <Button
            variant="outline"
            className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={onRefresh}
          >
            {/* 在途转圈：远程 / 他处新建的用例靠它手动拉回来 */}
            <RefreshCw
              className={cn(fetching && "animate-spin")}
              aria-hidden="true"
            />
            {t("uitest:list.refreshButton")}
          </Button>
          <Button asChild variant="link">
            <Link to="/module/ai/new">
              <Link2 aria-hidden="true" />
              {t("uitest:list.goNewTask")}
            </Link>
          </Button>
        </>
      }
    />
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
        <Button
          variant="outline"
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={onClear}
        >
          {t("uitest:table.clearFilters")}
        </Button>
      }
    />
  );
}
