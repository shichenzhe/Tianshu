// src-react/domains/ai/uitest/components/step-list.tsx
/**
 * 用例详情页「步骤」标签页的步骤清单（DR 批3 Task 10；规格 DR42，裁定 B3-14）：
 * 按用例的步骤快照排列，可叠加最近一次运行的结果。
 * - 新件，不从批 2 的 StepListPane 抽行渲染：那边按结果行分组（运行结果页左栏，
 *   只有落了结果行的步才出现），这边按快照步骤排列——每一步恒有一行，这次运行
 *   没执行到的步也在，只是没有状态。
 * - 行：li[data-testid=step-row]（叠加时带 data-status）。类型图标（KIND_ICON）、
 *   从 1 起的序号、类型徽标（stepKindLabelKey）、一句话描述（stepSentence）；
 *   ai 断言行在类型徽标后并列出「AI 断言」徽标（AJ28，判据 isAiAssertStep
 *   双信源——见 aiAssertOf 注释）；sentenceOmitsTarget 为真的步另出一列定位器（locatorLabel）。行尾是状态点
 *   （STEP_DOT_CLASS，另给读屏一份 stepStatusKey 的文字）与耗时（formatDuration，
 *   取组上的 durationMs；这一步没有结果行时只有「-」）。失败或异常的步整行
 *   bg-destructive/5。
 * - onSelect 给了、且这一步在这次运行里有结果行（group 在）时，整行是一个占满
 *   宽度、左对齐的 button（点去最近一次运行的 ?step=N，回调从 0 起的序号）；
 *   onSelect 为 null、或没有结果行时行不可点（渲染成 div）——没有结果行就没有
 *   ?step=N 可去，点了只会落到运行页的第一步（effectiveStepSelection 的回落）。
 * - 块的子行（叠加时）：loop / branch 的组里除汇总行（组内最后一行、块类型、
 *   通过——批 2 的 R-11；StepGroup.summary）之外的行都算子行，缩进排在父行
 *   下面，序号 N.1、N.2…，内容照批 2 的子行（类型徽标 + 动作 + 结果原文；块类型
 *   的行把 detail 当结论显示），不可点。结果表里没有子步在块内的位置，对不上
 *   快照，所以子行不生成一句话描述。
 * - 没有步骤时只显示调用方给的 emptyText。
 * 叠加开关、跳转与「最近一次运行」的取数都在页面（Task 13）；这里只照 props 画。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/domains/ai/automation/lib/run-display";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestStepRow, UitestStepStatus } from "../api/uitest.api";
import { stepKindLabelKey, stepStatusKey } from "../lib/display";
import {
  STEP_DOT_CLASS,
  isAiAssertStep,
  isAiExpectStep,
  isBlockStepKind,
  type StepGroup,
} from "../lib/run-viewer";
import {
  locatorLabel,
  sentenceOmitsTarget,
  stepSentence,
  type SentenceT,
} from "../lib/step-sentence";
import { KIND_ICON } from "./step-kind";

export interface StepListProps {
  steps: readonly UitestStep[];
  /** 叠加的运行结果（lib/run-viewer 的 groupRunSteps 产物）；null = 不叠加 */
  groups: readonly StepGroup[] | null;
  /** 叠加时点行——去最近一次运行的 ?step=N；null = 行不可点（这次运行没有
   *  结果行的步，不管给没给 onSelect 都不可点） */
  onSelect: ((index: number) => void) | null;
  /** 没有步骤时的说明 */
  emptyText: string;
}

/** 类型徽标的外观（行与子行共用） */
const BADGE_CLASS = "px-1.5 py-0 text-[10px] font-medium text-muted-foreground";

/** 行与子行共用的底色、内边距（行是按钮或 div，子行是 li） */
const ROW_CLASS = "flex w-full items-start gap-2 rounded-md px-2 py-1.5";

const isProblem = (status: UitestStepStatus): boolean =>
  status === "failed" || status === "error";

/** 结果行上的 stepKind 的徽标文案（子行用）：已知 kind 走文案，结果行带了
 *  schema 里没有的值才显示原值 */
function rowKindLabel(t: SentenceT, stepKind: string): string {
  const key = stepKindLabelKey(stepKind);
  return key === null ? stepKind : t(key);
}

/** 定位器列：句子里不带目标（lib/step-sentence 的 sentenceOmitsTarget 单份
 *  判定）且定位链有可读名时才有 */
function locatorOf(step: UitestStep): string | null {
  return sentenceOmitsTarget(step) ? locatorLabel(step.locators) : null;
}

/** 块里的子行（汇总行除外）；非块步的那一行就是父行自己，没有子行 */
function subRows(group: StepGroup): UitestStepRow[] {
  if (!group.isBlock) return [];
  return group.rows.filter((row) => row !== group.summary);
}

/** AJ28：这一步该不该出「AI 断言」徽标（data-testid=step-ai）——判据单份
 *  isAiAssertStep（双信源：快照 matcher=ai 首选 + detail 的 [AI 断言] 前缀
 *  兜底）。capture 取当前步（详情页的清单按用例的步骤快照排——快照信源
 *  是主信源），行取叠加组的末行（运行结果行）；块组不出（末行 detail 不
 *  属于块父步）、没叠加 / 没结果行时只有快照信源（isAiExpectStep 单份） */
function aiAssertOf(step: UitestStep, group: StepGroup | undefined): boolean {
  const row =
    group === undefined || group.isBlock ? undefined : group.rows.at(-1);
  return (
    isAiExpectStep(step) || (row !== undefined && isAiAssertStep(row, step))
  );
}

/** 状态点：通过绿 / 失败与异常红 / 跳过灰（颜色在 STEP_DOT_CLASS；状态文字
 *  另有一份给读屏） */
function StepDot({
  status,
  className,
}: {
  status: UitestStepStatus;
  className?: string;
}): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-testid="step-dot"
      className={cn(
        "h-2 w-2 shrink-0 rounded-full",
        className,
        STEP_DOT_CLASS[status],
      )}
    />
  );
}

/** 行尾（叠加时每行都有，列不跳动）：状态点、耗时、只给读屏的状态文字。
 *  这一步在这次运行里没有结果行时只有耗时的「-」——没有状态可画 */
function StepTail({
  group,
  t,
}: {
  group: StepGroup | undefined;
  t: SentenceT;
}): JSX.Element {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      {group !== undefined && <StepDot status={group.status} />}
      <span data-testid="step-duration" className="tabular-nums">
        {formatDuration(group?.durationMs)}
      </span>
      {group !== undefined && (
        <span data-testid="step-sr-status" className="sr-only">
          {t(stepStatusKey(group.status))}
        </span>
      )}
    </span>
  );
}

interface StepRowProps {
  step: UitestStep;
  /** 顶层序号（从 0 起） */
  index: number;
  /** 叠加着（行尾出状态与耗时；块下面出子行） */
  overlay: boolean;
  /** 叠加时这一步的组；这次运行没有它的结果行时 undefined */
  group: StepGroup | undefined;
  onSelect: ((index: number) => void) | null;
  t: SentenceT;
}

/** 一步一行：本体（图标、序号、类型徽标、描述、定位器列、行尾）在可点时是一个
 *  占满宽度、左对齐的 button，否则是不可点的 div；叠加时块下面跟缩进的子行。
 *  失败或异常的步整行淡红底 */
function StepRow({
  step,
  index,
  overlay,
  group,
  onSelect,
  t,
}: StepRowProps): JSX.Element {
  const Icon = KIND_ICON[step.kind];
  const kindKey = stepKindLabelKey(step.kind);
  const locator = locatorOf(step);
  const subs = group === undefined ? [] : subRows(group);
  // 没有结果行的步不可点：没有 ?step=N 可去
  const target = onSelect !== null && group !== undefined ? onSelect : null;
  const body = (
    <>
      <Icon
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span
        data-testid="step-number"
        className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
      >
        {index + 1}
      </span>
      {kindKey !== null && (
        <Badge
          data-testid="step-kind"
          variant="outline"
          className={BADGE_CLASS}
        >
          {t(kindKey)}
        </Badge>
      )}
      {aiAssertOf(step, group) && (
        <Badge data-testid="step-ai" variant="outline" className={BADGE_CLASS}>
          {t("uitest:aiAssert.badge")}
        </Badge>
      )}
      <span
        data-testid="step-desc"
        className="min-w-0 flex-1 break-words text-sm text-foreground"
      >
        {stepSentence(t, step)}
      </span>
      {locator !== null && (
        <span
          data-testid="step-locator"
          className="max-w-[40%] min-w-0 shrink-0 truncate text-xs text-muted-foreground"
        >
          {locator}
        </span>
      )}
      {overlay && <StepTail group={group} t={t} />}
    </>
  );
  return (
    <li
      data-testid="step-row"
      data-index={index}
      data-status={group?.status}
      className={cn(
        "rounded-md",
        group !== undefined && isProblem(group.status) && "bg-destructive/5",
      )}
    >
      {target === null ? (
        <div className={ROW_CLASS}>{body}</div>
      ) : (
        <button
          type="button"
          className={cn(
            ROW_CLASS,
            "cursor-pointer text-left hover:bg-primary-subtle",
          )}
          onClick={() => target(index)}
        >
          {body}
        </button>
      )}
      {subs.length > 0 && (
        <ul className="mb-1 ml-4 space-y-0.5 border-l border-border/50">
          {subs.map((row, position) => (
            <StepSubRow
              key={row.id}
              row={row}
              label={`${index + 1}.${position + 1}`}
              t={t}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 块里的一条子行：序号 N.k、状态点、类型徽标、动作、结果原文、状态文字。
 *  不可点（不是按钮） */
function StepSubRow({
  row,
  label,
  t,
}: {
  row: UitestStepRow;
  label: string;
  t: SentenceT;
}): JSX.Element {
  const kind = rowKindLabel(t, row.stepKind);
  // 块类型的行没有动作，它的 detail 是那一轮的结论，当正文显示
  const blockRow = isBlockStepKind(row.stepKind);
  return (
    <li data-testid="step-sub-row" className={cn(ROW_CLASS, "py-1")}>
      <StepDot status={row.status} className="mt-1.5" />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-center gap-1.5 text-xs">
          <span data-testid="step-sub-number" className="text-muted-foreground">
            {label}
          </span>
          {kind.length > 0 && (
            <Badge
              data-testid="step-sub-kind"
              variant="outline"
              className={BADGE_CLASS}
            >
              {kind}
            </Badge>
          )}
          {row.action !== null && (
            <span
              data-testid="step-sub-action"
              className="font-medium text-muted-foreground"
            >
              {row.action}
            </span>
          )}
          {blockRow && row.detail !== null && (
            <span
              data-testid="step-sub-conclusion"
              className={cn(
                "min-w-0 break-words",
                isProblem(row.status) ? "text-destructive" : "text-foreground",
              )}
            >
              {row.detail}
            </span>
          )}
        </span>
        {!blockRow && row.detail !== null && (
          <span
            data-testid="step-sub-detail"
            className={cn(
              "block break-words text-xs",
              isProblem(row.status)
                ? "text-destructive"
                : "text-muted-foreground",
            )}
          >
            {row.detail}
          </span>
        )}
      </span>
      {/* 状态不只靠色点：跳过的子行给看得见的灰色「已跳过」（它一般没有结果
          原文可看），其余给一份只给读屏的 */}
      {row.status === "skipped" ? (
        <span
          data-testid="step-sub-status"
          className="shrink-0 text-xs text-muted-foreground"
        >
          {t("uitest:status.skipped")}
        </span>
      ) : (
        <span data-testid="step-sub-sr-status" className="sr-only">
          {t(stepStatusKey(row.status))}
        </span>
      )}
    </li>
  );
}

export function StepList({
  steps,
  groups,
  onSelect,
  emptyText,
}: StepListProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const say: SentenceT = t;
  const groupByIndex = new Map(
    (groups ?? []).map((group) => [group.index, group] as const),
  );
  if (steps.length === 0) {
    return (
      <p
        data-testid="step-list-empty"
        className="text-xs text-muted-foreground"
      >
        {emptyText}
      </p>
    );
  }
  return (
    <ul aria-label={t("uitest:stepList.label")} className="space-y-0.5">
      {steps.map((step, index) => (
        <StepRow
          key={index}
          step={step}
          index={index}
          overlay={groups !== null}
          group={groups === null ? undefined : groupByIndex.get(index)}
          onSelect={onSelect}
          t={say}
        />
      ))}
    </ul>
  );
}
