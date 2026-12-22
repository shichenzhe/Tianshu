// src-react/domains/ai/uitest/lib/heal-prompt.ts
/**
 * 「让 AI 修复」prompt 组装（T12）：把失败 run 的上下文（用例名/baseUrl/
 * 失败步骤 index+detail/截图路径/步骤快照）按 i18n 模板拼为一条修复
 * 指令，指示 AI 用 uitest_* 工具复现→修正→uitest_save_case(caseId)
 * 保存。新建任务输入卡有 ~2000 字提示线（超长仍可发送但提示截断），
 * 故步骤快照超过 HEAL_PROMPT_SOFT_LIMIT 总长时收作失败步 ±2 窗口并
 * 注明「完整步骤见用例详情页」（序号仍按快照原值标注）。
 * PA 批 4b：先省略后判长——步骤快照里超过 HEAL_UPLOAD_CONTENT_LIMIT 的
 * 上传内容先换成哨兵 UPLOAD_CONTENT_OMITTED（块内同样；省略与保存时的
 * 回填成对，单份在 @tianshu/core 的 upload-omit），再按省略后的长度判
 * 是否收窗口；有省略时 prompt 末尾带回填说明（heal.uploadOmitted）。
 * 没有可省略的内容时步骤 JSON 仍是快照原串（prompt 与此前逐字一致）。
 *
 * prompt 经 sessionStorage 传给 /module/ai/new（新建任务页挂载时读取
 * 一次即清，预填不自动发送）；key 单份在此，跨域只读字符串。
 */
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import {
  HEAL_UPLOAD_CONTENT_LIMIT,
  UPLOAD_CONTENT_OMITTED,
} from "@tianshu/core/uitest/upload";
import {
  hasLongUploadContent,
  omitUploadContents,
} from "@tianshu/core/uitest/upload-omit";
import type { UitestCaseRow, UitestRunDetail } from "../api/uitest.api";
import { kindLabelKey, parseStepsOrEmpty } from "./display";

/** 新建任务页读取的 sessionStorage key（写入方 = hooks/use-heal.ts（运行结果页与概览共用）） */
export const HEAL_PROMPT_STORAGE_KEY = "uitest-heal-prompt";
/** prompt 软上限（与输入卡 2000 字提示线同量级，留模板余量） */
export const HEAL_PROMPT_SOFT_LIMIT = 1900;
/** 超长时失败步前后保留的步骤数 */
const HEAL_STEP_WINDOW = 2;

type TFunc = (key: string, opts?: Record<string, unknown>) => string;

export interface HealPromptBase {
  caseRow: UitestCaseRow;
  run: UitestRunDetail["run"];
  steps: UitestRunDetail["steps"];
}

/** 失败步 +/- 相邻窗口（失败步分布在快照两端时仍按连续区间切）；
 *  返回切片 JSON 与切片起始步序号（窗口省略前缀，序号有偏移） */
function windowedStepsJson(
  stepsJson: string,
  failedIndices: number[],
): { json: string; start: number } | null {
  const steps = parseStepsOrEmpty(stepsJson);
  if (steps.length === 0 || failedIndices.length === 0) return null;
  const start = Math.max(0, Math.min(...failedIndices) - HEAL_STEP_WINDOW);
  const end = Math.min(
    steps.length - 1,
    Math.max(...failedIndices) + HEAL_STEP_WINDOW,
  );
  if (start === 0 && end === steps.length - 1) return null;
  return { json: JSON.stringify(steps.slice(start, end + 1)), start };
}

/** 单条失败步骤行（kind 名取快照同 index 步骤，缺则结果行 stepKind 原样） */
function failedStepLine(
  t: TFunc,
  snapshot: UitestStep[],
  step: HealPromptBase["steps"][number],
): string {
  const capture = snapshot[step.stepIndex];
  const kindLabel =
    capture !== undefined ? t(kindLabelKey(capture.kind)) : step.stepKind;
  const actionPart = step.action !== null ? ` ${step.action}` : "";
  return t("uitest:heal.failedStepLine", {
    index: step.stepIndex + 1,
    kind: kindLabel,
    action: actionPart,
    detail: step.detail ?? "-",
  });
}

/** 组装一条 prompt（stepsJson / omittedNote 由调用方按长度策略选定；
 *  uploadOmitted 为 true 时模板末尾带回填说明） */
function compose(
  t: TFunc,
  base: HealPromptBase,
  stepsJson: string,
  omittedNote: string,
  uploadOmitted: boolean,
): string {
  const snapshot = parseStepsOrEmpty(base.run.stepsSnapshotJson);
  const failedSteps = base.steps
    .filter((step) => step.status === "failed")
    .map((step) => failedStepLine(t, snapshot, step))
    .join("\n");
  const shots = base.steps
    .filter((step) => step.screenshotPath !== null)
    .map((step) => step.screenshotPath!);
  return t("uitest:heal.prompt", {
    caseName: base.caseRow.name,
    caseId: base.caseRow.id,
    baseUrl: base.caseRow.baseUrl ?? "-",
    failedSteps: failedSteps.length > 0 ? failedSteps : "-",
    stepsJson,
    omittedNote,
    errorBlock:
      base.run.error !== null
        ? t("uitest:heal.errorBlock", { message: base.run.error })
        : "",
    screenshotBlock:
      shots.length > 0
        ? t("uitest:heal.screenshotBlock", { paths: shots.join(", ") })
        : "",
    uploadOmittedNote: uploadOmitted
      ? t("uitest:heal.uploadOmitted", {
          limit: HEAL_UPLOAD_CONTENT_LIMIT,
          sentinel: UPLOAD_CONTENT_OMITTED,
        })
      : "",
  });
}

/** 进 prompt 的步骤快照：json 是交给模板的串；omitted 为 true 表示其中
 *  有上传内容被换成了哨兵（prompt 末尾带回填说明） */
interface PromptSnapshot {
  json: string;
  omitted: boolean;
}

/** 步骤快照先省略超长上传内容（PA 批 4b）：有可省略的内容才换成哨兵并
 *  重新序列化；没有（或快照解析不出步骤）时沿用快照原串 */
function omittedSnapshot(snapshotJson: string): PromptSnapshot {
  const steps = parseStepsOrEmpty(snapshotJson);
  if (!hasLongUploadContent(steps)) {
    return { json: snapshotJson, omitted: false };
  }
  return {
    json: serializeSteps(omitUploadContents(steps)),
    omitted: true,
  };
}

/** 失败步在快照里的下标（窗口切分用） */
function failedIndicesOf(base: HealPromptBase): number[] {
  return base.steps
    .filter((step) => step.status === "failed")
    .map((step) => step.stepIndex);
}

/**
 * 组装修复 prompt：步骤快照先省略超长上传内容，再优先全量；超软上限则
 * 收作失败步窗口并注明省略（提示用户可到用例详情页查看完整步骤）。
 */
export function buildHealPrompt(t: TFunc, base: HealPromptBase): string {
  const snapshot = omittedSnapshot(base.run.stepsSnapshotJson);
  const full = compose(t, base, snapshot.json, "", snapshot.omitted);
  if (full.length <= HEAL_PROMPT_SOFT_LIMIT) return full;
  const windowed = windowedStepsJson(snapshot.json, failedIndicesOf(base));
  if (windowed === null) return full;
  const note = t("uitest:heal.stepsOmitted", {
    window: HEAL_STEP_WINDOW,
    start: windowed.start + 1,
  });
  return compose(t, base, windowed.json, note, snapshot.omitted);
}
