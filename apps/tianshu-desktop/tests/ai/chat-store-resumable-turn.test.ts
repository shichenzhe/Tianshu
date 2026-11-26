/**
 * chat.store resumableTurn 切片（A2 批 Task 4）：中断可恢复轮的 UI 态——
 * status 拉取覆写（主进程探测单源）、startStream/finishStream 清（流式中
 * 与流收尾不渲染继续按钮——收尾由 endStream 重拉自愈）、resetAll 随主机
 * 切换整体清空
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";

const turn = (turnKey: string) => ({
  turnKey,
  interruptedAt: "2026-11-26T00:00:00.000Z",
});

describe("chat.store resumableTurn（A2 批 Task 4）", () => {
  beforeEach(() => {
    useChatStore.getState().resetAll();
  });

  it("setResumableTurn 覆写且会话维度隔离", () => {
    const store = useChatStore.getState();
    store.setResumableTurn(1, turn("t1"));
    store.setResumableTurn(2, turn("t2"));
    useChatStore.getState().setResumableTurn(1, null);
    expect(useChatStore.getState().resumableTurn[1]).toBeNull();
    expect(useChatStore.getState().resumableTurn[2]?.turnKey).toBe("t2");
  });

  it("startStream 清恢复标记（流式中无继续按钮）；finishStream 同清", () => {
    const store = useChatStore.getState();
    store.setResumableTurn(1, turn("t1"));
    useChatStore.getState().startStream(1);
    expect(useChatStore.getState().resumableTurn[1]).toBeUndefined();
    // 重新注入后收尾清（endStream 重拉自愈）
    useChatStore.getState().setResumableTurn(1, turn("t1"));
    useChatStore.getState().finishStream(1);
    expect(useChatStore.getState().resumableTurn[1]).toBeUndefined();
  });

  it("resetAll 随主机切换整体清空", () => {
    const store = useChatStore.getState();
    store.setResumableTurn(1, turn("t1"));
    useChatStore.getState().resetAll();
    expect(useChatStore.getState().resumableTurn).toEqual({});
  });
});
