/**
 * 输出截断提示接线守卫（node 环境无渲染器，源码文本口径，composer
 * 同款守卫先例）：MessageItem 引入并在助手气泡渲染提示；组件文案键
 * zh/en 双语齐备（漏一个语言包即红）。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(new URL(import.meta.url)));

const messageItem = readFileSync(join(here, "MessageItem.tsx"), "utf8");
const notice = readFileSync(join(here, "OutputTruncatedNotice.tsx"), "utf8");
const zh = JSON.parse(
  readFileSync(join(here, "../i18n/locales/zh-CN/chat.json"), "utf8"),
) as Record<string, unknown>;
const en = JSON.parse(
  readFileSync(join(here, "../i18n/locales/en-US/chat.json"), "utf8"),
) as Record<string, unknown>;

const KEYS = ["messageTruncatedLimited", "messageTruncatedUnlimited"];

describe("输出截断提示接线守卫", () => {
  it("MessageItem 引入提示组件并在气泡内渲染", () => {
    expect(messageItem).toContain("import { OutputTruncatedNotice }");
    expect(messageItem).toContain("<OutputTruncatedNotice");
    expect(messageItem).toContain("truncatedMarkOf");
  });

  it("组件两态文案键齐、双语包都登记", () => {
    for (const key of KEYS) {
      expect(typeof zh[key]).toBe("string");
      expect(typeof en[key]).toBe("string");
    }
    expect(notice).toContain("messageTruncatedLimited");
    expect(notice).toContain("messageTruncatedUnlimited");
  });
});
