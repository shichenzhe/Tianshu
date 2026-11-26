// src-react/domains/ai/uitest/components/StepTimeline.tsx
/**
 * 步骤时间线（T11，只读）：stepsJson 经 @tianshu/core parseSteps 解析后
 * 每步一行——kind 图标 + kind 名 + 摘要（goto url / act action+定位摘要
 * （`role:button "提交"` 风格）/ expect matcher+非标记 / extract
 * name+schemaHint / wait 条件要点 / screenshot note）。可选 results
 * （运行详情态）：按 stepIndex 对齐叠加行尾步骤状态与 detail 文本
 * （截图预览 T12 接）。解析失败/空步骤各给显式态，不静默空白。
 */
import { useTranslation } from "react-i18next";
import {
  Camera,
  Check,
  CircleAlert,
  Globe,
  MinusCircle,
  MousePointerClick,
  ScanText,
  SearchCheck,
  Timer,
  type LucideIcon,
} from "lucide-react";
import {
  parseSteps,
  type LocatorChain,
  type LocatorHint,
  type UitestStep,
} from "@tianshu/core";
import { Badge } from "@/components/ui/badge";
import type { UitestStepRow, UitestStepStatus } from "../api/uitest.api";

export interface StepTimelineProps {
  /** 用例 stepsJson（或 run 的 stepsSnapshotJson） */
  stepsJson: string;
  /** 运行详情态（可选）：按 stepIndex 对齐的步骤结果行 */
  results?: UitestStepRow[];
}

const KIND_ICON: Record<UitestStep["kind"], LucideIcon> = {
  goto: Globe,
  act: MousePointerClick,
  extract: ScanText,
  expect: SearchCheck,
  wait: Timer,
  screenshot: Camera,
};

const STEP_STATUS_CLASS: Record<UitestStepStatus, string> = {
  passed: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  skipped: "text-muted-foreground",
};

const STEP_STATUS_ICON: Record<UitestStepStatus, LucideIcon> = {
  passed: Check,
  failed: CircleAlert,
  skipped: MinusCircle,
};

const upperFirst = (text: string) => text[0].toUpperCase() + text.slice(1);
const kindLabelKey = (kind: UitestStep["kind"]) =>
  `uitest:step.kind${upperFirst(kind)}`;

/** 单条定位提示摘要：`role:button "提交"` / `text:"登录"` 风格 */
function hintSummary(hint: LocatorHint): string {
  switch (hint.by) {
    case "role":
      return `role:${hint.role}${hint.name !== undefined ? ` "${hint.name}"` : ""}`;
    case "text":
      return `text:"${hint.text}"`;
    case "label":
      return `label:"${hint.label}"`;
    case "placeholder":
      return `placeholder:"${hint.text}"`;
    case "testId":
      return `testId:"${hint.id}"`;
    case "css":
      return `css:${hint.selector}`;
  }
}

/** 定位链摘要：多 hint 以 >> 串联（候选回退序） */
function locatorsSummary(locators: LocatorChain): string {
  return locators.map(hintSummary).join(" >> ");
}

function actSummary(step: Extract<UitestStep, { kind: "act" }>): string {
  const value = step.value !== undefined ? ` "${step.value}"` : "";
  return `${step.action} ${locatorsSummary(step.locators)}${value}`;
}

/** 各 kind 摘要正文（kind 名/图标之外的补充信息） */
function stepSummary(step: UitestStep): string {
  switch (step.kind) {
    case "goto":
      return step.url;
    case "act":
      return actSummary(step);
    case "expect":
      return [step.matcher, step.locators ? locatorsSummary(step.locators) : ""]
        .filter(Boolean)
        .join(" ");
    case "extract":
      return `${step.name} · ${step.schemaHint}`;
    case "wait":
      return waitSummary(step);
    case "screenshot":
      return step.note ?? "";
  }
}

/** wait 分支要点：selector 定位 / url 地址 / timeout 时长 */
function waitSummary(step: Extract<UitestStep, { kind: "wait" }>): string {
  if (step.for === "url") return `url ${step.url ?? ""}`.trim();
  if (step.for === "timeout") return `timeout ${step.ms ?? 0}ms`;
  return `selector ${step.locators ? locatorsSummary(step.locators) : ""}`.trim();
}

/** 行尾步骤结果（运行详情态叠加）：状态图标 + 文案 */
function StepResultTail({ status }: { status: UitestStepStatus }) {
  const { t } = useTranslation(["uitest"]);
  const Icon = STEP_STATUS_ICON[status];
  return (
    <span
      className={`flex shrink-0 items-center gap-1 text-xs font-medium ${STEP_STATUS_CLASS[status]}`}
    >
      <Icon className="h-3.5 w-3.5" />
      {t(`uitest:run.step${upperFirst(status)}`)}
    </span>
  );
}

export default function StepTimeline({
  stepsJson,
  results,
}: StepTimelineProps) {
  const { t } = useTranslation(["uitest"]);
  let steps: UitestStep[];
  try {
    steps = parseSteps(stepsJson);
  } catch (cause) {
    return (
      <p
        data-testid="step-timeline-error"
        className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
      >
        {t("uitest:timeline.invalid")}
        {cause instanceof Error ? `：${cause.message}` : ""}
      </p>
    );
  }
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
                  {stepSummary(step)}
                </span>
              </p>
              {result?.detail != null && (
                <p
                  className={`mt-0.5 text-xs ${
                    result.status === "failed"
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
