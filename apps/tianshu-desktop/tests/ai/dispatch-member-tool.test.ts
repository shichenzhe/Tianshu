import { describe, expect, it, vi } from "vitest";
import {
  makeDispatchMemberTool,
  makeMemberCallRecorder,
  withMemberReportBlocks,
} from "../../electron/domains/ai/agent/dispatch-member-tool";
import type { MessageBlock } from "@tianshu/protocol";
import { isToolError, toolResultText } from "@tianshu/core";

const members = [
  {
    id: "macro-analyst",
    name: "顾大局",
    profession: "宏观分析师",
    systemPrompt: "MACRO_SYS",
  },
  {
    id: "risk-officer",
    name: "严守仓",
    profession: "风控官",
    systemPrompt: "RISK_SYS",
  },
];

function makeDeps() {
  const runMember = vi.fn(async () => ({
    report: "成员产出",
    inputTokens: 120,
    outputTokens: 80,
  }));
  return { runMember };
}

it("调度成员：runMember 收到成员行/任务/上下文，返回 report 原文", async () => {
  const { runMember } = makeDeps();
  const tool = makeDispatchMemberTool({ members, runMember });
  const out = await tool.execute(
    {} as never,
    {
      member: "risk-officer",
      task: "评估仓位风险",
      context: "前情结论",
    } as never,
  );
  expect(out).toBe("成员产出");
  expect(runMember).toHaveBeenCalledWith(
    expect.objectContaining({ id: "risk-officer", systemPrompt: "RISK_SYS" }),
    "评估仓位风险",
    "前情结论",
  );
});

it("成员不存在返回结构化错误（含可用 id）", async () => {
  const { runMember } = makeDeps();
  const tool = makeDispatchMemberTool({ members, runMember });
  const out = await tool.execute(
    {} as never,
    { member: "nope", task: "x" } as never,
  );
  expect(isToolError(out)).toBe(true);
  if (isToolError(out)) {
    expect(out.message).toContain("团队中不存在成员「nope」");
    expect(out.message).toContain("macro-analyst");
  }
  expect(toolResultText(out)).toContain("错误");
  expect(runMember).not.toHaveBeenCalled();
});

it("runMember 异常 catch 为结构化错误不抛出", async () => {
  const { runMember } = makeDeps();
  runMember.mockRejectedValue(new Error("超时"));
  const tool = makeDispatchMemberTool({ members, runMember });
  const out = await tool.execute(
    {} as never,
    {
      member: "macro-analyst",
      task: "x",
    } as never,
  );
  expect(isToolError(out)).toBe(true);
  if (isToolError(out)) {
    expect(out.message).toContain("顾大局").toContain("超时");
  }
});

it("kind read（免审批）", () => {
  const { runMember } = makeDeps();
  expect(makeDispatchMemberTool({ members, runMember }).kind).toBe("read");
});

describe("onMemberCall 埋点（专家团可观测性批）", () => {
  it("成功调度上报成员名/轮次/耗时，runMember 用量随报", async () => {
    const { runMember } = makeDeps();
    const onMemberCall = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember,
      onMemberCall,
    });
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "评估" } as never,
    );
    const event = onMemberCall.mock.calls[0][0];
    expect(event.memberId).toBe("risk-officer");
    expect(event.memberName).toBe("严守仓");
    expect(event.round).toBe(1);
    expect(event.durationMs).toBeGreaterThanOrEqual(0);
    // makeDeps 的 runMember 携带 usage → 随事件上报
    expect(event.inputTokens).toBe(120);
    expect(event.outputTokens).toBe(80);
  });

  it("runMember 未携带用量（usage 缺席）不上报不造假 0", async () => {
    const runMember = vi.fn(async () => ({ report: "成员产出" }));
    const onMemberCall = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember,
      onMemberCall,
    });
    await tool.execute(
      {} as never,
      { member: "macro-analyst", task: "x" } as never,
    );
    const event = onMemberCall.mock.calls[0][0];
    expect(event.inputTokens).toBeUndefined();
    expect(event.outputTokens).toBeUndefined();
  });

  it("同一工具实例多次调度轮次递增（每请求构造计数器）", async () => {
    const { runMember } = makeDeps();
    const onMemberCall = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember,
      onMemberCall,
    });
    await tool.execute(
      {} as never,
      { member: "macro-analyst", task: "a" } as never,
    );
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "b" } as never,
    );
    expect(onMemberCall.mock.calls.map((c) => c[0].round)).toEqual([1, 2]);
    expect(onMemberCall.mock.calls.map((c) => c[0].memberName)).toEqual([
      "顾大局",
      "严守仓",
    ]);
  });

  it("成员不存在/调度异常不上报（失败经 toolCallEvent 通用路径）", async () => {
    const { runMember } = makeDeps();
    const onMemberCall = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember,
      onMemberCall,
    });
    await tool.execute({} as never, { member: "nope", task: "x" } as never);
    runMember.mockRejectedValue(new Error("超时"));
    await tool.execute(
      {} as never,
      { member: "macro-analyst", task: "x" } as never,
    );
    expect(onMemberCall).not.toHaveBeenCalled();
  });

  it("onMemberCall 缺席时正常调度（埋点可选）", async () => {
    const { runMember } = makeDeps();
    const out = await makeDispatchMemberTool({
      members,
      runMember,
    }).execute({} as never, { member: "macro-analyst", task: "x" } as never);
    expect(out).toBe("成员产出");
  });
});

describe("makeMemberCallRecorder（llmCallEvent meta 行构造）", () => {
  it("usage 在场才记，meta 含成员名/轮次", async () => {
    const create = vi.fn(async () => ({}));
    const recorder = makeMemberCallRecorder({
      prisma: { llmCallEvent: { create } },
      userId: 7,
      sessionId: 3,
      modelId: 5,
    });
    recorder({
      memberId: "macro-analyst",
      memberName: "顾大局",
      round: 2,
      durationMs: 900,
      inputTokens: 100,
      outputTokens: 40,
    });
    // usage 缺席不记（不造假 0 token）
    recorder({
      memberId: "risk-officer",
      memberName: "严守仓",
      round: 3,
      durationMs: 10,
    });
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const data = create.mock.calls[0][0].data as Record<string, unknown>;
    expect(data).toMatchObject({
      userId: 7,
      sessionId: 3,
      modelId: 5,
      scene: "chat",
      inputTokens: 100,
      outputTokens: 40,
    });
    expect(JSON.parse(String(data.meta))).toEqual({
      kind: "member",
      member: "顾大局",
      round: 2,
    });
  });
});

describe("withMemberReportBlocks（成员产出落块）", () => {
  const dispatchBlock = (
    toolCallId: string,
    args: Record<string, unknown>,
    output: string,
    state: "done" | "error" = "done",
  ): MessageBlock => ({
    type: "tool_call",
    toolCallId,
    toolName: "dispatch",
    args,
    state,
    output,
  });

  it("done 态 dispatch 块后插 memberReport（成员名经清单解析，轮次递增）", () => {
    const blocks = withMemberReportBlocks(
      [
        { type: "text", text: "分头调研" },
        dispatchBlock(
          "t1",
          { member: "macro-analyst", task: "看宏观" },
          "宏观结论",
        ),
        { type: "text", text: "继续" },
        dispatchBlock(
          "t2",
          { member: "risk-officer", task: "查风险" },
          "风险结论",
        ),
      ],
      members,
    );
    expect(blocks).toEqual([
      { type: "text", text: "分头调研" },
      dispatchBlock(
        "t1",
        { member: "macro-analyst", task: "看宏观" },
        "宏观结论",
      ),
      {
        type: "memberReport",
        memberName: "顾大局",
        task: "看宏观",
        content: "宏观结论",
        round: 1,
      },
      { type: "text", text: "继续" },
      dispatchBlock(
        "t2",
        { member: "risk-officer", task: "查风险" },
        "风险结论",
      ),
      {
        type: "memberReport",
        memberName: "严守仓",
        task: "查风险",
        content: "风险结论",
        round: 2,
      },
    ]);
  });

  it("error 态与非 dispatch 工具块不落 memberReport", () => {
    const blocks = withMemberReportBlocks(
      [
        dispatchBlock(
          "t1",
          { member: "macro-analyst", task: "x" },
          "错误: 成员执行失败",
          "error",
        ),
        {
          type: "tool_call" as const,
          toolCallId: "t2",
          toolName: "read",
          args: {},
          state: "done" as const,
          output: "内容",
        },
      ],
      members,
    );
    expect(blocks.filter((b) => b.type === "memberReport")).toEqual([]);
  });

  it("成员 id 不在清单回退 id 原文；无 output 的 done 块跳过", () => {
    const blocks = withMemberReportBlocks(
      [
        dispatchBlock("t1", { member: "ghost", task: "y" }, "产出"),
        dispatchBlock("t2", { member: "macro-analyst", task: "z" }, undefined),
      ],
      members,
    );
    const reports = blocks.filter(
      (b): b is Extract<MessageBlock, { type: "memberReport" }> =>
        b.type === "memberReport",
    );
    expect(reports).toEqual([
      {
        type: "memberReport",
        memberName: "ghost",
        task: "y",
        content: "产出",
        round: 1,
      },
    ]);
  });

  it("无 dispatch 块原样返回（新数组，不改入参）", () => {
    const input: MessageBlock[] = [{ type: "text", text: "纯回答" }];
    const blocks = withMemberReportBlocks(input, members);
    expect(blocks).toEqual(input);
    expect(blocks).not.toBe(input);
  });
});

describe("onMemberDone 收敛事件（TR 批 transcript subagent 行）", () => {
  it("成功：status=done 带 report 与用量；round 成败皆计且与 onMemberCall 独立", async () => {
    const onMemberDone = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => ({
        report: "结论",
        inputTokens: 3,
        outputTokens: 4,
      })),
      onMemberDone,
    });
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "审一下" } as never,
    );
    expect(onMemberDone).toHaveBeenCalledWith(
      expect.objectContaining({
        memberId: "risk-officer",
        memberName: "严守仓",
        task: "审一下",
        round: 1,
        status: "done",
        report: "结论",
        inputTokens: 3,
        outputTokens: 4,
      }),
    );
    expect(onMemberDone.mock.calls[0][0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it("失败：status=error（中止信号在位为 aborted）；成员不存在不上报", async () => {
    const onMemberDone = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => {
        throw new Error("boom");
      }),
      onMemberDone,
      isAborted: () => false,
    });
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "t" } as never,
    );
    await tool.execute({} as never, { member: "nope", task: "t" } as never);
    expect(
      onMemberDone.mock.calls.map((call) => [call[0].round, call[0].status]),
    ).toEqual([[1, "error"]]);
    const aborted = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => {
        throw new Error("stopped");
      }),
      onMemberDone,
      isAborted: () => true,
    });
    await aborted.execute(
      {} as never,
      { member: "risk-officer", task: "t" } as never,
    );
    expect(onMemberDone.mock.calls[1][0].status).toBe("aborted");
  });

  it("round 成败皆计且与 onMemberCall 独立：成功→失败→成功序列", async () => {
    const onMemberDone = vi.fn();
    const onMemberCall = vi.fn();
    const runMember = vi
      .fn()
      .mockResolvedValueOnce({ report: "a", inputTokens: 1, outputTokens: 1 })
      .mockRejectedValueOnce(new Error("mid"))
      .mockResolvedValueOnce({ report: "c", inputTokens: 2, outputTokens: 2 });
    const tool = makeDispatchMemberTool({
      members,
      runMember,
      onMemberDone,
      onMemberCall,
    });
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "1" } as never,
    );
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "2" } as never,
    );
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "3" } as never,
    );
    expect(onMemberDone.mock.calls.map((call) => call[0].round)).toEqual([
      1, 2, 3,
    ]);
    expect(onMemberCall.mock.calls.map((call) => call[0].round)).toEqual([
      1, 2,
    ]);
  });

  it("onMemberDone 抛错不改工具既有返回（成功 report / 失败 toolError 均原样）", async () => {
    const onMemberDone = vi.fn(() => {
      throw new Error("sink");
    });
    const tool = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => ({ report: "结论" })),
      onMemberDone,
    });
    await expect(
      tool.execute({} as never, { member: "risk-officer", task: "x" } as never),
    ).resolves.toBe("结论");
    const failing = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => {
        throw new Error("boom");
      }),
      onMemberDone,
    });
    const out = await failing.execute(
      {} as never,
      { member: "risk-officer", task: "x" } as never,
    );
    expect(isToolError(out)).toBe(true);
    if (isToolError(out)) {
      expect(out.message).toContain("boom");
    }
  });
});
