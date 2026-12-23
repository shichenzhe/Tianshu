// @vitest-environment jsdom
/**
 * LlmNodeFields 单测（maxTokens 批 2026-12-23）：maxTokens 输入框渲染与
 * 回写——GLM 等 hybrid thinking 模型的思考计入输出预算，ChatAnthropic 缺省
 * 4096 易被吃满致正文空串，显式配置是出口；空串清除回落 SDK 缺省，非正
 * 整数静默不回写。工具白名单候选勾选用例随后续任务追加于同文件。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: () => () => {},
  send: () => {},
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "zh" },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import { LlmNodeFields } from "@/domains/ai/orchestration/components/node-fields/llm";

const baseNode = {
  id: "llm",
  kind: "llm" as const,
  name: "生成",
  modelId: 1,
  prompt: "写一句问候",
  tools: false,
  outputMode: "text" as const,
  timeoutMs: 180_000,
  retries: 0,
  onError: "abort" as const,
};

function renderFields(
  node: Record<string, unknown>,
  onPatch: (p: unknown) => void,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LlmNodeFields node={node as never} onPatch={onPatch} />
    </QueryClientProvider>,
  );
}

/** maxTokens 输入框定位：按 Field 的 label 文本找兄弟 input（number
 * 输入 min=1 者多——maxSteps/timeout/retries 同形态，role 定位歧义） */
function findMaxTokensInput(): HTMLInputElement {
  const label = screen
    .queryAllByText("chat:orchestration.editor.maxTokens")
    .find((el) => el.tagName === "LABEL");
  if (!label) {
    throw new Error("maxTokens 字段未渲染");
  }
  const input = label.parentElement?.querySelector("input");
  if (!input) {
    throw new Error("maxTokens 输入框未渲染");
  }
  return input as HTMLInputElement;
}

describe("LlmNodeFields maxTokens", () => {
  it("渲染输入框且回写合法整数值", () => {
    const patches: unknown[] = [];
    renderFields(baseNode, (p) => patches.push(p));
    const input = findMaxTokensInput();
    fireEvent.change(input, { target: { value: "8192" } });
    expect(patches).toContainEqual({ maxTokens: 8192 });
  });

  it("空串回写 undefined（清除显式配置，回落 SDK 缺省）", () => {
    const patches: unknown[] = [];
    renderFields({ ...baseNode, maxTokens: 4096 }, (p) => patches.push(p));
    const input = findMaxTokensInput();
    expect(input.value).toBe("4096");
    fireEvent.change(input, { target: { value: "" } });
    expect(patches).toContainEqual({ maxTokens: undefined });
  });

  it("非正整数不回写（0 / 1.5 静默忽略）", () => {
    const patches: unknown[] = [];
    renderFields(baseNode, (p) => patches.push(p));
    const input = findMaxTokensInput();
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.change(input, { target: { value: "1.5" } });
    expect(patches).toEqual([]);
  });
});

describe("LlmNodeFields 工具白名单候选勾选", () => {
  const withCandidates = (
    candidates: Array<{ name: string; description: string }>,
  ) => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:toolCandidates") {
        return Promise.resolve(candidates);
      }
      return Promise.resolve([]);
    });
  };

  it("候选清单渲染为勾选行，勾选即回写 tools 数组", async () => {
    withCandidates([
      { name: "bash", description: "执行命令" },
      { name: "workflow_write", description: "创建/修改工作流" },
    ]);
    const patches: unknown[] = [];
    const { findByRole } = renderFields(
      { ...baseNode, tools: ["bash"] },
      (p) => patches.push(p),
    );
    const workflowBox = await findByRole("checkbox", {
      name: "workflow_write",
    });
    expect(
      screen
        .getByRole("checkbox", { name: "bash" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(workflowBox);
    expect(patches).toContainEqual({ tools: ["bash", "workflow_write"] });
  });

  it("存量白名单项在候选清单缺失时也显示（保存过的配置不丢）", async () => {
    withCandidates([{ name: "bash", description: "执行命令" }]);
    const patches: unknown[] = [];
    const { findByRole } = renderFields(
      { ...baseNode, tools: ["legacy_tool"] },
      (p) => patches.push(p),
    );
    const legacyBox = await findByRole("checkbox", { name: "legacy_tool" });
    expect(legacyBox.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(legacyBox);
    // 取消唯一存量项 → 空白名单=全注入（既有语义）
    expect(patches).toContainEqual({ tools: true });
  });

  it("候选查询失败回落自由文本输入（既有 StringListInput 兜底）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:toolCandidates") {
        return Promise.reject(new Error("channel gone"));
      }
      return Promise.resolve([]);
    });
    const patches: unknown[] = [];
    const { findByPlaceholderText } = renderFields(
      { ...baseNode, tools: true },
      (p) => patches.push(p),
    );
    const freeInput = await findByPlaceholderText(
      "chat:orchestration.editor.whitelistPlaceholder",
    );
    fireEvent.change(freeInput, { target: { value: "bash," } });
    fireEvent.keyDown(freeInput, { key: "Enter" });
    expect(patches).toContainEqual({ tools: ["bash"] });
  });
});
