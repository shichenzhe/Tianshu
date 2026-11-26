// @vitest-environment jsdom
/**
 * useChatSend memberUpdate 消费链（A2 批 Task 2）：member-update chunk 经
 * onChatStream 到达 → 首帧即挂流态（外部流补挂语义）→ 文本增量入
 * StreamBuffer 30ms 批量（首推即吐）→ applyMemberUpdate 落 store；
 * done 先冲刷缓冲再翻卡态。mock 骨架同 use-chat-send-stability.test.tsx。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

type ChunkListener = (chunk: unknown) => void;
const onChatStreamMock = vi.hoisted(() => vi.fn(() => () => undefined));
vi.mock("../../src-react/domains/ai/api/chat.api", () => ({
  default: {
    send: vi.fn(),
    regenerate: vi.fn(),
    editAndResend: vi.fn(),
    stop: vi.fn(),
    status: vi.fn(async () => ({ streaming: false })),
  },
  onChatStream: onChatStreamMock,
}));

import { useChatSend } from "../../src-react/domains/ai/chat/hooks/use-chat-send";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";

/** 订阅面捕获：取最近一次注册的 listener 直接喂 chunk */
const listener = (): ChunkListener => {
  const calls = onChatStreamMock.mock.calls;
  return calls[calls.length - 1][1] as ChunkListener;
};

const upd = (over: Record<string, unknown> = {}) => ({
  type: "member-update",
  memberId: "macro-analyst",
  memberName: "顾大局",
  round: 1,
  phase: "text",
  text: "",
  ...over,
});

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: new QueryClient() }, children);

describe("useChatSend memberUpdate 消费链（A2 批 Task 2）", () => {
  beforeEach(() => {
    onChatStreamMock.mockClear();
    useChatStore.getState().resetAll();
  });
  afterEach(cleanup);

  it("member-update 到达：补挂流态、文本渐进落卡、task 首帧携带", async () => {
    renderHook(() => useChatSend(1), { wrapper });
    const emit = listener();

    emit(upd({ text: "宏观", task: "评估" }));
    // 首推即吐（StreamBuffer 冷启动立即 flush）
    expect(
      useChatStore.getState().streams[1]?.members?.map["macro-analyst#1"],
    ).toMatchObject({
      memberName: "顾大局",
      round: 1,
      task: "评估",
      content: "宏观",
      state: "running",
    });
    expect(useChatStore.getState().isStreaming[1]).toBe(true);

    // 30ms 窗口内第二段文本入缓冲；工具步骤行到达时先冲刷落卡（保序）
    emit(upd({ text: "分析中" }));
    emit(upd({ phase: "tool", text: "read → a.txt" }));
    await waitFor(() => {
      expect(
        useChatStore.getState().streams[1]?.members?.map["macro-analyst#1"],
      ).toMatchObject({
        content: "宏观分析中",
        steps: ["read → a.txt"],
        state: "running",
      });
    });
  });

  it("工具步骤行即时落卡；done 先冲刷缓冲文本再翻转卡态", async () => {
    renderHook(() => useChatSend(1), { wrapper });
    const emit = listener();

    emit(upd({ text: "部分结论", task: "任务" }));
    emit(upd({ phase: "tool", text: "read → a.txt", task: "任务" }));
    emit(upd({ done: true }));

    await waitFor(() => {
      const stream = useChatStore.getState().streams[1];
      expect(stream?.members?.map["macro-analyst#1"]).toMatchObject({
        content: "部分结论",
        steps: ["read → a.txt"],
        state: "done",
      });
    });
  });
});
