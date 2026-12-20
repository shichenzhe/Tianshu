/**
 * Hook 页 locale 一致性（HK 批）：settings.json 的 hooks 子树与 nav.hooks 在
 * zh / en 的 key 集完全一致；解析错误码全集在两语都有文案（core
 * HookConfigErrorCode 的 17 个码——漏一个界面就显示裸码）。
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

function flatKeys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) {
    return [prefix];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    flatKeys(child, `${prefix}${key}.`),
  );
}

const ERROR_CODES = [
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
];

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
});
