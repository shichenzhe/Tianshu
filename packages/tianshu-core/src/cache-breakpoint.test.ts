/**
 * B4 批 Task 4：Anthropic cache_control 断点装配纯函数（system 尾块 +
 * conversation 最后 user turn + family 门控）单测。
 *
 * 断点形态（LangChain 透传 probe 结论，@langchain/anthropic 1.5.12）：
 * content block 上的 cache_control 字段逐字透传进 API payload
 * （system 块数组 / messages 内容块均验证；additional_kwargs.cache_control
 * 与工具级 cache_control 不透传——故 tools+system 合并断点落在 system
 * 尾块，权威口径 spec 已裁定）。
 */
import { describe, expect, it } from "vitest";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { BaseMessage } from "@langchain/core/messages";
import {
  anthropicSystemBreakpoint,
  annotateLastUserTurn,
  isAnthropicFamily,
} from "./cache-breakpoint";

describe("anthropicSystemBreakpoint（system 尾块断点，覆盖 tools+system）", () => {
  it("返回 SystemMessage，content 为单文本块且携带 ephemeral cache_control", () => {
    const msg = anthropicSystemBreakpoint("稳定前缀字节");
    expect(msg).toBeInstanceOf(SystemMessage);
    expect(msg.content).toEqual([
      {
        type: "text",
        text: "稳定前缀字节",
        cache_control: { type: "ephemeral" },
      },
    ]);
  });

  it("system 文本逐字节保真（T3 system 恒定前提：装配不得改写文本）", () => {
    const system =
      "身份段\n\n规则段\n【技能】a、b\n\n【此前对话摘要】\n摘要正文";
    const msg = anthropicSystemBreakpoint(system);
    const blocks = msg.content as Array<{ type: string; text: string }>;
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe(system);
  });

  it("多字节中文/换行/空格逐字符一致", () => {
    const system = "中文 🌟 tab\t制表\n尾随空格 ";
    const blocks = anthropicSystemBreakpoint(system).content as Array<{
      text: string;
    }>;
    expect(blocks[0].text).toBe(system);
  });
});

describe("annotateLastUserTurn（conversation 最后 user turn 断点）", () => {
  it("字符串 content：转单文本块并携带 cache_control，文本逐字节保真", () => {
    const messages: BaseMessage[] = [
      new SystemMessage("sys"),
      new HumanMessage("旧问"),
      new HumanMessage("新问"),
    ];
    const next = annotateLastUserTurn(messages);
    // 新数组新消息对象：非目标消息保留原引用
    expect(next).not.toBe(messages);
    expect(next[0]).toBe(messages[0]);
    expect(next[1]).toBe(messages[1]);
    expect(next[2]).not.toBe(messages[2]);
    expect(next[2].content).toEqual([
      {
        type: "text",
        text: "新问",
        cache_control: { type: "ephemeral" },
      },
    ]);
  });

  it("块数组 content：最后文本块被标（其余块与图片 part 原样）", () => {
    const imagePart = {
      type: "image_url" as const,
      image_url: { url: "data:image/png;base64,AAA" },
    };
    const original = new HumanMessage({
      content: [
        imagePart,
        { type: "text", text: "前置文字" },
        { type: "text", text: "末段文字" },
      ] as never,
    });
    const next = annotateLastUserTurn([original]);
    const content = next[0].content as Array<Record<string, unknown>>;
    expect(content).toHaveLength(3);
    // 原数组元素引用保留（仅目标文本块替换新对象）
    expect(content[0]).toBe((original.content as Array<unknown>)[0]);
    expect(content[0]).toEqual(imagePart);
    expect(content[1]).toEqual({ type: "text", text: "前置文字" });
    expect(content[2]).toEqual({
      type: "text",
      text: "末段文字",
      cache_control: { type: "ephemeral" },
    });
  });

  it("纯图片最后 user turn（无文本块）：不标记（image_url 转换层丢透传字段，防误标）", () => {
    const content = [
      { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
    ];
    const messages: BaseMessage[] = [
      new HumanMessage({ content: content as never }),
    ];
    const next = annotateLastUserTurn(messages);
    expect(next).toBe(messages); // 无可标目标 → 原数组原样返回
    expect(next[0].content).toEqual(content);
  });

  it("末尾非 user 消息（assistant/tool 回喂）：向前找最近 user 标注", () => {
    const messages: BaseMessage[] = [
      new HumanMessage("真问"),
      new HumanMessage("最后的问"),
    ];
    const next = annotateLastUserTurn(messages);
    expect((next[1].content as Array<{ text: string }>)[0].text).toBe(
      "最后的问",
    );
  });

  it("无 user 消息：原数组原样返回", () => {
    const messages: BaseMessage[] = [new SystemMessage("sys")];
    expect(annotateLastUserTurn(messages)).toBe(messages);
  });

  it("空数组：原样返回", () => {
    expect(annotateLastUserTurn([])).toEqual([]);
  });
});

describe("isAnthropicFamily（引擎侧二次门控，探针实证 _llmType 口径）", () => {
  it("ChatAnthropic 形状（_llmType='anthropic'）判真", () => {
    const fake = { _llmType: () => "anthropic" };
    expect(isAnthropicFamily(fake as never)).toBe(true);
  });

  it("openai/未知族判假；缺 _llmType 或抛错判假", () => {
    expect(isAnthropicFamily({ _llmType: () => "openai" } as never)).toBe(
      false,
    );
    expect(isAnthropicFamily({} as never)).toBe(false);
    expect(
      isAnthropicFamily({
        _llmType: () => {
          throw new Error("boom");
        },
      } as never),
    ).toBe(false);
  });
});
