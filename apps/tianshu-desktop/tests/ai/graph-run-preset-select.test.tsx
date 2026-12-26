// @vitest-environment jsdom
/**
 * 运行抽屉左栏的输入记忆下拉（工作流列表第 3 批，设计 §6）：第一项「上次输入」、各预设、
 * 末尾「存为预设」「删除当前预设」两个动作；存与删各带一个对话框。规则在
 * hooks/use-run-input-memory（有自己的测试），这里给的是一份替身。真实 i18n（zh-CN）。
 */
import { useState } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import "../../src-react/i18n";
import type { RunPreset } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import {
  LAST_INPUT_KEY,
  PRESET_DELETE_ACTION,
  PRESET_SAVE_ACTION,
  type RunInputMemory,
  type RunPresetDialog,
} from "../../src-react/domains/ai/orchestration/hooks/use-run-input-memory";
import { GraphRunPresetSelect } from "../../src-react/domains/ai/orchestration/components/graph-run-preset-select";
import {
  installRadixStubs,
  MOUSE_POINTER_DOWN,
  removeRadixStubs,
  selectOption,
} from "../uitest/case-table-test-utils";

const preset = (id: string, name: string): RunPreset => ({
  id,
  name,
  inputs: { q: name },
  workspaceId: 3,
});
const PRESETS = [preset("p_a", "冒烟"), preset("p_b", "回归")];
const SAVE_LABEL = "存为预设…";
const DELETE_LABEL = "删除当前预设";

/** 替身：选中项与对话框由这份替身自己持有，动作两项照 hook 的规则打开对话框；
 *  `over` 盖在上面（不可用、没有上次输入、满额、替换掉某个动作） */
function Harness({ over = {} }: { over?: Partial<RunInputMemory> }) {
  const [dialog, setDialog] = useState<RunPresetDialog>(null);
  const [activeKey, setActiveKey] = useState(over.activeKey ?? "");
  const memory: RunInputMemory = {
    visible: true,
    activeKey,
    hasLastInput: true,
    presets: PRESETS,
    limitReached: false,
    dialog,
    pick: (key) => {
      if (key === PRESET_SAVE_ACTION) {
        setDialog("save");
      } else if (key === PRESET_DELETE_ACTION) {
        setDialog("delete");
      } else {
        setActiveKey(key);
      }
    },
    loadInputs: vi.fn(),
    savePreset: vi.fn(async () => true),
    deleteActive: vi.fn(async () => true),
    closeDialog: () => setDialog(null),
    ...over,
  };
  return <GraphRunPresetSelect memory={memory} />;
}

const trigger = () => screen.getByTestId("run-preset-select");
const openOptions = () => fireEvent.pointerDown(trigger(), MOUSE_POINTER_DOWN);
const optionNames = async () =>
  (await screen.findAllByRole("option")).map((option) => option.textContent);
const saveDialog = () => screen.findByRole("dialog", { name: "存为预设" });
const nameBox = (box: HTMLElement) =>
  within(box).getByRole("textbox", { name: "名称" }) as HTMLInputElement;

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(cleanup);

describe("输入记忆下拉", () => {
  it("不可用（远程主机 / 读取失败）：什么都不出", () => {
    const { container } = render(<Harness over={{ visible: false }} />);
    expect(container.firstChild).toBeNull();
  });

  it("选项：有上次输入时第一项是「上次输入」，下面是各预设，末尾是「存为预设」「删除当前预设」；没有上次输入就没有那一项", async () => {
    const first = render(<Harness />);
    openOptions();
    expect(await optionNames()).toEqual([
      "上次输入",
      "冒烟",
      "回归",
      SAVE_LABEL,
      DELETE_LABEL,
    ]);
    first.unmount();
    render(<Harness over={{ hasLastInput: false }} />);
    openOptions();
    expect(await optionNames()).toEqual([
      "冒烟",
      "回归",
      SAVE_LABEL,
      DELETE_LABEL,
    ]);
  });

  it("选一项就把它的键交给 pick", async () => {
    const pick = vi.fn();
    render(<Harness over={{ pick }} />);
    await selectOption(trigger(), "冒烟");
    expect(pick).toHaveBeenCalledWith("p_a");
  });

  it("触发器显示选中项的名称：预设是它的名称、上次输入是「上次输入」；都没选中显示占位", () => {
    const first = render(<Harness over={{ activeKey: "p_b" }} />);
    expect(trigger().textContent).toContain("回归");
    first.unmount();
    const second = render(<Harness over={{ activeKey: LAST_INPUT_KEY }} />);
    expect(trigger().textContent).toContain("上次输入");
    second.unmount();
    render(<Harness />);
    expect(trigger().textContent).toContain("带出上次输入或预设");
  });

  it("预设满额：「存为预设」不可选，下拉下面出一行上限提示", async () => {
    render(<Harness over={{ limitReached: true }} />);
    expect(screen.getByText("预设最多 20 组，要存新的先删掉一组")).toBeTruthy();
    openOptions();
    const save = (await screen.findAllByRole("option")).find(
      (option) => option.textContent === SAVE_LABEL,
    )!;
    expect(save.getAttribute("aria-disabled")).toBe("true");
  });

  it("选中的不是预设（没选、或选的是上次输入）：「删除当前预设」不可选；选中预设后可选", async () => {
    const first = render(<Harness over={{ activeKey: LAST_INPUT_KEY }} />);
    openOptions();
    const disabled = (await screen.findAllByRole("option")).find(
      (option) => option.textContent === DELETE_LABEL,
    )!;
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    first.unmount();
    render(<Harness over={{ activeKey: "p_a" }} />);
    openOptions();
    const enabled = (await screen.findAllByRole("option")).find(
      (option) => option.textContent === DELETE_LABEL,
    )!;
    expect(enabled.getAttribute("aria-disabled")).toBeNull();
  });

  it("「存为预设」打开命名对话框：名称去首尾空白后交给 savePreset；成功后对话框关上", async () => {
    const savePreset = vi.fn(async () => true);
    render(<Harness over={{ savePreset }} />);
    await selectOption(trigger(), SAVE_LABEL);
    const box = await saveDialog();
    const save = within(box).getByRole("button", {
      name: "保存",
    }) as HTMLButtonElement;
    // 名称是空的：保存不可点
    expect(save.disabled).toBe(true);
    fireEvent.change(nameBox(box), { target: { value: "  冒烟 " } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(savePreset).toHaveBeenCalledWith("冒烟"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "存为预设" })).toBeNull(),
    );
  });

  it("没存上（savePreset 回 false）：对话框还开着，名称留着", async () => {
    const savePreset = vi.fn(async () => false);
    render(<Harness over={{ savePreset }} />);
    await selectOption(trigger(), SAVE_LABEL);
    const box = await saveDialog();
    fireEvent.change(nameBox(box), { target: { value: "冒烟" } });
    fireEvent.click(within(box).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(savePreset).toHaveBeenCalledWith("冒烟"));
    expect(
      nameBox(screen.getByRole("dialog", { name: "存为预设" })).value,
    ).toBe("冒烟");
  });

  it("「删除当前预设」打开确认框，写着删的是哪一个：点「删除」调 deleteActive 并关上", async () => {
    const deleteActive = vi.fn(async () => true);
    render(<Harness over={{ deleteActive, activeKey: "p_a" }} />);
    await selectOption(trigger(), DELETE_LABEL);
    const box = await screen.findByRole("alertdialog");
    expect(box.textContent).toContain("预设「冒烟」会被删除");
    fireEvent.click(within(box).getByRole("button", { name: "删除" }));
    await waitFor(() => expect(deleteActive).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
