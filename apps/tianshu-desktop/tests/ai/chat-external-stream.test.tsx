// @vitest-environment jsdom
/**
 * 主进程发起流的渲染层流态（A1 批 Task 5 review NF-1）：
 * 恢复审批决议的续跑流由主进程 send 发起，渲染层从不 startStream——
 * isStreaming 恒 false 使实时气泡/进度行/审批横幅（渲染门均为
 * isStreaming）全不渲染：批准路径模型重发工具过门后横幅不可见，挂起至
 * 超时自动拒绝（用户「批准」被静默转为拒绝）。
 * 修复：内容型 chunk（text/reasoning/tool-update/approval-request）到达
 * 且本端无流态时视为主进程发起的流，补 startStream（控制型 chunk 不触发
 * ——防孤儿流态；finish 后新外部流可再次置位——ended 复位）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  // t 引用稳定（真实 react-i18next 同 render 间同引用）：hook effect 依赖
  // 数组含 t，每次渲染新引用会致 effect 重跑（cleanup finishStream 抹掉
  // 待断言的流态）——测试假象非产品缺陷
  const t = (key: string) => key;
  return {
    ...actual,
    useTranslation: () => ({
      t,
      i18n: { language: "zh-CN" },
    }),
  };
});

// IPC mock：status 返回空闲态（外部流态只应由 chunk 置位）；
// on 捕获 chat:stream:{sessionId} 监听以便测试驱动主进程 chunk
const invokeMock = vi.hoisted(() => vi.fn());
const streamEmit = vi.hoisted(() => {
  const listeners = new Map<number, (chunk: unknown) => void>();
  return { listeners };
});
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: (channel: string, cb: (_e: unknown, chunk: unknown) => void) => {
    const m = /^chat:stream:(\d+)$/.exec(channel);
    if (m) {
      const sid = Number(m[1]);
      streamEmit.listeners.set(sid, (chunk) => cb(null, chunk));
    }
    return () => {
      if (m) streamEmit.listeners.delete(Number(m[1]));
    };
  },
  send: () => {},
}));

import { useChatSend } from "../../src-react/domains/ai/chat/hooks/use-chat-send";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";

const SESSION_ID = 7;

function Harness() {
  useChatSend(SESSION_ID);
  return null;
}

function setup() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
}

const emit = (chunk: unknown) =>
  act(() => {
    streamEmit.listeners.get(SESSION_ID)?.(chunk);
  });

beforeEach(() => {
  cleanup();
  useChatStore.getState().resetAll();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (channel: string) => {
    if (channel === "chat:status") {
      return {
        streaming: false,
        accessMode: "default",
        text: "",
        thinking: "",
        tools: { order: [], map: {} },
        pendingApprovals: [],
      };
    }
    return undefined;
  });
});

describe("主进程发起流的渲染层流态（NF-1）", () => {
  it("非流式态收到 approval-request/tool-update：补挂流态，审批横幅可渲染", async () => {
    setup();
    // 等订阅建立 + status 拉取落定（覆写 restoredApprovals 的异步面）
    await vi.waitFor(() =>
      expect(streamEmit.listeners.has(SESSION_ID)).toBe(true),
    );
    expect(useChatStore.getState().isStreaming[SESSION_ID] ?? false).toBe(
      false,
    );
    // 续跑流中模型重发工具过门：awaiting-approval + approval-request 两
    // chunk（tool-gate 既有顺序）——横幅渲染门（isStreaming && stream &&
    // awaiting-approval && argSummary）须全数满足
    emit({
      type: "tool-update",
      toolCallId: "tc-ext",
      toolName: "bash",
      state: "awaiting-approval",
    });
    emit({
      type: "approval-request",
      toolCallId: "tc-ext",
      toolName: "bash",
      argSummary: "bash → git push",
    });
    const state = useChatStore.getState();
    expect(state.isStreaming[SESSION_ID]).toBe(true);
    const tool = state.streams[SESSION_ID]?.tools.map["tc-ext"];
    expect(tool?.state).toBe("awaiting-approval");
    expect(tool?.argSummary).toBe("bash → git push");
  });

  it("外部流收尾：finish chunk 卸流态", async () => {
    setup();
    await vi.waitFor(() =>
      expect(streamEmit.listeners.has(SESSION_ID)).toBe(true),
    );
    emit({ type: "text-delta", text: "续" });
    expect(useChatStore.getState().isStreaming[SESSION_ID]).toBe(true);
    emit({ type: "finish" });
    expect(useChatStore.getState().isStreaming[SESSION_ID] ?? false).toBe(
      false,
    );
  });

  it("控制型 chunk（title-updated）不触发流态（防孤儿流态）", async () => {
    setup();
    await vi.waitFor(() =>
      expect(streamEmit.listeners.has(SESSION_ID)).toBe(true),
    );
    emit({ type: "title-updated", title: "新标题" });
    expect(useChatStore.getState().isStreaming[SESSION_ID] ?? false).toBe(
      false,
    );
  });

  it("同一挂载内顺序多次外部流：finish 后新内容 chunk 再次置位（ended 复位）", async () => {
    setup();
    await vi.waitFor(() =>
      expect(streamEmit.listeners.has(SESSION_ID)).toBe(true),
    );
    emit({ type: "text-delta", text: "第一轮" });
    emit({ type: "finish" });
    expect(useChatStore.getState().isStreaming[SESSION_ID] ?? false).toBe(
      false,
    );
    // 第二次主进程发起的续跑流（如再次决议）——流态再次置位（text 增量
    // 经 StreamBuffer 30ms 批量刷新，不在此断言）
    emit({ type: "text-delta", text: "第二轮" });
    expect(useChatStore.getState().isStreaming[SESSION_ID]).toBe(true);
    emit({ type: "finish" });
  });
});
