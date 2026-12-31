/**
 * uitest AI 判定设置组的 i18n 键存在性（AJ5）：zh-CN / en-US 双语同批（C7）。
 */
import { describe, expect, it } from "vitest";

import enUS from "../../src-react/i18n/locales/en-US/settings.json";
import zhCN from "../../src-react/i18n/locales/zh-CN/settings.json";

const KEYS = [
  ["groups", "uitest"],
  ["uitestAi", "title"],
  ["uitestAi", "desc"],
  ["uitestAi", "saved"],
] as const;

describe("uitest AI 设置组 i18n（AJ5）", () => {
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
