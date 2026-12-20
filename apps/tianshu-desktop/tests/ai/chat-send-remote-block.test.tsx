// @vitest-environment jsdom
/**
 * useChatSend 远程拦截桥（HK 批 3 Task 7，裁定 R80）：远程主机 send 202 即受理、
 * 不因 Hook 拦截拒绝——拦截只经流内 HOOK_PROMPT_BLOCKED 错误 chunk 到达，须弹
 * 与本地 reject 链同款文案（前缀码映射，理由内插）；本地主机同一条 chunk 仍不
 * 弹（reject 链已弹，防双弹）；其它错误码两主机都走通用 toast。mock 骨架同
 * use-chat-send-member-stream.test.tsx。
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
vi.mock("@/i18n", () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
  },
}));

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
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { useChatSend } from "../../src-react/domains/ai/chat/hooks/use-chat-send";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";
import {
  LOCAL_HOST_CAPS,
  useHostStore,
} from "../../src-react/domains/ai/host-routing/host.store";

/** 订阅面捕获：取最近一次注册的 listener 直接喂 chunk */
const listener = (): ChunkListener => {
  const calls = onChatStreamMock.mock.calls;
  return calls[calls.length - 1][1] as ChunkListener;
};

const blocked = (message: string) => ({
  type: "error",
  errorCode: "HOOK_PROMPT_BLOCKED",
  message,
});

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: new QueryClient() }, children);

const resetHost = (): void => {
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: LOCAL_HOST_CAPS,
  });
};

describe("useChatSend 远程拦截桥（HK 批 3，裁定 R80）", () => {
  beforeEach(() => {
    onChatStreamMock.mockClear();
    toastError.mockClear();
    useChatStore.getState().resetAll();
    resetHost();
  });
  afterEach(() => {
    cleanup();
    resetHost();
  });

  it("本地主机：拦截 chunk 不弹（send() 的 reject 链已弹，防双弹）", () => {
    renderHook(() => useChatSend(1), { wrapper });
    listener()(blocked("禁止提及相关内容"));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("远程主机：拦截 chunk 弹前缀码文案，理由内插（与本地 reject 链同款）", () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
      caps: LOCAL_HOST_CAPS,
    });
    renderHook(() => useChatSend(1), { wrapper });
    listener()(blocked("禁止提及相关内容"));
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(
      'chat:errors.HOOK_PROMPT_BLOCKED:{"detail":"禁止提及相关内容"}',
    );
  });

  it("远程主机：其它错误码仍走通用 toast（码映射文案 + 原始信息作详情）", () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
      caps: LOCAL_HOST_CAPS,
    });
    renderHook(() => useChatSend(1), { wrapper });
    listener()({ type: "error", errorCode: "NO_MODEL", message: "未选择模型" });
    expect(toastError).toHaveBeenCalledWith("chat:errors.NO_MODEL", {
      description: "未选择模型",
    });
  });
});
