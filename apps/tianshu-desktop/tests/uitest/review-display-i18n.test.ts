/**
 * 复核三态文案的 i18n 键存在性（AI 判定批 2 Task 4，AJ17）：zh-CN / en-US
 * 双语同批（照 tests/app-settings/uitest-ai-i18n.test.ts 的 it.each 双语键
 * 形态，换 uitest.json）。徽标（截图 tab）与步骤详情的 Fact 同用这一组键，
 * 批 4 报告面沿用——这里钉住两边都别漏登记。
 * 批 3（2027-01-01，AJ20）追加错误摘要卡「AI 解释」一组的五键（diagnoseButton
 * / diagnosing / diagnosisTitle / diagnosisCollapse / diagnosisExpand——
 * 按钮两态、结论区标题与收放），同样钉双语同批。
 * 批 4（2027-01-01，AJ28/AJ30）：追加 ai 断言的句子（sentence.expectAi）与
 * 徽标（aiAssert.badge）、config「AI 判定」组的五键（title.ai 是三级键、
 * 开关、两个下拉与「跟随全局默认」缺省项）与两条防御校验的 issue 文案
 * （config.issue.* 三级键）——键路径的取值改为逐层下钻，两级键不受影响。
 */
import { describe, expect, it } from "vitest";

import enUS from "../../src-react/i18n/locales/en-US/uitest.json";
import zhCN from "../../src-react/i18n/locales/zh-CN/uitest.json";

const KEYS = [
  ["aiReview", "label"],
  ["aiReview", "statusAgrees"],
  ["aiReview", "statusDisagrees"],
  ["aiReview", "statusUndetermined"],
  ["errorCard", "diagnoseButton"],
  ["errorCard", "diagnosing"],
  ["errorCard", "diagnosisTitle"],
  ["errorCard", "diagnosisCollapse"],
  ["errorCard", "diagnosisExpand"],
  // 批 4（AJ28/AJ30）：ai 断言的句子与徽标
  ["sentence", "expectAi"],
  ["aiAssert", "badge"],
  // 批 4：config「AI 判定」组（title.ai 是三级键）
  ["config", "title", "ai"],
  ["config", "aiReviewSwitch"],
  ["config", "aiReviewModel"],
  ["config", "aiAssertModel"],
  ["config", "aiModelDefault"],
  // 批 4：模型编号防御校验的两条 issue（config.issue.* 也是三级键）
  ["config", "issue", "aiReviewModelInvalid"],
  ["config", "issue", "aiAssertModelInvalid"],
] as const;

/** 按路径逐层取值（KEYS 里有二级键与三级键——config.title.ai /
 *  config.issue.*；路径中途不是对象或叶子不是字符串按 undefined） */
const textAt = (
  file: Record<string, unknown>,
  path: readonly string[],
): string | undefined => {
  const value = path.reduce<unknown>(
    (node, key) =>
      node !== null && typeof node === "object"
        ? (node as Record<string, unknown>)[key]
        : undefined,
    file,
  );
  return typeof value === "string" ? value : undefined;
};

describe("uitest 复核三态文案 i18n（AI 判定批 2，AJ17）", () => {
  it.each(KEYS.map((key) => [key.join("."), key] as const))(
    "%s 双语在场且非空",
    (_label, path) => {
      expect(
        textAt(zhCN as Record<string, unknown>, path)?.length ?? 0,
      ).toBeGreaterThan(0);
      expect(
        textAt(enUS as Record<string, unknown>, path)?.length ?? 0,
      ).toBeGreaterThan(0);
    },
  );
});
