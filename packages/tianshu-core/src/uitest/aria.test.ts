// uitest 批 Task 3：core aria 快照解析与定位链折算单测——Playwright
// ariaSnapshot 官方行格式（缩进子级、引号名、属性混布、冒号后缀、
// 无 ref 的 text//url 行跳过）、无 name 行、空文本→[]、转义引号名还原；
// 折算三分支：role+name→role hint 带 name / 仅 name→text hint /
// 仅 role→交互控件角色折裸 role hint，无名非交互元素→空链（PA 批1：
// 引导 locators 直供；裸 role 可能多匹配，重放 strict 失败走自愈）。
// 折算入参可由调用方直构（role 空串触发 text 分支），非仅 parse 产物。
// PA 批 3：frameKeyOfRef / framePathLabel（ref 的 frame 前缀与 frame 路径
// 展示标签）；iframe/frame 行折空链（带 name 亦然——iframe 不是可定位的 ARIA role）。
import { describe, expect, it } from "vitest";

import {
  ariaToLocatorChain,
  frameKeyOfRef,
  framePathLabel,
  parseAriaSnapshot,
} from "./aria";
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

  it("iframe 子树内的元素标 inFrame（嵌套一并标注；iframe 元素自身不标）", () => {
    const text = [
      "- main [ref=e2]:",
      '  - button "点我加一" [ref=e4]',
      "  - iframe [ref=e6]:",
      "    - generic [ref=f1e2]:",
      '      - button "框内按钮" [ref=f1e3]',
      '      - link "框内链接" [ref=f1e4] [cursor=pointer]:',
      "        - /url: /x",
      "      - iframe [ref=f1e5]:",
      '        - button "嵌套按钮" [ref=f2e3]',
    ].join("\n");
    expect(parseAriaSnapshot(text)).toStrictEqual([
      { ref: "e2", role: "main" },
      { ref: "e4", role: "button", name: "点我加一" },
      { ref: "e6", role: "iframe" },
      { ref: "f1e2", role: "generic", inFrame: true },
      { ref: "f1e3", role: "button", name: "框内按钮", inFrame: true },
      { ref: "f1e4", role: "link", name: "框内链接", inFrame: true },
      { ref: "f1e5", role: "iframe", inFrame: true },
      { ref: "f2e3", role: "button", name: "嵌套按钮", inFrame: true },
    ]);
  });

  it("iframe 子树结束后回到父文档的元素不再标 inFrame", () => {
    const text = [
      "- iframe [ref=e6]:",
      '  - button "框内按钮" [ref=f1e3]',
      "  - generic [ref=f1e7]:",
      '    - button "更深的框内按钮" [ref=f1e8]',
      '- button "主文档按钮" [ref=e9]',
    ].join("\n");
    expect(parseAriaSnapshot(text).map((el) => el.inFrame === true)).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it("iframe 行不带属性（行尾冒号粘在 role 上）时子树同样标注", () => {
    const text = ["- iframe:", '  - button "框内按钮" [ref=f1e3]'].join("\n");
    // `- iframe:` 没有 ref、不产生元素——产物里只有框内按钮那一个
    expect(parseAriaSnapshot(text).map((el) => el.inFrame === true)).toEqual([
      true,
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

  it("仅 role（交互控件）→ 单 role hint（可能多匹配，重放 strict 失败走自愈）", () => {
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

  it("role 为 iframe / frame 的行（即使带 name）→ 空链（iframe 不是可定位的 ARIA role）", () => {
    expect(
      ariaToLocatorChain({ ref: "e3", role: "iframe", name: "标题框" }),
    ).toEqual([]);
    expect(ariaToLocatorChain({ ref: "e4", role: "frame" })).toEqual([]);
  });
});

describe("frame 前缀与 frame 路径标签（PA 批 3）", () => {
  it("frameKeyOfRef：无前缀 → 空串；带前缀 → f<N>；形态不符 → 空串", () => {
    expect(frameKeyOfRef("e12")).toBe("");
    expect(frameKeyOfRef("f5e12")).toBe("f5");
    expect(frameKeyOfRef("f3e4")).toBe("f3");
    expect(frameKeyOfRef("x1")).toBe("");
  });

  it("framePathLabel：各层取首 hint，css 取选择器原文，层间 ' > '", () => {
    expect(framePathLabel([])).toBe("");
    expect(
      framePathLabel([
        [{ by: "css", selector: "#outer" }],
        [{ by: "css", selector: "#nested" }],
      ]),
    ).toBe("#outer > #nested");
    expect(
      framePathLabel([
        [
          { by: "css", selector: "#a" },
          { by: "css", selector: "#b" },
        ],
      ]),
    ).toBe("#a");
    expect(framePathLabel([[]])).toBe("(空)");
  });

  it("framePathLabel：六种 by 各有自己的标签形态", () => {
    expect(
      framePathLabel([
        [{ by: "role", role: "dialog", name: "详情" }],
        [{ by: "role", role: "main" }],
        [{ by: "text", text: "登录" }],
        [{ by: "label", label: "用户名" }],
        [{ by: "placeholder", text: "搜索" }],
        [{ by: "testId", id: "frame-1" }],
      ]),
    ).toBe(
      "role=dialog[详情] > role=main > text=登录 > label=用户名 > placeholder=搜索 > testId=frame-1",
    );
  });
});
