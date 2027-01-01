/** LangChain 协议适配唯一收口：全应用唯一模型构造入口（2026-10-15 单栈收敛）。
 * 各构造参数名以安装版本 d.ts 为准（@langchain/openai 1.6.2 /
 * @langchain/anthropic 1.5.12 / @langchain/google-genai 2.3.2 / @langchain/ollama 1.3.0）。
 * B4 批 Task 4（LangChain 透传 probe 实证）：ChatAnthropic 构造**无需**
 * 任何新选项——cache_control 断点经 content block 逐字透传进 API payload
 * （system 块数组 / messages 内容块均验证；additional_kwargs 与工具级
 * cache_control 不透传），装配辅助 anthropicCacheControl 见文件尾。 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { SystemMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import {
  anthropicSystemBreakpoint,
  splitAnthropicSampling,
} from "@tianshu/core";
import Log from "../../../commons/Log";
import {
  parseExtraHeaders,
  type ProviderRuntimeInfo,
} from "../provider/provider-runtime";

/**
 * 采样/限额参数（T3-3 R1：topP/maxTokens 静默失效修复）。
 * 四家构造字段名以本地安装版 d.ts 为准核对：
 * - openai（base.d.ts L173/L186）与 anthropic（chat_models L120/L122）：
 *   topP / maxTokens
 * - gemini（chat_models L73/L60）：topP / maxOutputTokens
 * - ollama（chat_models L393/L391）：topP / numPredict
 * undefined 字段全部省略保持各 SDK 默认值（沿用既有 temperature 省略模式）。
 */
export interface ModelCallOptions {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

/** undefined/null 字段省略的对象压缩（保字段序稳定便于断言） */
function definedFields(
  entries: Array<[string, number | undefined]>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of entries) {
    // null 一并滤（终审 T9d）：现役调用链均经 repo `?? undefined` 消毒
    // DB 可空列，此处防未来新调用点直传裸值——topP: null 注入构造
    // 三家不容忍 null
    if (value !== undefined && value !== null) {
      out[key] = value;
    }
  }
  return out;
}

/** 已提示过「采样参数被忽略」的模型 id（每个模型 id 每进程只提示一次） */
const droppedSamplingWarned = new Set<string>();
// 日志门面两端不同名（无头端 twin 是 Nest Logger 实例，经 logger.warn 调用）：
// 这里取同名绑定，让下面的提示助手与 twin 逐行同形（check:drift 的 twin 对）
const logger = Log;

/**
 * 仅自适应思考的 Claude 丢了采样参数时提示一次（SP3 可观察）：设置里的温度 /
 * topP 对这类模型不生效，至少在主进程日志里查得到。
 */
function warnDroppedSampling(modelId: string, dropped: string[]): void {
  if (dropped.length === 0 || droppedSamplingWarned.has(modelId)) {
    return;
  }
  droppedSamplingWarned.add(modelId);
  logger.warn(
    `模型 ${modelId} 仅支持自适应思考，已忽略采样参数：${dropped.join("、")}（@langchain/anthropic 对这类模型不接受非默认采样参数，设置里的采样参数对它不生效）`,
  );
}

/**
 * 按协议类型构造 LangChain ChatModel（构造不发网络请求）。
 * 第三参为采样/限额选项，各家分派到正确构造字段名。
 */
export function createChatModel(
  provider: ProviderRuntimeInfo,
  modelId: string,
  options?: ModelCallOptions,
): BaseChatModel {
  const headers = parseExtraHeaders(provider.extraHeaders);
  const { temperature, topP, maxTokens } = options ?? {};
  const sampled = definedFields([
    ["temperature", temperature],
    ["topP", topP],
  ]);
  const capped = definedFields([["maxTokens", maxTokens]]);
  switch (provider.type) {
    case "anthropic": {
      // 仅自适应思考的 Claude 不接受采样参数（SP）：构造前先摘掉，
      // maxTokens 不在采样参数之列、照传
      const sampling = splitAnthropicSampling(modelId, sampled);
      warnDroppedSampling(modelId, sampling.dropped);
      return new ChatAnthropic({
        anthropicApiUrl: provider.baseUrl,
        apiKey: provider.apiKey ?? "",
        model: modelId,
        clientOptions: { defaultHeaders: headers },
        ...sampling.kept,
        ...capped,
      });
    }
    case "gemini":
      return new ChatGoogleGenerativeAI({
        apiKey: provider.apiKey ?? "",
        model: modelId,
        customHeaders: headers,
        ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
        ...sampled,
        // gemini 限额字段名为 maxOutputTokens（chat_models.d.ts L60）
        ...definedFields([["maxOutputTokens", maxTokens]]),
      });
    case "ollama":
      return new ChatOllama({
        baseUrl: provider.baseUrl,
        model: modelId,
        headers,
        ...sampled,
        // ollama 限额字段名为 numPredict（chat_models.d.ts L391）
        ...definedFields([["numPredict", maxTokens]]),
      });
    case "openai-compatible":
    default:
      // comfyui 显式拒绝（批5 §6 项 6）：ComfyUI 无对话能力（图像生成走
      // graph imageGen 节点直取 provider），此前落本 default 分支 = 类型
      // 系统与运行时行为不一致——误用即刻抛错（连通测试/测速在
      // connectivity 层已先行 comfyui 分流，不达此处）
      if (provider.type === "comfyui") {
        throw Object.assign(
          new Error(
            "ComfyUI 服务商无对话能力（图像生成走图编排 imageGen 节点）",
          ),
          { code: "COMFYUI_NOT_CHAT" },
        );
      }
      return new ChatOpenAI({
        configuration: {
          baseURL: provider.baseUrl,
          apiKey: provider.apiKey,
          defaultHeaders: headers,
        },
        model: modelId,
        ...sampled,
        ...capped,
      });
  }
}

/**
 * Anthropic cache_control system 断点装配辅助（B4 批 Task 4）：模型为
 * anthropic 族（本工厂仅 provider.type==="anthropic" 产出 ChatAnthropic
 * ——instanceof 判定即严格 type 门控的工厂侧镜像）时把 system 字符串
 * 包装为单文本块 SystemMessage 标 ephemeral（覆盖 tools+system 前缀，
 * 文本逐字节保真）；其余族原字符串透传（请求体零 cache_control 污染，
 * Review Focus 4）。装配实现单源 @tianshu/core cache-breakpoint（双面
 * ——run-chat-stream/graph-executor 同源），本辅助为 desktop 直接
 * model.invoke 型调用点的同名入口。缺席/空串 system 原样返回。
 */
export function anthropicCacheControl(
  model: BaseChatModel,
  system: string | undefined,
): string | SystemMessage | undefined {
  if (!system) {
    return system;
  }
  return model instanceof ChatAnthropic
    ? anthropicSystemBreakpoint(system)
    : system;
}
