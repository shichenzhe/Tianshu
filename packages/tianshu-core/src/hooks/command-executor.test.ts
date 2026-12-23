/**
 * hook 命令执行器单测（HK 批，spec §5.7）：真 /bin/sh 跑临时命令——退出码
 * 0 / 2 / 9、stdin 收到载荷、超时杀进程组、外部中止、输出超 1 MB、shell 缺失。
 * 起真 shell 的一组不在 win32 跑，注入假 spawn 的三条各平台都跑。
 */
import { EventEmitter } from "node:events";
import os from "node:os";
import { realpathSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { HookDefinition } from "./config";
import { createCommandExecutor, HOOK_EXIT_GRACE_MS } from "./command-executor";
import { runHooks, type HookExecutionInput } from "./runner";

const executor = createCommandExecutor();

function input(
  command: string,
  over: Partial<HookDefinition> = {},
  inputOver: Partial<HookExecutionInput> = {},
): HookExecutionInput {
  return {
    def: {
      event: "Stop",
      matcher: null,
      type: "command",
      target: command,
      rawTarget: command,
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
    },
    payload: '{"hook_event_name":"Stop"}',
    cwd: os.tmpdir(),
    env: { PATH: process.env.PATH ?? "" },
    ...inputOver,
  };
}

// 起 /bin/sh 跑真进程的用例：命令是 POSIX shell 写法（`;` 串命令、单引号、
// `>&2`、exit、后台进程与进程组）。Windows 上执行器走 cmd.exe，这些命令
// 不可满足——整组不在 win32 跑（同桌面端 Test 步；2026-11-02 裁定 Windows
// 测试适配不做）。注入假 spawn 的用例在下一组，各平台都跑。HK 批合入后 CI
// 的 Windows job 自 c40e7966 起红在本文件
describe.runIf(process.platform !== "win32")("createCommandExecutor", () => {
  it("退出码 0：stdout 原样回传、exitCode 0", async () => {
    const result = await executor(input("printf 'hello\\nworld'"));
    expect(result).toMatchObject({
      outcome: "success",
      exitCode: 0,
      stdout: "hello\nworld",
      stderr: "",
    });
  });

  it("stdin 收到载荷 JSON（写完即关闭）", async () => {
    const result = await executor(input("cat"));
    expect(result.stdout).toBe('{"hook_event_name":"Stop"}');
  });

  it("退出码 2 → blocked；退出码 9 → error；stderr 保留；cwd 生效", async () => {
    expect(await executor(input("echo why >&2; exit 2"))).toMatchObject({
      outcome: "blocked",
      exitCode: 2,
      stderr: "why\n",
    });
    expect(await executor(input("exit 9"))).toMatchObject({
      outcome: "error",
      exitCode: 9,
    });
    // macOS 的 /tmp 是 /private/tmp 符号链接，sh 的 pwd 走物理路径——
    // 对照 realpathSync 才跨平台钉住「cwd 生效」
    expect(
      (await executor(input("pwd", {}, { cwd: "/tmp" }))).stdout.trim(),
    ).toBe(realpathSync("/tmp"));
  });

  it("超时：到点杀进程组，结果 timeout（不等满 sleep）", async () => {
    const startedAt = Date.now();
    // `sleep 5; :` 让 sh 留在组内当组长（macOS 会把单命令 exec 优化掉）、
    // sleep 是同组子进程——杀组必须把两者一起收掉
    const result = await executor(input("sleep 5; :", { timeoutMs: 200 }));
    expect(result).toMatchObject({ outcome: "timeout", exitCode: null });
    expect(Date.now() - startedAt).toBeLessThan(3_000);
  });

  it("外部中止信号 → aborted", async () => {
    const controller = new AbortController();
    const pending = executor(
      input("sleep 5", {}, { signal: controller.signal }),
    );
    setTimeout(() => controller.abort(), 100);
    expect(await pending).toMatchObject({ outcome: "aborted" });
  });

  it("stdout 超 1 MB → 杀进程、结果 error、输出带溢出标记", async () => {
    const result = await executor(input("yes 0123456789 | head -c 2097152"));
    expect(result.outcome).toBe("error");
    expect(result.stderr).toContain("输出超过 1 MB");
    expect(result.stdout.length).toBeLessThanOrEqual(1024 * 1024);
  });

  it("孙进程持 stdio（setsid 后台进程继承管道）：exit 后宽限到期强制结算（R37）", async () => {
    // 主脚本起一个 detached + stdio:"inherit" 的后台子进程（3 秒后自然退出）
    // 并立即 exit 0——后台孙进程脱离进程组、持有管道写端，close 永不到来
    const bgHolder = [
      `"${process.execPath}" -e`,
      '\'require("node:child_process").spawn(process.execPath,',
      '["-e", "setTimeout(() => {}, 3000)"],',
      '{ detached: true, stdio: "inherit" }).unref()\'',
    ].join(" ");
    const startedAt = Date.now();
    const result = await executor(input(bgHolder, { timeoutMs: 8_000 }));
    expect(result).toMatchObject({ outcome: "success", exitCode: 0 });
    expect(Date.now() - startedAt).toBeLessThan(HOOK_EXIT_GRACE_MS * 2);
  });

  it("孙进程持 stdio 的超时路径：同样在 timeoutMs + 宽限量级内强制结算（R37）", async () => {
    const bgHolder = [
      `"${process.execPath}" -e`,
      '\'require("node:child_process").spawn(process.execPath,',
      '["-e", "setTimeout(() => {}, 3000)"],',
      '{ detached: true, stdio: "inherit" }).unref()\'',
    ].join(" ");
    const startedAt = Date.now();
    const result = await executor(
      input(`${bgHolder}; sleep 5`, { timeoutMs: 300 }),
    );
    expect(result).toMatchObject({ outcome: "timeout", exitCode: null });
    expect(Date.now() - startedAt).toBeLessThan(300 + HOOK_EXIT_GRACE_MS * 2);
  });

  it("宽限窗跨过超时点：按时 exit 的 hook 不误判 timeout，deny 照常生效（修复轮二）", async () => {
    // 先输出合法 deny JSON、再起 detached 孙进程持 stdio、主脚本 exit 0——
    // exit 在超时点之前、close 被拖住：超时不得置 timedOut，宽限到期按真实
    // 结果结算（success + deny 生效）
    const onTimeDeny = [
      `"${process.execPath}" -e`,
      '\'console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"no"}}));',
      'require("node:child_process").spawn(process.execPath,',
      '["-e", "setTimeout(() => {}, 3000)"],',
      '{ detached: true, stdio: "inherit" }).unref()\'',
    ].join(" ");
    const exec = input(onTimeDeny, { timeoutMs: 1_000, event: "PreToolUse" });
    const startedAt = Date.now();
    const decision = await runHooks({
      defs: [exec.def],
      payload: { hook_event_name: "PreToolUse" },
      cwd: exec.cwd,
      env: exec.env,
      executors: {
        command: executor,
        http: async () => ({
          outcome: "success",
          exitCode: 0,
          stdout: "",
          stderr: "",
        }),
      },
    });
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toBe("no");
    expect(Date.now() - startedAt).toBeLessThan(HOOK_EXIT_GRACE_MS * 2);
  });

  it("deps.kill 注入面：超时路径以进程组形态（-pid）杀，同组 sleep 一并被收", async () => {
    const groupPids: Array<number | undefined> = [];
    const injected = createCommandExecutor({
      kill: (child) => {
        groupPids.push(child.pid);
        try {
          process.kill(-child.pid!, "SIGKILL");
          return;
        } catch {
          // ESRCH：组已不在——回退直接杀（与缺省 killProcessGroup 同形）
        }
        child.kill("SIGKILL");
      },
    });
    const startedAt = Date.now();
    const result = await injected(input("sleep 5; :", { timeoutMs: 200 }));
    expect(result).toMatchObject({ outcome: "timeout", exitCode: null });
    expect(groupPids[0]).toEqual(expect.any(Number));
    expect(Date.now() - startedAt).toBeLessThan(3_000);
    // 结算后整组消亡（sh 与同组 sleep 都不在了）——短暂等待规避孤儿收割竞态
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(() => process.kill(-groupPids[0]!, 0)).toThrow();
  });
});

describe("createCommandExecutor：注入假 spawn", () => {
  it("缺省杀组：进程组已不在（ESRCH）时回退 child.kill（不发真信号）", async () => {
    // process.kill 打桩对负 pid 抛 ESRCH——不拿真 pid 发 SIGKILL（pid 回填成
    // 别的组长会误杀无关进程组，修复轮二）；假 spawn 观察 child.kill 回退
    const killSpy = vi.spyOn(process, "kill").mockImplementation((() => {
      throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    }) as typeof process.kill);
    let child!: EventEmitter & { pid: number; kill: ReturnType<typeof vi.fn> };
    const fallback = createCommandExecutor({
      spawn: (() => {
        child = Object.assign(new EventEmitter(), {
          pid: 999_999,
          kill: vi.fn(() => {
            child.emit("exit", null);
            child.emit("close", null);
          }),
          stdin: null,
          stdout: null,
          stderr: null,
        }) as never;
        return child;
      }) as never,
    });
    let result!: Awaited<ReturnType<typeof executor>>;
    try {
      result = await fallback(input("sleep 5", { timeoutMs: 50 }));
      // 断言须在 mockRestore 之前——restore 会清空 spy 的调用记录
      expect(result).toMatchObject({ outcome: "timeout", exitCode: null });
      expect(killSpy).toHaveBeenCalledWith(-999_999, "SIGKILL");
      expect(child.kill).toHaveBeenCalled();
    } finally {
      killSpy.mockRestore();
    }
  });

  it("win32：ComSpec 拼装 /d /s /c 参数", async () => {
    const spawned: Array<{ file: string; args: string[] }> = [];
    const win32 = createCommandExecutor({
      platform: "win32",
      env: { ComSpec: "C:\\Windows\\system32\\cmd.exe" },
      spawn: ((file: string, args: string[]) => {
        spawned.push({ file, args });
        const fake = Object.assign(new EventEmitter(), {
          pid: 4242,
          kill: () => true,
          stdin: null,
          stdout: null,
          stderr: null,
        });
        queueMicrotask(() => {
          fake.emit("exit", 0);
          fake.emit("close", 0);
        });
        return fake;
      }) as never,
    });
    const result = await win32(input("echo hi"));
    expect(result).toMatchObject({ outcome: "success", exitCode: 0 });
    expect(spawned[0]).toEqual({
      file: "C:\\Windows\\system32\\cmd.exe",
      args: ["/d", "/s", "/c", "echo hi"],
    });
  });

  it("shell 起不来（spawn 报 ENOENT）→ error、exitCode null、stderr 带原因", async () => {
    let child!: EventEmitter & { pid: undefined; kill: () => boolean };
    const failing = createCommandExecutor({
      spawn: (() => {
        child = Object.assign(new EventEmitter(), {
          pid: undefined,
          kill: () => true,
        });
        // 执行器先挂监听，下一拍才补发 error 事件
        queueMicrotask(() =>
          child.emit("error", new Error("spawn /bin/sh ENOENT")),
        );
        return child;
      }) as never,
    });
    expect(await failing(input("echo x"))).toMatchObject({
      outcome: "error",
      exitCode: null,
      stderr: "spawn /bin/sh ENOENT",
    });
  });
});
