/**
 * 复核三态文案的 i18n 键存在性（AI 判定批 2 Task 4，AJ17）：zh-CN / en-US
 * 双语同批（照 tests/app-settings/uitest-ai-i18n.test.ts 的 it.each 双语键
 * 形态，换 uitest.json）。徽标（截图 tab）与步骤详情的 Fact 同用这一组键，
 * 批 4 报告面沿用——这里钉住两边都别漏登记。
 */
import { describe, expect, it } from "vitest";

import enUS from "../../src-react/i18n/locales/en-US/uitest.json";
import zhCN from "../../src-react/i18n/locales/zh-CN/uitest.json";

const KEYS = [
  ["aiReview", "label"],
  ["aiReview", "statusAgrees"],
  ["aiReview", "statusDisagrees"],
  ["aiReview", "statusUndetermined"],
] as const;

describe("uitest 复核三态文案 i18n（AI 判定批 2，AJ17）", () => {
  it.each(KEYS.map((key) => [key.join("."), key] as const))(
    "%s 双语在场且非空",
    (_label, [section, key]) => {
      const zh = (zhCN as Record<string, Record<string, string>>)[section]?.[
        key
      ];
      const en = (enUS as Record<string, Record<string, string>>)[section]?.[
        key
      ];
      expect(zh?.length ?? 0).toBeGreaterThan(0);
      expect(en?.length ?? 0).toBeGreaterThan(0);
    },
  );
});
