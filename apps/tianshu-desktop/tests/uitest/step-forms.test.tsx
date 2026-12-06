// @vitest-environment jsdom
/**
 * step-forms 六 kind 表单分派 + LocatorChainEditor 定位链编辑回归
 * （编辑器第一批 Task 5，spec R1/R3 与 §5）：
 * - makeDefaultStep 六 kind 默认模板（R3——新增即刻可见可编辑，允许暂
 *   不完整，保存闸拦截在 StepsEditor）；
 * - stepIncompleteReason 完整度单源（§5）：返回 i18n key（reasonUrl 等，
 *   卡片层 `t(`uitest:editor.${reason}`)` 渲染）；expect 键约定与 driver
 *   对齐（text/contains/value/expected）；
 * - StepForm 受控产出：输入变更即 onChange 整步新对象（不可变）；可选
 *   字段（timeoutMs/not/value/note/ms/args 条目）空值=不写键（往返零
 *   改写）；action/matcher/for Select 枚举条件渲染值字段；
 * - LocatorChainEditor：hint 增删改、by 切换整行替换为新 by 空模板
 *   （不可迁移字段丢弃）、role 可访问名空=不写键、回退链说明文案。
 * fireEvent 驱动（user-event 未入依赖——本批零新依赖）；Radix Select
 * 交互照 plan-item-dialog.test.tsx 先例（pointerDown 展开 + click 选项）；
 * 真实 i18n（zh-CN）据文案断言；受控装配经 Harness 回灌（与真实父组件
 * 同语义）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import type { LocatorChain, UitestStep } from "@tianshu/core/uitest/schema";
import {
  firstIncompleteStep,
  makeDefaultStep,
  stepIncompleteReason,
  StepForm,
} from "../../src-react/domains/ai/uitest/components/editor/step-forms";
import { LocatorChainEditor } from "../../src-react/domains/ai/uitest/components/editor/locator-chain-editor";

// Radix Select 在 jsdom 的最小桩（plan-item-dialog.test 先例）：popper
// 定位依赖 ResizeObserver，触发器 pointerDown 分支依赖
// hasPointerCapture/scrollIntoView
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});

afterEach(cleanup);

/** 受控装配：变更上抛并回灌（与 StepsEditor 持步同语义），记录全部产出 */
function renderControlled<T>(
  initial: T,
  renderChild: (value: T, onChange: (next: T) => void) => ReactElement,
) {
  const produced: T[] = [];
  function Harness() {
    const [value, setValue] = useState(initial);
    const handleChange = (next: T) => {
      produced.push(next);
      setValue(next);
    };
    return renderChild(value, handleChange);
  }
  render(<Harness />);
  return { produced, last: () => produced[produced.length - 1] };
}

function renderStepForm(initial: UitestStep) {
  return renderControlled(initial, (step, onChange) => (
    <StepForm step={step} onChange={onChange} />
  ));
}

function renderChainEditor(initial: LocatorChain) {
  return renderControlled(initial, (chain, onChange) => (
    <LocatorChainEditor chain={chain} onChange={onChange} />
  ));
}

/** Radix Select 选项切换：mouse pointerDown 展开 + click 选中（先例同 plan-item-dialog） */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

describe("makeDefaultStep 默认模板（spec R3）", () => {
  it("六 kind 各产出对应模板", () => {
    expect(makeDefaultStep("goto")).toEqual({ kind: "goto", url: "/" });
    expect(makeDefaultStep("act")).toEqual({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "" }],
    });
    expect(makeDefaultStep("extract")).toEqual({
      kind: "extract",
      name: "",
      schemaHint: "",
    });
    expect(makeDefaultStep("expect")).toMatchObject({
      kind: "expect",
      matcher: "visible",
      locators: [],
      args: {},
    });
    expect(makeDefaultStep("wait")).toEqual({
      kind: "wait",
      for: "timeout",
      ms: 1000,
    });
    expect(makeDefaultStep("screenshot")).toEqual({ kind: "screenshot" });
  });
});

describe("stepIncompleteReason 完整度单源（spec §5）", () => {
  it("goto 空 url / act 空链 / act hint 值空 → 有原因（返回 i18n key）", () => {
    expect(stepIncompleteReason({ kind: "goto", url: "" })).toBe("reasonUrl");
    expect(
      stepIncompleteReason({ kind: "act", action: "click", locators: [] }),
    ).toBe("reasonLocators");
    expect(
      stepIncompleteReason({
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "" }],
      }),
    ).toBe("reasonLocatorValue");
  });

  it("expect 按 matcher 键约定：text 无 args.text / visible 无 locators → 有原因", () => {
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "text", args: {} }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "visible",
        locators: [],
        args: {},
      }),
    ).toBe("reasonLocators");
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "url", args: {} }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "count",
        locators: [{ by: "css", selector: ".item" }],
        args: {},
      }),
    ).toBe("reasonArg");
  });

  it("extract name/schemaHint 空 → 有原因", () => {
    expect(
      stepIncompleteReason({ kind: "extract", name: "", schemaHint: "s" }),
    ).toBe("reasonName");
    expect(
      stepIncompleteReason({ kind: "extract", name: "n", schemaHint: "" }),
    ).toBe("reasonSchemaHint");
  });

  it("wait 三分支：url 缺 url / timeout 缺正数 ms / selector 缺定位 → 有原因", () => {
    expect(stepIncompleteReason({ kind: "wait", for: "url" })).toBe(
      "reasonWait",
    );
    expect(stepIncompleteReason({ kind: "wait", for: "timeout", ms: 0 })).toBe(
      "reasonWait",
    );
    expect(
      stepIncompleteReason({ kind: "wait", for: "selector", locators: [] }),
    ).toBe("reasonLocators");
  });

  it("合法步 → null（含 expect 无 locators 的整页 body 兜底 / screenshot 恒通过）", () => {
    expect(stepIncompleteReason({ kind: "goto", url: "/x" })).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "act",
        action: "fill",
        locators: [{ by: "role", role: "textbox" }],
        value: "a",
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "extract",
        name: "pageTitle",
        schemaHint: "string",
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "text",
        args: { text: "成功" },
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "screenshot",
        args: {},
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "wait", for: "url", url: "/done" }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "wait", for: "timeout", ms: 1000 }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: ".x" }],
      }),
    ).toBeNull();
    expect(stepIncompleteReason({ kind: "screenshot" })).toBeNull();
  });
});

describe("firstIncompleteStep 首个不完整步检索（保存闸共用单源，第三批 Task 2）", () => {
  it("全完整 → null（含空数组）", () => {
    expect(firstIncompleteStep([])).toBeNull();
    expect(
      firstIncompleteStep([
        { kind: "goto", url: "/a" },
        { kind: "screenshot" },
      ]),
    ).toBeNull();
  });

  it("含不完整步 → 首个（0 基 index + reason 为 i18n key）", () => {
    expect(
      firstIncompleteStep([
        { kind: "goto", url: "/a" },
        { kind: "goto", url: "" },
        { kind: "act", action: "click", locators: [] },
      ]),
    ).toEqual({ index: 1, reason: "reasonUrl" });
  });
});

describe("StepForm goto", () => {
  it("url 输入产出整步新对象；timeout 空=不写键、填数=写数值键（往返零改写）", () => {
    const { last } = renderStepForm(makeDefaultStep("goto"));
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/login" },
    });
    expect(last()).toEqual({ kind: "goto", url: "/login" });
    fireEvent.change(screen.getByLabelText("超时（毫秒，可选）"), {
      target: { value: "5000" },
    });
    expect(last()).toEqual({
      kind: "goto",
      url: "/login",
      timeoutMs: 5000,
    });
    fireEvent.change(screen.getByLabelText("超时（毫秒，可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual({ kind: "goto", url: "/login" });
  });
});

describe("StepForm act", () => {
  it("action 切换 fill 出现输入值字段并产出 value 键（click/hover 无该字段）", async () => {
    const { last } = renderStepForm(makeDefaultStep("act"));
    expect(screen.queryByLabelText("输入值")).toBeNull();
    await selectOption(screen.getByLabelText("动作"), "fill");
    fireEvent.change(screen.getByLabelText("输入值"), {
      target: { value: "admin" },
    });
    expect(last()).toEqual({
      kind: "act",
      action: "fill",
      locators: [{ by: "css", selector: "" }],
      value: "admin",
    });
  });

  it("内嵌定位链编辑随表单更新 locators", () => {
    const { last } = renderStepForm(makeDefaultStep("act"));
    fireEvent.change(screen.getByLabelText("CSS 选择器"), {
      target: { value: "button.primary" },
    });
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "button.primary" }],
    });
  });
});

describe("StepForm expect（六 matcher 条件字段）", () => {
  it("matcher 切换 text → 期望文本输入并产出 args.text", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "text");
    fireEvent.change(screen.getByLabelText("期望文本"), {
      target: { value: "登录成功" },
    });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "text",
      locators: [],
      args: { text: "登录成功" },
    });
  });

  it("matcher url → URL 包含输入（字符串 args.contains）", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "url");
    fireEvent.change(screen.getByLabelText("URL 包含"), {
      target: { value: "/home" },
    });
    expect(last()).toMatchObject({
      matcher: "url",
      args: { contains: "/home" },
    });
  });

  it("matcher count → 期望数量数值 args.expected", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "count");
    fireEvent.change(screen.getByLabelText("期望数量"), {
      target: { value: "3" },
    });
    expect(last()).toMatchObject({
      matcher: "count",
      args: { expected: 3 },
    });
  });

  it("matcher value → 期望值输入（args.value）", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "value");
    fireEvent.change(screen.getByLabelText("期望值"), {
      target: { value: "admin" },
    });
    expect(last()).toMatchObject({
      matcher: "value",
      args: { value: "admin" },
    });
  });

  it("matcher screenshot → maxDiffRatio 数值输入、无定位链编辑", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "screenshot");
    expect(screen.queryByRole("button", { name: "添加定位" })).toBeNull();
    fireEvent.change(screen.getByLabelText("像素差异阈值（0-1）"), {
      target: { value: "0.05" },
    });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "screenshot",
      locators: [],
      args: { maxDiffRatio: 0.05 },
    });
  });

  it("not 开关：开=not:true，关=键剔除（空=不写键）", () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    fireEvent.click(screen.getByLabelText("反转（断言不匹配）"));
    expect(last()).toEqual({
      kind: "expect",
      matcher: "visible",
      locators: [],
      args: {},
      not: true,
    });
    fireEvent.click(screen.getByLabelText("反转（断言不匹配）"));
    expect(last()).toEqual({
      kind: "expect",
      matcher: "visible",
      locators: [],
      args: {},
    });
  });
});

describe("StepForm wait 三分支", () => {
  it("默认 timeout：等待时长数值可改", () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    fireEvent.change(screen.getByLabelText("等待时长（毫秒）"), {
      target: { value: "2500" },
    });
    expect(last()).toEqual({ kind: "wait", for: "timeout", ms: 2500 });
  });

  it("切 url：目标地址输入并产出 url 键（其余键保持）", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "url");
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/done" },
    });
    expect(last()).toEqual({
      kind: "wait",
      for: "url",
      ms: 1000,
      url: "/done",
    });
  });

  it("切 selector：定位链编辑出现并可添加", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "selector");
    fireEvent.click(screen.getByRole("button", { name: "添加定位" }));
    expect(last()).toEqual({
      kind: "wait",
      for: "selector",
      ms: 1000,
      locators: [{ by: "css", selector: "" }],
    });
  });
});

describe("StepForm extract / screenshot", () => {
  it("extract：抽取名与结构提示输入产出", () => {
    const { last } = renderStepForm(makeDefaultStep("extract"));
    fireEvent.change(screen.getByLabelText("抽取名"), {
      target: { value: "pageTitle" },
    });
    fireEvent.change(screen.getByLabelText("结构提示"), {
      target: { value: "string" },
    });
    expect(last()).toEqual({
      kind: "extract",
      name: "pageTitle",
      schemaHint: "string",
    });
  });

  it("screenshot：备注空=不写键，填=写键", () => {
    const { last } = renderStepForm(makeDefaultStep("screenshot"));
    fireEvent.change(screen.getByLabelText("备注（可选）"), {
      target: { value: "提交后留档" },
    });
    expect(last()).toEqual({ kind: "screenshot", note: "提交后留档" });
    fireEvent.change(screen.getByLabelText("备注（可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual({ kind: "screenshot" });
  });
});

describe("LocatorChainEditor（hint 增删改 + by 切换重置）", () => {
  it("hint 值编辑产出新链（原数组不被就地改写）", () => {
    const initial: LocatorChain = [{ by: "css", selector: "" }];
    const { last } = renderChainEditor(initial);
    fireEvent.change(screen.getByLabelText("CSS 选择器"), {
      target: { value: "button.primary" },
    });
    expect(last()).toEqual([{ by: "css", selector: "button.primary" }]);
    expect(initial).toEqual([{ by: "css", selector: "" }]);
  });

  it("添加定位：追加 css 空模板 hint", () => {
    const { last } = renderChainEditor([]);
    fireEvent.click(screen.getByRole("button", { name: "添加定位" }));
    expect(last()).toEqual([{ by: "css", selector: "" }]);
  });

  it("删行：指定行移除，其余保持", () => {
    const { last } = renderChainEditor([
      { by: "css", selector: ".a" },
      { by: "text", text: "提交" },
    ]);
    fireEvent.click(screen.getAllByRole("button", { name: "移除" })[0]);
    expect(last()).toEqual([{ by: "text", text: "提交" }]);
  });

  it("by 切换：整行替换为新 by 空模板（不可迁移字段丢弃是预期语义）", async () => {
    const { last } = renderChainEditor([{ by: "css", selector: ".a" }]);
    await selectOption(screen.getByTestId("locator-by"), "角色（role）");
    expect(last()).toEqual([{ by: "role", role: "" }]);
  });

  it("byRole 条件字段：可访问名可选（空=不写键）", () => {
    const { last } = renderChainEditor([{ by: "role", role: "button" }]);
    fireEvent.change(screen.getByLabelText("可访问名（可选）"), {
      target: { value: "提交" },
    });
    expect(last()).toEqual([{ by: "role", role: "button", name: "提交" }]);
    fireEvent.change(screen.getByLabelText("可访问名（可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual([{ by: "role", role: "button" }]);
  });

  it("回退链说明文案常驻", () => {
    renderChainEditor([]);
    expect(
      screen.getByText(
        "多条定位构成回退链：按序尝试，首个命中者生效（>> 分隔）",
      ),
    ).toBeTruthy();
  });
});
