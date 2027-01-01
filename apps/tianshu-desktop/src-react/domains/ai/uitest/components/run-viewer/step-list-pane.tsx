// src-react/domains/ai/uitest/components/run-viewer/step-list-pane.tsx
/**
 * 运行结果页左栏的步骤清单（DR 批2 Task 6；规格 DR30，裁定 R-11、R-12）：
 * 头部（四态计数 / 进度条 / 筛选的三个开关按钮）+ 清单本体（带名字的普通
 * 列表）。
 * - 归组、筛选、计数、进度、默认选中都在页面（lib/run-viewer）；这里拿到
 *   的 groups 是已经筛过的可见组，selected 也是页面定好的——清单只管画。
 * - 父行：每组一个 li（run-step-row），本体是占满宽度、左对齐的
 *   <button type="button">（键盘可达）：状态点、序号、类型徽标、一句话
 *   描述、耗时、状态文字；失败或异常时下面一行红字原因（Review Focus 1：
 *   块失败时没有汇总行，父行照样显示失败并写原因）。选中的父行带
 *   aria-current="true"，未选中的不带。不用 listbox / option：没有方向键
 *   游走的 listbox 是半套部件，嵌套的子行列表放在 listbox 里也不合规。
 * - 父行留状态文字：迁自旧详情页的用例（293 / 316）钉着它，色弱用户也
 *   不必只靠色点分辨。
 * - 一句话描述走 lib/step-sentence。定位器后缀（「 · 查询」）是规格 DR9 的
 *   「定位器列」，只给目标不在句子里的步骤（哪些步骤算，由 step-sentence 的
 *   sentenceOmitsTarget 单份判定：断言 / 抽取，act 里只有 press / upload）；
 *   其余动作的句子已经写了目标，不再加（否则读成「点击「登录」 · 登录」）。
 *   快照解析不出时类型徽标退回结果行的 stepKind、描述为空。
 * - 类型徽标：已知 kind（八种）一律走 kindLabelKey 的文案——父行取快照里
 *   这一步的 kind，子行与快照解析不出的父行取结果行的 stepKind
 *   （lib/display 的 stepKindLabelKey）；结果行带了 schema 里没有的值才
 *   显示原值，空串不画空壳。
 * - 子行（R-12）：块里的结果行（汇总行除外）缩进排在父行下面，序号 N.1、
 *   N.2…，只给类型徽标 + 动作 + 结果原文——结果表里没有子步在块内的位置，
 *   对不上快照，不生成一句话描述。块类型（loop / branch）的子行没有动作，
 *   它的 detail 是那一轮的结论（「共 2 轮」「命中 then 分支」），当正文显示
 *   而不是留成只有徽标的空行。状态不只靠色点：跳过的子行给看得见的灰色
 *   「已跳过」，其余子行给一份只给读屏的状态文字。
 * - 清单为空：筛选「全部」时这次运行一条结果行都没有，否则是筛选筛空了
 *   ——各给一行说明。运行中的运行（running）例外：步骤结果行陆续到位（DR
 *   批3 Task 14——主进程每出一条结果广播 uitest:stepFinished，全局失效刷新
 *   运行键；批 2 时是整次运行结束后才整批落库、清单恒空），一条都还没有时
 *   空态改说「运行中——步骤结果会陆续出现」（不说成结论），已出结果的步照常
 *   出现在清单里。筛选不是「全部」时仍是「筛选筛空了」那句。
 * - 进度条：已出结果的步占比，运行中照出——数据没到时是 0（DR30 批 2 终审
 *   订正：批 2 以 running 藏起进度条，批 3 起不再）。四态计数恒显示。
 * - 筛选的开关按钮是 run-viewer/toggle-button 的 ToggleButton（与截图标签的
 *   模式按钮 / 并排开关共用一份）。
 * - 点父行或子行都是选中这一步（回调父步的序号——右栏看的是整组）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/domains/ai/automation/lib/run-display";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestStepRow, UitestStepStatus } from "../../api/uitest.api";
import {
  kindLabelKey,
  stepKindLabelKey,
  stepStatusKey,
} from "../../lib/display";
import {
  STEP_DOT_CLASS,
  STEP_STATUS_CLASS,
  isAiAssertStep,
  isBlockStepKind,
  type StepFilter,
  type StepGroup,
} from "../../lib/run-viewer";
import {
  locatorLabel,
  sentenceOmitsTarget,
  stepSentence,
  type SentenceT,
} from "../../lib/step-sentence";
import { ToggleButton } from "./toggle-button";

/** 四种父行状态各多少步（lib/run-viewer 的 stepCounts 的返回形状） */
export interface StepCounts {
  passed: number;
  failed: number;
  error: number;
  skipped: number;
}

export interface StepListPaneProps {
  /** 可见的组（调用方已经筛选过） */
  groups: StepGroup[];
  counts: StepCounts;
  /** 进度条的百分比（0–100） */
  progress: number;
  /** 这次运行还在跑：清单为空时空态说「运行中」（结果行陆续到位，此刻一条
   *  都没有）；进度条不受它影响 */
  running: boolean;
  filter: StepFilter;
  onFilterChange: (filter: StepFilter) => void;
  /** 选中的步（顶层序号）；可见集合为空时为 null */
  selected: number | null;
  onSelect: (index: number) => void;
}

/** 计数的四段，按通过 / 失败 / 异常 / 跳过的次序 */
const COUNT_KEYS = ["passed", "failed", "error", "skipped"] as const;

const FILTERS: ReadonlyArray<{
  key: StepFilter;
  testId: string;
  labelKey: string;
}> = [
  {
    key: "all",
    testId: "run-steps-filter-all",
    labelKey: "uitest:stepsFilter.all",
  },
  {
    key: "problems",
    testId: "run-steps-filter-problems",
    labelKey: "uitest:stepsFilter.problems",
  },
  {
    key: "skipped",
    testId: "run-steps-filter-skipped",
    labelKey: "uitest:stepsFilter.skipped",
  },
];

/** 类型徽标的外观（父行与子行共用） */
const BADGE_CLASS = "px-1.5 py-0 text-[10px] font-medium text-muted-foreground";

const isProblem = (status: UitestStepStatus): boolean =>
  status === "failed" || status === "error";

/** 结果行上的 stepKind 的徽标文案（子行、快照解析不出的父行共用）：已知
 *  kind 走文案；结果行带了 schema 里没有的值才显示原值 */
function rowKindLabel(t: SentenceT, stepKind: string): string {
  const key = stepKindLabelKey(stepKind);
  return key === null ? stepKind : t(key);
}

/** 父行的徽标文案：快照里这一步走 kind 文案；快照解析不出退回结果行的
 *  stepKind（已知 kind 照样翻译，与子行同一份），一行都没有为空串 */
function parentKindLabel(t: SentenceT, group: StepGroup): string {
  if (group.step !== undefined) return t(kindLabelKey(group.step.kind));
  const stepKind = group.rows.at(-1)?.stepKind;
  return stepKind === undefined ? "" : rowKindLabel(t, stepKind);
}

/** 定位器后缀（「 · 查询」）：句子里不带目标（lib/step-sentence 的
 *  sentenceOmitsTarget 单份判定）、且定位链有可读名时才有 */
function locatorSuffix(step: UitestStep | undefined): string | null {
  if (step === undefined || !sentenceOmitsTarget(step)) return null;
  return locatorLabel(step.locators);
}

/** 块里的子行（汇总行除外）；非块步的那一行就是父行自己，没有子行 */
function childRows(group: StepGroup): UitestStepRow[] {
  if (!group.isBlock) return [];
  return group.rows.filter((row) => row !== group.summary);
}

/** 状态点（父行与子行共用）：通过绿 / 失败与异常红 / 跳过灰 */
function StepDot({
  status,
  className,
}: {
  status: UitestStepStatus;
  className?: string;
}): JSX.Element {
  return (
    <span
      data-testid="run-step-dot"
      className={cn(
        "h-2 w-2 shrink-0 rounded-full",
        className,
        STEP_DOT_CLASS[status],
      )}
    />
  );
}

/** 头部的四态计数：「● 通过 4」四段，点的颜色就是清单里状态点的颜色 */
function StepCountsLine({ counts }: { counts: StepCounts }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="run-steps-counts"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
    >
      {COUNT_KEYS.map((key) => (
        <span key={key} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("h-2 w-2 rounded-full", STEP_DOT_CLASS[key])}
          />
          {t(`uitest:status.${key}`)} {counts[key]}
        </span>
      ))}
    </div>
  );
}

/** 头部的进度条：已出结果的步占比（调用方算好的 0–100） */
function StepProgressBar({ progress }: { progress: number }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="run-steps-progress"
      role="progressbar"
      aria-label={t("uitest:steps.progressLabel")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className="h-full rounded-full bg-primary transition-[width]"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

/** 头部的筛选：三个开关按钮（aria-pressed），点亮的用主题主色 */
function StepFilterBar({
  filter,
  onFilterChange,
}: {
  filter: StepFilter;
  onFilterChange: (filter: StepFilter) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-wrap items-center gap-1">
      {FILTERS.map(({ key, testId, labelKey }) => (
        <ToggleButton
          key={key}
          testId={testId}
          pressed={filter === key}
          onClick={() => onFilterChange(key)}
        >
          {t(labelKey)}
        </ToggleButton>
      ))}
    </div>
  );
}

/** 父行的正文一行：序号、类型徽标、一句话描述、定位器后缀 */
function StepHeadline({ group }: { group: StepGroup }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const sentence = group.step === undefined ? "" : stepSentence(t, group.step);
  const kind = parentKindLabel(t, group);
  const locator = locatorSuffix(group.step);
  // AJ28：ai 断言行在类型徽标后并列出「AI 断言」徽标——判据单份
  // isAiAssertStep（双信源：快照 matcher=ai 首选 + detail 前缀兜底）。
  // 非块组才出：块组的 rows 是子行、at(-1) 不代表本步（块步本身不是
  // expect，快照信源自然不中）
  const aiRow = group.isBlock ? undefined : group.rows.at(-1);
  const aiAssert = aiRow !== undefined && isAiAssertStep(aiRow, group.step);
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-sm">
      <span className="text-xs text-muted-foreground">{group.index + 1}.</span>
      {kind.length > 0 && (
        <Badge
          data-testid="run-step-kind"
          variant="outline"
          className={BADGE_CLASS}
        >
          {kind}
        </Badge>
      )}
      {aiAssert && (
        <Badge
          data-testid="run-step-ai"
          variant="outline"
          className={BADGE_CLASS}
        >
          {t("uitest:aiAssert.badge")}
        </Badge>
      )}
      {sentence.length > 0 && (
        <span
          data-testid="run-step-desc"
          className="min-w-0 break-words text-foreground"
        >
          {sentence}
        </span>
      )}
      {locator !== null && (
        <span
          data-testid="run-step-locator"
          className="min-w-0 break-words text-xs text-muted-foreground"
        >
          {" · "}
          {locator}
        </span>
      )}
    </span>
  );
}

/** 父行右侧一栏：状态文字（随状态着色）与耗时 */
function StepSide({ group }: { group: StepGroup }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <span className="flex shrink-0 flex-col items-end gap-0.5">
      <span
        data-testid="run-step-status"
        className={cn("text-xs font-medium", STEP_STATUS_CLASS[group.status])}
      >
        {t(stepStatusKey(group.status))}
      </span>
      <span
        data-testid="run-step-duration"
        className="text-xs text-muted-foreground"
      >
        {formatDuration(group.durationMs)}
      </span>
    </span>
  );
}

/** 父行的本体：占满宽度、左对齐的按钮（键盘可达；选中的带
 *  aria-current="true"）——点它选中这一步；失败或异常时下面一行红字原因
 *  （Review Focus 1） */
function StepOption({
  group,
  selected,
  onSelect,
}: {
  group: StepGroup;
  selected: boolean;
  onSelect: (index: number) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex w-full cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
        selected
          ? "border-primary/40 bg-primary-subtle"
          : "border-border/50 hover:border-primary/20",
      )}
      onClick={() => onSelect(group.index)}
    >
      <StepDot status={group.status} className="mt-2" />
      <span className="min-w-0 flex-1 space-y-0.5">
        <StepHeadline group={group} />
        {group.reason !== null && (
          <span
            data-testid="run-step-reason"
            className="block break-words text-xs text-destructive"
          >
            {group.reason}
          </span>
        )}
      </span>
      <StepSide group={group} />
    </button>
  );
}

/** 子行的类型徽标：结果行的 stepKind 没有文案（空串）时不画空壳 */
function ChildKindBadge({
  stepKind,
}: {
  stepKind: string;
}): JSX.Element | null {
  const { t } = useTranslation(["uitest"]);
  const kind = rowKindLabel(t, stepKind);
  if (kind.length === 0) return null;
  return (
    <Badge
      data-testid="run-step-child-kind"
      variant="outline"
      className={BADGE_CLASS}
    >
      {kind}
    </Badge>
  );
}

/** 子行的动作（act 行才有） */
function ChildAction({
  action,
}: {
  action: string | null;
}): JSX.Element | null {
  if (action === null) return null;
  return (
    <span
      data-testid="run-step-child-action"
      className="font-medium text-muted-foreground"
    >
      {action}
    </span>
  );
}

/** 块类型子行的结论：detail 当正文接在徽标后面（那一轮跑完的结论，不是只有
 *  徽标的空行）；失败或异常显红 */
function ChildConclusion({ row }: { row: UitestStepRow }): JSX.Element | null {
  if (!isBlockStepKind(row.stepKind) || row.detail === null) return null;
  return (
    <span
      data-testid="run-step-child-conclusion"
      className={cn(
        "min-w-0 break-words",
        isProblem(row.status) ? "text-destructive" : "text-foreground",
      )}
    >
      {row.detail}
    </span>
  );
}

/** 子行的正文与正文一行共用：结果行 + 序号 N.k */
interface ChildContentProps {
  row: UitestStepRow;
  label: string;
}

/** 子行的正文一行：序号、类型徽标、动作、块类型行的结论 */
function ChildHeadline({ row, label }: ChildContentProps): JSX.Element {
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <ChildKindBadge stepKind={row.stepKind} />
      <ChildAction action={row.action} />
      <ChildConclusion row={row} />
    </span>
  );
}

/** 子行按钮里的正文：正文一行，下面是结果原文 */
function ChildRowContent({ row, label }: ChildContentProps): JSX.Element {
  return (
    <span className="min-w-0 flex-1">
      <ChildHeadline row={row} label={label} />
      <ChildDetail row={row} />
    </span>
  );
}

/** 子行的结果原文（另起一行）：块类型行的 detail 已当结论进了正文；其余行
 *  失败或异常显红、通过的是灰字；没有（detail 为 null）不出 */
function ChildDetail({ row }: { row: UitestStepRow }): JSX.Element | null {
  if (row.detail === null || isBlockStepKind(row.stepKind)) return null;
  return (
    <span
      data-testid="run-step-child-detail"
      className={cn(
        "mt-0.5 block break-words text-xs",
        isProblem(row.status) ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {row.detail}
    </span>
  );
}

/** 子行的状态文字——状态不只靠色点：跳过的子行给看得见的灰色「已跳过」（它
 *  一般没有结果原文可看）；其余子行给一份只给读屏的（通过 / 失败 / 异常），
 *  不添视觉噪音 */
function ChildStatus({ row }: { row: UitestStepRow }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  if (row.status === "skipped") {
    return (
      <span
        data-testid="run-step-child-status"
        className="shrink-0 text-xs text-muted-foreground"
      >
        {t("uitest:status.skipped")}
      </span>
    );
  }
  return (
    <span data-testid="run-step-child-sr-status" className="sr-only">
      {t(stepStatusKey(row.status))}
    </span>
  );
}

interface ChildRowProps {
  row: UitestStepRow;
  /** 块内第几条（从 1 起） */
  ordinal: number;
  parentIndex: number;
  onSelect: (index: number) => void;
}

/** 子行的按钮：占满宽度、左对齐，缩进 pl-6（嵌套在父行的 li 里） */
const CHILD_ROW_BUTTON_CLASS =
  "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1 pl-6 text-left transition-colors hover:bg-primary-subtle";

/** 块里的一条子行（R-12）：缩进的按钮（正文 + 结果原文 + 状态文字），点它
 *  同样选中这一步 */
function StepChildRow(props: ChildRowProps): JSX.Element {
  const { row, ordinal, parentIndex, onSelect } = props;
  return (
    <li data-testid="run-step-child" data-child-index={ordinal}>
      <button
        type="button"
        className={CHILD_ROW_BUTTON_CLASS}
        onClick={() => onSelect(parentIndex)}
      >
        <StepDot status={row.status} className="mt-1.5" />
        <ChildRowContent row={row} label={`${parentIndex + 1}.${ordinal}`} />
        <ChildStatus row={row} />
      </button>
    </li>
  );
}

/** 一个顶层步：父行 + 块的子行（嵌套列表，与父行同在一个 li 里） */
function StepRow({
  group,
  selected,
  onSelect,
}: {
  group: StepGroup;
  selected: boolean;
  onSelect: (index: number) => void;
}): JSX.Element {
  const children = childRows(group);
  return (
    <li data-testid="run-step-row" data-step-index={group.index}>
      <StepOption group={group} selected={selected} onSelect={onSelect} />
      {children.length > 0 && (
        <ul className="mt-0.5 space-y-0.5">
          {children.map((row, position) => (
            <StepChildRow
              key={row.id}
              row={row}
              ordinal={position + 1}
              parentIndex={group.index}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 清单为空的说明文案键：筛选不是「全部」→ 筛选筛空了；否则运行中 →
 *  「运行中」（结果行陆续到位，此刻一条都还没有）；再否则这次运行一条结果
 *  行都没有 */
function emptyListKey(filter: StepFilter, running: boolean): string {
  if (filter !== "all") return "uitest:steps.emptyFiltered";
  return running ? "uitest:steps.emptyRunning" : "uitest:steps.empty";
}

/** 清单为空的说明（选哪句见 emptyListKey） */
function EmptyStepList({
  filter,
  running,
}: {
  filter: StepFilter;
  running: boolean;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <p
      data-testid="run-steps-empty"
      className="min-h-0 flex-1 text-xs text-muted-foreground"
    >
      {t(emptyListKey(filter, running))}
    </p>
  );
}

export function StepListPane({
  groups,
  counts,
  progress,
  running,
  filter,
  onFilterChange,
  selected,
  onSelect,
}: StepListPaneProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="space-y-2">
        <StepCountsLine counts={counts} />
        {/* 进度条运行中照出：已出结果的步占比，数据没到时是 0 */}
        <StepProgressBar progress={progress} />
        <StepFilterBar filter={filter} onFilterChange={onFilterChange} />
      </div>
      {groups.length === 0 ? (
        <EmptyStepList filter={filter} running={running} />
      ) : (
        <ul
          aria-label={t("uitest:stepsLabel")}
          className="min-h-0 flex-1 space-y-1 overflow-auto"
        >
          {groups.map((group) => (
            <StepRow
              key={group.index}
              group={group}
              selected={selected === group.index}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
