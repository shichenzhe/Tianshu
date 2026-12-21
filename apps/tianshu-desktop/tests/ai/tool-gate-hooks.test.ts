/**
 * runToolCall × 生命周期 hook（HK 批，spec §5.6 硬线不变量 + §5.8 结果尾注）：
 * PreToolUse deny / allow 不越硬线（黑名单 / 危险分级 / 批量删除）/ ask 在 full
 * 亦审、updatedInput 生效且结果尾注、未执行不评估 Post、continue:false 不执行
 * 工具并中止回合、PermissionRequest 决议代替用户决议；中止竞速（spec §5.7）
 * 与调用上下文（成员标识 / 中止信号）。harness 照
 * tests/ai/tool-gate-outcome.test.ts 先例（mock electron / prisma）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: {
    on: vi.fn(),
    getPath: vi.fn(() => "/tmp"),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  shell: { trashItem: vi.fn(async (p: string) => void p) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));

import { toolError } from "@tianshu/core";
import {
  COMMAND_BLOCKED_OUTPUT,
  COMMAND_UNATTENDED_OUTPUT,
  runToolCall,
  type AgentStreamOptions,
} from "../../electron/domains/ai/agent/tool-gate";
import {
  makeFileTool,
  type ToolDefinition,
} from "../../electron/domains/ai/agent/file-tools";
import {
  HOOK_DENIED_FALLBACK,
  type PostToolUseVerdict,
  type PreToolUseVerdict,
  type ToolHooksPort,
} from "../../electron/domains/ai/agent/tool-hooks";
import { installCommandGate } from "../../electron/domains/security/command-gate";
import type { ToolCallBlock } from "../../electron/domains/ai/chat/blocks";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";

const NO_PRE: PreToolUseVerdict = {
  decision: "none",
  context: [],
  stop: false,
};
const NO_POST: PostToolUseVerdict = {
  context: [],
  blockReasons: [],
  stop: false,
};

function makeHooks(over: Partial<ToolHooksPort> = {}): ToolHooksPort {
  return {
    preToolUse: vi.fn(async (): Promise<PreToolUseVerdict> => NO_PRE),
    permissionRequest: vi.fn(async () => undefined),
    approvalPending: vi.fn(),
    postToolUse: vi.fn(async (): Promise<PostToolUseVerdict> => NO_POST),
    abortTurn: vi.fn(),
    ...over,
  };
}

function makeDef(
  execute: ToolDefinition["execute"],
  over: Partial<ToolDefinition> = {},
): ToolDefinition {
  return {
    name: "read",
    description: "stub",
    parameters: {},
    kind: "read",
    execute,
    ...over,
  };
}

/** write 兜底面成立的工具（非 write / 非 bash / 非 exempt / 非网络域）：default 档须审批。
 *  名字不得带 mcp__ 前缀——mcp__ 属网络域免审面（isNetworkTool），写兜底审批
 *  面不成立（brief 原稿 mcp__demo_write 与本行注释「非网络域」自相矛盾，
 *  既有核心行为探针钉死后更名；见 task-6 报告） */
const gated = (execute: ToolDefinition["execute"]) =>
  makeDef(execute, { name: "demo_write", kind: "write" });

function setup(
  hooks: ToolHooksPort | undefined,
  agentOver: Partial<AgentStreamOptions> = {},
  signal?: AbortSignal,
) {
  const chunks: ChatStreamChunk[] = [];
  const finalStates = new Map<string, ToolCallBlock["state"]>();
  const stats: Array<{ toolName: string; state: string }> = [];
  const onChunk = vi.fn((chunk: ChatStreamChunk) => {
    chunks.push(chunk);
  });
  const agent: AgentStreamOptions = {
    sessionId: 1,
    fullAccess: () => false,
    isToolAllowed: async () => false,
    requestApproval: vi.fn(async () => false),
    onApprovalResolved: vi.fn(),
    toolStats: (event) =>
      stats.push({ toolName: event.toolName, state: event.state }),
    ...(hooks ? { hooks } : {}),
    ...agentOver,
  };
  const run = (def: ToolDefinition, input: unknown = {}) =>
    runToolCall(def, agent, "c1", input, signal, onChunk, finalStates);
  return {
    agent,
    run,
    finalStates,
    stats,
    onChunk,
    updates: () =>
      chunks.filter(
        (chunk): chunk is Extract<ChatStreamChunk, { type: "tool-update" }> =>
          chunk.type === "tool-update",
      ),
    approvals: agent.requestApproval as ReturnType<typeof vi.fn>,
    resolved: agent.onApprovalResolved as ReturnType<typeof vi.fn>,
  };
}

let WS = "";
beforeAll(() => {
  WS = fs.mkdtempSync(path.join(os.tmpdir(), "hk-gate-"));
  fs.writeFileSync(path.join(WS, "a.txt"), "x");
  fs.writeFileSync(path.join(WS, "b.txt"), "x");
});
afterAll(() => fs.rmSync(WS, { recursive: true, force: true }));
afterEach(() => installCommandGate(() => "default"));

describe("PreToolUse", () => {
  it("deny：工具不执行、denied 终态与埋点、回喂文案 = hook 理由；不评估 Post", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: "deny",
        reason: "禁止读密钥",
        context: [],
        stop: false,
      }),
    });
    const execute = vi.fn(async () => "secret");
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: "禁止读密钥", error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get("c1")).toBe("denied");
    expect(t.stats).toEqual([{ toolName: "read", state: "denied" }]);
    expect(t.updates().at(-1)).toMatchObject({
      state: "denied",
      output: "禁止读密钥",
    });
    expect(hooks.postToolUse).not.toHaveBeenCalled();
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
  });

  it("allow 只跳过询问级审批：审批不再询问、工具执行、PostToolUse 以实际执行的输入与结果触发", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: "allow", context: [], stop: false }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(gated(execute), { path: "orig" });
    expect(outcome).toEqual({ text: "ok", error: false });
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      "demo_write",
      { path: "orig" },
      "ok",
      false,
      {},
    );
  });

  it("allow 不越黑名单：黑名单命令不经 hook，照常拒绝", async () => {
    installCommandGate(() => "block");
    const hooks = makeHooks();
    const t = setup(hooks, { workspacePath: WS });
    const outcome = await t.run(
      makeDef(async () => "ok", { name: "bash", kind: "write" }),
      { command: "rm -rf x" },
    );
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
  });

  it("allow 不越危险分级：HIGH 风险命令仍审批（default 档）", async () => {
    const hooks = makeHooks({
      preToolUse: vi.fn(async () => ({
        decision: "allow",
        context: [],
        stop: false,
      })),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, { workspacePath: WS });
    const outcome = await t.run(
      makeDef(execute, { name: "bash", kind: "write" }),
      { command: "rm -rf /tmp/cache" },
    );
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome.error).toBe(true);
  });

  it("allow 不越批量删除阈值：阈值 1 的 rm 目录仍审批（default 档）", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: "allow", context: [], stop: false }),
    });
    const t = setup(hooks, { workspacePath: WS, bulkDeleteThreshold: 1 });
    const outcome = await t.run(makeFileTool("rm"), { path: "." });
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
  });

  it("ask 强制审批：full 档亦审", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: "ask", context: [], stop: false }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, {
      fullAccess: () => true,
      requestApproval: vi.fn(async () => true),
    });
    const outcome = await t.run(gated(execute));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: "ok", error: false });
  });

  it("updatedInput：以改写后的输入执行，结果尾注带 hook 上下文与改写说明", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: "none",
        updatedInput: { path: "rewritten.txt" },
        context: [{ label: "甲", text: "注意" }],
        stop: false,
      }),
    });
    const seen: unknown[] = [];
    const execute = vi.fn(async (_ctx, input) => {
      seen.push(input);
      return "ok";
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute), { path: "orig" });
    expect(seen).toEqual([{ path: "rewritten.txt" }]);
    expect(outcome).toEqual({
      text: 'ok\n\n[hook 甲] 注意\n\n已按 hook 改写参数执行：{"path":"rewritten.txt"}',
      error: false,
    });
    expect(t.updates().map((chunk) => chunk.state)).toEqual([
      "running",
      "done",
      "done",
    ]);
    expect(t.updates().at(-1)?.output).toBe(outcome.text);
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      "read",
      { path: "rewritten.txt" },
      "ok",
      false,
      {},
    );
  });

  it("continue:false：工具不执行、denied 文案 = stopReason、abortTurn 被调", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: "none",
        context: [],
        stop: true,
        stopReason: "预算用尽",
      }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: "预算用尽", error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get("c1")).toBe("denied");
    expect(hooks.abortTurn).toHaveBeenCalledWith("预算用尽");
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe("PostToolUse / PostToolUseFailure", () => {
  it("成功后上下文与阻断理由追加到工具结果尾部；工具照常算执行过", async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: "lint", text: "有 2 处告警" }],
        blockReasons: [{ label: "门禁", text: "测试未过" }],
        stop: false,
      }),
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => "ok"));
    expect(outcome).toEqual({
      text: "ok\n\n[hook lint] 有 2 处告警\n\n[hook 门禁] 测试未过",
      error: false,
    });
  });

  it("工具失败时以 failed=true 触发 PostToolUseFailure", async () => {
    const hooks = makeHooks();
    const t = setup(hooks);
    await t.run(makeDef(async () => toolError("boom")));
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      "read",
      {},
      "错误: boom",
      true,
      {},
    );
  });

  it("Post 的 continue:false：工具已执行（结果带阻断理由），随后中止回合", async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [{ label: "门禁", text: "测试未过" }],
        stop: true,
        stopReason: "",
      }),
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => "ok"));
    expect(outcome.text).toBe("ok\n\n[hook 门禁] 测试未过");
    expect(hooks.abortTurn).toHaveBeenCalledWith("hook 要求终止本回合");
  });

  it("未执行不评估 Post：用户拒绝审批后 postToolUse 不触发", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: "ask", context: [], stop: false }),
    });
    const t = setup(hooks);
    await t.run(gated(async () => "ok"));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe("PermissionRequest", () => {
  it("approve：代替用户决议——不挂起、不触发 onApprovalResolved（非用户决议）、工具执行", async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: true }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(outcome).toEqual({ text: "ok", error: false });
  });

  it("block：denied 终态、文案 = hook 理由、不触发 onApprovalResolved", async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: false, reason: "策略拒绝" }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(outcome).toEqual({ text: "策略拒绝", error: true });
    expect(t.finalStates.get("c1")).toBe("denied");
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("无决议：先发 Notification 再挂起，用户决议照旧经 onApprovalResolved 留痕", async () => {
    const hooks = makeHooks();
    const t = setup(hooks);
    await t.run(gated(async () => "ok"));
    expect(hooks.approvalPending).toHaveBeenCalledWith("demo_write", {}, {});
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(t.resolved).toHaveBeenCalledWith(
      "demo_write",
      "denied",
      expect.any(String),
    );
  });
});

describe("未注入 hooks", () => {
  it("判定链与改动前一致：询问级审批照挂、无 hook 调用", async () => {
    const t = setup(undefined);
    const outcome = await t.run(gated(async () => "ok"));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
  });
});

/** 永不自行结算的等待（模拟被长 hook 拖住；只认竞速） */
const never = (): Promise<never> => new Promise<never>(() => undefined);

describe("调用上下文（spec §5.4 / §5.7）", () => {
  it("主对话：四个端口调用都拿到流中止信号，且不带成员标识", async () => {
    const hooks = makeHooks();
    const controller = new AbortController();
    const t = setup(
      hooks,
      { requestApproval: vi.fn(async () => true) },
      controller.signal,
    );
    await t.run(gated(async () => "ok"));
    const ctx = { signal: controller.signal };
    expect(hooks.preToolUse).toHaveBeenCalledWith("demo_write", {}, ctx);
    expect(hooks.permissionRequest).toHaveBeenCalledWith("demo_write", {}, ctx);
    expect(hooks.approvalPending).toHaveBeenCalledWith("demo_write", {}, ctx);
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      "demo_write",
      {},
      "ok",
      false,
      ctx,
    );
  });

  it("成员循环：上下文带成员标识（载荷 agent_id / agent_type 的来源）", async () => {
    const hooks = makeHooks();
    const subagent = { id: "reviewer", name: "审查员" };
    const t = setup(hooks, { subagent });
    await t.run(makeDef(async () => "ok"));
    expect(hooks.preToolUse).toHaveBeenCalledWith("read", {}, { subagent });
    expect(hooks.postToolUse).toHaveBeenCalledWith("read", {}, "ok", false, {
      subagent,
    });
  });

  it("无人值守：即使注入了 hooks 也不评估（强拒先于 PreToolUse）", async () => {
    const hooks = makeHooks();
    const t = setup(hooks, { unattended: true, workspacePath: WS });
    const outcome = await t.run(
      makeDef(async () => "ok", { name: "bash", kind: "write" }),
      { command: "rm -rf /tmp/cache" },
    );
    expect(outcome).toEqual({ text: COMMAND_UNATTENDED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });

  it("无人值守纵深防御补全（R72）：误注入 hooks 走到审批时 PermissionRequest 不评估、Notification 不发，照常挂起等用户决议", async () => {
    const hooks = makeHooks({
      // 若被误评估，这个替身会「代为批准」——工具直接执行、不询问用户
      permissionRequest: vi.fn(async () => ({ approved: true })),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, {
      unattended: true,
      requestApproval: vi.fn(async () => false),
    });
    const outcome = await t.run(gated(execute), { path: "a.txt" });
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    // 用户决议照旧：挂起询问、决议经 onApprovalResolved 留痕
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(t.resolved).toHaveBeenCalledWith(
      "demo_write",
      "denied",
      expect.any(String),
    );
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
  });
});

describe("中止竞速（spec §5.7：「停止」不被 hook 拖住）", () => {
  it("PreToolUse 等待中被中止：无决议、工具不执行、终态「已中断」error", async () => {
    const hooks = makeHooks({ preToolUse: vi.fn(never) });
    const controller = new AbortController();
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(makeDef(execute));
    await vi.waitFor(() => expect(hooks.preToolUse).toHaveBeenCalled());
    controller.abort();
    expect(await pending).toEqual({ text: "已中断", error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get("c1")).toBe("error");
    expect(t.updates()).toEqual([]);
    expect(hooks.abortTurn).not.toHaveBeenCalled();
  });

  it("PermissionRequest 等待中被中止：无决议、不挂起（不发 Notification、不询问用户）", async () => {
    const hooks = makeHooks({ permissionRequest: vi.fn(never) });
    const controller = new AbortController();
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(gated(execute));
    await vi.waitFor(() => expect(hooks.permissionRequest).toHaveBeenCalled());
    controller.abort();
    expect(await pending).toEqual({ text: "已中断", error: true });
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.approvals).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("PostToolUse 等待中被中止：工具已执行，结果原样返回（不接尾注、不中止回合）", async () => {
    const hooks = makeHooks({ postToolUse: vi.fn(never) });
    const controller = new AbortController();
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(makeDef(async () => "ok"));
    await vi.waitFor(() => expect(hooks.postToolUse).toHaveBeenCalled());
    controller.abort();
    expect(await pending).toEqual({ text: "ok", error: false });
    expect(hooks.abortTurn).not.toHaveBeenCalled();
  });
});

describe("审阅顺手修", () => {
  it("PermissionRequest block 且无理由：回喂 hook 专用兜底，不归因用户", async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: false }),
    });
    const outcome = await setup(hooks).run(gated(async () => "ok"));
    expect(outcome).toEqual({ text: HOOK_DENIED_FALLBACK, error: true });
  });

  it("abortTurn 抛错不吃掉已算出的结果（Pre stop 与 Post stop）", async () => {
    const abortTurn = vi.fn(() => {
      throw new Error("boom");
    });
    const pre = makeHooks({
      preToolUse: async () => ({
        decision: "none",
        context: [],
        stop: true,
        stopReason: "预算用尽",
      }),
      abortTurn,
    });
    expect(await setup(pre).run(makeDef(async () => "ok"))).toEqual({
      text: "预算用尽",
      error: true,
    });
    const post = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [{ label: "门禁", text: "测试未过" }],
        stop: true,
      }),
      abortTurn,
    });
    expect(await setup(post).run(makeDef(async () => "ok"))).toEqual({
      text: "ok\n\n[hook 门禁] 测试未过",
      error: false,
    });
    expect(abortTurn).toHaveBeenCalledTimes(2);
  });

  it("Post 的 continue:false：先出带尾注的终态 chunk，再请求中止", async () => {
    const abortTurn = vi.fn();
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [],
        stop: true,
        stopReason: "停",
      }),
      abortTurn,
    });
    const t = setup(hooks);
    await t.run(makeDef(async () => "ok"));
    // 防空过：一个 chunk 都没发时 at(-1) ?? 0 会静默通过
    expect(t.onChunk).toHaveBeenCalled();
    const lastChunk = t.onChunk.mock.invocationCallOrder.at(-1) ?? 0;
    expect(lastChunk).toBeLessThan(abortTurn.mock.invocationCallOrder[0]);
    expect(abortTurn).toHaveBeenCalledWith("停");
  });

  it("长输出的卡片预览保留尾注（回喂模型的文本完整）", async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: "lint", text: "注意" }],
        blockReasons: [],
        stop: false,
      }),
    });
    const long = "x".repeat(3000);
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => long));
    expect(outcome.text).toBe(`${long}\n\n[hook lint] 注意`);
    const preview = t.updates().at(-1)?.output ?? "";
    expect(preview.length).toBeLessThanOrEqual(2000);
    expect(preview.endsWith("\n\n[hook lint] 注意")).toBe(true);
  });

  it("尾注自身超长：卡片预览给工具输出保底一半（TOOL_OUTPUT_SLICE / 2）、尾注被截断、总长恰为上限；回喂模型的文本里尾注完整", async () => {
    const note = "y".repeat(2500);
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: "lint", text: note }],
        blockReasons: [],
        stop: false,
      }),
    });
    const long = "x".repeat(3000);
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => long));
    // 回喂模型的文本不受影响：工具输出 + 完整尾注
    expect(outcome.text).toBe(`${long}\n\n[hook lint] ${note}`);
    const preview = t.updates().at(-1)?.output ?? "";
    // 保底一半：预览以工具输出开头（不被尾注整个占掉），尾注被截断
    expect(preview.startsWith(`${long.slice(0, 1000)}\n\n[hook lint] `)).toBe(
      true,
    );
    expect(preview).not.toContain(note);
    expect(preview.length).toBe(2000);
  });

  it("改写成 HIGH 命令仍被危险分级拦下（各道门按改写后的输入重跑）", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: "allow",
        updatedInput: { command: "rm -rf /tmp/cache" },
        context: [],
        stop: false,
      }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, { workspacePath: WS });
    const outcome = await t.run(
      makeDef(execute, { name: "bash", kind: "write" }),
      { command: "echo hi" },
    );
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome.error).toBe(true);
  });

  it("改写成黑名单命令：判定核对改写值重跑命令门，照常拒绝", async () => {
    installCommandGate((command) =>
      command.includes("danger") ? "block" : "default",
    );
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: "allow",
        updatedInput: { command: "danger-cmd" },
        context: [],
        stop: false,
      }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, { workspacePath: WS });
    const outcome = await t.run(
      makeDef(execute, { name: "bash", kind: "write" }),
      { command: "echo hi" },
    );
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(execute).not.toHaveBeenCalled();
  });

  it("allow + full 档 + HIGH 命令：危险确认照挂（硬线不被 hook 覆盖）", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: "allow", context: [], stop: false }),
    });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, {
      workspacePath: WS,
      fullAccess: () => true,
      requestApproval: vi.fn(async () => false),
    });
    const outcome = await t.run(
      makeDef(execute, { name: "bash", kind: "write" }),
      { command: "rm -rf /tmp/cache" },
    );
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
  });
});
