// tests/ai/chat-error-codes.test.ts
/**
 * chat 域错误码词表 ↔ i18n 资源双向守护（2026-12-02 单源化）：
 * 曾三套词表各自手抄无同步机制（mapIpcError 白名单两组 + classifyError
 * 上游 7 码 + 流式 chunk 专属码），全部落 chat:errors.* 命名空间——
 * 新增错误码须人肉改三处，漏一处即用户看到裸码。现词表单源
 * @tianshu/protocol 三组常量，本测试双向断言：
 * - 常量表并集 → i18n key 全覆盖（漏文案 = 裸码直显用户）
 * - i18n key → 常量表并集（死 key = 词表删除后文案残留）
 * 双语（zh-CN/en-US）同断言。
 */
import { describe, expect, it } from "vitest";
import {
  CHAT_BIZ_ERROR_CODES,
  CHAT_BIZ_PREFIXED_ERROR_CODES,
  CHAT_UPSTREAM_ERROR_CODES,
} from "@tianshu/protocol";
import zhChat from "@/i18n/locales/zh-CN/chat.json";
import enChat from "@/i18n/locales/en-US/chat.json";

const allCodes = new Set<string>([
  ...CHAT_UPSTREAM_ERROR_CODES,
  ...CHAT_BIZ_ERROR_CODES,
  ...CHAT_BIZ_PREFIXED_ERROR_CODES,
]);

describe("chat 错误码词表 ↔ i18n 双向守护", () => {
  it("三组常量无重叠（一码一义）", () => {
    expect(allCodes.size).toBe(
      CHAT_UPSTREAM_ERROR_CODES.length +
        CHAT_BIZ_ERROR_CODES.length +
        CHAT_BIZ_PREFIXED_ERROR_CODES.length,
    );
  });

  it.each([
    ["zh-CN", zhChat],
    ["en-US", enChat],
  ] as const)("常量表并集 → %s i18n key 全覆盖", (_locale, resource) => {
    const keys = Object.keys(
      (resource as { errors: Record<string, string> }).errors,
    );
    const missing = [...allCodes].filter((code) => !keys.includes(code));
    expect(missing, "i18n 缺文案的错误码（用户将看到裸码）").toEqual([]);
  });

  it.each([
    ["zh-CN", zhChat],
    ["en-US", enChat],
  ] as const)("%s i18n key → 常量表并集（无死 key）", (_locale, resource) => {
    const keys = Object.keys(
      (resource as { errors: Record<string, string> }).errors,
    );
    const stale = keys.filter((key) => !allCodes.has(key));
    expect(stale, "词表已删但文案残留的死 key").toEqual([]);
  });
});
