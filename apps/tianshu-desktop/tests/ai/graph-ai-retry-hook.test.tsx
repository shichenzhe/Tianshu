// @vitest-environment jsdom
/**
 * useGraphAiRetry（图 AI 面板让模型重做一轮）单测：重做 = 乐观截掉没应用
 * 的那条回复 + 带提示走 chat:regenerate（提示作第 3 参）。
 * - 只有会话最后一条回复能重做；每回合至多自动重做一次，手动不受限
 * - 流进行中 / 远程主机不发起；通道报错时收尾（结束流式态、缓存失效、
 *   toast 恰一次）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
} from "@tanstack/react-query";
import type { ReactNode } from "react";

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

const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));

vi.mock("@/domains/ai/server/api/server.api", () => ({
  default: { sessionRegenerate: vi.fn() },
  requestRemote: vi.fn(),
  LOCAL_CONNECTION_ID: "local",
  newConnectionId: vi.fn(() => "conn-x"),
  on: () => () => {},
  onRemoteChunk: () => () => {},
  onRemoteEvent: () => () => {},
}));

import type { MessageRecord } from "@/domains/ai/api/session.api";
import { useChatStore } from "@/domains/ai/chat/store/chat.store";
import {
  LOCAL_HOST_CAPS,
  useHostStore,
} from "@/domains/ai/host-routing/host.store";
import { useGraphAiRetry } from "@/domains/ai/orchestration/hooks/use-graph-ai-retry";
import { readCachedMessages } from "@/domains/ai/chat/lib/message-cache";

const SESSION_ID = 5;
const MESSAGES_KEY = ["messages", SESSION_ID];

function message(id: number, role: MessageRecord["role"]): MessageRecord {
  return {
    id,
    sessionId: SESSION_ID,
    role,
    blocks: JSON.stringify([{ type: "text", text: `消息 ${id}` }]),
    createdAt: `2026-12-23T10:0${id}:00.000Z`,
  };
}

/** 一轮问答；回复（id 2）没能应用 */
function oneTurn(): MessageRecord[] {
  return [message(1, "user"), message(2, "assistant")];
}

const listMessages = vi.fn();
let client: QueryClient;

/** 与生产 MessageList 同款的消息查询观察者（承接缓存订阅与失效重取） */
function MessagesObserver() {
  useInfiniteQuery({
    queryKey: MESSAGES_KEY,
    queryFn: () => listMessages(),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: () => undefined,
  });
  return null;
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MessagesObserver />
      {children}
    </QueryClientProvider>
  );
}

const cachedIds = (): number[] =>
  readCachedMessages(client, SESSION_ID).map((m) => m.id);

async function renderRetryHook(firstPage: MessageRecord[] = oneTurn()) {
  listMessages.mockImplementation(async () => ({
    items: firstPage,
    hasMore: false,
    nextBeforeId: null,
  }));
  const rendered = renderHook(() => useGraphAiRetry(SESSION_ID), {
    wrapper,
  });
  await waitFor(() => expect(cachedIds()).toEqual(firstPage.map((m) => m.id)));
  return rendered;
}

beforeEach(() => {
  invokeMock.mockReset();
  toastMock.error.mockClear();
  useChatStore.setState({ isStreaming: {}, streams: {} });
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: LOCAL_HOST_CAPS,
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  listMessages.mockReset().mockImplementation(async () => ({
    items: oneTurn(),
    hasMore: false,
    nextBeforeId: null,
  }));
});
afterEach(cleanup);

describe("useGraphAiRetry", () => {
  it("最后一条回复：截掉缓存里的这条回复、进入流式态、带提示调用 chat:regenerate", async () => {
    let finishTurn: () => void = () => {};
    invokeMock.mockImplementation((channel: string) =>
      channel === "chat:regenerate"
        ? new Promise<void>((resolve) => {
            finishTurn = resolve;
          })
        : Promise.resolve(undefined),
    );
    const { result } = await renderRetryHook();

    let outcome: Awaited<ReturnType<typeof result.current.retryTurn>> | null =
      null;
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current
        .retryTurn(message(2, "assistant"), "请重新输出完整的变更单")
        .then((value) => {
          outcome = value;
        });
    });
    // 轮次在飞：回复已从缓存消失、流式态已起、重做中标记为真
    expect(cachedIds()).toEqual([1]);
    expect(useChatStore.getState().isStreaming[SESSION_ID]).toBe(true);
    expect(result.current.retrying).toBe(true);
    expect(result.current.retriedTurns.has(1)).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "chat:regenerate",
      SESSION_ID,
      2,
      "请重新输出完整的变更单",
    );

    await act(async () => {
      finishTurn();
      await pending;
    });
    expect(outcome).toBe("started");
    expect(result.current.retrying).toBe(false);
  });

  it("重做在飞时面板重挂载（hook 新实例）：这一回合仍算重做过——标记在发起时就记到面板之外", async () => {
    let finishTurn: () => void = () => {};
    invokeMock.mockImplementation((channel: string) =>
      channel === "chat:regenerate"
        ? new Promise<void>((resolve) => {
            finishTurn = resolve;
          })
        : Promise.resolve(undefined),
    );
    const first = await renderRetryHook();
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = first.result.current.retryTurn(
        message(2, "assistant"),
        "请重新输出完整的变更单",
      );
    });
    // chat:regenerate 整轮结束才返回（常十几秒）：期间面板可能在 JSON 模式
    // 下卸载、再挂回来——新实例得知道这一回合已经重做过
    const second = renderHook(() => useGraphAiRetry(SESSION_ID), { wrapper });
    expect(second.result.current.retriedTurns.has(1)).toBe(true);

    await act(async () => {
      finishTurn();
      await pending;
    });
  });
  it("同一回合自动重做至多一次；手动重做不受限", async () => {
    invokeMock.mockResolvedValue(undefined);
    const { result } = await renderRetryHook();
    const failed = message(2, "assistant");

    await act(async () => {
      expect(await result.current.retryTurn(failed, "提示一")).toBe("started");
    });
    // 成功路径的流式态由 ChatPane 的流订阅在 finish 时收尾——这里模拟流结束
    act(() => useChatStore.getState().finishStream(SESSION_ID));
    // 模拟重做后的新回复（id 3）仍然没能应用
    client.setQueryData(MESSAGES_KEY, {
      pages: [
        {
          items: [message(1, "user"), message(3, "assistant")],
          hasMore: false,
          nextBeforeId: null,
        },
      ],
      pageParams: [undefined],
    });
    await act(async () => {
      expect(
        await result.current.retryTurn(message(3, "assistant"), "提示二"),
      ).toBe("limit");
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);

    act(() => useChatStore.getState().finishStream(SESSION_ID));
    await act(async () => {
      expect(
        await result.current.retryTurn(message(3, "assistant"), "提示三", {
          manual: true,
        }),
      ).toBe("started");
    });
    expect(invokeMock).toHaveBeenLastCalledWith(
      "chat:regenerate",
      SESSION_ID,
      3,
      "提示三",
    );
  });

  it("回复之后还有别的消息：不重做（会连带删掉后面的消息），缓存不动", async () => {
    const { result } = await renderRetryHook([
      ...oneTurn(),
      message(4, "user"),
    ]);

    await act(async () => {
      expect(
        await result.current.retryTurn(message(2, "assistant"), "提示"),
      ).toBe("stale");
    });
    expect(cachedIds()).toEqual([1, 2, 4]);
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.retriedTurns.size).toBe(0);
  });

  it("AI 正在回复：不发起，这一回合不算重做过", async () => {
    useChatStore.getState().startStream(SESSION_ID);
    const { result } = await renderRetryHook();

    await act(async () => {
      expect(
        await result.current.retryTurn(message(2, "assistant"), "提示"),
      ).toBe("busy");
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(cachedIds()).toEqual([1, 2]);
    expect(result.current.retriedTurns.size).toBe(0);
  });

  it("重做没能发起（通道报错）：结束流式态、缓存失效重取、toast 恰一次", async () => {
    invokeMock.mockRejectedValue(new Error("CONCURRENT_REQUEST"));
    const { result } = await renderRetryHook();
    const fetchesBefore = listMessages.mock.calls.length;

    await act(async () => {
      expect(
        await result.current.retryTurn(message(2, "assistant"), "提示"),
      ).toBe("failed");
    });
    expect(Boolean(useChatStore.getState().isStreaming[SESSION_ID])).toBe(
      false,
    );
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(result.current.retrying).toBe(false);
    // 失效重取：没应用的回复回到缓存（卡片随之重新出现）
    await waitFor(() => expect(cachedIds()).toEqual([1, 2]));
    expect(listMessages.mock.calls.length).toBeGreaterThan(fetchesBefore);
  });

  it("远程主机：不发起（提示到不了被控端，重做只会原样再错一次）", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    const { result } = await renderRetryHook();

    await act(async () => {
      expect(
        await result.current.retryTurn(message(2, "assistant"), "提示"),
      ).toBe("unavailable");
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(cachedIds()).toEqual([1, 2]);
  });
});
