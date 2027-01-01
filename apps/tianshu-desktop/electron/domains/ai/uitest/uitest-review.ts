/**
 * 视觉复核编排（AJ9-AJ14，spec 2026-12-31-uitest-llm-judgment §5.2，批 2）：
 * run 收口后异步复核 screenshot 断言的 diff 步——基线+实际两图发模型回三态
 * 结论（agrees/disagrees/undetermined）落 testStepResult 的 reviewStatus/
 * reviewText 两列。advisory 不翻 pass/fail（A1——编排全程只经 repo 的
 * updateStepReview 落两列，不碰任何 run/outcome/failureCategory/status
 * 写路径）；只复核最终保留结果（steps 由派发点直传最终 run 的内存行，
 * 重试轮与 dataset 其他轮不在其中，裁定 6——编排不查步表）；双闸（全局
 * 总闸与用例闸都在编排内自查——replayCase 派发点已查用例闸，此处再查是
 * 纵深防御）+ 全局在途锁 1（AJ14，忙时跳过记日志不排队）；复核失败
 * （网络/超时/解析）单步落 undetermined + 原因摘要，不重试不中断其余步
 * （裁定 14）。不 import uitest-ipc.ts（重装配模块互引成环，uitest-ipc-batch.ts
 * 先例）；替身缝在 deps（裁定 16）：prisma 与 invoke 参数注入，单测
 * 不真调网络。批 4 收口（T4 路径 Y）另补 E2E env 注入缝
 * TIANSHU_E2E_AI_REVIEW_RESPONSE（e2eReviewResponse——模型解析之前、
 * 双闸之后，假 invoke 直回不经模型；只替模型调用不替闸判定）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import Log from "../../../commons/Log";
import prisma from "../../../commons/prisma-client";
import {
  appDataHome,
  uitestBaselinesDir,
  uitestRunsDir,
} from "../../../commons/paths";
import {
  baselineFileName,
  parseCaseConfig,
  parseSteps,
  type UitestStep,
} from "@tianshu/core"; // 主 barrel（uitest-ipc.ts:18 先例）
import { CONTEXT_VIEWPORT } from "./uitest-browser"; // 纯常量，顶层无副作用（uitest-browser.ts:51）
import {
  getAppOptionMap,
  OPTION_NAMES,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import { parseUitestAiJudgmentValue } from "../../app-settings/uitest-ai-judgment";
import {
  recordLlmCall,
  type LlmCallPrismaLike,
} from "../monitor/monitor-events"; // core re-export 壳（桌面消费面）
import UitestRepo from "./uitest.repo";
import {
  makeUitestVisionInvoke,
  parseVisionVerdict,
  resolveUitestAiModel,
  type UitestAiPrismaLike,
  type UitestVisionInvokeFn,
} from "./uitest-ai-model";

/** 复核入参的步结果行（testStepResult 行的结构子集，AJ9——steps 由
 *  派发点直传最终保留结果的内存行，编排不查步表；字段名与列名同名。
 *  批 3（AJ19 失败诊断）扩 status/detail 两可选列——诊断编排的失败步
 *  筛选与 failedLines 摘要来源；批 2 复核路径不读它们） */
export interface UitestRunStepRow {
  stepIndex: number;
  screenshotPath?: string | null;
  diffImageRelPath?: string | null;
  reviewStatus?: string | null;
  reviewText?: string | null;
  status?: string | null;
  detail?: string | null;
}

/** 复核入参（AJ9 签名）：runId=最终保留 run（裁定 6）、caseId、步结果行 */
export interface ReviewRunInput {
  runId: number;
  caseId: number;
  steps: UitestRunStepRow[];
}

/** 复核编排的 prisma 替身面（裁定 16）：模型解析面（UitestAiPrismaLike）
 *  + 总闸 option delegate（OptionPrismaLike——getAppOptionMap 的入参面）
 *  + 监控面（LlmCallPrismaLike）；用例行（getCase）与复核落列
 *  （updateStepReview）走 repo 静态方法（repo 持全局单例）——注入的
 *  替身与全局单例是同一对象时（单测形态）各路等价 */
export interface UitestReviewPrismaLike
  extends UitestAiPrismaLike, LlmCallPrismaLike {
  option: OptionPrismaLike;
}

/** 替身缝（裁定 16）：prisma 与 invoke 参数注入——单测不真调网络；
 *  生产缺省走全局 prisma 单例与 makeUitestVisionInvoke 装配 */
export interface ReviewDeps {
  prisma?: UitestReviewPrismaLike;
  invoke?: UitestVisionInvokeFn;
}

/** 全局在途复核数（AJ14 内存信号量，上限恒 1——防批量运行叠跑并发
 *  打模型；模块级单例是语义本体，非可避免的副作用） */
let reviewInFlight = false;

/** 复核系统提示（AJ11，C7：模型间机器文本，主进程硬编码中文；批 1
 *  invoke 契约无 system 槽位——编排侧并入用户 prompt 前缀送出） */
export const REVIEW_SYSTEM_PROMPT = [
  "你是 UI 自动化测试的视觉复核助手。你会收到某一步断言的「基线截图」与「实际截图」。",
  "请判断实际截图相对基线的差异是否构成影响功能判断的真实回归。",
  '只输出一个 JSON 对象，不要解释、不要代码块围栏：{"verdict":"agrees|disagrees|undetermined","reason":"<一句话中文说明>"}',
  "- agrees：差异构成真实回归（布局破坏、元素缺失、错误状态、内容错误等）",
  "- disagrees：疑似动态内容或可接受的渲染差异（时间/计数/动画/字体微差/广告位等）",
  "- undetermined：图像信息不足以判断",
].join("\n");

/** 复核用户提示（AJ11）：步骤摘要 + 两图顺序说明 + JSON 输出约定 */
export function buildReviewUserPrompt(stepSummary: string): string {
  return [
    `步骤描述：${stepSummary}`,
    "请对比两张截图（第一张基线、第二张实际），给出复核结论。",
    '只输出一个 JSON 对象，不要解释、不要代码块围栏：{"verdict":"agrees|disagrees|undetermined","reason":"<一句话中文说明>"}',
  ].join("\n");
}

/** IO 异常是否 ENOENT（uitest-ipc.ts:405 同语义小函数——不从该文件反向
 *  import 防环；其余 IO 异常不静默吞） */
function isEnoent(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    "code" in cause &&
    (cause as NodeJS.ErrnoException).code === "ENOENT"
  );
}

/** 各 kind 臂的主要参数文本（UitestStep 判别联合的实际字段——以 core
 *  schema.ts 类型实况为准，摘要只是给模型的上下文提示） */
function stepDetail(step: UitestStep): string {
  if (step.kind === "goto") {
    return step.url;
  }
  if (step.kind === "act") {
    return [step.action, step.value ?? ""].filter(Boolean).join(" ");
  }
  if (step.kind === "expect") {
    const argText = step.args?.text;
    return [step.matcher, typeof argText === "string" ? argText : ""]
      .filter(Boolean)
      .join(" ");
  }
  if (step.kind === "extract") {
    return step.name;
  }
  if (step.kind === "wait") {
    return [step.for, step.url ?? ""].filter(Boolean).join(" ");
  }
  if (step.kind === "screenshot") {
    return step.note ?? "";
  }
  if (step.kind === "loop") {
    return [step.over ?? "", step.as ?? ""].filter(Boolean).join(" ");
  }
  // branch：条件短语（left op right）
  return [step.condition.left, step.condition.op, step.condition.right ?? ""]
    .filter(Boolean)
    .join(" ");
}

/** 步骤摘要（机器文本）：kind + 主要参数截断（≤120 字符） */
function stepSummary(step: UitestStep | undefined, index: number): string {
  if (!step) {
    return `第 ${index + 1} 步`;
  }
  const head = `第 ${index + 1} 步（${step.kind}）`;
  const detail = stepDetail(step);
  const joined = detail ? `${head}：${detail}` : head;
  return joined.length > 120 ? `${joined.slice(0, 117)}...` : joined;
}

/** 基线图读取（照 uitest-ipc.ts makeReplayVisual.loadBaseline 的口径）：
 *  新名（step-<n>@<w>x<h>.png，EN12 viewport 归属）优先、旧名
 *  step-<n>.png 回退（批 4 前捕获的老基线零迁移）、双 miss null；
 *  其余 IO 异常上抛（调用方按单步失败收口，裁定 14） */
function readBaselineImage(
  caseId: number,
  stepIndex: number,
  viewport: { width: number; height: number },
): Buffer | null {
  const dir = path.join(uitestBaselinesDir(), String(caseId));
  const newPath = path.join(dir, baselineFileName(stepIndex, viewport));
  const legacyPath = path.join(dir, `step-${stepIndex}.png`);
  try {
    return readFileSync(newPath);
  } catch (cause) {
    if (!isEnoent(cause)) throw cause;
  }
  try {
    return readFileSync(legacyPath);
  } catch (cause) {
    if (isEnoent(cause)) return null;
    throw cause;
  }
}

/** actual 图读取（批 3 起 export——失败诊断编排复用，AJ19 读图同口径）：
 *  resolve 后前缀校验须在 <数据根>/uitest/runs/<runId>/ 内（C9——库值
 *  污染 relPath 的越界与跨 run 越权拒读，uitest:screenshotRead 同款口径）；
 *  越界与 ENOENT 返回 null（调用方落图像缺失），其余 IO 异常上抛。
 *  runsRoot 走 commons/paths 具名出口 uitestRunsDir()（批 2 triage ③
 *  对齐——同一目录，行为不变） */
export function readActualImage(
  runId: number,
  screenshotRelPath: string,
): Buffer | null {
  const runsRoot = uitestRunsDir();
  const abs = path.resolve(appDataHome(), screenshotRelPath);
  const scoped = path.join(runsRoot, String(runId)) + path.sep;
  if (!abs.startsWith(scoped)) return null; // 越界路径拒绝读
  try {
    return readFileSync(abs);
  } catch (cause) {
    if (isEnoent(cause)) return null;
    throw cause;
  }
}

/** E2E 注入缝的环境变量名（AI 判定批 4 收口 / T4 路径 Y 消费——spec §10
 *  「通道层注入 vs 环境变量」择近：环境变量）：在场且为合法 JSON
 *  {verdict: agrees|disagrees|undetermined, reason: string} 时假 invoke
 *  直回，不经模型。与 judge 缝同构（uitest-ai-model.ts 的
 *  TIANSHU_E2E_AI_JUDGE_RESPONSE / e2eJudgeResponse——注释互相引用） */
const E2E_AI_REVIEW_RESPONSE_ENV = "TIANSHU_E2E_AI_REVIEW_RESPONSE";

/** E2E env 注入缝（批 4 收口）：TIANSHU_E2E_AI_REVIEW_RESPONSE 在场且为
 *  合法 JSON（verdict 三态 + reason 字符串）→ 假 invoke 回 env 原文（结论
 *  仍走 parseVisionVerdict 的真解析链落列——E2E 钉的是 env → invoke →
 *  parse → updateStepReview → 广播的完整链路）；缺席/不合法 → null 走
 *  正常链（judge 缝 e2eJudgeResponse 同款纪律）。usage 回 null（tokens
 *  缺席语义；埋点本就被下方 modelRowId null 门跳过） */
function e2eReviewResponse(): UitestVisionInvokeFn | null {
  const raw = process.env[E2E_AI_REVIEW_RESPONSE_ENV];
  if (raw === undefined || raw === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      ((parsed as { verdict?: unknown }).verdict === "agrees" ||
        (parsed as { verdict?: unknown }).verdict === "disagrees" ||
        (parsed as { verdict?: unknown }).verdict === "undetermined") &&
      typeof (parsed as { reason?: unknown }).reason === "string"
    ) {
      return async () => ({ text: raw, usage: null });
    }
  } catch {
    // 不合法 → 当缺席走正常链
  }
  return null;
}

/**
 * 视觉复核编排入口（AJ9-AJ14）：由 replayCase 收口点派发（Task 2 挂
 * 载——动态 import，闸关时连本模块都不加载）。所有早退分支（双闸关、
 * 空候选、模型不可用）一律静默/记日志跳过、不落列——空态由展示面按
 * 开关状态解释（AJ17 运行页保持安静）。异常不重试不中断其余步；本函数
 * 自身不外抛由调用方兜底（派发点 .catch）。
 */
export async function reviewRunVisualDiffs(
  userId: number,
  input: ReviewRunInput,
  deps?: ReviewDeps,
): Promise<void> {
  const { runId, caseId, steps } = input;
  const db = deps?.prisma ?? prisma;
  // 双闸之一：全局总闸（AJ4）关 → 整 run 跳过不落列（缺席=关的归一在
  // parseUitestAiJudgmentValue）
  const options = await getAppOptionMap(db.option, [
    OPTION_NAMES.uitestAiJudgment,
  ]);
  if (
    !parseUitestAiJudgmentValue(options.get(OPTION_NAMES.uitestAiJudgment))
      .enabled
  ) {
    return;
  }
  // 全局在途锁（AJ14）：忙时跳过记日志不排队（批量叠跑不打模型）
  if (reviewInFlight) {
    Log.warn(`[uitest] AI 视觉复核已在途，跳过本次（runId=${runId}）`);
    return;
  }
  reviewInFlight = true;
  try {
    // 用例行：归属校验经 getCase（非本人/不存在同款 null，不泄露存在性）
    // ——行没了（用例被删）静默跳过；configJson 非法 JSON 抛错由派发点
    // .catch 兜住（advisory 不吞错假成功）
    const caseRow = await UitestRepo.getCase(caseId, userId);
    if (!caseRow) return;
    // 双闸之二：用例闸（AJ1 的 configJson.ai.review.enabled，编排内
    // 自查——replayCase 派发点已查过，纵深防御）
    const cfg = parseCaseConfig(caseRow.configJson ?? null);
    if (cfg?.ai?.review?.enabled !== true) return;
    const viewport = cfg?.viewport ?? CONTEXT_VIEWPORT;
    // 只筛 diff 步（diffImageRelPath 非空 = pixelmatch 超阈者）——空集
    // 跳过（无视觉失败步的 run 零消费）。EN3 平铺（persistUitestOutcomes）
    // 下 loop/branch 子步与父步同 stepIndex 落 testStepResult 多行、无唯一
    // 约束，同 index 每行都带同一非空 diff 值——按 stepIndex 去重取**末行**
    // （Map 同键后写覆盖先写；与 diff 图「last wins」的既定展示降级一致）：
    // 否则同 index 会逐行各调一次模型、updateMany 覆写该 index 全部行，
    // 前一轮迭代的 agrees 可被后一轮的 disagrees 盖掉——吞掉真回归信号
    const candidates = [
      ...new Map(
        steps
          .filter((step) => step.diffImageRelPath != null)
          .map((step) => [step.stepIndex, step] as const),
      ).values(),
    ];
    if (candidates.length === 0) return;
    // E2E 注入缝（AI 判定批 4 收口 / T4 路径 Y，spec §10 择近——见上方
    // e2eReviewResponse 注释）：在场合法 JSON → 假 invoke 直回，不经模型
    // 解析——位置在模型解析之前、双闸之后：**env 缝只替模型调用不替闸
    // 判定**（否则 E2E 无法测闸关路径；E2E 临时数据根无模型行，无缝则
    // 复核链测不了——模型解析必 unavailable 跳过）
    const injected = e2eReviewResponse();
    let invoke: UitestVisionInvokeFn;
    /** 监控埋点的 modelRowId（模型解析的产物）；E2E 注入路径无模型可记
     *  → null 时跳过埋点（假调用不进 llmCallEvent——漏记好过假事件） */
    let modelRowId: number | null = null;
    if (injected !== null) {
      invoke = injected;
    } else {
      // 模型解析（AJ2）：unavailable → 跳过不落列（空态由展示面解释）
      const resolution = await resolveUitestAiModel(
        db,
        cfg?.ai?.review?.modelId,
      );
      if (resolution.kind !== "ok") {
        Log.warn(
          `[uitest] AI 视觉复核模型不可用，跳过（runId=${runId}）：${resolution.reason}`,
        );
        return;
      }
      invoke = deps?.invoke ?? makeUitestVisionInvoke(resolution.chatModel);
      modelRowId = resolution.modelRowId;
    }
    // 逐步串行（AJ14：0–2 个 diff 步；A1：只许 updateStepReview 落列）
    for (const step of candidates) {
      const idx = step.stepIndex;
      const startedAt = Date.now();
      try {
        const baseline = readBaselineImage(caseId, idx, viewport);
        const actual = readActualImage(runId, step.screenshotPath ?? "");
        if (!baseline || !actual) {
          await UitestRepo.updateStepReview(
            runId,
            idx,
            "undetermined",
            "图像缺失（基线或实际截图读取失败）",
          );
          continue;
        }
        const result = await invoke({
          images: [baseline, actual],
          prompt: [
            REVIEW_SYSTEM_PROMPT,
            buildReviewUserPrompt(
              stepSummary(parseSteps(caseRow.stepsJson)[idx], idx),
            ),
          ].join("\n\n"),
        });
        const verdict = parseVisionVerdict(result.text);
        await UitestRepo.updateStepReview(
          runId,
          idx,
          verdict?.verdict ?? "undetermined",
          verdict?.reason ?? result.text.slice(0, 200),
        );
        // 监控埋点（AJ6/C6）：fire-and-forget 静默吞错；usage 缺席
        // tokens 落 0 = 未知语义（只落 durationMs 的低光口径）；E2E
        // 注入缝的假调用不进台账（modelRowId null 门——注入路径无模型
        // 可记，漏记好过假事件）
        if (modelRowId !== null) {
          void recordLlmCall(db, {
            userId,
            scene: "uitest",
            modelId: modelRowId,
            inputTokens: result.usage?.inputTokens ?? 0,
            outputTokens: result.usage?.outputTokens ?? 0,
            durationMs: Date.now() - startedAt,
            meta: JSON.stringify({
              purpose: "review",
              caseId,
              runId,
              stepIndex: idx,
            }),
          });
        }
      } catch (cause) {
        // 裁定 14：单步失败落 undetermined + 原因摘要（截 200 字符），
        // 不重试不中断其余步
        await UitestRepo.updateStepReview(
          runId,
          idx,
          "undetermined",
          `复核失败：${cause instanceof Error ? cause.message : String(cause)}`.slice(
            0,
            200,
          ),
        );
      }
    }
  } finally {
    reviewInFlight = false;
  }
}
