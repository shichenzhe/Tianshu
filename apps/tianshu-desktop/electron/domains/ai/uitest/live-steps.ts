/**
 * 运行中的逐步结果（DR 批3 Task 4，DR30/DR33 批 2 终审订正；台账
 * P3-99）：主进程内存表——replayCase 给 runTestSteps 的 onStep 在每条步骤
 * 结果产生时（含块内子步与跳过补标的步，core runner 的 emit 单点）推进
 * 一行并广播 uitest:stepFinished；uitest:runGet 在 run 仍 running 且表里
 * 有这个 run 时用内存行顶替库里的步骤行；运行结束（成败或重放中断）由
 * replayCase 内层 finally 清表。
 * 为什么是内存态、不逐行落库（裁定 B3-1）：步骤结果整批落库的既有口径
 * 不动——core 的 onStep 是同步回调，逐行落库要等它返回就得改 core 让回调
 * 可等待，否则落库与 runner 推进并发、同 stepIndex 的块子行（EN3 平铺：
 * 子行与汇总行的 index 都是父步的）会打乱落表顺序（库行按 stepIndex、id
 * 排序读回）。落库、trace 配对、失败步整页兜底图与 finishRun 的计数照旧
 * 在 runTestSteps 返回后一次做。
 * 内存行与 testStepResult 行同形，但永远没有截图、diff 与复核结论
 * （screenshotPath / diffImageRelPath / reviewStatus / reviewText 恒 null
 * ——跑完落库、复核之后才有）：outcome 带的 screenshot
 * Buffer（视觉步比对图 / 截图步产物 / 每步截图补的图）不留在表里，失败步
 * 的整页兜底图更是 persist 阶段才拍。「同形」含键集合——testStepResult
 * 加列时这里要跟着加（live-steps.test 钉在 schema.prisma 上）。
 * 表是模块级单例：只在主进程内、按 runId 分桶，run 结束即删——应用重启
 * 后表是空的，遗留的 running run 由启动清扫（R12 markOrphanRunsError）
 * 收口，不依赖本表。
 */
import type { StepOutcome } from "@tianshu/core";

/** 运行中的一条步骤结果——与 testStepResult 行同形，但永远没有截图、
 *  diff 与复核结论（跑完落库、复核之后才有） */
export interface LiveStepRow {
  /** 这次运行里的序号，从 1 起（推进次序，不是库行 id） */
  id: number;
  runId: number;
  stepIndex: number;
  stepKind: string;
  action: string | null;
  status: "passed" | "failed" | "error" | "skipped";
  detail: string | null;
  durationMs: number;
  screenshotPath: null;
  diffImageRelPath: null;
  /** 复核结论两列（uitest AI 判定批，桌面迁移 v24）：恒 null——复核在
   *  运行结束后才做；落库后、复核前的库行也是 NULL */
  reviewStatus: null;
  reviewText: null;
  /** StepOutcome.startedAt（步骤真实的开始时刻）；没有的取推进那一刻 */
  startedAt: Date;
}

/** runId → 该 run 已产生的步骤行（推进次序；首次推进时建桶） */
const liveSteps = new Map<number, LiveStepRow[]>();

/** 跑完落库、复核之后才有的四列——内存行上恒 null */
const NOT_YET_COLUMNS = {
  screenshotPath: null,
  diffImageRelPath: null,
  reviewStatus: null,
  reviewText: null,
} as const;

/** outcome → 内存行：逐字段显式构造，outcome 上的 screenshot /
 *  extractValue / ariaSnapshot 不带入 */
function toLiveStep(
  runId: number,
  id: number,
  outcome: StepOutcome,
): LiveStepRow {
  return {
    id,
    runId,
    stepIndex: outcome.index,
    stepKind: outcome.kind,
    action: outcome.action ?? null,
    status: outcome.status,
    detail: outcome.detail ?? null,
    durationMs: outcome.durationMs,
    ...NOT_YET_COLUMNS,
    startedAt: new Date(outcome.startedAt ?? Date.now()),
  };
}

/** 推进一条步骤结果（首次见到这个 runId 时建桶） */
export function pushLiveStep(runId: number, outcome: StepOutcome): void {
  const rows = liveSteps.get(runId);
  const row = toLiveStep(runId, (rows?.length ?? 0) + 1, outcome);
  if (rows === undefined) liveSteps.set(runId, [row]);
  else rows.push(row);
}

/** 这个 run 还在主进程里跑且已有步骤结果时回内存行；否则 null */
export function readLiveSteps(runId: number): LiveStepRow[] | null {
  return liveSteps.get(runId) ?? null;
}

/** 运行结束清表（replayCase 内层 finally 调；没推过的 run 调了也无害） */
export function clearLiveSteps(runId: number): void {
  liveSteps.delete(runId);
}
