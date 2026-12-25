/** code 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler, type NodeResult } from "../../graph-compiler";
import { GraphInputValue } from "../../graph-inputs";
import { renderNodePrompt } from "../../graph-prompt";
import { type CodeNode } from "../../graph-schema";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  GraphNodeFailure,
  classifyCodeFailure,
  clipDetail,
  codeBranchOutcome,
  ERROR_DETAIL_LIMIT,
  retryAsync,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
  type NodeOutput,
} from "../node-support";
import { createTailKeeper } from "./output-collector";

/** 代码节点解释器映射（python 缺省 python，节点 pythonCommand 可切
 * python3；无内嵌运行时，缺装报 interpreter_missing 引导） */
export const INTERPRETERS: Record<CodeNode["language"], string> = {
  nodejs: "node",
  python: "python",
  bash: "bash",
};

export const SCRIPT_SUFFIX: Record<CodeNode["language"], string> = {
  nodejs: "mjs",
  python: "py",
  bash: "sh",
};

/** 代码输出收集上限（stdout / stderr 各自 64KB）：stdout 超出即丢弃后续；
 * stderr 超出留首尾并标注省略了多少（output-collector） */
export const CODE_OUTPUT_LIMIT = 64 * 1024;

export interface CodeRunOutcome {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  aborted: boolean;
  spawnErrorCode?: string;
}

/** 代码节点 handler：模板替换（复用 renderNodePrompt，{{input.x}}/
 * {{nodes.*.output}} 零学习成本）→ 解释器过 commandGate（无人值守 ask 即拒，
 * 与 bash 同语义）→ 临时文件 spawn（避开 -c 注入面）→ stdout 即
 * 节点 output（branch 模式末行作路由标签）；stdin 注入完整 {inputs,
 * nodes} JSON 供脚本自行解析 */
export function makeCodeNodeHandler(
  node: CodeNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    let script = node.script;
    try {
      script = renderNodePrompt(node.script, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const stdout = await retryAsync(
        () => runCodeScript(node, ctx, script, state),
        node.retries,
      );
      const done: NodeOutput =
        node.outputMode === "branch"
          ? codeBranchOutcome(node, stdout)
          : { output: stdout };
      await writeNodeRecord(ctx, node, script, done.output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, done));
      return toNodeUpdate(node.id, done);
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, script, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

export async function runCodeScript(
  node: CodeNode,
  ctx: NodeContext,
  script: string,
  state: {
    inputs: Record<string, GraphInputValue>;
    nodes: Record<string, NodeResult>;
  },
): Promise<string> {
  // python 命令节点级可配（pythonCommand，缺省 python）；?? 兜底防
  // 调用方绕过 schema parse 直构节点对象
  const interpreter =
    node.language === "python"
      ? (node.pythonCommand ?? "python")
      : INTERPRETERS[node.language];
  const decision = graphExecutor().commandGate(interpreter);
  if (decision === "block" || decision === "ask") {
    throw new GraphNodeFailure(
      node.id,
      "code_command_blocked",
      `解释器被命令安全策略禁止: ${interpreter}`,
    );
  }
  // 权限模式门（评审 I-1）：代码节点等价 write 类操作——default 任务的
  // default 决策不放行（对齐 bash 无人值守审批拒绝语义），仅
  // 命令门显式 allow 名单或已授权上下文（试运行/full 任务）可执行
  if (decision !== "allow" && !ctx.codeAuthorized) {
    throw new GraphNodeFailure(
      node.id,
      "code_permission_denied",
      "代码节点需要任务开启「允许完全访问」，或在设置-安全中心命令名单放行解释器（bash/python/node）——放行脚本内命令（如 git）无效，脚本以解释器整段执行",
    );
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "tianshu-code-"));
  const file = path.join(dir, `script.${SCRIPT_SUFFIX[node.language]}`);
  try {
    await writeFile(file, script, "utf-8");
    const outcome = await execScript(interpreter, file, {
      cwd: ctx.workspacePath ?? os.tmpdir(),
      timeoutMs: node.timeoutMs ?? 30_000,
      signal: ctx.abort,
      stdin: JSON.stringify({ inputs: state.inputs, nodes: state.nodes }),
    });
    const code = classifyCodeFailure(outcome);
    if (code) {
      const message =
        code === "interpreter_missing"
          ? `解释器未安装或不可用: ${interpreter}`
          : `${interpreter} 退出异常（exit=${outcome.exitCode}）`;
      throw new GraphNodeFailure(
        node.id,
        code,
        message,
        // 完整 stderr 进 detail（trace/消息可查全貌）：图运行里留 4096
        // 字符；即席执行（单节点测试，runId 为空）取满收集上限 64KB
        outcome.stderr !== ""
          ? clipDetail(
              outcome.stderr,
              ctx.runId === null ? CODE_OUTPUT_LIMIT : ERROR_DETAIL_LIMIT,
            )
          : undefined,
      );
    }
    return outcome.stdout;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function execScript(
  interpreter: string,
  file: string,
  opts: { cwd: string; timeoutMs: number; signal: AbortSignal; stdin: string },
): Promise<CodeRunOutcome> {
  return new Promise((resolve) => {
    const outcome: CodeRunOutcome = {
      stdout: "",
      stderr: "",
      exitCode: -1,
      timedOut: false,
      aborted: false,
    };
    const errTail = createTailKeeper(CODE_OUTPUT_LIMIT);
    // detached + 进程组击杀：脚本解释器（bash 等）会 fork 子进程，单杀
    // 主进程后孤儿持有 stdio 管道，close 要等孤儿童自然退出——超时/中止
    // 必须杀整组（win32 无负 pid，退回单杀）
    const child = spawn(interpreter, [file], {
      cwd: opts.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const killGroup = () => {
      if (process.platform === "win32" || !child.pid) {
        child.kill("SIGKILL");
        return;
      }
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const settle = () => {
      clearTimeout(timer);
      opts.signal.removeEventListener("abort", killGroup);
      outcome.stderr = errTail.text();
    };
    const timer = setTimeout(() => {
      outcome.timedOut = true;
      killGroup();
    }, opts.timeoutMs);
    opts.signal.addEventListener("abort", killGroup, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => {
      if (outcome.stdout.length < CODE_OUTPUT_LIMIT) {
        outcome.stdout += chunk.toString();
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => errTail.push(chunk.toString()));
    // 子进程先死（超时击杀/解释器缺失）后写 stdin 触发 EPIPE——流错误
    // 无监听器会升级为进程级未捕获异常，全部吞掉（结果经 close 归口）
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      stream?.on("error", () => {});
    }
    child.on("error", (err: NodeJS.ErrnoException) => {
      settle();
      outcome.spawnErrorCode = err.code;
      if (opts.signal.aborted) {
        outcome.aborted = true;
      }
      resolve(outcome);
    });
    child.on("close", (code) => {
      settle();
      outcome.exitCode = code ?? -1;
      outcome.aborted = opts.signal.aborted;
      resolve(outcome);
    });
    child.stdin?.end(opts.stdin);
  });
}
