/**
 * chat.store members 切片（A2 批 Task 2）：memberUpdate chunk 的流式路由
 * ——memberId#round 双键（同成员两轮分卡）、并行双成员交错归属不串扰
 *（Review Focus 4 预防锚）、task 首见锁定、done 翻转、finishStream 清场
 */
import { beforeEach, describe, expect, it } from "vitest";

import type { ChatStreamChunk } from "@tianshu/protocol";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";

type MemberUpdateChunk = Extract<ChatStreamChunk, { type: "member-update" }>;

const upd = (over: Partial<MemberUpdateChunk> = {}): MemberUpdateChunk => ({
  type: "member-update",
  memberId: "macro-analyst",
  memberName: "顾大局",
  round: 1,
  phase: "text",
  text: "",
  ...over,
});

describe("chat.store members（A2 批 Task 2 memberUpdate 路由）", () => {
  beforeEach(() => {
    useChatStore.getState().resetAll();
  });

  it("并行双成员交错：memberId#round 键路由不串扰，content/steps 归属正确", () => {
    useChatStore.getState().startStream(1);
    const apply = useChatStore.getState().applyMemberUpdate;
    // A/B 交错（A 文本 → B 文本 → A 工具步骤 → B 文本 → A 文本）
    apply(1, upd({ memberId: "a", memberName: "甲", round: 1, text: "A1" }));
    apply(1, upd({ memberId: "b", memberName: "乙", round: 2, text: "B1" }));
    apply(
      1,
      upd({
        memberId: "a",
        memberName: "甲",
        round: 1,
        phase: "tool",
        text: "read → a.txt",
      }),
    );
    apply(1, upd({ memberId: "b", memberName: "乙", round: 2, text: "B2" }));
    apply(1, upd({ memberId: "a", memberName: "甲", round: 1, text: "A2" }));

    const stream = useChatStore.getState().streams[1];
    expect(stream?.members?.order).toEqual(["a#1", "b#2"]);
    expect(stream?.members?.map["a#1"]).toMatchObject({
      memberName: "甲",
      content: "A1A2",
      steps: ["read → a.txt"],
      state: "running",
    });
    expect(stream?.members?.map["b#2"]).toMatchObject({
      memberName: "乙",
      content: "B1B2",
      steps: [],
      state: "running",
    });
  });

  it("同成员两轮分卡（memberId+round 键）；task 首见锁定后不覆写", () => {
    useChatStore.getState().startStream(1);
    const apply = useChatStore.getState().applyMemberUpdate;
    apply(
      1,
      upd({
        memberId: "a",
        memberName: "甲",
        round: 1,
        text: "一轮",
        task: "任务一",
      }),
    );
    apply(
      1,
      upd({
        memberId: "a",
        memberName: "甲",
        round: 2,
        text: "二轮",
        task: "任务二",
      }),
    );
    // 迟到 task 不覆写已锁定值
    apply(1, upd({ memberId: "a", memberName: "甲", round: 1, task: "迟到" }));

    const stream = useChatStore.getState().streams[1];
    expect(stream?.members?.order).toEqual(["a#1", "a#2"]);
    expect(stream?.members?.map["a#1"]).toMatchObject({
      task: "任务一",
      content: "一轮",
      round: 1,
    });
    expect(stream?.members?.map["a#2"]).toMatchObject({
      task: "任务二",
      content: "二轮",
      round: 2,
    });
  });

  it("done 翻转收卡；finishStream 清 members；流缺席 apply 自动开卡", () => {
    const apply = useChatStore.getState().applyMemberUpdate;
    // 无 startStream 先行：memberUpdate 直接到达（外部流补挂语义同内容 chunk）
    apply(1, upd({ memberId: "a", memberName: "甲", text: "A1" }));
    let stream = useChatStore.getState().streams[1];
    expect(stream?.members?.map["a#1"]).toMatchObject({
      content: "A1",
      state: "running",
    });
    apply(1, upd({ memberId: "a", memberName: "甲", done: true }));
    stream = useChatStore.getState().streams[1];
    expect(stream?.members?.map["a#1"]?.state).toBe("done");
    useChatStore.getState().finishStream(1);
    expect(useChatStore.getState().streams[1]).toBeUndefined();
  });

  it("会话维度隔离：两会话各自 members 互不串", () => {
    useChatStore.getState().startStream(1);
    useChatStore.getState().startStream(2);
    const apply = useChatStore.getState().applyMemberUpdate;
    apply(1, upd({ memberId: "a", memberName: "甲", round: 1, text: "会话1" }));
    apply(2, upd({ memberId: "a", memberName: "甲", round: 1, text: "会话2" }));
    const streams = useChatStore.getState().streams;
    expect(streams[1]?.members?.map["a#1"]?.content).toBe("会话1");
    expect(streams[2]?.members?.map["a#1"]?.content).toBe("会话2");
  });
});
