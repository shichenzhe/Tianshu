/**
 * HookHost（宿主无关门面）单测——HK 批 3 Task 2：门面自桌面 hook-service 上收
 * （裁定 R73）后，宿主注入面（isEnabled / childEnv / warn / userConfigPath）是
 * 本模块新增的接缝，这里钉住。行为面（审阅制、SessionStart、Stop 续跑、成员
 * 事件、删除面、fail-open…）由桌面 tests/ai/hooks/hook-service.test.ts 经桌面
 * 适配层全量覆盖——上收时那些用例零改动。挂账清偿批 2 的 SessionEnd 并发闸
 * （H）与权限模式记忆（I）收在门面内部、两端共用，行为用例落在这里。
 */
import { describe, expect, it, vi } from "vitest";
import { parseHookConfigFile, type ParsedHookFile } from "./config";
import type { HookPermissionMode } from "./events";
import { HookHost, type HookHostDeps } from "./host";
import type { HookExecutionInput } from "./runner";

const CWD = "/data";

function hookFile(event: string, command: string): ParsedHookFile {
  return parseHookConfigFile({
    scope: "user",
    path: `${CWD}/settings.json`,
    cwd: CWD,
    text: JSON.stringify({
      hooks: { [event]: [{ hooks: [{ type: "command", command }] }] },
    }),
  });
}

/** 多事件各一条 command hook 的用户级配置文件（命令名 = 事件名） */
function hookFileOf(events: readonly string[]): ParsedHookFile {
  return parseHookConfigFile({
    scope: "user",
    path: `${CWD}/settings.json`,
    cwd: CWD,
    text: JSON.stringify({
      hooks: Object.fromEntries(
        events.map((event) => [
          event,
          [{ hooks: [{ type: "command", command: `${event}.sh` }] }],
        ]),
      ),
    }),
  });
}

const missing = (): ParsedHookFile => ({
  scope: "workspace",
  path: `${CWD}/.tianshu/settings.json`,
  state: "missing",
  hooks: [],
  errors: [],
  warnings: [],
});

function makeHost(
  overrides: Partial<HookHostDeps> = {},
  options: { file?: ParsedHookFile } = {},
) {
  const rows: Array<{ name: string; value: string }> = [];
  const db = {
    findMany: vi.fn(async () => [...rows]),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { name: string };
        data: { value: string };
      }) => {
        const hit = rows.find((row) => row.name === where.name);
        if (!hit) {
          return { count: 0 };
        }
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
  const file = options.file ?? hookFile("PreToolUse", "pre.sh");
  const command = vi.fn(async () => ({
    outcome: "success" as const,
    exitCode: 0,
    stdout: "",
    stderr: "",
  }));
  const warn = vi.fn();
  const enabled = vi.fn(async () => true);
  const deps: HookHostDeps = {
    db,
    loader: async (scope) => (scope === "user" ? file : missing()),
    executors: { command, http: vi.fn() },
    childEnv: (cwd) => ({ PATH: "/usr/bin", TIANSHU_PROJECT_DIR: cwd }),
    userConfigPath: () => `${CWD}/settings.json`,
    isEnabled: enabled,
    warn,
    cwdOfSession: async () => CWD,
    messageCount: async () => 1,
    lastAssistantMessage: async () => null,
    transcriptPathOf: async () => null,
    recordHook: async () => undefined,
    broadcast: vi.fn(),
    assertWorkspaceOwned: async () => undefined,
    workspaceDirectoryOf: async () => CWD,
    dataHome: () => CWD,
    now: Date.now,
    sessionEndBudgetMs: 20,
    ...overrides,
  };
  return { host: new HookHost(deps), file, command, warn, enabled };
}

const portOf = (host: HookHost) =>
  host.toolHooksFor({
    sessionId: 1,
    cwd: CWD,
    permissionMode: "default",
    abortTurn: vi.fn(),
  });

// ---------- SessionEnd 并发闸 / 权限模式记忆的夹具 ----------

/** SessionEnd 并发上限（计划 H 的取值；闸在门面内部，测试按行为钉住） */
const SESSION_END_CONCURRENCY = 16;

const sessionIdsFrom = (first: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => first + index);

/** 在册一个会话：回合起点（SessionStart 无已批准 hook 即零执行） */
const startSession = (
  host: HookHost,
  sessionId: number,
  permissionMode: HookPermissionMode = "default",
) => host.onTurnStart({ sessionId, turnKind: "send", permissionMode });

/** 让出一次事件循环：评估链路纯微任务，一拍即从执行器结算走到名额归还 */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** 替身执行器：每次调用挂起到测试放行为止，并记录同时在跑数的峰值、评估到
 *  的会话与收到的信号——并发由放行节奏完全确定，不依赖定时器 */
function gatedExecutor() {
  let inFlight = 0;
  let peak = 0;
  const gates = new Map<string, () => void>();
  const seen: string[] = [];
  const signals: AbortSignal[] = [];
  const command = vi.fn(async (input: HookExecutionInput) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    const sessionId = String(JSON.parse(input.payload).session_id);
    seen.push(sessionId);
    signals.push(input.signal as AbortSignal);
    await new Promise<void>((resolve) => {
      gates.set(sessionId, resolve);
    });
    inFlight -= 1;
    return { outcome: "success" as const, exitCode: 0, stdout: "", stderr: "" };
  });
  return {
    command,
    seen,
    signals,
    peak: () => peak,
    inFlight: () => inFlight,
    /** 放行指定会话（按给定顺序）；不传即放行当前挂起的全部，返回放行个数 */
    release: (...ids: string[]) => {
      const targets = ids.length > 0 ? ids : [...gates.keys()];
      for (const sessionId of targets) {
        gates.get(sessionId)?.();
        gates.delete(sessionId);
      }
      return targets.length;
    },
  };
}

/** 装配带已批准 SessionEnd hook 的门面（执行器为替身） */
async function sessionEndHost(
  executor: ReturnType<typeof gatedExecutor>,
  sessionEndBudgetMs: number,
) {
  const t = makeHost(
    {
      executors: { command: executor.command, http: vi.fn() },
      sessionEndBudgetMs,
    },
    { file: hookFileOf(["SessionEnd"]) },
  );
  await t.host.approve(t.file.hooks[0].fingerprint, 1);
  return t;
}

/** 执行器收到的载荷（按调用序解析） */
const payloadsOf = (command: { mock: { calls: unknown[][] } }) =>
  command.mock.calls.map(([input]) => {
    const { payload } = input as HookExecutionInput;
    return JSON.parse(payload) as Record<string, unknown>;
  });

describe("HookHost 宿主注入面", () => {
  it("总开关读值取自 isEnabled；子进程环境取自 childEnv", async () => {
    const t = makeHost();
    const port = portOf(t.host);
    // 审阅制：未批准不执行
    expect((await port.preToolUse("write", {}, {})).decision).toBe("none");
    expect(t.command).not.toHaveBeenCalled();
    await t.host.approve(t.file.hooks[0].fingerprint, 1);
    await port.preToolUse("write", {}, {});
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(t.command.mock.calls[0][0].env.TIANSHU_PROJECT_DIR).toBe(CWD);
    expect(t.enabled).toHaveBeenCalled();

    // 开关关闭：已批准的 hook 也不执行（评估被开关短路；approve / decide 链
    // 不设总开关闸——批 2 既有语义，关闭态批准照常写表）；翻开关 + 失效缓存后
    // 同一份已批准定义即执行——钉死开关读值被评估消费（HK 批 3 修复轮 1）
    let enabled = false;
    const off = makeHost({ isEnabled: async () => enabled });
    await off.host.approve(off.file.hooks[0].fingerprint, 1);
    await portOf(off.host).preToolUse("write", {}, {});
    expect(off.command).not.toHaveBeenCalled();
    enabled = true;
    off.host.invalidateEnabled();
    await portOf(off.host).preToolUse("write", {}, {});
    expect(off.command).toHaveBeenCalledTimes(1);
  });

  it("告警只经宿主 warn 出口；用户级配置路径取自 userConfigPath", async () => {
    const broken = makeHost({
      loader: async () => {
        throw new Error("disk");
      },
    });
    await expect(
      portOf(broken.host).preToolUse("write", {}, {}),
    ).resolves.toMatchObject({ decision: "none" });
    expect(broken.warn).toHaveBeenCalled();
    expect(String(broken.warn.mock.calls[0][0])).toContain("fail-open");

    const createConfigFile = vi.fn(async () => undefined);
    const opened = makeHost({
      createConfigFile,
      openPath: vi.fn(async () => ""),
    });
    await expect(opened.host.openConfig("user", null, 1)).resolves.toBe(
      `${CWD}/settings.json`,
    );
    expect(createConfigFile).toHaveBeenCalledWith(
      `${CWD}/settings.json`,
      "user",
    );
  });

  it("宿主缺 createConfigFile / openPath 时 openConfig 降级：不建骨架、不打开、返回用户级配置路径且不抛（裁定 R88）", async () => {
    const t = makeHost();
    await expect(t.host.openConfig("user", null, 1)).resolves.toBe(
      `${CWD}/settings.json`,
    );
  });

  it("warn 出口抛错不外溢：端口仍不 reject（修复轮 B 的结构保证随上移保留）", async () => {
    const t = makeHost({
      loader: async () => {
        throw new Error("disk");
      },
      warn: () => {
        throw new Error("log down");
      },
    });
    await expect(
      portOf(t.host).preToolUse("write", {}, {}),
    ).resolves.toMatchObject({ decision: "none" });
  });
});

describe("SessionEnd 并发闸（挂账清偿批 2 H）", () => {
  it("endAllOnQuit：40 个在册会话经并发闸评估——同时在跑的执行器峰值 ≤ 16、40 个全部评估到、结算后无悬挂定时器", async () => {
    vi.useFakeTimers();
    try {
      const executor = gatedExecutor();
      const { host } = await sessionEndHost(executor, 60_000);
      for (const sessionId of sessionIdsFrom(1, 40)) {
        await startSession(host, sessionId);
      }
      const quit = host.endAllOnQuit();
      await vi.advanceTimersByTimeAsync(0);
      // 首批恰 16 个进入执行器，其余 24 个在闸外排队
      expect(executor.inFlight()).toBe(16);
      let rounds = 0;
      while (executor.release() > 0) {
        rounds += 1;
        await vi.advanceTimersByTimeAsync(0);
      }
      await quit;
      // 16 + 16 + 8：每轮放行后恰好补进下一批
      expect(rounds).toBe(3);
      expect(executor.peak()).toBe(SESSION_END_CONCURRENCY);
      expect(new Set(executor.seen).size).toBe(40);
      // 预算定时器随结算完成收掉（修复轮 F-3 随并发闸保持）
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("批删：30 个会话并行 sessionDeleted([id]) 经同一道闸——峰值 ≤ 16、30 个全部评估到", async () => {
    const executor = gatedExecutor();
    const { host } = await sessionEndHost(executor, 60_000);
    const ids = sessionIdsFrom(1, 30);
    for (const sessionId of ids) {
      await startSession(host, sessionId);
    }
    const deleted = Promise.all(
      ids.map((sessionId) => host.sessionDeleted([sessionId])),
    );
    await tick();
    expect(executor.inFlight()).toBe(16);
    while (executor.release() > 0) {
      await tick();
    }
    await deleted;
    expect(executor.peak()).toBe(SESSION_END_CONCURRENCY);
    expect(new Set(executor.seen).size).toBe(30);
  });

  it("归还的名额直接移交排队者：同一拍内两条评估链先后归还时，批删链的下一会话抢不走已移交的名额", async () => {
    const executor = gatedExecutor();
    const { host } = await sessionEndHost(executor, 60_000);
    for (const sessionId of sessionIdsFrom(1, 19)) {
      await startSession(host, sessionId);
    }
    // 16 个占满名额（会话 1 的链还排着会话 2），18 / 19 排队
    const chains = [
      host.sessionDeleted([1, 2]),
      ...sessionIdsFrom(3, 15).map((sessionId) =>
        host.sessionDeleted([sessionId]),
      ),
    ];
    const queued = [host.sessionDeleted([18]), host.sessionDeleted([19])];
    await tick();
    expect(executor.inFlight()).toBe(16);
    expect(executor.seen).not.toContain("2");
    // 同一拍内先后归还两个名额：都直接移交排队者（18 / 19），会话 2 仍排队
    executor.release("1", "3");
    await tick();
    expect(executor.inFlight()).toBe(16);
    expect(executor.peak()).toBe(SESSION_END_CONCURRENCY);
    expect(executor.seen).toContain("18");
    expect(executor.seen).toContain("19");
    expect(executor.seen).not.toContain("2");
    // 收尾：放行全部，19 个会话全部评估到
    while (executor.release() > 0) {
      await tick();
    }
    await Promise.all([...chains, ...queued]);
    expect(new Set(executor.seen).size).toBe(19);
    expect(executor.peak()).toBe(SESSION_END_CONCURRENCY);
  });

  it("预算先于排队耗尽：已排队的会话不再评估，endAllOnQuit 如期兑现、无悬挂定时器，闸不被排队者拖死", async () => {
    vi.useFakeTimers();
    try {
      const executor = gatedExecutor();
      const { host } = await sessionEndHost(executor, 50);
      for (const sessionId of sessionIdsFrom(1, 40)) {
        await startSession(host, sessionId);
      }
      let settled = false;
      const quit = host.endAllOnQuit().then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(executor.inFlight()).toBe(16);
      await vi.advanceTimersByTimeAsync(49);
      expect(settled).toBe(false);
      // 预算到点：在跑的收到已中止的信号，结算如期兑现
      await vi.advanceTimersByTimeAsync(1);
      await quit;
      expect(settled).toBe(true);
      expect(executor.signals).toHaveLength(16);
      expect(executor.signals.every((signal) => signal.aborted)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      // 在跑的结束后轮到排队者：信号已中止 → 不评估、直接归还名额
      executor.release();
      await vi.advanceTimersByTimeAsync(0);
      expect(executor.command).toHaveBeenCalledTimes(16);
      // 24 个排队者全部放行归还：闸未被拖死，之后的会话照常拿到名额
      await startSession(host, 41);
      const later = host.sessionDeleted([41]);
      await vi.advanceTimersByTimeAsync(0);
      expect(executor.command).toHaveBeenCalledTimes(17);
      executor.release();
      await vi.advanceTimersByTimeAsync(0);
      await later;
      expect(executor.seen).toContain("41");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("四个事件的 permission_mode 取会话记忆值（挂账清偿批 2 I）", () => {
  const REMEMBERED_EVENTS = [
    "PreCompact",
    "SubagentStart",
    "SubagentStop",
    "SessionEnd",
  ] as const;

  /** 装配四个事件各一条已批准 hook 的门面 */
  async function rememberedHost() {
    const t = makeHost({}, { file: hookFileOf(REMEMBERED_EVENTS) });
    for (const hook of t.file.hooks) {
      await t.host.approve(hook.fingerprint, 1);
    }
    return t;
  }

  /** 执行器收到的载荷里 [事件名, permission_mode]，按调用序 */
  const modesOf = (command: { mock: { calls: unknown[][] } }) =>
    payloadsOf(command).map((payload) => [
      payload.hook_event_name,
      payload.permission_mode,
    ]);

  it("以 full 模式跑过一回合后，四个事件的载荷均为 full；未跑过回合的会话为 default；forgetSession 之后回到 default", async () => {
    const t = await rememberedHost();
    // 未跑过回合的会话：可触发的三个事件都是 default（SessionEnd 只对已
    // start 的会话发，未跑过回合的会话没有这一事件）
    await t.host.preCompact({ sessionId: 7, trigger: "manual" });
    await t.host.subagentStart({
      sessionId: 7,
      memberId: "m7",
      memberName: "worker",
      task: "t",
    });
    await t.host.subagentStop({
      sessionId: 7,
      memberId: "m7",
      memberName: "worker",
    });
    expect(modesOf(t.command)).toEqual([
      ["PreCompact", "default"],
      ["SubagentStart", "default"],
      ["SubagentStop", "default"],
    ]);
    t.command.mockClear();

    await startSession(t.host, 1, "full");
    await t.host.preCompact({ sessionId: 1, trigger: "auto" });
    await t.host.subagentStart({
      sessionId: 1,
      memberId: "m1",
      memberName: "worker",
      task: "t",
    });
    await t.host.subagentStop({
      sessionId: 1,
      memberId: "m1",
      memberName: "worker",
    });
    // SessionEnd 两条扇出各验一条：停机结算（app_quit）与批删（session_deleted）
    await t.host.endAllOnQuit();
    await startSession(t.host, 2, "full");
    await t.host.sessionDeleted([2]);
    const payloads = payloadsOf(t.command);
    expect(modesOf(t.command)).toEqual([
      ["PreCompact", "full"],
      ["SubagentStart", "full"],
      ["SubagentStop", "full"],
      ["SessionEnd", "full"],
      ["SessionEnd", "full"],
    ]);
    expect(payloads.slice(-2).map((p) => [p.session_id, p.reason])).toEqual([
      ["1", "app_quit"],
      ["2", "session_deleted"],
    ]);
    // forgetSession（批删收尾）之后：该会话的记忆已清，回到 default
    await t.host.preCompact({ sessionId: 2, trigger: "manual" });
    expect(modesOf(t.command).at(-1)).toEqual(["PreCompact", "default"]);
  });

  it("记忆值取该会话最近一次带权限模式的事件：工具事件也算、无 hook 执行也记、各会话互不串", async () => {
    const t = makeHost({}, { file: hookFileOf(["PreToolUse", "PreCompact"]) });
    for (const hook of t.file.hooks) {
      await t.host.approve(hook.fingerprint, 1);
    }
    await startSession(t.host, 1, "default");
    await startSession(t.host, 2, "full");
    // 会话 1 经工具面以 full 跑一次工具事件：记忆随之更新（工具事件也带模式）
    const port = t.host.toolHooksFor({
      sessionId: 1,
      cwd: CWD,
      permissionMode: "full",
      abortTurn: vi.fn(),
    });
    await port.preToolUse("write", {}, {});
    await t.host.preCompact({ sessionId: 1, trigger: "manual" });
    await t.host.preCompact({ sessionId: 2, trigger: "manual" });
    expect(modesOf(t.command)).toEqual([
      ["PreToolUse", "full"],
      ["PreCompact", "full"],
      ["PreCompact", "full"],
    ]);
    // UserPromptSubmit 没有已批准 hook（零执行），仍带模式 → 记忆随之更新；
    // 会话 2 不受影响
    await t.host.userPromptSubmit({
      sessionId: 1,
      prompt: "hi",
      permissionMode: "default",
    });
    await t.host.preCompact({ sessionId: 1, trigger: "manual" });
    await t.host.preCompact({ sessionId: 2, trigger: "manual" });
    expect(modesOf(t.command).slice(-2)).toEqual([
      ["PreCompact", "default"],
      ["PreCompact", "full"],
    ]);
  });

  it("每回合起点刷新记忆值：第二回合换了模式且没有别的事件 emit，PreCompact / SessionEnd 报新模式", async () => {
    const t = await rememberedHost();
    await startSession(t.host, 1, "default");
    // 第二回合：会话已 start 过，onTurnStart 不 emit；也没有 UserPromptSubmit /
    // 工具事件带进新模式（重新生成路径、无工具调用且被中止 / 出错的轮）
    await startSession(t.host, 1, "full");
    expect(t.command).not.toHaveBeenCalled();
    await t.host.preCompact({ sessionId: 1, trigger: "manual" });
    await t.host.sessionDeleted([1]);
    expect(modesOf(t.command)).toEqual([
      ["PreCompact", "full"],
      ["SessionEnd", "full"],
    ]);
  });

  it("SessionEnd 在闸外排队期间对该会话再删一次：载荷仍报排队前的模式快照", async () => {
    const executor = gatedExecutor();
    const { host } = await sessionEndHost(executor, 60_000);
    // 16 个会话占满名额
    const running = sessionIdsFrom(1, 16);
    for (const sessionId of running) {
      await startSession(host, sessionId);
    }
    const inFlight = running.map((sessionId) =>
      host.sessionDeleted([sessionId]),
    );
    await tick();
    expect(executor.inFlight()).toBe(16);
    // 会话 20 的 SessionEnd 在闸外排队
    await startSession(host, 20, "full");
    const queued = host.sessionDeleted([20]);
    await tick();
    expect(executor.seen).not.toContain("20");
    // 排队期间并发再删一次：不再 emit（未在册），但会话态照清（含记忆值）
    await host.sessionDeleted([20]);
    // 轮到它评估：载荷仍是排队前的快照
    while (executor.release() > 0) {
      await tick();
    }
    await Promise.all([...inFlight, queued]);
    const payload = payloadsOf(executor.command).find(
      (p) => p.session_id === "20",
    );
    expect(payload).toMatchObject({
      hook_event_name: "SessionEnd",
      reason: "session_deleted",
      permission_mode: "full",
    });
  });
});
