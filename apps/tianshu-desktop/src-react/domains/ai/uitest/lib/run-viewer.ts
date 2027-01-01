// src-react/domains/ai/uitest/lib/run-viewer.ts
/**
 * 运行结果页纯函数库（DR 批2 Task 4；规格 2026-12-19 DR30–DR32，裁定 R-10、
 * R-11、R-13）：步骤结果行按顶层步序号归组，以及筛选、默认选中、计数、进度
 * 与查看器取焦点行 / 截图行的判定。
 * - 归组以这次运行的步骤快照为准：快照里第 N 步是循环或分支，序号为 N 的
 *   结果行就都归在它下面（EN3 平铺落表——块内子步与父步同 stepIndex）。
 *   「汇总行」= 组内最后一行、且是块类型（loop / branch）、且通过：有汇总行
 *   时父行取它的状态与耗时；没有汇总行只说明块还没有通过（失败、整块被跳过、
 *   块内预算断路都是这个形态——规格 §15 对 DR30 的订正），父行取子行里最坏的
 *   （异常 > 失败 > 跳过 > 通过），耗时是组内叶子行之和。嵌套块里内层汇总行
 *   不在末尾时自然不会被当成父行的。
 * - 父行耗时不重复计：没有汇总行时组内求和，但跳过「块类型且通过」的行——
 *   那是嵌套在里面、已经通过的内层块的汇总行（执行核在外层组的中途落表，
 *   耗时以它自己的块首起算、已覆盖它自己的子行）；把它和它的子行一起加会
 *   多算一个内层块的时长。规则与嵌套层数无关：每片叶子只计一次。
 * - 筛选 / 计数 / 默认选中只看父行状态——子行不单独参与（R-11）。
 * - 视觉步判定、diff 率解析、步骤状态色点 / 文字色四件迁自已退役的旧详情页
 *   组件 components/RunDetail.tsx（DR 批2 Task 9 删除）——运行结果页从这里引；
 *   原来另有一份同名 STEP_STATUS_CLASS 的步骤时间线组件，已随 DR 批4 Task 11
 *   删除（现在只剩这一份）。
 * - 结果行上的 stepKind 是不是块类型由 isBlockStepKind 单份判定——本文件的
 *   归组回退分支与运行结果页步骤清单（块类型的子行把 detail 当结论显示）
 *   共用（DR 批2 Task 6）。
 * - snapshotMatchesSteps（DR 批 3 终审修复波 R-03）：详情页「叠加最近一次运行的
 *   结果」的对位判据——运行快照与当前步骤深等；本文件唯一的值导入（parseSteps）
 *   就为它。
 * 零 React 依赖；一律不改入参（需要变序的返回新数组）。
 */
import { parseSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import type {
  NetworkEntry,
  UitestTraceStep,
} from "@tianshu/core/uitest/runner";
import type { UitestStepRow, UitestStepStatus } from "../api/uitest.api";

/** 归好组的一步：块步的 rows 是它的全部子行（落表顺序），非块步恰一行 */
export interface StepGroup {
  /** 顶层步序号（= 结果行的 stepIndex，从 0 起） */
  index: number;
  /** 这次运行的步骤快照里这一步；快照解析失败或越界时 undefined */
  step: UitestStep | undefined;
  /** 快照里是 loop / branch；快照不可用时看该组最后一行的 stepKind */
  isBlock: boolean;
  /** 块通过时的汇总行；其余为 null */
  summary: UitestStepRow | null;
  /** 该组全部结果行（落表顺序）；非块步恰一行 */
  rows: UitestStepRow[];
  /** 汇总行的；没有汇总行取 rows 里最坏的 */
  status: UitestStepStatus;
  /** 汇总行的；否则组内叶子行之和（跳过已通过的内层块汇总行，见 sumLeafDuration） */
  durationMs: number;
  /** 失败 / 异常时第一条失败或异常行的 detail */
  reason: string | null;
}

/** 步骤清单的筛选：全部 / 失败和异常 / 跳过 */
export type StepFilter = "all" | "problems" | "skipped";

/** 块类型的 stepKind（loop / branch 两个受控复合 kind 在结果行上的落表值） */
const BLOCK_KINDS: ReadonlySet<string> = new Set(["loop", "branch"]);

/** 结果行上的 stepKind 是不是块类型（loop / branch）——判据单份：本文件的
 *  归组回退分支与运行结果页步骤清单（块类型的子行把 detail 当结论显示）
 *  共用（DR 批2 Task 6） */
export function isBlockStepKind(stepKind: string): boolean {
  return BLOCK_KINDS.has(stepKind);
}

/** 状态的坏度（数值大的更坏）：异常 > 失败 > 跳过 > 通过 */
const STATUS_RANK: Record<UitestStepStatus, number> = {
  error: 3,
  failed: 2,
  skipped: 1,
  passed: 0,
};

const isProblemStatus = (status: UitestStepStatus): boolean =>
  status === "failed" || status === "error";

/** 这一组是不是块：快照里同序号的那一步是 loop / branch；快照里没有（解析
 *  失败、越界）退回看该组最后一行的 stepKind */
function isBlockGroup(
  step: UitestStep | undefined,
  rows: readonly UitestStepRow[],
): boolean {
  if (step !== undefined) {
    return isBlockStepKind(step.kind);
  }
  return isBlockStepKind(rows[rows.length - 1]?.stepKind ?? "");
}

/** 汇总行：块通过时的最后一行（块类型且通过）；其余 null */
function summaryRowOf(
  isBlock: boolean,
  rows: readonly UitestStepRow[],
): UitestStepRow | null {
  const last = rows[rows.length - 1];
  return isBlock &&
    last !== undefined &&
    last.status === "passed" &&
    isBlockStepKind(last.stepKind)
    ? last
    : null;
}

/** 第一条失败或异常的行（原因、焦点行、首个失败步共用）；没有为 undefined */
function firstProblemRow(
  rows: readonly UitestStepRow[],
): UitestStepRow | undefined {
  return rows.find((row) => isProblemStatus(row.status));
}

/** 组内最坏的状态 */
function worstStatus(rows: readonly UitestStepRow[]): UitestStepStatus {
  let worst: UitestStepStatus = "passed";
  for (const row of rows) {
    if (STATUS_RANK[row.status] > STATUS_RANK[worst]) worst = row.status;
  }
  return worst;
}

/** 已通过的内层块的汇总行（块类型且通过）：没有外层汇总行的组里，这样的行
 *  都是嵌套在里面且已通过的内层块留下的——外层块自己的汇总行只在整组通过
 *  时出现在末尾，那时父行直接取它、不走求和 */
const isPassedBlockRow = (row: UitestStepRow): boolean =>
  row.status === "passed" && isBlockStepKind(row.stepKind);

/** 没有汇总行时父行的耗时：组内叶子行之和——内层块的汇总行跳过（它的耗时
 *  已覆盖它自己的子行），它的子行各计一次；每片叶子只计一次 */
function sumLeafDuration(rows: readonly UitestStepRow[]): number {
  return rows.reduce(
    (sum, row) => (isPassedBlockRow(row) ? sum : sum + (row.durationMs ?? 0)),
    0,
  );
}

/** 同一序号的结果行 → 一组：父行状态 / 耗时取汇总行的，没有汇总行取最坏 /
 *  叶子求和；原因只在失败或异常时给 */
function toGroup(
  index: number,
  step: UitestStep | undefined,
  rows: UitestStepRow[],
): StepGroup {
  const isBlock = isBlockGroup(step, rows);
  const summary = summaryRowOf(isBlock, rows);
  const status = summary?.status ?? worstStatus(rows);
  const problem = firstProblemRow(rows);
  return {
    index,
    step,
    isBlock,
    summary,
    rows,
    status,
    durationMs: summary?.durationMs ?? sumLeafDuration(rows),
    reason: isProblemStatus(status) ? (problem?.detail ?? null) : null,
  };
}

/** 按 stepIndex 归组，保持首次出现的顺序（块内子行与父步同序号，全归在父步
 *  下）。只有落了结果行的序号才有组——运行中还没执行到的步不出现 */
export function groupRunSteps(
  steps: readonly UitestStepRow[],
  snapshot: readonly UitestStep[],
): StepGroup[] {
  const rowsByIndex = new Map<number, UitestStepRow[]>();
  for (const row of steps) {
    const rows = rowsByIndex.get(row.stepIndex);
    if (rows === undefined) rowsByIndex.set(row.stepIndex, [row]);
    else rows.push(row);
  }
  return [...rowsByIndex].map(([index, rows]) =>
    toGroup(index, snapshot[index], rows),
  );
}

/** 按父行状态筛选（子行不单独参与，R-11）：problems 留失败和异常的组，块
 *  留下时整块（全部子行）都在 */
export function filterStepGroups(
  groups: readonly StepGroup[],
  filter: StepFilter,
): StepGroup[] {
  switch (filter) {
    case "all":
      return [...groups];
    case "problems":
      return groups.filter((group) => isProblemStatus(group.status));
    case "skipped":
      return groups.filter((group) => group.status === "skipped");
  }
}

/** 实际选中的步：选中的仍在可见集合里就保留；没有选中、或选中的不在可见
 *  集合里（被筛选藏掉了）→ 第一行的序号——清单非空时调用方总会给一个选中
 *  行；可见集合为空则没有选中 */
export function effectiveStepSelection(
  visible: readonly StepGroup[],
  selected: number | null,
): number | null {
  const first = visible[0];
  if (first === undefined) return null;
  return selected !== null && visible.some((group) => group.index === selected)
    ? selected
    : first.index;
}

/** 默认选中第一条失败或异常的步；没有则第一步；空结果没有选中 */
export function defaultStepIndex(groups: readonly StepGroup[]): number | null {
  return (
    (groups.find((group) => isProblemStatus(group.status)) ?? groups[0])
      ?.index ?? null
  );
}

/** 四种父行状态各多少步（块只按父行计一次） */
export function stepCounts(groups: readonly StepGroup[]): {
  passed: number;
  failed: number;
  error: number;
  skipped: number;
} {
  const counts = { passed: 0, failed: 0, error: 0, skipped: 0 };
  for (const group of groups) counts[group.status] += 1;
  return counts;
}

/** 进度条的百分比（0–100 整数）：已出结果的步数 / 快照总步数，封顶 100；
 *  totalSteps ≤ 0（快照解析失败）时为 0 */
export function stepProgress(
  groups: readonly StepGroup[],
  totalSteps: number,
): number {
  if (totalSteps <= 0) return 0;
  return Math.min(100, Math.round((groups.length / totalSteps) * 100));
}

/** 第一个失败或异常的组里第一条失败或异常的行（错误摘要卡的数据源，
 *  DR32）；全过为 null */
export function firstFailedStep(
  groups: readonly StepGroup[],
): { index: number; row: UitestStepRow } | null {
  const group = groups.find((g) => isProblemStatus(g.status));
  const row = group === undefined ? undefined : firstProblemRow(group.rows);
  return group === undefined || row === undefined
    ? null
    : { index: group.index, row };
}

/** 查看器看一个块时的焦点行（R-13）：第一条失败或异常的行，没有就是汇总行，
 *  再没有就是最后一行 */
export function focusRowOf(group: StepGroup): UitestStepRow {
  // 组由结果行归出来，rows 至少一行
  const last = group.rows[group.rows.length - 1]!;
  return firstProblemRow(group.rows) ?? group.summary ?? last;
}

/** 查看器要显示的截图所在行（R-13）：焦点行的，没有就取组内第一张有图的行
 *  （按 [焦点行, ...子行] 的顺序）；都没有为 null */
export function screenshotRowOf(group: StepGroup): UitestStepRow | null {
  return (
    [focusRowOf(group), ...group.rows].find(
      (row) => row.screenshotPath !== null,
    ) ?? null
  );
}

/** 行在全序结果里的下标（trace 配对 traceStepAtRow 的入参）。按行 id 找、
 *  不要求是同一个对象——查看器的 group.rows 与页面给的 steps 不必是同一批
 *  引用（拷贝过的行也配得上）；不在结果里 -1 */
export function stepRowPosition(
  steps: readonly UitestStepRow[],
  row: UitestStepRow,
): number {
  return steps.findIndex((candidate) => candidate.id === row.id);
}

/** 查看器「网络」标签对一个组要列的请求（终审修复 V-I1）：组内每一行各配
 *  一个 trace 步、取 network 的并集——行序即执行序，每个 trace 步内已按 ts
 *  排好。焦点行只管截图 / DOM / 步骤详情，不管这里：通过的块焦点行是汇总行，
 *  而执行核对块摘要恒给 network: []（core runner 的 buildUitestTrace），按
 *  焦点行取会让任何有请求的通过块显示「这一步没有网络请求」。非块的组只有
 *  一行，结果与按焦点行取相同。配对函数由调用方给（TraceStepSection 的
 *  traceStepAtRow 套上面的 stepRowPosition）——lib 不值引用 components；
 *  配不上（trace 缺失 / 越界）的行不贡献请求 */
export function networkRequestsOf(
  group: StepGroup,
  traceStepAt: (row: UitestStepRow) => UitestTraceStep | undefined,
): NetworkEntry[] {
  return group.rows.flatMap((row) => traceStepAt(row)?.network ?? []);
}

/** URL 上的 ?step=N：非负整数字符串才有值（从 0 起的顶层步序号，R-10） */
export function parseStepParam(
  value: string | null | undefined,
): number | null {
  if (value === undefined || value === null || !/^\d+$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** 这次运行的步骤快照与用例当前的步骤对不对得上（DR 批 3 终审修复波 R-03）：
 *  详情页的步骤叠加按 stepIndex 把结果行对到当前清单的第 N 行——那次运行之后
 *  插入 / 删除 / 拖动过步骤就整体错位。两边经同一个 parseSteps 再深等（库内
 *  可能是带排版的原文、快照是 compact 序列化——文本不等但结构等要对得上）；
 *  快照解析不了算对不上 */
export function snapshotMatchesSteps(
  stepsSnapshotJson: string,
  steps: readonly UitestStep[],
): boolean {
  let snapshot: UitestStep[];
  try {
    snapshot = parseSteps(stepsSnapshotJson);
  } catch {
    return false;
  }
  return JSON.stringify(snapshot) === JSON.stringify(steps);
}

/**
 * 视觉步判定（三期 R27，双信源）：步快照 matcher=screenshot 首选；
 * 快照缺失/解析失败时 detail 文案前缀兜底（core runner 文案锚——视觉
 * 不一致/尺寸过期/已捕获基线三种 detail 恒为视觉步产物）。
 */
export function isVisualStepRow(
  step: UitestStepRow,
  capture: UitestStep | undefined,
): boolean {
  if (capture?.kind === "expect" && capture.matcher === "screenshot") {
    return true;
  }
  return (
    step.stepKind === "expect" &&
    step.detail !== null &&
    (step.detail.startsWith("视觉基线不一致") ||
      step.detail.startsWith("基线尺寸过期") ||
      step.detail.startsWith("已捕获基线"))
  );
}

/**
 * 快照步是不是 ai 断言步（isAiAssertStep 的快照信源单份，批 4）：
 * 详情页步骤清单（step-list，按快照排——没有结果行可作兜底）也用它。
 */
export function isAiExpectStep(step: UitestStep | undefined): boolean {
  return step?.kind === "expect" && step.matcher === "ai";
}

/**
 * ai 断言行判定（批 4 AJ28，双信源——与 isVisualStepRow 同构）：步快照
 * matcher=ai 首选；快照缺失/解析失败时 detail 前缀兜底（core runner 的
 * AI_ASSERT_DETAIL_PREFIX——与视觉步一样锚文案字面量，不引 runner 的
 * 运行时导出）。
 */
export function isAiAssertStep(
  step: UitestStepRow,
  capture: UitestStep | undefined,
): boolean {
  if (isAiExpectStep(capture)) {
    return true;
  }
  return (
    step.stepKind === "expect" &&
    step.detail !== null &&
    step.detail.startsWith("[AI 断言]")
  );
}

/** diff 率解析（detail 文案锚「视觉基线不一致：diff 25% > 阈 2%」）：
 *  取 diff 值百分数文案，非视觉失败步 detail 不命中返回 null */
export function parseDiffRatio(detail: string | null): string | null {
  if (detail === null) return null;
  const m = detail.match(/diff\s+([\d.]+%)/);
  return m ? m[1] : null;
}

/** 视觉复核三态（AI 判定批 2，AJ17）：v24 列 reviewStatus 的三个落列值
 *  （主进程侧单份在 uitest-ai-model 的 UitestVisionVerdict；行协议上是
 *  string——这里给展示面的判读收窄单份） */
export type UitestReviewStatus = "agrees" | "disagrees" | "undetermined";

/** reviewStatus 判读（AJ17）：只有三个落列值算已复核——null / undefined /
 *  别的字符串都按未复核处理，展示面不渲染任何复核元素（运行页保持安静） */
export function isUitestReviewStatus(
  status: string | null | undefined,
): status is UitestReviewStatus {
  return (
    status === "agrees" || status === "disagrees" || status === "undetermined"
  );
}

/** 三态的展示文案键（截图 tab 的徽标与步骤详情的 Fact 同用一份；批 4 的
 *  报告面沿用同一组键） */
export const REVIEW_STATUS_TEXT_KEY: Record<UitestReviewStatus, string> = {
  agrees: "uitest:aiReview.statusAgrees",
  disagrees: "uitest:aiReview.statusDisagrees",
  undetermined: "uitest:aiReview.statusUndetermined",
};

/** 状态色点（passed 绿 / failed|error 红 / skipped 灰；error 与 failed 同
 *  红系照 StatusPill 先例（两者都是 destructive 一色），文案/图标区分；主题规则
 *  只禁硬编码蓝） */
export const STEP_DOT_CLASS: Record<UitestStepStatus, string> = {
  passed: "bg-emerald-500",
  failed: "bg-destructive",
  error: "bg-destructive",
  skipped: "bg-muted-foreground/40",
};

export const STEP_STATUS_CLASS: Record<UitestStepStatus, string> = {
  passed: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  error: "text-destructive",
  skipped: "text-muted-foreground",
};
