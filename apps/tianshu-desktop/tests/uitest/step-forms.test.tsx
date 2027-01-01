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
 *   （不可迁移字段丢弃）、role 可访问名空=不写键、回退链说明文案；
 * - PA 批 3 Task 7（所在框架区块）：FramePathEditor 层级增删（追加空 css
 *   hint、删到最后一层 onChange(undefined)）、满 FRAME_PATH_MAX_DEPTH 层
 *   不出添加按钮、层内定位链回写；StepForm 四表单挂载（act 含 scroll——
 *   PA 批 4a 起 scroll 进 frame / extract / expect 定位类 / wait selector）；
 *   切换口径——act 动作之间切换一律保留 frames（PA 批 4a Task 8 起不再
 *   「切到 scroll 清全部」）；expect 切到 url / title 只清不完整的
 *   frames（完整路径的保留），切到 screenshot 保留（带 locators 的
 *   screenshot 是元素级截图）；wait 切到非 selector 态照 locators 的既有
 *   口径清、切回 selector 回填；停在这类形态时既有 frames 不动；删到
 *   最后一层删键、不留 undefined 值键；stepIncompleteReason 按
 *   framesGuardedByGate 查 frames（空层 reasonFrameLevel / 值空
 *   reasonFrameValue）——区块不显示的形态里只有带 locators 的 screenshot
 *   例外（闸照数据查）。PA 批 4a Task 8 追加见文件末尾 describe（动作
 *   枚举单份、drag 目标定位链、scroll 进 frame）；PA 批 4b Task 8 追加见
 *   文件末尾 describe（upload 的文件列表与完整度、选取本机文件并入、
 *   对话框非模态下的防重入与迟到结果）；PA 批 4b 合并后补充修复（台账
 *   P3-12）追加 stepsDraftError 一组（表单模式草稿过 schema）；PA 批 4c
 *   Task 6 追加见文件末尾 describe（act 的对话框处理下拉、expect 的 dialog /
 *   download 两个 matcher 的表单与完整度、四条新文案的 en-US）。
 * fireEvent 驱动（user-event 未入依赖——本批零新依赖）；Radix Select
 * 交互照 plan-item-dialog.test.tsx 先例（pointerDown 展开 + click 选项）；
 * jest-dom 同样未入依赖（toHaveTextContent 不可用）——文案断言走
 * getByText 或直读 textContent；真实 i18n（zh-CN）据文案断言；受控装配
 * 经 Harness 回灌（与真实父组件同语义）。sonner mock 照
 * steps-editor.test 先例断言 toast.error（PA 批 4b）。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
// 真实 i18n（zh-CN）——副作用导入供组件渲染；默认导入供纯函数用例渲染 toast 文案
import i18n from "../../src-react/i18n";
import type {
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import { ACT_ACTIONS } from "@tianshu/core/uitest/schema";
import { UPLOAD_CONTENT_OMITTED } from "@tianshu/core/uitest/upload";
import type {
  UitestUploadFile,
  UitestUploadPickResult,
} from "@tianshu/core/uitest/upload";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  firstIncompleteStep,
  makeDefaultStep,
  stepIncompleteReason,
  stepsDraftError,
  StepForm,
} from "../../src-react/domains/ai/uitest/components/editor/step-forms";
import { FramePathEditor } from "../../src-react/domains/ai/uitest/components/editor/frame-path-editor";
import { LocatorChainEditor } from "../../src-react/domains/ai/uitest/components/editor/locator-chain-editor";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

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

afterEach(() => {
  cleanup();
  vi.mocked(toast.error).mockReset();
  // 选取通道的 spyOn 逐条还原，不漏到后面的用例
  vi.restoreAllMocks();
});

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

/** 批7 块结构化编辑：loop/branch 模板、块级完整度（R3 不递归）与
 *  firstIncompleteStep 递归化（保存闸定位到块内子步——index=顶层块
 *  index、reason=块内首个不完整子步键、childIndex 可选精确标注） */
describe("makeDefaultStep 块 kind 默认模板（批7 R2：保持现款形状）", () => {
  it("loop = count:2 固定次数源、无 over 键；branch = condition 缺省 eq + 显式 else:[]", () => {
    expect(makeDefaultStep("loop")).toEqual({
      kind: "loop",
      count: 2,
      steps: [],
    });
    expect(makeDefaultStep("branch")).toEqual({
      kind: "branch",
      condition: { left: "", op: "eq", right: "" },
      then: [],
      else: [],
    });
  });
});

describe("stepIncompleteReason 块级完整度（批7 R3：卡片级不递归子步）", () => {
  const OK_CHILD: UitestStep = { kind: "goto", url: "/a" };

  it("loop：源缺（over/count 皆无）/ 源空串 / 块空 → 块级原因；子步不完整不归块卡红边", () => {
    expect(stepIncompleteReason({ kind: "loop", steps: [] })).toBe(
      "reasonLoopSource",
    );
    expect(stepIncompleteReason({ kind: "loop", count: 2, steps: [] })).toBe(
      "reasonBlockSteps",
    );
    expect(
      stepIncompleteReason({ kind: "loop", over: "", steps: [OK_CHILD] }),
    ).toBe("reasonLoopSource");
    // R3：子步缺 url 不影响块卡自身完整度（递归归 firstIncompleteStep）
    expect(
      stepIncompleteReason({
        kind: "loop",
        over: "items",
        steps: [{ kind: "goto", url: "" }],
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "loop", over: "items", steps: [OK_CHILD] }),
    ).toBeNull();
  });

  it("branch：条件左值空 / then 空 → 块级原因；else 空合法", () => {
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "", op: "eq", right: "x" },
        then: [OK_CHILD],
      }),
    ).toBe("reasonBranchCondition");
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "${flag}", op: "exists" },
        then: [],
      }),
    ).toBe("reasonBlockSteps");
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "a", op: "eq", right: "b" },
        then: [OK_CHILD],
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "a", op: "eq", right: "b" },
        then: [OK_CHILD],
        else: [],
      }),
    ).toBeNull();
  });

  /** 批8 Task 2 F3：branch op≠exists 右值必填入闸——runner right ?? ""
   * 空右值静默走 else 的前置镜像（exists 不带右值合法；插在 left 检查
   * 后、then 检查前——右值缺失优先于块空报告） */
  it("branch 右值（F3）：op≠exists 空/全空白右值 → reasonBranchRight；有值或 exists → 完整", () => {
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "x", op: "eq", right: "" },
        then: [OK_CHILD],
      }),
    ).toBe("reasonBranchRight");
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "x", op: "eq", right: "y" },
        then: [OK_CHILD],
      }),
    ).toBeNull();
    // exists 不带右值合法（切 exists 时表单整替剔 right 键）
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "x", op: "exists" },
        then: [OK_CHILD],
      }),
    ).toBeNull();
    // 全空白串与空串同判（trim 后长度 0）
    expect(
      stepIncompleteReason({
        kind: "branch",
        condition: { left: "x", op: "eq", right: "   " },
        then: [OK_CHILD],
      }),
    ).toBe("reasonBranchRight");
  });

  /** fix round R1 P2-1：count 1-100 整数边界镜像（schema zod
   *  int().min(1).max(100) 的前置闸层镜像——防 serializeSteps 纯
   *  stringify 落库假绿、重放才拒收） */
  it("loop count 边界（P2-1）：0 / 500 / 2.5 → reasonLoopCount；1 / 100 合法", () => {
    expect(
      stepIncompleteReason({ kind: "loop", count: 0, steps: [OK_CHILD] }),
    ).toBe("reasonLoopCount");
    expect(
      stepIncompleteReason({ kind: "loop", count: 500, steps: [OK_CHILD] }),
    ).toBe("reasonLoopCount");
    expect(
      stepIncompleteReason({ kind: "loop", count: 2.5, steps: [OK_CHILD] }),
    ).toBe("reasonLoopCount");
    expect(
      stepIncompleteReason({ kind: "loop", count: 1, steps: [OK_CHILD] }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "loop", count: 100, steps: [OK_CHILD] }),
    ).toBeNull();
    // firstIncompleteStep 复用 stepIncompleteReason——闸层递归链自动生效
    expect(
      firstIncompleteStep([{ kind: "loop", count: 500, steps: [OK_CHILD] }]),
    ).toEqual({ index: 0, reason: "reasonLoopCount" });
  });
});

describe("firstIncompleteStep 块递归（批7：保存闸定位到块内子步）", () => {
  it("loop 块内子步不完整 → 顶层块 index + 子步 reason + childIndex", () => {
    expect(
      firstIncompleteStep([
        { kind: "goto", url: "/a" },
        {
          kind: "loop",
          over: "items",
          steps: [{ kind: "screenshot" }, { kind: "goto", url: "" }],
        },
      ]),
    ).toEqual({ index: 1, reason: "reasonUrl", childIndex: 1 });
  });

  it("branch 两臂递归：then 完整、else 子步不完整 → 命中 else 子步", () => {
    expect(
      firstIncompleteStep([
        {
          kind: "branch",
          condition: { left: "${flag}", op: "exists" },
          then: [{ kind: "goto", url: "/a" }],
          else: [{ kind: "act", action: "click", locators: [] }],
        },
      ]),
    ).toEqual({ index: 0, reason: "reasonLocators", childIndex: 0 });
  });

  it("块自身不完整优先返回（块级 reason、无 childIndex）", () => {
    expect(
      firstIncompleteStep([
        { kind: "loop", steps: [{ kind: "goto", url: "" }] },
      ]),
    ).toEqual({ index: 0, reason: "reasonLoopSource" });
  });

  it("块完整且子步全完整 → null（else 臂缺席亦通过）", () => {
    expect(
      firstIncompleteStep([
        { kind: "loop", count: 2, steps: [{ kind: "goto", url: "/a" }] },
      ]),
    ).toBeNull();
    expect(
      firstIncompleteStep([
        {
          kind: "branch",
          condition: { left: "a", op: "eq", right: "b" },
          then: [{ kind: "screenshot" }],
        },
      ]),
    ).toBeNull();
  });
});

/** PA 批 4b 合并后补充修复（台账 P3-12）：表单模式草稿的 schema 校验——
 *  完整度闸（stepIncompleteReason）判完整、却过不了 schema 的步骤由
 *  stepsDraftError 拦下（两处表单模式保存点在完整度闸之后过一遍
 *  parseSteps）。原因取 core parseSteps 的报错原文，这里只钉其中出自
 *  schema 的那一段——证明拒收的是 schema，不是闸的镜像规则 */
describe("stepsDraftError 表单模式草稿过 schema（PA 批 4b 合并后补充修复）", () => {
  const upload = (
    files: Array<{ name: string; content: string }>,
  ): UitestStep => ({
    kind: "act",
    action: "upload",
    locators: [{ by: "css", selector: "#file" }],
    files,
  });

  it("过得了 schema → null（含空数组与块内步骤）", () => {
    expect(stepsDraftError([])).toBeNull();
    expect(
      stepsDraftError([
        upload([{ name: "a.csv", content: "x" }]),
        { kind: "loop", count: 2, steps: [{ kind: "screenshot" }] },
      ]),
    ).toBeNull();
  });

  it("闸放行、schema 拒收的 upload 步 → parseSteps 的原因：文件名含 / 或反斜杠、内容超限", () => {
    for (const name of ["docs/a.csv", "docs\\a.csv"]) {
      const step = upload([{ name, content: "x" }]);
      expect(firstIncompleteStep([step])).toBeNull();
      expect(stepsDraftError([step])).toContain("上传文件的 name 须是纯文件名");
    }
    // 单文件上限 128,000 字符
    const over = upload([{ name: "a.txt", content: "x".repeat(128_001) }]);
    expect(firstIncompleteStep([over])).toBeNull();
    expect(stepsDraftError([over])).toContain("单个上传文件的内容不能超过");
    // 单步合计上限 256,000——三个文件各自都在单文件上限内
    const sum = upload([
      { name: "a.txt", content: "x".repeat(100_000) },
      { name: "b.txt", content: "x".repeat(100_000) },
      { name: "c.txt", content: "x".repeat(100_000) },
    ]);
    expect(firstIncompleteStep([sum])).toBeNull();
    expect(stepsDraftError([sum])).toContain("upload 一步的内容合计不能超过");
  });

  it("带 frames 又带 maskLocators 的 screenshot 断言（台账 P2-10 (g)）→ parseSteps 的原因", () => {
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: [{ by: "css", selector: "#card" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      maskLocators: [[{ by: "css", selector: "#clock" }]],
      args: {},
    };
    expect(firstIncompleteStep([step])).toBeNull();
    expect(stepsDraftError([step])).toContain(
      "带 frames 的断言不支持 maskLocators",
    );
  });

  it("步数上限（MAX_STEPS，台账 P3-12 连带）：恰 200 步 → null；201 步 → parseSteps 的原因", () => {
    const goto = (): UitestStep => ({ kind: "goto", url: "/a" });
    const twoHundred = Array.from({ length: 200 }, goto);
    expect(stepsDraftError(twoHundred)).toBeNull();
    const over = [...twoHundred, goto()];
    // 完整度闸不看步数——拦下的只有 schema
    expect(firstIncompleteStep(over)).toBeNull();
    const reason = stepsDraftError(over);
    expect(reason).not.toBeNull();
    expect(reason).toContain("uitest 步骤校验失败");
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

  it("切 url：目标地址输入并产出 url 键、清 timeout 态 ms 残留（批8 F2）", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "url");
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/done" },
    });
    expect(last()).toEqual({
      kind: "wait",
      for: "url",
      url: "/done",
    });
  });

  it("切 selector：定位链编辑出现并可添加、清 timeout 态 ms 残留（批8 F2）", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "selector");
    fireEvent.click(screen.getByRole("button", { name: "添加定位" }));
    expect(last()).toEqual({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "" }],
    });
  });
});

/** 批7 Task 2：表单枚举与键约定对齐 schema/driver——EXPECT_MATCHERS 补至
 *  schema zod 枚举 11 项（PA 批 4c Task 6 起随 schema 扩到 13 项：末尾
 *  dialog / download 两个事件断言；AI 判定批 4（AJ22）起随 schema 加 ai
 *  扩到 14 项）、WAIT_TARGETS 补至 5 项；attr 必需键
 *  收窄 ["name"]（R6 裁定=driver REQUIRED_ARG_KEY 同款：value 可选，缺省
 *  存在性断言——表单 value 可选输入空值保存剔键）；wait netMock 态附加
 *  urlPattern/times 两输入（driver urlPattern 缺失快速抛错 → 完整度闸前置
 *  镜像；times 缺省 1 可选）。 */
describe("批7 枚举对齐：Select 选项 = schema zod 枚举全集", () => {
  it("expect matcher 选项 14 项且 DOM 序 = schema.ts expect 枚举序（批 4 末尾加 ai）", async () => {
    renderStepForm(makeDefaultStep("expect"));
    fireEvent.pointerDown(screen.getByLabelText("断言类型"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    // fix round R1 P3-1：findAllByRole 取 DOM 序——既证在场全集也证同序
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(14);
    expect(options.map((option) => option.textContent)).toEqual([
      "text",
      "visible",
      "url",
      "value",
      "count",
      "attr",
      "title",
      "enabled",
      "editable",
      "checked",
      "screenshot",
      "dialog",
      "download",
      "ai",
    ]);
  });

  it("wait target 选项 5 项且 DOM 序 = schema.ts wait 枚举序", async () => {
    renderStepForm(makeDefaultStep("wait"));
    fireEvent.pointerDown(screen.getByLabelText("等待类型"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(5);
    expect(options.map((option) => option.textContent)).toEqual([
      "selector",
      "url",
      "timeout",
      "netMock",
      "networkidle",
    ]);
  });
});

describe("expect attr 必需键收窄（批7 R6：driver REQUIRED_ARG_KEY 同款）", () => {
  it("完整度：args.name 在场即完整（value 缺席=存在性断言）；name 缺 → reasonArg", () => {
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "attr",
        locators: [{ by: "css", selector: "a.link" }],
        args: { name: "href" },
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "attr",
        locators: [{ by: "css", selector: "a.link" }],
        args: { value: "/x" },
      }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "attr",
        locators: [{ by: "css", selector: "a.link" }],
        args: {},
      }),
    ).toBe("reasonArg");
  });

  it("表单：属性名输入产出 args.name；属性值可选（填=写键、空=键剔除）", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "attr");
    fireEvent.change(screen.getByLabelText("属性名"), {
      target: { value: "data-state" },
    });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "attr",
      locators: [],
      args: { name: "data-state" },
    });
    fireEvent.change(screen.getByLabelText("属性值（可选）"), {
      target: { value: "active" },
    });
    expect(last()).toMatchObject({
      args: { name: "data-state", value: "active" },
    });
    fireEvent.change(screen.getByLabelText("属性值（可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "attr",
      locators: [],
      args: { name: "data-state" },
    });
  });
});

describe("expect 新增 matcher 表单（title/enabled/editable/checked）", () => {
  it("title → 期望文本输入（args.text）且无定位链（页面标题断言豁免定位）", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    await selectOption(screen.getByLabelText("断言类型"), "title");
    expect(screen.queryByRole("button", { name: "添加定位" })).toBeNull();
    fireEvent.change(screen.getByLabelText("期望文本"), {
      target: { value: "控制台" },
    });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "title",
      locators: [],
      args: { text: "控制台" },
    });
  });

  it("enabled/editable/checked → 无参输入、定位链在场（否定态走 not 反转）", async () => {
    const { last } = renderStepForm(makeDefaultStep("expect"));
    for (const matcher of ["enabled", "editable", "checked"]) {
      await selectOption(screen.getByLabelText("断言类型"), matcher);
      expect(screen.getByRole("button", { name: "添加定位" })).toBeTruthy();
    }
    expect(last()).toEqual({
      kind: "expect",
      matcher: "checked",
      locators: [],
      args: {},
    });
  });

  it("完整度：title 缺 args.text → reasonArg；enabled 无参 + 定位即完整", () => {
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "title", args: {} }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "enabled",
        locators: [{ by: "css", selector: "button" }],
        args: {},
      }),
    ).toBeNull();
  });
});

describe("StepForm wait netMock/networkidle（批7 Task 2：EN4 两新态落地）", () => {
  it("切 netMock：URL 匹配模式输入产出 urlPattern；命中次数数值可选（空=不写键）；清 timeout 态 ms 残留（批8 F2）", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "netMock");
    fireEvent.change(screen.getByLabelText("URL 匹配模式"), {
      target: { value: "**/api/items" },
    });
    expect(last()).toEqual({
      kind: "wait",
      for: "netMock",
      urlPattern: "**/api/items",
    });
    fireEvent.change(screen.getByLabelText("命中次数（可选）"), {
      target: { value: "3" },
    });
    expect(last()).toEqual({
      kind: "wait",
      for: "netMock",
      urlPattern: "**/api/items",
      times: 3,
    });
    fireEvent.change(screen.getByLabelText("命中次数（可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual({
      kind: "wait",
      for: "netMock",
      urlPattern: "**/api/items",
    });
    fireEvent.change(screen.getByLabelText("URL 匹配模式"), {
      target: { value: "" },
    });
    expect(last()).toEqual({ kind: "wait", for: "netMock" });
  });

  it("切 networkidle：无 url/ms/urlPattern/times 输入、无定位链编辑", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "networkidle");
    expect(screen.queryByLabelText("目标地址")).toBeNull();
    expect(screen.queryByLabelText("等待时长（毫秒）")).toBeNull();
    expect(screen.queryByLabelText("URL 匹配模式")).toBeNull();
    expect(screen.queryByLabelText("命中次数（可选）")).toBeNull();
    expect(screen.queryByRole("button", { name: "添加定位" })).toBeNull();
    expect(last()).toEqual({ kind: "wait", for: "networkidle" });
  });

  it("完整度：netMock 缺 urlPattern → reasonWait（driver 快速抛错前置镜像）；networkidle 恒通过", () => {
    expect(stepIncompleteReason({ kind: "wait", for: "netMock" })).toBe(
      "reasonWait",
    );
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api",
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "wait", for: "networkidle" }),
    ).toBeNull();
  });

  /** fix round R1 P2：wait netMock times int≥1 边界镜像入闸（schema zod
   *  int().min(1) 前置——照 Task 1 fix R1 reasonLoopCount 同款模式：防
   *  serializeSteps 纯 stringify 落库假绿、重放才被 schema 拒收） */
  it("完整度 times 边界（P2）：0 / 2.5 → reasonWaitTimes；1 / 5 合法；缺席走缺省 1 亦合法", () => {
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api",
        times: 0,
      }),
    ).toBe("reasonWaitTimes");
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api",
        times: 2.5,
      }),
    ).toBe("reasonWaitTimes");
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api",
        times: 1,
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api",
        times: 5,
      }),
    ).toBeNull();
    // firstIncompleteStep 复用 stepIncompleteReason——保存闸链路自动生效
    expect(
      firstIncompleteStep([
        { kind: "wait", for: "netMock", urlPattern: "/api", times: 0 },
      ]),
    ).toEqual({ index: 0, reason: "reasonWaitTimes" });
  });
});

/** 批8 Task 2 F2：wait target 切换互斥清旧态附加键（LoopForm 源切换
 * 同构语义）——切走态的附加键（locators/url/ms/urlPattern/times）不
 * 残留进产物（编辑器产物即序列化输入——Task 0 D-f 裁定口径，受控
 * Harness last() 整对象断言 + not.toHaveProperty 逐键钉新语义） */
describe("StepForm wait target 切换清残留键（批8 F2）", () => {
  it("timeout(ms) 切 networkidle → 产物无 ms/url/locators/urlPattern/times 任何附加键", async () => {
    const { last } = renderStepForm({ kind: "wait", for: "timeout", ms: 1000 });
    await selectOption(screen.getByLabelText("等待类型"), "networkidle");
    const produced = last();
    expect(produced).toEqual({ kind: "wait", for: "networkidle" });
    expect(produced).not.toHaveProperty("ms");
    expect(produced).not.toHaveProperty("url");
    expect(produced).not.toHaveProperty("locators");
    expect(produced).not.toHaveProperty("urlPattern");
    expect(produced).not.toHaveProperty("times");
  });

  it("切 netMock 填 urlPattern → 再切 url：无 urlPattern/times 残留", async () => {
    const { last } = renderStepForm(makeDefaultStep("wait"));
    await selectOption(screen.getByLabelText("等待类型"), "netMock");
    fireEvent.change(screen.getByLabelText("URL 匹配模式"), {
      target: { value: "**/api/items" },
    });
    await selectOption(screen.getByLabelText("等待类型"), "url");
    expect(last()).toEqual({ kind: "wait", for: "url" });
    expect(last()).not.toHaveProperty("urlPattern");
    expect(last()).not.toHaveProperty("times");
  });

  it("url(填 url) 切回 timeout → 无 url 残留（timeout 目标态回填行覆盖）", async () => {
    const { last } = renderStepForm({ kind: "wait", for: "url", url: "/done" });
    await selectOption(screen.getByLabelText("等待类型"), "timeout");
    expect(last()).toEqual({ kind: "wait", for: "timeout" });
    expect(last()).not.toHaveProperty("url");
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

/** 批7 LoopForm：over/count 二选一不变式（切换互斥清对方键——
 *  withOptionalKey）、as 可选键；块内子列表为 StepListEditor depth+1
 *  （添加/编辑回写整步对象经 onChange 上抛） */
describe("StepForm loop（over/count 二选一不变式）", () => {
  it("默认固定次数：切「遍历变量」清 count 写 over；切回清 over 写 count 缺省 2；次数可改", async () => {
    const { last } = renderStepForm(makeDefaultStep("loop"));
    await selectOption(screen.getByLabelText("循环源"), "遍历变量");
    expect(last()).toEqual({ kind: "loop", over: "", steps: [] });
    fireEvent.change(screen.getByLabelText("变量名"), {
      target: { value: "items" },
    });
    expect(last()).toEqual({ kind: "loop", over: "items", steps: [] });
    await selectOption(screen.getByLabelText("循环源"), "固定次数");
    expect(last()).toEqual({ kind: "loop", count: 2, steps: [] });
    fireEvent.change(screen.getByLabelText("循环次数"), {
      target: { value: "5" },
    });
    expect(last()).toEqual({ kind: "loop", count: 5, steps: [] });
  });

  it("as 可选：填写写键、清空删键（缺省 item 占位提示在场）", () => {
    const { last } = renderStepForm({ kind: "loop", over: "items", steps: [] });
    expect(screen.getByPlaceholderText("缺省 item")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("元素变量名（可选）"), {
      target: { value: "row" },
    });
    expect(last()).toEqual({
      kind: "loop",
      over: "items",
      as: "row",
      steps: [],
    });
    fireEvent.change(screen.getByLabelText("元素变量名（可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual({ kind: "loop", over: "items", steps: [] });
  });

  it("子步列表：块内「添加步骤」入 steps（回写整步对象）", async () => {
    const { last } = renderStepForm({
      kind: "loop",
      over: "items",
      steps: [{ kind: "goto", url: "/a" }],
    });
    // 块内子卡在场（StepForm 直挂无顶层工具条：添加步骤按钮唯一）
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    const subAdd = screen.getByRole("button", { name: "添加步骤" });
    fireEvent.pointerDown(subAdd, { button: 0 });
    fireEvent.click(subAdd);
    fireEvent.click(await screen.findByRole("menuitem", { name: "截图" }));
    expect(last()).toEqual({
      kind: "loop",
      over: "items",
      steps: [{ kind: "goto", url: "/a" }, { kind: "screenshot" }],
    });
  });

  it("子步表单编辑回写：展开子卡改 url 产出整块新对象", () => {
    const { last } = renderStepForm({
      kind: "loop",
      over: "items",
      steps: [{ kind: "goto", url: "/a" }],
    });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/b" },
    });
    expect(last()).toEqual({
      kind: "loop",
      over: "items",
      steps: [{ kind: "goto", url: "/b" }],
    });
  });
});

/** 批7 BranchForm：条件三要素（op=exists 时 right 隐藏且切走清键、
 *  左值 ${var} 形态占位提示）、then/else 两臂子列表独立回写（else 清空
 *  后不写键——withOptionalKey） */
describe("StepForm branch（条件三要素 + then/else 两臂）", () => {
  it("left/op 编辑产出 condition；op=exists 时 right 隐藏且键剔除、左值 ${var} 占位提示", async () => {
    const { last } = renderStepForm(makeDefaultStep("branch"));
    fireEvent.change(screen.getByLabelText("条件左值"), {
      target: { value: "${flag}" },
    });
    expect(last()).toMatchObject({
      condition: { left: "${flag}", op: "eq", right: "" },
    });
    await selectOption(screen.getByLabelText("比较符"), "exists");
    // exists：right 输入隐藏 + 键剔除
    expect(screen.queryByLabelText("条件右值")).toBeNull();
    expect(last()).toEqual({
      kind: "branch",
      condition: { left: "${flag}", op: "exists" },
      then: [],
      else: [],
    });
    expect(
      screen.getByPlaceholderText(
        "exists 判断变量存在：左值用 ${var} 整体形态，不插值",
      ),
    ).toBeTruthy();
    await selectOption(screen.getByLabelText("比较符"), "contains");
    fireEvent.change(screen.getByLabelText("条件右值"), {
      target: { value: "admin" },
    });
    expect(last()).toMatchObject({
      condition: { left: "${flag}", op: "contains", right: "admin" },
    });
    fireEvent.change(screen.getByLabelText("条件右值"), {
      target: { value: "" },
    });
    const cleared = last();
    if (cleared.kind !== "branch") throw new Error("expected branch step");
    expect(cleared.condition).not.toHaveProperty("right");
    expect(cleared.condition).toEqual({ left: "${flag}", op: "contains" });
  });

  it("then/else 两臂子列表独立回写；else 清空后不写键（withOptionalKey）", async () => {
    const initial: UitestStep = {
      kind: "branch",
      condition: { left: "a", op: "eq", right: "b" },
      then: [{ kind: "goto", url: "/a" }],
      else: [],
    };
    const { last } = renderStepForm(initial);
    // 两臂各持一个「添加步骤」菜单（文档序：then 在前 else 在后）
    let addButtons = screen.getAllByRole("button", { name: "添加步骤" });
    expect(addButtons).toHaveLength(2);
    fireEvent.pointerDown(addButtons[0], { button: 0 });
    fireEvent.click(addButtons[0]);
    fireEvent.click(await screen.findByRole("menuitem", { name: "截图" }));
    expect(last()).toEqual({
      kind: "branch",
      condition: { left: "a", op: "eq", right: "b" },
      then: [{ kind: "goto", url: "/a" }, { kind: "screenshot" }],
      else: [],
    });
    addButtons = screen.getAllByRole("button", { name: "添加步骤" });
    fireEvent.pointerDown(addButtons[1], { button: 0 });
    fireEvent.click(addButtons[1]);
    fireEvent.click(await screen.findByRole("menuitem", { name: "等待" }));
    expect(last()).toEqual({
      kind: "branch",
      condition: { left: "a", op: "eq", right: "b" },
      then: [{ kind: "goto", url: "/a" }, { kind: "screenshot" }],
      else: [{ kind: "wait", for: "timeout", ms: 1000 }],
    });
    // 删 else 内子步 → else 键剔除（空数组不写键；then 臂不受扰）
    const deleteButtons = screen.getAllByRole("button", { name: "删除此步" });
    expect(deleteButtons).toHaveLength(3);
    fireEvent.click(deleteButtons[2]);
    expect(last()).toEqual({
      kind: "branch",
      condition: { left: "a", op: "eq", right: "b" },
      then: [{ kind: "goto", url: "/a" }, { kind: "screenshot" }],
    });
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

describe("FramePathEditor（所在框架区块）", () => {
  function renderFrameEditor(initial: FramePath) {
    return renderControlled<FramePath | undefined>(
      initial,
      (value, onChange) => (
        <FramePathEditor frames={value ?? []} onChange={onChange} />
      ),
    );
  }

  it("无层：只有「添加框架层」按钮，没有层级块", () => {
    renderFrameEditor([]);
    expect(screen.queryByTestId("frame-level")).toBeNull();
    expect(screen.getByText("所在框架")).toBeTruthy();
    expect(screen.getByTestId("frame-level-add").textContent).toBe(
      "添加框架层",
    );
    expect(
      screen.getByText("自外向内，每层指向一个 iframe 元素；不填为主页面"),
    ).toBeTruthy();
  });

  it("添加框架层追加一层空的 css hint；删到最后一层 → onChange(undefined)", () => {
    const { produced, last } = renderFrameEditor([
      [{ by: "css", selector: "#outer" }],
    ]);
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(last()).toEqual([
      [{ by: "css", selector: "#outer" }],
      [{ by: "css", selector: "" }],
    ]);
    fireEvent.click(screen.getAllByTestId("frame-level-remove")[0]);
    expect(last()).toEqual([[{ by: "css", selector: "" }]]);
    fireEvent.click(screen.getAllByTestId("frame-level-remove")[0]);
    expect(last()).toBeUndefined();
    expect(produced).toHaveLength(3);
  });

  it("已满 FRAME_PATH_MAX_DEPTH 层 → 不再出现添加按钮", () => {
    renderFrameEditor([
      [{ by: "css", selector: "#a" }],
      [{ by: "css", selector: "#b" }],
      [{ by: "css", selector: "#c" }],
    ]);
    expect(screen.getAllByTestId("frame-level")).toHaveLength(3);
    expect(screen.queryByTestId("frame-level-add")).toBeNull();
    expect(screen.getByText("第 1 层")).toBeTruthy();
    expect(screen.getByText("第 3 层")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "移除框架层" })).toHaveLength(
      3,
    );
  });

  it("层内定位链经 LocatorChainEditor 回写该层，其余层不动", () => {
    const { last } = renderFrameEditor([
      [{ by: "css", selector: "#a" }],
      [{ by: "css", selector: "#b" }],
    ]);
    const row = screen.getAllByTestId("locator-hint-row")[1];
    fireEvent.change(row.querySelector("input") as HTMLInputElement, {
      target: { value: "#c" },
    });
    expect(last()).toEqual([
      [{ by: "css", selector: "#a" }],
      [{ by: "css", selector: "#c" }],
    ]);
  });
});

describe("StepForm 所在框架区块（PA 批 3）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });

  it("act：点「添加框架层」产出 frames；删到最后一层删 frames 键", () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
    });
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#b")],
      frames: [[css("")]],
    });
    fireEvent.click(screen.getByTestId("frame-level-remove"));
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#b")],
    });
    // 删的是键，不是留下 frames: undefined（toEqual 分不出两者）
    expect(last()).not.toHaveProperty("frames");
  });

  it("act scroll 也出区块；从 click 切到 scroll 保留 frames（PA 批 4a：scroll 进 frame）", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
    await selectOption(screen.getByLabelText("动作"), "scroll");
    expect(last()).toEqual({
      kind: "act",
      action: "scroll",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });

  it("act 停在 scroll 时既有 frames 不动（改 value 不丢）", () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "scroll",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    // 改 value 不动 frames（PA 批 4a 起 scroll 也出区块）：按受控产出断言
    fireEvent.change(screen.getByLabelText("输入值"), {
      target: { value: "300" },
    });
    expect(last()).toEqual({
      kind: "act",
      action: "scroll",
      locators: [css("#b")],
      value: "300",
      frames: [[css("#outer")]],
    });
  });

  it("act scroll → click：保留 frames", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "scroll",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("动作"), "click");
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });

  it("act 动作之间切换保留 frames（click → fill；scroll 的往返见本组另两条）", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("动作"), "fill");
    expect(last()).toEqual({
      kind: "act",
      action: "fill",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
  });

  it("expect 定位类之间切换保留 frames；完整的 frames 切到 url / title 保留", async () => {
    const visible = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "text");
    expect(visible.last()).toEqual({
      kind: "expect",
      matcher: "text",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    // 切到不触达定位的 matcher：完整的路径保留（运行与摘要忽略它，切回
    // 定位类即恢复——误切再切回不必重填）
    await selectOption(screen.getByLabelText("断言类型"), "url");
    expect(visible.last()).toEqual({
      kind: "expect",
      matcher: "url",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "title");
    expect(visible.last()).toEqual({
      kind: "expect",
      matcher: "title",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
  });

  it("expect 切到 url / title：不完整的 frames（层内值空 / 空层）清掉——两个 matcher 都清", async () => {
    const incomplete: FramePath[] = [[[css("")]], [[css("#outer")], []]];
    for (const target of ["url", "title"] as const) {
      for (const frames of incomplete) {
        cleanup();
        const { last } = renderStepForm({
          kind: "expect",
          matcher: "visible",
          locators: [css("#n")],
          args: {},
          frames,
        });
        await selectOption(screen.getByLabelText("断言类型"), target);
        expect(last(), `${target} ← ${JSON.stringify(frames)}`).toEqual({
          kind: "expect",
          matcher: target,
          locators: [css("#n")],
          args: {},
        });
        // 删的是键，不是留下 frames: undefined
        expect(last()).not.toHaveProperty("frames");
      }
    }
  });

  it("expect 定位类 → screenshot：locators 与 frames 都保留（带 locators 的 screenshot 是元素级截图）", async () => {
    const { last } = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [css("#card")],
      args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "screenshot");
    expect(last()).toEqual({
      kind: "expect",
      matcher: "screenshot",
      locators: [css("#card")],
      args: {},
      frames: [[css("#outer")]],
    });
    // screenshot 态的表单不出区块：数据保留，要改框架路径得切回定位类
    expect(screen.queryByTestId("frame-path-editor")).toBeNull();
  });

  it("expect 切到 screenshot：带着不完整的 frames 照样保留、完整度闸照数据拦下；无 locators 的视口截图不查（不完整的清掉）", async () => {
    const element = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [css("#card")],
      args: {},
      frames: [[css("")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "screenshot");
    expect(element.last()).toEqual({
      kind: "expect",
      matcher: "screenshot",
      locators: [css("#card")],
      args: {},
      frames: [[css("")]],
    });
    expect(stepIncompleteReason(element.last())).toBe("reasonFrameValue");
    cleanup();
    const viewport = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [],
      args: {},
      frames: [[css("")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "screenshot");
    expect(viewport.last()).toEqual({
      kind: "expect",
      matcher: "screenshot",
      locators: [],
      args: {},
    });
    expect(viewport.last()).not.toHaveProperty("frames");
  });

  it("expect 免定位 → 定位类：既有的 frames 保留（url 切 text）", async () => {
    const { last } = renderStepForm({
      kind: "expect",
      matcher: "url",
      args: { contains: "a" },
      locators: [css("#n")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "text");
    expect(last()).toEqual({
      kind: "expect",
      matcher: "text",
      locators: [css("#n")],
      args: { contains: "a" },
      frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });

  it("expect 免定位 → 定位类：不完整的 frames 同样保留——切过去闸拦下，表单里可见可修", async () => {
    const { last } = renderStepForm({
      kind: "expect",
      matcher: "url",
      args: { contains: "a" },
      locators: [css("#n")],
      frames: [[css("")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "visible");
    expect(last()).toEqual({
      kind: "expect",
      matcher: "visible",
      locators: [css("#n")],
      args: { contains: "a" },
      frames: [[css("")]],
    });
    // 保留不等于放行：定位类的闸照数据查，层内值空被拦下
    expect(stepIncompleteReason(last())).toBe("reasonFrameValue");
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });

  it("wait selector 切到非 selector 态清掉 frames（frames 与 locators 同列——批 8 既有口径）", async () => {
    const wait = renderStepForm({
      kind: "wait",
      for: "selector",
      locators: [css("#x")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("等待类型"), "timeout");
    expect(wait.last()).toEqual({ kind: "wait", for: "timeout" });
    expect(wait.last()).not.toHaveProperty("frames");
  });

  it("wait 非 selector 态带着 locators 与 frames（外部数据）切到 selector：两者都回填", async () => {
    const { last } = renderStepForm({
      kind: "wait",
      for: "timeout",
      ms: 100,
      locators: [css("#x")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("等待类型"), "selector");
    expect(last()).toEqual({
      kind: "wait",
      for: "selector",
      locators: [css("#x")],
      frames: [[css("#outer")]],
    });
    expect(last()).not.toHaveProperty("ms");
  });

  it("expect 免定位 matcher 与 wait 非 selector 态不出区块、frames 保留；extract 出区块", () => {
    const url = renderStepForm({
      kind: "expect",
      matcher: "url",
      args: { contains: "a" },
      frames: [[css("#outer")]],
    });
    expect(screen.queryByTestId("frame-path-editor")).toBeNull();
    fireEvent.change(screen.getByLabelText("URL 包含"), {
      target: { value: "ab" },
    });
    expect(url.last()).toEqual({
      kind: "expect",
      matcher: "url",
      args: { contains: "ab" },
      frames: [[css("#outer")]],
    });
    cleanup();
    renderStepForm({
      kind: "wait",
      for: "timeout",
      ms: 100,
      frames: [[css("#outer")]],
    });
    expect(screen.queryByTestId("frame-path-editor")).toBeNull();
    cleanup();
    renderStepForm({ kind: "extract", name: "n", schemaHint: "s" });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });

  it("expect 定位类与 wait selector：区块在场，回写落 frames 键、删到最后一层删键", () => {
    const visible = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [css("#n")],
      args: {},
    });
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(visible.last()).toEqual({
      kind: "expect",
      matcher: "visible",
      locators: [css("#n")],
      args: {},
      frames: [[css("")]],
    });
    cleanup();
    const wait = renderStepForm({
      kind: "wait",
      for: "selector",
      locators: [css("#x")],
    });
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(wait.last()).toEqual({
      kind: "wait",
      for: "selector",
      locators: [css("#x")],
      frames: [[css("")]],
    });
    fireEvent.click(screen.getByTestId("frame-level-remove"));
    expect(wait.last()).toEqual({
      kind: "wait",
      for: "selector",
      locators: [css("#x")],
    });
  });

  it("完整度：层内 hint 值空 → reasonFrameValue；空层 → reasonFrameLevel；区块不显示的形态不查", () => {
    const base = {
      kind: "act" as const,
      action: "click" as const,
      locators: [css("#b")],
    };
    expect(stepIncompleteReason({ ...base, frames: [[css("")]] })).toBe(
      "reasonFrameValue",
    );
    expect(
      stepIncompleteReason({ ...base, frames: [[css("#outer")], []] }),
    ).toBe("reasonFrameLevel");
    expect(stepIncompleteReason({ ...base, frames: [] })).toBeNull();
    expect(stepIncompleteReason(base)).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "visible",
        locators: [css("#n")],
        args: {},
        frames: [[]],
      }),
    ).toBe("reasonFrameLevel");
    // PA 批 4a：scroll 也进 frame——闸照查（层内值空同样拦下）
    expect(
      stepIncompleteReason({ ...base, action: "scroll", frames: [[css("")]] }),
    ).toBe("reasonFrameValue");
    expect(
      stepIncompleteReason({
        kind: "extract",
        name: "n",
        schemaHint: "s",
        frames: [[]],
      }),
    ).toBe("reasonFrameLevel");
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "selector",
        locators: [css("#x")],
        frames: [[css("")]],
      }),
    ).toBe("reasonFrameValue");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "url",
        args: { contains: "a" },
        frames: [[]],
      }),
    ).toBeNull();
    expect(stepIncompleteReason({ ...base, frames: [[css("")], []] })).toBe(
      "reasonFrameValue",
    );
    expect(
      stepIncompleteReason({
        kind: "act",
        action: "click",
        locators: [],
        frames: [[]],
      }),
    ).toBe("reasonLocators");
    expect(
      stepIncompleteReason({
        kind: "extract",
        name: "",
        schemaHint: "s",
        frames: [[]],
      }),
    ).toBe("reasonName");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "text",
        args: {},
        frames: [[]],
      }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "selector",
        locators: [],
        frames: [[]],
      }),
    ).toBe("reasonLocators");
    expect(
      stepIncompleteReason({
        kind: "wait",
        for: "timeout",
        ms: 100,
        frames: [[]],
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "wait", for: "networkidle", frames: [[]] }),
    ).toBeNull();
  });

  it("完整度：带 locators 的 screenshot 闸照数据查（空层 / 值空有原因、完整 → null）；无 locators 的 screenshot 与 url / title 不查", () => {
    const elementShot = {
      kind: "expect" as const,
      matcher: "screenshot" as const,
      locators: [css("#card")],
      args: {},
    };
    expect(stepIncompleteReason({ ...elementShot, frames: [[]] })).toBe(
      "reasonFrameLevel",
    );
    expect(stepIncompleteReason({ ...elementShot, frames: [[css("")]] })).toBe(
      "reasonFrameValue",
    );
    expect(
      stepIncompleteReason({ ...elementShot, frames: [[css("#outer")]] }),
    ).toBeNull();
    // 不带 locators 的 screenshot 是视口截图：执行面忽略 frames，闸不查
    // ——任意 frames（含不完整的）都不留红
    const viewportShot = {
      kind: "expect" as const,
      matcher: "screenshot" as const,
      locators: [],
      args: {},
    };
    expect(stepIncompleteReason({ ...viewportShot, frames: [[]] })).toBeNull();
    expect(
      stepIncompleteReason({ ...viewportShot, frames: [[css("")], []] }),
    ).toBeNull();
    // url / title 恒不触达定位：同样不查
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "title",
        args: { text: "t" },
        frames: [[css("")]],
      }),
    ).toBeNull();
  });
});

// PA 批 4a Task 8 追加：动作枚举单份、drag 的目标定位链（切动作带出/删除、
// 可编辑、可拾取、完整度）、scroll 进 frame 后完整度闸查 frames。
describe("StepForm drag 目标定位链与 scroll 进 frame（PA 批 4a）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  const dragStep = (to: LocatorChain): UitestStep => ({
    kind: "act",
    action: "drag",
    locators: [css("#item")],
    to,
  });

  it("act action 选项 12 项且 DOM 序 = core 的 ACT_ACTIONS", async () => {
    renderStepForm(makeDefaultStep("act"));
    fireEvent.pointerDown(screen.getByLabelText("动作"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      ...ACT_ACTIONS,
    ]);
  });

  it("切到 drag 带出空的目标定位链（带「拖拽目标」标签）；切离 drag 删掉 to 键", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
    });
    await selectOption(screen.getByLabelText("动作"), "drag");
    expect(last()).toEqual({
      kind: "act",
      action: "drag",
      locators: [css("#b")],
      to: [css("")],
    });
    expect(screen.getByText("拖拽目标")).toBeTruthy();
    expect(screen.getAllByTestId("locator-chain-editor")).toHaveLength(2);
    await selectOption(screen.getByLabelText("动作"), "click");
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#b")],
    });
    expect(last()).not.toHaveProperty("to");
  });

  it("drag 的目标定位链可编辑：改目标 css 值回写 step.to（源 locators 不动）", () => {
    const { last } = renderStepForm(dragStep([css("")]));
    const cssInputs = screen.getAllByLabelText(
      "CSS 选择器",
    ) as HTMLInputElement[];
    fireEvent.change(cssInputs[1], { target: { value: "#bin" } });
    expect(last()).toEqual({
      kind: "act",
      action: "drag",
      locators: [css("#item")],
      to: [css("#bin")],
    });
  });

  it("完整度：drag 缺 to / to 为空链 → reasonDragTo；目标 hint 值空 → reasonLocatorValue；填好 → null", () => {
    const bare: UitestStep = {
      kind: "act",
      action: "drag",
      locators: [css("#a")],
    };
    expect(stepIncompleteReason(bare)).toBe("reasonDragTo");
    expect(stepIncompleteReason(dragStep([]))).toBe("reasonDragTo");
    expect(stepIncompleteReason(dragStep([css("")]))).toBe(
      "reasonLocatorValue",
    );
    expect(stepIncompleteReason(dragStep([css("#b")]))).toBeNull();
  });

  it('drag 的目标行「选取元素」上提 onPick(hintIndex, "to")；源定位行不带第二参', () => {
    const picks: Array<[number, string]> = [];
    renderControlled(dragStep([css("#bin")]), (step, onChange) => (
      <StepForm
        step={step}
        onChange={onChange}
        onPick={(hintIndex, chain) =>
          picks.push([hintIndex, chain ?? "locators"])
        }
      />
    ));
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    expect(picks).toEqual([
      [0, "locators"],
      [0, "to"],
    ]);
  });

  it("act scroll 带 frames：完整度闸照常查 frames（空层拦下）", () => {
    expect(
      stepIncompleteReason({
        kind: "act",
        action: "scroll",
        locators: [css("#b")],
        frames: [[]],
      }),
    ).toBe("reasonFrameLevel");
  });
});

// PA 批 4b Task 8 追加：upload 的文件列表——区块出入、行内编辑、base64 只读
// 摘要、完整度、选取本机文件并入与超限提示；另有三条钉对话框非模态（Task 7
// 不挂父窗口）下的行为——进行中按钮禁用、等待期间的编辑不被迟到结果覆盖、
// 区块卸载后迟到结果不写回。选取通道经 vi.spyOn(UitestApi, "pickUploadFiles")
// 打桩（带静态方法的类，不必替身整个模块）。
describe("StepForm upload 文件列表（PA 批 4b）", () => {
  const css = (selector: string) => [{ by: "css" as const, selector }];
  const upload = (files: UitestUploadFile[]): UitestStep => ({
    kind: "act",
    action: "upload",
    locators: css("#files"),
    files,
  });
  const picked = {
    files: [{ name: "p.bin", content: "QUJD", contentBase64: true }],
    rejected: [],
  };
  const tenFiles = Array.from({ length: 10 }, (_, i) => ({
    name: `f-${i}.txt`,
    content: "x",
  }));

  const pickButton = () =>
    screen.getByRole("button", { name: "选取本机文件" }) as HTMLButtonElement;
  const toastTexts = () =>
    vi.mocked(toast.error).mock.calls.map(([message]) => message);
  /** 最新产物的 files（受控装配恒回灌 act 步——非 act 即装配有误） */
  function filesOf(step: UitestStep) {
    if (step.kind !== "act") throw new Error("expected act step");
    return step.files;
  }
  /** 未决选取（= 对话框打开期间），由用例落定——落定放在 act 里
   *  （team-library-panel「在途回滚窗口」用例同款写法） */
  function pendingPick() {
    let resolve!: (result: UitestUploadPickResult) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<UitestUploadPickResult>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it("切到 upload 出「上传文件」区块与两个入口；切离 upload 删掉 files 键", async () => {
    const { last } = renderStepForm(upload([{ name: "a.txt", content: "hi" }]));
    expect(screen.getByText("上传文件")).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加文件" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选取本机文件" })).toBeTruthy();
    expect(screen.queryByLabelText("输入值")).toBeNull();
    await selectOption(screen.getByLabelText("动作"), "click");
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: css("#files"),
    });
    // 删的是键，不是留下 files: undefined（toEqual 分不出两者）
    expect(last()).not.toHaveProperty("files");
  });

  it("从别的动作切到 upload：files 不带出空文件（完整度闸报缺少上传文件）", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: css("#files"),
    });
    await selectOption(screen.getByLabelText("动作"), "upload");
    expect(last()).toEqual({
      kind: "act",
      action: "upload",
      locators: css("#files"),
    });
    expect(last()).not.toHaveProperty("files");
    expect(stepIncompleteReason(last())).toBe("reasonUploadFiles");
  });

  it("添加文件 → 一条空文件；改文件名 / MIME / 内容回写；MIME 清空不写键；移除后 files 为空数组", () => {
    const { last } = renderStepForm(upload([]));
    const expectFiles = (files: unknown[]) =>
      expect(last()).toEqual({
        kind: "act",
        action: "upload",
        locators: css("#files"),
        files,
      });
    // 空列表不静默空白：出提示；添加后提示收起
    expect(screen.getByText("还没有上传文件")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "添加文件" }));
    expectFiles([{ name: "", content: "" }]);
    expect(screen.queryByText("还没有上传文件")).toBeNull();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "a.txt" },
    });
    fireEvent.change(screen.getByLabelText("MIME 类型（可选）"), {
      target: { value: "text/plain" },
    });
    fireEvent.change(screen.getByLabelText("内容"), {
      target: { value: "hi" },
    });
    expectFiles([{ name: "a.txt", mimeType: "text/plain", content: "hi" }]);
    fireEvent.change(screen.getByLabelText("MIME 类型（可选）"), {
      target: { value: "" },
    });
    expectFiles([{ name: "a.txt", content: "hi" }]);
    // 删的是键，不是留下 mimeType: ""
    expect(filesOf(last())?.[0]).not.toHaveProperty("mimeType");
    fireEvent.click(
      within(screen.getByTestId("upload-file-row")).getByRole("button", {
        name: "移除",
      }),
    );
    expectFiles([]);
  });

  it("base64 行不出内容文本框，出只读摘要（含字符数）", () => {
    renderStepForm(
      upload([{ name: "p.bin", content: "QUJD", contentBase64: true }]),
    );
    expect(screen.queryByLabelText("内容")).toBeNull();
    expect(
      screen.getByText(
        "base64 内容（4 字符，由所选文件读取，只读；要手写内容请移除后重新添加）",
      ),
    ).toBeTruthy();
  });

  it("完整度：缺 files → reasonUploadFiles；文件名空 → reasonUploadFileName；内容空 → reasonUploadFileContent；填好 → null；非 upload 恒 null", () => {
    const click = {
      kind: "act" as const,
      action: "click" as const,
      locators: css("#files"),
    };
    expect(stepIncompleteReason({ ...click, action: "upload" })).toBe(
      "reasonUploadFiles",
    );
    expect(stepIncompleteReason(upload([]))).toBe("reasonUploadFiles");
    // 文件名按 trim 后判空
    expect(stepIncompleteReason(upload([{ name: "  ", content: "hi" }]))).toBe(
      "reasonUploadFileName",
    );
    expect(stepIncompleteReason(upload([{ name: "a.txt", content: "" }]))).toBe(
      "reasonUploadFileContent",
    );
    // 全体先查文件名、再查内容：前一个缺内容、后一个缺文件名 → 报文件名
    expect(
      stepIncompleteReason(
        upload([
          { name: "a.txt", content: "" },
          { name: " ", content: "x" },
        ]),
      ),
    ).toBe("reasonUploadFileName");
    expect(
      stepIncompleteReason(upload([{ name: "a.txt", content: "hi" }])),
    ).toBeNull();
    // 内容不 trim：纯空白也是合法内容（与驱动的判空一致）
    expect(
      stepIncompleteReason(upload([{ name: "a.txt", content: "  " }])),
    ).toBeNull();
    expect(stepIncompleteReason(click)).toBeNull();
    expect(stepIncompleteReason({ kind: "goto", url: "/x" })).toBeNull();
  });

  it("选取本机文件：返回的文件并入 files", async () => {
    vi.spyOn(UitestApi, "pickUploadFiles").mockResolvedValueOnce(picked);
    const { last } = renderStepForm(upload([{ name: "a.txt", content: "hi" }]));
    fireEvent.click(pickButton());
    // findAllBy 命中一个就返回——已有的一行不等并入，故用 waitFor 等到两行
    await waitFor(() =>
      expect(screen.getAllByLabelText("文件名")).toHaveLength(2),
    );
    expect(filesOf(last())).toEqual([
      { name: "a.txt", content: "hi" },
      picked.files[0],
    ]);
  });

  it("选取被拒（tooLarge / unreadable）→ toast 指名文件，不改步骤", async () => {
    vi.spyOn(UitestApi, "pickUploadFiles").mockResolvedValueOnce({
      files: [],
      rejected: [
        { name: "p.bin", reason: "tooLarge" },
        { name: "q.txt", reason: "unreadable" },
      ],
    });
    const { produced } = renderStepForm(
      upload([{ name: "a.txt", content: "hi" }]),
    );
    fireEvent.click(pickButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    // 上限数字千分位显示（96,000 而不是 96000）
    expect(toastTexts()).toEqual([
      "「p.bin」超过单文件上限（原始内容最多 96,000 字节），未加入",
      "「q.txt」读取失败，未加入",
    ]);
    expect(produced).toEqual([]);
  });

  it("IPC 失败 → toast 失败文案", async () => {
    vi.spyOn(UitestApi, "pickUploadFiles").mockRejectedValueOnce(
      new Error("boom"),
    );
    renderStepForm(upload([]));
    fireEvent.click(pickButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toastTexts()).toEqual(["选取文件失败：boom"]);
  });

  it("放不进这一步的文件 toast 指名，其余照常并入", async () => {
    const stepFull =
      "放不进这一步（每步最多 10 个文件、内容合计最多 256,000 字符），未加入";
    // 已 10 个：再选一个放不下，步骤不动
    vi.spyOn(UitestApi, "pickUploadFiles").mockResolvedValueOnce({
      files: picked.files,
      rejected: [],
    });
    const full = renderStepForm(upload(tenFiles));
    fireEvent.click(pickButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toastTexts()).toEqual([`「p.bin」${stepFull}`]);
    expect(full.produced).toEqual([]);
    cleanup();
    // 9 个：一次选两个——第一个并入、第二个放不下（放不下的不拖累其前的）
    const q = { name: "q.bin", content: "QUJD", contentBase64: true };
    vi.spyOn(UitestApi, "pickUploadFiles").mockResolvedValueOnce({
      files: [...picked.files, q],
      rejected: [],
    });
    const { last } = renderStepForm(upload(tenFiles.slice(0, 9)));
    fireEvent.click(pickButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(toastTexts()[1]).toEqual(`「q.bin」${stepFull}`);
    expect(filesOf(last())).toEqual([...tenFiles.slice(0, 9), picked.files[0]]);
  });

  it("选取进行中『选取本机文件』按钮禁用；结束后恢复", async () => {
    // 对话框打开期间再点会叠开第二个对话框（非模态）——进行中禁用；成功与
    // 失败两条落定路径都要恢复
    const settled = pendingPick();
    const failed = pendingPick();
    vi.spyOn(UitestApi, "pickUploadFiles")
      .mockReturnValueOnce(settled.promise)
      .mockReturnValueOnce(failed.promise);
    renderStepForm(upload([]));
    fireEvent.click(pickButton());
    expect(pickButton().disabled).toBe(true);
    await act(async () => {
      settled.resolve({ files: [], rejected: [] });
    });
    expect(pickButton().disabled).toBe(false);
    fireEvent.click(pickButton());
    expect(pickButton().disabled).toBe(true);
    await act(async () => {
      failed.reject(new Error("boom"));
    });
    expect(pickButton().disabled).toBe(false);
    expect(toastTexts()).toEqual(["选取文件失败：boom"]);
  });

  it("已有 10 个文件 → 不出现『添加文件』按钮，『选取本机文件』仍在", () => {
    renderStepForm(upload(tenFiles));
    expect(screen.queryByRole("button", { name: "添加文件" })).toBeNull();
    expect(pickButton().disabled).toBe(false);
  });

  it("选取进行中步骤被改（改名 / 删文件）→ 落定时并入最新列表，等待期间的编辑不被覆盖", async () => {
    const pending = pendingPick();
    vi.spyOn(UitestApi, "pickUploadFiles").mockReturnValue(pending.promise);
    const { last } = renderStepForm(
      upload([
        { name: "a.txt", content: "hi" },
        { name: "b.txt", content: "yo" },
      ]),
    );
    fireEvent.click(pickButton());
    // 对话框打开期间回到表单：改第一个的文件名、移除第二个
    fireEvent.change(screen.getAllByLabelText("文件名")[0], {
      target: { value: "renamed.txt" },
    });
    fireEvent.click(
      within(screen.getAllByTestId("upload-file-row")[1]).getByRole("button", {
        name: "移除",
      }),
    );
    await act(async () => {
      pending.resolve(picked);
    });
    expect(screen.getAllByLabelText("文件名")).toHaveLength(2);
    expect(filesOf(last())).toEqual([
      { name: "renamed.txt", content: "hi" },
      picked.files[0],
    ]);
  });

  it("选取进行中区块卸载（切走动作）→ 落定后不写回", async () => {
    const pending = pendingPick();
    vi.spyOn(UitestApi, "pickUploadFiles").mockReturnValue(pending.promise);
    const { produced } = renderStepForm(
      upload([{ name: "a.txt", content: "hi" }]),
    );
    fireEvent.click(pickButton());
    // 对话框打开期间把动作切走——上传区块随之卸载
    await selectOption(screen.getByLabelText("动作"), "click");
    await act(async () => {
      pending.resolve(picked);
    });
    // 只有切动作那一次产出；迟到结果既不写回也不 toast
    expect(produced).toEqual([
      { kind: "act", action: "click", locators: css("#files") },
    ]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  // —— PA 批 4b 终审修复波 ———————————————————————————————————————
  it("选取进行中区块卸载（切走动作）→ 落定时 IPC 失败也不 toast", async () => {
    // 与上一条同一条规则：卸载后整份结果丢弃——成功分支与失败分支同一个守卫
    const pending = pendingPick();
    vi.spyOn(UitestApi, "pickUploadFiles").mockReturnValue(pending.promise);
    const { produced } = renderStepForm(
      upload([{ name: "a.txt", content: "hi" }]),
    );
    fireEvent.click(pickButton());
    await selectOption(screen.getByLabelText("动作"), "click");
    await act(async () => {
      pending.reject(new Error("boom"));
    });
    expect(produced).toEqual([
      { kind: "act", action: "click", locators: css("#files") },
    ]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("选取被拒的空文件（empty）→ toast 指名文件，不改步骤", async () => {
    vi.spyOn(UitestApi, "pickUploadFiles").mockResolvedValueOnce({
      files: [],
      rejected: [{ name: "e.txt", reason: "empty" }],
    });
    const { produced } = renderStepForm(
      upload([{ name: "a.txt", content: "hi" }]),
    );
    fireEvent.click(pickButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toastTexts()).toEqual([
      "「e.txt」是空文件（0 字节，不能上传），未加入",
    ]);
    expect(produced).toEqual([]);
  });

  it("改 MIME 的产物键序为登记序（name → mimeType → content → contentBase64）", () => {
    const { last } = renderStepForm(
      upload([{ name: "p.bin", content: "QUJD", contentBase64: true }]),
    );
    fireEvent.change(screen.getByLabelText("MIME 类型（可选）"), {
      target: { value: "application/octet-stream" },
    });
    const [file] = filesOf(last()) ?? [];
    expect(Object.keys(file)).toEqual([
      "name",
      "mimeType",
      "content",
      "contentBase64",
    ]);
    // 清空 MIME（删键）后其余键的次序不动
    fireEvent.change(screen.getByLabelText("MIME 类型（可选）"), {
      target: { value: "" },
    });
    const [cleared] = filesOf(last()) ?? [];
    expect(Object.keys(cleared)).toEqual(["name", "content", "contentBase64"]);
  });

  it("完整度：内容恰为修复提示里的占位串 → reasonUploadFileOmitted；保存闸拦下并提示该文案", () => {
    const step = upload([{ name: "a.txt", content: UPLOAD_CONTENT_OMITTED }]);
    // 哨兵串非空（19 字符）——「内容空」那条拦不住它，须单独一条原因
    expect(stepIncompleteReason(step)).toBe("reasonUploadFileOmitted");
    // 保存闸（firstIncompleteStep，三处保存点共用单源）命中同一原因
    const hit = firstIncompleteStep([step]);
    expect(hit).toEqual({ index: 0, reason: "reasonUploadFileOmitted" });
    // 保存点的 toast 文案：uitest:editor.incomplete 插值该原因的 i18n 文案
    expect(
      i18n.t("uitest:editor.incomplete", {
        index: 1,
        reason: i18n.t(`uitest:editor.${hit?.reason}`),
      }),
    ).toBe(
      "第 1 步不完整：有上传文件的内容是修复提示里的占位串、不是文件内容——请在会话里让 AI 保存，或把真实内容填回来",
    );
  });
});

// PA 批 4c Task 6 追加：act 高级区的「对话框处理」下拉（缺省项删键、accept /
// dismiss 写键、切动作保留）、expect 的 dialog / download 两个事件断言的表单
// （参数框、免定位——不出定位链编辑器与所在框架区块）、完整度闸（dialog 必需
// args.text、download 无参恒过、两者免定位且不触达 frames）、从定位类切到
// dialog 时 frames 的去留照 url / title 的口径，以及四条新文案的 en-US 在场。
describe("对话框处理与两个新 matcher（PA 批 4c）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  const clickStep = (dialog?: "accept" | "dismiss"): UitestStep => ({
    kind: "act",
    action: "click",
    locators: [css("#del")],
    ...(dialog !== undefined ? { dialog } : {}),
  });
  /** 展开 Radix Select 取各选项文本（DOM 序）——与 selectOption 同款展开手势 */
  async function optionTexts(trigger: HTMLElement) {
    fireEvent.pointerDown(trigger, {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const options = await screen.findAllByRole("option");
    return options.map((option) => option.textContent);
  }
  /** 最新产物的 args（受控装配恒回灌 expect 步——非 expect 即装配有误） */
  function argsOf(step: UitestStep) {
    if (step.kind !== "expect") throw new Error("expected expect step");
    return step.args;
  }

  it("matcher=dialog：出『对话框消息包含』文本框，不出定位链编辑器与所在框架区块", () => {
    renderStepForm({ kind: "expect", matcher: "dialog", args: {} });
    expect(screen.getByLabelText("对话框消息包含")).toBeTruthy();
    expect(screen.queryAllByTestId("locator-chain-editor")).toHaveLength(0);
    expect(screen.queryByText("所在框架")).toBeNull();
  });

  it("matcher=download：出可选的文件名框；填了落 args.name、清空删键", () => {
    const { last } = renderStepForm({
      kind: "expect",
      matcher: "download",
      args: {},
    });
    fireEvent.change(screen.getByLabelText("文件名匹配（可选）"), {
      target: { value: "*.csv" },
    });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "download",
      args: { name: "*.csv" },
    });
    fireEvent.change(screen.getByLabelText("文件名匹配（可选）"), {
      target: { value: "" },
    });
    expect(last()).toEqual({ kind: "expect", matcher: "download", args: {} });
    // 删的是键，不是留下 name: undefined（toEqual 分不出两者）
    expect(argsOf(last())).not.toHaveProperty("name");
  });

  it("完整度：dialog 缺 args.text → reasonArg；download 无参恒过；两个 matcher 不带 locators 不报 reasonLocators", () => {
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "dialog", args: {} }),
    ).toBe("reasonArg");
    // 填了才完整——闸不是对 dialog 恒红
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "dialog",
        args: { text: "确定删除" },
      }),
    ).toBeNull();
    // 空白串与缺键同报（与驱动的预检同口径——空串会让「消息包含」恒真）
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "dialog",
        args: { text: "  " },
      }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "download", args: {} }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "download",
        args: { name: "*.csv" },
      }),
    ).toBeNull();
    // 免定位：locators 缺席与空数组（外部数据）都不报缺定位
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "dialog",
        locators: [],
        args: { text: "确定删除" },
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "download",
        locators: [],
        args: {},
      }),
    ).toBeNull();
    // 不触达 frames：带着不完整的 frames 也不留红（表单不为它们出区块）
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "dialog",
        frames: [[]],
        args: { text: "确定删除" },
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "download",
        frames: [[]],
        args: {},
      }),
    ).toBeNull();
  });

  it("act 高级区出『对话框处理』下拉：三项", async () => {
    renderStepForm(clickStep());
    // 不带 dialog 的步骤：下拉停在缺省项
    expect(screen.getByLabelText("对话框处理").textContent).toBe(
      "缺省（出现即取消）",
    );
    expect(await optionTexts(screen.getByLabelText("对话框处理"))).toEqual([
      "缺省（出现即取消）",
      "accept",
      "dismiss",
    ]);
  });

  it('选 accept → dialog: "accept"；选回缺省 → 删键', async () => {
    const { last } = renderStepForm(clickStep());
    await selectOption(screen.getByLabelText("对话框处理"), "accept");
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#del")],
      dialog: "accept",
    });
    expect(screen.getByLabelText("对话框处理").textContent).toBe("accept");
    await selectOption(
      screen.getByLabelText("对话框处理"),
      "缺省（出现即取消）",
    );
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#del")],
    });
    // 删的是键，不是留下 dialog: undefined（toEqual 分不出两者）
    expect(last()).not.toHaveProperty("dialog");
  });

  it("切换动作保留 dialog", async () => {
    const { last } = renderStepForm(clickStep("accept"));
    await selectOption(screen.getByLabelText("动作"), "hover");
    expect(last()).toEqual({
      kind: "act",
      action: "hover",
      locators: [css("#del")],
      dialog: "accept",
    });
  });

  it("从定位类切到 dialog：完整的 frames 保留、不完整的清掉", async () => {
    const complete = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "dialog");
    expect(complete.last()).toEqual({
      kind: "expect",
      matcher: "dialog",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    // 不完整的 frames（层内值空 / 空层）切过去就清掉——区块不出，留着就绕过完整度闸
    const incomplete: FramePath[] = [[[css("")]], [[css("#outer")], []]];
    for (const frames of incomplete) {
      cleanup();
      const { last } = renderStepForm({
        kind: "expect",
        matcher: "visible",
        locators: [css("#n")],
        args: {},
        frames,
      });
      await selectOption(screen.getByLabelText("断言类型"), "dialog");
      expect(last(), JSON.stringify(frames)).toEqual({
        kind: "expect",
        matcher: "dialog",
        locators: [css("#n")],
        args: {},
      });
      // 删的是键，不是留下 frames: undefined
      expect(last()).not.toHaveProperty("frames");
    }
  });

  it("en-US 下四个新键有文案", async () => {
    try {
      await i18n.changeLanguage("en-US");
      renderStepForm(clickStep("accept"));
      expect(screen.getByLabelText("Dialog handling")).toBeTruthy();
      expect(screen.getByLabelText("Dialog handling").textContent).toBe(
        "accept",
      );
      expect(
        await optionTexts(screen.getByLabelText("Dialog handling")),
      ).toEqual(["Default (dismiss)", "accept", "dismiss"]);
      cleanup();
      renderStepForm({ kind: "expect", matcher: "dialog", args: {} });
      expect(screen.getByLabelText("Dialog message contains")).toBeTruthy();
      cleanup();
      renderStepForm({ kind: "expect", matcher: "download", args: {} });
      expect(screen.getByLabelText("Filename pattern (optional)")).toBeTruthy();
    } finally {
      cleanup();
      await i18n.changeLanguage("zh-CN");
    }
  });
});

// AI 判定批 4（AJ22/AJ30，spec 2026-12-31-uitest-llm-judgment）：expect
// matcher=ai 的编辑器闸——prompt 是必需 args（EXPECT_REQUIRED_KEYS.ai，
// 三处守之一：此处编辑器闸、uitest-ipc 的发布闸、runner 的 runAiExpect
// 驱动侧）；控件是编辑器首个 textarea 字段（判定提示词是长文本）；免定位
// （LOCATOR_EXEMPT_MATCHERS 含 ai——不出定位链编辑器与所在框架区块、
// locators 空数组不报 reasonLocators、闸不查 frames）。
describe("expect ai 断言（AI 判定批 4，编辑器闸 AJ22）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  /** 最新产物的 args（受控装配恒回灌 expect 步——非 expect 即装配有误） */
  function argsOf(step: UitestStep) {
    if (step.kind !== "expect") throw new Error("expected expect step");
    return step.args;
  }

  it("matcher=ai：出「判定提示词」textarea（编辑器首个 textarea 字段），填写产出 args.prompt、清空删键（withArg 形态同 dialog.text）", () => {
    const { last } = renderStepForm({
      kind: "expect",
      matcher: "ai",
      args: {},
    });
    // 免定位：不出定位链编辑器与「所在框架」区块（判据单份在 frames-usage）
    expect(screen.queryAllByTestId("locator-chain-editor")).toHaveLength(0);
    expect(screen.queryByText("所在框架")).toBeNull();
    const prompt = screen.getByLabelText("判定提示词");
    expect(prompt.tagName.toLowerCase()).toBe("textarea");
    fireEvent.change(prompt, { target: { value: "页面显示登录成功" } });
    expect(last()).toEqual({
      kind: "expect",
      matcher: "ai",
      args: { prompt: "页面显示登录成功" },
    });
    fireEvent.change(prompt, { target: { value: "" } });
    expect(last()).toEqual({ kind: "expect", matcher: "ai", args: {} });
    // 删的是键，不是留下 prompt: undefined（toEqual 分不出两者）
    expect(argsOf(last())).not.toHaveProperty("prompt");
  });

  it("完整度（编辑器闸）：ai 缺 prompt / 纯空白 prompt → reasonArg；有 prompt → null；免定位不报 reasonLocators", () => {
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "ai", args: {} }),
    ).toBe("reasonArg");
    // 纯空白与缺键同报（与驱动的 runAiExpect 守卫同口径——空白串不是提示词）
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "ai",
        args: { prompt: "   " },
      }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "ai",
        args: { prompt: "页面显示登录成功" },
      }),
    ).toBeNull();
    // 免定位：locators 缺省与空数组（外部数据）都不报缺定位
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "ai",
        locators: [],
        args: { prompt: "x" },
      }),
    ).toBeNull();
    // 不触达 frames：带不完整的 frames（空层 / 层内值空）不留红（区块不出）
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "ai",
        args: { prompt: "x" },
        frames: [[]],
      }),
    ).toBeNull();
    expect(
      stepIncompleteReason({
        kind: "expect",
        matcher: "ai",
        args: { prompt: "x" },
        frames: [[css("")]],
      }),
    ).toBeNull();
  });

  it("从定位类切到 ai：完整的 frames 保留、不完整的清掉（照 url/title 的口径——区块不出，留着绕过完整度闸）", async () => {
    const complete = renderStepForm({
      kind: "expect",
      matcher: "visible",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "ai");
    expect(complete.last()).toEqual({
      kind: "expect",
      matcher: "ai",
      locators: [css("#n")],
      args: {},
      frames: [[css("#outer")]],
    });
    // 不完整的 frames（层内值空 / 空层）切过去就清掉——闸不查、区块不出，
    // 留着就绕过完整度闸落库、重放才被 runner 拒收
    const incomplete: FramePath[] = [[[css("")]], [[css("#outer")], []]];
    for (const frames of incomplete) {
      cleanup();
      const { last } = renderStepForm({
        kind: "expect",
        matcher: "visible",
        locators: [css("#n")],
        args: {},
        frames,
      });
      await selectOption(screen.getByLabelText("断言类型"), "ai");
      expect(last(), JSON.stringify(frames)).toEqual({
        kind: "expect",
        matcher: "ai",
        locators: [css("#n")],
        args: {},
      });
      // 删的是键，不是留下 frames: undefined
      expect(last()).not.toHaveProperty("frames");
    }
  });

  it("en-US 下新键有文案：判定提示词", async () => {
    try {
      await i18n.changeLanguage("en-US");
      renderStepForm({ kind: "expect", matcher: "ai", args: {} });
      expect(screen.getByLabelText("Assertion prompt")).toBeTruthy();
    } finally {
      cleanup();
      await i18n.changeLanguage("zh-CN");
    }
  });
});
