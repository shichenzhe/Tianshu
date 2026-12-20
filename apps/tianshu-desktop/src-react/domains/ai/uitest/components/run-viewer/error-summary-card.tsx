// src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx
/**
 * 运行结果页的错误摘要卡（DR 批2 Task 6；规格 DR32）：失败或异常的运行才出
 * （通过、运行中返回 null）。
 * - 标题：有失败步是「第 N 步 · 类别」——N 是顶层序号加一，类别取运行行的
 *   failureCategory（主进程算好落库），没有归类显示「未知原因」；没有失败步
 *   （运行级错误：浏览器没起来、用例配置坏了）是「运行异常」。
 * - 原因：第一步失败的 detail；没有失败步（或那行没带 detail）是 run.error。
 *   运行级错误（run.error）另在「错误信息」下原样显示（pre）。
 * - 三个按钮：「让 AI 修复」（仅 failed 且用例在——修复要用到用例行，用例
 *   没了就无从修；prompt 组装与跳转由页面做，这里只回调 onHeal；与页面
 *   标题行的同一个条件）、「在编辑器里看这一步」（链到用例编辑器的这一步
 *   ?edit=1&step=N——step 是顶层序号；用例查不到就不出）、「复制错误信息」
 *   （标题 / 原因 / 运行级错误各一行写进剪贴板——复制走 chat 的 useCopyText，
 *   成功后按钮上 1.5 秒内显示「已复制」）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCopyText } from "@/domains/ai/chat/hooks/use-copy-text";
import type { UitestRunRow, UitestStepRow } from "../../api/uitest.api";
import type { SentenceT } from "../../lib/step-sentence";

export interface ErrorSummaryCardProps {
  run: UitestRunRow;
  /** 第一个失败或异常的步（lib/run-viewer 的 firstFailedStep）；全过为 null */
  firstFailed: { index: number; row: UitestStepRow } | null;
  /** 用例 id；用例查不到时为 null——不出「在编辑器里看这一步」与「让 AI 修复」 */
  caseId: number | null;
  /** 「让 AI 修复」：prompt 组装与跳转由页面做 */
  onHeal: () => void;
}

/** 卡片上的小按钮共用的外观（照旧详情页头部按钮） */
const BUTTON_CLASS =
  "h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

const isFailedRun = (status: UitestRunRow["status"]): boolean =>
  status === "failed" || status === "error";

/** 失败类别的文案：failureCategory 七类，没有归类的按 unknown */
const failureCategoryLabel = (t: SentenceT, run: UitestRunRow): string =>
  t(`uitest:failureHint_${run.failureCategory ?? "unknown"}`);

/** 标题：有失败步是「第 N 步 · 类别」；没有失败步（运行级错误）是「运行异常」 */
function cardTitle(
  t: SentenceT,
  run: UitestRunRow,
  firstFailed: ErrorSummaryCardProps["firstFailed"],
): string {
  if (firstFailed === null) return t("uitest:errorCard.runLevel");
  return t("uitest:errorCard.stepCategory", {
    step: firstFailed.index + 1,
    category: failureCategoryLabel(t, run),
  });
}

/** 原因：第一步失败的 detail；没有失败步（或那行没带 detail）是 run.error */
function cardReason(
  run: UitestRunRow,
  firstFailed: ErrorSummaryCardProps["firstFailed"],
): string {
  return firstFailed?.row.detail ?? run.error ?? "";
}

/** 复制出去的错误信息：标题、原因、运行级错误各一行（没有的行不带） */
const errorText = (
  title: string,
  reason: string,
  runError: string | null,
): string => [title, reason, runError].filter(Boolean).join("\n");

/** 「在编辑器里看这一步」的目标：用例编辑器落在这一步（?edit=1&step=N，
 *  step 是顶层序号）；没有失败步或用例查不到为 null（按钮不出） */
function editorPath(
  caseId: number | null,
  firstFailed: ErrorSummaryCardProps["firstFailed"],
): string | null {
  if (caseId === null || firstFailed === null) return null;
  return `/module/ai/uitest/case/${caseId}?edit=1&step=${firstFailed.index}`;
}

export function ErrorSummaryCard(
  props: ErrorSummaryCardProps,
): JSX.Element | null {
  if (!isFailedRun(props.run.status)) return null;
  return <ErrorCardBody {...props} />;
}

/** 运行级错误（run.error）原样显示：「错误信息」标题 + pre */
function RunErrorBlock({ error }: { error: string }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="space-y-0.5">
      <p className="text-xs font-medium text-destructive">
        {t("uitest:run.errorTitle")}
      </p>
      <pre
        data-testid="run-error-raw"
        className="whitespace-pre-wrap break-all rounded-md bg-destructive/10 p-2 font-mono text-xs text-destructive"
      >
        {error}
      </pre>
    </div>
  );
}

/** 卡片本体（出不出由 ErrorSummaryCard 定——hooks 都在这一层，不受早返影响） */
function ErrorCardBody({
  run,
  firstFailed,
  caseId,
  onHeal,
}: ErrorSummaryCardProps): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const { copied, copyText } = useCopyText();
  const title = cardTitle(t, run, firstFailed);
  const reason = cardReason(run, firstFailed);
  const path = editorPath(caseId, firstFailed);
  const canHeal = run.status === "failed" && caseId !== null;
  return (
    <div
      data-testid="run-error-card"
      className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
    >
      <p
        data-testid="run-error-title"
        className="text-sm font-medium text-destructive"
      >
        {title}
      </p>
      {reason.length > 0 && (
        <p
          data-testid="run-error-reason"
          className="whitespace-pre-wrap break-words text-xs text-foreground"
        >
          {reason}
        </p>
      )}
      {run.error !== null && <RunErrorBlock error={run.error} />}
      <div className="flex flex-wrap items-center gap-2">
        {canHeal && (
          <Button
            data-testid="run-heal"
            variant="outline"
            size="sm"
            className={BUTTON_CLASS}
            onClick={onHeal}
          >
            <Sparkles className="h-4 w-4" />
            {t("uitest:run.healButton")}
          </Button>
        )}
        {path !== null && (
          <Button
            data-testid="run-open-in-editor"
            variant="outline"
            size="sm"
            className={BUTTON_CLASS}
            asChild
          >
            <Link to={path}>{t("uitest:errorCard.openInEditor")}</Link>
          </Button>
        )}
        <Button
          data-testid="run-copy-error"
          variant="outline"
          size="sm"
          className={BUTTON_CLASS}
          onClick={() => void copyText(errorText(title, reason, run.error))}
        >
          {t(copied ? "common:copied" : "uitest:errorCard.copy")}
        </Button>
      </div>
    </div>
  );
}
