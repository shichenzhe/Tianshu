// @vitest-environment jsdom
/**
 * GraphRunInputForm（工作流列表第 2 批，自试运行弹窗原样抽出）：受控的变量表单 + 工作空间
 * 选择。按字段类型出控件、标签与控件关联（控件有可访问名）、改动经回调回传、工作空间
 * 缺省选第一个。真实 i18n（zh-CN）据文案断言。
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
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: {
    list: vi.fn(async () => [
      { id: 3, name: "ws-a" },
      { id: 5, name: "ws-b" },
    ]),
  },
}));

import "../../src-react/i18n";
import type {
  GraphInputValue,
  NormalizedInputField,
} from "../../src-react/domains/ai/orchestration/api/graph.schema";
import { GraphRunInputForm } from "../../src-react/domains/ai/orchestration/components/graph-run-input-form";
import {
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "../uitest/case-table-test-utils";

const FIELDS: NormalizedInputField[] = [
  { key: "q", type: "string", required: true, description: "查询词" },
  { key: "n", type: "number", required: false },
  { key: "mode", type: "enum", required: false, enumValues: ["fast", "slow"] },
  { key: "on", type: "boolean", required: false },
  { key: "payload", type: "json", required: false },
];
const INITIAL: Record<string, GraphInputValue> = {
  q: "",
  n: "",
  mode: "",
  on: false,
  payload: "",
};

const onValuesChange = vi.fn();
const onWorkspaceIdChange = vi.fn();

/** 照调用方的样子持有表单值（弹窗与抽屉都是这样用的） */
function Harness({ fields = FIELDS }: { fields?: NormalizedInputField[] }) {
  const [values, setValues] =
    useState<Record<string, GraphInputValue>>(INITIAL);
  const [workspaceId, setWorkspaceId] = useState<number | null>(null);
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GraphRunInputForm
        fields={fields}
        values={values}
        onValuesChange={(next) => {
          onValuesChange(next);
          setValues(next);
        }}
        workspaceId={workspaceId}
        onWorkspaceIdChange={(id) => {
          onWorkspaceIdChange(id);
          setWorkspaceId(id);
        }}
      />
    </QueryClientProvider>
  );
}

const workspaceBox = () => screen.getByRole("combobox", { name: "工作空间" });

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(() => {
  cleanup();
  onValuesChange.mockClear();
  onWorkspaceIdChange.mockClear();
});

describe("GraphRunInputForm", () => {
  it("按字段类型出控件，标签与控件关联", () => {
    render(<Harness />);
    expect(screen.getByRole("textbox", { name: /^q/ }).tagName).toBe("INPUT");
    expect(screen.getByRole("spinbutton", { name: /^n/ }).tagName).toBe(
      "INPUT",
    );
    expect(screen.getByRole("combobox", { name: /^mode/ })).toBeTruthy();
    expect(screen.getByRole("switch", { name: /^on/ })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /^payload/ }).tagName).toBe(
      "TEXTAREA",
    );
    expect(workspaceBox()).toBeTruthy();
  });

  it("改值经 onValuesChange 回传（合并进现有值）；数字框空串不上送成 NaN", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: /^q/ }), {
      target: { value: "日报" },
    });
    expect(onValuesChange).toHaveBeenLastCalledWith({ ...INITIAL, q: "日报" });
    fireEvent.change(screen.getByRole("spinbutton", { name: /^n/ }), {
      target: { value: "12" },
    });
    expect(onValuesChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ n: 12 }),
    );
    fireEvent.change(screen.getByRole("spinbutton", { name: /^n/ }), {
      target: { value: "" },
    });
    expect(onValuesChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ n: "" }),
    );
    fireEvent.click(screen.getByRole("switch", { name: /^on/ }));
    expect(onValuesChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ on: true }),
    );
  });

  it("枚举下拉选中后回传；json 非法文本出提示", async () => {
    render(<Harness />);
    await selectOption(screen.getByRole("combobox", { name: /^mode/ }), "slow");
    expect(onValuesChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "slow" }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^payload/ }), {
      target: { value: "{a:1}" },
    });
    expect(screen.getByText("须为合法的 JSON 对象/数组文本")).toBeTruthy();
  });

  it("工作空间缺省选第一个；换一个经 onWorkspaceIdChange 回传", async () => {
    render(<Harness />);
    await waitFor(() => expect(onWorkspaceIdChange).toHaveBeenCalledWith(3));
    await waitFor(() => expect(workspaceBox().textContent).toContain("ws-a"));
    await selectOption(workspaceBox(), "ws-b");
    expect(onWorkspaceIdChange).toHaveBeenLastCalledWith(5);
    expect(workspaceBox().textContent).toContain("ws-b");
  });

  it("图没有声明变量：出一句说明，没有变量控件，工作空间照出", async () => {
    render(<Harness fields={[]} />);
    expect(screen.getByText("该工作流未声明输入变量，可直接运行")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    await waitFor(() => expect(workspaceBox()).toBeTruthy());
  });

  it("带进来的工作空间不在清单里（被删了 / 没权限了——上次输入与预设里存的是当时的 id）：回到缺省选第一个", async () => {
    const onPick = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <GraphRunInputForm
          fields={FIELDS}
          values={INITIAL}
          onValuesChange={() => {}}
          workspaceId={99}
          onWorkspaceIdChange={onPick}
        />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(3));
  });
});
