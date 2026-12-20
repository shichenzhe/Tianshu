/**
 * hook HTTP 执行器（HK 批，spec 2026-12-19 §5.7）：`fetch(url, { method: "POST",
 * headers, body })`——请求体为载荷 JSON；AbortController 合并超时与外部中止
 * 信号；响应体 256 KB（getReader 流式限长，裁定 R39）；2xx 成功、4xx·5xx
 * 阻断（响应体作 stderr）、其余状态非阻断错误；不跟随重定向（redirect:
 * "error"，裁定 R38——已批准 URL 不得经 307/308 把载荷发往别的主机）。只用
 * 全局 fetch（不引 undici Agent——与内嵌 fetch 须同源）。
 * 请求头：配置头优先；header 值里的 `${VAR}` 在此刻才取自 hook 子进程环境
 * （批准闸之后解析，不进指纹——裁定 R29），任一变量未设置即以 error 结算、不发送。
 */
import { truncateHookText } from "./events";
import type { HookExitOutcome } from "./output";
import type { HookExecutor } from "./runner";

export const HOOK_HTTP_BODY_LIMIT = 256 * 1024;

export interface HttpExecutorDeps {
  fetch?: typeof fetch;
}

function statusOutcome(status: number): HookExitOutcome {
  if (status >= 200 && status < 300) {
    return "success";
  }
  return status >= 400 && status < 600 ? "blocked" : "error";
}

/** 响应体流式限长（裁定 R39）：按字节累计，将超上限即 cancel 不再读；
 *  截断时尾部带字节口径标记。body 为 null（空体状态等）回退 text() 截断 */
async function readBody(response: Response): Promise<string> {
  if (response.body === null) {
    return truncateHookText(await response.text(), HOOK_HTTP_BODY_LIMIT);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    bytes += value.byteLength;
    if (bytes > HOOK_HTTP_BODY_LIMIT) {
      await reader.cancel();
      return (
        text +
        decoder.decode() +
        `\n…[truncated at ${HOOK_HTTP_BODY_LIMIT} bytes]`
      );
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const CONTENT_TYPE = "application/json";

type ResolvedHeaders =
  { headers: Record<string, string> } | { missing: string[] };

/** 请求头：配置头优先；配置自带 content-type（大小写不敏感）时不覆盖 */
function resolveHeaders(
  configured: Record<string, string> | null,
  env: Record<string, string | undefined>,
): ResolvedHeaders {
  const expanded = expandHeaderEnv(configured ?? {}, env);
  if (expanded.missing.length > 0) {
    return { missing: expanded.missing };
  }
  const names = Object.keys(expanded.headers).map((name) => name.toLowerCase());
  return {
    headers: {
      ...expanded.headers,
      ...(names.includes("content-type")
        ? {}
        : { "content-type": CONTENT_TYPE }),
    },
  };
}

/** header 值里的 `${VAR}` 取自 env（裁定 R29：批准闸之后解析，不进指纹）；
 *  未设置的变量记入 missing（值先置空——调用方不发送） */
export function expandHeaderEnv(
  headers: Record<string, string>,
  env: Record<string, string | undefined>,
): { headers: Record<string, string>; missing: string[] } {
  const missing = new Set<string>();
  const expanded = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      value.replace(
        /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g,
        (_match, name: string) => {
          const found = env[name];
          if (found === undefined) {
            missing.add(name);
            return "";
          }
          return found;
        },
      ),
    ]),
  );
  return { headers: expanded, missing: [...missing] };
}

export function createHttpExecutor(deps: HttpExecutorDeps = {}): HookExecutor {
  const fetchFn = deps.fetch ?? fetch;
  return async (input) => {
    if (input.signal?.aborted) {
      return { outcome: "aborted", exitCode: null, stdout: "", stderr: "" };
    }
    const resolved = resolveHeaders(input.def.headers, input.env);
    if ("missing" in resolved) {
      return {
        outcome: "error",
        exitCode: null,
        stdout: "",
        stderr: `环境变量未设置：${resolved.missing.join(", ")}`,
      };
    }
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    input.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, input.def.timeoutMs);
    try {
      const response = await fetchFn(input.def.target, {
        method: "POST",
        headers: resolved.headers,
        body: input.payload,
        redirect: "error",
        signal: controller.signal,
      });
      const body = await readBody(response);
      const outcome = statusOutcome(response.status);
      return {
        outcome,
        exitCode: response.status,
        stdout: outcome === "success" ? body : "",
        stderr: outcome === "success" ? "" : body,
      };
    } catch (error) {
      if (input.signal?.aborted) {
        return { outcome: "aborted", exitCode: null, stdout: "", stderr: "" };
      }
      return timedOut
        ? { outcome: "timeout", exitCode: null, stdout: "", stderr: "" }
        : {
            outcome: "error",
            exitCode: null,
            stdout: "",
            stderr: error instanceof Error ? error.message : String(error),
          };
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
    }
  };
}
