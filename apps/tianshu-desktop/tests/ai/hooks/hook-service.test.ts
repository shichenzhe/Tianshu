/**
 * hook 门面单测（HK 批，spec §5.3 / §5.6 / §5.9）：审阅制（未批准不执行 /
 * 被拒静默 / 批准后执行 + 审计）、总开关与缓存失效、SessionStart 三态与常驻
 * 上下文、UserPromptSubmit 拦截、Stop 评估与续跑文案、成员事件、会话删除、
 * 工具 hook 面、fail-open、近期运行上限、退出总预算。全部依赖经注入替身。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { on: vi.fn(), isPackaged: false, getVersion: () => "0.0.0-test" },
  shell: { openPath: vi.fn(async () => "") },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("../../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../electron/commons/prisma-client", () => ({ default: {} }));
vi.mock("../../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => ({}),
  workspaceDirectoryOf: vi.fn(),
}));

import {
  parseHookConfigFile,
  type HookScope,
  type ParsedHookFile,
} from "@tianshu/core/hooks";
import type { HookApprovalValue } from "../../../electron/domains/ai/hooks/hook-approvals";
import {
  HookService,
  STOP_HOOK_LIMIT_MESSAGE,
} from "../../../electron/domains/ai/hooks/hook-service";

const CWD = "/data";

function hookFile(
  event: string,
  command: string,
  scope: HookScope = "user",
): ParsedHookFile {
  return parseHookConfigFile({
    scope,
    path: `${CWD}/.tianshu/settings.json`,
    cwd: CWD,
    text: JSON.stringify({
      hooks: { [event]: [{ hooks: [{ type: "command", command }] }] },
    }),
  });
}

const missing = (scope: HookScope, cwd: string): ParsedHookFile => ({
  scope,
  path: `${cwd}/.tianshu/settings.json`,
  state: "missing",
  hooks: [],
  errors: [],
  warnings: [],
});

interface Options {
  files?: ParsedHookFile[];
  approvals?: Map<string, HookApprovalValue>;
  enabled?: string;
  messageCount?: number;
  lastAssistant?: { id: number; text: string };
  transcriptPath?: string;
}

function makeService(options: Options = {}) {
  const rows: Array<{ name: string; value: string }> = [];
  // 注入的既有审阅行（list 的 previous 对照等）；决议写入落 rows——
  // findMany 两处合并，写入对后续读取可见（批准 → 执行链路）
  const seededApprovals = () =>
    [...(options.approvals ?? new Map())].map(([name, value]) => ({
      name,
      value: JSON.stringify(value),
    }));
  const db = {
    findMany: vi.fn(async ({ where }: { where: { type: string } }) =>
      where.type === "app"
        ? options.enabled === undefined
          ? []
          : [{ name: "hooksEnabled", value: options.enabled }]
        : [...seededApprovals(), ...rows],
    ),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { name: string };
        data: { value: string };
      }) => {
        const hit = rows.find((row) => row.name === where.name);
        if (!hit) return { count: 0 };
        hit.value = data.value;
        return { count: 1 };
      },
    ),
    create: vi.fn(
      async ({ data }: { data: { name: string; value: string } }) => {
        rows.push({ name: data.name, value: data.value });
      },
    ),
  };
  // 同作用域多文件（每个 hookFile 单事件）合并为一个 ParsedHookFile——
  // loader 签名是每作用域一份文件，真实系统里同作用域 hooks 同住一个文件
  const loader = vi.fn(async (scope: HookScope, cwd: string) => {
    const files = (options.files ?? []).filter((file) => file.scope === scope);
    if (files.length === 0) {
      return missing(scope, cwd);
    }
    return { ...files[0], hooks: files.flatMap((file) => file.hooks) };
  });
  const command = vi.fn(async () => ({
    outcome: "success" as const,
    exitCode: 0,
    stdout: "",
    stderr: "",
  }));
  const http = vi.fn(async () => ({
    outcome: "success" as const,
    exitCode: 200,
    stdout: "",
    stderr: "",
  }));
  const broadcast = vi.fn();
  const audit = vi.fn();
  const recordHook = vi.fn(async () => undefined);
  const service = new HookService({
    db,
    loader,
    executors: { command, http },
    cwdOfSession: async () => CWD,
    messageCount: async () => options.messageCount ?? 1,
    lastAssistantMessage: async () => options.lastAssistant ?? null,
    transcriptPathOf: async () => options.transcriptPath ?? null,
    recordHook,
    auditSink: audit,
    broadcast,
    assertWorkspaceOwned: vi.fn(async () => undefined),
    workspaceDirectoryOf: async () => CWD,
    createConfigFile: vi.fn(async () => undefined),
    openPath: vi.fn(async () => ""),
    dataHome: () => CWD,
    now: () => 1_700_000_000_000,
    sessionEndBudgetMs: 40,
  });
  return {
    service,
    db,
    loader,
    command,
    http,
    broadcast,
    audit,
    recordHook,
    rows,
  };
}

describe("审阅制（spec §5.3）", () => {
  it("未批准的 hook 不执行：登记待审阅并广播 hooks:pending；每个指纹只提示一次", async () => {
    const file = hookFile("Stop", "notify.sh");
    const t = makeService({
      files: [file],
      lastAssistant: { id: 9, text: "答" },
    });
    expect(
      await t.service.stop({
        sessionId: 1,
        before: 3,
        stopHookActive: false,
        permissionMode: "default",
        signal: undefined,
      }),
    ).toBeNull();
    expect(t.command).not.toHaveBeenCalled();
    expect(t.broadcast).toHaveBeenCalledWith("hooks:pending", { count: 1 });
    await t.service.stop({
      sessionId: 1,
      before: 3,
      stopHookActive: false,
      permissionMode: "default",
      signal: undefined,
    });
    expect(t.broadcast).toHaveBeenCalledTimes(1);
  });

  it("批准后执行并写审计 hooks.approved；拒绝后静默跳过、不再提示、写 hooks.rejected", async () => {
    const file = hookFile("Stop", "notify.sh");
    const fingerprint = file.hooks[0].fingerprint;
    const t = makeService({
      files: [file],
      lastAssistant: { id: 9, text: "答" },
    });
    const stopArgs = {
      sessionId: 1,
      before: 3,
      stopHookActive: false,
      permissionMode: "default" as const,
      signal: undefined,
    };
    await t.service.approve(fingerprint, 7);
    expect(t.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "hooks.approved",
        decision: "approved",
      }),
    );
    await t.service.stop(stopArgs);
    expect(t.command).toHaveBeenCalledTimes(1);
    await t.service.reject(fingerprint, 7);
    await t.service.stop(stopArgs);
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(t.broadcast).not.toHaveBeenCalled();
    expect(t.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "hooks.rejected",
        decision: "rejected",
      }),
    );
  });

  it("未知指纹的批准 / 拒绝 → HOOK_NOT_FOUND", async () => {
    const t = makeService();
    await expect(t.service.approve("ghost", 1)).rejects.toThrow(
      "HOOK_NOT_FOUND",
    );
    await expect(t.service.reject("ghost", 1)).rejects.toThrow(
      "HOOK_NOT_FOUND",
    );
  });

  it("list：按作用域序给出定义与审阅态；内容变化后的待审阅项对照旧批准", async () => {
    const approvedValue: HookApprovalValue = {
      decision: "approved",
      event: "Stop",
      type: "command",
      target: "old.sh",
      headers: null,
      scopes: ["user"],
      decidedAt: "2026-12-19T00:00:00.000Z",
      cwd: CWD,
      slot: hookFile("Stop", "old.sh").hooks[0].slot,
    };
    const file = hookFile("Stop", "new.sh");
    const t = makeService({
      files: [file],
      approvals: new Map([["fp-old", approvedValue]]),
    });
    const view = await t.service.list(3, 7);
    expect(view.enabled).toBe(true);
    expect(view.pendingCount).toBe(1);
    expect(view.hooks).toHaveLength(1);
    expect(view.hooks[0]).toMatchObject({
      fingerprint: file.hooks[0].fingerprint,
      event: "Stop",
      type: "command",
      target: "new.sh",
      rawTarget: "new.sh",
      approval: "pending",
      previous: {
        decision: "approved",
        target: "old.sh",
        decidedAt: "2026-12-19T00:00:00.000Z",
      },
    });
  });
});

describe("总开关", () => {
  it("关：一切评估短路（不读配置、不查消息）；写开关后缓存失效重读", async () => {
    const file = hookFile("PreToolUse", "guard.sh");
    const t = makeService({
      files: [file],
      enabled: "false",
      lastAssistant: { id: 9, text: "x" },
    });
    const hooks = t.service.toolHooksFor({
      sessionId: 1,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    expect((await hooks.preToolUse("write", { a: 1 }, {})).decision).toBe(
      "none",
    );
    expect(
      await t.service.onTurnStart({
        sessionId: 1,
        turnKind: "send",
        permissionMode: "default",
      }),
    ).toBeUndefined();
    expect(t.loader).not.toHaveBeenCalled();
    t.db.findMany.mockResolvedValue([{ name: "hooksEnabled", value: "true" }]);
    t.service.invalidateEnabled();
    await hooks.preToolUse("write", { a: 1 }, {});
    expect(t.loader).toHaveBeenCalled();
  });
});

describe("SessionStart 与常驻上下文", () => {
  const file = hookFile("SessionStart", "ctx.sh");

  function answerWith(text: string) {
    return vi.fn(async () => ({
      outcome: "success" as const,
      exitCode: 0,
      stdout: JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: text,
        },
      }),
      stderr: "",
    }));
  }

  it("首回合 source=startup / resume；第二回合不再触发但常驻上下文仍在；压缩后 source=compact 并替换上下文", async () => {
    const t = makeService({ files: [file], messageCount: 1 });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    t.command.mockImplementation(answerWith("约定甲"));
    const start = (turnKind: "send" | "resume" | "compact") =>
      t.service.onTurnStart({
        sessionId: 1,
        turnKind,
        permissionMode: "default",
      });
    expect(await start("send")).toBe("[hook ctx.sh] 约定甲");
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      hook_event_name: "SessionStart",
      source: "startup",
      cwd: CWD,
      session_id: "1",
      permission_mode: "default",
    });
    expect(t.service.residentContext(1)).toBe("[hook ctx.sh] 约定甲");
    await start("resume");
    expect(t.command).toHaveBeenCalledTimes(1);
    t.service.noteCompact(1);
    t.command.mockImplementation(answerWith("约定乙"));
    expect(await start("send")).toBe("[hook ctx.sh] 约定乙");
    expect(JSON.parse(t.command.mock.calls[1][0].payload).source).toBe(
      "compact",
    );
    expect(t.service.residentContext(1)).toBe("[hook ctx.sh] 约定乙");
  });

  it("既有会话在本进程的首回合 source=resume；载荷带 transcript_path（记录可用时）", async () => {
    const t = makeService({
      files: [file],
      messageCount: 4,
      transcriptPath: "/data/transcripts/1.jsonl",
    });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "resume",
      permissionMode: "full",
    });
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      source: "resume",
      transcript_path: "/data/transcripts/1.jsonl",
      permission_mode: "full",
    });
  });
});

describe("UserPromptSubmit", () => {
  it("block：返回理由并写审计 hooks.denied；不落库的事由调用方负责", async () => {
    const t = makeService({
      files: [hookFile("UserPromptSubmit", "gate.sh")],
      approvals: undefined,
    });
    t.command.mockResolvedValue({
      outcome: "blocked",
      exitCode: 2,
      stdout: "",
      stderr: "禁止此请求",
    });
    const fingerprint = hookFile("UserPromptSubmit", "gate.sh").hooks[0]
      .fingerprint;
    await t.service.approve(fingerprint, 1);
    const verdict = await t.service.userPromptSubmit({
      sessionId: 5,
      prompt: "删库",
      permissionMode: "default",
    });
    expect(verdict).toEqual({ blockReason: "禁止此请求" });
    expect(JSON.parse(t.command.mock.calls[0][0].payload).prompt).toBe("删库");
    expect(t.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "hooks.denied",
        decision: "blocked",
        sessionId: 5,
      }),
    );
  });

  it("additionalContext → 仅本轮上下文；非阻断错误经 toast 广播（裁定 R20）", async () => {
    const t = makeService({ files: [hookFile("UserPromptSubmit", "ctx.sh")] });
    await t.service.approve(
      hookFile("UserPromptSubmit", "ctx.sh").hooks[0].fingerprint,
      1,
    );
    t.command.mockResolvedValueOnce({
      outcome: "success",
      exitCode: 0,
      stdout: "注意时间",
      stderr: "",
    });
    expect(
      await t.service.userPromptSubmit({
        sessionId: 5,
        prompt: "hi",
        permissionMode: "default",
      }),
    ).toEqual({ context: "[hook ctx.sh] 注意时间" });
    t.command.mockResolvedValueOnce({
      outcome: "timeout",
      exitCode: null,
      stdout: "",
      stderr: "",
    });
    await t.service.userPromptSubmit({
      sessionId: 5,
      prompt: "hi",
      permissionMode: "default",
    });
    expect(t.broadcast).toHaveBeenCalledWith("hooks:systemMessage", {
      message: "[hook ctx.sh] 超时",
      sessionId: 5,
    });
  });
});

describe("Stop", () => {
  const stopArgs = {
    sessionId: 1,
    before: 3,
    stopHookActive: false,
    permissionMode: "default" as const,
    signal: undefined,
  };

  it("无新 assistant 输出不评估；续跑触发时带 stop_hook_active 与 last_assistant_message", async () => {
    const fingerprint = hookFile("Stop", "x.sh").hooks[0].fingerprint;
    const t = makeService({
      files: [hookFile("Stop", "x.sh")],
      lastAssistant: { id: 3, text: "答" },
    });
    await t.service.approve(fingerprint, 1);
    expect(await t.service.stop(stopArgs)).toBeNull();
    expect(t.command).not.toHaveBeenCalled();
    t.command.mockResolvedValue({
      outcome: "blocked",
      exitCode: 2,
      stdout: "",
      stderr: "还有测试没跑",
    });
    const result = await t.service.stop({
      ...stopArgs,
      before: 1,
      stopHookActive: true,
    });
    expect(result?.continuation).toContain("还有测试没跑");
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      stop_hook_active: true,
      last_assistant_message: "答",
    });
  });

  it("仅 additionalContext 也续跑（裁定 R3）；缺脚本的退出码 2 不续跑（裁定 R5）", async () => {
    const fingerprint = hookFile("Stop", "x.sh").hooks[0].fingerprint;
    const t = makeService({
      files: [hookFile("Stop", "x.sh")],
      lastAssistant: { id: 9, text: "答" },
    });
    await t.service.approve(fingerprint, 1);
    t.command.mockResolvedValueOnce({
      outcome: "success",
      exitCode: 0,
      stdout: JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "Stop",
          additionalContext: "补一句",
        },
      }),
      stderr: "",
    });
    expect(await t.service.stop({ ...stopArgs, before: 3 })).toEqual({
      continuation: expect.stringContaining("[hook x.sh] 补一句"),
    });
    t.command.mockResolvedValueOnce({
      outcome: "blocked",
      exitCode: 2,
      stdout: "",
      stderr: "/bin/sh: x.sh: No such file or directory",
    });
    expect(await t.service.stop({ ...stopArgs, before: 3 })).toBeNull();
  });
});

describe("工具 hook 面", () => {
  it("PreToolUse deny / updatedInput / PermissionRequest / Post 的映射；载荷带工具名、输入与成员标识；中止信号透传执行器", async () => {
    const files = [
      hookFile("PreToolUse", "pre.sh"),
      hookFile("PermissionRequest", "perm.sh"),
      hookFile("PostToolUse", "post.sh"),
    ];
    const t = makeService({ files });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "full",
      abortTurn: vi.fn(),
    });
    const controller = new AbortController();
    const ctx = {
      subagent: { id: "reviewer", name: "审查员" },
      signal: controller.signal,
    };
    t.command.mockResolvedValueOnce({
      outcome: "success",
      exitCode: 0,
      stdout: JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: "不行",
          updatedInput: { path: "b" },
        },
      }),
      stderr: "",
    });
    const pre = await hooks.preToolUse("write", { path: "a" }, ctx);
    expect(pre).toMatchObject({
      decision: "deny",
      reason: "不行",
      updatedInput: { path: "b" },
      stop: false,
    });
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      tool_name: "write",
      tool_input: { path: "a" },
      agent_id: "reviewer",
      agent_type: "审查员",
      permission_mode: "full",
    });
    expect(t.command.mock.calls[0][0].signal).toBe(controller.signal);
    expect(
      await hooks.permissionRequest("write", { path: "a" }, ctx),
    ).toBeUndefined();
    expect(
      await hooks.postToolUse("write", { path: "a" }, "ok", false, ctx),
    ).toEqual({ context: [], blockReasons: [], stop: false });
    expect(t.recordHook).toHaveBeenCalledTimes(3);
  });

  it("主对话的调用上下文不带成员标识：载荷无 agent_id / agent_type 键", async () => {
    const file = hookFile("PreToolUse", "pre.sh");
    const t = makeService({ files: [file] });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    await hooks.preToolUse("write", {}, {});
    const payload = JSON.parse(t.command.mock.calls[0][0].payload);
    expect(payload).not.toHaveProperty("agent_id");
    expect(payload).not.toHaveProperty("agent_type");
  });

  it("中止信号已触发：零执行、空决议（「停止」之后不跑 hook）", async () => {
    const file = hookFile("PreToolUse", "pre.sh");
    const t = makeService({ files: [file] });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    const controller = new AbortController();
    controller.abort();
    expect(
      (await hooks.preToolUse("write", {}, { signal: controller.signal }))
        .decision,
    ).toBe("none");
    expect(t.command).not.toHaveBeenCalled();
  });

  it("PermissionRequest approve：写审计 hooks.permissionApproved（代替用户决议——含硬线审批——须留痕）", async () => {
    const files = [hookFile("PermissionRequest", "perm.sh")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    t.command.mockResolvedValueOnce({
      outcome: "success",
      exitCode: 0,
      stdout: JSON.stringify({ decision: "approve", reason: "白名单内" }),
      stderr: "",
    });
    expect(
      await hooks.permissionRequest("bash", { command: "ls" }, {}),
    ).toEqual({ approved: true, reason: "白名单内" });
    expect(t.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "hooks.permissionApproved",
        decision: "allowed",
        sessionId: 2,
        detail: {
          event: "PermissionRequest",
          tool: "bash",
          summary: "白名单内",
        },
      }),
    );
  });

  it("PermissionRequest block：写审计 hooks.denied，detail 带工具名", async () => {
    const files = [hookFile("PermissionRequest", "perm.sh")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    t.command.mockResolvedValueOnce({
      outcome: "success",
      exitCode: 0,
      stdout: JSON.stringify({ decision: "block", reason: "策略拒绝" }),
      stderr: "",
    });
    expect(
      await hooks.permissionRequest("bash", { command: "ls" }, {}),
    ).toEqual({ approved: false, reason: "策略拒绝" });
    expect(t.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "hooks.denied",
        decision: "blocked",
        detail: {
          event: "PermissionRequest",
          tool: "bash",
          summary: "策略拒绝",
        },
      }),
    );
    expect(t.audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "hooks.permissionApproved" }),
    );
  });

  it("无 hook 配置：判定为空、零执行；loader 抛错 fail-open", async () => {
    const t = makeService();
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    expect(await hooks.preToolUse("write", {}, {})).toEqual({
      decision: "none",
      reason: undefined,
      updatedInput: undefined,
      context: [],
      stop: false,
      stopReason: undefined,
    });
    t.loader.mockRejectedValue(new Error("disk"));
    expect((await hooks.preToolUse("write", {}, {})).decision).toBe("none");
  });
});

describe("成员事件 / 压缩 / 删除 / 退出", () => {
  it("SubagentStart·Stop 与 PreCompact 透传载荷字段", async () => {
    const files = [
      hookFile("SubagentStart", "a.sh"),
      hookFile("SubagentStop", "b.sh"),
      hookFile("PreCompact", "c.sh"),
    ];
    const t = makeService({ files });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.subagentStart({
      sessionId: 1,
      memberId: "reviewer",
      memberName: "审查员",
      task: "审",
    });
    await t.service.subagentStop({
      sessionId: 1,
      memberId: "reviewer",
      memberName: "审查员",
    });
    await t.service.preCompact({ sessionId: 1, trigger: "auto" });
    const payloads = t.command.mock.calls.map((call) =>
      JSON.parse(call[0].payload),
    );
    expect(payloads[0]).toMatchObject({
      hook_event_name: "SubagentStart",
      agent_id: "reviewer",
      agent_type: "审查员",
    });
    expect(payloads[1]).toMatchObject({
      hook_event_name: "SubagentStop",
      stop_hook_active: false,
    });
    expect(payloads[2]).toMatchObject({
      hook_event_name: "PreCompact",
      trigger: "auto",
      custom_instructions: null,
    });
  });

  it("sessionDeleted：对已 start 的会话发 SessionEnd(session_deleted) 并清会话态；未 start 的不发", async () => {
    const files = [
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    t.command.mockClear();
    await t.service.sessionDeleted([1, 99]);
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      hook_event_name: "SessionEnd",
      reason: "session_deleted",
    });
    expect(t.service.residentContext(1)).toBeUndefined();
    await t.service.sessionDeleted([1]);
    expect(t.command).toHaveBeenCalledTimes(1);
  });

  it("endAllOnQuit：只发一次；执行器悬挂时在总预算内返回并中止信号", async () => {
    const files = [
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    t.command.mockImplementationOnce(() => new Promise(() => {}));
    const startedAt = Date.now();
    await t.service.endAllOnQuit();
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    await t.service.endAllOnQuit();
    expect(t.command).toHaveBeenCalledTimes(2);
  });
});

describe("近期运行 / 系统消息 / 配置打开", () => {
  it("每次运行入环形缓冲（上限 200）并写 transcript hook 行", async () => {
    const t = makeService({ files: [hookFile("PreToolUse", "p.sh")] });
    await t.service.approve(
      hookFile("PreToolUse", "p.sh").hooks[0].fingerprint,
      1,
    );
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    for (let i = 0; i < 205; i++) await hooks.preToolUse("write", {}, {});
    expect(t.service.recentRuns()).toHaveLength(200);
    expect(t.recordHook).toHaveBeenCalledWith(
      2,
      expect.objectContaining({
        event: "PreToolUse",
        hookType: "command",
        outcome: "success",
        target: "p.sh",
      }),
    );
  });

  it("systemMessage → hooks:systemMessage；openConfig 先校验归属、建文件、打开", async () => {
    const t = makeService();
    t.service.systemMessage(STOP_HOOK_LIMIT_MESSAGE, 4);
    expect(t.broadcast).toHaveBeenCalledWith("hooks:systemMessage", {
      message: STOP_HOOK_LIMIT_MESSAGE,
      sessionId: 4,
    });
    expect(await t.service.openConfig("workspaceLocal", 3, 7)).toBe(
      "/data/.tianshu/settings.local.json",
    );
    await expect(t.service.openConfig("workspace", null, 7)).rejects.toThrow(
      "HOOK_WORKSPACE_REQUIRED",
    );
  });
});
