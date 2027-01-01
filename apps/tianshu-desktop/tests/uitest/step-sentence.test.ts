/**
 * 步骤一句话描述（DR 批2 Task 4，lib/step-sentence.ts；规格 DR9）：每种步骤
 * 的成品文案——真实 i18n（zh-CN）据文案断言，同时证明 sentence 一组的键在
 * 语言文件里登记了（en-US 的键集合由 uitest-i18n-keys.test 守）。
 * - 断言（expect）的句子里不带目标（目标放单独的「定位器列」）；只有 act 把
 *   目标写进句子；press / upload 两个动作即使带定位链也不写目标
 * - 拼装：frames 非空且执行面确实消费 frames 时整句套「（框架内）」（与摘要
 *   framePrefix 同口径——wait url / expect url 这类执行面忽略 frames 的形态
 *   不套）、dialog 接在句尾、expect 的 not 在句首加「不」
 * - locatorLabel：定位链第一条的可访问名，没有就显示选择器
 * 夹具形状以 @tianshu/core/uitest/schema 为准（六种 by，字段名各不相同）。
 */
import { describe, expect, it } from "vitest";
import {
  ACT_ACTIONS,
  type ActAction,
  type LocatorChain,
  type UitestStep,
} from "@tianshu/core/uitest/schema";
import "../../src-react/i18n";
import i18n from "../../src-react/i18n";
import {
  locatorLabel,
  sentenceOmitsTarget,
  stepSentence,
  type SentenceT,
} from "../../src-react/domains/ai/uitest/lib/step-sentence";

const t: SentenceT = (key, opts) => i18n.t(key, opts);
const byRole = (name: string): LocatorChain => [
  { by: "role", role: "button", name },
];
const css = (selector: string): LocatorChain => [{ by: "css", selector }];
/** 两层 frame 路径（FramePath：外层 → 内层每层一条定位链） */
const frames = [css("#outer"), css("#nested")];

type ExpectStep = Extract<UitestStep, { kind: "expect" }>;

/** expect 夹具：kind 固定、args 缺省空对象；frames 带上与否由调用方给 */
const expectStep = (
  step: Partial<ExpectStep> & Pick<ExpectStep, "matcher">,
): ExpectStep => ({ args: {}, ...step, kind: "expect" });

/** 规则表（DR9）：每行是「步骤 → 成品文案」 */
const CASES: Array<[UitestStep, string]> = [
  [{ kind: "goto", url: "/login" }, "打开 /login"],
  [{ kind: "act", action: "click", locators: byRole("查询") }, "点击「查询」"],
  [
    {
      kind: "act",
      action: "fill",
      locators: byRole("手机号"),
      value: "13800000000",
    },
    "在「手机号」输入 13800000000",
  ],
  [
    { kind: "act", action: "check", locators: byRole("使用积分") },
    "勾选「使用积分」",
  ],
  // press 带定位链也不把目标写进句子
  [
    { kind: "act", action: "press", locators: byRole("搜索"), value: "Enter" },
    "按 Enter",
  ],
  [
    {
      kind: "act",
      action: "drag",
      locators: byRole("源"),
      to: byRole("目标"),
    },
    "把「源」拖到「目标」",
  ],
  [
    {
      kind: "act",
      action: "upload",
      locators: byRole("上传"),
      files: [
        { name: "a.txt", content: "x" },
        { name: "b.txt", content: "y" },
      ],
    },
    "上传 2 个文件",
  ],
  [
    {
      kind: "expect",
      matcher: "text",
      locators: byRole("标题"),
      args: { text: "欢迎" },
    },
    "文本包含「欢迎」",
  ],
  [
    {
      kind: "expect",
      matcher: "visible",
      locators: byRole("提交"),
      args: {},
      not: true,
    },
    "不可见",
  ],
  [
    {
      kind: "expect",
      matcher: "count",
      locators: byRole("条目"),
      args: { expected: 3 },
    },
    "数量为 3",
  ],
  [
    {
      kind: "expect",
      matcher: "attr",
      locators: byRole("切换"),
      args: { name: "data-state" },
    },
    "属性 data-state 存在",
  ],
  [
    {
      kind: "expect",
      matcher: "attr",
      locators: byRole("切换"),
      args: { name: "data-state", value: "open" },
    },
    "属性 data-state 为 open",
  ],
  [
    { kind: "expect", matcher: "url", args: { contains: "/home" } },
    "地址包含 /home",
  ],
  [
    {
      kind: "expect",
      matcher: "screenshot",
      locators: byRole("图表"),
      args: {},
    },
    "与基线截图一致",
  ],
  [
    {
      kind: "extract",
      name: "订单号",
      schemaHint: "string",
      locators: byRole("订单"),
    },
    "抽取 订单号",
  ],
  [{ kind: "wait", for: "timeout", ms: 500 }, "等 500 毫秒"],
  [
    { kind: "wait", for: "selector", locators: byRole("完成") },
    "等「完成」出现",
  ],
  [{ kind: "wait", for: "url", url: "/done" }, "等地址包含 /done"],
  [{ kind: "wait", for: "networkidle" }, "等网络空闲"],
  // netMock 等待步带上 urlPattern（规格 DR9 勘误，L-M3）：两个 netMock 等待步
  // 此前在清单里分不清在等哪个请求
  [
    {
      kind: "wait",
      for: "netMock",
      urlPattern: "/api/x",
      times: 2,
    },
    "等「/api/x」命中 2 次",
  ],
  [{ kind: "screenshot", note: "下单后" }, "截图（下单后）"],
  [{ kind: "loop", over: "items", steps: [] }, "遍历 items"],
  [{ kind: "loop", count: 3, steps: [] }, "循环 3 次"],
  // 分支条件原样显示（op 是 schema 的 eq / neq / contains / exists，不译）
  [
    {
      kind: "branch",
      condition: { left: "${mode}", op: "eq", right: "edit" },
      then: [],
    },
    "分支：${mode} eq edit",
  ],
];

describe.each(CASES)("stepSentence（DR9）：%j", (step, expected) => {
  it(`→ ${expected}`, () => {
    expect(stepSentence(t, step)).toBe(expected);
  });
});

describe("stepSentence 规则表里带「可选值」的各支", () => {
  it("act 的其余动作：双击 / 右键 / 悬停 / 滚动 / 取消勾选都带目标", () => {
    const act = (
      action: ActAction,
      extra: Partial<Extract<UitestStep, { kind: "act" }>> = {},
    ) =>
      ({
        kind: "act",
        action,
        locators: byRole("目标"),
        ...extra,
      }) satisfies UitestStep;
    expect(stepSentence(t, act("dblclick"))).toBe("双击「目标」");
    expect(stepSentence(t, act("rightclick"))).toBe("右键点击「目标」");
    expect(stepSentence(t, act("hover"))).toBe("悬停「目标」");
    expect(stepSentence(t, act("scroll"))).toBe("滚动「目标」");
    expect(stepSentence(t, act("uncheck"))).toBe("取消勾选「目标」");
    expect(stepSentence(t, act("select", { value: "Y" }))).toBe(
      "在「目标」选择 Y",
    );
    expect(stepSentence(t, act("select"))).toBe("在「目标」选择");
    expect(stepSentence(t, act("fill"))).toBe("在「目标」输入");
    // 没有专门文案的动作回落到「操作」（schema 现有动作都有专门文案，这里
    // 用一个不在枚举里的动作名钉住回退支）
    expect(stepSentence(t, act("swipe" as ActAction))).toBe("操作「目标」");
  });

  it("act 带 dialog：句尾接「，弹窗选「接受」/「取消」」（drag 也接）", () => {
    expect(
      stepSentence(t, {
        kind: "act",
        action: "click",
        locators: byRole("删除"),
        dialog: "accept",
      }),
    ).toBe("点击「删除」，弹窗选「接受」");
    expect(
      stepSentence(t, {
        kind: "act",
        action: "drag",
        locators: byRole("源"),
        to: byRole("目标"),
        dialog: "dismiss",
      }),
    ).toBe("把「源」拖到「目标」，弹窗选「取消」");
  });

  it("frames 非空且执行面消费 frames 时整句套「（框架内）」：在最外层（dialog 之外、not 之外）；frames 空数组不套", () => {
    expect(
      stepSentence(t, {
        kind: "act",
        action: "click",
        locators: byRole("删除"),
        dialog: "accept",
        frames,
      }),
    ).toBe("（框架内）点击「删除」，弹窗选「接受」");
    expect(
      stepSentence(
        t,
        expectStep({
          matcher: "visible",
          locators: byRole("提交"),
          not: true,
          frames,
        }),
      ),
    ).toBe("（框架内）不可见");
    expect(
      stepSentence(t, {
        kind: "act",
        action: "click",
        locators: byRole("x"),
        frames: [],
      }),
    ).toBe("点击「x」");
  });

  it("框架前缀按执行面是否消费 frames 把关（与摘要 framePrefix 同口径）：wait url 等不消费的形态带了 frames 也不套；wait selector 与带定位链的 act 才套", () => {
    // 两个夹具都恒带非空 frames（两层路径）——下面各句的差别只在形态
    const wait = (step: Extract<UitestStep, { kind: "wait" }>) => ({
      ...step,
      frames,
    });
    const framed = (step: Parameters<typeof expectStep>[0]) =>
      expectStep({ ...step, frames });
    // 不套：wait 的非 selector 各态（执行面忽略 frames）
    expect(
      stepSentence(t, wait({ kind: "wait", for: "url", url: "/done" })),
    ).toBe("等地址包含 /done");
    expect(
      stepSentence(t, wait({ kind: "wait", for: "timeout", ms: 500 })),
    ).toBe("等 500 毫秒");
    expect(stepSentence(t, wait({ kind: "wait", for: "networkidle" }))).toBe(
      "等网络空闲",
    );
    expect(
      stepSentence(
        t,
        wait({ kind: "wait", for: "netMock", urlPattern: "/api/x", times: 2 }),
      ),
    ).toBe("等「/api/x」命中 2 次");
    // 不套：expect 里 frames 被忽略的形态——url / title / dialog / download 与
    // 不带定位链的 screenshot（全视口视觉断言）
    expect(
      stepSentence(t, framed({ matcher: "url", args: { contains: "/home" } })),
    ).toBe("地址包含 /home");
    expect(
      stepSentence(t, framed({ matcher: "title", args: { text: "首页" } })),
    ).toBe("标题包含「首页」");
    expect(
      stepSentence(
        t,
        framed({ matcher: "dialog", args: { text: "确定删除？" } }),
      ),
    ).toBe("弹出提示包含「确定删除？」");
    expect(stepSentence(t, framed({ matcher: "download" }))).toBe("触发下载");
    expect(stepSentence(t, framed({ matcher: "screenshot" }))).toBe(
      "与基线截图一致",
    );
    // 套：同一个 framed 夹具、带定位链的 screenshot 是元素级截图（执行面在
    // frame 内解析定位链）——这句同时证明上面各句的夹具确实带着 frames
    expect(
      stepSentence(
        t,
        framed({ matcher: "screenshot", locators: byRole("图表") }),
      ),
    ).toBe("（框架内）与基线截图一致");
    // 套：wait(selector) 与带定位链的 act 消费 frames
    expect(
      stepSentence(
        t,
        wait({ kind: "wait", for: "selector", locators: byRole("完成") }),
      ),
    ).toBe("（框架内）等「完成」出现");
    expect(
      stepSentence(t, {
        kind: "act",
        action: "click",
        locators: byRole("删除"),
        frames,
      }),
    ).toBe("（框架内）点击「删除」");
    // extract 恒消费 frames
    expect(
      stepSentence(t, {
        kind: "extract",
        name: "订单号",
        schemaHint: "string",
        locators: byRole("订单"),
        frames,
      }),
    ).toBe("（框架内）抽取 订单号");
  });

  it("expect 的各断言短语；not 在句首加「不」；attr 的值缺省时是「存在」", () => {
    expect(stepSentence(t, expectStep({ matcher: "visible" }))).toBe("可见");
    expect(
      stepSentence(t, expectStep({ matcher: "value", args: { value: "abc" } })),
    ).toBe("值为 abc");
    expect(
      stepSentence(t, expectStep({ matcher: "title", args: { text: "首页" } })),
    ).toBe("标题包含「首页」");
    expect(stepSentence(t, expectStep({ matcher: "enabled" }))).toBe("已启用");
    expect(stepSentence(t, expectStep({ matcher: "editable" }))).toBe("可编辑");
    expect(stepSentence(t, expectStep({ matcher: "checked" }))).toBe("已勾选");
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "dialog", args: { text: "确定删除？" } }),
      ),
    ).toBe("弹出提示包含「确定删除？」");
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "download", args: { name: "*.csv" } }),
      ),
    ).toBe("触发下载「*.csv」");
    expect(stepSentence(t, expectStep({ matcher: "download" }))).toBe(
      "触发下载",
    );
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "text", args: { text: "欢迎" }, not: true }),
      ),
    ).toBe("不文本包含「欢迎」");
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "attr", args: { name: "disabled" }, not: true }),
      ),
    ).toBe("不属性 disabled 存在");
  });

  it("wait 的可选值缺省：没有定位链「等元素出现」、没有次数「等「…」命中」", () => {
    expect(stepSentence(t, { kind: "wait", for: "selector" })).toBe(
      "等元素出现",
    );
    // netMock：句子带上在等的那个请求（urlPattern）；没给次数只说「命中」
    expect(
      stepSentence(t, { kind: "wait", for: "netMock", urlPattern: "/api/x" }),
    ).toBe("等「/api/x」命中");
    expect(stepSentence(t, { kind: "wait", for: "timeout" })).toBe("等 0 毫秒");
  });

  it("screenshot 没有备注就是「截图」；loop / branch 的可选值缺省支；extract 没有定位链", () => {
    expect(stepSentence(t, { kind: "screenshot" })).toBe("截图");
    // over 与 count 二选一由 schema 的 refine 守（类型上两个都可选），这里
    // 钉住「都没给」的回退支
    expect(stepSentence(t, { kind: "loop", steps: [] })).toBe("循环");
    expect(
      stepSentence(t, {
        kind: "loop",
        over: "items",
        as: "item",
        steps: [],
      }),
    ).toBe("遍历 items");
    expect(
      stepSentence(t, {
        kind: "branch",
        condition: { left: "${token}", op: "exists" },
        then: [],
      }),
    ).toBe("分支：${token} exists");
    expect(
      stepSentence(t, {
        kind: "extract",
        name: "订单号",
        schemaHint: "string",
      }),
    ).toBe("抽取 订单号");
  });
});

describe("locatorLabel", () => {
  it("取定位链第一条的可访问名；没有名字显示选择器；没有定位链为 null", () => {
    expect(locatorLabel(byRole("查询"))).toBe("查询");
    expect(locatorLabel([{ by: "css", selector: "#submit" }])).toBe("#submit");
    expect(locatorLabel(undefined)).toBeNull();
    // 只看第一条（候选回退序的首选）
    expect(
      locatorLabel([byRole("查询")[0], { by: "css", selector: "#b" }]),
    ).toBe("查询");
  });

  it("六种定位各取自己的可读值：role 无名字回 role:<角色>，text / label / placeholder / testId / css", () => {
    expect(locatorLabel([{ by: "role", role: "button" }])).toBe("role:button");
    expect(locatorLabel([{ by: "role", role: "button", name: "" }])).toBe(
      "role:button",
    );
    expect(locatorLabel([{ by: "text", text: "登录" }])).toBe("登录");
    expect(locatorLabel([{ by: "label", label: "手机号" }])).toBe("手机号");
    expect(locatorLabel([{ by: "placeholder", text: "请输入" }])).toBe(
      "请输入",
    );
    expect(locatorLabel([{ by: "testId", id: "submit-btn" }])).toBe(
      "submit-btn",
    );
    expect(locatorLabel([])).toBeNull();
  });
});

describe("sentenceOmitsTarget（DR 批2 Task 6：句子里带不带目标）", () => {
  const omits = (step: UitestStep) => sentenceOmitsTarget(step);
  /** 带定位链的 act 夹具（drag 另带落点） */
  const act = (action: ActAction): UitestStep => ({
    kind: "act",
    action,
    locators: byRole("目标"),
    ...(action === "drag" ? { to: byRole("落点") } : {}),
  });

  it("断言与抽取恒不带目标；act 里只有 press / upload 不带", () => {
    for (const action of ACT_ACTIONS) {
      expect(omits(act(action))).toBe(
        action === "press" || action === "upload",
      );
    }
    expect(omits(expectStep({ matcher: "visible" }))).toBe(true);
    expect(
      omits(expectStep({ matcher: "url", args: { contains: "/x" } })),
    ).toBe(true);
    expect(
      omits({ kind: "extract", name: "订单号", schemaHint: "string" }),
    ).toBe(true);
  });

  it("其余 kind 不算：goto / wait（含 selector）/ screenshot / loop / branch", () => {
    expect(omits({ kind: "goto", url: "/login" })).toBe(false);
    expect(
      omits({ kind: "wait", for: "selector", locators: byRole("完成") }),
    ).toBe(false);
    expect(omits({ kind: "wait", for: "url", url: "/done" })).toBe(false);
    expect(omits({ kind: "screenshot" })).toBe(false);
    expect(omits({ kind: "loop", steps: [] })).toBe(false);
    expect(
      omits({
        kind: "branch",
        condition: { left: "${a}", op: "exists" },
        then: [],
      }),
    ).toBe(false);
  });

  it("与成品文案对得上：说不带目标的，句子里确实没有目标名；说带的，句子里有", () => {
    for (const action of ACT_ACTIONS) {
      const step = act(action);
      expect(stepSentence(t, step).includes("目标")).toBe(!omits(step));
    }
    // 断言 / 抽取带了定位链也不写目标
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "visible", locators: byRole("目标") }),
      ),
    ).not.toContain("目标");
    expect(
      stepSentence(t, {
        kind: "extract",
        name: "订单号",
        schemaHint: "string",
        locators: byRole("目标"),
      }),
    ).not.toContain("目标");
  });
});

/** AI 判定批 4（AJ30，spec 2026-12-31-uitest-llm-judgment）：expect ai 的
 *  断言句子——prompt 进句子（matcher → 参数键的对应单份在 expectArgKey，
 *  ai → prompt）；长 prompt 照 args 摘要的口径截断（40 字符 + 省略号）；
 *  ai 步不带目标（expect 同族）、执行面忽略 frames——带 frames 不套
 *  「（框架内）」（免定位 matcher，判据单份在 frames-usage） */
describe("expect ai 断言（AI 判定批 4，AJ30）", () => {
  it("prompt 进句子：「AI 断言：<prompt>」；没带 prompt 按空串；not 反转在句首", () => {
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "ai", args: { prompt: "页面显示登录成功" } }),
      ),
    ).toBe("AI 断言：页面显示登录成功");
    expect(stepSentence(t, expectStep({ matcher: "ai" }))).toBe("AI 断言：");
    expect(
      stepSentence(
        t,
        expectStep({
          matcher: "ai",
          args: { prompt: "页面显示登录成功" },
          not: true,
        }),
      ),
    ).toBe("不AI 断言：页面显示登录成功");
  });

  it("长 prompt 截断照 args 摘要口径：40 字符后接省略号（第 41 字符起不进句子）", () => {
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "ai", args: { prompt: "字".repeat(40) } }),
      ),
    ).toBe(`AI 断言：${"字".repeat(40)}`);
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "ai", args: { prompt: "字".repeat(41) } }),
      ),
    ).toBe(`AI 断言：${"字".repeat(40)}…`);
  });

  it("ai 步不带目标（sentenceOmitsTarget 的 expect 同族）；带 frames 不套「（框架内）」（免定位 matcher——执行面忽略 frames）", () => {
    expect(
      sentenceOmitsTarget(expectStep({ matcher: "ai", args: { prompt: "x" } })),
    ).toBe(true);
    expect(
      stepSentence(
        t,
        expectStep({ matcher: "ai", args: { prompt: "x" }, frames }),
      ),
    ).toBe("AI 断言：x");
  });
});
