// uitest 批 Task 3：core aria 快照解析与定位链折算单测——Playwright
// ariaSnapshot 官方行格式（缩进子级、引号名、属性混布、冒号后缀、
// 无 ref 的 text//url 行跳过）、无 name 行、空文本→[]、转义引号名还原；
// 折算三分支：role+name→role hint 带 name / 仅 name→text hint /
// 仅 role→交互控件角色折裸 role hint，无名非交互元素→空链（PA 批1：
// 引导 locators 直供；裸 role 可能多匹配，重放 strict 失败走自愈）。
// 折算入参可由调用方直构（role 空串触发 text 分支），非仅 parse 产物。
import { describe, expect, it } from "vitest";

import { ariaToLocatorChain, parseAriaSnapshot } from "./aria";
import type { AriaElement } from "./aria";

describe("parseAriaSnapshot", () => {
  it("官方样例：解析 ref/role/name（缩进子级/属性混布/冒号后缀）", () => {
    const text = [
      "- banner:",
      '  - heading "Sign in" [level=1] [ref=e2]:',
      '  - link "关于我们" [ref=e3] [href=/docs]:',
      "    - /url: /docs",
      '  - textbox "Email" [ref=e12]',
      '  - button "Sign in" [ref=e5]:',
      "    - text: 提交",
      "  - generic [ref=e7]",
    ].join("\n");
    expect(parseAriaSnapshot(text)).toEqual([
      { ref: "e2", role: "heading", name: "Sign in" },
      { ref: "e3", role: "link", name: "关于我们" },
      { ref: "e12", role: "textbox", name: "Email" },
      { ref: "e5", role: "button", name: "Sign in" },
      { ref: "e7", role: "generic" },
    ]);
  });

  it("无 name 行 → 元素不带 name 键", () => {
    expect(parseAriaSnapshot("- generic [ref=e7]")).toStrictEqual([
      { ref: "e7", role: "generic" },
    ]);
  });

  it("空文本 → []", () => {
    expect(parseAriaSnapshot("")).toEqual([]);
  });

  it("无 ref 行（text//url 等非元素行）跳过", () => {
    const text = [
      "- text: On this page",
      "- /url: /docs/intro",
      "- paragraph",
    ].join("\n");
    expect(parseAriaSnapshot(text)).toEqual([]);
  });

  it("转义引号名（playwright JSON 风格转义）还原", () => {
    const text = '- button "Say \\"hi\\"" [ref=e9]';
    expect(parseAriaSnapshot(text)).toStrictEqual([
      { ref: "e9", role: "button", name: 'Say "hi"' },
    ]);
  });
});

describe("ariaToLocatorChain 三分支", () => {
  it("role+name → role hint 带 name", () => {
    const el: AriaElement = { ref: "e5", role: "button", name: "Sign in" };
    expect(ariaToLocatorChain(el)).toEqual([
      { by: "role", role: "button", name: "Sign in" },
    ]);
  });

  it("仅 name（role 空）→ text hint", () => {
    const el: AriaElement = { ref: "e3", role: "", name: "关于我们" };
    expect(ariaToLocatorChain(el)).toEqual([{ by: "text", text: "关于我们" }]);
  });

  it("仅 role → 单 role hint（可能多匹配，重放 strict 失败走自愈）", () => {
    const el: AriaElement = { ref: "e7", role: "button" };
    expect(ariaToLocatorChain(el)).toEqual([{ by: "role", role: "button" }]);
  });

  it("无名的交互控件仍折裸 role（checkbox/combobox）", () => {
    expect(ariaToLocatorChain({ ref: "e2", role: "checkbox" })).toEqual([
      { by: "role", role: "checkbox" },
    ]);
    expect(ariaToLocatorChain({ ref: "e3", role: "combobox" })).toEqual([
      { by: "role", role: "combobox" },
    ]);
  });

  it("无名的非交互元素（容器/结构/iframe）→ 空链（PA1：引导直供）", () => {
    for (const role of [
      "generic",
      "main",
      "cell",
      "row",
      "list",
      "heading",
      "iframe",
    ]) {
      expect(ariaToLocatorChain({ ref: "e1", role })).toEqual([]);
    }
  });
});
