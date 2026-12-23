// @vitest-environment jsdom
/**
 * useGraphAiSession 单测（Fix 3 契约）：首条 contentPrefix 只含固定指令，
 * 图快照统一由 buildSendPrefix 注入——首条不得双份快照（大图时上下文
 * 直接翻倍）。会话惰建 + 绑定回写经 mock invoke 验证。
 */
import { cleanup, renderHook, waitFor, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: () => () => {},
  send: () => {},
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: unknown) => key + JSON.stringify(opts ?? {}),
    i18n: { language: "zh" },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

import { useGraphAiSession } from "@/domains/ai/orchestration/hooks/use-graph-ai-session";

const baseParams = {
  graphId: 1,
  graphName: "我的图",
  description: "描述",
  graphJson: '{"version":1}',
  models: [{ id: 1, name: "GPT-4o" }],
  boundSessionId: undefined as number | undefined,
  selectedNodeIds: undefined as string[] | undefined,
  onBindingChange: () => {},
};

describe("useGraphAiSession", () => {
  beforeEach(() => {
    invokeMock.mockReset().mockImplementation((channel: string) => {
      switch (channel) {
        case "workspace:list":
          return Promise.resolve([{ id: 7, name: "默认工作空间" }]);
        case "session:create":
          return Promise.resolve({ id: 5 });
        default:
          return Promise.resolve(undefined);
      }
    });
  });

  it("每轮系统上下文都含指令与最新快照，首条不写可见前缀", async () => {
    const { result } = renderHook(() => useGraphAiSession(baseParams));
    let resolved: Awaited<
      ReturnType<typeof result.current.prepareFirstSend>
    > | null = null;
    await act(async () => {
      resolved = await result.current.prepareFirstSend();
    });
    expect(resolved!.session.id).toBe(5);
    expect(resolved!.contentPrefix).toBeUndefined();
    // 绑定已回写
    expect(invokeMock).toHaveBeenCalledWith(
      "orchestration:bindAiSession",
      1,
      5,
    );
    // 指令与快照每轮一起进隐藏系统上下文，且快照恰好一份
    const context = result.current.buildSystemContext();
    expect(context).toContain("ai.instruction");
    expect(context.match(/ai\.prefixFull/g)).toHaveLength(1);
    const prefixOpts = JSON.parse(
      context.slice(context.indexOf("{", context.indexOf("ai.prefixFull"))),
    );
    expect(prefixOpts.graph).toBe('{"version":1}');
    expect(result.current.buildSystemContext()).toContain("ai.instruction");
  });

  it("选中节点注入快照（selectedNodeIds 直传边串不得混入由视图层过滤）", async () => {
    const { result } = renderHook(() =>
      useGraphAiSession({
        ...baseParams,
        boundSessionId: 9,
        selectedNodeIds: ["node-1"],
      }),
    );
    await act(async () => {
      await result.current.prepareFirstSend();
    });
    const prefix = result.current.buildSystemContext();
    const prefixOpts = JSON.parse(
      prefix.slice(prefix.indexOf("{", prefix.indexOf("ai.prefixFull"))),
    );
    expect(prefixOpts.selected).toBe("node-1");
  });

  it("会话被删善后：清绑定失败也乐观解除本地绑定（不卡占位态）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:bindAiSession") {
        return Promise.reject(new Error("IPC_DOWN"));
      }
      return Promise.resolve(undefined);
    });
    const onBindingChange = vi.fn();
    const { result } = renderHook(() =>
      useGraphAiSession({ ...baseParams, onBindingChange }),
    );
    await act(async () => {
      result.current.handleSessionGone();
    });
    await waitFor(() =>
      expect(onBindingChange).toHaveBeenCalledWith(undefined),
    );
  });

  it("未保存图（graphId=0）建会话但不绑定——新建期可用 AI 编排、不存历史", async () => {
    const onBindingChange = vi.fn();
    const { result } = renderHook(() =>
      useGraphAiSession({ ...baseParams, graphId: 0, onBindingChange }),
    );
    let resolved: Awaited<
      ReturnType<typeof result.current.prepareFirstSend>
    > | null = null;
    await act(async () => {
      resolved = await result.current.prepareFirstSend();
    });
    expect(resolved!.session.id).toBe(5);
    expect(onBindingChange).toHaveBeenCalledWith(5);
    expect(
      invokeMock.mock.calls.some((c) => c[0] === "orchestration:bindAiSession"),
    ).toBe(false);
  });

  it("已绑定会话直接复用，不再 create/bind", async () => {
    const { result } = renderHook(() =>
      useGraphAiSession({ ...baseParams, boundSessionId: 9 }),
    );
    let id = 0;
    await act(async () => {
      id = await result.current.prepareFirstSend().then((r) => r.session.id);
    });
    expect(id).toBe(9);
    expect(invokeMock.mock.calls.some((c) => c[0] === "session:create")).toBe(
      false,
    );
  });

  // ---- ask 模式（AI 编排面板改动不生效修复）----

  it("新建会话后立刻切成 ask 模式——零工具零技能，改图只走「回复里给变更单」这一条路", async () => {
    const { result } = renderHook(() => useGraphAiSession(baseParams));
    let resolved: Awaited<
      ReturnType<typeof result.current.prepareFirstSend>
    > | null = null;
    await act(async () => {
      resolved = await result.current.prepareFirstSend();
    });
    expect(invokeMock).toHaveBeenCalledWith("session:setMode", 5, "ask");
    // 先建后切：首条消息发出前模式已落库
    const calls = invokeMock.mock.calls.map((c) => c[0]);
    expect(calls.indexOf("session:setMode")).toBeGreaterThan(
      calls.indexOf("session:create"),
    );
    // ChatPane 拿到的占位记录就是 ask（输入区的模式标记立即正确）
    expect(resolved!.session.mode).toBe("ask");
  });

  it("切 ask 模式失败不挡路：会话照常绑定到工作流，首条照常发出", async () => {
    const onBindingChange = vi.fn();
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "workspace:list") {
        return Promise.resolve([{ id: 7, name: "默认工作空间" }]);
      }
      if (channel === "session:create") return Promise.resolve({ id: 5 });
      if (channel === "session:setMode") {
        return Promise.reject(new Error("IPC_DOWN"));
      }
      return Promise.resolve(undefined);
    });
    const { result } = renderHook(() =>
      useGraphAiSession({ ...baseParams, onBindingChange }),
    );
    let resolved: Awaited<
      ReturnType<typeof result.current.prepareFirstSend>
    > | null = null;
    await act(async () => {
      resolved = await result.current.prepareFirstSend();
    });
    // 再抛的话会话已经建了却没绑上（孤儿会话），首条消息也发不出去
    expect(resolved!.session.id).toBe(5);
    expect(onBindingChange).toHaveBeenCalledWith(5);
    expect(invokeMock).toHaveBeenCalledWith(
      "orchestration:bindAiSession",
      1,
      5,
    );
  });

  it("已绑定的会话不在这里设模式（面板加载到会话记录后按需切换）", async () => {
    const { result } = renderHook(() =>
      useGraphAiSession({ ...baseParams, boundSessionId: 9 }),
    );
    await act(async () => {
      await result.current.prepareFirstSend();
    });
    expect(invokeMock.mock.calls.some((c) => c[0] === "session:setMode")).toBe(
      false,
    );
  });
});
