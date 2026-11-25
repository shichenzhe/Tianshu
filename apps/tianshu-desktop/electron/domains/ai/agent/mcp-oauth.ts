/**
 * B1 MCP OAuth 批（Task 2/3）：SDK OAuthClientProvider 工厂 + 连接编排。
 * - makeOAuthProvider：全授权态（clientInformation/tokens/codeVerifier）
 *   映射 mcpServer.oauthToken 密封列（mcp-oauth-store）；授权跳转经
 *   onRedirect 回调上抛。半完成授权态（仅 codeVerifier）跨进程重启可
 *   恢复：下次授权流重新生成 verifier 覆写，不清库不锁死。
 * - connectHttpOAuth：authProvider 连接编排——SDK transport 内建 auth()
 *   （RFC 9728 发现 → DCR → PKCE；token 过期走刷新不经浏览器），401 需
 *   授权时 redirectToAuthorization 触达 onRedirect（shell.openExternal +
 *   http(s)/网络门校验）并抛 UnauthorizedError → 等 loopback 回调（state
 *   校验内建）→ transport.finishAuth 换码落库 → 同 transport 重连一次。
 *   并发授权去重：authInFlight 按 serverId 守卫，等待方在首流程 settle
 *   后以最新落库授权态非交互重试（不开第二个浏览器）。
 */
import { randomBytes } from "node:crypto";
import { shell } from "electron";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { McpOAuthState } from "../mcp/mcp-oauth-store";
import { readOAuthTokenById, writeOAuthToken } from "../mcp/mcp-oauth-store";
import { startMcpLoopbackServer } from "./mcp-loopback";
import type { McpLoopbackServer } from "./mcp-loopback";
import { assertMcpHttpUrlAllowed } from "./mcp-manager";
import type { McpClientLike } from "./mcp-manager";

/** 授权 state 随机值（128bit hex——随授权 URL 下发、loopback 回调比对） */
export function randomOAuthState(): string {
  return randomBytes(16).toString("hex");
}

/** provider 挂靠的 server 行最小面（McpServerConfig 结构子集） */
export interface McpOAuthRow {
  id: number;
  name: string;
  /** 已有授权态（parseMcpRow 自解封的 oauthToken 列） */
  oauthState?: McpOAuthState;
}

export interface MakeOAuthProviderOptions {
  /** loopback redirect_uri（授权会话期内有效） */
  redirectUrl: string;
  /** 本次授权 state（randomOAuthState 生成；loopback 校验共用同值） */
  state: string;
  /** 授权页跳转钩子（SDK auth() 构造完授权 URL 后回调） */
  onRedirect: (url: URL) => void | Promise<void>;
}

/** provider 本体 + 授权会话收口（flow settle 后 redirect 不可达） */
export type McpOAuthProvider = OAuthClientProvider & {
  /** 授权会话结束（连接流程 settle）：后续 redirectToAuthorization 抛错 */
  settle(): void;
};

/** 在途刷新窗口的兜底时限（刷新 HTTP 挂死时防后续 auth 链死等） */
const REFRESH_WINDOW_TIMEOUT_MS = 30_000;

/**
 * 构造 OAuthClientProvider：内存持有当前授权态副本，写方法合并后整体
 * 密封落库（writeOAuthToken）。SDK 在 401/token 过期时经本面读取与刷新。
 *
 * 刷新单飞（B1 review 修复波）：SDK auth() 刷新链的调用序为
 * clientInformation() 紧随 tokens()（普通请求头构造只读 tokens）——
 * provider 据此识别刷新候选读：首个读取开「在途刷新窗口」，窗口内并发
 * 到来的后续刷新读 await 同一 promise（saveTokens/redirect/settle/超时
 * 收口），旧 refresh_token 只被发出去一次——防 rotating-refresh AS 上
 * 同 token 并发刷新触发整族吊销。
 */
export function makeOAuthProvider(
  row: McpOAuthRow,
  opts: MakeOAuthProviderOptions,
): McpOAuthProvider {
  // 副本隔离：不改动调用方传入的 oauthState 对象
  const state: McpOAuthState = { ...row.oauthState };
  const persist = (): Promise<void> => writeOAuthToken(row.id, state);

  // auth() 链上下文标记：clientInformation() 置位，紧随的 tokens() 消费
  let authChainRead = false;
  // 在途刷新窗口（resolve 后等待方放行重读最新 tokens）
  let refreshWindow: {
    done: Promise<void>;
    resolve: () => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  // 授权会话已收口（connectHttpOAuth 流程结束）
  let settled = false;

  const closeRefreshWindow = (): void => {
    if (refreshWindow) {
      clearTimeout(refreshWindow.timer);
      refreshWindow.resolve();
      refreshWindow = null;
    }
  };

  const openRefreshWindow = (): void => {
    let resolve!: () => void;
    const done = new Promise<void>((r) => (resolve = r));
    const timer = setTimeout(closeRefreshWindow, REFRESH_WINDOW_TIMEOUT_MS);
    // 不阻塞进程退出/测试收尾
    timer.unref?.();
    refreshWindow = { done, resolve, timer };
  };

  const provider: McpOAuthProvider = {
    get redirectUrl(): string {
      return opts.redirectUrl;
    },
    get clientMetadata() {
      return {
        client_name: "Tianshu",
        redirect_uris: [opts.redirectUrl],
      };
    },
    state: () => opts.state,
    clientInformation: async () => {
      authChainRead = true;
      return state.clientInformation;
    },
    saveClientInformation: async (clientInformation) => {
      state.clientInformation = clientInformation;
      await persist();
    },
    tokens: async () => {
      const authDriven = authChainRead;
      authChainRead = false;
      if (authDriven && refreshWindow) {
        // 在途刷新：等其落地（saveTokens/redirect/settle/超时）再读最新值
        await refreshWindow.done;
      } else if (authDriven) {
        openRefreshWindow();
      }
      // 普通 header 读不等待（带旧 token 401 后自会进单飞链）
      return state.tokens;
    },
    saveTokens: async (tokens) => {
      state.tokens = tokens;
      // 落库时刻随写（oauthSummary 过期判定源）
      state.tokensSavedAt = Date.now();
      closeRefreshWindow();
      await persist();
    },
    saveCodeVerifier: async (codeVerifier) => {
      state.codeVerifier = codeVerifier;
      await persist();
    },
    codeVerifier: async () => state.codeVerifier ?? "",
    redirectToAuthorization: async (url: URL) => {
      // 交互分支不再有刷新落地：关窗口防后续刷新读死等
      closeRefreshWindow();
      if (settled) {
        // flow 已结束（loopback 已关）：授权码无处可回，开浏览器只会得到
        // 死胡同页——拒绝并引导重连重新授权
        throw new Error(
          "MCP_OAUTH_SESSION_CLOSED: 授权会话已结束，请重连该服务重新授权",
        );
      }
      await opts.onRedirect(url);
    },
    settle: () => {
      settled = true;
      closeRefreshWindow();
    },
  };
  return provider;
}

// ---------------------------------------------------------------------------
// Task 3：连接编排（createDefaultClient 的 OAuth 增量分支）

/** 连接编排行（McpServerConfig 结构子集——url/headers 供 transport 构造） */
export interface McpOauthConnectRow extends McpOAuthRow {
  url?: string;
  headers?: Record<string, string>;
}

/** 一次连接尝试句柄：connect 可重入（重连=同 transport 新 Client） */
export interface OAuthAttempt {
  connect(): Promise<McpClientLike>;
  finishAuth(code: string): Promise<void>;
}

/** 编排注入面（生产默认实现触真实 SDK/loopback/shell；单测全替身） */
export interface OAuthConnectIo {
  startLoopback(expectedState: string): Promise<McpLoopbackServer>;
  openExternal(url: string): Promise<void>;
  newAttempt(provider: OAuthClientProvider): OAuthAttempt;
}

/** 授权页打开：http(s) 形态校验 + 网络门（assertMcpHttpUrlAllowed）+ 系统浏览器 */
export async function openAuthorizationPage(url: string | URL): Promise<void> {
  const raw = String(url);
  if (!/^https?:\/\//i.test(raw)) {
    throw new Error(`MCP_OAUTH_URL_INVALID: 授权页地址必须为 http(s)：${raw}`);
  }
  assertMcpHttpUrlAllowed(raw);
  await shell.openExternal(raw);
}

/**
 * OAuth 分支请求头归一（B1 review 修复波）：剥离静态 Authorization 键
 * （大小写不敏感）——SDK _commonHeaders 的 merge 顺序 extraHeaders 后置，
 * 残留静态头会覆盖 provider 注入的 Bearer token，授权形同虚设。非
 * Authorization 头保留（静态自定义头与 OAuth 共存）。
 */
export function oauthRequestHeaders(
  headers?: Record<string, string>,
): Record<string, string> {
  if (!headers) return {};
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== "authorization") {
      kept[key] = value;
    }
  }
  return kept;
}

/** 生产 io：真实 SDK transport/Client + loopback + shell */
function makeDefaultIo(row: McpOauthConnectRow): OAuthConnectIo {
  const buildTransport = (provider: OAuthClientProvider) =>
    new StreamableHTTPClientTransport(new URL(row.url!), {
      requestInit: { headers: oauthRequestHeaders(row.headers) },
      authProvider: provider,
    });
  const connectTransport = async (
    transport: StreamableHTTPClientTransport,
  ): Promise<McpClientLike> => {
    const client = new Client({ name: "tianshu", version: "1.0.0" });
    await client.connect(transport);
    return client as McpClientLike;
  };
  return {
    startLoopback: (expectedState) => startMcpLoopbackServer({ expectedState }),
    openExternal: (url) => openAuthorizationPage(url),
    newAttempt: (provider) => {
      const transport = buildTransport(provider);
      return {
        // 重连一次 = 同 transport（finishAuth 后 tokens 已入 provider）新 Client
        connect: () => connectTransport(transport),
        finishAuth: (code) => transport.finishAuth(code),
      };
    },
  };
}

/** 并发授权守卫：serverId → 在途授权流程（等待方复用其 settle 后的落库态） */
const authInFlight = new Map<number, Promise<unknown>>();

/** 非交互等待方的 redirect_uri 占位（不落授权请求——onRedirect 为 no-op） */
const NON_INTERACTIVE_REDIRECT = "http://127.0.0.1:9/callback";

/** 授权待办错误标记（manager connect 记 authRequired 位——reconnect 即授权入口） */
function tagAuthRequired(e: unknown): unknown {
  if (e instanceof Error) {
    (e as { mcpOAuth?: boolean }).mcpOAuth = true;
  }
  return e;
}

/**
 * OAuth 增量连接编排（createDefaultClient http+oauthState 分支）。
 * 代际/并发守卫：同 server 并发触达时仅首个流程开浏览器，等待方待其
 * settle 后以 readOAuthTokenById 现读落库授权态非交互重试一次。
 */
export async function connectHttpOAuth(
  row: McpOauthConnectRow,
  io: OAuthConnectIo = makeDefaultIo(row),
): Promise<McpClientLike> {
  const inflight = authInFlight.get(row.id);
  if (inflight) {
    await inflight.catch(() => undefined);
    const fresh = await readOAuthTokenById(row.id);
    const waiter = makeOAuthProvider(
      { ...row, oauthState: fresh },
      {
        redirectUrl: NON_INTERACTIVE_REDIRECT,
        state: randomOAuthState(),
        onRedirect: () => undefined,
      },
    );
    try {
      return await io.newAttempt(waiter).connect();
    } catch (e) {
      // 首流程授权未成（用户未完成/失败）仍需授权：标记待授权位
      throw tagAuthRequired(e);
    }
  }
  const flow = (async (): Promise<McpClientLike> => {
    if (!row.url) throw new Error(`MCP 服务 ${row.name} 缺少 url`);
    const state = randomOAuthState();
    const loopback = await io.startLoopback(state);
    let provider: McpOAuthProvider | undefined;
    try {
      provider = makeOAuthProvider(row, {
        redirectUrl: loopback.redirectUrl,
        state,
        onRedirect: (url) => io.openExternal(String(url)),
      });
      const attempt = io.newAttempt(provider);
      try {
        return await attempt.connect();
      } catch (e) {
        if (!(e instanceof UnauthorizedError)) throw e;
        // SDK 已回调 redirectToAuthorization（授权页已开）：等 loopback 回调
        try {
          const callback = await loopback.waitForCode();
          await attempt.finishAuth(callback.code);
        } catch (authError) {
          // 授权未完成（超时/关停/换码失败）：待授权位，重连可重入授权流
          throw tagAuthRequired(authError);
        }
        try {
          return await attempt.connect();
        } catch (e2) {
          // 换码后仍 401（服务器侧会话/授权异常）——仍属待授权范畴
          throw tagAuthRequired(e2);
        }
      }
    } finally {
      // 授权会话收口（B1 review 修复波）：client 仍在服役（transport 持有
      // provider 闭包），settle 后其 callTool 期 401→刷新失败→redirect 链
      // 不再开死胡同浏览器（loopback 已关，授权码无处可回）
      provider?.settle();
      await loopback.close();
    }
  })();
  authInFlight.set(row.id, flow);
  try {
    return await flow;
  } finally {
    authInFlight.delete(row.id);
  }
}
