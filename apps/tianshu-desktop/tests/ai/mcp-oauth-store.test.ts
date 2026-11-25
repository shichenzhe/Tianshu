/**
 * B1 批 Task 1：oauthToken 密封读写 helper（mcp-oauth-store）——
 * 写侧 sealSecret("mcp.oauth") 密封落库 / null 清除；读侧 openSecret 透明
 * 解封 + JSON parse；明文旧值/坏 JSON 容错为 undefined（凭证呈现为缺失）。
 * secret-field 与 prisma 全替身：断言落密封协议与 prisma update 调用形状。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  // 密封替身：值加字段前缀模拟 enc 信封（往返可断言）
  sealSecret: vi.fn(async (field: string, value: string | null) =>
    value === null ? null : `sealed:${field}:${value}`,
  ),
  openSecret: vi.fn(async (field: string, stored: string | null) => {
    if (stored === null) return null;
    const marker = `sealed:${field}:`;
    return stored.startsWith(marker) ? stored.slice(marker.length) : stored;
  }),
  updates: [] as Array<{
    where: { id: number };
    data: { oauthToken: string | null };
  }>,
}));

vi.mock("../../electron/domains/security/secret-field", () => ({
  sealSecret: mocks.sealSecret,
  openSecret: mocks.openSecret,
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    mcpServer: {
      update: vi.fn(
        async (args: {
          where: { id: number };
          data: { oauthToken: string | null };
        }) => {
          mocks.updates.push(args);
          return { id: args.where.id, ...args.data };
        },
      ),
    },
  },
}));

import {
  readOAuthToken,
  writeOAuthToken,
  type McpOAuthState,
} from "../../electron/domains/ai/mcp/mcp-oauth-store";

const state: McpOAuthState = {
  clientInformation: { client_id: "client-1", client_secret: "s3cr3t" },
  tokens: {
    access_token: "at-1",
    token_type: "Bearer",
    refresh_token: "rt-1",
    expires_in: 3600,
  },
  codeVerifier: "verifier-1",
};

beforeEach(() => {
  mocks.updates.length = 0;
  vi.clearAllMocks();
});

describe("writeOAuthToken", () => {
  it("全态密封落库：sealSecret mcp.oauth + prisma update oauthToken", async () => {
    await writeOAuthToken(5, state);
    expect(mocks.sealSecret).toHaveBeenCalledWith(
      "mcp.oauth",
      JSON.stringify(state),
    );
    expect(mocks.updates).toEqual([
      {
        where: { id: 5 },
        data: { oauthToken: `sealed:mcp.oauth:${JSON.stringify(state)}` },
      },
    ]);
  });

  it("null 清除：oauthToken 置 null（不走密封）", async () => {
    await writeOAuthToken(5, null);
    expect(mocks.sealSecret).not.toHaveBeenCalled();
    expect(mocks.updates).toEqual([
      { where: { id: 5 }, data: { oauthToken: null } },
    ]);
  });
});

describe("readOAuthToken", () => {
  it("密封列往返：openSecret 解封后 parse 还原全态对象", async () => {
    const sealed = `sealed:mcp.oauth:${JSON.stringify(state)}`;
    expect(await readOAuthToken({ oauthToken: sealed })).toEqual(state);
    expect(mocks.openSecret).toHaveBeenCalledWith("mcp.oauth", sealed);
  });

  it("空列（null/undefined）返回 undefined", async () => {
    expect(await readOAuthToken({ oauthToken: null })).toBeUndefined();
    expect(await readOAuthToken({})).toBeUndefined();
  });

  it("坏 JSON 容错为 undefined（凭证缺失而非业务中断）", async () => {
    expect(
      await readOAuthToken({ oauthToken: "sealed:mcp.oauth:not-json" }),
    ).toBeUndefined();
  });
});

describe("oauthSummary 授权态摘要（B1 Task 4：detail 面枚举源）", () => {
  it("无授权态 → none", async () => {
    const { oauthSummary } =
      await import("../../electron/domains/ai/mcp/mcp-oauth-store");
    expect(oauthSummary(undefined)).toBe("none");
    expect(oauthSummary({ codeVerifier: "half" })).toBe("none");
  });

  it("有 tokens 未过期 → authorized（缺 savedAt 乐观视为有效，连接期自会刷新）", async () => {
    const { oauthSummary } =
      await import("../../electron/domains/ai/mcp/mcp-oauth-store");
    const now = Date.now();
    expect(
      oauthSummary({
        tokens: { access_token: "at", token_type: "Bearer", expires_in: 3600 },
        tokensSavedAt: now,
      }),
    ).toBe("authorized");
    expect(
      oauthSummary({
        tokens: { access_token: "at", token_type: "Bearer" },
      }),
    ).toBe("authorized");
  });

  it("tokens 已过期（savedAt+expires_in 秒早于现在）→ expired", async () => {
    const { oauthSummary } =
      await import("../../electron/domains/ai/mcp/mcp-oauth-store");
    // expires_in 单位为秒：60s 前保存、有效期 1s 已过
    expect(
      oauthSummary({
        tokens: { access_token: "at", token_type: "Bearer", expires_in: 1 },
        tokensSavedAt: Date.now() - 60_000,
      }),
    ).toBe("expired");
    // 有效期 0 秒：保存于 5ms 前即已过期
    expect(
      oauthSummary({
        tokens: { access_token: "at", token_type: "Bearer", expires_in: 0 },
        tokensSavedAt: Date.now() - 5,
      }),
    ).toBe("expired");
  });
});
