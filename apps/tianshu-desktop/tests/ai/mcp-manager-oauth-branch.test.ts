/**
 * B1 批 Task 3：createDefaultClient OAuth 分支接入——row.oauthState 存在时
 * 经动态 import 走 connectHttpOAuth（保持 mcp-manager 静态依赖面不含
 * prisma/electron）；无授权态 http 行为零变化（不触 oauth 模块）；
 * parseMcpRow oauthToken 解析；assertMcpHttpUrlAllowed 任意 URL 网络门。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../electron/commons/Log", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

const oauth = vi.hoisted(() => ({ connectCalls: [] as unknown[] }));

vi.mock("../../electron/domains/ai/agent/mcp-oauth", () => ({
  connectHttpOAuth: vi.fn(async (row: unknown) => {
    oauth.connectCalls.push(row);
    return {
      listTools: async () => ({ tools: [] }),
      callTool: async () => ({ content: [] }),
      close: async () => undefined,
    };
  }),
}));

import {
  assertMcpHttpUrlAllowed,
  createDefaultClient,
  parseMcpRow,
} from "../../electron/domains/ai/agent/mcp-manager";
import {
  installNetworkGate,
  uninstallNetworkGateForTest,
} from "../../electron/domains/security/network-gate";
import type { NetworkPolicyState } from "../../electron/domains/security/domain-policy";

const policy = (over: Partial<NetworkPolicyState>): NetworkPolicyState => ({
  exemptDomains: [],
  domainAllow: [],
  domainDeny: [],
  blockAllNetwork: false,
  maliciousDomainProtection: false,
  ...over,
});

const oauthStateJson = JSON.stringify({
  tokens: { access_token: "at", token_type: "Bearer" },
});

beforeEach(() => {
  oauth.connectCalls.length = 0;
});

describe("parseMcpRow oauthToken → oauthState", () => {
  it("解密后的 JSON 列解析为授权态对象", () => {
    const config = parseMcpRow({
      id: 1,
      name: "s",
      transport: "http",
      url: "https://mcp.example.com",
      oauthToken: oauthStateJson,
    });
    expect(config.oauthState).toEqual({
      tokens: { access_token: "at", token_type: "Bearer" },
    });
  });

  it("密文/坏 JSON/缺省 → undefined（静态 headers 路径零变化）", () => {
    for (const bad of ["enc:v1:sealed", "not-json", null, undefined]) {
      const config = parseMcpRow({
        id: 1,
        name: "s",
        transport: "http",
        url: "https://mcp.example.com",
        oauthToken: bad,
      });
      expect(config.oauthState).toBeUndefined();
    }
  });
});

describe("createDefaultClient OAuth 分支", () => {
  it("row.oauthState 存在 → 走 connectHttpOAuth（SDK authProvider 增量路径）", async () => {
    const row = {
      id: 7,
      name: "saas",
      transport: "http" as const,
      url: "https://mcp.example.com/mcp",
      oauthState: {
        tokens: { access_token: "at", token_type: "Bearer" },
      },
    };
    const client = await createDefaultClient(row);
    expect(oauth.connectCalls).toEqual([row]);
    expect(client).toBeDefined();
  });

  it("无授权态 http 行：不触 oauth 模块（静态 headers 行为零变化）", async () => {
    await expect(
      createDefaultClient({
        id: 8,
        name: "plain",
        transport: "http",
        // 127.0.0.1:9 闭端口：快速连接拒绝，不触网
        url: "http://127.0.0.1:9/mcp",
        headers: { Authorization: "Bearer static" },
      }),
    ).rejects.toThrow();
    expect(oauth.connectCalls).toEqual([]);
  });
});

describe("assertMcpHttpUrlAllowed 任意 URL 网络门（授权页复用）", () => {
  it("deny 命中抛错；放行不抛", () => {
    installNetworkGate({
      policyProvider: () => policy({ domainDeny: ["evil-auth.com"] }),
      audit: () => {},
    });
    expect(() =>
      assertMcpHttpUrlAllowed("https://evil-auth.com/authorize"),
    ).toThrow(/网络安全策略已拒绝 evil-auth\.com/);
    expect(() =>
      assertMcpHttpUrlAllowed("https://ok-auth.com/authorize"),
    ).not.toThrow();
    uninstallNetworkGateForTest();
  });

  it("门未装 fail-open", () => {
    expect(() =>
      assertMcpHttpUrlAllowed("https://anywhere.example.com/authorize"),
    ).not.toThrow();
  });
});
