/**
 * B1 批 Task 2：makeOAuthProvider——SDK OAuthClientProvider 全持久面
 * （clientInformation/tokens/codeVerifier）映射到 mcpServer.oauthToken
 * 密封列（store 替身捕获写入）；redirectUrl/clientMetadata/state/
 * redirectToAuthorization 形状。store 全替身（真密封往返 Task 1 已钉）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// mcp-oauth 经 mcp-manager（→ network-gate → Log → electron）传递依赖：
// Log 替换（mcp-manager.test 同款）
vi.mock("../../electron/commons/Log", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

const store = vi.hoisted(() => ({
  writes: [] as Array<{ id: number; state: unknown }>,
}));

vi.mock("../../electron/domains/ai/mcp/mcp-oauth-store", () => ({
  // 全替身（不 importOriginal——真模块顶层连 prisma-client 会炸测试环境）；
  // 真密封往返 Task 1 mcp-oauth-store.test.ts 已钉
  writeOAuthToken: vi.fn(
    async (id: number, state: unknown): Promise<void> => {
      store.writes.push({ id, state });
    },
  ),
}));

import {
  makeOAuthProvider,
  randomOAuthState,
} from "../../electron/domains/ai/agent/mcp-oauth";
import type { McpOAuthState } from "../../electron/domains/ai/mcp/mcp-oauth-store";

const REDIRECT = "http://127.0.0.1:49152/callback";

const initialState: McpOAuthState = {
  clientInformation: { client_id: "cid-0" },
  tokens: {
    access_token: "at-0",
    token_type: "Bearer",
    refresh_token: "rt-0",
  },
  codeVerifier: "verifier-0",
};

function makeProvider(overrides?: {
  state?: McpOAuthState;
  onRedirect?: (url: URL) => void | Promise<void>;
}) {
  const onRedirect =
    overrides?.onRedirect ?? vi.fn(async () => undefined);
  const provider = makeOAuthProvider(
    { id: 9, name: "saas-mcp", oauthState: overrides?.state },
    { redirectUrl: REDIRECT, state: "st-fixed", onRedirect },
  );
  return { provider, onRedirect };
}

beforeEach(() => {
  store.writes.length = 0;
});

describe("makeOAuthProvider 持久面往返", () => {
  it("初态来自 row.oauthState：tokens/clientInformation/codeVerifier 直读", async () => {
    const { provider } = makeProvider({ state: initialState });
    expect(await provider.tokens()).toEqual(initialState.tokens);
    expect(await provider.clientInformation()).toEqual(
      initialState.clientInformation,
    );
    expect(await provider.codeVerifier()).toBe("verifier-0");
  });

  it("saveTokens 写回密封列并即时可读（合并保留其余字段 + 落库时刻戳）", async () => {
    const { provider } = makeProvider({ state: initialState });
    const next = {
      access_token: "at-1",
      token_type: "Bearer",
      expires_in: 3600,
    };
    await provider.saveTokens(next);
    expect(await provider.tokens()).toEqual(next);
    expect(store.writes).toEqual([
      {
        id: 9,
        state: {
          clientInformation: initialState.clientInformation,
          tokens: next,
          tokensSavedAt: expect.any(Number),
          codeVerifier: "verifier-0",
        },
      },
    ]);
  });

  it("saveClientInformation/saveCodeVerifier 同款合并写回", async () => {
    const { provider } = makeProvider({ state: undefined });
    await provider.saveClientInformation({ client_id: "cid-1" });
    await provider.saveCodeVerifier("verifier-1");
    expect(await provider.clientInformation()).toEqual({ client_id: "cid-1" });
    expect(await provider.codeVerifier()).toBe("verifier-1");
    expect(store.writes).toHaveLength(2);
    expect(store.writes[1]).toEqual({
      id: 9,
      state: {
        clientInformation: { client_id: "cid-1" },
        codeVerifier: "verifier-1",
      },
    });
  });

  it("半完成授权态（仅 codeVerifier）可载入：codeVerifier 恢复供 finishAuth 换码", async () => {
    const { provider } = makeProvider({
      state: { codeVerifier: "half-done-verifier" },
    });
    expect(await provider.tokens()).toBeUndefined();
    expect(await provider.codeVerifier()).toBe("half-done-verifier");
  });

  it("无初态时 codeVerifier 为空串（接口必需成员不抛错）", async () => {
    const { provider } = makeProvider({ state: undefined });
    expect(await provider.codeVerifier()).toBe("");
  });
});

describe("makeOAuthProvider 非持久面形状", () => {
  it("redirectUrl/clientMetadata：Tianshu + loopback redirect_uris", () => {
    const { provider } = makeProvider();
    expect(String(provider.redirectUrl)).toBe(REDIRECT);
    expect(provider.clientMetadata).toEqual({
      client_name: "Tianshu",
      redirect_uris: [REDIRECT],
    });
  });

  it("state()：透传指定值；randomOAuthState 每次不同且非空", () => {
    const { provider } = makeProvider();
    expect(provider.state?.()).toBe("st-fixed");
    const a = randomOAuthState();
    const b = randomOAuthState();
    expect(a).not.toBe("");
    expect(a).not.toBe(b);
  });

  it("redirectToAuthorization 委托 onRedirect（授权页 URL 原样透传）", async () => {
    const { provider, onRedirect } = makeProvider();
    const url = new URL("https://auth.example.com/authorize?client_id=x");
    await provider.redirectToAuthorization(url);
    expect(onRedirect).toHaveBeenCalledWith(url);
  });
});
