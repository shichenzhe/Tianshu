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
 * 步骤摘要/kind 文案与 run 状态 key 复用 lib/display 单份；prompt 组装
 * 与长度策略在 lib/heal-prompt。
 */
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatDuration } from "@/domains/ai/automation/lib/run-display";
import { parseSteps, type UitestStep } from "@tianshu/core";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestRunDetail,
  type UitestStepStatus,
} from "../api/uitest.api";
import {
  kindLabelKey,
  stepStatusKey,
  stepSummaryText,
  triggerTypeKey,
} from "../lib/display";
import { buildHealPrompt, HEAL_PROMPT_STORAGE_KEY } from "../lib/heal-prompt";
import { RunStatusBadge } from "./RunStatusBadge";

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

/** 快照解析（失败仅得空列表，摘要退化为结果行 action） */
function snapshotOf(stepsJson: string): UitestStep[] {
  try {
    return parseSteps(stepsJson);
  } catch {
    return [];
  }
}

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
  const src = `data:image/jpeg;base64,${shotQuery.data}`;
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
  const snapshot = useMemo(
    () => snapshotOf(run.stepsSnapshotJson),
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
