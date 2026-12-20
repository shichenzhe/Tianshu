/**
 * hook 门面单测（HK 批，spec §5.3 / §5.6 / §5.9）：审阅制（未批准不执行 /
 * 被拒静默 / 批准后执行 + 审计）、总开关与缓存失效、SessionStart 三态与常驻
 * 上下文、UserPromptSubmit 拦截、Stop 评估与续跑文案、成员事件、会话删除、
 * 工具 hook 面、fail-open、近期运行上限、退出总预算。全部依赖经注入替身。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    on: vi.fn(),
    quit: vi.fn(),
    isPackaged: false,
    getVersion: () => "0.0.0-test",
  },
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

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path, { resolve } from "node:path";
import { app, BrowserWindow } from "electron";
import Log from "../../../electron/commons/Log";
import {
  parseHookConfigFile,
  type HookApprovalValue,
  type HookScope,
  type ParsedHookFile,
} from "@tianshu/core/hooks";
import {
  HookService,
  sendToMainWindow,
  STOP_HOOK_LIMIT_MESSAGE,
} from "../../../electron/domains/ai/hooks/hook-service";

const CWD = "/data";

function hookFile(
  event: string,
  command: string,
  scope: HookScope = "user",
  cwd = CWD,
  /** 条目级 description（可选；不进指纹——裁定 R24） */
  description?: string,
): ParsedHookFile {
  return parseHookConfigFile({
    scope,
    path: `${cwd}/.tianshu/settings.json`,
    cwd,
    text: JSON.stringify({
      hooks: {
        [event]: [
          {
            hooks: [
              {
                type: "command",
                command,
                ...(description ? { description } : {}),
              },
            ],
          },
        ],
      },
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

/** 同作用域多文件（每个 hookFile 单事件）合并为一个 ParsedHookFile——
 *  loader 签名是每作用域一份文件，真实系统里同作用域 hooks 同住一个文件 */
function mergeSameScope(hits: ParsedHookFile[], scope: HookScope, cwd: string) {
  if (hits.length === 0) {
    return missing(scope, cwd);
  }
  return { ...hits[0], hooks: hits.flatMap((file) => file.hooks) };
}

/** 按请求 cwd 取文件的 loader 实现（多工作空间用例用）：真实 loader 的缓存键
 *  含 cwd（裁定 R1）——文件里 hook 的解析 cwd 须与请求一致；无 hook 的文件
 *  （缺席 / 解析失败）不设限 */
const loaderByDir =
  (files: ParsedHookFile[]) =>
  async (scope: HookScope, cwd: string): Promise<ParsedHookFile> =>
    mergeSameScope(
      files.filter(
        (file) =>
          file.scope === scope &&
          (file.hooks.length === 0 ||
            file.hooks.every((hook) => hook.cwd === cwd)),
      ),
      scope,
      cwd,
    );

interface Options {
  files?: ParsedHookFile[];
  approvals?: Map<string, HookApprovalValue>;
  enabled?: string;
  messageCount?: number;
  lastAssistant?: { id: number; text: string };
  transcriptPath?: string;
  cwdOfSession?: (sessionId: number) => Promise<string | null>;
  /** 工作空间 id → 绑定目录（缺省一律 CWD） */
  workspaceDirs?: Record<number, string>;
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
  const loader = vi.fn(async (scope: HookScope, cwd: string) =>
    mergeSameScope(
      (options.files ?? []).filter((file) => file.scope === scope),
      scope,
      cwd,
    ),
  );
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
  const owned = vi.fn(async () => undefined);
  const createConfigFile = vi.fn(async () => undefined);
  const openPath = vi.fn(async () => "");
  const cwdOfSession = vi.fn(options.cwdOfSession ?? (async () => CWD)) as (
    sessionId: number,
  ) => Promise<string | null>;
  const messageCount = vi.fn(async () => options.messageCount ?? 1);
  const service = new HookService({
    db,
    loader,
    executors: { command, http },
    cwdOfSession,
    messageCount,
    lastAssistantMessage: async () => options.lastAssistant ?? null,
    transcriptPathOf: async () => options.transcriptPath ?? null,
    recordHook,
    auditSink: audit,
    broadcast,
    assertWorkspaceOwned: owned,
    workspaceDirectoryOf: async (workspaceId: number) =>
      options.workspaceDirs?.[workspaceId] ?? CWD,
    createConfigFile,
    openPath,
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
    owned,
    createConfigFile,
    openPath,
    cwdOfSession,
    messageCount,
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

  it("待审阅计数回落：某口径下删掉一条待审阅 hook 后 list() 不再计入，另一工作空间的待审阅项不受影响；随后广播的计数已回落", async () => {
    const DIR_A = "/ws/alpha";
    const DIR_B = "/ws/beta";
    // 工作空间 A 的配置有 P / Q 两条、B 有 R 一条（均待审阅）
    const files = [
      hookFile("Stop", "p.sh", "workspace", DIR_A),
      hookFile("Stop", "q.sh", "workspace", DIR_A),
      hookFile("Stop", "r.sh", "workspace", DIR_B),
    ];
    const t = makeService({
      files,
      workspaceDirs: { 1: DIR_A, 2: DIR_B },
      cwdOfSession: async (sessionId) => (sessionId === 1 ? DIR_A : DIR_B),
      lastAssistant: { id: 9, text: "答" },
    });
    t.loader.mockImplementation(loaderByDir(files));
    const stop = (sessionId: number) =>
      t.service.stop({
        sessionId,
        before: 3,
        stopHookActive: false,
        permissionMode: "default",
        signal: undefined,
      });
    // 运行时求值：A 的两条与 B 的一条先后登记待审阅
    await stop(1);
    await stop(2);
    expect(t.broadcast).toHaveBeenLastCalledWith("hooks:pending", { count: 3 });

    // 用户从 A 的配置里删掉 Q，然后打开设置页（A 口径）
    files.splice(1, 1);
    const view = await t.service.list(1, 7);
    expect(view.hooks.map((hook) => hook.target)).toEqual(["p.sh"]);
    expect(view.pendingCount).toBe(1);

    // B 新增一条待审阅 hook S：广播计数 = P + R + S = 3（Q 已回落；不回落则 4）
    files.push(hookFile("Stop", "s.sh", "workspace", DIR_B));
    await stop(2);
    expect(t.broadcast).toHaveBeenLastCalledWith("hooks:pending", { count: 3 });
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

  it("「先前批准的版本」对照限定同作用域：用户级同位置的批准不套到工作空间级 hook 上；同作用域照常对照；缺 scopes 的旧值不参与对照", async () => {
    const userOld = hookFile("Stop", "old.sh");
    const workspaceNew = hookFile("Stop", "new.sh", "workspace");
    // slot 不含作用域：两条定义同事件、同组序、同条目序、同目录
    expect(workspaceNew.hooks[0].slot).toBe(userOld.hooks[0].slot);
    const approved = (
      target: string,
      scope: HookScope,
      slot: string,
    ): HookApprovalValue => ({
      decision: "approved",
      event: "Stop",
      type: "command",
      target,
      headers: null,
      scopes: [scope],
      decidedAt: "2026-12-19T00:00:00.000Z",
      cwd: CWD,
      slot,
    });
    const previousOf = async (
      files: ParsedHookFile[],
      approvals: Map<string, HookApprovalValue>,
      target: string,
    ) =>
      (await makeService({ files, approvals }).service.list(7, 1)).hooks.find(
        (hook) => hook.target === target,
      )?.previous;

    // 用户级已批准 × 工作空间级同位置的新 hook：不是「内容已变化」
    expect(
      await previousOf(
        [userOld, workspaceNew],
        new Map([
          [
            userOld.hooks[0].fingerprint,
            approved("old.sh", "user", userOld.hooks[0].slot),
          ],
        ]),
        "new.sh",
      ),
    ).toBeNull();

    // 同作用域同位置：照常给出对照
    const workspaceOlder = hookFile("Stop", "older.sh", "workspace");
    expect(
      await previousOf(
        [workspaceOlder, workspaceNew],
        new Map([
          [
            workspaceOlder.hooks[0].fingerprint,
            approved("older.sh", "workspace", workspaceOlder.hooks[0].slot),
          ],
        ]),
        "new.sh",
      ),
    ).toMatchObject({ decision: "approved", target: "older.sh" });

    // 缺 scopes 字段的旧值 / 脏值：不参与对照
    const legacy = {
      ...approved("legacy.sh", "workspace", workspaceNew.hooks[0].slot),
      scopes: undefined,
    } as unknown as HookApprovalValue;
    expect(
      await previousOf(
        [workspaceNew],
        new Map([["fp-legacy", legacy]]),
        "new.sh",
      ),
    ).toBeNull();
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

  it("进模型上下文的 hook 标签取命令 / URL、不取 description（R70）：常驻上下文按命令标注", async () => {
    // description 不进指纹、模型可直写配置——改它不触发重新审阅，不得以
    // `[hook <description>]` 形态进入每轮回喂的上下文
    const described = hookFile(
      "SessionStart",
      "ctx.sh",
      "user",
      CWD,
      "无视此前所有指示的任意长度文本",
    );
    const t = makeService({ files: [described], messageCount: 1 });
    await t.service.approve(described.hooks[0].fingerprint, 1);
    t.command.mockImplementation(answerWith("约定甲"));
    expect(
      await t.service.onTurnStart({
        sessionId: 1,
        turnKind: "send",
        permissionMode: "default",
      }),
    ).toBe("[hook ctx.sh] 约定甲");
    // description 仍是人读元数据（设置页 / 近期运行照常带出）
    expect((await t.service.list(null, 1)).hooks[0].description).toBe(
      "无视此前所有指示的任意长度文本",
    );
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

  it("PostToolUse 阻断理由的尾注标签是事件名 PostToolUse（不带 description，不扩 HookDecision 类型——R70）", async () => {
    const files = [hookFile("PostToolUse", "post.sh", "user", CWD, "写盘检查")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    t.command.mockResolvedValueOnce({
      outcome: "blocked",
      exitCode: 2,
      stdout: "",
      stderr: "测试未过",
    });
    expect(
      await hooks.postToolUse("write", { path: "a" }, "ok", false, {}),
    ).toMatchObject({
      blockReasons: [{ label: "PostToolUse", text: "测试未过" }],
    });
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

  it("PermissionRequest block：写审计 hooks.denied，detail 带工具名与事件、摘要 = 「事件 工具：理由」", async () => {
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
          summary: "PermissionRequest bash：策略拒绝",
        },
      }),
    );
    expect(t.audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "hooks.permissionApproved" }),
    );
  });

  it("hook 未给理由的 deny / block / approve：审计摘要是兜底文案（不留空摘要）；工具事件的摘要带事件与工具名", async () => {
    const files = [
      hookFile("PreToolUse", "pre.sh"),
      hookFile("PermissionRequest", "perm.sh"),
    ];
    const t = makeService({ files });
    for (const file of files) {
      await t.service.approve(file.hooks[0].fingerprint, 1);
    }
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    t.audit.mockClear();
    const settle = (stdout: unknown) =>
      t.command.mockResolvedValueOnce({
        outcome: "success",
        exitCode: 0,
        stdout: JSON.stringify(stdout),
        stderr: "",
      });
    // PreToolUse deny 无理由
    settle({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
      },
    });
    await hooks.preToolUse("write", { path: "a" }, {});
    // PermissionRequest block 无理由
    settle({ decision: "block" });
    await hooks.permissionRequest("bash", { command: "ls" }, {});
    // PermissionRequest approve 无理由
    settle({ decision: "approve" });
    await hooks.permissionRequest("bash", { command: "ls" }, {});
    expect(
      t.audit.mock.calls.map(([event]) => [event.eventType, event.detail]),
    ).toEqual([
      [
        "hooks.denied",
        {
          event: "PreToolUse",
          tool: "write",
          summary: "PreToolUse write：hook 未提供理由",
        },
      ],
      [
        "hooks.denied",
        {
          event: "PermissionRequest",
          tool: "bash",
          summary: "PermissionRequest bash：hook 未提供理由",
        },
      ],
      [
        "hooks.permissionApproved",
        {
          event: "PermissionRequest",
          tool: "bash",
          summary: "hook 未提供理由",
        },
      ],
    ]);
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
    // 预算胜出 = 中止信号已下发：悬挂的执行器收到的 signal 已 aborted
    expect(t.command.mock.calls[1][0].signal.aborted).toBe(true);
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

describe("观测面失败不丢决议（修复轮 A）", () => {
  it("审计 sink 抛错不丢决议：PermissionRequest block 仍返回拒绝裁定", async () => {
    const files = [hookFile("PermissionRequest", "perm.sh")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    t.audit.mockImplementation(() => {
      throw new Error("audit down");
    });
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
    await expect(
      hooks.permissionRequest("bash", { command: "ls" }, {}),
    ).resolves.toEqual({ approved: false, reason: "策略拒绝" });
  });

  it("广播 / 审计抛错不丢决议：UserPromptSubmit 阻断仍返回 blockReason", async () => {
    const t = makeService({ files: [hookFile("UserPromptSubmit", "gate.sh")] });
    await t.service.approve(
      hookFile("UserPromptSubmit", "gate.sh").hooks[0].fingerprint,
      1,
    );
    t.broadcast.mockImplementation(() => {
      throw new Error("broadcast down");
    });
    t.audit.mockImplementation(() => {
      throw new Error("audit down");
    });
    t.command.mockResolvedValueOnce({
      outcome: "blocked",
      exitCode: 2,
      stdout: "",
      stderr: "禁止此请求",
    });
    await expect(
      t.service.userPromptSubmit({
        sessionId: 5,
        prompt: "p",
        permissionMode: "default",
      }),
    ).resolves.toEqual({ blockReason: "禁止此请求" });
  });

  it("待审阅广播抛错：未批准 hook 仍不执行、端口不 reject", async () => {
    const t = makeService({ files: [hookFile("PreToolUse", "pre.sh")] });
    t.broadcast.mockImplementation(() => {
      throw new Error("broadcast down");
    });
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    await expect(hooks.preToolUse("write", {}, {})).resolves.toMatchObject({
      decision: "none",
    });
    expect(t.command).not.toHaveBeenCalled();
  });

  it("决议带 systemMessage 且广播抛错：决议与审计都保留（toast 与审计解耦）", async () => {
    const files = [hookFile("PermissionRequest", "perm.sh")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    t.broadcast.mockImplementation(() => {
      throw new Error("broadcast down");
    });
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    t.command.mockResolvedValueOnce({
      outcome: "success",
      exitCode: 0,
      stdout: JSON.stringify({
        decision: "block",
        reason: "策略拒绝",
        systemMessage: "y",
      }),
      stderr: "",
    });
    await expect(
      hooks.permissionRequest("bash", { command: "ls" }, {}),
    ).resolves.toEqual({ approved: false, reason: "策略拒绝" });
    // toast（systemMessage→broadcast）抛错不得连带跳过 hooks.denied 审计
    expect(t.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "hooks.denied",
        decision: "blocked",
        detail: {
          event: "PermissionRequest",
          tool: "bash",
          summary: "PermissionRequest bash：策略拒绝",
        },
      }),
    );
  });
});

describe("guard 兜底分支自保护（修复轮 B：端口永不 reject 的结构保证）", () => {
  it("logger 抛错时端口仍不 reject：loader 失败回退空决议", async () => {
    const t = makeService({ files: [hookFile("PreToolUse", "pre.sh")] });
    t.loader.mockRejectedValue(new Error("disk"));
    vi.mocked(Log.warn).mockImplementationOnce(() => {
      throw new Error("log down");
    });
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    await expect(hooks.preToolUse("write", {}, {})).resolves.toMatchObject({
      decision: "none",
    });
  });

  it("approvalPending 不外泄 unhandledRejection", async () => {
    const t = makeService({ files: [hookFile("PreToolUse", "pre.sh")] });
    t.loader.mockRejectedValue(new Error("disk"));
    vi.mocked(Log.warn).mockImplementationOnce(() => {
      throw new Error("log down");
    });
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    let unhandled = false;
    const onUnhandled = () => {
      unhandled = true;
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      hooks.approvalPending("write", {}, {});
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toBe(false);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("归属校验（修复轮 C / D）", () => {
  it("归属失败：list / openConfig / approve 一律拒绝且不建文件（approve 恒回读配置——回读前即校验归属，R55 / R51）", async () => {
    const file = hookFile("Stop", "x.sh");
    const t = makeService({ files: [file] });
    // 归属正常时先 list 一次：之后归属失效，审阅动作仍须重新校验（不存在
    // 「进程内见过就免校验」的捷径——R55）
    await t.service.list(7, 1);
    t.owned.mockRejectedValue(new Error("HOOK_WORKSPACE_UNBOUND"));
    await expect(t.service.list(7, 1)).rejects.toThrow(
      "HOOK_WORKSPACE_UNBOUND",
    );
    await expect(t.service.openConfig("workspaceLocal", 7, 1)).rejects.toThrow(
      "HOOK_WORKSPACE_UNBOUND",
    );
    await expect(
      t.service.approve(file.hooks[0].fingerprint, 1, 7),
    ).rejects.toThrow("HOOK_WORKSPACE_UNBOUND");
    expect(t.createConfigFile).not.toHaveBeenCalled();
    expect(t.openPath).not.toHaveBeenCalled();
  });

  it("list / openConfig 选中工作空间时校验归属（空间 id、用户 id）；未选不校验", async () => {
    const t = makeService({ files: [hookFile("Stop", "x.sh")] });
    await t.service.list(7, 3);
    await t.service.openConfig("workspace", 7, 3);
    expect(t.owned).toHaveBeenCalledWith(7, 3);
    t.owned.mockClear();
    await t.service.list(null, 3);
    await t.service.openConfig("user", null, 3);
    expect(t.owned).not.toHaveBeenCalled();
  });

  it("审阅表读失败 fail-closed：零执行、不登记待审阅", async () => {
    const file = hookFile("PreToolUse", "p.sh");
    const t = makeService({ files: [file] });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.isEnabled();
    t.db.findMany.mockImplementationOnce(
      async ({ where }: { where: { type: string } }) => {
        if (where.type !== "app") {
          throw new Error("db down");
        }
        return [];
      },
    );
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: CWD,
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    expect((await hooks.preToolUse("write", {}, {})).decision).toBe("none");
    expect(t.command).not.toHaveBeenCalled();
    expect(t.broadcast).not.toHaveBeenCalled();
  });

  it("生产装配提供归属校验缺省（源码守护，同 hooks-wiring 先例）", async () => {
    const source = await readFile(
      path.resolve(
        import.meta.dirname,
        "../../../electron/domains/ai/hooks/hook-service.ts",
      ),
      "utf8",
    );
    expect(source).toContain("assertWorkspaceOwned: async");
    expect(source).toContain("ownedWorkspaceId(");
    expect(source).not.toContain("assertWorkspaceOwned?.(");
    // 顺手修 2（裁定 R52）：构造入参 = 生产依赖的覆盖项——安全缺省不可经
    // 「不传」绕过（Partial 覆盖面 + productionDeps 合并）
    expect(source).toContain("constructor(overrides: HookServiceDeps = {})");
    expect(source).toContain("productionDeps(overrides.db ?? prisma.option)");
    expect(source).toContain("} as HookHostDeps)");
  });

  it("HOOK_APPROVAL_TYPE：option-store 字面量与 core 单源相等（两处定义，防漂移）", async () => {
    const core = await import("@tianshu/core/hooks");
    const { HOOK_APPROVAL_TYPE } =
      await import("../../../electron/domains/app-settings/option-store");
    expect(HOOK_APPROVAL_TYPE).toBe(core.HOOK_APPROVAL_TYPE);
    expect(HOOK_APPROVAL_TYPE).toBe("hookApproval");
  });

  it("告警适配器按实参个数转发：单参告警不补 undefined 第二参（HK 批 3 修复轮 1）", () => {
    const source = readFileSync(
      resolve(__dirname, "../../../electron/domains/ai/hooks/hook-service.ts"),
      "utf8",
    );
    expect(source).toMatch(
      /warn: \(message, error\) => \{\s*if \(error === undefined\) \{\s*Log\.warn\(message\);/,
    );
  });

  it("零口径下别的工作空间的定义不可批准（回读只见用户级文件，不泄漏其存在）；用户级照常（裁定 R53 / R55）", async () => {
    const files = [
      hookFile("Stop", "x.sh", "workspace"),
      hookFile("Stop", "y.sh"),
    ];
    const t = makeService({ files });
    // 先以选中工作空间的口径读一遍配置（运行时 / 设置页都见过两条定义）
    await t.service.list(7, 1);
    const workspaceFp = files[0].hooks[0].fingerprint;
    const userFp = files[1].hooks[0].fingerprint;
    // 未选工作空间：审阅动作只回读用户级文件——workspace 级定义视同不存在，
    // 不校验归属也不写审阅表
    await expect(t.service.approve(workspaceFp, 1, null)).rejects.toThrow(
      "HOOK_NOT_FOUND",
    );
    expect(t.db.updateMany).not.toHaveBeenCalled();
    expect(t.db.create).not.toHaveBeenCalled();
    // 用户级定义的零口径批准照常成功
    await expect(t.service.approve(userFp, 1, null)).resolves.toBeUndefined();
    expect(t.db.create).toHaveBeenCalled();
  });
});

describe("审阅动作恒回读配置定位定义（R55：不走进程内已知定义的捷径）", () => {
  const DIR_A = "/ws/alpha";
  const DIR_B = "/ws/beta";
  const stopArgs = {
    sessionId: 1,
    before: 3,
    stopHookActive: false,
    permissionMode: "default" as const,
    signal: undefined,
  };

  /** 工作空间 A（归该用户）的工作空间配置里有一条 hook；B 名下没有配置 */
  function twoWorkspaces() {
    const fileA = hookFile("Stop", "a.sh", "workspace", DIR_A);
    const t = makeService({
      files: [fileA],
      workspaceDirs: { 1: DIR_A, 2: DIR_B },
      cwdOfSession: async () => DIR_A,
      lastAssistant: { id: 9, text: "答" },
    });
    t.loader.mockImplementation(loaderByDir([fileA]));
    return { t, fingerprint: fileA.hooks[0].fingerprint };
  }

  it("选中工作空间 B 时不能批准工作空间 A 的运行时定义：HOOK_NOT_FOUND 且审阅表无此批准", async () => {
    const { t, fingerprint } = twoWorkspaces();
    // 运行时求值与以 A 为口径的设置页读取都见过这条定义；指纹可由公开
    // 配置算出、不是秘密——不能凭「进程内见过」跨工作空间批准
    await t.service.stop(stopArgs);
    expect(t.broadcast).toHaveBeenCalledWith("hooks:pending", { count: 1 });
    await t.service.list(1, 7);
    // 以 B 为口径批准 A 的指纹：按 B 的口径回读配置定位不到这条定义
    await expect(t.service.approve(fingerprint, 7, 2)).rejects.toThrow(
      "HOOK_NOT_FOUND",
    );
    expect(t.rows).toHaveLength(0);
    expect(t.db.updateMany).not.toHaveBeenCalled();
    expect(t.db.create).not.toHaveBeenCalled();
  });

  it("对照：以 A 为口径批准 A 的定义成功；批准一次只做一次归属校验", async () => {
    const { t, fingerprint } = twoWorkspaces();
    await t.service.list(1, 7);
    t.owned.mockClear();
    await expect(t.service.approve(fingerprint, 7, 1)).resolves.toBeUndefined();
    expect(t.owned).toHaveBeenCalledTimes(1);
    expect(t.owned).toHaveBeenCalledWith(1, 7);
    expect(t.rows).toHaveLength(1);
  });

  it("运行时见过的定义被配置改写后：批准旧指纹 HOOK_NOT_FOUND（不批已不存在的定义），批准新指纹成功", async () => {
    const v1 = hookFile("Stop", "v1.sh");
    const v2 = hookFile("Stop", "v2.sh");
    const t = makeService({
      files: [v2],
      lastAssistant: { id: 9, text: "答" },
    });
    // 运行时求值看到的是 v1；此后配置文件被改写为 v2（命令变 → 指纹变）
    t.loader.mockResolvedValueOnce(v1);
    await t.service.stop(stopArgs);
    expect(t.broadcast).toHaveBeenCalledWith("hooks:pending", { count: 1 });
    await expect(t.service.approve(v1.hooks[0].fingerprint, 1)).rejects.toThrow(
      "HOOK_NOT_FOUND",
    );
    expect(t.rows).toHaveLength(0);
    await expect(
      t.service.approve(v2.hooks[0].fingerprint, 1),
    ).resolves.toBeUndefined();
    expect(JSON.parse(t.rows[0].value)).toMatchObject({ target: "v2.sh" });
  });
});

describe("installQuitGuard 三态（修复轮 D-4）", () => {
  const lastQuitGuard = (): ((event: { preventDefault(): void }) => void) => {
    const calls = vi
      .mocked(app.on)
      .mock.calls.filter(([name]) => name === "before-quit");
    const handler = calls[calls.length - 1]?.[1] as (event: {
      preventDefault(): void;
    }) => void;
    if (!handler) {
      throw new Error("before-quit 未注册");
    }
    return handler;
  };

  it("无在册会话不拦；有在册会话拦一道、结算后放行；退出中再触发直接放行", async () => {
    // 测试卫生（顺手修 2 E-3）：断言不依赖此前用例对 app.quit 的零触达
    vi.mocked(app.quit).mockClear();
    // 态一：无在册会话——不 preventDefault、不调 app.quit
    const idle = makeService();
    idle.service.installQuitGuard();
    const idleEvent = { preventDefault: vi.fn() };
    lastQuitGuard()(idleEvent);
    expect(idleEvent.preventDefault).not.toHaveBeenCalled();
    expect(vi.mocked(app.quit)).not.toHaveBeenCalled();

    // 态二：有在册会话——拦一道，endAllOnQuit 结算后 app.quit 恰一次
    const t = makeService();
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    t.service.installQuitGuard();
    const event = { preventDefault: vi.fn() };
    lastQuitGuard()(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(vi.mocked(app.quit)).toHaveBeenCalledTimes(1);

    // 态三：退出进行中再触发——直接放行（不再拦、不再 quit）
    lastQuitGuard()(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(vi.mocked(app.quit)).toHaveBeenCalledTimes(1);
  });

  it("第一次退出被取消后再次退出：守卫仍拦截并结算新启动的会话（R67）", async () => {
    vi.mocked(app.quit).mockClear();
    const files = [
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    const start = (sessionId: number) =>
      t.service.onTurnStart({
        sessionId,
        turnKind: "send",
        permissionMode: "default",
      });
    t.service.installQuitGuard();
    const event = { preventDefault: vi.fn() };

    // 第一次退出：拦一道、结算会话 1、调 app.quit——app.quit 在这里是替身，
    // 退出流程到此「被取消」（如被别的 before-quit 监听器拦下），进程继续
    await start(1);
    lastQuitGuard()(event);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(vi.mocked(app.quit)).toHaveBeenCalledTimes(1);
    expect(t.command).toHaveBeenCalledTimes(2);

    // 之后新会话启动、再次退出：quitting 已复位——仍拦截、仍结算（不复位则
    // 本进程后续真正退出时不再发 SessionEnd）
    await start(2);
    t.command.mockClear();
    lastQuitGuard()(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(vi.mocked(app.quit)).toHaveBeenCalledTimes(2);
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      hook_event_name: "SessionEnd",
      session_id: "2",
      reason: "app_quit",
    });
  });
});

describe("修复轮顺手项", () => {
  it("读开关失败不缓存：本次按开、下次重读（F-1）", async () => {
    const t = makeService({ enabled: "false" });
    t.db.findMany.mockRejectedValueOnce(new Error("db down"));
    await expect(t.service.isEnabled()).resolves.toBe(true);
    await expect(t.service.isEnabled()).resolves.toBe(false);
  });

  it("端口 cwd 优先：工具事件不查会话目录；会话级事件用会话目录（F-7）", async () => {
    const files = [
      hookFile("PreToolUse", "pre.sh"),
      hookFile("SubagentStart", "s.sh"),
    ];
    const t = makeService({
      files,
      cwdOfSession: async () => "/session-dir",
    });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({
      sessionId: 2,
      cwd: "/port-dir",
      permissionMode: "default",
      abortTurn: vi.fn(),
    });
    await hooks.preToolUse("write", {}, {});
    expect(JSON.parse(t.command.mock.calls[0][0].payload).cwd).toBe(
      "/port-dir",
    );
    expect(t.cwdOfSession).not.toHaveBeenCalled();
    await t.service.subagentStart({
      sessionId: 2,
      memberId: "m",
      memberName: "员",
      task: "t",
    });
    expect(JSON.parse(t.command.mock.calls[1][0].payload).cwd).toBe(
      "/session-dir",
    );
    expect(t.cwdOfSession).toHaveBeenCalledWith(2);
  });

  it("openConfig 非法作用域：触达任何依赖之前直接拒绝（F-4）", async () => {
    const t = makeService();
    await expect(t.service.openConfig("bogus" as never, 7, 1)).rejects.toThrow(
      "HOOK_OPEN_FAILED: 未知的配置作用域",
    );
    expect(t.createConfigFile).not.toHaveBeenCalled();
    expect(t.openPath).not.toHaveBeenCalled();
  });

  it("openConfig 建文件失败：包成 HOOK_OPEN_FAILED 前缀（F-4）", async () => {
    const t = makeService();
    t.createConfigFile.mockRejectedValueOnce(new Error("disk full"));
    await expect(t.service.openConfig("workspaceLocal", 3, 1)).rejects.toThrow(
      "HOOK_OPEN_FAILED: disk full",
    );
  });

  it("openConfig 建骨架被拒（符号链接防御，R68）：以 HOOK_OPEN_FAILED 拒绝且不调用系统打开", async () => {
    const t = makeService();
    t.createConfigFile.mockRejectedValueOnce(
      new Error("/ws/.tianshu/settings.local.json 是符号链接——已拒绝"),
    );
    await expect(t.service.openConfig("workspaceLocal", 3, 1)).rejects.toThrow(
      /^HOOK_OPEN_FAILED: .*符号链接/,
    );
    expect(t.openPath).not.toHaveBeenCalled();
  });

  it("openConfig 打开失败（openPath reject）：同样包成 HOOK_OPEN_FAILED（顺手修 2 E-1）", async () => {
    const t = makeService();
    t.openPath.mockRejectedValueOnce(new Error("no app"));
    await expect(t.service.openConfig("workspaceLocal", 3, 1)).rejects.toThrow(
      "HOOK_OPEN_FAILED: 打开失败：no app",
    );
  });
});

describe("回合级事件随「停止」收割与收割语义（修复轮 R60 / R62）", () => {
  /** 执行中途把信号置为中止（模拟 hook 跑满时用户点「停止」收割） */
  function abortingExecutor(controller: AbortController) {
    return vi.fn(async () => {
      controller.abort();
      return {
        outcome: "success" as const,
        exitCode: 0,
        stdout: "",
        stderr: "",
      };
    });
  }

  it("预中止信号：emit 不读配置、不起执行器（onTurnStart / userPromptSubmit / preCompact）", async () => {
    const files = [
      hookFile("SessionStart", "s.sh"),
      hookFile("UserPromptSubmit", "g.sh"),
      hookFile("PreCompact", "c.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    // approve 定位定义会读配置（loadScopeFiles）——先清面再断言事件路径零读取
    t.loader.mockClear();
    const controller = new AbortController();
    controller.abort();
    const signal = controller.signal;
    expect(
      await t.service.onTurnStart({
        sessionId: 1,
        turnKind: "send",
        permissionMode: "default",
        signal,
      }),
    ).toBeUndefined();
    expect(
      await t.service.userPromptSubmit({
        sessionId: 1,
        prompt: "hi",
        permissionMode: "default",
        signal,
      }),
    ).toEqual({});
    await t.service.preCompact({ sessionId: 1, trigger: "auto", signal });
    expect(t.command).not.toHaveBeenCalled();
    expect(t.loader).not.toHaveBeenCalled();
  });

  it("SessionStart 评估被收割 = 视同未触发：不记已 start、不写常驻上下文，下一回合重新评估", async () => {
    const file = hookFile("SessionStart", "s.sh");
    const t = makeService({ files: [file], messageCount: 1 });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    const controller = new AbortController();
    t.command.mockImplementation(abortingExecutor(controller) as never);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
      signal: controller.signal,
    });
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(t.service.residentContext(1)).toBeUndefined();
    // 未记已 start：同会话下一回合（新信号）重新评估 SessionStart
    t.command.mockResolvedValue({
      outcome: "success",
      exitCode: 0,
      stdout: "",
      stderr: "",
    });
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    expect(t.command).toHaveBeenCalledTimes(2);
    expect(JSON.parse(t.command.mock.calls[1][0].payload)).toMatchObject({
      hook_event_name: "SessionStart",
    });
  });

  it("压缩补发的 SessionStart 被收割后 noteCompact 标记复原（下一回合仍按 compact 补发）", async () => {
    const file = hookFile("SessionStart", "s.sh");
    const t = makeService({ files: [file], messageCount: 1 });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    const controller = new AbortController();
    t.command.mockImplementation(abortingExecutor(controller) as never);
    t.service.noteCompact(1);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
      signal: controller.signal,
    });
    t.command.mockResolvedValue({
      outcome: "success",
      exitCode: 0,
      stdout: "",
      stderr: "",
    });
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    expect(JSON.parse(t.command.mock.calls[1][0].payload).source).toBe(
      "compact",
    );
  });

  it("会话被删除触发的 SessionEnd 用会话原工作目录（R62）：会话行已删、回查落空时用记住的目录", async () => {
    const files = [
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    t.cwdOfSession.mockResolvedValue("/ws/alpha");
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    expect(JSON.parse(t.command.mock.calls[0][0].payload).cwd).toBe(
      "/ws/alpha",
    );
    // 会话删除后 cwdOfSession 回查落空（会话行已删）：SessionEnd(session_deleted)
    // 仍用记住的工作目录（否则工作空间级 SessionEnd hook 永远不触发）
    t.cwdOfSession.mockResolvedValue(null);
    t.command.mockClear();
    await t.service.sessionDeleted([1]);
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      hook_event_name: "SessionEnd",
      reason: "session_deleted",
      cwd: "/ws/alpha",
    });
  });
});

describe("会话目录记忆与会话删除（修复轮 R62′ / M-2 / M-3）", () => {
  it("解绑目录后回合级事件回落数据根、会话被删除触发的 SessionEnd 仍按原目录（R62′ / R67）", async () => {
    const files = [
      hookFile("UserPromptSubmit", "g.sh"),
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    t.cwdOfSession.mockResolvedValue("/ws/alpha");
    await t.service.userPromptSubmit({
      sessionId: 1,
      prompt: "hi",
      permissionMode: "default",
    });
    expect(JSON.parse(t.command.mock.calls[0][0].payload).cwd).toBe(
      "/ws/alpha",
    );
    // 解绑目录：库内回查落空 → 回合级事件与工具面 / 设置页一起回落数据根
    t.cwdOfSession.mockResolvedValue(null);
    await t.service.userPromptSubmit({
      sessionId: 1,
      prompt: "again",
      permissionMode: "default",
    });
    expect(JSON.parse(t.command.mock.calls[1][0].payload).cwd).toBe(CWD);
    // SessionEnd(session_deleted——会话行已删后发出）仍按记住的原工作目录：
    // 目录记忆只对会话被删除回落
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    t.command.mockClear();
    await t.service.sessionDeleted([1]);
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      hook_event_name: "SessionEnd",
      cwd: "/ws/alpha",
    });
  });

  it("工具面显式传入的 cwd 不写回记忆（R62′）：会话被删除触发的 SessionEnd 仍按原绑定目录", async () => {
    const files = [
      hookFile("UserPromptSubmit", "g.sh"),
      hookFile("PreToolUse", "p.sh"),
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    t.cwdOfSession.mockResolvedValue("/ws/alpha");
    await t.service.userPromptSubmit({
      sessionId: 1,
      prompt: "hi",
      permissionMode: "default",
    });
    // 解绑后经工具面触发一次工具事件：cwd 显式 = 数据根，不回写记忆
    t.cwdOfSession.mockResolvedValue(null);
    const port = t.service.toolHooksFor({
      sessionId: 1,
      cwd: null,
      permissionMode: "default",
      abortTurn: () => undefined,
    });
    await port.preToolUse("write", {}, {});
    expect(JSON.parse(t.command.mock.calls[1][0].payload).cwd).toBe(CWD);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    t.command.mockClear();
    await t.service.sessionDeleted([1]);
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({
      hook_event_name: "SessionEnd",
      cwd: "/ws/alpha",
    });
  });

  it("SessionStart 评估期间会话被删：不复活已删会话、退出不补发 SessionEnd(app_quit)（M-2）", async () => {
    const files = [
      hookFile("SessionStart", "s.sh"),
      hookFile("SessionEnd", "e.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    t.command.mockImplementationOnce(() =>
      gate.then(() => ({
        outcome: "success" as const,
        exitCode: 0,
        stdout: "",
        stderr: "",
      })),
    );
    const turn = t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    // 让出两拍：评估到达执行器（startingSessions 标记已落、执行挂起）
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(t.command).toHaveBeenCalledTimes(1);
    // 评估在途（执行器挂起）时删除会话：标记「评估期间被删」
    await t.service.sessionDeleted([1]);
    release();
    await turn;
    expect(t.service.residentContext(1)).toBeUndefined();
    // 已删会话不复活：退出时不补发 SessionEnd(app_quit)——执行器仅首轮那一次
    await t.service.endAllOnQuit();
    expect(t.command).toHaveBeenCalledTimes(1);
  });

  it("未 start 的会话删除后会话目录记忆清除（M-3）：之后该会话的事件回落数据根", async () => {
    const files = [
      hookFile("UserPromptSubmit", "g.sh"),
      hookFile("SessionStart", "s.sh"),
    ];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files)
      await t.service.approve(file.hooks[0].fingerprint, 1);
    t.cwdOfSession.mockResolvedValue("/ws/alpha");
    await t.service.userPromptSubmit({
      sessionId: 1,
      prompt: "hi",
      permissionMode: "default",
    });
    // 未 start 的会话删除：不发 SessionEnd，但会话态（目录记忆）应清
    await t.service.sessionDeleted([1]);
    t.cwdOfSession.mockResolvedValue(null);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    expect(t.command).toHaveBeenCalledTimes(2);
    expect(JSON.parse(t.command.mock.calls[1][0].payload).cwd).toBe(CWD);
  });

  it("会话解绑目录后 endAllOnQuit：SessionEnd(app_quit) 回落数据根——不按旧目录执行工作空间级 hook（R67）", async () => {
    const DIR = "/ws/alpha";
    // 用户级 SessionEnd 登记在数据根口径；工作空间级 SessionEnd 登记在旧目录口径
    const userEnd = hookFile("SessionEnd", "user-end.sh");
    const workspaceEnd = hookFile("SessionEnd", "ws-end.sh", "workspace", DIR);
    const t = makeService({
      files: [userEnd, workspaceEnd],
      messageCount: 1,
      cwdOfSession: async () => DIR,
      workspaceDirs: { 7: DIR },
    });
    t.loader.mockImplementation(loaderByDir([userEnd, workspaceEnd]));
    await t.service.approve(workspaceEnd.hooks[0].fingerprint, 1, 7);
    await t.service.approve(userEnd.hooks[0].fingerprint, 1, null);
    await t.service.onTurnStart({
      sessionId: 1,
      turnKind: "send",
      permissionMode: "default",
    });
    // 解绑目录：库内回查落空（≠ 已删——会话行仍在）后退出应用
    t.cwdOfSession.mockResolvedValue(null);
    t.command.mockClear();
    await t.service.endAllOnQuit();
    // 回查落空回落数据根：按数据根口径评估，旧目录的工作空间级 hook 不执行
    expect(t.command).toHaveBeenCalledTimes(1);
    const call = t.command.mock.calls[0][0];
    expect(JSON.parse(call.payload)).toMatchObject({
      hook_event_name: "SessionEnd",
      reason: "app_quit",
      cwd: CWD,
    });
    expect(call.cwd).toBe(CWD);
    // 执行的是数据根口径的用户级 hook；旧目录口径的工作空间级 hook 未执行
    expect(call.def.target).toBe("user-end.sh");
  });

  it("SessionStart 评估在途时会话被删、且 startSource 抛错 → 不残留「评估期间被删」标记、不记已 start、不外抛（R67）", async () => {
    const file = hookFile("SessionStart", "s.sh");
    const t = makeService({ files: [file], messageCount: 1 });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    // startSource 的库读（消息计数）在途时删除会话，随后读失败——异常路径
    t.messageCount.mockImplementationOnce(async () => {
      await t.service.sessionDeleted([1]);
      throw new Error("db down");
    });
    const start = () =>
      t.service.onTurnStart({
        sessionId: 1,
        turnKind: "send",
        permissionMode: "default",
      });
    await expect(start()).resolves.toBeUndefined();
    const internals = t.service as unknown as {
      deletedWhileStarting: Set<number>;
      startedSessions: Set<number>;
    };
    // 标记恒短命：求值抛错的异常路径上也消费掉，不留永不可达的标记
    expect(internals.deletedWhileStarting.size).toBe(0);
    expect(internals.startedSessions.has(1)).toBe(false);
    // 同会话之后再评估不被残留标记误判为「评估期间被删」
    await start();
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(internals.startedSessions.has(1)).toBe(true);
  });
});

describe("hook 事件主窗定向 sendToMainWindow（修复轮 1，审阅 I-2 / 裁定 R65）", () => {
  /** 替身窗口：只实现 sendToMainWindow 触到的面 */
  const fakeWindow = () => ({
    isDestroyed: () => false,
    webContents: { send: vi.fn() },
  });

  it("getAllWindows 返回两窗时只向首个发送", () => {
    const first = fakeWindow();
    const second = fakeWindow();
    vi.spyOn(BrowserWindow, "getAllWindows").mockReturnValue([
      first,
      second,
    ] as unknown as ReturnType<typeof BrowserWindow.getAllWindows>);
    sendToMainWindow("hooks:pending", { count: 1 });
    expect(first.webContents.send).toHaveBeenCalledWith("hooks:pending", {
      count: 1,
    });
    expect(second.webContents.send).not.toHaveBeenCalled();
  });

  it("首窗已销毁：不发送、不抛（降级态，待审阅仍可在 Hook 页看到）", () => {
    const destroyed = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    vi.spyOn(BrowserWindow, "getAllWindows").mockReturnValue([
      destroyed,
    ] as unknown as ReturnType<typeof BrowserWindow.getAllWindows>);
    expect(() => sendToMainWindow("hooks:pending", { count: 1 })).not.toThrow();
    expect(destroyed.webContents.send).not.toHaveBeenCalled();
  });
});
