/**
 * hook 命令执行器单测（HK 批，spec §5.7）：真 /bin/sh 跑临时命令——退出码
 * 0 / 2 / 9、stdin 收到载荷、超时杀进程组、外部中止、输出超 1 MB、shell 缺失。
 */
import { EventEmitter } from "node:events";
import os from "node:os";
import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { HookDefinition } from "./config";
import { createCommandExecutor } from "./command-executor";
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
    const result = await executor(input("sleep 5", { timeoutMs: 200 }));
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
    expect(result.stderr).toContain("exceeded 1 MB");
    expect(result.stdout.length).toBeLessThanOrEqual(1024 * 1024);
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
