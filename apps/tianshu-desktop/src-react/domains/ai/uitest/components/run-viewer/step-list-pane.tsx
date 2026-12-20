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
 *   「定位器列」，只给目标不在句子里的步骤：断言 / 抽取恒不写目标，act 里
 *   只有 press / upload 带了定位链也不写——这些步骤补灰色后缀；其余动作的
 *   句子已经写了目标，不再加（否则读成「点击「登录」 · 登录」）。快照解析
 *   不出时类型徽标退回结果行的 stepKind、描述为空。
 * - 类型徽标：已知 kind（八种）一律走 kindLabelKey 的文案——父行取快照里
 *   这一步的 kind，子行与快照解析不出的父行取结果行的 stepKind
 *   （lib/display 的 stepKindLabelKey）；结果行带了 schema 里没有的值才
 *   显示原值。
 * - 子行（R-12）：块里的结果行（汇总行除外）缩进排在父行下面，序号 N.1、
 *   N.2…，只给类型徽标 + 动作 + 结果原文——结果表里没有子步在块内的位置，
 *   对不上快照，不生成一句话描述。跳过的子行另有灰色的「已跳过」：它没通过、
 *   一般也没有结果原文可看，不给就只剩色点。
 * - 清单为空：筛选「全部」时这次运行一条结果行都没有，否则是筛选筛空了
 *   ——各给一行说明。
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
  type StepFilter,
  type StepGroup,
} from "../../lib/run-viewer";
import {
  locatorLabel,
  stepSentence,
  type SentenceT,
} from "../../lib/step-sentence";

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

/** 带定位链的三种步骤 */
type TargetedStep = Extract<UitestStep, { kind: "act" | "expect" | "extract" }>;

const isTargeted = (step: UitestStep): step is TargetedStep =>
  step.kind === "act" || step.kind === "expect" || step.kind === "extract";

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

/** 句子里没写目标、要靠定位器后缀补上的步骤：断言与抽取恒不写目标；act
 *  里只有 press / upload 带了定位链也不写（口径单份在 lib/step-sentence） */
function omitsTarget(step: TargetedStep): boolean {
  switch (step.kind) {
    case "expect":
    case "extract":
      return true;
    case "act":
      return step.action === "press" || step.action === "upload";
  }
}

/** 定位器后缀（「 · 查询」）：句子里不带目标、且定位链有可读名时才有 */
function locatorSuffix(step: UitestStep | undefined): string | null {
  if (step === undefined || !isTargeted(step) || !omitsTarget(step)) {
    return null;
  }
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
      {FILTERS.map(({ key, testId, labelKey }) => {
        const pressed = filter === key;
        return (
          <button
            key={key}
            type="button"
            data-testid={testId}
            aria-pressed={pressed}
            className={cn(
              "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors",
              pressed
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border/50 text-muted-foreground hover:border-primary/30 hover:bg-primary-subtle hover:text-primary",
            )}
            onClick={() => onFilterChange(key)}
          >
            {t(labelKey)}
          </button>
        );
      })}
    </div>
  );
}

/** 父行的正文一行：序号、类型徽标、一句话描述、定位器后缀 */
function StepHeadline({ group }: { group: StepGroup }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const sentence = group.step === undefined ? "" : stepSentence(t, group.step);
  const kind = parentKindLabel(t, group);
  const locator = locatorSuffix(group.step);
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

/** 子行的结果原文：失败或异常显红，其余灰；没有（detail 为 null）不出 */
function ChildDetail({ row }: { row: UitestStepRow }): JSX.Element | null {
  if (row.detail === null) return null;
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

/** 子行的状态文字：只给跳过的子行——它没通过、一般也没有结果原文可看，不给
 *  就只剩色点；其余子行的状态由色点与（失败 / 异常的）红字结果原文表达 */
function ChildStatus({ row }: { row: UitestStepRow }): JSX.Element | null {
  const { t } = useTranslation(["uitest"]);
  if (row.status !== "skipped") return null;
  return (
    <span
      data-testid="run-step-child-status"
      className="shrink-0 text-xs text-muted-foreground"
    >
      {t("uitest:status.skipped")}
    </span>
  );
}

/** 块里的一条子行（R-12）：缩进的按钮——序号 N.k、类型徽标（结果行的
 *  stepKind）、动作、结果原文、跳过时的「已跳过」；点它同样选中这一步 */
function StepChildRow({
  row,
  ordinal,
  parentIndex,
  onSelect,
}: {
  row: UitestStepRow;
  /** 块内第几条（从 1 起） */
  ordinal: number;
  parentIndex: number;
  onSelect: (index: number) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <li data-testid="run-step-child" data-child-index={ordinal}>
      <button
        type="button"
        className="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1 pl-6 text-left transition-colors hover:bg-primary-subtle"
        onClick={() => onSelect(parentIndex)}
      >
        <StepDot status={row.status} className="mt-1.5" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">
              {parentIndex + 1}.{ordinal}
            </span>
            <Badge
              data-testid="run-step-child-kind"
              variant="outline"
              className={BADGE_CLASS}
            >
              {rowKindLabel(t, row.stepKind)}
            </Badge>
            {row.action !== null && (
              <span
                data-testid="run-step-child-action"
                className="font-medium text-muted-foreground"
              >
                {row.action}
              </span>
            )}
          </span>
          <ChildDetail row={row} />
        </span>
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

/** 清单为空的说明：筛选「全部」时这次运行一条结果行都没有，否则是筛选
 *  筛空了 */
function EmptyStepList({ filter }: { filter: StepFilter }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <p
      data-testid="run-steps-empty"
      className="min-h-0 flex-1 text-xs text-muted-foreground"
    >
      {t(
        filter === "all" ? "uitest:steps.empty" : "uitest:steps.emptyFiltered",
      )}
    </p>
  );
}

export function StepListPane({
  groups,
  counts,
  progress,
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
        <StepProgressBar progress={progress} />
        <StepFilterBar filter={filter} onFilterChange={onFilterChange} />
      </div>
      {groups.length === 0 ? (
        <EmptyStepList filter={filter} />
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
