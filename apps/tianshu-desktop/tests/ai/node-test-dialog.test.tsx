// @vitest-environment jsdom
/**
 * 单节点测试弹窗（components/NodeTestDialog）：失败时错误码 / 一句话 /
 * 详情三段都在，详情可复制；节点用了默认值时出降级提示与原因；没有详情、
 * 没有降级时对应的块不出。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn(async () => [{ id: 3, name: "ws" }]) },
}));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: { testNode: vi.fn() },
  }),
);
/** 复制走共用 hook：真实现照跑（写剪贴板 + toast），另记一笔调用——钉住
 *  「弹窗不自带一份复制逻辑」 */
const copyTextCalls = vi.fn();
vi.mock(
  "../../src-react/domains/ai/chat/hooks/use-copy-text",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/chat/hooks/use-copy-text")
      >();
    return {
      ...actual,
      useCopyText: () => {
        const state = actual.useCopyText();
        return {
          ...state,
          copyText: (text: string) => {
            copyTextCalls(text);
            return state.copyText(text);
          },
        };
      },
    };
  },
);

import { toast } from "sonner";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";
import { GraphApi } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import NodeTestDialog from "../../src-react/domains/ai/orchestration/components/NodeTestDialog";
import type { GraphNode } from "../../src-react/domains/ai/orchestration/api/graph.schema";

/** 不引用任何变量的节点：弹窗没有占位符表单，工作空间就绪即可运行 */
const node = {
  id: "solo",
  name: "代码",
  kind: "code",
  language: "nodejs",
  script: "console.log(1)",
  outputMode: "text",
} as unknown as GraphNode;

const FAILED = {
  ok: false,
  code: "code_exit_nonzero",
  message: "node 退出异常（exit=2）",
  detail: "Traceback (most recent call last):\n  最后一行",
};
const DETAIL_LABEL = "chat:orchestration.trace.errorDetail";
const RUN = "chat:orchestration.editor.testNodeRun";

function stubClipboard(writeText: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
  });
}

/** 挂载、点一次「运行」、等按钮可用后交给调用方等结果 */
async function runOnce(outcome: unknown, until: () => Promise<unknown>) {
  vi.mocked(GraphApi.testNode).mockResolvedValueOnce(outcome as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NodeTestDialog node={node} open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole("button", { name: RUN });
  await waitFor(() =>
    expect((button as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(button);
  return until();
}

describe("NodeTestDialog 失败详情", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    stubClipboard(vi.fn(async () => {}));
  });

  it("错误码、一句话、详情三段都在", async () => {
    await runOnce(FAILED, () => screen.findByLabelText(DETAIL_LABEL));
    expect(
      screen.getByText("chat:orchestration.editor.testNodeError"),
    ).toBeTruthy();
    expect(screen.getByText("code_exit_nonzero")).toBeTruthy();
    expect(screen.getByText("node 退出异常（exit=2）")).toBeTruthy();
    expect(screen.getByLabelText(DETAIL_LABEL).textContent).toBe(FAILED.detail);
  });

  it("点复制：写入详情全文并提示已复制", async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    await runOnce(FAILED, () =>
      screen.findByRole("button", { name: "common:copy" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(FAILED.detail));
    expect(toast.success).toHaveBeenCalledWith("common:copied");
  });

  it("复制走共用的 useCopyText，弹窗不自带一份复制逻辑", async () => {
    await runOnce(FAILED, () =>
      screen.findByRole("button", { name: "common:copy" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
    await waitFor(() =>
      expect(copyTextCalls).toHaveBeenCalledWith(FAILED.detail),
    );
  });

  it.each([
    [
      "被拒",
      () => {
        throw new Error("denied");
      },
    ],
    ["剪贴板不存在", undefined],
  ])("复制失败（%s）：提示复制失败，不抛未处理的异常", async (_case, impl) => {
    stubClipboard(impl === undefined ? undefined : vi.fn(async () => impl()));
    await runOnce(FAILED, () =>
      screen.findByRole("button", { name: "common:copy" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("common:copyFailed"),
    );
  });

  it("详情里形似标记的文本按原文显示，不被当成标记", async () => {
    await runOnce({ ...FAILED, detail: "<b>bold</b> 不是标记" }, () =>
      screen.findByLabelText(DETAIL_LABEL),
    );
    const box = screen.getByLabelText(DETAIL_LABEL);
    expect(box.textContent).toBe("<b>bold</b> 不是标记");
    expect(box.querySelector("b")).toBeNull();
  });

  it.each([
    ["Windows 换行显示成一个换行", "第一行\r\n第二行", "第一行\n第二行"],
    [
      "七万字符的详情界面不再截一次",
      `${"x".repeat(70_000)}\n末尾的报错`,
      `${"x".repeat(70_000)}\n末尾的报错`,
    ],
  ])("%s", async (_case, detail, shown) => {
    await runOnce({ ...FAILED, detail }, () =>
      screen.findByLabelText(DETAIL_LABEL),
    );
    expect(screen.getByLabelText(DETAIL_LABEL).textContent).toBe(shown);
  });

  it("没有详情：不出详情块；上一次的详情不残留", async () => {
    await runOnce(FAILED, () => screen.findByLabelText(DETAIL_LABEL));
    vi.mocked(GraphApi.testNode).mockResolvedValueOnce({
      ok: false,
      code: "approve_requires_checkpointer",
      message: "审批节点不支持单节点测试",
    } as never);
    fireEvent.click(screen.getByRole("button", { name: RUN }));
    await screen.findByText("approve_requires_checkpointer");
    expect(screen.queryByLabelText(DETAIL_LABEL)).toBeNull();
  });

  it("调用本身抛错：走同一套失败渲染", async () => {
    vi.mocked(GraphApi.testNode).mockRejectedValueOnce(new Error("通道断了"));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NodeTestDialog node={node} open onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
    const button = await screen.findByRole("button", { name: RUN });
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(button);
    await screen.findByText("通道断了");
    expect(screen.getByText("UNKNOWN")).toBeTruthy();
    expect(screen.queryByLabelText(DETAIL_LABEL)).toBeNull();
  });
});

describe("NodeTestDialog 降级提示", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());

  it("节点用了默认值：出提示与原因，输出照常显示", async () => {
    await runOnce(
      {
        ok: true,
        output: "兜底文案",
        fallback: { code: "llm_timeout", message: "模型调用超时" },
      },
      () => screen.findByText("chat:orchestration.editor.testNodeFallback"),
    );
    expect(screen.getByText("llm_timeout: 模型调用超时")).toBeTruthy();
    expect(screen.getByText("兜底文案")).toBeTruthy();
  });

  it("原因行可换行：没有空格的长串不横向撑开弹窗", async () => {
    // jsdom 量不了布局，钉的是让长串断行的类名
    const reason = `llm_timeout: ${"x".repeat(3000)}`;
    await runOnce(
      {
        ok: true,
        output: "兜底文案",
        fallback: { code: "llm_timeout", message: "x".repeat(3000) },
      },
      () => screen.findByText(reason),
    );
    expect(screen.getByText(reason).className).toMatch(/\bbreak-all\b/);
  });

  it("正常成功：不出降级提示", async () => {
    await runOnce({ ok: true, output: "正常输出" }, () =>
      screen.findByText("chat:orchestration.editor.testNodeOutput"),
    );
    expect(
      screen.queryByText("chat:orchestration.editor.testNodeFallback"),
    ).toBeNull();
  });

  it("输出被长度上限截断：输出上方出提示块，输出照常显示", async () => {
    await runOnce({ ok: true, output: "半截回答", truncated: true }, () =>
      screen.findByText("chat:orchestration.trace.truncated"),
    );
    expect(
      screen.getByText("chat:orchestration.trace.truncatedHint"),
    ).toBeTruthy();
    expect(screen.getByText("半截回答")).toBeTruthy();
  });

  it("没带 truncated：不出提示块", async () => {
    await runOnce({ ok: true, output: "完整回答" }, () =>
      screen.findByText("完整回答"),
    );
    expect(screen.queryByText("chat:orchestration.trace.truncated")).toBeNull();
  });
});

describe("降级提示的文案", () => {
  it("中英文都在", () => {
    const zh = zhChat as { orchestration: { editor: Record<string, unknown> } };
    const en = enChat as { orchestration: { editor: Record<string, unknown> } };
    expect(zh.orchestration.editor.testNodeFallback).toBe(
      "节点失败，以下是默认值",
    );
    expect(en.orchestration.editor.testNodeFallback).toBe(
      "Node failed. The output below is the default value",
    );
  });
});

describe("NodeTestDialog 失败项死信", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());

  it("循环节点有失败的项：输出照常显示，下面列出死信", async () => {
    await runOnce(
      { ok: true, output: "汇总", errorOutput: "第 2 项失败: boom" },
      () => screen.findByText("chat:orchestration.trace.deadLetter"),
    );
    expect(screen.getByText("第 2 项失败: boom")).toBeTruthy();
    expect(screen.getByText("汇总")).toBeTruthy();
    const deadLetter = screen.getByLabelText(
      "chat:orchestration.trace.deadLetter",
    );
    expect(
      screen.getByText("汇总").compareDocumentPosition(deadLetter) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("没有死信：不出这一块", async () => {
    await runOnce({ ok: true, output: "正常输出" }, () =>
      screen.findByText("chat:orchestration.editor.testNodeOutput"),
    );
    expect(
      screen.queryByText("chat:orchestration.trace.deadLetter"),
    ).toBeNull();
  });
});

describe("NodeTestDialog 失败消息与详情块的布局（并行汇合批 4）", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    stubClipboard(vi.fn(async () => {}));
  });

  it("一句话很长：这一行限高可滚，不把详情块顶出视野", async () => {
    const message = "y".repeat(3000);
    await runOnce({ ...FAILED, message }, () => screen.findByText(message));
    expect(screen.getByText(message).className).toMatch(/\bmax-h-24\b/);
    expect(screen.getByText(message).className).toMatch(/\boverflow-y-auto\b/);
  });

  it("详情块限高可滚、长串断行（布局类名守卫）", async () => {
    await runOnce(FAILED, () => screen.findByLabelText(DETAIL_LABEL));
    const box = screen.getByLabelText(DETAIL_LABEL);
    expect(box.tagName).toBe("PRE");
    const classes = box.className.split(/\s+/);
    for (const expected of [
      "max-h-64",
      "overflow-auto",
      "whitespace-pre-wrap",
      "break-all",
    ]) {
      expect(classes).toContain(expected);
    }
  });

  it("Windows 上复制出去的是 CRLF 文本", async () => {
    const setAgent = (value: string) =>
      Object.defineProperty(navigator, "userAgent", {
        value,
        configurable: true,
      });
    const original = navigator.userAgent;
    try {
      setAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
      const writeText = vi.fn(async () => {});
      stubClipboard(writeText);
      await runOnce(FAILED, () =>
        screen.findByRole("button", { name: "common:copy" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(
          "Traceback (most recent call last):\r\n  最后一行",
        ),
      );
    } finally {
      setAgent(original);
    }
  });
});
