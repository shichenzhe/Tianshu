// 输出截断标记的读取与提示方案（输出长度上限设计 §5.4）：纯函数
import { describe, expect, it } from "vitest";
import {
  planTruncatedNotice,
  truncatedMarkOf,
  truncatedMarkOfJson,
  truncatedNoticeLink,
} from "@/domains/ai/chat/lib/truncated-notice";

describe("truncatedMarkOf / truncatedMarkOfJson", () => {
  it("取第一块带 truncated 的文本 / 思考块；outputLimit 有值才带键", () => {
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

  it("② 等于模型的上限 → limited + adjust；同时等于助手时模型优先（Review Focus 2）", () => {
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
    ).toEqual({ text: "limited", link: "adjust", fromAssistant: false });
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
