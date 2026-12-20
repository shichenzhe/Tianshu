/**
 * 语言文件两份语言的键集合守护（DR 批2 Task 4 起先盖 uitest.json；终审修复
 * D-M9 扩到 common.json——本批动了它）：uitest.json 这一批要加一百多个键——少
 * 登记一个 en-US 的键，英文界面就会显示原始键名。递归拍平成「a.b.c」的键集合
 * 比对，两边都把对方没有的键列出来（zh 缺 / en 缺 各一条断言，报告里直接看
 * 得出该往哪一边补）。
 */
import { describe, expect, it } from "vitest";
import zhCommon from "../../src-react/i18n/locales/zh-CN/common.json";
import enCommon from "../../src-react/i18n/locales/en-US/common.json";
import zhUitest from "../../src-react/i18n/locales/zh-CN/uitest.json";
import enUitest from "../../src-react/i18n/locales/en-US/uitest.json";

/** 守护的命名空间：[zh-CN, en-US] */
const NAMESPACES: Record<
  string,
  [Record<string, unknown>, Record<string, unknown>]
> = {
  common: [zhCommon, enCommon],
  uitest: [zhUitest, enUitest],
};

/** 递归拍平成「a.b.c」的键集合（叶子是字符串） */
function flatKeys(node: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [`${prefix}${key}`]
      : flatKeys(value as Record<string, unknown>, `${prefix}${key}.`),
  );
}

for (const [namespace, [zhFile, enFile]] of Object.entries(NAMESPACES)) {
  describe(`${namespace}.json 两份语言的键集合一致`, () => {
    it("zh-CN 与 en-US 递归键集合相同", () => {
      const zh = new Set(flatKeys(zhFile));
      const en = new Set(flatKeys(enFile));
      expect([...zh].filter((key) => !en.has(key))).toEqual([]);
      expect([...en].filter((key) => !zh.has(key))).toEqual([]);
    });
  });
}
