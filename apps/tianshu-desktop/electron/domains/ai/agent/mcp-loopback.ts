/**
 * B1 MCP OAuth 批（Task 2）：一次性 loopback 回调 server——OAuth 授权码
 * 流的 redirect_uri 落点。随机端口、仅绑 127.0.0.1（webhook-server 先例
 * 写法）；GET /callback?code=&state= 校验 state（防 CSRF 换码——SDK auth()
 * 的 state() 钩子出的值）后一次性兑现并关停；10 分钟无回调超时自毁。
 * 生命周期：授权会话期内存在，完成/超时/主动 close 即关。
 */
import http from "node:http";

/** 授权回调等待上限（plan 约束：10 分钟） */
export const MCP_LOOPBACK_TIMEOUT_MS = 10 * 60 * 1000;

export interface McpLoopbackCallback {
  code: string;
  state: string;
}

export interface McpLoopbackServer {
  /** 授权请求 redirect_uri（http://127.0.0.1:<随机端口>/callback） */
  readonly redirectUrl: string;
  /** 等待授权回调（state 校验内建；超时/关停拒绝） */
  waitForCode(): Promise<McpLoopbackCallback>;
  /** 主动关停（幂等；挂起的 waitForCode 拒绝） */
  close(): Promise<void>;
}

/** 响应收口：授权完成页/错误提示统一短文本 */
function reply(res: http.ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

/**
 * 启动一次性 loopback server。expectedState 为本次授权的 state 随机值
 * （randomOAuthState 生成，随授权 URL 下发、回调时比对）。
 */
export function startMcpLoopbackServer(opts: {
  expectedState: string;
  timeoutMs?: number;
}): Promise<McpLoopbackServer> {
  const timeoutMs = opts.timeoutMs ?? MCP_LOOPBACK_TIMEOUT_MS;
  // 状态面先于 createServer 声明（请求 handler 与 listen 回调同闭包可见）
  let waiters: Array<{
    resolve: (value: McpLoopbackCallback) => void;
    reject: (reason: Error) => void;
  }> = [];
  let outcome:
    | { ok: true; callback: McpLoopbackCallback }
    | { ok: false; error: Error }
    | undefined;
  let server: http.Server | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function closeServer(): Promise<void> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const current = server;
    if (!current || !current.listening) {
      return Promise.resolve();
    }
    // closeAllConnections：close 只停听不断 keep-alive 挂起连接
    //（webhook-server 同款）
    current.closeAllConnections?.();
    return new Promise((done) => current.close(() => done()));
  }

  function settle(
    error: Error | undefined,
    callback?: McpLoopbackCallback,
  ): void {
    if (outcome) return;
    outcome = error
      ? { ok: false, error }
      : { ok: true, callback: callback as McpLoopbackCallback };
    const current = waiters;
    waiters = [];
    for (const waiter of current) {
      if (error) {
        waiter.reject(error);
      } else {
        waiter.resolve(callback as McpLoopbackCallback);
      }
    }
    void closeServer();
  }

  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method !== "GET" || url.pathname !== "/callback") {
          reply(res, 404, "not found");
          return;
        }
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) {
          // 参数缺失：换码不可进行，等待正确回调（授权服务器异常重定向等）
          reply(res, 400, "缺少 code/state 参数");
          return;
        }
        if (state !== opts.expectedState) {
          // CSRF 换码防御：state 不符拒绝，不兑现（仍等待本会话回调）
          reply(res, 400, "state 校验失败");
          return;
        }
        // 兑现挂在响应冲刷后（finish/close 先到者触发）：closeAllConnections
        // 会杀未冲刷连接，直接 settle 会让授权成功页 fetch 悬挂
        const done = () => settle(undefined, { code, state });
        res.once("finish", done);
        res.once("close", done);
        reply(res, 200, "授权成功，请返回 Tianshu。");
      })().catch(() => {
        if (!res.headersSent) {
          reply(res, 500, "internal");
        } else {
          res.end();
        }
      });
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server!.address() as { port: number }).port;
      timer = setTimeout(
        () =>
          settle(new Error("MCP_OAUTH_TIMEOUT: 授权回调等待超时（10 分钟）")),
        timeoutMs,
      );
      resolve({
        redirectUrl: `http://127.0.0.1:${port}/callback`,
        waitForCode: () =>
          new Promise<McpLoopbackCallback>((resolveWait, rejectWait) => {
            if (outcome?.ok) {
              resolveWait(outcome.callback);
            } else if (outcome && !outcome.ok) {
              rejectWait(outcome.error);
            } else {
              waiters.push({ resolve: resolveWait, reject: rejectWait });
            }
          }),
        close: async () => {
          settle(new Error("MCP_OAUTH_ABORTED: loopback server 已关停"));
          await closeServer();
        },
      });
    });
  });
}
