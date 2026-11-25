/**
 * B1 MCP OAuth 批（Task 2）：SDK OAuthClientProvider 工厂——把全授权态
 * （clientInformation/tokens/codeVerifier）映射到 mcpServer.oauthToken
 * 密封列（mcp-oauth-store）；授权跳转经 onRedirect 回调上抛（shell
 * .openExternal / URL 校验在 Task 3 的编排层）。半完成授权态（仅
 * codeVerifier）跨进程重启可恢复：下次授权流重新生成 verifier 覆写，
 * 不清库不锁死。
 */
import { randomBytes } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  McpOAuthState,
} from "../mcp/mcp-oauth-store";
import { writeOAuthToken } from "../mcp/mcp-oauth-store";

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

/**
 * 构造 OAuthClientProvider：内存持有当前授权态副本，写方法合并后整体
 * 密封落库（writeOAuthToken）。SDK 在 401/token 过期时经本面读取与刷新。
 */
export function makeOAuthProvider(
  row: McpOAuthRow,
  opts: MakeOAuthProviderOptions,
): OAuthClientProvider {
  // 副本隔离：不改动调用方传入的 oauthState 对象
  const state: McpOAuthState = { ...row.oauthState };
  const persist = (): Promise<void> => writeOAuthToken(row.id, state);
  return {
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
    clientInformation: async () => state.clientInformation,
    saveClientInformation: async (clientInformation) => {
      state.clientInformation = clientInformation;
      await persist();
    },
    tokens: async () => state.tokens,
    saveTokens: async (tokens) => {
      state.tokens = tokens;
      await persist();
    },
    saveCodeVerifier: async (codeVerifier) => {
      state.codeVerifier = codeVerifier;
      await persist();
    },
    codeVerifier: async () => state.codeVerifier ?? "",
    redirectToAuthorization: (url) => opts.onRedirect(url),
  };
}
