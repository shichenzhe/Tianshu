// @vitest-environment jsdom
/**
 * StepsEditor 卡片式结构化编辑主体回归（编辑器第一批 Task 6，spec
 * R1-R5）：
 * - arrayMove 纯函数（DnD/上下移共用）：常规移动/同位返回原引用/
 *   越界 clamp 后移动/不就地改写；
 * - 组件主干：渲染 N 卡片（摘要/不完整 destructive 边框与原因尾缀）、
 *   +添加步骤经 DropdownMenu 六 kind 插入默认步（无选中落末尾、
 *   展开卡后落 selected+1）、删除/复制/上移下移 onChange 不可变断言、
 *   undo/redo 与 history 联动（恢复态经 onChange 上抛）、表单⇄JSON
 *   双模式互转（进入默认查看态 pretty+着色/编辑态改文本/非法切回 toast
 *   阻断/合法切回提交——格式化+高亮批起 JSON 模式两态化，详见文末
 *   「JSON 查看态/编辑态两态」describe）。
 * DnD 原生拖拽不入 jsdom 组件测试（arrayMove 纯函数已钉语义）；真实
 * i18n（zh-CN）照 step-forms.test 先例据文案断言；Radix Select jsdom 桩
 * 同先例（展开卡内 StepForm 含 Select）；sonner mock 照 run-detail.test
 * 先例断言 toast.error。多数用例 steps prop 引用保持稳定（非受控）；
 * 另设受控 harness（onChange 回写 state 重渲染）钉深等守卫：commit →
 * onChange → 父层回流的等值新引用不清 undo 栈（否则每次编辑后撤销
 * 整体失效），深不等的外部权威刷新（保存后 refetch/草稿恢复）仍重置。
 * brief 勘误：arrayMove(["a","b"], -5, 9) 在 clamp 实现下为 ["b","a"]
 * （from clamp 到 0、to clamp 到 1），brief 用例期望 ["a","b"] 与其自身
 * clamp 实现矛盾——按 controller「越界 clamp」裁定取实现侧。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import { toast } from "sonner";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import { arrayMove } from "../../src-react/domains/ai/uitest/lib/array-move";
import { makeDefaultStep } from "../../src-react/domains/ai/uitest/components/editor/step-forms";
import StepsEditor from "../../src-react/domains/ai/uitest/components/editor/steps-editor";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// Radix Select 在 jsdom 的最小桩（step-forms.test 先例）：展开卡内的
// StepForm 含 Select（act/expect/wait）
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
});

const GOTO_A: UitestStep = { kind: "goto", url: "/a" };
const GOTO_B: UitestStep = { kind: "goto", url: "/b" };
const EXPECT_VISIBLE: UitestStep = {
  kind: "expect",
  matcher: "visible",
  locators: [{ by: "css", selector: ".x" }],
  args: {},
};

/** 开「+ 添加步骤」下拉并点指定 kind 菜单项（plus-menu-filter.test 先例：
 *  pointerDown(主键)+click 开根 → click 菜单项） */
async function addStepViaMenu(kindName: string): Promise<void> {
  const trigger = screen.getByRole("button", { name: "添加步骤" });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("menuitem", { name: kindName }));
}

describe("arrayMove 纯函数（DnD/上下移共用）", () => {
  it("常规移动：首元素移到末尾", () => {
    expect(arrayMove(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  });

  it("同位：返回原数组引用（零改写）", () => {
    const same = ["a", "b"];
    expect(arrayMove(same, 1, 1)).toBe(same);
  });

  it("越界 clamp：from/to 收敛到 [0, n-1] 后移动（-5→0、9→1）", () => {
    expect(arrayMove(["a", "b"], -5, 9)).toEqual(["b", "a"]);
    expect(arrayMove(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
    expect(arrayMove(["a", "b", "c"], -1, 1)).toEqual(["b", "a", "c"]);
  });

  it("不可变：原数组不被就地改写", () => {
    const items = ["a", "b", "c"];
    const next = arrayMove(items, 2, 0);
    expect(next).toEqual(["c", "a", "b"]);
    expect(items).toEqual(["a", "b", "c"]);
    expect(next).not.toBe(items);
  });
});

describe("StepsEditor 卡片渲染", () => {
  it("渲染 N 卡片：摘要可见；不完整卡 destructive 边框 + 原因尾缀", () => {
    render(
      <StepsEditor
        steps={[GOTO_A, EXPECT_VISIBLE, { kind: "goto", url: "" }]}
        onChange={vi.fn()}
      />,
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards).toHaveLength(3);
    expect(screen.getByText("/a")).toBeTruthy();
    expect(screen.getByText("visible css:.x")).toBeTruthy();
    // 不完整卡（goto 空 url）：border-destructive/50 + 折叠态原因文案
    expect(cards[2].className).toContain("border-destructive/50");
    expect(screen.getByText("缺少目标地址")).toBeTruthy();
    // 完整卡不带 destructive 边框
    expect(cards[0].className).not.toContain("destructive");
    expect(cards[1].className).not.toContain("destructive");
  });
});

describe("StepsEditor +添加步骤（DropdownMenu 六 kind）", () => {
  it("无选中卡：默认步追加到末尾（onChange 收到不可变新数组）", async () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A]} onChange={onChange} />);
    await addStepViaMenu("截图");
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith([
        GOTO_A,
        makeDefaultStep("screenshot"),
      ]),
    );
  });

  it("展开第 0 卡后添加：插入到 selected+1 位", async () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A, GOTO_B]} onChange={onChange} />);
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    await addStepViaMenu("等待");
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith([
        GOTO_A,
        makeDefaultStep("wait"),
        GOTO_B,
      ]),
    );
  });
});

describe("StepsEditor 卡片操作（删除/复制/上移下移）", () => {
  it("删除：onChange 收到剔除后的新数组，原 steps 不被就地改写", () => {
    const onChange = vi.fn();
    const initial = [GOTO_A, GOTO_B];
    render(<StepsEditor steps={initial} onChange={onChange} />);
    fireEvent.click(screen.getAllByRole("button", { name: "删除此步" })[0]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([GOTO_B]);
    expect(initial).toEqual([GOTO_A, GOTO_B]);
  });

  it("复制：同内容副本（新对象）插入紧随位", () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A, GOTO_B]} onChange={onChange} />);
    fireEvent.click(screen.getAllByRole("button", { name: "复制此步" })[0]);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_A, GOTO_A, GOTO_B]);
    const next = onChange.mock.calls[0][0] as UitestStep[];
    expect(next[1]).not.toBe(GOTO_A);
  });

  it("下移/上移：arrayMove 语义换位", () => {
    const onChange = vi.fn();
    render(
      <StepsEditor
        steps={[GOTO_A, GOTO_B, EXPECT_VISIBLE]}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "下移" })[0]);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_B, GOTO_A, EXPECT_VISIBLE]);
    // 内部 present 已换位（vi.fn 不回写，prop 稳定）：末卡上移一位
    fireEvent.click(screen.getAllByRole("button", { name: "上移" })[2]);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_B, EXPECT_VISIBLE, GOTO_A]);
  });

  it("首卡上移/末卡下移按钮禁用", () => {
    render(<StepsEditor steps={[GOTO_A, GOTO_B]} onChange={vi.fn()} />);
    const upButtons = screen.getAllByRole("button", {
      name: "上移",
    }) as HTMLButtonElement[];
    const downButtons = screen.getAllByRole("button", {
      name: "下移",
    }) as HTMLButtonElement[];
    expect(upButtons[0].disabled).toBe(true);
    expect(upButtons[1].disabled).toBe(false);
    expect(downButtons[0].disabled).toBe(false);
    expect(downButtons[1].disabled).toBe(true);
  });
});

describe("StepsEditor 撤销/重做（history 联动）", () => {
  it("初始不可撤销；删除后撤销 → onChange 收回原数组；重做 → 再收到删除后数组", () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A, GOTO_B]} onChange={onChange} />);
    const undoButton = screen.getByRole("button", {
      name: "撤销",
    }) as HTMLButtonElement;
    const redoButton = screen.getByRole("button", {
      name: "重做",
    }) as HTMLButtonElement;
    expect(undoButton.disabled).toBe(true);
    expect(redoButton.disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "删除此步" })[0]);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_B]);
    expect(undoButton.disabled).toBe(false);
    fireEvent.click(undoButton);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_A, GOTO_B]);
    expect(redoButton.disabled).toBe(false);
    fireEvent.click(redoButton);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_B]);
  });

  it("展开卡表单编辑入栈：改 url → 撤销 → onChange 收回编辑前数组", () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A]} onChange={onChange} />);
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/changed" },
    });
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "goto", url: "/changed" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(onChange).toHaveBeenLastCalledWith([GOTO_A]);
  });
});

/** 受控 harness：onChange 回写 state 重渲染（与真实父层同语义——每次
 *  编辑回流全新数组引用，裁定修复的回归锚点场景） */
function renderControlled(initial: UitestStep[]) {
  const onChange = vi.fn();
  function Harness() {
    const [steps, setSteps] = useState(initial);
    const handleChange = (next: UitestStep[]) => {
      onChange(next);
      setSteps(next);
    };
    return <StepsEditor steps={steps} onChange={handleChange} />;
  }
  render(<Harness />);
  return { onChange };
}

describe("StepsEditor 受控回流深等守卫（undo 栈不被等值回流清空）", () => {
  it("受控用法：编辑 → 回流新引用 → undo 仍回退、redo 仍前滚（卡片随回流重渲）", () => {
    const { onChange } = renderControlled([GOTO_A, GOTO_B]);
    const undoButton = screen.getByRole("button", {
      name: "撤销",
    }) as HTMLButtonElement;
    const redoButton = screen.getByRole("button", {
      name: "重做",
    }) as HTMLButtonElement;
    fireEvent.click(screen.getAllByRole("button", { name: "删除此步" })[0]);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_B]);
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    // 等值新引用回流不清栈：undo 回退且父层收回到原数组、卡片恢复 2 张
    expect(undoButton.disabled).toBe(false);
    fireEvent.click(undoButton);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_A, GOTO_B]);
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
    // undo 的回流同样不清 future：redo 前滚
    expect(redoButton.disabled).toBe(false);
    fireEvent.click(redoButton);
    expect(onChange).toHaveBeenLastCalledWith([GOTO_B]);
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
  });

  it("外部权威变化（深不等新引用）分模式（第三批 spec §3-6）：表单模式并入历史（undo 可回到变化前、redo 清空），JSON 模式重置栈", () => {
    // 表单模式：录制插入/拾取回填等外部变化视同一次 commit
    const { rerender } = render(
      <StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />,
    );
    const undoButton = screen.getByRole("button", {
      name: "撤销",
    }) as HTMLButtonElement;
    const redoButton = screen.getByRole("button", {
      name: "重做",
    }) as HTMLButtonElement;
    fireEvent.click(screen.getAllByRole("button", { name: "复制此步" })[0]);
    expect(undoButton.disabled).toBe(false);
    // 外部深不等新引用（录制插入）→ 并入历史而非重置；新变化清空 redo
    rerender(
      <StepsEditor
        steps={[{ kind: "goto", url: "/external" }, { kind: "screenshot" }]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
    expect(redoButton.disabled).toBe(true);
    // undo 可回到变化前（复制后的两步态，内容是 /a 而非 /external）
    expect(undoButton.disabled).toBe(false);
    fireEvent.click(undoButton);
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
    expect(screen.getAllByTestId("step-card")[0].textContent).toContain("/a");

    // JSON 模式：合法编辑（R4 不进栈）与录制追加同经外部面到达——重置
    rerender(<StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    rerender(
      <StepsEditor
        steps={[{ kind: "goto", url: "/external" }, { kind: "screenshot" }]}
        onChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "表单模式" }));
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
    // 栈已被重置：唯一可 undo 的是 switchToForm 的等值 commit——一次
    // undo 内容不变，且 pre-JSON 历史（/a 态）不可达
    fireEvent.click(undoButton);
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
    expect(undoButton.disabled).toBe(true);
  });
});

describe("StepsEditor 表单⇄JSON 双模式", () => {
  it("进入 JSON 模式：默认查看态——pretty 文本（缩进 2）+ 着色 span，卡片隐藏", () => {
    const steps: UitestStep[] = [
      GOTO_A,
      { kind: "wait", for: "timeout", ms: 100 },
    ];
    render(<StepsEditor steps={steps} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    // 查看态：只读高亮 pre 在场，编辑文本域缺席
    const view = screen.getByTestId("json-highlight-view");
    expect(view.textContent).toBe(JSON.stringify(steps, null, 2));
    // 格式化断言：换行 + 两格缩进（非紧凑单行）
    expect(view.textContent).toContain("\n  ");
    expect(screen.queryByTestId("steps-json")).toBeNull();
    expect(screen.queryAllByTestId("step-card")).toHaveLength(0);
    // 高亮 span：key/string/number 各至少一个 span，class 走主题语义 token
    const spans = Array.from(view.querySelectorAll("span"));
    const classOf = (text: string) =>
      spans.find((span) => span.textContent === text)?.className;
    expect(classOf('"kind"')).toBe("text-primary");
    expect(classOf('"/a"')).toBe("text-muted-foreground");
    expect(classOf("100")).toBe("font-medium text-primary-active");
  });

  it("非法 JSON：实时校验错误可见，切回表单被 toast 阻断（仍处 JSON 模式）", () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: "[{bad" },
    });
    expect(screen.getByTestId("json-error")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "表单模式" }));
    expect(toast.error).toHaveBeenCalledWith("JSON 有误，修正后再切回表单模式");
    expect(screen.getByTestId("steps-json")).toBeTruthy();
    expect(screen.queryAllByTestId("step-card")).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("合法 JSON：切回表单提交解析结果（onChange + 卡片重渲）", () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: JSON.stringify([{ kind: "goto", url: "/json-only" }]) },
    });
    fireEvent.click(screen.getByRole("button", { name: "表单模式" }));
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "goto", url: "/json-only" },
    ]);
  });
});

/** 录制工具条接线（第二批 Task 5，spec R17/R20/R22）：编辑器不自持录制
 *  态——recording/onToggleRecord/onPickAssert 由 CaseDetailView 编排注入；
 *  onSelectedChange 上报选中卡（插入位依据 R20——父层存 ref）；onPick
 *  上提定位链行「选取元素」（经 StepForm 透传 LocatorChainEditor）；JSON
 *  模式下外部 steps 变化（录制 recordStep 追加）自行同步 jsonText 显示，
 *  不自动切模式（R22 最终裁定：去 toast，同步文本即达意） */
describe("StepsEditor 录制工具条（第二批 Task 5）", () => {
  it("录制按钮：recording=false 显「录制」点击回调 onToggleRecord；recording=true 显「停止录制」", () => {
    const onToggleRecord = vi.fn();
    const { rerender } = render(
      <StepsEditor
        steps={[GOTO_A]}
        onChange={vi.fn()}
        recording={false}
        onToggleRecord={onToggleRecord}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    expect(onToggleRecord).toHaveBeenCalledTimes(1);
    rerender(
      <StepsEditor
        steps={[GOTO_A]}
        onChange={vi.fn()}
        recording={true}
        onToggleRecord={onToggleRecord}
      />,
    );
    expect(screen.getByRole("button", { name: "停止录制" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
  });

  it.each([
    ["断言可见", "assertVisible"],
    ["断言文本", "assertText"],
    ["断言值", "assertValue"],
  ] as const)(
    "「添加断言」下拉点「%s」→ onPickAssert 分派 %s",
    async (label, kind) => {
      const onPickAssert = vi.fn();
      render(
        <StepsEditor
          steps={[GOTO_A]}
          onChange={vi.fn()}
          onPickAssert={onPickAssert}
        />,
      );
      const trigger = screen.getByRole("button", { name: "添加断言" });
      fireEvent.pointerDown(trigger, { button: 0 });
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole("menuitem", { name: label }));
      expect(onPickAssert).toHaveBeenCalledWith(kind);
    },
  );

  it("onSelectedChange 上报：挂载归零报 null（父层重进编辑清陈旧 ref）；展开报 index、折叠报 null", () => {
    const onSelectedChange = vi.fn();
    render(
      <StepsEditor
        steps={[GOTO_A, GOTO_B]}
        onChange={vi.fn()}
        onSelectedChange={onSelectedChange}
      />,
    );
    expect(onSelectedChange).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[1]);
    expect(onSelectedChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[1]);
    expect(onSelectedChange).toHaveBeenLastCalledWith(null);
  });

  it("定位链行「选取元素」：展开 act 卡点第 2 行准星 → onPick(1)", () => {
    const onPick = vi.fn();
    render(
      <StepsEditor
        steps={[
          {
            kind: "act",
            action: "click",
            locators: [
              { by: "css", selector: ".one" },
              { by: "css", selector: ".two" },
            ],
          },
        ]}
        onChange={vi.fn()}
        onPick={onPick}
      />,
    );
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    const pickButtons = screen.getAllByTestId("locator-pick");
    expect(pickButtons).toHaveLength(2);
    fireEvent.click(pickButtons[1]);
    expect(onPick).toHaveBeenCalledWith(1);
    expect(screen.getAllByRole("button", { name: "移除" })).toHaveLength(2);
  });

  it("未传 onPick：定位行不渲染「选取元素」按钮（仅编排态可达）", () => {
    render(
      <StepsEditor
        steps={[
          {
            kind: "act",
            action: "click",
            locators: [{ by: "css", selector: ".one" }],
          },
        ]}
        onChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    expect(screen.queryAllByTestId("locator-pick")).toHaveLength(0);
  });

  // 终审修复波：团队版 CentralCaseEditor 不传录制/断言 props——控件照常
  // 渲染为可点击 no-op 死按钮（点击零反馈）；照 locator-chain-editor
  // onPick「未传不渲染」先例整体隐藏（隐藏优于置灰——团队面板本就不该
  // 出现编排态入口）
  it("未传 onToggleRecord：录制按钮整体不渲染（团队版无编排态，非置灰）", () => {
    render(<StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />);
    expect(screen.queryByTestId("record-toggle")).toBeNull();
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "停止录制" })).toBeNull();
  });

  it("未传 onPickAssert：「添加断言」下拉整组不渲染（三项断言入口同隐）", () => {
    render(<StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "添加断言" })).toBeNull();
    // 整组隐藏：三项断言菜单项不可达（未开下拉本就不渲染，触发器缺席即证）
    expect(screen.queryByRole("menuitem", { name: "断言可见" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "断言文本" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "断言值" })).toBeNull();
  });

  it("JSON 模式外部 steps 变化（录制追加）：查看态显示同步刷新为 pretty、不自动切模式（R22）", () => {
    const { rerender } = render(
      <StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const recorded: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: ".rec" }],
    };
    rerender(<StepsEditor steps={[GOTO_A, recorded]} onChange={vi.fn()} />);
    expect(screen.getByTestId("json-highlight-view").textContent).toBe(
      JSON.stringify([GOTO_A, recorded], null, 2),
    );
    // 不自动切回表单（仍在 JSON 查看态，卡片不回）
    expect(screen.queryAllByTestId("step-card")).toHaveLength(0);
  });

  it("JSON 模式用户编辑回流（等值新引用）：文本排版不被重置", () => {
    function Harness() {
      const [steps, setSteps] = useState([GOTO_A]);
      return <StepsEditor steps={steps} onChange={(next) => setSteps(next)} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    const pretty = JSON.stringify([GOTO_A], null, 2);
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: pretty },
    });
    expect(
      (screen.getByTestId("steps-json") as HTMLTextAreaElement).value,
    ).toBe(pretty);
  });
});

/** 父层保存链路 harness：onChange 回写 state（CaseDetailView 同语义，
 *  draftState.update({steps})）+ 保存按钮序列化当前 state
 *  （handleSaveEdit serializeSteps(draft.steps) 同构替身）——父层保存
 *  链路（终审 #3）与查看/编辑两态的紧凑落库断言共用 */
function renderControlledWithSave(initial: UitestStep[]) {
  const onChange = vi.fn();
  const saved: string[] = [];
  function Harness() {
    const [steps, setSteps] = useState(initial);
    const handleChange = (next: UitestStep[]) => {
      onChange(next);
      setSteps(next);
    };
    return (
      <div>
        <StepsEditor steps={steps} onChange={handleChange} />
        <button
          type="button"
          onClick={() => {
            saved.push(JSON.stringify(steps));
          }}
        >
          保存
        </button>
      </div>
    );
  }
  render(<Harness />);
  return { onChange, saved };
}

/** 终审 #3/#4：JSON 模式父层保存链路与 undo/redo 禁用——jsonText 原仅
 *  内部 state，父层保存按钮两态可用 → JSON 态直接保存落库旧 steps +
 *  假成功；且 JSON 态点撤销会静默逆转（history 回退 jsonText 滞留） */
describe("StepsEditor JSON 模式父层保存链路（终审 #3/#4）", () => {
  it("JSON 态改文本（合法）→ onChange 即上抛新 steps；不切回直接保存落库新内容", async () => {
    const { onChange, saved } = renderControlledWithSave([GOTO_A]);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: {
        value: JSON.stringify([{ kind: "goto", url: "/json-edit" }]),
      },
    });
    // 合法文本即时上抛（不入 history 栈，R4 保持）：父层 state 即新 steps
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith([
        { kind: "goto", url: "/json-edit" },
      ]),
    );
    // JSON 态不切回表单直接点保存：序列化落库的即新内容（旧缺陷=旧 steps）
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(saved).toEqual([
      JSON.stringify([{ kind: "goto", url: "/json-edit" }]),
    ]);
    // 非法文本不上抛（父层保持最近合法值，编辑中不落半成品）
    const callsBefore = onChange.mock.calls.length;
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: "[{bad" },
    });
    expect(onChange.mock.calls.length).toBe(callsBefore);
  });

  it("JSON 模式：撤销/重做按钮 disabled（history 与 jsonText 脱同步防静默逆转）", () => {
    render(<StepsEditor steps={[GOTO_A, GOTO_B]} onChange={vi.fn()} />);
    // 表单态先制造可撤销 + 可重做历史
    fireEvent.click(screen.getAllByRole("button", { name: "删除此步" })[0]);
    const undoButton = screen.getByRole("button", {
      name: "撤销",
    }) as HTMLButtonElement;
    const redoButton = screen.getByRole("button", {
      name: "重做",
    }) as HTMLButtonElement;
    expect(undoButton.disabled).toBe(false);
    fireEvent.click(undoButton);
    expect(redoButton.disabled).toBe(false);
    // 切 JSON：两按钮均 disabled
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    expect(undoButton.disabled).toBe(true);
    expect(redoButton.disabled).toBe(true);
  });
});

/** JSON 模式查看态/编辑态两态（格式化+高亮批，controller 裁定）：进入
 *  JSON 模式默认查看态（pretty 文本经 tokenizer 着色只读 pre），「编辑
 *  JSON」进编辑态（现状 Textarea 行为原样保留），「完成编辑」或 blur 且
 *  文本合法回查看态（回看重新 pretty），非法文本滞留编辑态不硬切；
 *  查看/编辑切换不动 history 栈（R4 JSON 态不进栈不变）；保存/patch 的
 *  stepsJson 序列化口径仍紧凑 serializeSteps——格式化仅作用显示面，
 *  防排版 diff 产生无谓版本行 */
describe("StepsEditor JSON 查看态/编辑态两态", () => {
  /** 进入 JSON 模式并切编辑态（两态用例共用前置） */
  function enterJsonEditMode() {
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
  }

  it("「编辑 JSON」→ Textarea 出现可打字；合法后「完成编辑」→ 回查看态且重新格式化", () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[GOTO_A]} onChange={onChange} />);
    enterJsonEditMode();
    const textarea = screen.getByTestId("steps-json") as HTMLTextAreaElement;
    expect(screen.queryByTestId("json-highlight-view")).toBeNull();
    // 可打字：用户排版自由（紧凑合法文本照常 onChange 上抛）
    fireEvent.change(textarea, {
      target: { value: '[{"kind":"goto","url":"/compact"}]' },
    });
    expect(textarea.value).toBe('[{"kind":"goto","url":"/compact"}]');
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "goto", url: "/compact" },
    ]);
    // 完成编辑：回查看态，文本重新 pretty（缩进 2）
    fireEvent.click(screen.getByRole("button", { name: "完成编辑" }));
    expect(screen.queryByTestId("steps-json")).toBeNull();
    expect(screen.getByTestId("json-highlight-view").textContent).toBe(
      JSON.stringify([{ kind: "goto", url: "/compact" }], null, 2),
    );
  });

  it("非法文本滞留编辑态：「完成编辑」不硬切（pre 不回归）；blur 亦不切", () => {
    render(<StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />);
    enterJsonEditMode();
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: "[{bad" },
    });
    fireEvent.click(screen.getByRole("button", { name: "完成编辑" }));
    expect(screen.getByTestId("steps-json")).toBeTruthy();
    expect(screen.queryByTestId("json-highlight-view")).toBeNull();
    expect(screen.getByTestId("json-error")).toBeTruthy();
    // blur 且非法：同样滞留编辑态
    fireEvent.blur(screen.getByTestId("steps-json"));
    expect(screen.getByTestId("steps-json")).toBeTruthy();
    expect(screen.queryByTestId("json-highlight-view")).toBeNull();
  });

  it("blur 且当前文本合法 → 回查看态", () => {
    render(<StepsEditor steps={[GOTO_A]} onChange={vi.fn()} />);
    enterJsonEditMode();
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: '[{"kind":"goto","url":"/blur"}]' },
    });
    fireEvent.blur(screen.getByTestId("steps-json"));
    expect(screen.queryByTestId("steps-json")).toBeNull();
    expect(screen.getByTestId("json-highlight-view").textContent).toBe(
      JSON.stringify([{ kind: "goto", url: "/blur" }], null, 2),
    );
  });

  it("保存序列化口径仍紧凑：查看态 pretty 显示与落库紧凑并行不悖（防排版进版本行）", () => {
    const { saved } = renderControlledWithSave([GOTO_A]);
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    // 查看态显示是 pretty……
    expect(screen.getByTestId("json-highlight-view").textContent).toBe(
      JSON.stringify([GOTO_A], null, 2),
    );
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: '[{"kind":"goto","url":"/json-edit"}]' },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    // ……落库仍是紧凑（serializeSteps 同构替身，pretty 排版不进版本行）
    expect(saved).toEqual(['[{"kind":"goto","url":"/json-edit"}]']);
  });
});

/** 批7 块结构化编辑（StepListEditor 嵌套内核）：顶层添加菜单补
 *  loop/branch 两项（八 kind）；块展开体嵌 depth+1 子列表——添加菜单
 *  滤 loop/branch（深度 ≤2 裁定），子列表 CRUD/表单编辑回写整步经
 *  顶层 commit 单源入 undo 栈（编排态 props 不下发子列表） */
describe("StepsEditor 块结构化编辑（批7：StepListEditor 嵌套内核）", () => {
  const LOOP_WITH_CHILD: UitestStep = {
    kind: "loop",
    over: "items",
    steps: [GOTO_A],
  };

  it("顶层「添加步骤」菜单含循环/分支（八 kind）", async () => {
    render(<StepsEditor steps={[]} onChange={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "添加步骤" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    expect(await screen.findByRole("menuitem", { name: "循环" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "分支" })).toBeTruthy();
    expect(screen.getAllByRole("menuitem")).toHaveLength(8);
  });

  it("展开 loop 块：子列表添加菜单滤循环/分支；块内添加/子步编辑经顶层 commit 入 undo 栈", async () => {
    const onChange = vi.fn();
    render(<StepsEditor steps={[LOOP_WITH_CHILD]} onChange={onChange} />);
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    // 块展开体子列表在场（子卡 = 块内 goto）
    expect(screen.getAllByTestId("step-sublist")).toHaveLength(1);
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
    // 子列表「添加步骤」菜单：无循环/分支（深度拦截），原子 kind 可加
    const subTrigger = screen.getAllByRole("button", { name: "添加步骤" })[1];
    fireEvent.pointerDown(subTrigger, { button: 0 });
    fireEvent.click(subTrigger);
    expect(screen.queryByRole("menuitem", { name: "循环" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "分支" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "截图" }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith([
        {
          kind: "loop",
          over: "items",
          steps: [GOTO_A, makeDefaultStep("screenshot")],
        },
      ]),
    );
    // 子步表单编辑（展开子卡改 url）同经顶层 commit
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[1]);
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/b" },
    });
    expect(onChange).toHaveBeenLastCalledWith([
      {
        kind: "loop",
        over: "items",
        steps: [{ kind: "goto", url: "/b" }, makeDefaultStep("screenshot")],
      },
    ]);
    // undo 两跳分别回退子步编辑与子步添加（history 单源在顶层）
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(onChange).toHaveBeenLastCalledWith([
      {
        kind: "loop",
        over: "items",
        steps: [GOTO_A, makeDefaultStep("screenshot")],
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(onChange).toHaveBeenLastCalledWith([LOOP_WITH_CHILD]);
  });
});
