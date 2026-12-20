/**
 * dispatch × SubagentStart（HK 批，spec §5.1）：成员循环启动之前上报
 * onMemberStart；回调抛错不改变派发结果。
 */
import { describe, expect, it, vi } from "vitest";
import { makeDispatchMemberTool } from "../../../electron/domains/ai/agent/dispatch-member-tool";

const reviewer = {
  id: "reviewer",
  name: "审查员",
  profession: "审",
  systemPrompt: "s",
};

describe("dispatch onMemberStart", () => {
  it("在 runMember 之前上报成员与任务", async () => {
    const order: string[] = [];
    const tool = makeDispatchMemberTool({
      members: [reviewer],
      runMember: async () => {
        order.push("run");
        return { report: "ok" };
      },
      onMemberStart: (event) =>
        void order.push(
          `start:${event.memberId}:${event.memberName}:${event.task}`,
        ),
    });
    await tool.execute({} as never, { member: "reviewer", task: "审一下" });
    expect(order).toEqual(["start:reviewer:审查员:审一下", "run"]);
  });

  it("成员不存在时不触发；回调抛错不影响派发", async () => {
    const onMemberStart = vi.fn(() => {
      throw new Error("boom");
    });
    const tool = makeDispatchMemberTool({
      members: [reviewer],
      runMember: async () => ({ report: "ok" }),
      onMemberStart,
    });
    await tool.execute({} as never, { member: "ghost", task: "t" });
    expect(onMemberStart).not.toHaveBeenCalled();
    expect(
      await tool.execute({} as never, { member: "reviewer", task: "t" }),
    ).toBe("ok");
    expect(onMemberStart).toHaveBeenCalledTimes(1);
  });
});
