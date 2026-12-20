/**
 * uitest.json 两份语言的键集合守护（DR 批2 Task 4）：本批往后四个任务要往
 * uitest.json 加一百多个键——少登记一个 en-US 的键，英文界面就会显示原始键名。
 * 递归拍平成「a.b.c」的键集合比对，两边都把对方没有的键列出来（zh 缺 / en
 * 缺 各一条断言，报告里直接看得出该往哪一边补）。
 */
import { describe, expect, it } from "vitest";
import zhCN from "../../src-react/i18n/locales/zh-CN/uitest.json";
import enUS from "../../src-react/i18n/locales/en-US/uitest.json";

/** 递归拍平成「a.b.c」的键集合（叶子是字符串） */
function flatKeys(node: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [`${prefix}${key}`]
      : flatKeys(value as Record<string, unknown>, `${prefix}${key}.`),
  );
}

describe("uitest.json 两份语言的键集合一致（DR 批2 Task 4）", () => {
  it("zh-CN 与 en-US 递归键集合相同", () => {
    const zh = new Set(flatKeys(zhCN));
    const en = new Set(flatKeys(enUS));
    expect([...zh].filter((key) => !en.has(key))).toEqual([]);
    expect([...en].filter((key) => !zh.has(key))).toEqual([]);
  });
});
