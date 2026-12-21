/**
 * 版本历史的展示小工具（DR 批3 Task 12，lib/version-diff-view.ts；规格 DR47、
 * DR63，裁定 B3-4）：core 的 summarizeVersionDiff 回结构化计数，不回句子——句子
 * 在渲染层这里拼。真实 i18n（zh-CN）据成品文案断言，同时证明 detail.versions.*
 * 一组的键在语言文件里登记了（en-US 的键集合由 uitest-i18n-keys.test 守）。
 * - describeVersionSummary：步骤三类按 新增、删除、修改 的次序，各段用「，」连；
 *   元信息字段名用「、」连；配置键跟在「配置」后面；只出非零、非空的段；全空
 *   出「没有变化」（记了一版但摘要全零是会出现的：只把标签换了顺序的保存）。
 * - en-US 带 {{n}} 的三条避开复数形式（控制器裁定：两份语言文件键集合必须相同，
 *   不能用 _one / _other 后缀键）——1 与 2 都是「Added N step(s)」。
 * - versionSourceKey / metaFieldLabelKey：文案 key 的拼接单份。
 * - metaFieldValue / configKeyValue：差异面板「信息变化」两边的显示值——空值「—」、
 *   标签按数组、配置键的 JSON 值。
 */
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import type {
  CaseVersionContent,
  CaseVersionSummary,
} from "@tianshu/core/uitest/version-diff";
import "../../src-react/i18n";
import i18n from "../../src-react/i18n";
import {
  configKeyValue,
  describeVersionSummary,
  metaFieldLabelKey,
  metaFieldValue,
  versionSourceKey,
} from "../../src-react/domains/ai/uitest/lib/version-diff-view";

const t: TFunction = i18n.t;

/** 一版的内容（差异面板「信息变化」的取值源） */
const CONTENT: CaseVersionContent = {
  name: "登录冒烟",
  baseUrl: null,
  description: "",
  tagsJson: JSON.stringify(["冒烟", "P1"]),
  stepsJson: "[]",
  configJson: JSON.stringify({ retryCount: 1, viewport: { width: 1280 } }),
};

/** 全零摘要，按需覆盖 */
function summary(patch: Partial<CaseVersionSummary> = {}): CaseVersionSummary {
  return {
    stepsAdded: 0,
    stepsRemoved: 0,
    stepsChanged: 0,
    meta: [],
    configKeys: [],
    ...patch,
  };
}

describe("describeVersionSummary（DR 批3 Task 12，B3-4）", () => {
  it("只有新增：新增 2 步", () => {
    expect(describeVersionSummary(t, summary({ stepsAdded: 2 }))).toBe(
      "新增 2 步",
    );
  });

  it("三类都有：新增、删除、修改依次，用「，」连接", () => {
    expect(
      describeVersionSummary(
        t,
        summary({ stepsAdded: 1, stepsRemoved: 2, stepsChanged: 3 }),
      ),
    ).toBe("新增 1 步，删除 2 步，修改 3 步");
  });

  it("元信息与配置：改了名称、入口地址，配置 retryCount", () => {
    expect(
      describeVersionSummary(
        t,
        summary({ meta: ["name", "baseUrl"], configKeys: ["retryCount"] }),
      ),
    ).toBe("改了名称、入口地址，配置 retryCount");
  });

  it("全空：没有变化", () => {
    expect(describeVersionSummary(t, summary())).toBe("没有变化");
  });

  it("步骤、元信息、配置都有：先步骤、再信息、最后配置；四个字段名与多个键各用「、」连", () => {
    expect(
      describeVersionSummary(
        t,
        summary({
          stepsAdded: 1,
          meta: ["name", "baseUrl", "description", "tags"],
          configKeys: ["retryCount", "stopOnFailure"],
        }),
      ),
    ).toBe(
      "新增 1 步，改了名称、入口地址、描述、标签，配置 retryCount、stopOnFailure",
    );
  });

  it("只有配置变了：句子以「配置」开头，没有前导分隔符", () => {
    expect(
      describeVersionSummary(t, summary({ configKeys: ["viewport"] })),
    ).toBe("配置 viewport");
  });

  it("en-US 带 {{n}} 的三条不走复数形式：1 与 2 都是 step(s)，没有原始键名漏出", () => {
    const en = (key: string, opts: Record<string, unknown>) =>
      i18n.t(key, { ...opts, lng: "en-US" });
    expect(en("uitest:detail.versions.summary.added", { n: 1 })).toBe(
      "Added 1 step(s)",
    );
    expect(
      describeVersionSummary(en, summary({ stepsAdded: 2, stepsRemoved: 1 })),
    ).toBe("Added 2 step(s), Removed 1 step(s)");
    expect(describeVersionSummary(en, summary())).toBe("No changes");
  });
});

describe("文案 key 的拼接", () => {
  it("versionSourceKey：uitest:versionSource.<source>", () => {
    expect(versionSourceKey("heal")).toBe("uitest:versionSource.heal");
    expect(t(versionSourceKey("heal"))).toBe("AI 修复");
  });

  it("metaFieldLabelKey：uitest:detail.versions.field.<field>，四个字段都有译文", () => {
    expect(metaFieldLabelKey("baseUrl")).toBe(
      "uitest:detail.versions.field.baseUrl",
    );
    expect(
      (["name", "baseUrl", "description", "tags"] as const).map((field) =>
        t(metaFieldLabelKey(field)),
      ),
    ).toEqual(["名称", "入口地址", "描述", "标签"]);
  });
});

describe("「信息变化」两边的显示值", () => {
  it("metaFieldValue：名称照原文；入口地址 / 描述为空显示「—」；标签按数组解析、逗号连接，没有显示「—」", () => {
    expect(metaFieldValue("name", CONTENT)).toBe("登录冒烟");
    expect(metaFieldValue("baseUrl", CONTENT)).toBe("—");
    expect(metaFieldValue("description", CONTENT)).toBe("—");
    expect(metaFieldValue("tags", CONTENT)).toBe("冒烟, P1");
    expect(metaFieldValue("tags", { ...CONTENT, tagsJson: "not json" })).toBe(
      "—",
    );
  });

  it("configKeyValue：顶层键的 JSON 值（对象也序列化成一行）；没有这个键、配置为 null、配置解析不了都显示「—」", () => {
    expect(configKeyValue(CONTENT.configJson, "retryCount")).toBe("1");
    expect(configKeyValue(CONTENT.configJson, "viewport")).toBe(
      '{"width":1280}',
    );
    expect(configKeyValue(CONTENT.configJson, "stopOnFailure")).toBe("—");
    expect(configKeyValue(null, "retryCount")).toBe("—");
    expect(configKeyValue("{bad", "retryCount")).toBe("—");
    expect(configKeyValue("[1,2]", "retryCount")).toBe("—");
  });

  it("只认自有键（终审修复波 V-04）：键名撞上原型上的名字（toString、constructor）时，没有这个键的一侧显示「—」，不取到原型上的函数", () => {
    expect(configKeyValue('{"toString":1}', "toString")).toBe("1");
    expect(configKeyValue("{}", "toString")).toBe("—");
    expect(configKeyValue(null, "constructor")).toBe("—");
    expect(configKeyValue('{"__proto__":2}', "__proto__")).toBe("2");
  });
});
