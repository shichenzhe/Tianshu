/**
 * 上游错误码——词表单源 @tianshu/protocol CHAT_UPSTREAM_ERROR_CODES
 * （2026-12-02 收敛，此前本文件手写 union；渲染层按 chat:errors.<code>
 * 映射 i18n 文案，守护测试双向校验覆盖）
 */
import type { ChatUpstreamErrorCode } from "@tianshu/protocol";
import { isContextOverflowMessage } from "./context-overflow";

export type ChatErrorCode = ChatUpstreamErrorCode;

/**
 * 按 HTTP 状态码分类，其余按 message 关键字兜底。
 * 状态码双形状：statusCode（repo 层 listRemoteModels 自抛的 HTTP 错误）与
 * status（@langchain/openai / @langchain/anthropic 透传的 provider SDK
 * APIError——openai 与 @anthropic-ai/sdk 的 core/error.d.ts 均 readonly
 * status；google-genai 底层 GoogleGenerativeAIFetchError 亦为 status）
 *
 * 上下文溢出（CH14）分两段判：
 * - HTTP 413 并入状态码组、紧随 429 之后——不看文案直接算溢出：请求体
 *   超过厂商的字节上限时各家报文不一，按状态码最稳；限流 429 先一步
 *   判掉，不会落到这里；
 * - 溢出**文案**（prompt is too long / exceeds the context window 等，
 *   模式表见 ./context-overflow.ts）排在 image / timeout / network 之后：
 *   那三条是既有的瞬时态口径，新增的溢出兜底不抢在它们前面改掉既有
 *   分类。文案判定内部先排除限流类——pi 的排除表针对的是非 429 状态却
 *   带限流文案的情形（Bedrock 把限流格式化成 400 的「Throttling error:
 *   Too many tokens」），这类文案不算溢出，落到 UNKNOWN
 */
export function classifyError(error: unknown): ChatErrorCode {
  const httpError = error as { statusCode?: number; status?: number } | null;
  const statusCode = httpError?.statusCode ?? httpError?.status;
  if (statusCode === 401 || statusCode === 403) {
    return "AUTH_FAILED";
  }
  if (statusCode === 404) {
    return "MODEL_NOT_FOUND";
  }
  if (statusCode === 429) {
    return "RATE_LIMITED";
  }
  if (statusCode === 413) {
    return "CONTEXT_OVERFLOW";
  }
  // 兼容 Error 实例与普通对象（带 message 字段的 provider 错误形状）
  const message = String(
    (error as { message?: unknown } | null)?.message ?? error,
  ).toLowerCase();
  // 非视觉模型收到 image part：OpenAI 兼容端点（vLLM 等）普遍 400 拒绝
  if (statusCode === 400 && /image|vision|multimodal/.test(message)) {
    return "IMAGE_UNSUPPORTED";
  }
  if (message.includes("timed out") || message.includes("timeout")) {
    return "TIMEOUT";
  }
  if (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("econnrefused")
  ) {
    return "NETWORK";
  }
  if (isContextOverflowMessage(message)) {
    return "CONTEXT_OVERFLOW";
  }
  return "UNKNOWN";
}
