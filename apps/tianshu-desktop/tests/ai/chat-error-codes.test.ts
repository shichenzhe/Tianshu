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
 * 会话压缩加固批 1（CH5）起同文件另守 chat:notices.*：提示码
 * CHAT_NOTICE_CODES 与失败原因 COMPACTION_FAILURE_REASONS 对两份语言包
 * 双向断言，并钉住 notices 子树的深层键集（hints 的出路提示不在任何
 * 词表里，只靠这条钉住）。
 */
import { describe, expect, it } from "vitest";
import {
  CHAT_BIZ_ERROR_CODES,
  CHAT_BIZ_PREFIXED_ERROR_CODES,
  CHAT_NOTICE_CODES,
  CHAT_UPSTREAM_ERROR_CODES,
  COMPACTION_FAILURE_REASONS,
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

/** notices 子树的叶子键（嵌套对象展平成 "reasons.modelError" 形态） */
function deepKeys(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    child !== null && typeof child === "object"
      ? deepKeys(child, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

/** chat.notices 子树的形态：提示码 → 文案；reasons / hints 两组嵌套 */
type NoticesTree = Record<string, string | Record<string, string>>;
const zhNotices = (zhChat as { notices: NoticesTree }).notices;
const enNotices = (enChat as { notices: NoticesTree }).notices;

describe("chat 提示码 ↔ i18n", () => {
  it.each([
    ["zh-CN", zhNotices],
    ["en-US", enNotices],
  ] as const)(
    "CHAT_NOTICE_CODES → %s chat.notices 全覆盖且无死 key",
    (_locale, notices) => {
      const codes = Object.keys(notices).filter(
        (key) => typeof notices[key] === "string",
      );
      const missing = CHAT_NOTICE_CODES.filter((code) => !codes.includes(code));
      expect(missing, "i18n 缺文案的提示码（用户将看到裸码）").toEqual([]);
      const stale = codes.filter(
        (key) => !(CHAT_NOTICE_CODES as readonly string[]).includes(key),
      );
      expect(stale, "词表已删但文案残留的死 key").toEqual([]);
    },
  );

  it.each([
    ["zh-CN", zhNotices],
    ["en-US", enNotices],
  ] as const)(
    "COMPACTION_FAILURE_REASONS → %s chat.notices.reasons 全覆盖且无死 key",
    (_locale, notices) => {
      const keys = Object.keys(notices.reasons);
      const missing = COMPACTION_FAILURE_REASONS.filter(
        (reason) => !keys.includes(reason),
      );
      expect(missing, "i18n 缺文案的失败原因").toEqual([]);
      const stale = keys.filter(
        (key) =>
          !(COMPACTION_FAILURE_REASONS as readonly string[]).includes(key),
      );
      expect(stale, "词表已删但文案残留的死 key").toEqual([]);
    },
  );

  it("两份语言包 notices 子树深层键集相同（含 hints 的出路提示）", () => {
    const expected = [
      "AUTO_COMPACT_FAILED",
      "AUTO_COMPACT_INEFFECTIVE",
      "AUTO_COMPACT_STOPPED",
      "COMPACT_FAILED",
      "COMPACT_NOT_NEEDED",
      "CONTEXT_OVERFLOW_RECOVERED",
      "CONTEXT_OVERFLOW_RECOVER_STOPPED",
      "hints.ineffective",
      "hints.notNeeded",
      "hints.overflowRecovered",
      "hints.overflowStopped",
      "hints.resume",
      "reasons.empty",
      "reasons.exception",
      "reasons.modelError",
      "reasons.truncated",
    ];
    expect(deepKeys(zhNotices).sort()).toEqual(expected);
    expect(deepKeys(enNotices).sort()).toEqual(expected);
  });
});
