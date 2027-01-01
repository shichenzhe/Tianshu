/**
 * LangChain 协议适配唯一收口（自 mirror
 * electron/domains/ai/orchestration/langchain-model-factory.ts 移植 +
 * provider-runtime.ts 的 ProviderRuntimeInfo/parseExtraHeaders 并入）：
 * 服务端全部模型构造入口。各构造参数名以安装版本 d.ts 为准
 * （@langchain/openai 1.6.2 / @langchain/anthropic 1.5.12 /
 * @langchain/google-genai 2.3.2 / @langchain/ollama 1.3.0）。
 * B2 批 Task 6（B4 批间发现补装）：mirror 同构接入 anthropicCacheControl
 * 装配辅助——cache_control 断点经 content block 逐字透传进 API payload
 * （ChatAnthropic 构造无需任何新选项），装配实现单源 @tianshu/core
 * cache-breakpoint。
 */
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { SystemMessage } from '@langchain/core/messages';
import { ChatOpenAI } from '@langchain/openai';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatOllama } from '@langchain/ollama';
import { Logger } from '@nestjs/common';
import {
  anthropicSystemBreakpoint,
  splitAnthropicSampling,
} from '@tianshu/core';

/** Provider 协议类型与运行时信息（chat/provider 模块共用） */
export type ProviderType =
  'openai-compatible' | 'anthropic' | 'gemini' | 'ollama';

export interface ProviderRuntimeInfo {
  type: string;
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: string | null;
}

/** 解析 provider.extraHeaders JSON（畸形返回空对象） */
export function parseExtraHeaders(
  json?: string | null,
): Record<string, string> {
  if (!json) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * 采样/限额参数（T3-3 R1：topP/maxTokens 静默失效修复）。
 * 四家构造字段名以本地安装版 d.ts 为准核对：
 * - openai（base.d.ts）与 anthropic（chat_models）：topP / maxTokens
 * - gemini（chat_models）：topP / maxOutputTokens
 * - ollama（chat_models）：topP / numPredict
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
    // null 一并滤（DB 可空列消毒），防未来新调用点直传裸值——topP: null
    // 注入构造三家不容忍
    if (value !== undefined && value !== null) {
      out[key] = value;
    }
  }
  return out;
}

/** 已提示过「采样参数被忽略」的模型 id（每个模型 id 每进程只提示一次） */
const droppedSamplingWarned = new Set<string>();
const logger = new Logger('model-factory');

/**
 * 仅自适应思考的 Claude 丢了采样参数时提示一次（SP3 可观察）：设置里的温度 /
 * topP 对这类模型不生效，至少在服务端日志里查得到。
 */
function warnDroppedSampling(modelId: string, dropped: string[]): void {
  if (dropped.length === 0 || droppedSamplingWarned.has(modelId)) {
    return;
  }
  droppedSamplingWarned.add(modelId);
  logger.warn(
    `模型 ${modelId} 仅支持自适应思考，已忽略采样参数：${dropped.join('、')}（@langchain/anthropic 对这类模型不接受非默认采样参数，设置里的采样参数对它不生效）`,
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
    ['temperature', temperature],
    ['topP', topP],
  ]);
  const capped = definedFields([['maxTokens', maxTokens]]);
  switch (provider.type) {
    case 'anthropic': {
      // 仅自适应思考的 Claude 不接受采样参数（SP）：构造前先摘掉，
      // maxTokens 不在采样参数之列、照传
      const sampling = splitAnthropicSampling(modelId, sampled);
      warnDroppedSampling(modelId, sampling.dropped);
      return new ChatAnthropic({
        anthropicApiUrl: provider.baseUrl,
        apiKey: provider.apiKey ?? '',
        model: modelId,
        clientOptions: { defaultHeaders: headers },
        ...sampling.kept,
        ...capped,
      });
    }
    case 'gemini':
      return new ChatGoogleGenerativeAI({
        apiKey: provider.apiKey ?? '',
        model: modelId,
        customHeaders: headers,
        ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
        ...sampled,
        // gemini 限额字段名为 maxOutputTokens
        ...definedFields([['maxOutputTokens', maxTokens]]),
      });
    case 'ollama':
      return new ChatOllama({
        baseUrl: provider.baseUrl,
        model: modelId,
        headers,
        ...sampled,
        // ollama 限额字段名为 numPredict
        ...definedFields([['numPredict', maxTokens]]),
      });
    case 'openai-compatible':
    default:
      // comfyui 显式拒绝（批5 §6 项 6，mirror 同款）：ComfyUI 无对话
      // 能力，不落 openai default 分支（类型系统与运行时行为一致化）
      if (provider.type === 'comfyui') {
        throw Object.assign(
          new Error(
            'ComfyUI 服务商无对话能力（图像生成走图编排 imageGen 节点）',
          ),
          { code: 'COMFYUI_NOT_CHAT' },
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
 * Anthropic cache_control system 断点装配辅助（B4 批 Task 4 mirror 补装，
 * B2 批 Task 6）：模型为 anthropic 族（本工厂仅 provider.type==="anthropic"
 * 产出 ChatAnthropic——instanceof 判定即严格 type 门控的工厂侧镜像，
 * openai-compatible 网关跑 claude 不标）时把 system 字符串包装为单文本块
 * SystemMessage 标 ephemeral（覆盖 tools+system 前缀，文本逐字节保真）；
 * 其余族原字符串透传（请求体零 cache_control 污染，Review Focus 4）。
 * 装配实现单源 @tianshu/core cache-breakpoint（双面——run-chat-stream/
 * graph-executor 同源），本辅助为 server 直接 model.invoke 型调用点的
 * 同名入口。缺席/空串 system 原样返回。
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
