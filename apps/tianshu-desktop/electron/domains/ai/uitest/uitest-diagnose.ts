/**
 * 失败诊断编排（AJ18-AJ21，spec 2026-12-31-uitest-llm-judgment §5.3，批 3）：
 * 错误摘要卡「AI 解释」按钮的后端主体——失败 run 一键诊断。输入 = run
 * 结构子集（error/failureCategory/stepsSnapshotJson）+ 步结果行（status/
 * detail/screenshotPath——UitestRunStepRow 批 3 扩的两列）+ 用例 baseUrl
 * （getCase，归属内含）；失败步 ±2 窗口裁剪步骤快照（照 heal-prompt 的
 * 窗口法语义，主进程独立实现——渲染层 lib 主进程不得 import；序号按快照
 * 原值）；有图发图（readActualImage 复用，C9 前缀校验读图）、无图纯文本。
 * 三段式 prompt（AJ20：发生了什么/怎么修/是否设为新基线——只出文本不
 * parse 不校验，模型不触达任何工具与数据面）。
 * 裁定 4：诊断不受全局总闸（uitestAiJudgment option）管——用户点按钮
 * 即显式同意外发；本文件不 import getAppOptionMap / OPTION_NAMES，
 * 编排不读 option（测试有「option.findMany spy 零调用」用例钉住这一
 * 点）、也不受用例 ai.review.enabled 管。
 * 裁定：诊断走 resolveUitestAiModel 缺省候选链（无用例级模型——spec 未
 * 给诊断模型槽位）。
 * AJ18：per-run 在途（Set<number>——非批 2 复核的全局 1，诊断是用户显式
 * 点击），同 run 在途拒绝带「生成中」、不同 run 并行允许（不加全局上限）。
 * AJ21 失败不落列：模型不可用 / invoke 抛错 / update 抛错 / 编排读段
 * （getCase/模型解析/读图）异常 → { ok:false, error }（M1 外层 catch
 * 收口——diagnoseRun 对调用者永不裸 reject），diagnosisText 不动；只有
 * 成功才落列（重复生成覆盖——诊断属于那次 run，不建新行）。A1 变体：
 * 编排唯一写径是 testRun.update 的
 * diagnosisText 一列（updateRunDiagnosis），不碰 status/outcome/
 * failureCategory 任何写路径。
 * C6：监控 recordLlmCall fire-and-forget（静默吞错）、scene "uitest"、
 * meta 携 { purpose: "diagnose", caseId, runId }、tokens 缺席落 0 的
 * 低光口径；C7：诊断 prompt 是机器文本，主进程硬编码中文（不进 i18n）。
 * 系统指令以 "\n\n" 前缀并入用户 prompt（批 1 invoke 契约无 system 槽位
 * ——批 2 复核同款形态）。不 import uitest-ipc.ts（重装配模块互引成环，
 * uitest-ipc-batch.ts 先例）；替身缝在 deps（裁定 16）：prisma 与
 * invoke 参数注入，单测不真调网络。
 */
import { parseSteps } from "@tianshu/core"; // 主 barrel（uitest-review.ts:27 先例）
import Log from "../../../commons/Log";
import prisma from "../../../commons/prisma-client";
import { recordLlmCall } from "../monitor/monitor-events"; // core re-export 壳（桌面消费面）
import {
  makeUitestVisionInvoke,
  resolveUitestAiModel,
  type UitestVisionInvokeFn,
} from "./uitest-ai-model";
import {
  readActualImage,
  type UitestReviewPrismaLike,
  type UitestRunStepRow,
} from "./uitest-review";
import UitestRepo from "./uitest.repo";

/** 诊断入参（AJ19）：run 结构子集（handler 侧由 getRunWithSteps 的
 *  TestRunRow 整行满足）+ 步结果行（UitestRunStepRow——批 3 扩
 *  status/detail 两列，批 2 复核路径不读它们） */
export interface DiagnoseRunInput {
  run: {
    id: number;
    caseId: number;
    error: string | null;
    failureCategory: string | null;
    stepsSnapshotJson: string | null;
  };
  steps: UitestRunStepRow[];
}

/** 诊断结局（AJ18 判别联合）：成功带诊断文本；失败带原因（渲染层 toast
 *  直显 error，免 try/catch——setBaseline 先例；AJ21 失败不落列，空态由
 *  展示面按无结论解释） */
export type DiagnoseOutcome =
  { ok: true; diagnosis: string } | { ok: false; error: string };

/** 诊断系统提示（AJ20，C7：模型间机器文本，主进程硬编码中文；批 1
 *  invoke 契约无 system 槽位——编排侧并入用户 prompt 前缀送出） */
export const DIAGNOSE_SYSTEM_PROMPT = [
  "你是 UI 自动化测试的失败诊断助手。根据给出的运行错误、失败步骤上下文与截图，输出人话诊断。",
  "只输出以下三段文字（用 1. 2. 3. 编号），不要 JSON、不要解释你的输出格式：",
  "1. 发生了什么——基于错误信息与上下文的具体描述，不猜测无关原因；",
  "2. 怎么修——给可操作的建议（如改定位器、加等待、修测试数据、检查环境）；",
  "3. 是否建议把当前页面设为新基线——仅当失败来自视觉断言（screenshot diff）且你判断是动态内容导致的合理差异时才建议，否则明确说不需要。",
].join("\n");

/** 诊断用户提示（AJ19）：baseUrl / 错误原文 / 失败归类 / 窗口截断交代 /
 *  失败步行 + 窗口内步骤定义（纯函数，单测） */
export function buildDiagnoseUserPrompt(parts: {
  errorText: string;
  failureCategory: string | null;
  windowJson: string | null;
  omittedNote: string | null;
  failedLines: string[];
  baseUrl: string;
}): string {
  const head = [
    `被测系统入口（baseUrl）：${parts.baseUrl}`,
    `运行错误：${parts.errorText || "（无错误文本）"}`,
    parts.failureCategory ? `失败归类：${parts.failureCategory}` : null,
    parts.omittedNote ?? null,
    ...parts.failedLines,
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
  const stepsBlock = parts.windowJson
    ? `窗口内步骤定义（JSON）：\n${parts.windowJson}`
    : "（无步骤快照）";
  return [head, stepsBlock, "请按系统提示的三段式输出诊断。"].join("\n\n");
}

/** 窗口半径（AJ19）：失败步前后各留 2 步（heal-prompt 同款） */
const DIAGNOSE_STEP_WINDOW = 2;

/** 步骤快照的失败步窗口裁剪（照 heal-prompt windowedStepsJson 的窗口
 *  语义，主进程独立实现）：窗口跨全部失败步（min-2..max+2 夹快照边界），
 *  盖全快照时不裁（omittedNote null——全量即窗口）；快照缺席 / 无失败
 *  步 / 解析失败 / 空步骤 / 失败步全部越出快照界（M2）→ null（调用方按
 *  「无步骤快照」进 prompt） */
function windowedSnapshot(
  stepsSnapshotJson: string | null,
  failedIndices: number[],
): { windowJson: string; omittedNote: string | null } | null {
  if (!stepsSnapshotJson || failedIndices.length === 0) return null;
  let steps: ReturnType<typeof parseSteps>;
  try {
    steps = parseSteps(stepsSnapshotJson);
  } catch {
    return null;
  }
  if (steps.length === 0) return null;
  const start = Math.max(0, Math.min(...failedIndices) - DIAGNOSE_STEP_WINDOW);
  const end = Math.min(
    steps.length - 1,
    Math.max(...failedIndices) + DIAGNOSE_STEP_WINDOW,
  );
  // M2（T1 审阅 deferred，批 3 并入）：失败步 stepIndex 全部越出快照界
  // （min-2 已越过末位）→ end < start，slice 会产 "[]" 空窗口配颠倒的
  // 省略交代——与快照缺席同报 null（调用方按「无步骤快照」进 prompt）
  if (end < start) return null;
  const windowJson = JSON.stringify(steps.slice(start, end + 1));
  const omittedNote =
    start === 0 && end === steps.length - 1
      ? null
      : `（已省略窗口外步骤：第 ${start + 1} 步之前与第 ${end + 1} 步之后的定义未展示）`;
  return { windowJson, omittedNote };
}

/** AJ18：per-run 在途（非全局 1——诊断是用户显式点击；模块级单例是
 *  语义本体，非可避免的副作用）。同 run 二次调用直接拒绝带「生成中」，
 *  不同 run 并行允许（裁定：不加全局上限） */
const diagnoseInFlight = new Set<number>();

/**
 * 诊断编排入口（AJ18-AJ21）：handler 在 uitest-ipc-diagnose.ts（归属
 * 校验与 running 拒绝在那侧——本函数收到的 run/steps 已验归属；用例
 * 被并发删除的竞态由 getCase null 收口）。失败步 = status failed/error
 * 的步结果行（failedLines 逐行、截图逐张读）；窗口 = 失败步 stepIndex
 * ±2；成功落 diagnosisText 并回文本（AJ18 明文返回——同步 invoke 直
 * 返，无新广播事件），失败不落列返回原因（AJ21）。
 */
export async function diagnoseRun(
  userId: number,
  input: DiagnoseRunInput,
  deps?: { prisma?: UitestReviewPrismaLike; invoke?: UitestVisionInvokeFn },
): Promise<DiagnoseOutcome> {
  const { run, steps } = input;
  const db = deps?.prisma ?? prisma;
  // AJ18：同 run 在途 → 二次调用直接拒绝（per-run 守卫——用户显式点击
  // 的防重入，非排队语义）
  if (diagnoseInFlight.has(run.id)) {
    return { ok: false, error: "该运行的诊断正在生成中，请稍候" };
  }
  diagnoseInFlight.add(run.id);
  try {
    // 失败步筛选（AJ19）：run 级异常无失败步时照常诊断——failedLines
    // 空数组、无窗口，run.error 的 runLevel 语义进 prompt
    const failedSteps = steps.filter(
      (step) => step.status === "failed" || step.status === "error",
    );
    // 窗口裁剪（±2，序号按快照原值）
    const window = windowedSnapshot(
      run.stepsSnapshotJson,
      failedSteps.map((step) => step.stepIndex),
    );
    // baseUrl：归属经 getCase（非本人/不存在同报 null，不泄露存在性）
    const caseRow = await UitestRepo.getCase(run.caseId, userId);
    if (!caseRow) {
      return { ok: false, error: "运行不存在或无权访问" };
    }
    // 模型：缺省候选链（裁定：诊断无用例级模型）；unavailable → 不落
    // 列带原因（AJ21——空态由展示面解释）
    const resolution = await resolveUitestAiModel(db, undefined);
    if (resolution.kind !== "ok") {
      return { ok: false, error: resolution.reason };
    }
    const invoke = deps?.invoke ?? makeUitestVisionInvoke(resolution.chatModel);
    // 失败步行（detail 截 200——与复核落列的摘要口径同量级）
    const failedLines = failedSteps.map(
      (step) =>
        `第 ${step.stepIndex + 1} 步（${step.status}）：${(step.detail ?? "").slice(0, 200)}`,
    );
    // 读图（C9 域内前缀校验）：越界/缺文件跳过该图不中断；无失败步截
    // 图 → 空数组（纯文本诊断）
    const images: Buffer[] = [];
    for (const step of failedSteps) {
      if (!step.screenshotPath) continue;
      const png = readActualImage(run.id, step.screenshotPath);
      if (png) images.push(png);
    }
    // prompt 组装（AJ20 三段式——系统指令并入前缀，批 2 同款形态）
    const prompt = [
      DIAGNOSE_SYSTEM_PROMPT,
      buildDiagnoseUserPrompt({
        errorText: run.error ?? "",
        failureCategory: run.failureCategory,
        windowJson: window?.windowJson ?? null,
        omittedNote: window?.omittedNote ?? null,
        failedLines,
        baseUrl: caseRow.baseUrl ?? "-",
      }),
    ].join("\n\n");
    const startedAt = Date.now();
    try {
      const result = await invoke({ images, prompt });
      // AJ20：诊断文本 = 模型自按三段式输出的原文（不 parse 不校验）
      const diagnosis = result.text;
      // AJ21：成功才落列（updateRunDiagnosis——data 恰 diagnosisText
      // 一列；重复生成覆盖，不建新行）
      await UitestRepo.updateRunDiagnosis(run.id, diagnosis);
      // 监控埋点（AJ6/C6）：fire-and-forget 静默吞错；tokens 缺席落 0
      // = 未知语义（只落 durationMs 的低光口径）；只记成功调用（失败
      // 调用的监控张力留批 4 一并裁定）
      void recordLlmCall(db, {
        userId,
        scene: "uitest",
        modelId: resolution.modelRowId,
        inputTokens: result.usage?.inputTokens ?? 0,
        outputTokens: result.usage?.outputTokens ?? 0,
        durationMs: Date.now() - startedAt,
        meta: JSON.stringify({
          purpose: "diagnose",
          caseId: run.caseId,
          runId: run.id,
        }),
      });
      return { ok: true, diagnosis };
    } catch (cause) {
      // AJ21 失败不落列：invoke 抛错（超时/网络）与 update 抛错一并收
      // 口为 { ok:false } 带原因——diagnosisText 不动。留痕 Log.warn
      // （批 4 收口 deferred minors ⑭：{ ok:false } 的原因只回给调用方，
      // 主进程日志面此前一片安静——网络类失败排查无从下手；uitest-review
      // 的 warn 同款 [uitest] 前缀形态）
      Log.warn(
        `[uitest] AI 诊断调用失败（runId=${run.id}）：${cause instanceof Error ? cause.message : String(cause)}`,
      );
      return {
        ok: false,
        error: cause instanceof Error ? cause.message : String(cause),
      };
    }
  } catch (cause) {
    // M1（T1 审阅 deferred，批 3 并入）：getCase / resolveUitestAiModel /
    // readActualImage 在内层 try 之外——裸 rejection 会逃出 {ok:false}
    // 契约（调用方拿到的是 IPC 层错误而非 DiagnoseOutcome）。外层补
    // catch 收口：diagnoseRun 对调用者永不裸 reject；失败不落列（AJ21
    // diagnosisText 不动）；finally 清在途不受影响。留痕 Log.warn
    //（同上 ⑭——外层收口也进日志，编排读段异常与调用段失败可分辨）
    Log.warn(
      `[uitest] AI 诊断编排异常（runId=${run.id}）：${cause instanceof Error ? cause.message : String(cause)}`,
    );
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  } finally {
    diagnoseInFlight.delete(run.id);
  }
}
