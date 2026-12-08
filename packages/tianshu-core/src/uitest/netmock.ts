/**
 * EN7/EN8 网络桩纯函数面（批 2）：glob→RegExp 与 HAR→netMocks 转换。
 * 零依赖自实现（spec §4）；glob 语义见 globToRegExp 头注释（批内裁定 4）。
 */
import type { UitestNetMock } from "./schema";

/** body 上限（EN8：超限条目跳过）。对齐 netMockSchema respond.body
 * 上限（1e6，schema.ts .max(1_000_000)）——两道闸同宽，防批 3 回写
 * configJson 时 schema 校验拒收 harToNetMocks 已放行的条目。 */
export const HAR_TO_MOCKS_BODY_MAX = 1_000_000;

export function globToRegExp(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        re += "[\\s\\S]*";
        i++;
      } else {
        re += "[^/]*";
      }
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

interface HarEntry {
  request?: { method?: string; url?: string };
  response?: {
    status?: number;
    headers?: { name?: string; value?: string }[];
    content?: { text?: string; encoding?: string };
  };
}

export function harToNetMocks(harJson: string): {
  mocks: UitestNetMock[];
  skipped: number;
} {
  let parsed: { log?: { entries?: HarEntry[] } };
  try {
    parsed = JSON.parse(harJson) as { log?: { entries?: HarEntry[] } };
  } catch {
    throw new Error("HAR 解析失败：输入不是合法 JSON");
  }
  const entries = parsed.log?.entries ?? [];
  const mocks: UitestNetMock[] = [];
  let skipped = 0;
  for (const e of entries) {
    const url = e.request?.url;
    const status = e.response?.status;
    if (url === undefined || status === undefined) {
      skipped++;
      continue;
    }
    const text = e.response?.content?.text;
    const bodyLen = text?.length ?? 0;
    if (bodyLen > HAR_TO_MOCKS_BODY_MAX) {
      skipped++;
      continue;
    }
    const headers: Record<string, string> = {};
    for (const h of e.response?.headers ?? []) {
      if (h.name !== undefined && h.value !== undefined)
        headers[h.name] = h.value;
    }
    const isB64 = e.response?.content?.encoding === "base64";
    mocks.push({
      urlPattern: url,
      ...(e.request?.method !== undefined && e.request.method !== ""
        ? { method: e.request.method as UitestNetMock["method"] }
        : {}),
      respond: {
        status,
        headers,
        ...(text !== undefined ? { body: text } : { body: "" }),
        ...(isB64 ? { bodyBase64: true } : {}),
      },
    });
  }
  return { mocks, skipped };
}
