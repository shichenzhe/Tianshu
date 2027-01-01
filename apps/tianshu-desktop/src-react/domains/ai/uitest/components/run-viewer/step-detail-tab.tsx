// src-react/domains/ai/uitest/components/run-viewer/step-detail-tab.tsx
/**
 * 运行查看器的「步骤详情」标签（DR 批2 Task 5；规格 DR31）：焦点行这一步的
 * 开始时间 / 耗时 / 结果原文（detail 原文）/ AI 复核结论（AI 判定批 2，
 * AJ17：已复核——reviewStatus 三态之一——的步才出这一条，值 = 三态文案 +
 * reason 原文；未复核的步不出，运行页保持安静）+ 这次运行的步骤快照里这一
 * 步的 JSON（格式化后可一键复制——复制走 chat 的 useCopyText：写剪贴板 + 成功
 * toast，按钮上 1.5 秒内显示「已复制」）。快照里没有这一步（旧运行的快照
 * 解析不出）时 JSON 区给占位，其余照常。
 */
import type { JSX, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import { useCopyText } from "@/domains/ai/chat/hooks/use-copy-text";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import type { UitestStepRow } from "../../api/uitest.api";
import {
  isUitestReviewStatus,
  REVIEW_STATUS_TEXT_KEY,
} from "../../lib/run-viewer";
import { HOVER_CLASS } from "../ui-classes";

export interface StepDetailTabProps {
  /** 这次运行的步骤快照里这一步；快照解析失败或越界时 undefined */
  step: UitestStep | undefined;
  /** 焦点行（结果行） */
  row: UitestStepRow;
}

/** 缺省值的占位（与 formatDuration 的缺省同一记号） */
const EMPTY_VALUE = "-";

/** 一条事实：dt 标签 + dd 值 */
function Fact({
  label,
  testId,
  children,
}: {
  label: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd data-testid={testId} className="min-w-0 break-words text-foreground">
        {children}
      </dd>
    </>
  );
}

/** 步骤快照 JSON + 复制按钮；快照里没有这一步给占位。pre 是滚动容器（max-h 32rem、
 *  overflow-auto）而里面没有可聚焦元素：tabIndex 0，只读键盘的用户才滚得到
 *  （DR 批4 修复波 C2-1，与 dom-tab 的 pre 同款） */
function StepJson({ step }: { step: UitestStep | undefined }) {
  const { t } = useTranslation(["uitest", "common"]);
  const { copied, copyText } = useCopyText();
  if (step === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("uitest:viewer.noStepJson")}
      </p>
    );
  }
  const json = JSON.stringify(step, null, 2);
  return (
    <div className="space-y-1">
      <div className="flex justify-end">
        <Button
          data-testid="run-view-copy-json"
          variant="outline"
          size="sm"
          className={`h-6 px-2 text-xs ${HOVER_CLASS}`}
          onClick={() => void copyText(json)}
        >
          {t(copied ? "common:copied" : "uitest:viewer.copyJson")}
        </Button>
      </div>
      <pre
        data-testid="run-view-step-json"
        tabIndex={0}
        className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/50 bg-muted/30 p-2 font-mono text-xs"
      >
        {json}
      </pre>
    </div>
  );
}

export function StepDetailTab({ step, row }: StepDetailTabProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="space-y-3 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <Fact label={t("uitest:viewer.startedAt")}>
          {formatDateTime(row.startedAt)}
        </Fact>
        <Fact label={t("uitest:viewer.duration")}>
          {formatDuration(row.durationMs ?? undefined)}
        </Fact>
        <Fact
          label={t("uitest:viewer.resultDetail")}
          testId="run-view-step-detail"
        >
          {row.detail ?? EMPTY_VALUE}
        </Fact>
        {isUitestReviewStatus(row.reviewStatus) && (
          <Fact
            label={t("uitest:aiReview.label")}
            testId="run-view-step-review"
          >
            {t(REVIEW_STATUS_TEXT_KEY[row.reviewStatus])}
            {/* 空串不渲染（终审 M1——reason 非字符串等路径落 "" 时不出空行） */}
            {!!row.reviewText && (
              <span className="block">{row.reviewText}</span>
            )}
          </Fact>
        )}
      </dl>
      <StepJson step={step} />
    </div>
  );
}
