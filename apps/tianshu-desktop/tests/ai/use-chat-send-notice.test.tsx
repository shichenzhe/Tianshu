// @vitest-environment jsdom
/**
 * useChatSend 的 notice / error.quiet 消费链（会话压缩加固批 1，CH5）：
 * notice chunk 按 code 出 toast、失效本会话消息查询、不改流状态；摘要轮
 * 自己的终态 error 带 quiet 时照常收尾流状态但不弹通用 toast（由紧随其后
 * 的 notice 说明原因）；不带 quiet 的 error 照旧弹（回归——对端是旧版本
 * 时行为不变）；不在词表里的提示码静默忽略不抛（对端版本更新）。
 * mock 骨架同 use-chat-send-member-stream.test.tsx。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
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
const onChatStreamMock = vi.hoisted(() =>
  vi.fn((_sessionId: number, _listener: ChunkListener) => () => undefined),
);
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
const toastMock = vi.hoisted(() => ({
  info: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));

import { useChatSend } from "../../src-react/domains/ai/chat/hooks/use-chat-send";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";

/** 订阅面捕获：取最近一次注册的 listener 直接喂 chunk */
const listener = (): ChunkListener => {
  const calls = onChatStreamMock.mock.calls;
  return calls[calls.length - 1][1];
};

/** 挂载 hook（会话 1）：每个用例各自的 QueryClient，顺带 spy 失效调用 */
const mount = () => {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  renderHook(() => useChatSend(1), { wrapper });
  return { emit: listener(), invalidate };
};

/** 会话 1 的流态（finishStream 删键——缺席按 false 读，与 hook 的 `?? false` 同口径） */
const streaming = (): boolean =>
  useChatStore.getState().isStreaming[1] ?? false;

const toastCalls = (): unknown[][] => [
  ...toastMock.info.mock.calls,
  ...toastMock.warning.mock.calls,
  ...toastMock.error.mock.calls,
];

beforeEach(() => {
  onChatStreamMock.mockClear();
  toastMock.info.mockClear();
  toastMock.warning.mockClear();
  toastMock.error.mockClear();
  useChatStore.getState().resetAll();
});
afterEach(cleanup);

describe("useChatSend notice 消费链（会话压缩加固批 1，CH5）", () => {
  it("notice：按 code 出 toast，不改流状态", () => {
    const { emit } = mount();

    emit({
      type: "notice",
      code: "AUTO_COMPACT_FAILED",
      level: "error",
      reason: "modelError",
      detail: "boom",
    });

    expect(toastMock.error).toHaveBeenCalledTimes(1);
    const [title, options] = toastMock.error.mock.calls[0];
    expect(title).toBe("chat:notices.AUTO_COMPACT_FAILED");
    expect(options.description).toContain("chat:notices.reasons.modelError");
    expect(options.description).toContain("boom");
    // 没有流在跑时 notice 不挂流态
    expect(streaming()).toBe(false);
  });

  it("notice 后失效本会话消息查询", () => {
    const { emit, invalidate } = mount();

    emit({ type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" });

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["messages", 1] });
  });

  it("带 quiet 的 error：收尾流状态但不弹通用 toast", () => {
    const { emit } = mount();
    emit({ type: "text-delta", text: "x" });
    expect(streaming()).toBe(true);

    emit({ type: "error", errorCode: "UNKNOWN", message: "x", quiet: true });

    expect(streaming()).toBe(false);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("不带 quiet 的 error：照旧弹通用 toast（回归）", () => {
    const { emit } = mount();
    emit({ type: "text-delta", text: "x" });

    emit({ type: "error", errorCode: "UNKNOWN", message: "x" });

    expect(streaming()).toBe(false);
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(toastMock.error.mock.calls[0][0]).toBe("chat:errors.UNKNOWN");
  });

  it("未知提示码忽略", () => {
    const { emit } = mount();

    expect(() =>
      emit({ type: "notice", code: "FUTURE_CODE", level: "info" } as never),
    ).not.toThrow();

    expect(toastCalls()).toEqual([]);
  });
});

describe("notice 详情行规则（CH5）", () => {
  it("被停止：出路提示作详情，色调取 level", () => {
    const { emit } = mount();

    emit({ type: "notice", code: "AUTO_COMPACT_STOPPED", level: "warning" });

    expect(toastMock.warning).toHaveBeenCalledWith(
      "chat:notices.AUTO_COMPACT_STOPPED",
      { description: "chat:notices.hints.resume" },
    );
  });

  it("压缩无效：出路提示作详情", () => {
    const { emit } = mount();

    emit({
      type: "notice",
      code: "AUTO_COMPACT_INEFFECTIVE",
      level: "info",
    });

    expect(toastMock.info).toHaveBeenCalledWith(
      "chat:notices.AUTO_COMPACT_INEFFECTIVE",
      { description: "chat:notices.hints.ineffective" },
    );
  });

  it("失败：只有原因、没有 detail 时详情只有原因一行", () => {
    const { emit } = mount();

    emit({
      type: "notice",
      code: "COMPACT_FAILED",
      level: "error",
      reason: "truncated",
    });

    expect(toastMock.error).toHaveBeenCalledWith(
      "chat:notices.COMPACT_FAILED",
      { description: "chat:notices.reasons.truncated" },
    );
  });

  it("失败：原因与 detail 依次换行，原因在前", () => {
    const { emit } = mount();

    emit({
      type: "notice",
      code: "COMPACT_FAILED",
      level: "error",
      reason: "exception",
      detail: "ECONNRESET",
    });

    expect(toastMock.error).toHaveBeenCalledWith(
      "chat:notices.COMPACT_FAILED",
      {
        description: "chat:notices.reasons.exception\nECONNRESET",
      },
    );
  });

  it("失败：原因未知（对端版本更新）时原因行不出现，detail 仍带", () => {
    const { emit } = mount();

    emit({
      type: "notice",
      code: "AUTO_COMPACT_FAILED",
      level: "error",
      reason: "futureReason",
      detail: "boom",
    } as never);

    expect(toastMock.error).toHaveBeenCalledWith(
      "chat:notices.AUTO_COMPACT_FAILED",
      { description: "boom" },
    );
  });

  it("失败：没有原因也没有 detail 时不带详情参数；空白 detail 不算在场", () => {
    const { emit } = mount();

    emit({ type: "notice", code: "COMPACT_FAILED", level: "error" });
    emit({
      type: "notice",
      code: "COMPACT_FAILED",
      level: "error",
      reason: "empty",
      detail: "   ",
    });

    expect(toastMock.error).toHaveBeenNthCalledWith(
      1,
      "chat:notices.COMPACT_FAILED",
    );
    expect(toastMock.error).toHaveBeenNthCalledWith(
      2,
      "chat:notices.COMPACT_FAILED",
      { description: "chat:notices.reasons.empty" },
    );
  });
});
