// @vitest-environment jsdom
/**
 * 聊天消息的输出截断提示（输出长度上限设计 §5.4 / §8.6）：有上限 / 没上限两种
 * 文案；链接去向按模型 / 助手当前设置判断；没有标记不出；远程主机只出文字、
 * 不发助手查询；思考块带标记也出；流式中不出
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => null));
const modelListAll = vi.hoisted(() =>
  vi.fn(async (): Promise<unknown[]> => []),
);
const assistantList = vi.hoisted(() =>
  vi.fn(async (): Promise<unknown[]> => []),
);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: unknown) => key + JSON.stringify(opts ?? {}),
    i18n: { language: "zh" },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/ipc", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@/domains/ai/api/model.api", () => ({
  ModelApi: { listAll: (...a: unknown[]) => modelListAll(...a) },
  modelDisplayName: (m: { name?: string; modelId: string }) =>
    m.name || m.modelId,
}));
vi.mock("@/domains/ai/api/assistant.api", () => ({
  default: { list: (...a: unknown[]) => assistantList(...a) },
}));
vi.mock("@/domains/ai/chat/components/MarkdownView", () => ({
  default: ({ text }: { text: string }) => <div data-testid="md">{text}</div>,
}));
vi.mock("@/domains/ai/chat/components/ThinkingPanel", () => ({
  default: () => null,
}));

import MessageItem from "@/domains/ai/chat/components/MessageItem";
import type { MessageRecord } from "@/domains/ai/api/session.api";
import { useHostStore } from "@/domains/ai/host-routing/host.store";

const KEY = "chat:message";
const MODEL = { id: 7, providerId: 1, modelId: "m-7", enabled: true };
const messageOf = (
  blocks: unknown[],
  over: Partial<MessageRecord> = {},
): MessageRecord => ({
  id: 1,
  sessionId: 1,
  role: "assistant",
  blocks: JSON.stringify(blocks),
  createdAt: "2026-12-27T00:00:00Z",
  ...over,
});
const hasText = (text: string) =>
  document.body.textContent?.includes(text) ?? false;
const hasLink = () => hasText("truncatedAdjust") || hasText("truncatedSetup");

function renderItem(
  message: MessageRecord,
  props: { streaming?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MessageItem message={message} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks 不还原实现——用例各自 mockResolvedValue 的回包会留到后面，
  // 这里复位成缺省（⑩ 把 assistantList 换成了永不回包的桩）
  modelListAll.mockResolvedValue([]);
  assistantList.mockResolvedValue([]);
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(cleanup);

describe("聊天消息的输出截断提示（设计 §8.6）", () => {
  it("① 有上限、对得上模型设置：文案带数值，按钮进该模型的编辑弹窗", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 4096 }]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 4096 }],
        { modelId: 7 },
      ),
    );
    expect(
      await screen.findByText(`${KEY}.truncatedLimited{"limit":4096}`),
    ).toBeTruthy();
    // 按钮要等模型列表回包（链接去向按模型当前设置判断）
    fireEvent.click(await screen.findByText(`${KEY}.truncatedAdjust{}`));
    expect(invoke).toHaveBeenCalledWith("fileWindow:openRoute", {
      hash: "/module/ai/providers?model=7",
    });
  });

  it("② 没上限：另一种文案，按钮是「设置输出上限」", async () => {
    renderItem(
      messageOf([{ type: "text", text: "半截", truncated: true }], {
        modelId: 7,
      }),
    );
    expect(await screen.findByText(`${KEY}.truncatedUnlimited{}`)).toBeTruthy();
    expect(hasText("truncatedLimited")).toBe(false);
    fireEvent.click(screen.getByText(`${KEY}.truncatedSetup{}`));
    expect(invoke).toHaveBeenCalledWith("fileWindow:openRoute", {
      hash: "/module/ai/providers?model=7",
    });
    // 消息没记助手 → 不发助手查询（助手上限是谁的无从谈起，链接按模型判）
    expect(assistantList).not.toHaveBeenCalled();
  });

  it("③ 对得上助手设置：文案补一句来源，没有链接", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 9999 }]);
    assistantList.mockResolvedValue([
      { id: 3, name: "助手", builtin: false, maxTokens: 8192 },
    ]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 8192 }],
        { modelId: 7, assistantId: 3 },
      ),
    );
    expect(
      await screen.findByText(`${KEY}.truncatedFromAssistant{}`),
    ).toBeTruthy();
    expect(
      screen.getByText(`${KEY}.truncatedLimited{"limit":8192}`),
    ).toBeTruthy();
    expect(hasLink()).toBe(false);
    expect(assistantList).toHaveBeenCalledTimes(1);
  });

  it("④ 都对不上（单次覆盖、备用模型产出、或之后改过设置）：只有文字", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 4096 }]);
    assistantList.mockResolvedValue([{ id: 3, name: "助手", builtin: false }]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 2048 }],
        { modelId: 7, assistantId: 3 },
      ),
    );
    // 模型名 chip 出现 = 两个查询都已回包并重渲染过，之后的否定断言才不是空断言
    expect(await screen.findByText("m-7")).toBeTruthy();
    expect(
      screen.getByText(`${KEY}.truncatedLimited{"limit":2048}`),
    ).toBeTruthy();
    await waitFor(() => expect(assistantList).toHaveBeenCalledTimes(1));
    expect(hasText("truncatedFromAssistant")).toBe(false);
    expect(hasLink()).toBe(false);
  });

  it("⑤ 没有标记：不出提示", async () => {
    renderItem(messageOf([{ type: "text", text: "完整" }], { modelId: 7 }));
    expect(await screen.findByTestId("md")).toBeTruthy();
    expect(hasText("truncated")).toBe(false);
  });

  it("⑥ 远程主机的消息：文案在、没有链接、不发助手查询（Review Focus 1）", async () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "conn-1" },
    });
    renderItem(
      messageOf([{ type: "text", text: "半截", truncated: true }], {
        modelId: 7,
        assistantId: 3,
      }),
    );
    expect(await screen.findByText(`${KEY}.truncatedUnlimited{}`)).toBeTruthy();
    expect(hasLink()).toBe(false);
    expect(assistantList).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("⑦ 思考块带标记也出提示（推理把额度花光的情形）", async () => {
    renderItem(
      messageOf([{ type: "thinking", text: "想到一半", truncated: true }], {
        modelId: 7,
      }),
    );
    expect(await screen.findByText(`${KEY}.truncatedUnlimited{}`)).toBeTruthy();
  });

  it("⑧ 流式过程中不显示（标记在收尾时才有）", async () => {
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 4096 }],
        { modelId: 7 },
      ),
      { streaming: true },
    );
    expect(await screen.findByTestId("md")).toBeTruthy();
    expect(hasText("truncated")).toBe(false);
  });

  it("⑨ 模型与助手都等于当时上限：归助手——出「来源」句、没有链接（合并时助手层盖过模型层）", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 4096 }]);
    assistantList.mockResolvedValue([
      { id: 3, name: "助手", builtin: false, maxTokens: 4096 },
    ]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 4096 }],
        { modelId: 7, assistantId: 3 },
      ),
    );
    expect(
      await screen.findByText(`${KEY}.truncatedFromAssistant{}`),
    ).toBeTruthy();
    expect(hasLink()).toBe(false);
  });

  it("⑩ 助手清单没回包前只有文字（免得链接闪现又消失）", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 4096 }]);
    assistantList.mockReturnValue(new Promise<unknown[]>(() => {}));
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 4096 }],
        { modelId: 7, assistantId: 3 },
      ),
    );
    // 模型名 chip 出现 = 模型列表已回包并重渲染过：按旧规则（模型优先）此刻
    // 链接已经出来了
    expect(await screen.findByText("m-7")).toBeTruthy();
    expect(
      screen.getByText(`${KEY}.truncatedLimited{"limit":4096}`),
    ).toBeTruthy();
    await waitFor(() => expect(assistantList).toHaveBeenCalledTimes(1));
    expect(hasLink()).toBe(false);
  });
});
