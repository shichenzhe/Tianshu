// 输出截断标记的读取与提示方案（输出长度上限设计 §5.4）：纯函数；末尾一段钉
// 提示文案的五个键在两份语言包里都在、意思对得上（先例 graph-run-trace-view.test.tsx）
import { describe, expect, it } from "vitest";
import {
  planTruncatedNotice,
  truncatedMarkOf,
  truncatedMarkOfJson,
  truncatedNoticeLink,
} from "@/domains/ai/chat/lib/truncated-notice";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";

describe("truncatedMarkOf / truncatedMarkOfJson", () => {
  it("取第一块带 truncated 的文本 / 思考 / 工具调用块；outputLimit 有值才带键", () => {
    expect(
      truncatedMarkOf([
        { type: "text", text: "a" },
        { type: "thinking", text: "b", truncated: true },
        { type: "text", text: "c", truncated: true, outputLimit: 4096 },
      ]),
    ).toStrictEqual({});
    expect(
      truncatedMarkOf([
        { type: "text", text: "c", truncated: true, outputLimit: 4096 },
      ]),
    ).toStrictEqual({ outputLimit: 4096 });
  });

  it("只有工具调用块带标记也能读到", () => {
    expect(
      truncatedMarkOf([
        {
          type: "tool_call",
          toolCallId: "c1",
          toolName: "x",
          args: {},
          state: "error",
          truncated: true,
          outputLimit: 4096,
        },
      ]),
    ).toEqual({ outputLimit: 4096 });
  });

  it("没有标记（含 truncated: false）→ undefined；JSON 解析失败也 → undefined", () => {
    expect(
      truncatedMarkOf([
        { type: "text", text: "a" },
        { type: "usage", input: 1, output: 2 },
      ]),
    ).toBeUndefined();
    expect(
      truncatedMarkOf([{ type: "text", text: "a", truncated: false }]),
    ).toBeUndefined();
    expect(truncatedMarkOfJson("!!!非 JSON!!!")).toBeUndefined();
    expect(
      truncatedMarkOfJson(
        JSON.stringify([{ type: "text", text: "a", truncated: true }]),
      ),
    ).toStrictEqual({});
  });
});

describe("planTruncatedNotice（设计 §5.4「链接去哪，在显示时判断」）", () => {
  const base = {
    remote: false,
    modelMaxTokens: undefined,
    assistantMaxTokens: undefined,
  };

  it("① 没上限 → unlimited + setup；远程主机 → unlimited + none（Review Focus 1）", () => {
    expect(planTruncatedNotice({ ...base, outputLimit: undefined })).toEqual({
      text: "unlimited",
      link: "setup",
      fromAssistant: false,
    });
    expect(
      planTruncatedNotice({ ...base, remote: true, outputLimit: undefined }),
    ).toEqual({ text: "unlimited", link: "none", fromAssistant: false });
  });

  it("② 助手没设上限时等于模型的上限 → limited + adjust；模型与助手都等于 → 归助手：limited + none + fromAssistant（合并时助手层盖过模型层，改模型设置不生效）", () => {
    expect(
      planTruncatedNotice({ ...base, outputLimit: 4096, modelMaxTokens: 4096 }),
    ).toEqual({ text: "limited", link: "adjust", fromAssistant: false });
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 4096,
        modelMaxTokens: 4096,
        assistantMaxTokens: 4096,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: true });
  });

  it("④ 助手设了上限就只按助手判：与当时上限不等 → 只有文字（模型等于也不出链接）；当时没上限 → unlimited + none", () => {
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 4096,
        modelMaxTokens: 4096,
        assistantMaxTokens: 8192,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: false });
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: undefined,
        modelMaxTokens: 4096,
        assistantMaxTokens: 8192,
      }),
    ).toEqual({ text: "unlimited", link: "none", fromAssistant: false });
  });

  it("⑤ 助手清单没回包前只出文字（免得链接闪现又消失）：有上限 → limited + none；没上限 → unlimited + none", () => {
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 4096,
        modelMaxTokens: 4096,
        assistantPending: true,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: false });
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: undefined,
        assistantPending: true,
      }),
    ).toEqual({ text: "unlimited", link: "none", fromAssistant: false });
  });

  it("③ 等于助手的上限 → limited + none + fromAssistant；都对不上 → 只有文字；远程 → 只有文字", () => {
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 8192,
        assistantMaxTokens: 8192,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: true });
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 2048,
        modelMaxTokens: 4096,
        assistantMaxTokens: 8192,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: false });
    expect(
      planTruncatedNotice({
        ...base,
        remote: true,
        outputLimit: 4096,
        modelMaxTokens: 4096,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: false });
  });
});

describe("truncatedNoticeLink（链接有无与种类）", () => {
  const plan = {
    text: "limited",
    link: "adjust",
    fromAssistant: false,
  } as const;

  it("方案给了链接且消息记了模型 → 带种类与模型编号", () => {
    expect(truncatedNoticeLink(plan, 7)).toStrictEqual({
      kind: "adjust",
      modelId: 7,
    });
  });

  it("没记模型 → null（只出文字）", () => {
    expect(truncatedNoticeLink(plan, undefined)).toBeNull();
  });

  it("方案没给链接（none）→ null", () => {
    expect(truncatedNoticeLink({ ...plan, link: "none" }, 7)).toBeNull();
  });
});

describe("文案（message.* 的五个键在两份语言包里都在、意思对得上）", () => {
  const keys = [
    "truncatedLimited",
    "truncatedUnlimited",
    "truncatedFromAssistant",
    "truncatedAdjust",
    "truncatedSetup",
  ] as const;

  it("zh-CN / en-US 都是字符串；有上限带 {{limit}}、没上限说没设置输出上限、来源句点名助手", () => {
    for (const locale of [zhChat, enChat]) {
      for (const key of keys) {
        expect(typeof locale.message[key]).toBe("string");
      }
      expect(locale.message.truncatedLimited).toContain("{{limit}}");
    }
    expect(zhChat.message.truncatedLimited).toContain("长度上限");
    expect(zhChat.message.truncatedUnlimited).toContain("没有设置输出上限");
    expect(zhChat.message.truncatedFromAssistant).toContain("助手设置");
    expect(enChat.message.truncatedUnlimited).toContain(
      "No output limit was set",
    );
    expect(enChat.message.truncatedAdjust).toBe("Adjust output limit");
    expect(enChat.message.truncatedSetup).toBe("Set output limit");
  });
});
