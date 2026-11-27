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
 * 二期 T4 重放实时观察区（R21）：订阅 uitest:screencastFrame 只采纳
 * runId 帧且命中帧目标（sessionId 帧归会话观察 tab，二义隔离），帧
 * 渲染 <img>（区块仅在有帧或运行中后显示）；另订阅 uitest:runStarted
 * （caseId 匹配当前详情用例）→「运行中」实时区挂载且帧目标切新 run；
 * run 已 terminal（经既有刷新链路到达）时隐藏实时区防滞留；详情切换
 * run 复位防串页；卸载双 off。
 *
 * 步骤摘要/kind 文案与 run 状态 key 复用 lib/display 单份；prompt 组装
 * 与长度策略在 lib/heal-prompt。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatDuration } from "@/domains/ai/automation/lib/run-display";
import type { UitestStep } from "@tianshu/core";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestRunDetail,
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

/** screencast 帧载荷（electron uitest-screencast 契约：帧目标
 *  sessionId/runId 二者恰一） */
interface ScreencastFramePayload {
  sessionId?: number;
  runId?: number;
  jpegBase64: string;
}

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

/** 状态色点（passed 绿 / failed 红 / skipped 灰；主题规则只禁硬编码蓝） */
const STEP_DOT_CLASS: Record<UitestStepStatus, string> = {
  passed: "bg-emerald-500",
  failed: "bg-destructive",
  skipped: "bg-muted-foreground/40",
};

const STEP_STATUS_CLASS: Record<UitestStepStatus, string> = {
  passed: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  skipped: "text-muted-foreground",
};

/** 失败步截图预览：缩略图点击弹出放大 Dialog；读取失败占位文案 */
function StepScreenshot({
  runId,
  relPath,
}: {
  runId: number;
  relPath: string;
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
        data-testid="run-step-shot"
        className="mt-1 block cursor-pointer overflow-hidden rounded-md border border-border/50 transition-colors hover:border-primary/30"
        onClick={() => setOpen(true)}
      >
        <img
          src={src}
          alt={t("uitest:run.screenshotTitle")}
          className="h-16 w-auto object-cover"
        />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl border border-border/50 rounded-lg shadow-lg">
          <DialogTitle className="text-sm font-medium">
            {t("uitest:run.screenshotTitle")}
          </DialogTitle>
          <img
            src={src}
            alt={t("uitest:run.screenshotTitle")}
            className="max-h-[70vh] w-full rounded-md object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 单步结果行：色点 + kind/action 摘要 + detail + 耗时 + 状态文案 + 截图 */
function StepResultRow({
  runId,
  step,
  index,
  capture,
}: {
  runId: number;
  step: UitestRunDetail["steps"][number];
  index: number;
  capture: UitestStep | undefined;
}) {
  const { t } = useTranslation(["uitest"]);
  const kindLabel =
    capture !== undefined ? t(kindLabelKey(capture.kind)) : step.stepKind;
  const summary = capture !== undefined ? stepSummaryText(capture) : "";
  return (
    <li
      data-testid="run-step-row"
      className="flex items-start gap-2 rounded-lg border border-border/50 px-3 py-2"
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
              step.status === "failed"
                ? "text-destructive"
                : "text-muted-foreground"
            }`}
          >
            {step.detail}
          </p>
        )}
        {step.screenshotPath !== null && (
          <StepScreenshot runId={runId} relPath={step.screenshotPath} />
        )}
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
        {steps.map((step) => (
          <StepResultRow
            key={step.stepIndex}
            runId={run.id}
            step={step}
            index={step.stepIndex}
            capture={snapshot[step.stepIndex]}
          />
        ))}
      </ol>
    </div>
  );
}
