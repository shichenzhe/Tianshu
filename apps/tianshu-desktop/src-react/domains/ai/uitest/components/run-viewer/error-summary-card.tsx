// src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx
/**
 * 运行结果页的错误摘要卡（DR 批2 Task 6；规格 DR32）：失败或异常的运行才出
 * （通过、运行中返回 null）。
 * - 标题：有失败步是「第 N 步 · 类别」——N 是顶层序号加一，类别取运行行的
 *   failureCategory（主进程算好落库），没有归类显示「未知原因」；没有失败步
 *   （运行级错误：浏览器没起来、用例配置坏了）是「运行异常」。
 * - 原因：第一步失败的 detail；那行没带（null / 空串）就用 run.error，都没有
 *   不出原因行。运行级错误（run.error）另在「错误信息」下原样显示（pre）；
 *   run.error 是空串时不出这一区。
 * - 按钮（批 3 起四个）：「让 AI 修复」（仅 failed 且用例在——修复要用到
 *   用例行，用例没了就无从修；prompt 组装与跳转由页面做，这里只回调
 *   onHeal；与页面标题行的同一个条件）、「AI 解释」（uitest AI 判定批 3，
 *   AJ18/AJ20——失败 run 一键诊断，触发与在途守卫由页面接线 use-diagnose，
 *   这里只回调 onDiagnose；在途时按钮换「生成中…」并标 aria-disabled——
 *   照批量条先例不用原生 disabled，入口守卫在 use-diagnose 的 Set）、「在
 *   编辑器里看这一步」（链到用例编辑器的这一步 ?edit=1&step=N——step 是
 *   顶层序号；用例查不到就不出）、「复制错误信息」（标题 / 原因 / 运行级
 *   错误各一行写进剪贴板，同一句只留第一次出现的——原因与运行级错误常是
 *   同一句；复制走 chat 的 useCopyText，成功后按钮上 1.5 秒内显示「已
 *   复制」）。
 * - AI 诊断结论区（批 3，AJ20/AJ21）：diagnosis（页面透传 run.diagnosisText，
 *   T2 wire）非空才渲染——失败路径安静，不做「没有诊断」的空态；标题行可
 *   收放（缺省展开），文本原文进 pre（whitespace-pre-wrap）。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronDown, MessageSquareText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCopyText } from "@/domains/ai/chat/hooks/use-copy-text";
import type { UitestRunRow, UitestStepRow } from "../../api/uitest.api";
import { toCasePath } from "../../lib/case-detail-route";
import { HOVER_CLASS } from "../ui-classes";
import type { SentenceT } from "../../lib/step-sentence";

export interface ErrorSummaryCardProps {
  run: UitestRunRow;
  /** 第一个失败或异常的步（lib/run-viewer 的 firstFailedStep）；全过为 null */
  firstFailed: { index: number; row: UitestStepRow } | null;
  /** 用例 id；用例查不到时为 null——不出「在编辑器里看这一步」与「让 AI 修复」 */
  caseId: number | null;
  /** 「让 AI 修复」：prompt 组装与跳转由页面做 */
  onHeal: () => void;
  /** AI 诊断结论（页面透传 run.diagnosisText，T2 wire）；空/null 不渲染结论
   *  区（失败路径安静，AJ21） */
  diagnosis: string | null;
  /** 「AI 解释」：触发一次诊断（页面接线 use-diagnose，AJ18/AJ20） */
  onDiagnose: () => void;
  /** 诊断在途（按钮换「生成中…」+ aria-disabled；入口守卫在 use-diagnose） */
  diagnosing: boolean;
}

const isFailedRun = (status: UitestRunRow["status"]): boolean =>
  status === "failed" || status === "error";

/** 有内容的文本：null / undefined / 空串都算没有 */
const hasText = (value: string | null | undefined): value is string =>
  (value?.length ?? 0) > 0;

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

/** 原因：第一步失败的 detail；那行没带就用 run.error；都没有为空串（卡片
 *  不出原因行） */
function cardReason(
  run: UitestRunRow,
  firstFailed: ErrorSummaryCardProps["firstFailed"],
): string {
  return [firstFailed?.row.detail, run.error].find(hasText) ?? "";
}

/** 复制出去的错误信息：标题、原因、运行级错误各一行（没有的行不带），按行
 *  去重、保留首次出现的次序 */
function errorText(
  title: string,
  reason: string,
  runError: string | null,
): string {
  return [...new Set([title, reason, runError].filter(hasText))].join("\n");
}

/** 「在编辑器里看这一步」的目标：用例编辑器落在这一步（toCasePath 带 edit 与
 *  step——?edit=1&step=N，step 是顶层序号）；没有失败步或用例查不到为 null
 *  （按钮不出） */
function editorPath(
  caseId: number | null,
  firstFailed: ErrorSummaryCardProps["firstFailed"],
): string | null {
  if (caseId === null || firstFailed === null) return null;
  return toCasePath(caseId, { edit: true, step: firstFailed.index });
}

export function ErrorSummaryCard(
  props: ErrorSummaryCardProps,
): JSX.Element | null {
  if (!isFailedRun(props.run.status)) return null;
  return <ErrorSummaryCardBody {...props} />;
}

/** 标题与原因两行的外观 */
const TITLE_CLASS = "text-sm font-medium text-destructive";
const REASON_CLASS = "whitespace-pre-wrap break-words text-xs text-foreground";

interface CardHeadingProps {
  title: string;
  reason: string;
}

/** 标题与原因两行（原因为空不出第二行） */
function CardHeading({ title, reason }: CardHeadingProps): JSX.Element {
  return (
    <>
      <p data-testid="run-error-title" className={TITLE_CLASS}>
        {title}
      </p>
      {reason.length > 0 && (
        <p data-testid="run-error-reason" className={REASON_CLASS}>
          {reason}
        </p>
      )}
    </>
  );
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

/** 「让 AI 修复」（出不出由 CardActions 定：仅 failed 且用例在） */
function HealButton({ onHeal }: { onHeal: () => void }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      data-testid="run-heal"
      variant="outline"
      size="sm"
      className={`h-7 ${HOVER_CLASS}`}
      onClick={onHeal}
    >
      <Sparkles className="h-4 w-4" />
      {t("uitest:run.healButton")}
    </Button>
  );
}

/** 「AI 解释」（uitest AI 判定批 3，AJ18/AJ20）：失败 run 的错误摘要卡上触发
 *  一键诊断。在途不挡重复点击的第二道防线在 use-diagnose 的入口守卫
 *  （Set）；这里的 aria-disabled 只是视觉/无障碍语义，照批量条先例不用
 *  原生 disabled（P3-90——聚焦它的键盘用户不在运行开始时失焦） */
function DiagnoseButton({
  onDiagnose,
  diagnosing,
}: {
  onDiagnose: () => void;
  diagnosing: boolean;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      data-testid="diagnose-button"
      type="button"
      variant="outline"
      size="sm"
      className={`h-7 ${HOVER_CLASS} ${diagnosing ? "opacity-60" : ""}`}
      aria-disabled={diagnosing}
      onClick={onDiagnose}
    >
      <MessageSquareText className="h-4 w-4" aria-hidden="true" />
      {diagnosing
        ? t("uitest:errorCard.diagnosing")
        : t("uitest:errorCard.diagnoseButton")}
    </Button>
  );
}

/** 「在编辑器里看这一步」：链到用例编辑器的这一步（Button asChild → a） */
function EditorLinkButton({ path }: { path: string }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      data-testid="run-open-in-editor"
      variant="outline"
      size="sm"
      className={`h-7 ${HOVER_CLASS}`}
      asChild
    >
      <Link to={path}>{t("uitest:errorCard.openInEditor")}</Link>
    </Button>
  );
}

/** 「复制错误信息」：写剪贴板 + 成功 toast；成功后 1.5 秒内文案换成「已复制」 */
function CopyErrorButton({ text }: { text: string }): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const { copied, copyText } = useCopyText();
  return (
    <Button
      data-testid="run-copy-error"
      variant="outline"
      size="sm"
      className={`h-7 ${HOVER_CLASS}`}
      onClick={() => void copyText(text)}
    >
      {t(copied ? "common:copied" : "uitest:errorCard.copy")}
    </Button>
  );
}

/** AI 诊断结论区（uitest AI 判定批 3，AJ20/AJ21）：diagnosis 非空才渲染（门
 *  在 Body）；标题行可收放，缺省展开。样式全走主题变量——border-border/50
 *  弹出层规范、text-muted-foreground，无硬编码色。AI 判定批 4 收口
 *  （deferred minors ⑯⑰）：诊断原文进 pre 加 break-words（长串不断行
 *  会撑破卡片——同卡 REASON_CLASS 先例）；折叠按钮改复合可访问名
 *  （「收起 AI 诊断」/「展开 AI 诊断」——按钮可见文本只有「AI 诊断」，
 *  单听「收起」不知道收的是什么）+ aria-expanded={open}（可折叠控件
 *  的展开态语义） */
function DiagnosisBlock({ diagnosis }: { diagnosis: string }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(true);
  return (
    <div
      data-testid="diagnosis-block"
      className="rounded-md border border-border/50 p-3"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={
          open
            ? t("uitest:errorCard.diagnosisCollapse")
            : t("uitest:errorCard.diagnosisExpand")
        }
        aria-expanded={open}
        className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground"
      >
        <span>{t("uitest:errorCard.diagnosisTitle")}</span>
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 transition-transform ${open ? "" : "-rotate-90"}`}
        />
      </button>
      {open && (
        <pre className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed">
          {diagnosis}
        </pre>
      )}
    </div>
  );
}

interface CardActionsProps extends ErrorSummaryCardProps {
  /** 复制出去的文本（标题 / 原因 / 运行级错误，已按行去重） */
  text: string;
}

/** 四个按钮与各自的门：「让 AI 修复」仅 failed 且用例在；「AI 解释」恒在
 *  （卡片只在失败/异常的运行出，通道侧另有 running 拒绝——AJ18）；「在编辑器
 *  里看这一步」要有失败步且用例在；复制恒在 */
function CardActions({
  run,
  firstFailed,
  caseId,
  onHeal,
  onDiagnose,
  diagnosing,
  text,
}: CardActionsProps): JSX.Element {
  const path = editorPath(caseId, firstFailed);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {run.status === "failed" && caseId !== null && (
        <HealButton onHeal={onHeal} />
      )}
      <DiagnoseButton onDiagnose={onDiagnose} diagnosing={diagnosing} />
      {path !== null && <EditorLinkButton path={path} />}
      <CopyErrorButton text={text} />
    </div>
  );
}

/** 卡片本体（出不出由 ErrorSummaryCard 定——hooks 都在这一层，不受早返影响） */
function ErrorSummaryCardBody(props: ErrorSummaryCardProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const title = cardTitle(t, props.run, props.firstFailed);
  const reason = cardReason(props.run, props.firstFailed);
  return (
    <div
      data-testid="run-error-card"
      className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
    >
      <CardHeading title={title} reason={reason} />
      {hasText(props.run.error) && <RunErrorBlock error={props.run.error} />}
      <CardActions
        {...props}
        text={errorText(title, reason, props.run.error)}
      />
      {props.diagnosis ? <DiagnosisBlock diagnosis={props.diagnosis} /> : null}
    </div>
  );
}
