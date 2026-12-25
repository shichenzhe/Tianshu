// @vitest-environment jsdom
/**
 * 节点公共字段区单测（并行汇合批 3，设计 §7）：出错策略对除 start / approve
 * 外的全部节点类型显示；「等所有上游分支完成」开关按入边数显示、关掉时
 * 删键。经属性面板 NodePropertiesPanel 直渲（nodeFieldsOf 的生产消费方），
 * 壳把补丁应用回图再重渲，断言用户看得到的联动。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: () => () => {},
  send: () => {},
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});

// Radix Select 在 jsdom 的最小桩（tests/ai/create-task-project.test.tsx 先例）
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

import NodePropertiesPanel from "@/domains/ai/orchestration/components/NodePropertiesPanel";
import type {
  GraphJson,
  GraphNode,
} from "@/domains/ai/orchestration/api/graph.schema";
import {
  FACTORY,
  hasErrorPolicy,
  NODE_KINDS,
  type GraphNodePatch,
} from "@/domains/ai/orchestration/lib/graph-editor-model";

const ON_ERROR = "chat:orchestration.editor.onError";
const ON_ERROR_ABORT = "chat:orchestration.editor.onErrorAbort";
const ON_ERROR_DEFAULT = "chat:orchestration.editor.onErrorDefault";
const ERROR_OUTPUT = "chat:orchestration.editor.errorOutput";
const WAIT_FOR_ALL = "chat:orchestration.editor.waitForAll";

const g = (nodes: object[], edges: object[]): GraphJson =>
  ({ version: 1, inputSchema: {}, nodes, edges }) as GraphJson;
const named = (node: GraphNode): GraphNode => ({ ...node, name: node.id });

/** 带状态的壳：补丁应用回图再重渲（受控面板的真实联动），补丁同时记进
 *  返回的数组供断言 */
function renderPanel(graph: GraphJson, selectedId: string) {
  const patches: Array<[string, GraphNodePatch]> = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Harness() {
    const [current, setCurrent] = useState(graph);
    return (
      <QueryClientProvider client={client}>
        <NodePropertiesPanel
          graph={current}
          name="g"
          description=""
          selectedId={selectedId}
          onPatchNode={(id, patch) => {
            patches.push([id, patch]);
            setCurrent((prev) => ({
              ...prev,
              // patch 是各类型字段的交叉，spread 后不再是可辨识联合的
              // 成员——运行时 patch 只带当前类型的键，断言回 GraphNode
              nodes: prev.nodes.map((n) =>
                n.id === id ? ({ ...n, ...patch } as GraphNode) : n,
              ),
            }));
          }}
          onSwitchKind={vi.fn()}
          onRenameNode={vi.fn()}
          onRemoveNode={vi.fn()}
          onRemoveEdge={vi.fn()}
          onPatchEdgeCondition={vi.fn()}
          onGraphMeta={vi.fn()}
          idLocked={() => false}
        />
      </QueryClientProvider>
    );
  }
  render(<Harness />);
  return patches;
}

/** 出错策略字段的 label（Radix 触发器没有可访问名，getByRole 的 name
 *  匹配不到——出现与否看 label，取值看触发器的 textContent） */
function onErrorLabel(): HTMLElement | undefined {
  return screen.queryAllByText(ON_ERROR).find((el) => el.tagName === "LABEL");
}

/** 出错策略下拉的触发器：按 label 找同组的 combobox */
function findOnErrorSelect(): HTMLElement {
  const trigger =
    onErrorLabel()?.parentElement?.querySelector('[role="combobox"]');
  if (!trigger) {
    throw new Error("出错策略下拉未渲染");
  }
  return trigger as HTMLElement;
}

/** Radix Select 选项切换：mouse pointerDown 展开 + click 选中 */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

/** 默认值输入框：按 Field 的 label 文本找同组的 textarea */
function findErrorOutputBox(): HTMLTextAreaElement {
  const label = screen
    .getAllByText(ERROR_OUTPUT)
    .find((el) => el.tagName === "LABEL");
  const box = label?.parentElement?.querySelector("textarea");
  if (!box) {
    throw new Error("默认值输入框未渲染");
  }
  return box as HTMLTextAreaElement;
}

describe("出错策略：除 start / approve 外的节点类型共用", () => {
  it("code 节点显示出错策略；选「使用默认值继续」后出现默认值输入框，输入与清空都回写", async () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(g([named(FACTORY.code("c"))], []), "c");
    const trigger = findOnErrorSelect();
    expect(trigger.textContent).toBe(ON_ERROR_ABORT);
    await selectOption(trigger, ON_ERROR_DEFAULT);
    expect(patches).toContainEqual(["c", { onError: "defaultValue" }]);
    expect(findOnErrorSelect().textContent).toBe(ON_ERROR_DEFAULT);
    const box = findErrorOutputBox();
    fireEvent.change(box, { target: { value: "兜底" } });
    expect(patches).toContainEqual(["c", { errorOutput: "兜底" }]);
    expect(box.value).toBe("兜底");
    fireEvent.change(box, { target: { value: "" } });
    expect(patches.at(-1)).toStrictEqual(["c", { errorOutput: undefined }]);
  });

  it("缺省「中断流程」时没有默认值输入框；已存的默认值回显", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g([named(FACTORY.code("c"))], []), "c");
    expect(findOnErrorSelect().textContent).toBe(ON_ERROR_ABORT);
    expect(
      screen
        .queryAllByText(ERROR_OUTPUT)
        .filter((el) => el.tagName === "LABEL"),
    ).toHaveLength(0);
    cleanup();
    renderPanel(
      g(
        [
          {
            ...named(FACTORY.http("h")),
            onError: "defaultValue",
            errorOutput: "暂无数据",
          },
        ],
        [],
      ),
      "h",
    );
    expect(findErrorOutputBox().value).toBe("暂无数据");
  });
});

/** start / approve 之外的每一种类型各一条（合成一条在并行负载下会超时） */
const POLICY_KINDS = NODE_KINDS.filter(hasErrorPolicy);

describe.each(POLICY_KINDS)("出错策略：%s 节点", (kind) => {
  it("属性面板显示出错策略", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g([named(FACTORY[kind]("n"))], []), "n");
    // 可选链找不到时短路成 undefined 而非 null——not.toBeNull() 对它
    // 照样通过，断言没有守护力，须用 toBeTruthy()
    expect(
      onErrorLabel()?.parentElement?.querySelector('[role="combobox"]'),
    ).toBeTruthy();
  });
});

describe("start 与 approve 不显示出错策略", () => {
  it("两个节点都不显示出错策略", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g([named(FACTORY.start("start"))], []), "start");
    expect(onErrorLabel()).toBeUndefined();
    cleanup();
    renderPanel(g([named(FACTORY.approve("ap"))], []), "ap");
    expect(onErrorLabel()).toBeUndefined();
  });

  it("没有出错策略的节点类型恰好是 start 与 approve", () => {
    expect(NODE_KINDS.filter((kind) => !POLICY_KINDS.includes(kind))).toEqual([
      "start",
      "approve",
    ]);
  });
});

describe("等所有上游分支完成：按入边数显示的开关", () => {
  /** a、b 两条入边汇入 j（kind 缺省 merge）；extra 覆盖在 j 上 */
  const fanIn = (extra: object = {}, kind: keyof typeof FACTORY = "merge") =>
    g(
      [
        { ...named(FACTORY[kind]("j")), ...extra },
        named(FACTORY.code("a")),
        named(FACTORY.code("b")),
      ],
      [
        { from: "a", to: "j" },
        { from: "b", to: "j" },
      ],
    );

  it("两条入边的节点显示开关；打开回写 true，开关随之点亮", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(fanIn(), "j");
    const toggle = screen.getByRole("switch", { name: WAIT_FOR_ALL });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(patches).toContainEqual(["j", { waitForAll: true }]);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("再点关掉回写 undefined（删键，不写 false）", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(fanIn({ waitForAll: true }), "j");
    const toggle = screen.getByRole("switch", { name: WAIT_FOR_ALL });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(patches).toStrictEqual([["j", { waitForAll: undefined }]]);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("JSON 里写了 false 的非规范形态：开关显示为关，打开写 true", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(fanIn({ waitForAll: false }), "j");
    const toggle = screen.getByRole("switch", { name: WAIT_FOR_ALL });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(patches).toContainEqual(["j", { waitForAll: true }]);
  });

  /** c 只有一条入边（来自 a）；extra 覆盖在 c 上 */
  const lone = (extra: object = {}) => [
    { ...named(FACTORY.code("c")), ...extra },
    named(FACTORY.code("a")),
  ];
  const loneEdges = [{ from: "a", to: "c" }];

  it("只有一条入边时不显示；已打开的照常显示，好让用户能关掉", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g(lone(), loneEdges), "c");
    expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
    cleanup();
    renderPanel(g(lone({ waitForAll: true }), loneEdges), "c");
    expect(
      screen
        .getByRole("switch", { name: WAIT_FOR_ALL })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("start 节点不显示开关（手写了 waitForAll 也没处开——start 不能带入边，等齐对它没有意义）", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(
      g([{ ...named(FACTORY.start("s")), waitForAll: true }], []),
      "s",
    );
    expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
  });

  it("入边不足、已开着的开关：点关掉即删键，开关随之消失", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(g(lone({ waitForAll: true }), loneEdges), "c");
    fireEvent.click(screen.getByRole("switch", { name: WAIT_FOR_ALL }));
    expect(patches).toStrictEqual([["c", { waitForAll: undefined }]]);
    expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
  });

  it("approve 节点有两条入边：只出开关，不出出错策略", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(fanIn({}, "approve"), "j");
    expect(screen.getByRole("switch", { name: WAIT_FOR_ALL })).toBeTruthy();
    expect(onErrorLabel()).toBeUndefined();
  });
});
