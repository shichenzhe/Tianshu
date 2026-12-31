/**
 * 上下文溢出识别（会话压缩加固设计 §7 CH14）：请求超出模型的上下文窗口
 * （或厂商的请求字节上限）时，各家上游的报文长得都不一样——这里按文案认
 * 出来，供 classifyError（./error-classify.ts）归到 CONTEXT_OVERFLOW；另给
 * 首步溢出的自动恢复（CH15）一个纯判据。零运行时依赖（只引协议包类型）。
 *
 * 两张模式表逐条原样取自 pi（packages/ai/src/utils/overflow.ts）：溢出表
 * 28 条按厂商排列（连行尾的厂商注释一起搬），非溢出表 3 条。**先排除
 * 限流类**再匹配溢出表：溢出表末尾的泛化兜底（too many tokens 等）会被
 * 限流类报文误吃——Bedrock 把限流格式化成「ThrottlingException: Too many
 * tokens, please wait before trying again.」，不先排除就会把限流当成溢出、
 * 触发一次注定无效的压缩重跑。pi 按 provider 门控的 Cerebras「无 body」
 * 模式不取（这里没有 provider 上下文可门控；HTTP 413 由 classifyError 按
 * 状态码直接判）。pi 表之后另有一条本仓追加的模式（见 REPO_OVERFLOW_PATTERNS）。
 */
import type { MessageBlock } from "@tianshu/protocol";

const OVERFLOW_PATTERNS = [
  /prompt (?:is )?too long/i, // Anthropic and z.ai token overflow
  /prompt exceeds max length/i, // z.ai CN endpoint token overflow
  /(?<![a-z0-9_])request_too_large(?![a-z0-9_])/i, // Anthropic request byte-size error code, not a longer identifier
  /decoded body exceeds \d+ bytes/i, // OpenCode Go request byte-size limit, sent as HTTP 400
  /input is too long for requested model/i, // Amazon Bedrock
  /exceeds the context window/i, // OpenAI (Completions & Responses API)
  /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i, // OpenAI-compatible proxies (LiteLLM)
  /context window exceeded/i, // LiteLLM pre-call check (ContextWindowExceededError)
  /input token count.*exceeds the maximum/i, // Google (Gemini)
  /maximum prompt length is \d+/i, // xAI (Grok)
  /reduce the length of the messages/i, // Groq
  /maximum context length is \d+ tokens/i, // OpenRouter (most backends)
  /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i, // OpenRouter/Poolside
  /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i, // Together AI
  /exceeds the limit of \d+/i, // GitHub Copilot
  /exceeds the available context size/i, // llama.cpp server
  /greater than the context length/i, // LM Studio
  /context window exceeds limit/i, // MiniMax
  /exceeded model token limit/i, // Kimi For Coding
  /too large for model with \d+ maximum context length/i, // Mistral
  /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i, // DS4 server
  /model_context_window_exceeded/i, // z.ai non-standard finish_reason surfaced as error text
  /prompt too long; exceeded (?:max )?context length/i, // Ollama explicit overflow error
  /range of input length should be/i, // DashScope / Qwen Token Plan
  /context[_ ]length[_ ]exceeded/i, // Generic fallback
  /too many tokens/i, // Generic fallback
  /token limit exceeded/i, // Generic fallback
  // HTTP 413 means request-size overflow regardless of provider or body text.
  // Match raw SDK errors and formatProviderError's prefix, not a status mentioned in the body.
  /^(?:[\w -]+ API error \(413\):|413(?:\s|:|$))/i,
];

const NON_OVERFLOW_PATTERNS = [
  /^(Throttling error|Service unavailable):/i, // AWS Bedrock non-overflow errors (human-readable prefixes from formatBedrockError)
  /rate limit/i, // Generic rate limiting
  /too many requests/i, // Generic HTTP 429 style
];

/**
 * 本仓追加的溢出模式（pi 两张表之后、不是 pi 的）：Anthropic 与 DashScope /
 * 通义在「输入 + max_tokens 合计超过窗口」时报「input length and `max_tokens`
 * exceed context limit: …」，pi 的 28 条没收录、原先落 UNKNOWN。只认这一句——
 * 输出上限自身的报错（max_tokens: N > M, which is the maximum allowed number of
 * output tokens）不含它，仍不算溢出
 */
const REPO_OVERFLOW_PATTERNS = [/exceed context limit/i];

/**
 * 文案是否表示上下文溢出：先查非溢出表（任一命中即 false——限流类不算
 * 溢出），再查溢出表（任一命中即 true）。每条模式自带 i 标志，调用方传
 * 原样或小写化的文案结果相同
 */
export function isContextOverflowMessage(message: string): boolean {
  if (NON_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))) {
    return false;
  }
  return (
    OVERFLOW_PATTERNS.some((pattern) => pattern.test(message)) ||
    REPO_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))
  );
}

/** 算「可见产出」的块：正文 / 思考 / 工具调用（usage 只是计量，其余块型
 *  是用户消息侧的输入块与成员产出的留痕） */
function isVisibleBlock(block: MessageBlock): boolean {
  return (
    block.type === "text" ||
    block.type === "thinking" ||
    block.type === "tool_call"
  );
}

/** 本回合有没有可见产出：text / thinking / tool_call 块任一在场即真；
 *  usage 块不算 */
export function hasVisibleBlocks(blocks: readonly MessageBlock[]): boolean {
  return blocks.some(isVisibleBlock);
}

/**
 * 首步溢出判据（CH15）：未中止 + 错误码 CONTEXT_OVERFLOW + 零可见块——
 * 三条同时成立，调用方才走「压缩后重跑一次」的自动恢复。零可见块 = 模型
 * 在第一步就被拒，一个字没出、也没调过工具；已经产出内容或调过工具的
 * 回合重跑会重复动作，不自动恢复（照常落错误行、报带建议的
 * CONTEXT_OVERFLOW）。两端回合编排器在回合结局落定时调用
 */
export function isFirstStepOverflow(
  result: { errorCode?: string; blocks: readonly MessageBlock[] },
  aborted: boolean,
): boolean {
  return (
    !aborted &&
    result.errorCode === "CONTEXT_OVERFLOW" &&
    !hasVisibleBlocks(result.blocks)
  );
}
