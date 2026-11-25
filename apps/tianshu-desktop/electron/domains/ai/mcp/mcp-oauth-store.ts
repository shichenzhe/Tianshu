/**
 * B1 MCP OAuth 批：mcpServer.oauthToken 密封读写（Task 1）。
 * OAuth 全授权态（clientInformation/tokens/codeVerifier）JSON 序列化后经
 * sealSecret（enc:v1 信封，provider.apiKey / mcp.headers 同款）落
 * oauthToken 列；明文仅存在于运行时内存。读侧 openSecret 透明解封，
 * 解密失败/坏 JSON 容错为 undefined（授权态呈现为缺失，不阻断连接——
 * 授权态可经授权流重建）。
 *
 * 独立模块（非 mcp.repo.ts）原因：消费者 agent/mcp-oauth.ts 与
 * agent/mcp-manager.ts 不能反向 import mcp.repo（mcp.repo 构造函数注册
 * IPC 且 import mcp-manager，静态环会破坏 mcp-manager 既有单测的
 * 无 prisma 依赖面）。
 */
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import prisma from "../../../commons/prisma-client";
import { openSecret, sealSecret } from "../../security/secret-field";

/** 密封字段名（sealSecret 域隔离 key） */
const OAUTH_FIELD = "mcp.oauth";

/**
 * OAuth 授权态（SDK OAuthClientProvider 全持久面）：
 * - clientInformation：DCR 动态注册结果（client_id/secret）
 * - tokens：访问/刷新令牌（含 expires_in）
 * - tokensSavedAt：tokens 落库时刻（epoch ms——oauthSummary 过期判定）
 * - codeVerifier：PKCE verifier（半完成授权态跨进程重启恢复用）
 */
export interface McpOAuthState {
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  tokensSavedAt?: number;
  codeVerifier?: string;
}

/** 授权摘要枚举（detail 面透出——token 不出） */
export type McpOAuthSummary = "none" | "authorized" | "expired";

/**
 * 授权态 → 摘要枚举：无 tokens → none；tokensSavedAt + expires_in 已过 →
 * expired；其余（含缺 savedAt 的乐观态——连接期 SDK 自会刷新）→ authorized
 */
export function oauthSummary(
  state: McpOAuthState | undefined,
): McpOAuthSummary {
  if (!state?.tokens) return "none";
  const savedAt = state.tokensSavedAt;
  const expiresIn = state.tokens.expires_in;
  if (
    typeof savedAt === "number" &&
    typeof expiresIn === "number" &&
    Date.now() > savedAt + expiresIn * 1000
  ) {
    return "expired";
  }
  return "authorized";
}

/** 密封列原文 → 授权态（空/坏值容错 undefined） */
function parseState(raw: string | null): McpOAuthState | undefined {
  if (raw === null || raw === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return undefined;
    }
    return parsed as McpOAuthState;
  } catch {
    return undefined;
  }
}

/** 读侧：行 oauthToken 列（sealed 密文）→ 授权态对象 */
export async function readOAuthToken(row: {
  oauthToken?: string | null;
}): Promise<McpOAuthState | undefined> {
  return parseState(await openSecret(OAUTH_FIELD, row.oauthToken ?? null));
}

/** 读侧（按 id 现查）：并发授权守卫的等待方重读最新落库授权态 */
export async function readOAuthTokenById(
  id: number,
): Promise<McpOAuthState | undefined> {
  const row = await prisma.mcpServer.findUnique({
    where: { id },
    select: { oauthToken: true },
  });
  return row ? readOAuthToken(row) : undefined;
}

/** 写侧：授权态密封落库；null 清除（撤销授权/删库语义） */
export async function writeOAuthToken(
  id: number,
  state: McpOAuthState | null,
): Promise<void> {
  await prisma.mcpServer.update({
    where: { id },
    data: {
      oauthToken:
        state === null
          ? null
          : await sealSecret(OAUTH_FIELD, JSON.stringify(state)),
    },
  });
}
