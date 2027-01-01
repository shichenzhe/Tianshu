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
 * 替身注入缝（AJ8/裁定 16）：prismaLike 与 chatModel 都走参数注入——单测/E2E
 * 不真调网络。
 */
import { HumanMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

import { aiMessageContentToText } from "../chat/ai-content";
import { createChatModel } from "../orchestration/langchain-model-factory";
import {
  openProviderSecrets,
  type ProviderRuntimeInfo,
} from "../provider/provider-runtime";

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
