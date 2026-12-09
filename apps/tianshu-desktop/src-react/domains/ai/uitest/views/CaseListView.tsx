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
 * 四期四线扩（spec 2026-11-29 §4，R85 三态）：登录态行（credentialId）
 * 发布改走携带对话框——「携带登录态到团队 vault」勾选默认开 + 团队名
 * 缺省本地凭据名，不勾维持拒发 toast（R62）；legacy 登录态文件行
 * （storageStateRelPath）拒发文案引导重录铸凭据（无勾选面）；同步
 * credentialSkipped →「团队凭据已删除，本地保留副本」toast。
 * 工程版批 6 扩（EN15）：行挂 FlakeBadge 抖动徽章——面板级批量拉
 * uitest:flakeSummary（本页 caseIds 排序串 key），retryCount 经行
 * configJson 解析（tooltip 联动提示数据源）。
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { parseCaseConfig } from "@tianshu/core/uitest/schema";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  type UitestFlakeSummaryRow,
  type UitestRunStatus,
} from "../api/uitest.api";
import { useUitestStore } from "../store/uitest.store";
import { parseCaseTags, runStatusKey } from "../lib/display";
import { CreateCaseDialog } from "../components/CreateCaseDialog";
import { FlakeBadge } from "../components/FlakeBadge";
import { RunStatusBadge } from "../components/RunStatusBadge";

/** 最近结果徽标：无运行为灰「未运行」，有 run 复用 RunStatusBadge */
function LastRunBadge({ status }: { status: UitestRunStatus | null }) {
  const { t } = useTranslation(["uitest"]);
  if (status !== null) return <RunStatusBadge status={status} />;
  return <Badge variant="secondary">{t("uitest:list.noRun")}</Badge>;
}

/** configJson → retryCount（工程版批 6 EN15 tooltip 联动数据源）：宽容 0
 *  ——缺席/坏档回 0（徽章提示不为单行配置缺陷炸列表，server 侧
 *  retryCountOf 同口径） */
function retryCountOf(configJson: string | null): number {
  try {
    return parseCaseConfig(configJson)?.retryCount ?? 0;
  } catch {
    return 0;
  }
}

/** 发布拒发 UI 预检（R62/R73 双层的 UI 侧；主进程前置仍兜底）——四期四线
 *  R85 三态：登录态文件行永久拒发（legacy 不可携带，文案引导重录铸凭据）；
 *  缺 baseUrl 拒发；credentialId 行不再裸拒发——开携带对话框（勾选面） */
function publishBlockKey(row: UitestCaseRow): string | null {
  if (row.storageStateRelPath !== null) {
    return "uitest:list.publishBlockedLegacy";
  }
  if (!row.baseUrl) {
    return "uitest:list.publishBlockedBaseUrl";
  }
  return null;
}

/** 登录态用例发布携带对话框（四期四线 T4，spec 2026-11-29 §4）：
 *  「携带登录态到团队 vault」勾选默认开 + 团队名输入缺省本地凭据名
 *  （credentialList 按 credentialId 查名）；不勾确认 → 维持拒发 toast
 *  （R62 不携带不发）通道零调用；确认 → onPublish 携调用形状收口 */
function PublishCarryDialog({
  row,
  open,
  onOpenChange,
  onPublish,
}: {
  row: UitestCaseRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPublish: (opts: {
    carryCredential: boolean;
    teamCredentialName?: string;
  }) => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const [carry, setCarry] = useState(true);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  // 本地凭据名解析（团队名缺省源）：凭据列表面板面通道，对话框打开才查
  const credsQuery = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
    enabled: open,
  });

  // 打开重置（勾选每次默认开）；缺省名在凭据列表到手且用户未改过时回填
  useEffect(() => {
    if (open) {
      setCarry(true);
      setName("");
      setNameTouched(false);
    }
  }, [open]);
  useEffect(() => {
    if (open && !nameTouched && credsQuery.data) {
      const cred = credsQuery.data.find((c) => c.id === row.credentialId);
      setName(cred?.name ?? "");
    }
  }, [open, nameTouched, credsQuery.data, row.credentialId]);

  function handleConfirm() {
    if (!carry) {
      // R62 维持：不携带登录态的登录态用例不发（通道零调用）
      toast.error(t("uitest:list.publishBlockedCredential"));
      return;
    }
    onPublish({
      carryCredential: true,
      ...(name.trim().length > 0 ? { teamCredentialName: name.trim() } : {}),
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md border border-border/50 rounded-lg shadow-lg">
        <DialogHeader>
          <DialogTitle>{t("uitest:list.publishDialogTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox
              checked={carry}
              data-testid="publish-carry-checkbox"
              onCheckedChange={(v) => setCarry(v === true)}
            />
            {t("uitest:list.publishCarryLabel")}
          </label>
          {carry && (
            <div className="space-y-1.5">
              <Label>{t("uitest:list.publishNameLabel")}</Label>
              <Input
                value={name}
                data-testid="publish-team-name-input"
                aria-label={t("uitest:list.publishNameLabel")}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameTouched(true);
                }}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button onClick={handleConfirm}>
            {t("uitest:list.publishConfirmButton")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CaseRow({
  row,
  flake,
  teamConnId,
  onOpenInTeam,
}: {
  row: UitestCaseRow;
  /** 抖动聚合行（面板级批量查询按 id 命中；undefined=无数据不渲染徽章） */
  flake: UitestFlakeSummaryRow | undefined;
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
  const [publishOpen, setPublishOpen] = useState(false);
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
      // 抖动聚合随 run 变化同刷（EN15——近窗统计含本次终态）
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "flakeSummary"],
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

  /** 发布到团队（R61 + 四期四线 R85 三态）：UI 预检分流——legacy 登录态
   *  文件拒发引导重录 / 缺 baseUrl 拒发 / 无连接前置提示（评审 M1——不
   *  开携带对话框）/ 登录态行开携带对话框（勾选面）/ 普通行直发（通道
   *  调用与二线零 diff）；成功 toast 后失效列表——centralId 已由主进程
   *  回填，行即转只读缓存形态 */
  function handlePublish() {
    const blocked = publishBlockKey(row);
    if (blocked !== null) {
      toast.error(t(blocked));
      return;
    }
    if (teamConnId === null) {
      // 评审 M1：连接前置——无连接不进携带对话框（确认前即提示）
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    if (row.credentialId !== null) {
      // 登录态用例：携带对话框（勾选默认开 + 团队名缺省本地凭据名）
      setPublishOpen(true);
      return;
    }
    void doPublish(undefined);
  }

  /** 通道调用收口（普通行直发 opts=undefined——载荷恰 {caseId, connId}
   *  二线零 diff；携带路径带 carryCredential/teamCredentialName） */
  async function doPublish(opts?: {
    carryCredential: boolean;
    teamCredentialName?: string;
  }) {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    setPublishing(true);
    try {
      await (opts === undefined
        ? UitestApi.casePublishToTeam(row.id, teamConnId)
        : UitestApi.casePublishToTeam(row.id, teamConnId, opts));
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
      } else if (result.credentialSkipped === true) {
        // R83：中心凭据软删跳过对齐——本地保留副本，用例照常可用
        toast.warning(t("uitest:team.credentialSkippedToast"));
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
      {/* 抖动徽章（EN15）：状态徽标旁——retryCount 经行 configJson 解析 */}
      {flake !== undefined && (
        <FlakeBadge summary={flake} retryCount={retryCountOf(row.configJson)} />
      )}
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

      {/* 登录态用例发布携带对话框（四期四线 T4——勾选默认开+缺省名） */}
      <PublishCarryDialog
        row={row}
        open={publishOpen}
        onOpenChange={setPublishOpen}
        onPublish={(opts) => void doPublish(opts)}
      />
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

  // 抖动聚合（EN15）：本页 caseIds 批量拉取——key 带 ids 排序串（列表序
  // 随最近编辑变化，排序串使 key 与行序无关防陈旧；ids 集不变零重拉）；
  // 聚合失败主进程回 []（徽标隐藏不炸列表），窗口聚焦等拉取习惯照面板
  // 现款 query 缺省。>200 行整体跳过（批 7 散点收尾裁定：跳过查询比静
  // 默 catch 更诚实——大列表徽章整体缺席优于部分徽章误导；200 与本地
  // uitest:flakeSummary / server flake-summary 两端 zod max(200) 同源，
  // FLAKE_WINDOW=10 双源标注见 FlakeBadge）
  const flakeIds = useMemo(
    () => cases.map((row) => row.id).sort((a, b) => a - b),
    [cases],
  );
  const flakeQuery = useQuery({
    queryKey: ["uitest", "flakeSummary", flakeIds.join(",")],
    queryFn: () => UitestApi.flakeSummary(flakeIds),
    enabled: flakeIds.length > 0 && flakeIds.length <= 200,
  });
  const flakeByCase = useMemo(
    () => new Map((flakeQuery.data ?? []).map((row) => [row.caseId, row])),
    [flakeQuery.data],
  );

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
          {/* 空态也留刷新入口（P2-7）：工具栏随列表缺席，否则远程/他处
              新建的用例在本页无手动重拉手段（30s staleTime 内不会自刷）；
              在途 spin 反馈照团队面板刷新按钮先例（P2 终审修 2） */}
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              onClick={() => void casesQuery.refetch()}
            >
              <RefreshCw
                className={`mr-1 h-4 w-4 ${casesQuery.isFetching ? "animate-spin" : ""}`}
              />
              {t("uitest:list.refreshButton")}
            </Button>
            <Button
              onClick={() => setCreateOpen(true)}
              disabled={workspaceId === undefined}
            >
              {t("uitest:list.createButton")}
            </Button>
          </div>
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
          flake={flakeByCase.get(row.id)}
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
