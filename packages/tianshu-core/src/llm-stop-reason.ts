/**
 * 模型输出的结束原因归一（输出长度上限「识别并明说」设计 §5.1）：四家适配器
 * 把「撞到输出长度上限」放在不同字段、取值也各不相同——OpenAI 兼容
 * finish_reason=length、Anthropic 协议 stop_reason=max_tokens、Ollama
 * done_reason=length、Gemini finishReason=MAX_TOKENS。三个袋子都看，命中
 * 任一条即为真。零运行时依赖：聊天回调追踪器（./agent-stop-reason）与工作流
 * LLM 节点（graph-executor/node-handlers/llm）共用。
 */
export interface StopReasonSource {
  /** ChatGeneration(ChatChunk).generationInfo——OpenAI 兼容与 Gemini 在回调里的落点 */
  generationInfo?: Record<string, unknown>;
  /** AIMessage.response_metadata——非流式返回消息与 Ollama 回调的落点 */
  responseMetadata?: Record<string, unknown>;
  /** AIMessage.additional_kwargs——Anthropic 协议的落点 */
  additionalKwargs?: Record<string, unknown>;
}

/** 这一轮模型输出是否撞到了输出长度上限 */
export function isOutputTruncated(source: StopReasonSource): boolean {
  const bags = [
    source.generationInfo,
    source.responseMetadata,
    source.additionalKwargs,
  ];
  return bags.some(
    (bag) =>
      bag?.finish_reason === "length" ||
      bag?.done_reason === "length" ||
      bag?.stop_reason === "max_tokens" ||
      bag?.finishReason === "MAX_TOKENS",
  );
}

/**
 * 回调 handleLLMEnd 载荷的第一代生成：generations[0] 是数组（里面才是那一
 * 代生成），防御性兼容不是数组的形状；generationInfo 与消息的两个袋子一起给
 */
export function firstGenerationSource(output: {
  generations: ReadonlyArray<unknown>;
}): StopReasonSource {
  const first = output.generations[0];
  const generation = (Array.isArray(first) ? first[0] : first) as {
    generationInfo?: Record<string, unknown>;
    message?: {
      response_metadata?: Record<string, unknown>;
      additional_kwargs?: Record<string, unknown>;
    };
  } | null;
  return {
    generationInfo: generation?.generationInfo,
    responseMetadata: generation?.message?.response_metadata,
    additionalKwargs: generation?.message?.additional_kwargs,
  };
}
