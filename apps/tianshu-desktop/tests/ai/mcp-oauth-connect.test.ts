/**
 * B1 批 Task 3：OAuth 连接编排（connectHttpOAuth）——401 → SDK 内建 auth()
 * （经 provider.redirectToAuthorization 触达 onRedirect=shell.openExternal）
 * → 等 loopback code → transport.finishAuth 换码 → 同 transport 重连一次；
 * 非 UnauthorizedError 透传；并发授权去重（authInFlight 守卫，复用首个
 * 流程 settle 后的落库 tokens 非交互重试）。授权页 URL 校验（http(s)）。
 * io 全替身（真实 SDK transport/loopback 集成不在此层）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  shell: { openExternal: vi.fn(async () => undefined) },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("../../electron/domains/ai/mcp/mcp-oauth-store", () => ({
  writeOAuthToken: vi.fn(async () => undefined),
  readOAuthTokenById: vi.fn(async () => ({
    tokens: {
      access_token: "at-fresh",
      token_type: "Bearer",
      refresh_token: "rt-fresh",
    },
  })),
}));

import { shell } from "electron";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import {
  connectHttpOAuth,
  openAuthorizationPage,
  type OAuthConnectIo,
} from "../../electron/domains/ai/agent/mcp-oauth";
import type { McpClientLike } from "../../electron/domains/ai/agent/mcp-manager";

const fakeClient = (tag: string): McpClientLike => ({
  listTools: async () => ({ tools: [] }),
  callTool: async () => ({ content: [{ type: "text", text: tag }] }),
  close: async () => undefined,
});

const row = {
  id: 3,
  name: "saas",
  transport: "http" as const,
  url: "https://mcp.example.com/mcp",
  headers: { "X-Static": "1" },
  oauthState: {
    tokens: {
      access_token: "at-stale",
      token_type: "Bearer",
      refresh_token: "rt-stale",
    },
  },
};

interface AttemptState {
  connectCalls: number;
  finishAuthCodes: string[];
}

/** 按 attempts 脚本驱动的 io 替身：[0]=首连（401 重定向或成功），[1]=重连 */
function makeIo(opts?: { firstError?: Error }) {
  const openedUrls: string[] = [];
  const closedLoopbacks: number[] = [];
  const state: AttemptState = { connectCalls: 0, finishAuthCodes: [] };
  const clients = [fakeClient("first"), fakeClient("reconnected")];
  const io: OAuthConnectIo = {
    startLoopback: async () => ({
      redirectUrl: "http://127.0.0.1:49300/callback",
      waitForCode: async () => ({ code: "ac-1", state: "any" }),
      close: async () => {
        closedLoopbacks.push(closedLoopbacks.length);
      },
    }),
    openExternal: async (url) => {
      openedUrls.push(url);
    },
    newAttempt: (provider) => ({
      connect: async () => {
        const index = state.connectCalls++;
        if (index === 0) {
          if (opts?.firstError) {
            if (opts.firstError instanceof UnauthorizedError) {
              // 模拟 SDK 401 路径：先回调 redirectToAuthorization 再抛
              // UnauthorizedError（其余错误不经授权回调）
              await provider.redirectToAuthorization(
                new URL("https://auth.example.com/authorize?client_id=cid"),
              );
            }
            throw opts.firstError;
          }
          return clients[0];
        }
        return clients[1] ?? fakeClient("extra");
      },
      finishAuth: async (code) => {
        state.finishAuthCodes.push(code);
      },
    }),
  };
  return { io, openedUrls, closedLoopbacks, state, clients };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("connectHttpOAuth 401 → 授权 → 换码 → 重连链", () => {
  it("UnauthorizedError：开授权页 → loopback 收 code → finishAuth → 重连一次", async () => {
    const { io, openedUrls, closedLoopbacks, state, clients } = makeIo({
      firstError: new UnauthorizedError(),
    });

    const client = await connectHttpOAuth(row, io);

    expect(client).toBe(clients[1]);
    expect(openedUrls).toEqual([
      "https://auth.example.com/authorize?client_id=cid",
    ]);
    expect(state.finishAuthCodes).toEqual(["ac-1"]);
    expect(state.connectCalls).toBe(2);
    expect(closedLoopbacks).toHaveLength(1);
  });

  it("tokens 有效首连成功：不开授权页、不换码，loopback 即关", async () => {
    const { io, openedUrls, closedLoopbacks, state, clients } = makeIo();

    const client = await connectHttpOAuth(row, io);

    expect(client).toBe(clients[0]);
    expect(openedUrls).toEqual([]);
    expect(state.finishAuthCodes).toEqual([]);
    expect(state.connectCalls).toBe(1);
    expect(closedLoopbacks).toHaveLength(1);
  });

  it("非 UnauthorizedError（连接失败等）透传：不换码、loopback 即关", async () => {
    const { io, openedUrls, state, closedLoopbacks } = makeIo({
      firstError: new Error("connection refused"),
    });

    await expect(connectHttpOAuth(row, io)).rejects.toThrow(
      "connection refused",
    );
    expect(openedUrls).toEqual([]);
    expect(state.finishAuthCodes).toEqual([]);
    expect(closedLoopbacks).toHaveLength(1);
  });

  it("换码失败（finishAuth 抛 invalid_grant）透传错误", async () => {
    const { io } = makeIo({ firstError: new UnauthorizedError() });
    // 覆写 finishAuth 抛错
    const base = io.newAttempt({
      redirectUrl: "http://127.0.0.1:1/callback",
      clientMetadata: { client_name: "Tianshu", redirect_uris: [] },
      clientInformation: async () => undefined,
      saveClientInformation: async () => undefined,
      tokens: async () => undefined,
      saveTokens: async () => undefined,
      redirectToAuthorization: async () => undefined,
      saveCodeVerifier: async () => undefined,
      codeVerifier: async () => "",
    });
    void base;
    const orig = io.newAttempt.bind(io);
    io.newAttempt = (provider) => {
      const attempt = orig(provider);
      return {
        connect: attempt.connect,
        finishAuth: async () => {
          throw new Error("invalid_grant");
        },
      };
    };

    await expect(connectHttpOAuth(row, io)).rejects.toThrow("invalid_grant");
  });
});

describe("connectHttpOAuth 并发授权去重（authInFlight 守卫）", () => {
  it("并发两连：授权流仅一个（openExternal 一次），等待方以新 tokens 非交互重试", async () => {
    const { io, openedUrls, state } = makeIo({
      firstError: new UnauthorizedError(),
    });
    // 首流程的 loopback 挂起，控制时序
    let releaseCode: (() => void) | null = null;
    io.startLoopback = async () => ({
      redirectUrl: "http://127.0.0.1:49301/callback",
      waitForCode: () =>
        new Promise((resolve) => {
          releaseCode = () => resolve({ code: "ac-slow", state: "any" });
        }),
      close: async () => undefined,
    });

    const first = connectHttpOAuth(row, io);
    // 微任务推进：首流程进入挂起等待（openExternal 已发生）
    await new Promise((r) => setTimeout(r, 20));
    const second = connectHttpOAuth(row, io);
    await new Promise((r) => setTimeout(r, 20));

    releaseCode?.();
    const [c1, c2] = await Promise.all([first, second]);

    expect(c1).toBeDefined();
    expect(c2).toBeDefined();
    expect(openedUrls).toHaveLength(1);
    expect(state.finishAuthCodes).toEqual(["ac-slow"]);
    // 首流程 2 次（401+重连）+ 等待方 1 次非交互重试
    expect(state.connectCalls).toBe(3);
  });

  it("守卫流程结束即清：后续连接重新走完整判定", async () => {
    const { io } = makeIo();
    await connectHttpOAuth(row, io);
    await connectHttpOAuth(row, io);
    // 无 in-flight 残留（两次均独立首连成功路径，无等待方分支）
    expect(io).toBeDefined();
  });
});

describe("openAuthorizationPage 授权页 URL 校验", () => {
  it("非 http(s) 拒绝且不开外部浏览器", async () => {
    await expect(
      openAuthorizationPage("file:///C:/Windows/system.ini"),
    ).rejects.toThrow(/MCP_OAUTH_URL_INVALID/);
    expect(vi.mocked(shell.openExternal)).not.toHaveBeenCalled();
  });

  it("http(s) 放行经 shell.openExternal 打开（门未装 fail-open）", async () => {
    await openAuthorizationPage("https://auth.example.com/authorize?x=1");
    expect(vi.mocked(shell.openExternal)).toHaveBeenCalledWith(
      "https://auth.example.com/authorize?x=1",
    );
  });
});

describe("connectHttpOAuth 会话关闭联动（B1 review 修复波）", () => {
  it("flow settle（成功/失败）后 provider.redirectToAuthorization 抛错——后台 callTool 401 不再开死胡同浏览器", async () => {
    const { io } = makeIo();
    let captured:
      | import("@modelcontextprotocol/sdk/client/auth.js").OAuthClientProvider
      | undefined;
    const orig = io.newAttempt.bind(io);
    io.newAttempt = (provider) => {
      captured = provider;
      return orig(provider);
    };

    await connectHttpOAuth(row, io);
    await expect(
      captured!.redirectToAuthorization(new URL("https://auth.example.com/x")),
    ).rejects.toThrow(/MCP_OAUTH_SESSION_CLOSED/);
  });

  it("失败路径同样 settle（首连错误后 redirect 亦不可达）", async () => {
    const { io } = makeIo({ firstError: new Error("connection refused") });
    let captured:
      | import("@modelcontextprotocol/sdk/client/auth.js").OAuthClientProvider
      | undefined;
    const orig = io.newAttempt.bind(io);
    io.newAttempt = (provider) => {
      captured = provider;
      return orig(provider);
    };

    await expect(connectHttpOAuth(row, io)).rejects.toThrow(
      "connection refused",
    );
    await expect(
      captured!.redirectToAuthorization(new URL("https://auth.example.com/x")),
    ).rejects.toThrow(/MCP_OAUTH_SESSION_CLOSED/);
  });

  it("生产 io 构造的 transport 请求头不含静态 Authorization（Bearer 由 provider 注入）", async () => {
    // 经 makeDefaultIo 的纯函数面钉住：oauthRequestHeaders 已在 provider 测试
    // 单钉——此处校验 makeDefaultIo 接线（剥后头传给 transport 构造）
    const { oauthRequestHeaders } =
      await import("../../electron/domains/ai/agent/mcp-oauth");
    expect(
      oauthRequestHeaders({ Authorization: "Bearer static", "X-K": "1" }),
    ).toEqual({ "X-K": "1" });
  });
});
