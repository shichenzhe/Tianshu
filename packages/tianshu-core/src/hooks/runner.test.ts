/**
 * runHooks 单测（HK 批，spec §5.6）：并行执行与合并、载荷序列化与透传、
 * async 后台不等待、执行器抛错的 fail-open、缺执行器、进入时已中止、
 * 载荷不可序列化（入口即空决议）。
 */
import { describe, expect, it } from "vitest";
import type { HookDefinition } from "./config";
import { EMPTY_HOOK_DECISION, type HookExecResult } from "./output";
import { runHooks, type HookExecutor } from "./runner";

const def = (over: Partial<HookDefinition> = {}): HookDefinition => ({
  event: "PreToolUse",
  matcher: null,
  type: "command",
  target: "a.sh",
  rawTarget: "a.sh",
  headers: null,
  timeoutMs: 60_000,
  async: false,
  description: null,
  scope: "user",
  configPath: "/u/settings.json",
  cwd: "/w",
  slot: "s",
  fingerprint: "fp",
  ...over,
});

const ok = (stdout = ""): HookExecResult => ({
  outcome: "success",
  exitCode: 0,
  stdout,
  stderr: "",
});
const DENY = ok(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "no",
    },
  }),
);
const base = {
  payload: { hook_event_name: "PreToolUse" },
  cwd: "/w",
  env: { A: "1" },
};

describe("runHooks", () => {
  it("同步定义并行执行（两个都已启动才有任一结算）、全部结算后合并；onResult 按定义序上报", async () => {
    const started: string[] = [];
    const gates = new Map<string, () => void>();
    const executor: HookExecutor = async (input) => {
      started.push(input.def.target);
      await new Promise<void>((resolve) =>
        gates.set(input.def.target, resolve),
      );
      return input.def.target === "b.sh" ? DENY : ok();
    };
    const reported: string[] = [];
    const pending = runHooks({
      ...base,
      defs: [def({ target: "a.sh" }), def({ target: "b.sh" })],
      executors: { command: executor, http: async () => ok() },
      onResult: (result) => reported.push(result.def.target),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toEqual(["a.sh", "b.sh"]);
    gates.get("b.sh")?.();
    gates.get("a.sh")?.();
    expect((await pending).decision).toBe("deny");
    expect(reported).toEqual(["a.sh", "b.sh"]);
  });

  it("载荷序列化为 JSON 字符串经 payload 传入；cwd / env / signal 透传", async () => {
    const controller = new AbortController();
    const seen: unknown[] = [];
    await runHooks({
      ...base,
      defs: [def()],
      signal: controller.signal,
      executors: {
        command: async (input) => {
          seen.push(
            JSON.parse(input.payload),
            input.cwd,
            input.env,
            input.signal,
          );
          return ok();
        },
        http: async () => ok(),
      },
    });
    expect(seen).toEqual([
      { hook_event_name: "PreToolUse" },
      "/w",
      { A: "1" },
      controller.signal,
    ]);
  });

  it("async 定义后台执行：不等待、输出不生效，结算后只经 onResult 记录", async () => {
    let release!: (result: HookExecResult) => void;
    const reported: string[] = [];
    const decision = await runHooks({
      ...base,
      defs: [def({ async: true, target: "bg.sh" })],
      executors: {
        command: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
        http: async () => ok(),
      },
      onResult: (result) => reported.push(result.def.target),
    });
    expect(decision.decision).toBeUndefined();
    expect(reported).toEqual([]);
    release(DENY);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reported).toEqual(["bg.sh"]);
  });

  it("执行器抛错 → 该 hook 按非阻断 error 结算，其余照常（fail-open）", async () => {
    const decision = await runHooks({
      ...base,
      defs: [
        def({ type: "http", target: "https://x", rawTarget: "https://x" }),
        def({ target: "b.sh" }),
      ],
      executors: {
        command: async () => DENY,
        http: async () => {
          throw new Error("ECONNREFUSED");
        },
      },
    });
    expect(decision.decision).toBe("deny");
    expect(decision.errors).toEqual([
      { label: "https://x", text: "ECONNREFUSED", outcome: "error" },
    ]);
  });

  it("载荷不可序列化（循环引用）→ 以空决议 resolve、执行器零调用、不上报（「永不 reject」闭合到入口）", async () => {
    const payload: Record<string, unknown> = { hook_event_name: "PreToolUse" };
    payload.self = payload;
    const spy = { calls: 0 };
    const reported: string[] = [];
    const decision = await runHooks({
      ...base,
      payload,
      defs: [def({ target: "sync.sh" }), def({ async: true, target: "bg.sh" })],
      executors: {
        command: async () => {
          spy.calls += 1;
          return ok();
        },
        http: async () => ok(),
      },
      onResult: (result) => reported.push(result.def.target),
    });
    expect(decision).toBe(EMPTY_HOOK_DECISION);
    expect(spy.calls).toBe(0);
    expect(reported).toEqual([]);
  });

  it("缺对应类型的执行器 → error；进入时信号已中止 → 空决议、零执行", async () => {
    const decision = await runHooks({
      ...base,
      defs: [def({ type: "http" })],
      executors: { command: async () => ok() } as never,
    });
    expect(decision.errors[0]?.text).toBe("缺少 http 类执行器");
    const controller = new AbortController();
    controller.abort();
    const spy = { calls: 0 };
    const aborted = await runHooks({
      ...base,
      defs: [def()],
      signal: controller.signal,
      executors: {
        command: async () => {
          spy.calls += 1;
          return ok();
        },
        http: async () => ok(),
      },
    });
    expect(aborted.decision).toBeUndefined();
    expect(spy.calls).toBe(0);
  });

  it("onResult 抛错 → 不 reject、后续结果照常上报，决议与不抛时相同", async () => {
    const defs = [def({ target: "a.sh" }), def({ target: "b.sh" })];
    const executors = { command: async () => DENY, http: async () => ok() };
    const plain = await runHooks({ ...base, defs, executors });
    const calls: string[] = [];
    const throwing = await runHooks({
      ...base,
      defs,
      executors,
      onResult: (result) => {
        calls.push(result.def.target);
        throw new Error("callback boom");
      },
    });
    expect(throwing).toEqual(plain);
    expect(calls).toEqual(["a.sh", "b.sh"]);
  });

  it("执行器同步抛（非 async 函数）→ 该 hook 按非阻断 error 结算、其余照常", async () => {
    const decision = await runHooks({
      ...base,
      defs: [
        def({ target: "boom.sh", rawTarget: "boom.sh" }),
        def({ type: "http", target: "https://ok", rawTarget: "https://ok" }),
      ],
      executors: {
        command: (() => {
          throw new Error("sync boom");
        }) as HookExecutor,
        http: async () => DENY,
      },
    });
    expect(decision.decision).toBe("deny");
    expect(decision.errors).toEqual([
      { label: "boom.sh", text: "sync boom", outcome: "error" },
    ]);
  });

  it("async 定义的执行器 reject → 不产生 unhandled rejection", async () => {
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      await runHooks({
        ...base,
        defs: [def({ async: true, target: "bg-boom.sh" })],
        executors: {
          command: () => Promise.reject(new Error("bg boom")),
          http: async () => ok(),
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("onResult 返回 rejected promise → 不产生 unhandled rejection（修复轮二）", async () => {
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      let release!: (result: HookExecResult) => void;
      const decision = await runHooks({
        ...base,
        defs: [def({ async: true, target: "bg-reject.sh" })],
        executors: {
          command: () =>
            new Promise<HookExecResult>((resolve) => {
              release = resolve;
            }),
          http: async () => ok(),
        },
        onResult: () => Promise.reject(new Error("async report boom")),
      });
      expect(decision.decision).toBeUndefined();
      release(ok());
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
