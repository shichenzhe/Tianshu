/**
 * Hook 页 locale 一致性（HK 批）：settings.json 的 hooks 子树与 nav.hooks 在
 * zh / en 的 key 集完全一致；解析错误码全集在两语都有文案（core
 * HookConfigErrorCode 的 17 个码——漏一个界面就显示裸码；清单与类型的穷举绑定
 * 在 tests/ai/hooks-contract-types.test.ts 的 witness 段）。
 * 修复轮 1（审阅 I-1 / 裁定 R64）：另守护主进程 hooks.* 审计事件 ↔
 * security:audit.events 词表——扫 core 门面 host.ts 的 eventType 字面量，
 * 逐个断言 hooks_<name> 词条两语存在（漏词表 = 审计中心显示裸 eventType）。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const zh = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../src-react/i18n/locales/zh-CN/settings.json"),
    "utf8",
  ),
);
const en = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../src-react/i18n/locales/en-US/settings.json"),
    "utf8",
  ),
);
const zhSecurity = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../src-react/i18n/locales/zh-CN/security.json"),
    "utf8",
  ),
) as { audit: { events: Record<string, string> } };
const enSecurity = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../src-react/i18n/locales/en-US/security.json"),
    "utf8",
  ),
) as { audit: { events: Record<string, string> } };

function flatKeys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) {
    return [prefix];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    flatKeys(child, `${prefix}${key}.`),
  );
}

export const ERROR_CODES = [
  "invalidJson",
  "rootNotObject",
  "hooksNotObject",
  "unknownEvent",
  "eventNotArray",
  "groupNotObject",
  "groupHooksMissing",
  "hookNotObject",
  "unknownType",
  "commandMissing",
  "urlInvalid",
  "headersInvalid",
  "matcherInvalid",
  "timeoutOutOfRange",
  "asyncInvalid",
  "readFailed",
  "matcherIgnored",
] as const;

describe("hooks i18n（zh/en key 对齐）", () => {
  it("zh hooks 子树与 en hooks 子树 key 完全一致；nav.hooks 两语都有", () => {
    expect(flatKeys(en.hooks).sort()).toEqual(flatKeys(zh.hooks).sort());
    expect(zh.nav.hooks).toBeTruthy();
    expect(en.nav.hooks).toBeTruthy();
  });

  it.each([
    ["zh-CN", zh],
    ["en-US", en],
  ] as const)("%s 覆盖全部配置解析错误码", (_locale, resource) => {
    for (const code of ERROR_CODES) {
      expect(resource.hooks.errors[code], code).toBeTruthy();
    }
  });

  it("headersInvalid 文案覆盖全部成因（值非字符串 / 头名非 HTTP token / 头名重复 / 头值含换行）并带 {{detail}}——两语同批", () => {
    // IssueLine 把 detail 传进 t()：词条不插值就会丢掉出错的头名原文
    for (const resource of [zh, en]) {
      expect(resource.hooks.errors.headersInvalid).toContain("{{detail}}");
      expect(resource.hooks.errors.headersInvalid).toContain("HTTP token");
    }
    expect(zh.hooks.errors.headersInvalid).toContain("不重复");
    expect(zh.hooks.errors.headersInvalid).toContain("换行");
    expect(en.hooks.errors.headersInvalid).toContain("unique");
    expect(en.hooks.errors.headersInvalid).toContain("line breaks");
  });
});

describe("主进程 hooks.* 审计事件 ↔ security:audit.events 词表守护（修复轮 1）", () => {
  it("core 门面（HookHost）产出的每个 hooks.<name> 事件两语都有词条", () => {
    const source = readFileSync(
      resolve(__dirname, "../../../../packages/tianshu-core/src/hooks/host.ts"),
      "utf8",
    );
    // approved / rejected 是条件表达式字面量（非 eventType: 直写），按引号
    // 字面量收集（文件内 "hooks.<name>" 串均为审计事件名）
    const names = [
      ...new Set(
        [...source.matchAll(/"hooks\.([A-Za-z]+)"/g)].map((match) => match[1]),
      ),
    ];
    // 已知四事件：approved / rejected / denied / permissionApproved（R48）
    expect(names).toEqual(
      expect.arrayContaining([
        "approved",
        "rejected",
        "denied",
        "permissionApproved",
      ]),
    );
    for (const name of names) {
      expect(
        zhSecurity.audit.events[`hooks_${name}`],
        `zh hooks_${name}`,
      ).toBeTruthy();
      expect(
        enSecurity.audit.events[`hooks_${name}`],
        `en hooks_${name}`,
      ).toBeTruthy();
    }
  });
});
