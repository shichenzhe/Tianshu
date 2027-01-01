/**
 * uitest AI 判定的模型面（AJ2/AJ3/AJ8，spec 2026-12-31-uitest-llm-judgment
 * 批 1）：一次性调用不建会话不落 message 表（handover-summary 同款先例）。
 * 三件事——
 * ① resolveUitestAiModel：候选序解析。用例显式指定（configJson.ai 段的 model
 *   表行 id）不可用时不回退——「具体用到的地方选合适模型」（裁定 2），静默换
 *   模型违背指定意图，直接 unavailable 带原因；缺省路径才逐级回退（用户空间
 *   默认 → 首个启用，resolveHandoverModel 同款候选序）。凭据经 openProviderSecrets
 *   解密（C3）。
 * ② makeUitestVisionInvoke：多模态一次性补全（30s 超时，handover M7 同口径；
 *   图片 part 形态照 @tianshu/core blocks-to-messages 的 image_url content）。
 * ③ parseVisionVerdict：三态宽解析（单份，复核 AJ11 与 judge 装配 AJ27 共用）。
 * 批 4（AJ27，同 spec §5.4）追加：
 * ④ parseAssertVerdict：断言两态宽解析（照 parseVisionVerdict 的宽松形态
 *   ——候选 JSON 提取 + 两态校验 + 词兜底只服务非 JSON 全文）。
 * ⑤ makeUitestJudge：AI 断言端口装配——总闸双态（关=恒 fail 指引 judge，
 *   固定文案；开=resolveUitestAiModel(prisma, cfg?.ai?.assertModelId)——
 *   ok 真 judge / unavailable 恒 fail 指引带原因）+ E2E env 注入缝
 *   （TIANSHU_E2E_AI_JUDGE_RESPONSE 合法 JSON 直回假 judge——优先于
 *   总闸，不经模型不经总闸；T4 路径 X 消费）。db 经 deps 参数注入（本
 *   文件不 import prisma-client 单例——uitest-tools 的模块图无 electron
 *   mock，prisma-client 顶层读 app.isPackaged import 期即炸；replayCase
 *   传真 prisma、save_case 经 installUitestTools 注入闭包，裁定 16 替身
 *   缝同款）。
 * 替身注入缝（AJ8/裁定 16）：prismaLike 与 chatModel 都走参数注入——单测/E2E
 * 不真调网络。
 */
import { HumanMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

import {
  parseCaseConfig,
  type UitestAiJudge,
  type UitestAiJudgeResult,
} from "@tianshu/core";
import { aiMessageContentToText } from "../chat/ai-content";
import { createChatModel } from "../orchestration/langchain-model-factory";
import {
  openProviderSecrets,
  type ProviderRuntimeInfo,
} from "../provider/provider-runtime";
import {
  getAppOptionMap,
  OPTION_NAMES,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import { parseUitestAiJudgmentValue } from "../../app-settings/uitest-ai-judgment";
import {
  recordLlmCall,
  type LlmCallPrismaLike,
} from "../monitor/monitor-events";

/** model 表行最小面（prisma 查询结果可直接满足，测试注入 stub） */
export interface UitestAiModelRow {
  id: number;
  providerId: number;
  modelId: string;
  enabled: boolean;
}

export interface UitestAiProviderRow {
  type: string;
  baseUrl: string;
  apiKey?: string | null;
  extraHeaders?: string | null;
  enabled: boolean;
}

export interface UitestAiPrismaLike {
  workspace: {
    findMany(args: unknown): Promise<Array<{ defaultModelId: number | null }>>;
  };
  model: { findMany(args: unknown): Promise<UitestAiModelRow[]> };
  provider: {
    findUnique(args: unknown): Promise<UitestAiProviderRow | null>;
  };
}

/** 复核三态（裁定 14）：agrees=确认真实回归 / disagrees=疑似误报 / undetermined */
export type UitestVisionVerdict = "agrees" | "disagrees" | "undetermined";

export type UitestAiModelResolution =
  | { kind: "ok"; modelRowId: number; chatModel: BaseChatModel }
  | { kind: "unavailable"; reason: string };

export interface UitestVisionInvokeInput {
  images: Buffer[];
  prompt: string;
  /** 单次调用超时（缺省 30s，handover M7 同口径） */
  timeoutMs?: number;
}

/** 批 2（AJ9）：invoke 返回扩 usage 元数据（监控埋点 tokens 来源）——
 *  LangChain usage_metadata 的 input_tokens/output_tokens 映射，缺席
 *  null（C6：缺席轮只落 durationMs，消费面 ?? 0 的「未知」口径） */
export interface UitestVisionInvokeResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

export type UitestVisionInvokeFn = (
  input: UitestVisionInvokeInput,
) => Promise<UitestVisionInvokeResult>;

export async function resolveUitestAiModel(
  prismaLike: UitestAiPrismaLike,
  configuredModelRowId?: number | null,
): Promise<UitestAiModelResolution> {
  const enabledModels = await prismaLike.model.findMany({
    where: { enabled: true },
    orderBy: { id: "asc" },
  });
  const enabled = new Set(enabledModels.map((model) => model.id));

  if (configuredModelRowId != null) {
    if (!enabled.has(configuredModelRowId)) {
      return {
        kind: "unavailable",
        reason: "用例指定的 AI 模型不存在或已禁用，请在用例配置里更换",
      };
    }
    const built = await buildCandidate(
      prismaLike,
      configuredModelRowId,
      enabledModels,
    );
    return (
      built ?? {
        kind: "unavailable",
        reason: "用例指定的 AI 模型的服务商不可用，请在用例配置里更换",
      }
    );
  }

  const workspaces = await prismaLike.workspace.findMany({
    // 只取用户空间：资产空间（projectId 非空）defaultModelId 恒空（handover 同款）
    where: { projectId: null },
    orderBy: { id: "asc" },
    select: { defaultModelId: true },
  });
  const defaults = workspaces
    .map((workspace) => workspace.defaultModelId)
    .filter((id): id is number => id !== null);
  const candidateIds = [
    ...new Set([...defaults, ...enabledModels.map((model) => model.id)]),
  ].filter((id) => enabled.has(id));
  for (const id of candidateIds) {
    const built = await buildCandidate(prismaLike, id, enabledModels);
    if (built) {
      return built;
    }
  }
  return {
    kind: "unavailable",
    reason: "未配置可用模型，请先在服务商设置中配置",
  };
}

/** 构造单个候选（服务商禁用 / 构造失败 → null；缺省路径跳过续试下一候选） */
async function buildCandidate(
  prismaLike: UitestAiPrismaLike,
  id: number,
  enabledModels: UitestAiModelRow[],
): Promise<UitestAiModelResolution | null> {
  const model = enabledModels.find((row) => row.id === id);
  if (!model) {
    return null;
  }
  const provider = await prismaLike.provider.findUnique({
    where: { id: model.providerId },
  });
  if (!provider?.enabled) {
    return null;
  }
  // 凭证列解密（C3，handover 批1A 同口径）：密文直传会把 enc:v1: 当 Bearer
  const secrets = await openProviderSecrets(provider);
  const runtime: ProviderRuntimeInfo = {
    type: provider.type,
    baseUrl: provider.baseUrl,
    apiKey: secrets.apiKey,
    extraHeaders: secrets.extraHeaders,
  };
  try {
    return {
      kind: "ok",
      modelRowId: id,
      chatModel: createChatModel(runtime, model.modelId),
    };
  } catch {
    // comfyui 等无对话能力的服务商显式拒绝（COMFYUI_NOT_CHAT）——按不可用跳过
    return null;
  }
}

type ImageUrlPart = { type: "image_url"; image_url: { url: string } };

function pngDataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** 缺省 invoke 实现（LangChain HumanMessage 多模态 content 数组） */
export function makeUitestVisionInvoke(
  chatModel: BaseChatModel,
): UitestVisionInvokeFn {
  return async ({ images, prompt, timeoutMs = 30_000 }) => {
    const imageParts: ImageUrlPart[] = images.map((png) => ({
      type: "image_url",
      image_url: { url: pngDataUrl(png) },
    }));
    // 空 images（批 3 无图诊断路径）→ 纯文本 HumanMessage：content 直接
    // 用 prompt 字符串，不再拼空 image parts 的数组形态
    const message = new HumanMessage({
      content:
        images.length === 0
          ? prompt
          : [...imageParts, { type: "text", text: prompt }],
    });
    // M7：非流式补全必须带超时——半开连接时调用方永久挂起（handover 同款）
    const aiMessage = await chatModel.invoke([message], {
      signal: AbortSignal.timeout(timeoutMs),
    });
    // usage 取 AIMessage 的 usage_metadata（@langchain/core v1.3 的字段
    // 实况：{ input_tokens, output_tokens }——extractTokenUsage 同款防御式
    // 读取；provider 未回 usage 的轮次缺席 null，不硬造 0）。批 3 triage
    // ② 回退：旧族模型只回 response_metadata.usage 的 prompt_tokens/
    // completion_tokens——两源同时在取前者（usage_metadata 是 LangChain
    // 标准位）
    const um = (
      aiMessage as {
        usage_metadata?: { input_tokens?: unknown; output_tokens?: unknown };
      }
    ).usage_metadata;
    const rm = (
      aiMessage as {
        response_metadata?: {
          usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
        };
      }
    ).response_metadata?.usage;
    const usage =
      typeof um?.input_tokens === "number" &&
      typeof um?.output_tokens === "number"
        ? {
            inputTokens: um.input_tokens,
            outputTokens: um.output_tokens,
          }
        : typeof rm?.prompt_tokens === "number" &&
            typeof rm?.completion_tokens === "number"
          ? {
              inputTokens: rm.prompt_tokens,
              outputTokens: rm.completion_tokens,
            }
          : null;
    return {
      text: aiMessageContentToText(aiMessage.content),
      usage,
    };
  };
}

const VERDICTS: ReadonlySet<string> = new Set([
  "agrees",
  "disagrees",
  "undetermined",
]);

/** 三态宽解析（AJ3/裁定 11）：剥代码围栏 → JSON → 兜底正文词匹配——
 *  词兜底只服务「全文非 JSON」形态，任一候选 JSON 合法解析成功即跳过
 *  （防合法 JSON 的 reason 散文里 verdict 词误触发；final review fix 波）。
 *  返回 null = 完全解析不出（调用方落 undetermined，reason 用原文摘要）。 */
export function parseVisionVerdict(
  raw: string,
): { verdict: UitestVisionVerdict; reason: string } | null {
  const text = raw?.trim() ?? "";
  if (text === "") {
    return null;
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidates = [fenced?.[1], text].filter(
    (s): s is string => typeof s === "string",
  );
  let jsonParsed = false;
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      jsonParsed = true;
      if (typeof parsed === "object" && parsed !== null) {
        const { verdict, reason } = parsed as {
          verdict?: unknown;
          reason?: unknown;
        };
        if (typeof verdict === "string" && VERDICTS.has(verdict)) {
          return {
            verdict: verdict as UitestVisionVerdict,
            reason: typeof reason === "string" ? reason : "",
          };
        }
      }
    } catch {
      // 换下一候选
    }
  }
  if (jsonParsed) {
    // 全文（或围栏内）已是合法 JSON：词兜底只服务「全文非 JSON」形态
    return null;
  }
  // 兜底：正文里直接含 verdict 词（模型没按 JSON 回时的最低保障）
  const word = /\b(agrees|disagrees|undetermined)\b/.exec(text);
  return word ? { verdict: word[1] as UitestVisionVerdict, reason: "" } : null;
}

// —— AI 断言 judge 装配（批 4，AJ27，spec 2026-12-31-uitest-llm-judgment
// §5.4——runner 的 judge 端口宿主侧实现） ————————————————

/** 断言两态（pass/fail——core UitestAiJudgeResult 的 verdict） */
const ASSERT_VERDICTS: ReadonlySet<string> = new Set(["pass", "fail"]);

/** 断言判定系统提示（AJ27，C7：模型间机器文本，主进程硬编码中文；批 1
 *  invoke 契约无 system 槽位——judge 侧并入用户 prompt 前缀送出） */
export const ASSERT_SYSTEM_PROMPT = [
  "你是 UI 自动化测试的 AI 断言判定助手。你会收到当前页面截图与一条自然语言断言。",
  "请判断截图内容是否满足该断言。",
  '只输出一个 JSON 对象，不要解释、不要代码块围栏：{"verdict":"pass|fail","reason":"<一句话中文说明>"}',
  "- pass：截图内容满足断言",
  "- fail：不满足，reason 说明缺什么",
].join("\n");

/** 断言两态宽解析（AJ27）：照 parseVisionVerdict 的宽松解析纪律——
 *  剥代码围栏取候选 → 候选 JSON 逐个 parse → 两态校验；词兜底只服务
 *  「全文非 JSON」形态（任一候选 JSON 合法解析成功即跳过——jsonParsed
 *  早退纪律，防合法 JSON 的 reason 散文里 verdict 词误触发）。两态
 *  pass/fail；其他值 null。返回 null = 完全解析不出（裁定：调用方按
 *  解析失败抛错——runner AJ25 的异常重试兜底，不静默判 pass）。这是
 *  模型回复文本的解析器——ai 步的输入侧（args.prompt）在 runner 的
 *  prompt 守。 */
export function parseAssertVerdict(
  raw: string,
): { verdict: "pass" | "fail"; reason: string } | null {
  const text = raw?.trim() ?? "";
  if (text === "") {
    return null;
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidates = [fenced?.[1], text].filter(
    (s): s is string => typeof s === "string",
  );
  let jsonParsed = false;
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      jsonParsed = true;
      if (typeof parsed === "object" && parsed !== null) {
        const { verdict, reason } = parsed as {
          verdict?: unknown;
          reason?: unknown;
        };
        if (typeof verdict === "string" && ASSERT_VERDICTS.has(verdict)) {
          return {
            verdict: verdict as "pass" | "fail",
            reason: typeof reason === "string" ? reason : "",
          };
        }
      }
    } catch {
      // 换下一候选
    }
  }
  if (jsonParsed) {
    // 全文（或围栏内）已是合法 JSON：词兜底只服务「全文非 JSON」形态
    return null;
  }
  // 兜底：正文里直接含 verdict 词（模型没按 JSON 回时的最低保障）
  const word = /\b(pass|fail)\b/.exec(text);
  return word ? { verdict: word[1] as "pass" | "fail", reason: "" } : null;
}

/** E2E 注入缝的环境变量名（spec §10 择近——T4 路径 X 消费）：在场且
 *  为合法 JSON {verdict:"pass"|"fail",reason:string} 时假 judge 直回
 *  （优先于总闸——无模型的 E2E 环境也能测 pass 语义；闸关腿由 unset
 *  env + 闸关测，uitest-ipc.test 批 4 三态用例钉）。复核的同款缝在
 *  uitest-review.ts 的 TIANSHU_E2E_AI_REVIEW_RESPONSE / e2eReviewResponse
 *  （T4 路径 Y）——位置在模型解析之前、双闸之后 */
const E2E_AI_JUDGE_RESPONSE_ENV = "TIANSHU_E2E_AI_JUDGE_RESPONSE";

/** judge 装配的 prisma 替身面（批 4，AJ27——裁定 16）：模型解析面
 *  （UitestAiPrismaLike）+ 总闸 option delegate（OptionPrismaLike——
 *  该类型即 option delegate 的形状，option 键在本体显式声明）+ 监控面
 *  （LlmCallPrismaLike）——uitest-review 的 UitestReviewPrismaLike 同款
 *  形态；真实 PrismaClient 结构满足 */
export interface UitestJudgeDbLike
  extends UitestAiPrismaLike, LlmCallPrismaLike {
  option: OptionPrismaLike;
}

/** makeUitestJudge 的替身缝（裁定 16）：db 必经参数注入（本文件不
 *  import prisma-client 单例——见文件头 ⑤）。模型调用的替身走
 *  createChatModel 的工厂替身（测试经 langchain-model-factory 的 mock
 *  注入假 chatModel——原设计的 deps.invoke 键零消费者，批 4 审查删除：
 *  生产只传 { db }，测试只 mock 工厂） */
export interface UitestJudgeDeps {
  db: UitestJudgeDbLike;
}

/** E2E env 注入缝：TIANSHU_E2E_AI_JUDGE_RESPONSE 在场且为合法
 *  JSON（verdict 两态 + reason 字符串）→ 直回该假 judge（优先于
 *  总闸——不经模型不经总闸）；缺席/不合法 → null 走正常链 */
function e2eJudgeResponse(): UitestAiJudgeResult | null {
  const raw = process.env[E2E_AI_JUDGE_RESPONSE_ENV];
  if (raw === undefined || raw === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      ((parsed as { verdict?: unknown }).verdict === "pass" ||
        (parsed as { verdict?: unknown }).verdict === "fail") &&
      typeof (parsed as { reason?: unknown }).reason === "string"
    ) {
      return parsed as UitestAiJudgeResult;
    }
  } catch {
    // 不合法 → 当缺席走正常链
  }
  return null;
}

/**
 * AI 断言端口装配（AJ27，批 4）：replayCase / save_case 验证重放的
 * RunTestStepsOptions.judge 注入面——总闸读与模型解析都在本函数内部
 * （调用方不重复判）。三态：
 * - 总闸关（getAppOptionMap + parseUitestAiJudgmentValue，缺席=关）→
 *   恒 fail 指引 judge（固定文案——advisory 语义：ai 步 fail 指引、
 *   不拦截整次重放）；
 * - 总闸开 + resolveUitestAiModel(db, cfg?.ai?.assertModelId) ok →
 *   真 judge：invoke 包装（系统提示并入用户前缀送出——批 1 契约无
 *   system 槽位）+ parseAssertVerdict（null 抛错走 runner AJ25 重试
 *   ——重试 1 次后仍解析不出步 failed）+ 监控埋点（purpose "assert"，
 *   fire-and-forget 静默吞错）；
 * - unavailable → 恒 fail 指引 judge（reason=解析原因——显式指定不
 *   回退，裁定 2）。
 * E2E env 注入缝优先于以上全部（makeUitestJudge 内部第 0 步）。
 * judge 端口的自限超时契约见 core runner.ts 的 UitestAiJudge doc 注释
 * ——本装配缺省经 makeUitestVisionInvoke（30s AbortSignal）满足。
 */
export async function makeUitestJudge(
  userId: number,
  caseId: number,
  caseRow: { configJson: string | null },
  deps: UitestJudgeDeps,
): Promise<UitestAiJudge> {
  const db = deps.db;
  // 0. E2E 注入缝（spec §10 择近）：优先于总闸——不经模型不经总闸
  const injected = e2eJudgeResponse();
  if (injected !== null) {
    return async () => injected;
  }
  // 1. 总闸（AJ27）：关 → 恒 fail 指引 judge（固定文案）
  const options = await getAppOptionMap(db.option, [
    OPTION_NAMES.uitestAiJudgment,
  ]);
  if (
    !parseUitestAiJudgmentValue(options.get(OPTION_NAMES.uitestAiJudgment))
      .enabled
  ) {
    return async () => ({
      verdict: "fail",
      reason: "AI 断言总闸未开启：设置 → UI 测试 → AI 判定辅助",
    });
  }
  // 2. 模型解析（brief 逐字形态）：cfg 非法串在此不可达——两个调用方
  // 都先过 parseCaseConfig 的受控报错（replayCase 于 createRun 前、
  // save_case 验证重放于读侧 try 内），null/空串归 null=全缺省候选链
  const cfg = parseCaseConfig(caseRow.configJson);
  const resolution = await resolveUitestAiModel(db, cfg?.ai?.assertModelId);
  if (resolution.kind !== "ok") {
    return async () => ({
      verdict: "fail",
      reason: `AI 断言模型不可用：${resolution.reason}`,
    });
  }
  // 3. 真 judge：invoke 包装（真 makeUitestVisionInvoke——30s AbortSignal
  //    自限，UitestAiJudge 端口契约满足）+ 两态宽解析 + 监控埋点
  const invoke = makeUitestVisionInvoke(resolution.chatModel);
  return async ({ screenshot, prompt }) => {
    const startedAt = Date.now();
    const result = await invoke({
      images: [screenshot],
      prompt: `${ASSERT_SYSTEM_PROMPT}\n\n断言：${prompt}`,
    });
    const verdict = parseAssertVerdict(result.text);
    if (verdict === null) {
      // 裁定（批 4 计划期）：解析失败视同异常抛出——runner AJ25 的韧性
      // 兜底（重试 1 次后仍失败步 failed 带摘要）接住，不静默判 pass
      throw new Error(`AI 断言无法解析模型回复：${result.text.slice(0, 120)}`);
    }
    // 监控埋点（AJ6/C6）：fire-and-forget 静默吞错（recordLlmCall 内已
    // 吞）；tokens 缺席落 0 = 未知语义（只落 durationMs 的低光口径）
    void recordLlmCall(db, {
      userId,
      scene: "uitest",
      modelId: resolution.modelRowId,
      inputTokens: result.usage?.inputTokens ?? 0,
      outputTokens: result.usage?.outputTokens ?? 0,
      durationMs: Date.now() - startedAt,
      meta: JSON.stringify({ purpose: "assert", caseId }),
    });
    return verdict;
  };
}
