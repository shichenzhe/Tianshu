/**
 * hook 命令执行器（HK 批，spec 2026-12-19 §5.7）：`/bin/sh -c <command>`——与
 * bash 工具底座同形（非 win32 detached 自成进程组）；stdin 写入载荷后关闭；
 * stdout / stderr 各 1 MB，超限杀进程、结果 error；到点 SIGKILL 进程组、结果
 * timeout；外部中止信号触发即收割、结果 aborted（「停止」不被 hook 拖住）。
 * 进程 exit 后 stdio 被脱离进程组的孙进程持有时，close 永不到来——宽限
 * `HOOK_EXIT_GRACE_MS` 到期强制结算并销毁三条流（裁定 R37），阻塞事件不被
 * 后台进程拖住。不包 OS 沙箱、不挂子进程黑名单监控——hook 是用户批准过的
 * 本机代码。win32 降级：`process.kill(-pid)` 抛错后回退 `child.kill`，只杀
 * `cmd.exe`，实际命令进程可能残留（平台债已裁定不做适配）。
 */
import { spawn } from "node:child_process";
import type { HookExecResult, HookExitOutcome } from "./output";
import type { HookExecutionInput, HookExecutor } from "./runner";

export const HOOK_SHELL = "/bin/sh";
export const HOOK_EXEC_MAX_BUFFER = 1024 * 1024;
/** 进程已 exit 而 stdio 未关（孙进程持有管道）时的强制结算宽限（裁定 R37） */
export const HOOK_EXIT_GRACE_MS = 1_000;
const OVERFLOW_NOTE = `\n…[输出超过 ${HOOK_EXEC_MAX_BUFFER / 1024 / 1024} MB，已截断]`;

interface Killable {
  pid: number | undefined;
  kill: (signal?: NodeJS.Signals) => boolean;
}

export interface CommandExecutorDeps {
  spawn?: typeof spawn;
  platform?: NodeJS.Platform;
  /** win32 下 ComSpec 的来源 */
  env?: NodeJS.ProcessEnv;
  /** 进程击杀（测试注入） */
  kill?: (child: Killable) => void;
}

interface RunState {
  timedOut: boolean;
  aborted: boolean;
  overflow: boolean;
  settled: boolean;
}

/** 杀进程组（detached 自成一组，连带子进程）；组已不在则退回直接杀 */
function killProcessGroup(child: Killable): void {
  try {
    if (child.pid !== undefined) {
      process.kill(-child.pid, "SIGKILL");
      return;
    }
  } catch {
    // ESRCH：进程组已退出
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // 已退出
  }
}

/** 带上限的输出收集：超限丢弃后续块并告知调用方 */
function createCollector(): {
  push: (chunk: Buffer) => boolean;
  text: () => string;
} {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    push(chunk) {
      size += chunk.length;
      if (size > HOOK_EXEC_MAX_BUFFER) {
        return true;
      }
      chunks.push(chunk);
      return false;
    },
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

function outcomeOf(
  code: number | null,
  state: RunState,
  spawnFailed: boolean,
): HookExitOutcome {
  if (state.aborted) {
    return "aborted";
  }
  if (state.timedOut) {
    return "timeout";
  }
  if (spawnFailed || state.overflow) {
    return "error";
  }
  if (code === 0) {
    return "success";
  }
  return code === 2 ? "blocked" : "error";
}

export function createCommandExecutor(
  deps: CommandExecutorDeps = {},
): HookExecutor {
  const spawnFn = deps.spawn ?? spawn;
  const windows = (deps.platform ?? process.platform) === "win32";
  const kill = deps.kill ?? killProcessGroup;
  return async (input) => {
    if (input.signal?.aborted) {
      return { outcome: "aborted", exitCode: null, stdout: "", stderr: "" };
    }
    const file = windows ? deps.env?.ComSpec || "cmd.exe" : HOOK_SHELL;
    const args = windows
      ? ["/d", "/s", "/c", input.def.target]
      : ["-c", input.def.target];
    const child = spawnFn(file, args, {
      cwd: input.cwd,
      env: input.env,
      detached: !windows,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return settleChild(child as unknown as KillableWithStreams, input, kill);
  };
}

interface KillableWithStreams extends Killable {
  stdin: {
    end: (data: string) => void;
    on: (event: "error", listener: () => void) => void;
    destroy?: () => void;
  } | null;
  stdout: {
    on: (event: "data", listener: (chunk: Buffer) => void) => void;
    destroy?: () => void;
  } | null;
  stderr: {
    on: (event: "data", listener: (chunk: Buffer) => void) => void;
    destroy?: () => void;
  } | null;
  on: (
    event: "error" | "exit" | "close",
    listener: (arg?: unknown) => void,
  ) => void;
}

function settleChild(
  child: KillableWithStreams,
  input: HookExecutionInput,
  kill: (child: Killable) => void,
): Promise<HookExecResult> {
  return new Promise((resolve) => {
    const state: RunState = {
      timedOut: false,
      aborted: false,
      overflow: false,
      settled: false,
    };
    const out = createCollector();
    const err = createCollector();
    const stop = () => kill(child);
    const onAbort = () => {
      state.aborted = true;
      stop();
    };
    // exit 事件带来的退出码——宽限到期强制结算时用它（close 没来过）
    let exitCode: number | null = null;
    // 进程是否已 exit：已按时 exit 而 close 被孙进程拖住时，超时点不得
    // 误置 timedOut——该 hook 实际按时结束，宽限到期按真实结果结算（修复轮二）
    let exited = false;
    let graceTimer: NodeJS.Timeout | undefined;
    const finish = (code: number | null, spawnError?: Error) => {
      if (state.settled) {
        return;
      }
      state.settled = true;
      clearTimeout(timer);
      if (graceTimer !== undefined) {
        clearTimeout(graceTimer);
      }
      input.signal?.removeEventListener("abort", onAbort);
      const note = state.overflow ? OVERFLOW_NOTE : "";
      resolve({
        outcome: outcomeOf(code, state, spawnError !== undefined),
        exitCode: code,
        stdout: out.text(),
        stderr: (spawnError?.message ?? "") + err.text() + note,
      });
    };
    // 宽限到期 stdio 仍未关（孙进程持有管道，R37）——销毁三条流、丢弃此后
    // 到达的输出，按 exit 码强制结算
    const forceSettle = () => {
      child.stdin?.destroy?.();
      child.stdout?.destroy?.();
      child.stderr?.destroy?.();
      finish(exitCode);
    };
    const timer = setTimeout(() => {
      if (exited) {
        return;
      }
      state.timedOut = true;
      stop();
    }, input.def.timeoutMs);
    input.signal?.addEventListener("abort", onAbort, { once: true });
    const collect =
      (target: ReturnType<typeof createCollector>) => (chunk: Buffer) => {
        if (state.settled) {
          return;
        }
        if (target.push(chunk) && !state.overflow) {
          state.overflow = true;
          stop();
        }
      };
    child.stdout?.on("data", collect(out));
    child.stderr?.on("data", collect(err));
    // 子进程不读 stdin 即退出：EPIPE 不当错误
    child.stdin?.on("error", () => {});
    child.stdin?.end(input.payload);
    child.on("error", (error) => finish(null, error as Error));
    child.on("exit", (code) => {
      exited = true;
      exitCode = typeof code === "number" ? code : null;
      if (!state.settled && graceTimer === undefined) {
        graceTimer = setTimeout(forceSettle, HOOK_EXIT_GRACE_MS);
      }
    });
    child.on("close", (code) => finish(typeof code === "number" ? code : null));
  });
}
