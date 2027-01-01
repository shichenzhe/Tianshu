// src-react/domains/ai/provider/lib/model-summary.ts
/** 模型参数摘要（spec §3.1）：仅显示非默认项——128K/64K 不显示（64K 与
 *  ModelDialog 新建预填同源；上下文窗口新建留空、128K 是生效链的兜底值，
 *  没设与 128K 同样不出摘要段——清欠批 4 补充修复 CW1）；value 格式化，
 *  label 由渲染端 i18n 拼。
 *  没设输出上限的 LLM 模型显示『输出上限未设置』（输出长度上限设计 §5.8）；
 *  非 LLM 类型没有输出上限的概念 */
import type { ModelRecord, ModelType } from "../../api/model.api";

const DEFAULT_CONTEXT_WINDOW = 131072;
const DEFAULT_MAX_TOKENS = 65536;

export type ModelSummarySegment =
  | { key: "context"; value: string }
  | { key: "output"; value: string }
  | { key: "outputUnset"; value: string }
  | { key: "temperature"; value: string }
  | { key: "topP"; value: string };

/** 1024 进制 K/M 缩写（32768 → "32K"；非整千保留有效位） */
function formatTokens(n: number): string {
  if (n >= 1048576 && n % 1048576 === 0) {
    return `${n / 1048576}M`;
  }
  if (n >= 1024 && n % 1024 === 0) {
    return `${n / 1024}K`;
  }
  return String(n);
}

export function buildModelSummary(
  model: Pick<
    ModelRecord,
    "temperature" | "topP" | "maxTokens" | "contextWindow"
  > & { type?: ModelType },
): ModelSummarySegment[] {
  const segments: ModelSummarySegment[] = [];
  if (
    model.contextWindow !== undefined &&
    model.contextWindow !== DEFAULT_CONTEXT_WINDOW
  ) {
    segments.push({ key: "context", value: formatTokens(model.contextWindow) });
  }
  if (model.type === "llm" && model.maxTokens === undefined) {
    segments.push({ key: "outputUnset", value: "" });
  } else if (
    model.maxTokens !== undefined &&
    model.maxTokens !== DEFAULT_MAX_TOKENS
  ) {
    segments.push({ key: "output", value: formatTokens(model.maxTokens) });
  }
  if (model.temperature !== undefined) {
    segments.push({ key: "temperature", value: String(model.temperature) });
  }
  if (model.topP !== undefined) {
    segments.push({ key: "topP", value: String(model.topP) });
  }
  return segments;
}
