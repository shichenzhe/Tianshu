/**
 * uitest-locale 单测（locale 功能批）：option 键 uitest.locale 的解析
 * 纯函数——auto/非法/缺失 → 跟随 appLocale（装配层注入的 Electron
 * app.getLocale()，纯函数零 electron 依赖）；具体合法 BCP-47 宽松形原样
 * 返回。readUitestLocale 读库包装：option 行命中 → 解析值；读库异常 →
 * 降级 appLocale（locale 缺失不阻断开浏览器）。
 */
import { describe, expect, it, vi } from "vitest";

import {
  isUitestLocaleTag,
  readUitestLocale,
  resolveUitestLocale,
  UITEST_LOCALE_OPTION,
} from "../../electron/domains/ai/uitest/uitest-locale";

/** OptionPrismaLike 结构子集 stub（findMany 返回行可配置） */
function makeDb(rows: Array<{ name: string; value: string }>) {
  return {
    findMany: vi.fn(async () => rows),
    updateMany: vi.fn(async () => ({ count: 0 })),
    create: vi.fn(async () => ({})),
  };
}

describe("resolveUitestLocale 纯函数", () => {
  it("缺失（undefined）→ appLocale", () => {
    expect(resolveUitestLocale(undefined, "zh-CN")).toBe("zh-CN");
  });

  it("auto → appLocale（不透传字面 auto）", () => {
    expect(resolveUitestLocale("auto", "en-US")).toBe("en-US");
    expect(resolveUitestLocale("auto", "zh-CN")).toBe("zh-CN");
  });

  it("具体合法值原样返回（语言-地区 / 裸语言 / 多级子标）", () => {
    expect(resolveUitestLocale("zh-CN", "en-US")).toBe("zh-CN");
    expect(resolveUitestLocale("en", "zh-CN")).toBe("en");
    expect(resolveUitestLocale("zh-Hant-TW", "en-US")).toBe("zh-Hant-TW");
    expect(resolveUitestLocale("ja-JP", "zh-CN")).toBe("ja-JP");
  });

  it("非法值 → appLocale（空串/下划线形态/数字打头/分隔符打头/注入形态/超长主标）", () => {
    const bad = [
      "",
      "zh_CN",
      "123",
      "-CN",
      "en-US;drop table",
      "en-US../../etc",
      "abcd",
      "auto-",
    ];
    for (const raw of bad) {
      expect(resolveUitestLocale(raw, "en-US"), raw).toBe("en-US");
    }
  });
});

describe("isUitestLocaleTag 宽松校验", () => {
  it("2-3 字母主标 + 任意个 - 子标（字母/数字）为真", () => {
    expect(isUitestLocaleTag("zh")).toBe(true);
    const three = "zul";
    expect(three).toHaveLength(3);
    expect(isUitestLocaleTag(three)).toBe(true);
    expect(isUitestLocaleTag("zh-CN")).toBe(true);
    expect(isUitestLocaleTag("en-US-x-twain")).toBe(true);
  });

  it("auto 天然不匹配（四字母主标）；空串/分隔符形态为假", () => {
    expect(isUitestLocaleTag("auto")).toBe(false);
    expect(isUitestLocaleTag("")).toBe(false);
    expect(isUitestLocaleTag("-CN")).toBe(false);
    expect(isUitestLocaleTag("zh_CN")).toBe(false);
  });
});

describe("readUitestLocale 读库包装", () => {
  it("option 行命中具体值 → 解析值", async () => {
    const db = makeDb([{ name: UITEST_LOCALE_OPTION, value: "ja-JP" }]);
    await expect(readUitestLocale(db, "zh-CN")).resolves.toBe("ja-JP");
  });

  it("option 行 auto / 无行 → appLocale", async () => {
    const autoDb = makeDb([{ name: UITEST_LOCALE_OPTION, value: "auto" }]);
    await expect(readUitestLocale(autoDb, "zh-CN")).resolves.toBe("zh-CN");
    const emptyDb = makeDb([]);
    await expect(readUitestLocale(emptyDb, "en-US")).resolves.toBe("en-US");
  });

  it("option 行非法值 → appLocale（不透传库内垃圾）", async () => {
    const db = makeDb([{ name: UITEST_LOCALE_OPTION, value: "not a locale!" }]);
    await expect(readUitestLocale(db, "zh-CN")).resolves.toBe("zh-CN");
  });

  it("读库异常 → 降级 appLocale（locale 缺失不阻断开浏览器）", async () => {
    const db = {
      findMany: vi.fn(async () => {
        throw new Error("database is closed");
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async () => ({})),
    };
    await expect(readUitestLocale(db, "zh-CN")).resolves.toBe("zh-CN");
  });
});
