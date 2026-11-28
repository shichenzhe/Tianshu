// src-react/domains/ai/uitest/views/CaseListView.tsx
/**
 * 用例列表（T11，automation TaskListView/TaskRow 先例风格）：工具栏
 * （新建/刷新）+ 行列表 + 空态（T12 去表头——行布局非表格式，列宽不
 * 受控）。行 = 名称（标签徽标）/入口地址
 * （副行含最近运行时间）/最近结果徽标（per 行
 * runList(id,{limit:1,slim:true}) 取最近一次 run——slim 剔除步骤快照
 * 大列：passed 绿 failed|error 红 未运行 灰）/启停开关（caseUpdate
 * enabled）/行内重放（runCase）/删除（确认弹层）；行点击进详情页。
 * 列表态回填 uitest.store（T10 契约）；查询失败显式错误态 + 重试，
 * 不静默伪装空态。当前工作空间取 workspaces 首个（列表域无会话选中
 * 上下文，deriveCurrentWorkspaceId 的无选中分支同口径）。
 * 四期扩（中心用例库，spec §6，T5）：本地行发布/同步三面——未发布行
 * 「发布到团队」（R62/R73 拒发 UI 预检双层：登录态/缺 baseUrl/toast
 * 分流，主进程前置兜底）；已发布行（centralId 非空）只读缓存徽标 +
 * 启停/删除入口移除（R69 repo 拦截的 UI 双层）+ 离线重放保留 +
 * 「在团队区打开」（onOpenInTeam 回调切团队 tab）+「从团队同步」
 * （R68；detached=true=中心已删，toast 恢复私有可编辑）。
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CircleAlert,
  CloudUpload,
  ExternalLink,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import ServerApi from "@/domains/ai/server/api/server.api";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestRunStatus,
} from "../api/uitest.api";
import { useUitestStore } from "../store/uitest.store";
import { parseCaseTags, runStatusKey } from "../lib/display";
import { CreateCaseDialog } from "../components/CreateCaseDialog";
import { RunStatusBadge } from "../components/RunStatusBadge";

/** 最近结果徽标：无运行为灰「未运行」，有 run 复用 RunStatusBadge */
function LastRunBadge({ status }: { status: UitestRunStatus | null }) {
  const { t } = useTranslation(["uitest"]);
  if (status !== null) return <RunStatusBadge status={status} />;
  return <Badge variant="secondary">{t("uitest:list.noRun")}</Badge>;
}

/** 发布拒发 UI 预检（R62/R73 双层的 UI 侧；主进程前置仍兜底）：返回
 *  拒发文案 key（null=放行）——登录态两源任一在场 / 缺 baseUrl */
function publishBlockKey(row: UitestCaseRow): string | null {
  if (row.credentialId !== null || row.storageStateRelPath !== null) {
    return "uitest:list.publishBlockedCredential";
  }
  if (!row.baseUrl) {
    return "uitest:list.publishBlockedBaseUrl";
  }
  return null;
}

function CaseRow({
  row,
  teamConnId,
  onOpenInTeam,
}: {
  row: UitestCaseRow;
  teamConnId: string | null;
  onOpenInTeam: (centralId: string) => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [replaying, setReplaying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  /** 已发布/已拉取行（centralId 非空）：只读缓存——R69 repo 拦编辑/删除，
   *  UI 双层移除入口，编辑走团队区 */
  const published = typeof row.centralId === "string" && row.centralId !== "";
  const { data: lastRuns = [] } = useQuery({
    queryKey: ["uitest", "lastRun", row.id],
    // slim：徽标只读 status，主进程剔除步骤快照大列（快照详情展开另走 runGet）
    queryFn: () => UitestApi.runList(row.id, { limit: 1, slim: true }),
  });
  const tags = parseCaseTags(row.tagsJson);

  async function handleToggle(next: boolean) {
    try {
      await UitestApi.caseUpdate(row.id, { enabled: next });
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  async function handleReplay() {
    setReplaying(true);
    try {
      // observe 显式 false（R18 省流）：列表页无观察消费者，缺省 true 会
      // 让主进程对 ephemeral page 全程空转产帧（review Important 2）
      const summary = await UitestApi.runCase(row.id, { observe: false });
      toast.success(
        t("uitest:list.toastRunDone", {
          status: t(runStatusKey(summary.status)),
        }),
      );
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "lastRun", row.id],
      });
      // 行内 lastRunAt 副行同刷（重放完最近运行时间变化）
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setReplaying(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await UitestApi.caseDelete(row.id);
      toast.success(t("uitest:list.toastDeleted"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setDeleting(false);
      setConfirmOpen(false);
    }
  }

  /** 发布到团队（R61）：UI 预检拒发分流两文案 + 连接提示；成功 toast 后
   *  失效列表——centralId 已由主进程回填，行即转只读缓存形态 */
  async function handlePublish() {
    const blocked = publishBlockKey(row);
    if (blocked !== null) {
      toast.error(t(blocked));
      return;
    }
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    setPublishing(true);
    try {
      await UitestApi.casePublishToTeam(row.id, teamConnId);
      toast.success(t("uitest:list.publishOk"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setPublishing(false);
    }
  }

  /** 从团队同步（R67/R68）：detached=true=中心已删（主进程已恢复私有
   *  可编辑），toast 后失效列表即得；成功为五字段权威刷新 */
  async function handleSync() {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    setSyncing(true);
    try {
      const result = await UitestApi.caseSyncFromTeam(row.id, teamConnId);
      if (result.detached) {
        toast.info(t("uitest:list.toastDetached"));
      } else {
        toast.success(t("uitest:list.toastSynced"));
      }
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div
      className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${published ? "" : "cursor-pointer hover:bg-primary-subtle"}`}
      onClick={
        published
          ? undefined
          : () => navigate(`/module/ai/uitest/case/${row.id}`)
      }
    >
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 truncate text-sm font-medium text-foreground">
          {row.name}
          {published && (
            <Badge
              data-testid="team-readonly-badge"
              variant="outline"
              className="border-primary/30 px-1.5 py-0 font-medium text-primary"
            >
              {t("uitest:list.teamReadonlyBadge")}
            </Badge>
          )}
          {tags.map((tag) => (
            <Badge
              key={tag}
              variant="outline"
              className="border-primary/30 px-1.5 py-0 font-medium text-primary"
            >
              {tag}
            </Badge>
          ))}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {row.baseUrl ?? "-"}
          {row.lastRunAt !== null && (
            <>
              {" · "}
              {t("uitest:list.columnLastRunAt")} {formatDateTime(row.lastRunAt)}
            </>
          )}
        </p>
      </div>
      <LastRunBadge status={lastRuns[0]?.status ?? null} />
      {published ? (
        <>
          {/* 在团队区打开：切团队 tab 并聚焦该中心用例（UitestView 接线） */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={(e) => {
              e.stopPropagation();
              onOpenInTeam(row.centralId as string);
            }}
          >
            <ExternalLink className="mr-1 h-3.5 w-3.5" />
            {t("uitest:list.openInTeamButton")}
          </Button>
          {/* 从团队同步（R68）：detached=中心已删恢复私有 */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            disabled={syncing}
            onClick={(e) => {
              e.stopPropagation();
              void handleSync();
            }}
          >
            {syncing ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
            )}
            {t("uitest:list.syncButton")}
          </Button>
        </>
      ) : (
        <>
          {/* 发布到团队：拒发 UI 预检先行分流（登录态/baseUrl/无连接） */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            disabled={publishing}
            onClick={(e) => {
              e.stopPropagation();
              void handlePublish();
            }}
          >
            {publishing ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudUpload className="mr-1 h-3.5 w-3.5" />
            )}
            {t("uitest:list.publishButton")}
          </Button>
          <Switch
            checked={row.enabled}
            onCheckedChange={(next) => void handleToggle(next)}
            onClick={(e) => e.stopPropagation()}
            aria-label={t("uitest:detail.enabled")}
          />
          <IconTooltip label={t("uitest:list.deleteTitle")}>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              aria-label={t("uitest:list.deleteTitle")}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmOpen(true);
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </IconTooltip>
        </>
      )}
      <IconTooltip label={t("uitest:list.runButton")}>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          aria-label={t("uitest:list.runButton")}
          disabled={replaying}
          onClick={(e) => {
            e.stopPropagation();
            void handleReplay();
          }}
        >
          {replaying ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Play className="h-4 w-4" />
          )}
        </Button>
      </IconTooltip>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="border border-border/50 rounded-lg shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("uitest:list.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("uitest:list.deleteBody", { name: row.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export interface CaseListViewProps {
  /** 「在团队区打开」回调（UitestView 切团队 tab 并携 centralId 焦点） */
  onOpenInTeam?: (centralCaseId: string) => void;
}

export default function CaseListView({ onOpenInTeam }: CaseListViewProps) {
  const { t } = useTranslation(["uitest"]);
  const setCases = useUitestStore((s) => s.setCases);
  const setCasesLoading = useUitestStore((s) => s.setCasesLoading);
  const setCasesError = useUitestStore((s) => s.setCasesError);
  const [createOpen, setCreateOpen] = useState(false);
  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
  const workspaceId = workspacesQuery.data?.[0]?.id;
  // 发布/同步的目标连接（R72 同源口径）：已配置 memberAk 且已连接者取首个；
  // 无则发布面 toast 连接提示（团队 tab 面板独立判定，本地面互不影响）
  const connsQuery = useQuery({
    queryKey: ["server", "connections"],
    queryFn: () => ServerApi.listConnections(),
  });
  const teamConnId = useMemo(() => {
    const usable = (connsQuery.data?.connections ?? []).filter(
      (c) =>
        typeof c.memberAk === "string" &&
        c.memberAk.length > 0 &&
        c.state === "connected",
    );
    return usable.length > 0 ? usable[0].id : null;
  }, [connsQuery.data]);
  const casesQuery = useQuery({
    queryKey: ["uitest", "cases", workspaceId],
    queryFn: () => UitestApi.caseList(workspaceId!),
    enabled: workspaceId !== undefined,
  });
  const cases = casesQuery.data ?? [];

  // 列表态回填 store（T10 契约：视图层取数、store 承载跨组件态）
  useEffect(() => {
    setCases(cases);
    setCasesLoading(casesQuery.isLoading);
    setCasesError(
      casesQuery.error !== null ? mapIpcError(casesQuery.error) : null,
    );
  }, [
    cases,
    casesQuery.isLoading,
    casesQuery.error,
    setCases,
    setCasesLoading,
    setCasesError,
  ]);

  if (casesQuery.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <CircleAlert className="h-10 w-10 text-destructive/60" />
        <p className="text-sm text-destructive">
          {t("uitest:list.loadFailed", {
            message: mapIpcError(casesQuery.error),
          })}
        </p>
        <Button
          variant="outline"
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => void casesQuery.refetch()}
        >
          {t("uitest:list.retry")}
        </Button>
      </div>
    );
  }

  if (
    workspacesQuery.isLoading ||
    (workspaceId !== undefined && casesQuery.isLoading)
  ) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }

  if (cases.length === 0) {
    return (
      <>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <FlaskConical className="h-12 w-12 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">
            {t("uitest:list.empty")}
          </p>
          <Button
            onClick={() => setCreateOpen(true)}
            disabled={workspaceId === undefined}
          >
            {t("uitest:list.createButton")}
          </Button>
        </div>
        <CreateCaseDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          workspaceId={workspaceId ?? 0}
        />
      </>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
      {/* 工具栏（新建/刷新；行布局非表格式，表头已去除——列宽不受控） */}
      <div className="flex items-center justify-end gap-1">
        <Button
          variant="outline"
          size="sm"
          className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => void casesQuery.refetch()}
        >
          <RefreshCw className="mr-1 h-4 w-4" />
          {t("uitest:list.refreshButton")}
        </Button>
        <Button
          size="sm"
          className="h-7"
          onClick={() => setCreateOpen(true)}
          disabled={workspaceId === undefined}
        >
          {t("uitest:list.createButton")}
        </Button>
      </div>
      {cases.map((row) => (
        <CaseRow
          key={row.id}
          row={row}
          teamConnId={teamConnId}
          onOpenInTeam={(centralId) => onOpenInTeam?.(centralId)}
        />
      ))}
      <CreateCaseDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        workspaceId={workspaceId ?? 0}
      />
    </div>
  );
}
