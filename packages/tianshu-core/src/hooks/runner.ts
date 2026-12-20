/**
 * runHooks：同事件多 hook 并行执行并合并决议（HK 批，spec 2026-12-19 §5.6）。
 * 执行器注入（命令 / HTTP 由宿主装配）；本模块 fail-open——执行器抛错或缺席
 * 按非阻断错误结算，runHooks 自身永不 reject（载荷不可序列化 = 空决议、零执行）。
 * `async: true` 的定义后台执行、不等待，输出不生效、结算后只经 onResult 记录。
 */
import type { HookDefinition, HookType } from "./config";
import {
  EMPTY_HOOK_DECISION,
  mergeHookResults,
  parseHookResult,
  type HookDecision,
  type HookExecResult,
  type HookRawResult,
  type HookResult,
} from "./output";

export type HookExecutor = (
  input: HookExecutionInput,
) => Promise<HookExecResult>;

export interface HookExecutionInput {
  def: HookDefinition;
  /** 载荷 JSON 字符串（stdin / 请求体） */
  payload: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export interface RunHooksOptions {
  /** 同一事件的定义，按作用域序 */
  defs: readonly HookDefinition[];
  payload: Record<string, unknown>;
  cwd: string;
  env: NodeJS.ProcessEnv;
  executors: Record<HookType, HookExecutor>;
  signal?: AbortSignal;
  /** 每个结算的运行（transcript hook 行 / 近期运行） */
  onResult?: (result: HookResult) => void;
}

export async function runHooks(
  options: RunHooksOptions,
): Promise<HookDecision> {
  if (options.signal?.aborted) {
    return EMPTY_HOOK_DECISION;
  }
  let payload: string;
  try {
    payload = JSON.stringify(options.payload);
  } catch {
    // 「永不 reject」闭合到入口（载荷不可序列化 = 无决议，fail-open）
    return EMPTY_HOOK_DECISION;
  }
  const awaited: HookDefinition[] = [];
  for (const def of options.defs) {
    if (def.async) {
      void executeOne(def, payload, options)
        .then((result) => report(options, result))
        .catch(noop);
    } else {
      awaited.push(def);
    }
  }
  if (awaited.length === 0) {
    return EMPTY_HOOK_DECISION;
  }
  const results = await Promise.all(
    awaited.map((def) => executeOne(def, payload, options)),
  );
  for (const result of results) {
    report(options, result);
  }
  return mergeHookResults(results);
}

function noop(): void {
  // async 定义链路的兜底：report 已吞记录回调的错，这里再兜 executeOne 自身
}

/** 上报助手：记录回调同步抛与异步 reject 都吞掉——不影响主流程、不外泄
 *  unhandledRejection（同步与 async 路径共用，修复轮二） */
function report(options: RunHooksOptions, result: HookResult): void {
  try {
    Promise.resolve(options.onResult?.(result)).catch(noop);
  } catch {
    // 吞同步抛——hook 运行记录的失败不拖垮主流程
  }
}

async function executeOne(
  def: HookDefinition,
  payload: string,
  options: RunHooksOptions,
): Promise<HookResult> {
  const startedAt = Date.now();
  const executor = options.executors[def.type];
  const raw = executor
    ? await settle(
        executor,
        {
          def,
          payload,
          cwd: options.cwd,
          env: options.env,
          signal: options.signal,
        },
        startedAt,
      )
    : failed(def, startedAt, `缺少 ${def.type} 类执行器`);
  return parseHookResult(def.event, raw);
}

async function settle(
  executor: HookExecutor,
  input: HookExecutionInput,
  startedAt: number,
): Promise<HookRawResult> {
  try {
    const result = await executor(input);
    return { ...result, def: input.def, durationMs: Date.now() - startedAt };
  } catch (error) {
    return failed(
      input.def,
      startedAt,
      error instanceof Error ? error.message : String(error),
    );
  }
}

function failed(
  def: HookDefinition,
  startedAt: number,
  message: string,
): HookRawResult {
  return {
    def,
    outcome: "error",
    exitCode: null,
    stdout: "",
    stderr: message,
    durationMs: Date.now() - startedAt,
  };
}
