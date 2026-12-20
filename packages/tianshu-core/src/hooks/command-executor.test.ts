/**
 * hook 命令执行器单测（HK 批，spec §5.7）：真 /bin/sh 跑临时命令——退出码
 * 0 / 2 / 9、stdin 收到载荷、超时杀进程组、外部中止、输出超 1 MB、shell 缺失。
 */
import { EventEmitter } from "node:events";
import os from "node:os";
import { realpathSync } from "node:fs";
import { spawn as realSpawn } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import type { HookDefinition } from "./config";
import { createCommandExecutor, HOOK_EXIT_GRACE_MS } from "./command-executor";
import type { HookExecutionInput } from "./runner";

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

describe("createCommandExecutor", () => {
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

  it("缺省杀组：进程组已不在（ESRCH）时回退 child.kill", async () => {
    // 真死进程的 pid：非组长，-pid 组不存在 → process.kill(-pid) 必 ESRCH
    const dead = realSpawn(process.execPath, ["-e", ""]);
    await new Promise<void>((resolve) => dead.on("exit", () => resolve()));
    let child!: EventEmitter & { pid: number; kill: ReturnType<typeof vi.fn> };
    const fallback = createCommandExecutor({
      spawn: (() => {
        child = Object.assign(new EventEmitter(), {
          pid: dead.pid,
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
    const result = await fallback(input("sleep 5", { timeoutMs: 50 }));
    expect(result).toMatchObject({ outcome: "timeout", exitCode: null });
    expect(child.kill).toHaveBeenCalled();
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
