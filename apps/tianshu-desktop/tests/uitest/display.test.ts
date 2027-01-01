/**
 * uitest 展示单份 expect 摘要回归（spec R7，编辑器第一批 Task 2）：
 * - expect 摘要含断言参数关键值（审计 P2-3）：text 带引号（超 40 字符
 *   截断加省略号）、count=expected、url=contains、value=value、
 *   screenshot=maxDiffRatio——键约定与 playwright-driver 的 args 消费
 *   键一一对应；
 * - 空步骤数组合法性（spec R10 空壳用例前置）：parseStepsError("[]")
 *   为 null（core schema 无 min(1) 下限的实证）。
 * - frame 前缀摘要（PA 批 3）：stepSummaryText 对「确实按 frame 作用域
 *   执行」的步骤加 `frame: <路径>` 前缀——act/extract/expect 定位类与
 *   元素级 screenshot/wait(selector) 加；url/title 与无定位链 screenshot
 *   （locators 缺省或空数组）、wait 其余各态、frames 缺省/空数组不加。
 *   wait 的非 selector 态在这一组里只断言「不加前缀」；其摘要正文
 *   （netMock / networkidle，PA 批 4a 清偿台账 P2-10 (c)）在文末
 *   「stepSummaryText 的 drag 与 wait 网络态」一组里钉。
 * - upload 摘要（PA 批 4b）：列文件名、不显示内容，带 frames 加 frame:
 *   前缀，没有文件时不带括号——文末「stepSummaryText 的 upload」一组。
 * - 对话框与下载（PA 批 4c）：act 带 dialog 时行尾 ` dialog:accept`（drag /
 *   upload 两支同样加）；expect 的 dialog 带引号文本（同 text 的截断）、
 *   download 的 name=k=v，两者不加 frame 前缀——文末「stepSummaryText 的
 *   对话框与下载」一组。
 * 纯函数测试，无 i18n / jsdom 依赖。
 * - tagsToArray（终审修复波 R-17 / R-23）：逗号分隔的标签输入 → 数组——分隔、
 *   首尾空白、空项、重复项各钉现有行为；全角逗号也当分隔符（中文输入法打出来
 *   的「，」此前会留在标签里）。
 */
import { describe, expect, it } from "vitest";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import {
  kindLabelKey,
  parseStepsError,
  stepKindLabelKey,
  stepSummaryText,
  tagsToArray,
  tagsToJson,
} from "../../src-react/domains/ai/uitest/lib/display";

describe("tagsToArray（标签输入 → 数组；终审修复波 R-17 / R-23）", () => {
  it("半角逗号分隔", () => {
    expect(tagsToArray("冒烟,回归")).toEqual(["冒烟", "回归"]);
  });

  it("去首尾空白（空串也是）", () => {
    expect(tagsToArray("  冒烟 , 回归  ")).toEqual(["冒烟", "回归"]);
  });

  it("去空项（连续逗号、首尾逗号、空输入）", () => {
    expect(tagsToArray("冒烟,,回归,")).toEqual(["冒烟", "回归"]);
    expect(tagsToArray(",")).toEqual([]);
    expect(tagsToArray("")).toEqual([]);
  });

  it("不去重——同一个标签写两遍就是两个", () => {
    expect(tagsToArray("冒烟,冒烟")).toEqual(["冒烟", "冒烟"]);
  });

  it("全角逗号也切（R-23）：中文输入法的「，」当分隔符；与半角混用照切", () => {
    expect(tagsToArray("冒烟，回归")).toEqual(["冒烟", "回归"]);
    expect(tagsToArray("冒烟，回归, 签到")).toEqual(["冒烟", "回归", "签到"]);
    // 消费方 tagsToJson 同步受益（新建对话框的标签字段）
    expect(tagsToJson("冒烟，回归")).toBe('["冒烟","回归"]');
  });
});

describe("expect 摘要含断言参数（spec R7）", () => {
  it("text matcher 显示期望文本（超 40 字符截断加省略号）", () => {
    const summary = stepSummaryText({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: ".list" }],
      args: { text: "订单已提交" },
    });
    expect(summary).toContain('text css:.list "订单已提交"');
  });

  it("text 超 40 字符截断加省略号（第 41 字符起不进摘要）", () => {
    const summary = stepSummaryText({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: ".list" }],
      args: { text: "a".repeat(41) },
    });
    expect(summary).toContain(`"${"a".repeat(40)}…"`);
    expect(summary).not.toContain(`"${"a".repeat(41)}"`);
  });

  it("count 显示 expected；url 显示 contains；value 显示期望值", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "count",
        locators: [{ by: "role", role: "listitem" }],
        args: { expected: 3 },
      }),
    ).toContain("expected=3");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "url",
        args: { contains: "/orders" },
      }),
    ).toContain("contains=/orders");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "value",
        locators: [{ by: "label", label: "备注" }],
        args: { value: "abc" },
      }),
    ).toContain("value=abc");
  });

  it("screenshot 显示 maxDiffRatio 阈值", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: { maxDiffRatio: 0.05 },
      }),
    ).toContain("maxDiffRatio=0.05");
  });

  it("AI 判定批 4（AJ30）：ai 显示带引号的 prompt（超 40 字符截断——与 text 同口径）；没带只剩 matcher 名", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "ai",
        args: { prompt: "页面显示登录成功" },
      }),
    ).toContain('ai "页面显示登录成功"');
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "ai",
        args: { prompt: "字".repeat(41) },
      }),
    ).toContain(`ai "${"字".repeat(40)}…"`);
    expect(stepSummaryText({ kind: "expect", matcher: "ai", args: {} })).toBe(
      "ai",
    );
  });
});

describe("空步骤数组合法（spec R10 空壳用例）", () => {
  it("parseStepsError('[]') 为 null", () => {
    expect(parseStepsError("[]")).toBeNull();
  });
});

describe("frame 前缀摘要（PA 批 3）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  const frames = [[css("#outer")], [css("#nested")]];

  it("act 带 frames → 定位摘要前加 frame: 前缀（两层用 > 连接）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "click",
        locators: [css("#b")],
        frames,
      }),
    ).toBe("frame: #outer > #nested click css:#b");
  });

  it("expect 定位类 / extract / wait(selector) 带 frames 同样加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "text",
        locators: [css("#n")],
        args: { text: "1" },
        frames,
      }),
    ).toBe('frame: #outer > #nested text css:#n "1"');
    expect(
      stepSummaryText({
        kind: "extract",
        name: "段落",
        schemaHint: "string",
        locators: [css("#n")],
        frames,
      }),
    ).toBe("frame: #outer > #nested 段落 · string");
    expect(
      stepSummaryText({
        kind: "wait",
        for: "selector",
        locators: [css("#x")],
        frames,
      }),
    ).toBe("frame: #outer > #nested selector css:#x");
  });

  it("frames 被忽略的形态不加前缀；frames: [] 不加", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "url",
        args: { contains: "a" },
        frames,
      }),
    ).toBe("url contains=a");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "title",
        args: { text: "t" },
        frames,
      }),
    ).toBe("title");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        frames,
      }),
    ).toBe("screenshot");
    expect(
      stepSummaryText({ kind: "wait", for: "timeout", ms: 100, frames }),
    ).toBe("timeout 100ms");
    expect(
      stepSummaryText({
        kind: "act",
        action: "click",
        locators: [css("#b")],
        frames: [],
      }),
    ).toBe("click css:#b");
    // wait 非 selector 态：这一组只钉「不加 frame 前缀」；正文（netMock /
    // networkidle）在文末「stepSummaryText 的 drag 与 wait 网络态」里钉
    expect(
      stepSummaryText({ kind: "wait", for: "networkidle", frames }),
    ).not.toContain("frame: ");
    expect(
      stepSummaryText({ kind: "wait", for: "netMock", frames }),
    ).not.toContain("frame: ");
  });

  it("expect screenshot 带 locators: []（空数组同无定位——视口截图）→ 不加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        locators: [],
        frames,
      }),
    ).toBe("screenshot");
  });

  it("expect screenshot 带 locators（元素级截图）按 frame 作用域执行 → 加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        locators: [css("#card")],
        frames,
      }),
    ).toBe("frame: #outer > #nested screenshot css:#card");
  });
});

// PA 批 4a Task 6 追加：drag 摘要、新动作摘要、wait netMock / networkidle
// 摘要失真清偿（台账 P2-10 (c)）。
describe("stepSummaryText 的 drag 与 wait 网络态（PA 批 4a）", () => {
  const hint = (selector: string) => ({ by: "css" as const, selector });

  it("drag 摘要 = drag <源> → <目标>；带 frames 加前缀（目标不另印 frame 路径）", () => {
    const drag = {
      kind: "act",
      action: "drag",
      locators: [hint("#item")],
      to: [hint("#bin")],
    } satisfies Parameters<typeof stepSummaryText>[0];
    expect(stepSummaryText({ ...drag })).toBe("drag css:#item → css:#bin");
    expect(
      stepSummaryText({
        ...drag,
        frames: [[hint("#outer")], [hint("#nested")]],
      }),
    ).toBe("frame: #outer > #nested drag css:#item → css:#bin");
  });

  it("新动作摘要 = 动作名 + 定位链（与 click 同形）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "check",
        locators: [hint("#cb")],
      }),
    ).toBe("check css:#cb");
  });

  it("act scroll 带 frames 照旧加前缀（批 3 延后的钉子）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "scroll",
        locators: [hint("#list")],
        frames: [[hint("#outer")], [hint("#nested")]],
      }),
    ).toBe("frame: #outer > #nested scroll css:#list");
  });

  it("wait netMock / networkidle 摘要不再是 selector（台账 P2-10 (c)）", () => {
    expect(
      stepSummaryText({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api/x",
        times: 2,
      }),
    ).toBe("netMock /api/x × 2");
    expect(
      stepSummaryText({ kind: "wait", for: "netMock", urlPattern: "/api/x" }),
    ).toBe("netMock /api/x");
    expect(stepSummaryText({ kind: "wait", for: "networkidle" })).toBe(
      "networkidle",
    );
  });
});

// PA 批 4b Task 5 追加：upload 摘要列文件名、不显示内容；带 frames 加前缀、
// 没有文件时不带括号（后两条是守护用例）。
describe("stepSummaryText 的 upload（PA 批 4b）", () => {
  const hint = (selector: string) => ({ by: "css" as const, selector });

  it("upload 摘要列文件名（逗号分隔）、不显示内容", () => {
    const summary = stepSummaryText({
      kind: "act",
      action: "upload",
      locators: [hint("#files")],
      files: [
        { name: "a.csv", content: "秘密内容" },
        { name: "b.txt", content: "" },
      ],
    });
    expect(summary).toContain("upload css:#files（a.csv, b.txt）");
    expect(summary).not.toContain("秘密内容");
  });

  it("upload 带 frames 的摘要有 frame 前缀（守护用例，跑即绿）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "upload",
        locators: [hint("#files")],
        files: [{ name: "a.csv", content: "x" }],
        frames: [[hint("#outer")], [hint("#nested")]],
      }),
    ).toMatch(/^frame: #outer > #nested upload css:#files/);
  });

  it("upload 没有文件时摘要不带括号（守护用例，跑即绿）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "upload",
        locators: [hint("#files")],
      }),
    ).toBe("upload css:#files");
  });
});

// PA 批 4c Task 7 追加：act 带 dialog 的行尾后缀（drag / upload 两支同样加）、
// expect 的 dialog / download 两个事件断言的参数摘要、两者不加 frame 前缀
// （前缀由 lib/frames-usage 的免定位集合把守——这里只钉结果）。
describe("stepSummaryText 的对话框与下载（PA 批 4c）", () => {
  const hint = (selector: string) => ({ by: "css" as const, selector });

  it("act 带 dialog → 行尾 ` dialog:accept`；drag 与 upload 同样加", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "click",
        locators: [hint("#del")],
        dialog: "accept",
      }),
    ).toBe("click css:#del dialog:accept");
    expect(
      stepSummaryText({
        kind: "act",
        action: "drag",
        locators: [hint("#item")],
        to: [hint("#bin")],
        dialog: "dismiss",
      }),
    ).toBe("drag css:#item → css:#bin dialog:dismiss");
    expect(
      stepSummaryText({
        kind: "act",
        action: "upload",
        locators: [hint("#files")],
        files: [{ name: "a.txt", content: "x" }],
        dialog: "accept",
      }),
    ).toBe("upload css:#files（a.txt） dialog:accept");
  });

  it("expect dialog 摘要带引号文本（超 40 字符截断加省略号）", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "dialog",
        args: { text: "确定删除？" },
      }),
    ).toBe('dialog "确定删除？"');
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "dialog",
        args: { text: "a".repeat(41) },
      }),
    ).toBe(`dialog "${"a".repeat(40)}…"`);
  });

  it("expect download：`name=*.csv`；不带 name 只有 `download`", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "download",
        args: { name: "*.csv" },
      }),
    ).toBe("download name=*.csv");
    expect(
      stepSummaryText({ kind: "expect", matcher: "download", args: {} }),
    ).toBe("download");
  });

  it("两个新 matcher 不加 frame 前缀", () => {
    const frames = [[hint("#outer")], [hint("#nested")]];
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "dialog",
        args: { text: "确定删除？" },
        frames,
      }),
    ).toMatch(/^dialog/);
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "download",
        args: {},
        frames,
      }),
    ).toMatch(/^download/);
  });
});

describe("stepKindLabelKey（DR 批2 Task 6：结果行上的 stepKind → 文案 key）", () => {
  it("已知八种 kind 回 kindLabelKey 同一把钥匙；未知值回 null", () => {
    const known: UitestStep["kind"][] = [
      "goto",
      "act",
      "extract",
      "expect",
      "wait",
      "screenshot",
      "loop",
      "branch",
    ];
    const keys = known.map(stepKindLabelKey);
    expect(keys).toEqual(known.map(kindLabelKey));
    expect(keys).toEqual([
      "uitest:step.kindGoto",
      "uitest:step.kindAct",
      "uitest:step.kindExtract",
      "uitest:step.kindExpect",
      "uitest:step.kindWait",
      "uitest:step.kindScreenshot",
      "uitest:step.kindLoop",
      "uitest:step.kindBranch",
    ]);
    // 结果行带了 schema 里没有的值、空串、原型上的键名：都不是已知 kind
    expect(stepKindLabelKey("legacy")).toBeNull();
    expect(stepKindLabelKey("")).toBeNull();
    expect(stepKindLabelKey("constructor")).toBeNull();
  });
});
