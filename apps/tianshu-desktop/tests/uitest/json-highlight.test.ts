/**
 * tokenizeJson 纯函数回归（JSON 模式格式化+高亮批）：六 kind 分类
 * （key/string/number/boolean/null/punct）、key 判定（字符串后随冒号，
 * 容忍中间空白）、字符串转义（\" 不切断）、非法文本不抛尽力分段、
 * 空串、词元拼接与原文严格相等（渲染保真——查看态 pre 按 span 串联
 * 还原，任何丢字即丢内容）。
 * 纯函数测试，无 i18n / jsdom 依赖（display.test 先例）。
 */
import { describe, expect, it } from "vitest";
import {
  tokenizeJson,
  type JsonToken,
} from "../../src-react/domains/ai/uitest/lib/json-highlight";

/** 拼接保真断言：词元文本串联 === 原文（所有用例共用前置） */
function expectFaithful(text: string): JsonToken[] {
  const tokens = tokenizeJson(text);
  expect(tokens.map((token) => token.text).join("")).toBe(text);
  return tokens;
}

/** 取首个文本完全匹配的词元 kind（无则 undefined） */
function kindOf(tokens: JsonToken[], text: string) {
  return tokens.find((token) => token.text === text)?.kind;
}

describe("tokenizeJson kind 分类", () => {
  const SOURCE = `{
  "kind": "goto",
  "url": "/a",
  "ms": 1500,
  "flag": true,
  "off": false,
  "next": null
}`;

  it("六 kind 各归其位：key/string/number/boolean/null/punct", () => {
    const tokens = expectFaithful(SOURCE);
    // 字符串后随冒号 → key；冒号前容忍换行缩进（pretty-print 形态）
    expect(kindOf(tokens, '"kind"')).toBe("key");
    expect(kindOf(tokens, '"ms"')).toBe("key");
    // 值字符串 / 数字 / 布尔 / null 字面量
    expect(kindOf(tokens, '"goto"')).toBe("string");
    expect(kindOf(tokens, '"/a"')).toBe("string");
    expect(kindOf(tokens, "1500")).toBe("number");
    expect(kindOf(tokens, "true")).toBe("boolean");
    expect(kindOf(tokens, "false")).toBe("boolean");
    expect(kindOf(tokens, "null")).toBe("null");
    // 标点与空白贪心合并成段（渲染等价——span 串联还原原文）
    const punctTexts = tokens
      .filter((token) => token.kind === "punct")
      .map((token) => token.text);
    expect(punctTexts).toEqual([
      "{\n  ",
      ": ",
      ",\n  ",
      ": ",
      ",\n  ",
      ": ",
      ",\n  ",
      ": ",
      ",\n  ",
      ": ",
      ",\n  ",
      ": ",
      "\n}",
    ]);
  });

  it("key 判定：字符串与冒号间空白不影响；值字符串含冒号不误判为 key", () => {
    const spaced = expectFaithful('{\n  "a"  :  "b:c"\n}');
    expect(kindOf(spaced, '"a"')).toBe("key");
    expect(kindOf(spaced, '"b:c"')).toBe("string");
    // 数组元素字符串（无后随冒号）是 string 不是 key
    const arrayForm = expectFaithful('["a", "b"]');
    expect(kindOf(arrayForm, '"a"')).toBe("string");
    expect(kindOf(arrayForm, '"b"')).toBe("string");
  });

  it("数字形态：负数/小数/指数各成单 token；裸负号（非数字后随）归 punct", () => {
    const tokens = expectFaithful('{"a": [-3, 1.5e3, 2e-4], "b": 0}');
    expect(kindOf(tokens, "-3")).toBe("number");
    expect(kindOf(tokens, "1.5e3")).toBe("number");
    expect(kindOf(tokens, "2e-4")).toBe("number");
    expect(kindOf(tokens, "0")).toBe("number");
    const bare = expectFaithful("[1, -]");
    // 裸负号与后续标点贪心合并（同为 punct 段）
    expect(
      bare.some((token) => token.text === ", -]" && token.kind === "punct"),
    ).toBe(true);
  });

  it('字符串转义：\\" 不切断字符串（含转义的值是单 token）', () => {
    const tokens = expectFaithful('{"a": "say \\"hi\\""}');
    expect(kindOf(tokens, '"a"')).toBe("key");
    expect(
      tokens.some(
        (token) => token.text === '"say \\"hi\\""' && token.kind === "string",
      ),
    ).toBe(true);
    // key 侧转义同样成立：转义引号后随冒号仍判 key
    const keyEscape = expectFaithful('{"a\\"b": 1}');
    expect(kindOf(keyEscape, '"a\\"b"')).toBe("key");
  });

  it("非法文本不抛、尽力分段：未知词归 punct，未闭合字符串吞到行尾", () => {
    // 非法中间态（编辑期真实形态）：标点贪心合并、未知词整词归 punct
    const broken = expectFaithful("[{bad");
    expect(kindOf(broken, "bad")).toBe("punct");
    expect(
      broken.some((token) => token.text === "[{" && token.kind === "punct"),
    ).toBe(true);
    // 词面接近字面量但不等（truex / 大写 True）整词归 punct
    const words = expectFaithful('{"a": truex, "b": True}');
    expect(kindOf(words, "truex")).toBe("punct");
    expect(kindOf(words, "True")).toBe("punct");
    // 未闭合字符串：不抛，宽匹配吞到行尾（prompt-highlight 同语义）
    const unclosed = expectFaithful('{\n"a": "abc');
    expect(
      unclosed.some(
        (token) => token.text === '"abc' && token.kind === "string",
      ),
    ).toBe(true);
    // 纯垃圾字符全段 punct
    const garbage = expectFaithful("@@@ ###\n\t\x00");
    expect(garbage.every((token) => token.kind === "punct")).toBe(true);
  });

  it("空串：返回空数组", () => {
    expect(tokenizeJson("")).toEqual([]);
  });
});
