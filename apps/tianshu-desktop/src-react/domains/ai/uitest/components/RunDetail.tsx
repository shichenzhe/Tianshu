// src-react/domains/ai/uitest/components/RunDetail.tsx
/**
 * 运行详情完整版（T12）：头部（通过率 + 状态徽标 + 触发来源 + 耗时 +
 * run.error 原文）+ 步骤结果时间线（每步状态色点 passed 绿/failed 红/
 * skipped 灰 + kind/action 摘要 + detail + durationMs）+ 失败截图预览
 * （screenshotPath 经 readScreenshot 返回 base64 拼 data URL，缩略图
 * 点击弹出放大 Dialog，读取失败给占位文案）+「让 AI 修复」入口
 * （run.status==="failed" 显示：组装修复 prompt 写 sessionStorage，
 * 跳 /module/ai/new 预填，不自动发送）。
 *
 * 三期 Task 6（R27/R29①）视觉步展开：判定（步快照 matcher=screenshot
 * 首选 + detail 文案前缀兜底——快照解析失败仍可辨）后渲染基线/实际/差异
 * 三图并排（读经 screenshotRead 扩域：baselines 绑当 run 所属用例、
 * diff/actual 在 runs 域）+ diff 率徽标（detail 文案解析）+「设为新基线」
 * （run terminal 且该步有 actual 才可点——IPC 侧同样校验视觉步，双层
 * gating）；成功失效基线图查询缓存（下次渲染读新图）。
 *
 * 二期 T4 重放实时观察区（R21）：订阅 uitest:screencastFrame 只采纳
 * runId 帧且命中帧目标（sessionId 帧归会话观察 tab，二义隔离），帧
 * 渲染 <img>（区块仅在有帧或运行中后显示）；另订阅 uitest:runStarted
 * （caseId 匹配当前详情用例）→「运行中」实时区挂载且帧目标切新 run；
 * run 已 terminal（经既有刷新链路到达）时隐藏实时区防滞留；详情切换
 * run 复位防串页；卸载双 off。
 *
 * 工程版批 5（EN13）trace 段：步骤行点击选中（selectedStepRowId——行
 * id 键而非 stepIndex，EN3 平铺 loop/branch 子步与父步同 index）→ 选中
 * 步下方展「网络/DOM」段（readTrace React Query；trace null=旧 run
 * 无档整段隐藏；渲染单份在 TraceStepSection——与 TeamRunPanel 同构）。
 *
 * 步骤摘要/kind 文案与 run 状态 key 复用 lib/display 单份；prompt 组装
 * 与长度策略在 lib/heal-prompt。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatDuration } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestTraceStep } from "@tianshu/core/uitest/runner";
import {
  UitestApi,
  type ScreencastFramePayload,
  type UitestCaseRow,
  type UitestRunDetail,
  type UitestStepRow,
  type UitestStepStatus,
} from "../api/uitest.api";
import {
  kindLabelKey,
  parseStepsOrEmpty,
  stepStatusKey,
  stepSummaryText,
  triggerTypeKey,
} from "../lib/display";
import { buildHealPrompt, HEAL_PROMPT_STORAGE_KEY } from "../lib/heal-prompt";
import { RunStatusBadge } from "./RunStatusBadge";
import {
  StepTraceBlock,
  traceStepAtRow,
  type TraceLoadState,
} from "./TraceStepSection";

/** 重放观察态：帧目标 runId（详情 run 或 runStarted 切换的新 run）、
 *  运行中标记、最新帧 */
interface RunObserveState {
  targetRunId: number;
  live: boolean;
  frame: string | null;
}

/** 重放观察流订阅（T4）：screencastFrame 只认 runId 维度帧且命中帧目标
 *  （sessionId 帧归会话观察 tab，二义隔离）；runStarted caseId 匹配 →
 *  运行中 + 帧目标切新 run（旧末帧清零防残留）；卸载双 off */
function useRunObserve(runId: number, caseId: number): RunObserveState {
  const [state, setState] = useState<RunObserveState>({
    targetRunId: runId,
    live: false,
    frame: null,
  });
  const targetRef = useRef(runId);

  // 详情切换 run（展开另一行/重放完成刷新）时复位——防上一 run 实时态
  // 与末帧串页
  useEffect(() => {
    targetRef.current = runId;
    setState({ targetRunId: runId, live: false, frame: null });
  }, [runId]);

  useEffect(() => {
    const onFrame = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as ScreencastFramePayload | undefined;
      if (payload?.runId === undefined || payload.runId !== targetRef.current) {
        return;
      }
      setState((s) => ({ ...s, frame: payload.jpegBase64 }));
    };
    const onStarted = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as
        { runId?: number; caseId?: number } | undefined;
      if (payload?.caseId !== caseId || typeof payload.runId !== "number") {
        return;
      }
      targetRef.current = payload.runId;
      setState({ targetRunId: payload.runId, live: true, frame: null });
    };
    // listener 签名 (event, ...args)（帧/事件载荷取 args[0]，FilePreview 同口径）
    const offFrame = window.ipcRenderer?.on("uitest:screencastFrame", onFrame);
    const offStarted = window.ipcRenderer?.on("uitest:runStarted", onStarted);
    return () => {
      offFrame?.();
      offStarted?.();
    };
  }, [caseId]);

  return state;
}

export interface RunDetailProps {
  /** runGet 结果（run + 步骤结果回放序） */
  detail: UitestRunDetail;
  /** 所属用例（修复 prompt 的用例名/caseId/入口来源） */
  caseRow: UitestCaseRow;
}

/** 状态色点（passed 绿 / failed|error 红 / skipped 灰；error 与 failed 同
 *  红系照 RunStatusBadge 先例，文案/图标区分；主题规则只禁硬编码蓝） */
const STEP_DOT_CLASS: Record<UitestStepStatus, string> = {
  passed: "bg-emerald-500",
  failed: "bg-destructive",
  error: "bg-destructive",
  skipped: "bg-muted-foreground/40",
};

const STEP_STATUS_CLASS: Record<UitestStepStatus, string> = {
  passed: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  error: "text-destructive",
  skipped: "text-muted-foreground",
};

/** 读图预览（读经 screenshotRead IPC——runs 域/三期 baselines 域共用）：
 *  缩略图点击弹出放大 Dialog；读取失败占位文案 */
function ShotPreview({
  runId,
  relPath,
  label,
  testId,
}: {
  runId: number;
  relPath: string;
  /** 缩略图 alt 与放大 Dialog 标题 */
  label: string;
  testId: string;
}) {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(false);
  const shotQuery = useQuery({
    queryKey: ["uitest", "screenshot", runId, relPath],
    queryFn: () => UitestApi.readScreenshot(runId, relPath),
    retry: false,
  });
  if (shotQuery.isError) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        {t("uitest:run.screenshotFailed")}
      </p>
    );
  }
  if (!shotQuery.data) {
    return (
      <div className="mt-1 flex h-16 w-24 items-center justify-center rounded-md border border-border/50 bg-muted/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
      </div>
    );
  }
  const src = `data:image/png;base64,${shotQuery.data}`;
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        className="mt-1 block cursor-pointer overflow-hidden rounded-md border border-border/50 transition-colors hover:border-primary/30"
        onClick={() => setOpen(true)}
      >
        <img src={src} alt={label} className="h-16 w-auto object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl border border-border/50 rounded-lg shadow-lg">
          <DialogTitle className="text-sm font-medium">{label}</DialogTitle>
          <img
            src={src}
            alt={label}
            className="max-h-[70vh] w-full rounded-md object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 失败步截图预览（ShotPreview 既有形态：失败截图标题） */
function StepScreenshot({
  runId,
  relPath,
}: {
  runId: number;
  relPath: string;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <ShotPreview
      runId={runId}
      relPath={relPath}
      label={t("uitest:run.screenshotTitle")}
      testId="run-step-shot"
    />
  );
}

/**
 * 视觉步判定（三期 R27，双信源）：步快照 matcher=screenshot 首选；
 * 快照缺失/解析失败时 detail 文案前缀兜底（core runner 文案锚——视觉
 * 不一致/尺寸过期/已捕获基线三种 detail 恒为视觉步产物）。
 */
function isVisualStepRow(
  step: UitestStepRow,
  capture: UitestStep | undefined,
): boolean {
  if (capture?.kind === "expect" && capture.matcher === "screenshot") {
    return true;
  }
  return (
    step.stepKind === "expect" &&
    step.detail !== null &&
    (step.detail.startsWith("视觉基线不一致") ||
      step.detail.startsWith("基线尺寸过期") ||
      step.detail.startsWith("已捕获基线"))
  );
}

/** diff 率解析（detail 文案锚「视觉基线不一致：diff 25% > 阈 2%」）：
 *  取 diff 值百分数文案，非视觉失败步 detail 不命中返回 null */
function parseDiffRatio(detail: string | null): string | null {
  if (detail === null) return null;
  const m = detail.match(/diff\s+([\d.]+%)/);
  return m ? m[1] : null;
}

/**
 * 视觉步展开块（三期 R27 三图并排 + R29① 设为新基线）：基线（数据根
 * uitest/baselines/<caseId>/step-<n>.png 相对路径）/ 实际（screenshotPath
 * ——persist 面归档的比对用视口图）/ 差异（diffImageRelPath，超阈步才有）
 * + diff 率徽标（detail 解析）+「设为新基线」按钮（run terminal 且该步有
 * actual——IPC 侧同样校验，双层 gating）；成功后失效基线图查询缓存。
 */
function VisualStepBlock({
  runId,
  runStatus,
  caseId,
  step,
}: {
  runId: number;
  runStatus: UitestRunDetail["run"]["status"];
  caseId: number;
  step: UitestStepRow;
}) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [setting, setSetting] = useState(false);
  const baselineRel = `uitest/baselines/${caseId}/step-${step.stepIndex}.png`;
  const hasActual = step.screenshotPath !== null;
  // 按钮双条件（R29①）：run terminal + 该步有 actual 视口图
  const canSetBaseline = runStatus !== "running" && hasActual;
  const diffRatio = parseDiffRatio(step.detail);

  async function handleSetBaseline() {
    setSetting(true);
    try {
      const result = await UitestApi.setBaseline(runId, step.stepIndex);
      if (result.ok) {
        toast.success(t("uitest:run.baselineSet"));
        // 基线图已覆盖：失效缓存让三图区读新图
        await queryClient.invalidateQueries({
          queryKey: ["uitest", "screenshot", runId, baselineRel],
        });
      } else {
        toast.error(
          t("uitest:run.baselineSetFailed", { message: result.error }),
        );
      }
    } catch (e) {
      toast.error(
        t("uitest:run.baselineSetFailed", { message: mapIpcError(e) }),
      );
    } finally {
      setSetting(false);
    }
  }

  return (
    <div data-testid="run-step-visual" className="mt-1 space-y-1">
      {(diffRatio !== null || canSetBaseline) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {diffRatio !== null && (
            <Badge
              data-testid="run-step-diff-badge"
              variant="outline"
              className="border-destructive/40 px-1.5 py-0 text-destructive"
            >
              {t("uitest:run.visualDiffBadge", { ratio: diffRatio })}
            </Badge>
          )}
          {canSetBaseline && (
            <Button
              data-testid="run-step-set-baseline"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              disabled={setting}
              onClick={() => void handleSetBaseline()}
            >
              {setting && <Loader2 className="h-3 w-3 animate-spin" />}
              {t("uitest:run.setBaseline")}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {t("uitest:run.baselineImg")}
          </p>
          <ShotPreview
            runId={runId}
            relPath={baselineRel}
            label={t("uitest:run.baselineImg")}
            testId="run-step-baseline"
          />
        </div>
        {hasActual && (
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {t("uitest:run.actualImg")}
            </p>
            <ShotPreview
              runId={runId}
              relPath={step.screenshotPath!}
              label={t("uitest:run.actualImg")}
              testId="run-step-actual"
            />
          </div>
        )}
        {step.diffImageRelPath !== null && (
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {t("uitest:run.diffImg")}
            </p>
            <ShotPreview
              runId={runId}
              relPath={step.diffImageRelPath}
              label={t("uitest:run.diffImg")}
              testId="run-step-diff"
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** 单步结果行：色点 + kind/action 摘要 + detail + 耗时 + 状态文案 + 截图
 *  （视觉步走 VisualStepBlock 三图展开——actual 与失败截图同图不重复渲染）；
 *  点击选中（EN13）→ 选中步下方展「网络/DOM」trace 段 */
function StepResultRow({
  runId,
  runStatus,
  caseId,
  step,
  index,
  capture,
  selected,
  onSelect,
  traceStep,
  traceState,
}: {
  runId: number;
  runStatus: UitestRunDetail["run"]["status"];
  caseId: number;
  step: UitestRunDetail["steps"][number];
  index: number;
  capture: UitestStep | undefined;
  /** 选中态（EN13——父面 selectedStepRowId 命中本行） */
  selected: boolean;
  /** 点击行切换选中（行内嵌按钮/折叠器点击不触发——closest 守卫） */
  onSelect: () => void;
  /** 本行配对的 trace 步（occurrence 配对见 traceStepAtRow） */
  traceStep: UitestTraceStep | undefined;
  /** trace 拉取状态（absent=旧 run 无档——段整段不渲染） */
  traceState: TraceLoadState;
}) {
  const { t } = useTranslation(["uitest"]);
  const kindLabel =
    capture !== undefined ? t(kindLabelKey(capture.kind)) : step.stepKind;
  const summary = capture !== undefined ? stepSummaryText(capture) : "";
  const visual = isVisualStepRow(step, capture);
  return (
    <li
      data-testid="run-step-row"
      className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 transition-colors ${
        selected
          ? "border-primary/40 bg-primary-subtle"
          : "border-border/50 hover:border-primary/20"
      }`}
      onClick={(e) => {
        // 行内嵌交互件（设基线按钮/截图放大/DOM 折叠器）不劫持选中
        if ((e.target as HTMLElement).closest("button, a, details")) return;
        onSelect();
      }}
    >
      <span
        data-testid="run-step-dot"
        className={`mt-2 h-2 w-2 shrink-0 rounded-full ${STEP_DOT_CLASS[step.status]}`}
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-xs text-muted-foreground">{index + 1}.</span>
          <span className="font-medium text-foreground">{kindLabel}</span>
          {step.action !== null && (
            <span className="text-xs font-medium text-muted-foreground">
              {step.action}
            </span>
          )}
          {summary.length > 0 && (
            <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
              {summary}
            </span>
          )}
        </p>
        {step.detail !== null && (
          <p
            className={`mt-0.5 text-xs ${
              step.status === "failed" || step.status === "error"
                ? "text-destructive"
                : "text-muted-foreground"
            }`}
          >
            {step.detail}
          </p>
        )}
        {visual ? (
          <VisualStepBlock
            runId={runId}
            runStatus={runStatus}
            caseId={caseId}
            step={step}
          />
        ) : (
          step.screenshotPath !== null && (
            <StepScreenshot runId={runId} relPath={step.screenshotPath} />
          )
        )}
        {selected && <StepTraceBlock state={traceState} step={traceStep} />}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span
          className={`text-xs font-medium ${STEP_STATUS_CLASS[step.status]}`}
        >
          {t(stepStatusKey(step.status))}
        </span>
        <span className="text-xs text-muted-foreground">
          {formatDuration(step.durationMs ?? undefined)}
        </span>
      </div>
    </li>
  );
}

export default function RunDetail({ detail, caseRow }: RunDetailProps) {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  const { run, steps } = detail;
  const observe = useRunObserve(run.id, caseRow.id);
  // 步骤选中态（EN13）：行 id 键（EN3 平铺 loop/branch 子步与父步同
  // stepIndex——按 index 选中会双行命中）；详情切 run 复位防串页
  const [selectedStepRowId, setSelectedStepRowId] = useState<number | null>(
    null,
  );
  useEffect(() => {
    setSelectedStepRowId(null);
  }, [run.id]);
  // run 终态 trace（EN13）：旧 run 无档 {trace:null}——选中步段隐藏。
  // enabled 门（fix r1）：运行中不拉不缓存——重放实时观察流在 runStarted
  // 时刻即挂载本组件（运行中展开详情同理），无门会在运行中拉得
  // {trace:null} 落缓存；runFinished 只失效 run 详情/列表键（trace 键
  // 无人失效）+ 全局 staleTime 30s / 关窗焦 refetch——终态后段将持续
  // 陈旧且不可分辨于「旧 run 无档」。runFinished 失效 detail → status
  // 翻终态 → enabled 翻真 → 重拉真 trace。
  const traceQuery = useQuery({
    queryKey: ["uitest", "trace", run.id],
    queryFn: () => UitestApi.readTrace(run.id),
    retry: false,
    enabled: run.status !== "running",
  });
  const trace = traceQuery.data?.trace ?? null;
  const traceState: TraceLoadState = traceQuery.isError
    ? "error"
    : traceQuery.isPending
      ? "pending"
      : trace === null
        ? "absent"
        : "ready";
  // 实时态守卫（review Minor 3）：runStarted 先于浏览器启动推送，启动失
  // 败时 run 经既有刷新链路落 terminal——此时隐藏实时区（运行中徽标 +
  // 等待帧），防「运行中」无限期滞留；帧图不受守卫（末帧可留观）
  const liveVisible = observe.live && run.status === "running";
  const snapshot = useMemo(
    () => parseStepsOrEmpty(run.stepsSnapshotJson),
    [run.stepsSnapshotJson],
  );

  /** 让 AI 修复：prompt 写入 sessionStorage 后跳新建任务页（预填不自动发送） */
  function handleHeal() {
    const prompt = buildHealPrompt(t, {
      caseRow,
      run,
      steps,
    });
    sessionStorage.setItem(HEAL_PROMPT_STORAGE_KEY, prompt);
    navigate("/module/ai/new");
  }

  return (
    <div className="space-y-2 border-t border-border/30 bg-muted/20 p-3">
      <div
        data-testid="run-detail-header"
        className="flex flex-wrap items-center gap-2"
      >
        <RunStatusBadge status={run.status} />
        <Badge
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t(triggerTypeKey(run.triggerType))}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {t("uitest:run.stepsSummary", {
            passed: run.passedSteps,
            total: run.totalSteps,
          })}
        </span>
        <span className="text-xs text-muted-foreground">
          {formatDuration(run.durationMs ?? undefined)}
        </span>
        {run.status === "failed" && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={handleHeal}
          >
            <Sparkles className="h-4 w-4" />
            {t("uitest:run.healButton")}
          </Button>
        )}
      </div>
      {(observe.frame !== null || liveVisible) && (
        <div
          data-testid="run-observe"
          className="space-y-1 rounded-lg border border-border/50 bg-muted/30 p-2"
        >
          {liveVisible && (
            <p
              data-testid="run-observe-live"
              className="flex items-center gap-1.5 text-xs font-medium text-primary"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("uitest:observe.running")}
            </p>
          )}
          {observe.frame !== null ? (
            <img
              data-testid="run-observe-frame"
              alt={t("uitest:observe.frameAlt")}
              className="max-h-64 w-full rounded-md object-contain"
              src={`data:image/jpeg;base64,${observe.frame}`}
            />
          ) : (
            liveVisible && (
              <p className="text-xs text-muted-foreground">
                {t("uitest:observe.waiting")}
              </p>
            )
          )}
        </div>
      )}
      {run.error !== null && (
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-destructive">
            {t("uitest:run.errorTitle")}
          </p>
          <pre className="whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-xs text-destructive">
            {run.error}
          </pre>
        </div>
      )}
      <ol className="space-y-1">
        {steps.map((step, pos) => (
          <StepResultRow
            key={step.id}
            runId={run.id}
            runStatus={run.status}
            caseId={caseRow.id}
            step={step}
            index={step.stepIndex}
            capture={snapshot[step.stepIndex]}
            selected={selectedStepRowId === step.id}
            onSelect={() =>
              setSelectedStepRowId((id) => (id === step.id ? null : step.id))
            }
            traceStep={traceStepAtRow(steps, pos, trace)}
            traceState={traceState}
          />
        ))}
      </ol>
    </div>
  );
}
