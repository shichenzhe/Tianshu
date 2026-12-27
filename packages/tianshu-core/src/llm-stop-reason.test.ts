/**
 * 结束原因归一（设计 §8.1）：§2.2 两张表里的八个位置逐个为真；正常结束的
 * 取值与字段缺失为假
 */
import { describe, expect, it } from "vitest";
import { firstGenerationSource, isOutputTruncated } from "./llm-stop-reason";

describe("isOutputTruncated（设计 §2.2 两张表）", () => {
  it("① 非流式返回消息的 response_metadata：四家各一个字段名与取值", () => {
    expect(
      isOutputTruncated({ responseMetadata: { finish_reason: "length" } }),
    ).toBe(true); // OpenAI 兼容
    expect(
      isOutputTruncated({ responseMetadata: { stop_reason: "max_tokens" } }),
    ).toBe(true); // Anthropic 协议
    expect(
      isOutputTruncated({ responseMetadata: { done_reason: "length" } }),
    ).toBe(true); // Ollama
    expect(
      isOutputTruncated({ responseMetadata: { finishReason: "MAX_TOKENS" } }),
    ).toBe(true); // Gemini
  });

  it("② 回调载荷的另外几个位置：generationInfo 与 additional_kwargs", () => {
    expect(
      isOutputTruncated({ generationInfo: { finish_reason: "length" } }),
    ).toBe(true); // OpenAI 兼容（回调里只在这里）
    expect(
      isOutputTruncated({ generationInfo: { finishReason: "MAX_TOKENS" } }),
    ).toBe(true); // Gemini
    expect(
      isOutputTruncated({ additionalKwargs: { stop_reason: "max_tokens" } }),
    ).toBe(true); // Anthropic 协议
  });

  it("③ 正常结束的取值与字段缺失都是假", () => {
    expect(
      isOutputTruncated({ responseMetadata: { finish_reason: "stop" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { finish_reason: "tool_calls" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ additionalKwargs: { stop_reason: "end_turn" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { done_reason: "stop" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { finishReason: "STOP" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { model_provider: "openai" } }),
    ).toBe(false);
    expect(isOutputTruncated({})).toBe(false);
  });

  it("④ 三个袋子里有信号也有噪音：任一命中即为真，噪音不干扰", () => {
    expect(
      isOutputTruncated({
        generationInfo: { prompt: 0 },
        responseMetadata: { finish_reason: "length" },
        additionalKwargs: {},
      }),
    ).toBe(true);
    expect(
      isOutputTruncated({
        generationInfo: { prompt: 0 },
        responseMetadata: { model_provider: "openai" },
        additionalKwargs: {},
      }),
    ).toBe(false);
  });
});

describe("firstGenerationSource（回调 handleLLMEnd 的载荷）", () => {
  it("① generations[0] 是数组：再取一层，generationInfo 与消息的两个袋子一起给", () => {
    const source = firstGenerationSource({
      generations: [
        [
          {
            generationInfo: { finish_reason: "length" },
            message: {
              response_metadata: { model_provider: "openai" },
              additional_kwargs: {},
            },
          },
        ],
      ],
    });
    expect(source).toEqual({
      generationInfo: { finish_reason: "length" },
      responseMetadata: { model_provider: "openai" },
      additionalKwargs: {},
    });
    expect(isOutputTruncated(source)).toBe(true);
  });

  it("② generations[0] 不是数组（防御形状）与空载荷", () => {
    expect(
      isOutputTruncated(
        firstGenerationSource({
          generations: [{ generationInfo: { finishReason: "MAX_TOKENS" } }],
        }),
      ),
    ).toBe(true);
    expect(firstGenerationSource({ generations: [] })).toEqual({
      generationInfo: undefined,
      responseMetadata: undefined,
      additionalKwargs: undefined,
    });
    expect(isOutputTruncated(firstGenerationSource({ generations: [] }))).toBe(
      false,
    );
  });
});
