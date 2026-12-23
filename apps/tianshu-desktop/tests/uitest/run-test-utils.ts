/**
 * 运行结果类测试的共用夹具（DR 批4 Task 1；复杂度台账 P3-127）：步骤结果行
 * 与运行行的构造器。此前 stepRow 在 error-summary-card / run-view /
 * run-viewer-tabs / step-list-pane / step-list 五个测试文件各有一份同形字面
 * 量，运行行在 runs-view / runs-tab / error-summary-card 各有一份；收成这一份
 * 后各文件只留一层薄包装（名字与签名保持原样，只写原夹具里与共用缺省不同
 * 的字段）。这里只放夹具构造器与它们的类型，不放断言助手。
 *
 * 两种覆盖语义并存（DR 批4 修复波 C2-7，统一要动二十多处调用点、不做）：展开
 * 覆盖——makeRunBase / makeStepRow 是 `{ ...缺省, ...overrides }`，调用点显式传
 * `undefined` 的字段会盖成 undefined；解构缺省——makeRunRow / makeRunListRow 是
 * `const { key = 缺省, ...rest } = overrides`，显式传 `undefined` 照样落缺省。
 * 调用点别显式传 `undefined`（要「没有」就写 null，类型允许的话），两种语义下
 * 结果才一致。
 */
import type {
  UitestRunListRow,
  UitestRunRow,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

/** 运行的公共列：运行行去掉 sessionId 与 stepsSnapshotJson——运行列表行的基面 */
export type RunBase = Omit<UitestRunRow, "sessionId" | "stepsSnapshotJson">;

/** 运行的公共列（运行行与运行列表行共用基面）：缺省 1 号、用例 12、重放
 *  触发、已结束的通过运行 */
export function makeRunBase(overrides: Partial<RunBase> = {}): RunBase {
  return {
    id: 1,
    caseId: 12,
    triggerType: "replay",
    status: "passed",
    passedSteps: 3,
    failedSteps: 0,
    totalSteps: 3,
    durationMs: 1500,
    error: null,
    startedAt: "2026-12-19T08:05:00.000Z",
    finishedAt: "2026-12-19T08:05:01.500Z",
    failureCategory: null,
    datasetIndex: null,
    attempt: null,
    ...overrides,
  };
}

/** 运行行（runGet 的 run）：在公共列上补 sessionId 与 stepsSnapshotJson */
export function makeRunRow(
  overrides: Partial<UitestRunRow> = {},
): UitestRunRow {
  const { sessionId = null, stepsSnapshotJson = "[]", ...base } = overrides;
  return { ...makeRunBase(base), sessionId, stepsSnapshotJson };
}

/** 运行列表行（runListAll 的行）：在公共列上补用例名与目录 */
export function makeRunListRow(
  p: Partial<UitestRunListRow> & Pick<UitestRunListRow, "id">,
): UitestRunListRow {
  const { caseName = "登录冒烟", folderId = 3, ...base } = p;
  return { ...makeRunBase(base), caseName, folderId };
}

/** 步骤结果行：缺省通过、无截图；id 取 stepIndex + 1 */
export function makeStepRow(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow {
  return {
    id: stepIndex + 1,
    runId: 1,
    stepIndex,
    stepKind: "act",
    action: null,
    status: "passed",
    detail: null,
    durationMs: 120,
    screenshotPath: null,
    diffImageRelPath: null,
    startedAt: "2026-12-20T03:04:05.000Z",
    ...overrides,
  };
}
