/**
 * chat.store restoredApprovals 切片（A1 批 Task 5）：重启恢复的待审审批
 * 会话维度缓存——status 拉取覆写（主进程协调器单源）、决议乐观出队、
 * finishStream 不清（独立于流态——恢复卡在非流式态渲染）、resetAll 随主机
 * 切换整体清空
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";

const item = (toolCallId: string) => ({
  toolCallId,
  toolName: "bash",
  argSummary: `bash → ${toolCallId}`,
});

describe("chat.store restoredApprovals（A1 批 Task 5）", () => {
  beforeEach(() => {
    useChatStore.getState().resetAll();
  });

  it("setRestoredApprovals 覆写（status 重拉自愈）且会话维度隔离", () => {
    const store = useChatStore.getState();
    store.setRestoredApprovals(1, [item("r1")]);
    store.setRestoredApprovals(2, [item("r2")]);
    useChatStore.getState().setRestoredApprovals(1, []);
    expect(useChatStore.getState().restoredApprovals[1]).toEqual([]);
    expect(
      useChatStore.getState().restoredApprovals[2].map((i) => i.toolCallId),
    ).toEqual(["r2"]);
  });

  it("dismissRestoredApproval 乐观出队：只出目标项，未知会话 no-op", () => {
    const store = useChatStore.getState();
    store.setRestoredApprovals(1, [item("r1"), item("r2")]);
    store.dismissRestoredApproval(1, "r1");
    expect(
      useChatStore.getState().restoredApprovals[1].map((i) => i.toolCallId),
    ).toEqual(["r2"]);
    expect(() =>
      useChatStore.getState().dismissRestoredApproval(99, "ghost"),
    ).not.toThrow();
  });

  it("finishStream 不清恢复待审（恢复卡独立于流态）；resetAll 清空", () => {
    const store = useChatStore.getState();
    store.setRestoredApprovals(1, [item("r1")]);
    useChatStore.getState().finishStream(1);
    expect(useChatStore.getState().restoredApprovals[1]).toHaveLength(1);
    useChatStore.getState().resetAll();
    expect(useChatStore.getState().restoredApprovals).toEqual({});
  });
});
