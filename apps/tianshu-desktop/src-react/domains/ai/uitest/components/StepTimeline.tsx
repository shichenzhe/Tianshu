// src-react/domains/ai/uitest/components/StepTimeline.tsx
/**
 * 步骤时间线（T11，只读）：stepsJson 经 @tianshu/core parseSteps 解析后
 * 每步一行——kind 图标 + kind 名 + 摘要（goto url / act action+定位摘要
 * （`role:button "提交"` 风格）/ expect matcher+非标记 / extract
 * name+schemaHint / wait 条件要点 / screenshot note）。可选 results
 * （运行详情态）：按 stepIndex 对齐叠加行尾步骤状态与 detail 文本。
 * T12 收敛：摘要/kind 文案与 parseSteps 校验文案走 lib/display 单份；
 * 运行结果的截图预览/耗时由运行结果页承载（components/run-viewer）。
 * 解析失败/空步骤各给显式态，不静默空白。
 */
import { useTranslation } from "react-i18next";
import {
  Camera,
  Check,
  CircleAlert,
  CircleX,
  GitBranch,
  Globe,
  MinusCircle,
  MousePointerClick,
  Repeat,
  ScanText,
  SearchCheck,
  Timer,
  type LucideIcon,
} from "lucide-react";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import { Badge } from "@/components/ui/badge";
import type { UitestStepRow, UitestStepStatus } from "../api/uitest.api";
import {
  kindLabelKey,
  parseStepsOrError,
  stepStatusKey,
  stepSummaryText,
} from "../lib/display";

export interface StepTimelineProps {
  /** 用例 stepsJson（或 run 的 stepsSnapshotJson） */
  stepsJson: string;
  /** 运行详情态（可选）：按 stepIndex 对齐的步骤结果行 */
  results?: UitestStepRow[];
}

// 编辑器第一批 Task 5 导出化：step-forms 表单头复用同一映射（单源）。
// EN3（工程版批 1）：loop/branch 两键编译闭合（Repeat/GitBranch）——
// 块 kind 的完整编辑 UI 后置批 7，此处只保时间线可渲染
export const KIND_ICON: Record<UitestStep["kind"], LucideIcon> = {
  goto: Globe,
  act: MousePointerClick,
  extract: ScanText,
  expect: SearchCheck,
  wait: Timer,
  screenshot: Camera,
  loop: Repeat,
  branch: GitBranch,
};

const STEP_STATUS_CLASS: Record<UitestStepStatus, string> = {
  passed: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  error: "text-destructive",
  skipped: "text-muted-foreground",
};

const STEP_STATUS_ICON: Record<UitestStepStatus, LucideIcon> = {
  passed: Check,
  failed: CircleAlert,
  // error 与 failed 同红系照 RunStatusBadge 先例，图标/文案区分（异常中断）
  error: CircleX,
  skipped: MinusCircle,
};

/** 行尾步骤结果（运行详情态叠加）：状态图标 + 文案 */
function StepResultTail({ status }: { status: UitestStepStatus }) {
  const { t } = useTranslation(["uitest"]);
  const Icon = STEP_STATUS_ICON[status];
  return (
    <span
      className={`flex shrink-0 items-center gap-1 text-xs font-medium ${STEP_STATUS_CLASS[status]}`}
    >
      <Icon className="h-3.5 w-3.5" />
      {t(stepStatusKey(status))}
    </span>
  );
}

export default function StepTimeline({
  stepsJson,
  results,
}: StepTimelineProps) {
  const { t } = useTranslation(["uitest"]);
  const parsed = parseStepsOrError(stepsJson);
  if (parsed.error !== null) {
    return (
      <p
        data-testid="step-timeline-error"
        className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
      >
        {t("uitest:timeline.invalid")}：{parsed.error}
      </p>
    );
  }
  const steps = parsed.steps;
  if (steps.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {t("uitest:timeline.empty")}
      </p>
    );
  }
  const resultByIndex = new Map((results ?? []).map((r) => [r.stepIndex, r]));
  return (
    <ol className="space-y-1">
      {steps.map((step, index) => {
        const Icon = KIND_ICON[step.kind];
        const result = resultByIndex.get(index);
        return (
          <li
            key={index}
            data-testid="step-row"
            className="flex items-start gap-2 rounded-lg border border-border/50 px-3 py-2"
          >
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary">
              <Icon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="text-xs text-muted-foreground">
                  {index + 1}.
                </span>
                <span className="font-medium text-foreground">
                  {t(kindLabelKey(step.kind))}
                </span>
                {step.kind === "expect" && step.not === true && (
                  <Badge
                    variant="outline"
                    className="border-destructive/40 px-1.5 py-0 text-destructive"
                  >
                    {t("uitest:timeline.not")}
                  </Badge>
                )}
                <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
                  {stepSummaryText(step)}
                </span>
              </p>
              {result?.detail != null && (
                <p
                  className={`mt-0.5 text-xs ${
                    result.status === "failed" || result.status === "error"
                      ? "text-destructive"
                      : "text-muted-foreground"
                  }`}
                >
                  {result.detail}
                </p>
              )}
            </div>
            {result && <StepResultTail status={result.status} />}
          </li>
        );
      })}
    </ol>
  );
}
