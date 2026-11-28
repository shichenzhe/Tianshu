// src-react/domains/ai/uitest/views/CaseDetailView.tsx
/**
 * 用例详情页（T11，automation TaskDetailView 先例风格；T12 运行详情
 * 完整版接入）：
 * - 顶栏（page-header）：返回 + 用例名 + 重放（runCase → 刷新运行历史并
 *   展开新 run 详情态）；
 * - 左栏：信息行（名称/入口地址/启停开关 caseUpdate enabled）+ 步骤区
 *   （只读 StepTimeline；编辑入口一期从简——JSON 文本框 + parseSteps
 *   校验 + caseUpdate stepsJson）；
 * - 右栏：运行历史列表（triggerType 徽标/status/durationMs/startedAt），
 *   行点击展开运行详情（components/RunDetail：通过率头/三态步骤行/
 *   失败截图预览/「让 AI 修复」入口）；
 * - 完成事件订阅（三期 Task 1）：uitest:runFinished（caseId 匹配）失效
 *   run 详情单数键 + 运行历史复数键（followup T1 minor①）refetch——
 *   automation observe 完成面统一收口（幂等补充，与既有 handleReplay
 *   失效并存）；
 * - 查询失败显式错误态（回填 store currentCaseError），不静默空态。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  CircleAlert,
  Download,
  History,
  Loader2,
  Play,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePageHeader } from "@/components/layout/page-header.store";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestRunRow,
} from "../api/uitest.api";
import { useUitestStore } from "../store/uitest.store";
import {
  countSteps,
  parseStepsError,
  runStatusKey,
  triggerTypeKey,
} from "../lib/display";
import { buildSpecSource } from "../lib/spec-export";
import { RunStatusBadge } from "../components/RunStatusBadge";
import RunDetail from "../components/RunDetail";
import StepTimeline from "../components/StepTimeline";

/** 展开的运行详情（runGet 取数 + store 回填，渲染 components/RunDetail） */
function RunDetailSection({
  runId,
  caseRow,
}: {
  runId: number;
  caseRow: UitestCaseRow;
}) {
  const { t } = useTranslation(["uitest"]);
  const setCurrentRun = useUitestStore((s) => s.setCurrentRun);
  const detailQuery = useQuery({
    queryKey: ["uitest", "run", runId],
    queryFn: () => UitestApi.runGet(runId),
  });
  useEffect(() => {
    setCurrentRun(detailQuery.data ?? null);
  }, [detailQuery.data, setCurrentRun]);
  // 收起/换 run 时清空，防上一 run 详情残留串页
  useEffect(() => () => setCurrentRun(null), [setCurrentRun]);

  if (detailQuery.isLoading) {
    return (
      <div className="flex justify-center p-3">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
      </div>
    );
  }
  const detail = detailQuery.data;
  if (detail === null || detail === undefined || detailQuery.isError) {
    return (
      <p className="p-3 text-sm text-destructive">
        {t("uitest:detail.runLoadFailed", {
          message: detailQuery.isError
            ? mapIpcError(detailQuery.error)
            : t("uitest:detail.notFound"),
        })}
      </p>
    );
  }
  return <RunDetail detail={detail} caseRow={caseRow} />;
}

/** 单条运行行：triggerType 徽标 + 状态徽标 + 通过步数/耗时 + 时间；
 *  行点击展开运行详情态（再点收起） */
function RunRow({
  run,
  caseRow,
  expanded,
  onToggle,
}: {
  run: UitestRunRow;
  caseRow: UitestCaseRow;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="border-b border-border/30">
      <div
        className="flex cursor-pointer items-center gap-2 px-4 py-2.5 hover:bg-primary-subtle"
        onClick={onToggle}
      >
        <Badge
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t(triggerTypeKey(run.triggerType))}
        </Badge>
        <RunStatusBadge status={run.status} />
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {t("uitest:run.stepsSummary", {
            passed: run.passedSteps,
            total: run.totalSteps,
          })}
        </span>
      </div>
      <p className="px-4 pb-1 text-xs text-muted-foreground">
        {formatDateTime(run.startedAt)} ·{" "}
        {formatDuration(run.durationMs ?? undefined)}
      </p>
      {expanded && <RunDetailSection runId={run.id} caseRow={caseRow} />}
    </div>
  );
}

export default function CaseDetailView() {
  const { id } = useParams<{ id: string }>();
  const caseId = Number(id);
  const { t } = useTranslation(["uitest", "common"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setCurrentCase = useUitestStore((s) => s.setCurrentCase);
  const setCurrentCaseError = useUitestStore((s) => s.setCurrentCaseError);
  const setCurrentCaseRuns = useUitestStore((s) => s.setCurrentCaseRuns);
  const [running, setRunning] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState("");
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const notFoundRef = useRef(false);
  // 最近一次 runStarted 的 runId（中断路径失效单数详情键用——handleReplay
  // 的 catch 里拿不到 runCase 的返回，state 又可能因点击后未重渲而陈旧）
  const liveRunIdRef = useRef<number | null>(null);

  // 重放实时观察主路径（R21，review Important 1）：runStarted（caseId
  // 匹配当前用例）→ 立即展开该 run 详情——RunDetail 观察区随之挂载收
  // 帧，不再等 runCase 完成后才展开（「打开用例页 → 点重放」全程可看）；
  // 同时刷新运行历史列表（此刻 run 行已落库 running，列表还是旧数据，
  // 不刷则无 id 命中行、展开落空）
  useEffect(() => {
    const onStarted = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as
        { runId?: number; caseId?: number } | undefined;
      if (payload?.caseId !== caseId || typeof payload.runId !== "number") {
        return;
      }
      liveRunIdRef.current = payload.runId;
      setExpandedRunId(payload.runId);
      void queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
    };
    // listener 签名 (event, ...args)（载荷取 args[0]，FilePreview 同口径）
    const off = window.ipcRenderer?.on("uitest:runStarted", onStarted);
    return () => off?.();
  }, [caseId, queryClient]);

  // 完成事件失效（三期 Task 1，幂等补充）：replayCase 返回前推
  // uitest:runFinished（与 observe 解耦，手动与 automation observe 双路径
  // 共用）——payload.caseId 匹配当前用例 → 失效该 run 详情单数键，展开区
  // refetch 到终态；同时失效运行历史复数键（followup T1 minor①：
  // automation observe 场景无 handleReplay 在场，run 行 status 已落终态而
  // 列表不刷，行徽标滞留 running）。既有 handleReplay 完成失效与
  // liveRunIdRef catch 路径保留不动（幂等防御）；此订阅统一收口
  // automation observe 完成面（该场景无 handleReplay 在场，完成通知仅此
  // 一路）。不匹配忽略；卸载 off。
  useEffect(() => {
    const onFinished = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as
        { runId?: number; caseId?: number; status?: string } | undefined;
      if (payload?.caseId !== caseId || typeof payload.runId !== "number") {
        return;
      }
      void queryClient.invalidateQueries({
        queryKey: ["uitest", "run", payload.runId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
    };
    // listener 签名 (event, ...args)（同 onStarted 口径）
    const off = window.ipcRenderer?.on("uitest:runFinished", onFinished);
    return () => off?.();
  }, [caseId, queryClient]);

  const caseQuery = useQuery({
    queryKey: ["uitest", "case", caseId],
    queryFn: () => UitestApi.caseGet(caseId),
  });
  const caseRow = caseQuery.data ?? null;
  const runsQuery = useQuery({
    queryKey: ["uitest", "runs", caseId],
    queryFn: () => UitestApi.runList(caseId),
    enabled: caseRow !== null,
  });
  const runs = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);
  const stepCount = caseRow !== null ? countSteps(caseRow.stepsJson) : 0;

  // 详情态回填 store（T10 契约）；选中回填按 id 门控——同 id 的数据刷新
  // （启停/编辑保存/窗口聚焦 refetch）不重放 setCurrentCase 的整体复位，
  // 防展开中的运行详情被 store 清掉；离开详情复位选中用例（连带运行态）
  const selectedIdRef = useRef<number | null>(null);
  useEffect(() => {
    const nextId = caseRow?.id ?? null;
    if (nextId === selectedIdRef.current) return;
    selectedIdRef.current = nextId;
    setCurrentCase(caseRow);
  }, [caseRow, setCurrentCase]);
  useEffect(() => () => setCurrentCase(null), [setCurrentCase]);
  useEffect(() => {
    setCurrentCaseError(
      caseQuery.error !== null ? mapIpcError(caseQuery.error) : null,
    );
  }, [caseQuery.error, setCurrentCaseError]);
  useEffect(() => {
    setCurrentCaseRuns(runs);
  }, [runs, setCurrentCaseRuns]);

  // 查无此用例（非加载态）：toast 后回列表（effect 内导航，防渲染期跳转）
  useEffect(() => {
    if (
      !caseQuery.isLoading &&
      caseQuery.data === null &&
      !notFoundRef.current
    ) {
      notFoundRef.current = true;
      toast.error(t("uitest:detail.notFound"));
      navigate("/module/ai/uitest", { replace: true });
    }
  }, [caseQuery.isLoading, caseQuery.data, navigate, t]);

  async function invalidateCase() {
    await queryClient.invalidateQueries({
      queryKey: ["uitest", "case", caseId],
    });
    await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
  }

  async function handleToggle(next: boolean) {
    try {
      await UitestApi.caseUpdate(caseId, { enabled: next });
      await invalidateCase();
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  async function handleReplay() {
    setRunning(true);
    try {
      const summary = await UitestApi.runCase(caseId);
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
      // 自动展开的详情键一并失效（fix round 2）：runStarted 自动展开挂载
      // 的 ["uitest","run",runId] 查询无人失效会永远渲染 running 徽标 +
      // 空步骤（refetchOnWindowFocus:false + staleTime 下永不 refetch），
      // 「让 AI 修复」/失败截图不出现
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "run", summary.id],
      });
      await invalidateCase();
      setExpandedRunId(summary.id);
      toast.success(
        t("uitest:list.toastRunDone", {
          status: t(runStatusKey(summary.status)),
        }),
      );
    } catch (e) {
      // 失败路径后端也已收口 error run 落库，运行历史一并刷新；自动展开
      // 的详情同样失效（runId 取 runStarted 记录——catch 无 summary）
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
      if (liveRunIdRef.current !== null) {
        await queryClient.invalidateQueries({
          queryKey: ["uitest", "run", liveRunIdRef.current],
        });
      }
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setRunning(false);
    }
  }

  async function handleSaveSteps() {
    if (parseStepsError(draft) !== null) return;
    setSaving(true);
    try {
      await UitestApi.caseUpdate(caseId, { stepsJson: draft });
      await invalidateCase();
      toast.success(t("uitest:detail.stepsSaved"));
      setEditing(false);
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setSaving(false);
    }
  }

  // 导出 spec（三期 Task 8，R39 逃生舱）：渲染层生成模板（lib/spec-export
  // 纯模板零依赖）→ 主进程保存对话框写盘（uitest:exportSpec）；步骤 JSON
  // 非法与 IPC 失败 toast，用户取消静默
  async function handleExportSpec() {
    if (caseRow === null) return;
    const outcome = buildSpecSource({
      name: caseRow.name,
      baseUrl: caseRow.baseUrl,
      stepsJson: caseRow.stepsJson,
    });
    if (outcome.code === null) {
      toast.error(t("uitest:detail.exportFailed", { message: outcome.error }));
      return;
    }
    try {
      const saved = await UitestApi.exportSpec(caseRow.name, outcome.code);
      if (saved !== null) {
        toast.success(t("uitest:detail.specExported"));
      }
    } catch (e) {
      toast.error(t("uitest:detail.exportFailed", { message: mapIpcError(e) }));
    }
  }

  const draftErr = parseStepsError(draft);

  // 顶栏：返回 + 用例名 + 重放（AI 修复入口挂在失败 run 详情内）
  usePageHeader(
    caseRow
      ? {
          leading: (
            <IconTooltip label={t("uitest:detail.back")}>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={t("uitest:detail.back")}
                onClick={() => navigate("/module/ai/uitest")}
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </IconTooltip>
          ),
          title: (
            <h2 className="truncate text-sm font-semibold text-foreground">
              {caseRow.name}
            </h2>
          ),
          trailing: (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                onClick={() => void handleExportSpec()}
              >
                <Download className="h-4 w-4" />
                {t("uitest:detail.exportSpec")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                disabled={running}
                onClick={() => void handleReplay()}
              >
                {running ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {t("uitest:detail.replay")}
              </Button>
            </div>
          ),
        }
      : null,
  );

  if (caseQuery.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <CircleAlert className="h-10 w-10 text-destructive/60" />
        <p className="text-sm text-destructive">
          {t("uitest:detail.loadFailed", {
            message: mapIpcError(caseQuery.error),
          })}
        </p>
        <Button
          variant="outline"
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => void caseQuery.refetch()}
        >
          {t("uitest:list.retry")}
        </Button>
      </div>
    );
  }

  if (caseRow === null) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-1 overflow-hidden">
        {/* 左栏：信息行 + 步骤区 */}
        <div className="w-[62%] space-y-4 overflow-y-auto p-4">
          <div className="space-y-1.5 rounded-lg border border-border/50 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-foreground">
                  {caseRow.name}
                </h3>
                <p className="truncate text-xs text-muted-foreground">
                  {t("uitest:detail.baseUrl")}：{caseRow.baseUrl ?? "-"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Label className="text-xs text-muted-foreground">
                  {t("uitest:detail.enabled")}
                </Label>
                <Switch
                  checked={caseRow.enabled}
                  onCheckedChange={(next) => void handleToggle(next)}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-foreground">
                {t("uitest:detail.stepsTitle")}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  {t("uitest:detail.stepsCount", { count: stepCount })}
                </span>
              </h3>
              {!editing && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                  onClick={() => {
                    setDraft(caseRow.stepsJson);
                    setEditing(true);
                  }}
                >
                  {t("uitest:detail.editSteps")}
                </Button>
              )}
            </div>
            {editing ? (
              <div className="space-y-2">
                <Textarea
                  value={draft}
                  className="min-h-64 font-mono text-xs"
                  onChange={(e) => setDraft(e.target.value)}
                />
                {draftErr !== null && (
                  <p className="text-sm text-destructive">
                    {t("uitest:create.stepsInvalid", { message: draftErr })}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing(false)}
                  >
                    {t("common:cancel")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={draftErr !== null || saving}
                    onClick={() => void handleSaveSteps()}
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      t("uitest:detail.save")
                    )}
                  </Button>
                </div>
              </div>
            ) : (
              <StepTimeline stepsJson={caseRow.stepsJson} />
            )}
          </div>
        </div>

        {/* 右栏：运行历史 */}
        <div className="flex w-[38%] min-w-0 flex-col border-l border-border/50">
          <div className="flex items-center justify-between border-b border-border/50 px-4 py-3">
            <h2 className="text-sm font-medium">
              {t("uitest:detail.runsTitle", { count: runs.length })}
            </h2>
          </div>
          {runsQuery.isError ? (
            <p className="p-4 text-sm text-destructive">
              {t("uitest:detail.runsLoadFailed", {
                message: mapIpcError(runsQuery.error),
              })}
            </p>
          ) : runsQuery.isLoading ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : runs.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <History className="h-8 w-8 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">
                {t("uitest:detail.runsEmpty")}
              </p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              {runs.map((run) => (
                <RunRow
                  key={run.id}
                  run={run}
                  caseRow={caseRow}
                  expanded={expandedRunId === run.id}
                  onToggle={() =>
                    setExpandedRunId(expandedRunId === run.id ? null : run.id)
                  }
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
