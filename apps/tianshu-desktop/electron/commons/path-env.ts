/**
 * GUI 进程 PATH 补齐：unix（macOS/Linux）打包应用由 launchd（或桌面启动器）
 * 拉起、dev 态由 IDE 拉起时，PATH 仅有系统默认目录，不加载 ~/.zprofile 等
 * 用户 shell 配置——Homebrew/nvm/~/.local/bin 安装的命令对 bash / 代码节点
 * 全部不可见（spawn ENOENT）。以登录非交互 shell 取回用户 PATH 前置合并；
 * 任何失败保留原值（fail-safe）。
 * win32 跳过：GUI 进程 PATH 的真源是注册表（User + Machine Environment），
 * 安装器写入用户 PATH 的工具本就可见；shell profile（PowerShell $PROFILE）
 * 是会话级、不进注册表，探测无增益。缺 PATH 仅发生在「安装器刚写注册表、
 * explorer 未刷新」的瞬时窗口（重启应用即好），不值得注册表兜底
 */
import { spawn } from "node:child_process";
import path from "node:path";

const SHELL_PROBE_TIMEOUT_MS = 5_000;
/** 探测输出收集上限：合法 PATH 远小于此，防失控 shell 刷爆内存 */
const PROBE_OUT_LIMIT = 64 * 1024;

/** 合法 PATH 值：由绝对路径段组成（允许空段）——防 shell 启动杂音混入 */
export function isValidPathValue(value: string): boolean {
  if (!value) return false;
  return value
    .split(path.delimiter)
    .every((seg) => seg === "" || seg.startsWith("/"));
}

/** 去重合并：探测量在前、原 PATH 兜底，保持首次出现顺序 */
export function mergePathEntries(probed: string, original: string): string {
  const segments = [
    ...probed.split(path.delimiter),
    ...original.split(path.delimiter),
  ];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const seg of segments) {
    if (seg && !seen.has(seg)) {
      seen.add(seg);
      merged.push(seg);
    }
  }
  return merged.join(path.delimiter);
}

/** 探测子进程整组 SIGKILL：rc 可能 fork 子进程并持有 stdout 管道，
 * 单杀 shell 本体后孤儿拖住管道 EOF；detached 成组首后整组击杀
 * （win32 无负 pid，但本路径 win32 不可达——入口早退） */
function killProbeGroup(child: ReturnType<typeof spawn>): void {
  if (child.pid && process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  } else {
    child.kill("SIGKILL");
  }
}

/** 登录 shell 探测用户 PATH（login 非交互，加载 .zprofile/.bash_profile——
 * 用户 PATH 的常规注入地，亚秒返回；**不带 -i**：交互 rc（.zshrc 族）对
 * 无 TTY 环境敏感，实测稳定 >60s 才吐结果）。超时整组 SIGKILL 兜底后
 * resolve undefined（fail-safe 保留原 PATH） */
function probeShellPath(
  shell: string,
  timeoutMs: number,
): Promise<string | undefined> {
  // fish 的 $PATH 是空格分隔列表，echo 输出非冒号形态，须用 string join
  const args =
    path.basename(shell) === "fish"
      ? ["-l", "-c", "string join : $PATH"]
      : ["-lc", "echo $PATH"];
  return new Promise((resolve) => {
    const child = spawn(shell, args, {
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let out = "";
    const timer = setTimeout(() => killProbeGroup(child), timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (out.length < PROBE_OUT_LIMIT) out += chunk.toString();
    });
    // 子进程先死后写 stdin 触发 EPIPE——流错误吞掉（结果经 close 归口）
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      stream?.on("error", () => {});
    }
    child.on("error", () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const value = out.trim();
      resolve(isValidPathValue(value) ? value : undefined);
    });
  });
}

/** 入口：win32 的 GUI 进程继承系统注册表 PATH（真源），无此问题，跳过；
 * probeTimeoutMs 仅测试注入（缺省 5s）。unix 恒有效——dev 态从 IDE 拉起
 * 同样缺用户 PATH（调用点 main.ts 顶层 await，任何子进程 spawn 前） */
export async function fixPathForGuiProcess(
  probeTimeoutMs?: number,
): Promise<void> {
  if (process.platform === "win32") return;
  const shell = process.env.SHELL;
  if (!shell) return;
  const probed = await probeShellPath(
    shell,
    probeTimeoutMs ?? SHELL_PROBE_TIMEOUT_MS,
  );
  if (!probed) return;
  process.env.PATH = mergePathEntries(probed, process.env.PATH ?? "");
}
