// packages/tianshu-core/src/uitest/version-diff.test.ts
import { describe, expect, it } from "vitest";
import type { UitestStep } from "./schema";
import {
  diffCaseVersions,
  summarizeVersionDiff,
  type CaseVersionContent,
} from "./version-diff";

/** 一版内容（testCaseVersion 行的六个内容字段）；缺省是空用例 */
function content(
  overrides: Partial<CaseVersionContent> = {},
): CaseVersionContent {
  return {
    name: "登录",
    baseUrl: null,
    description: null,
    tagsJson: "[]",
    stepsJson: "[]",
    configJson: null,
    ...overrides,
  };
}

/** 一条最小步骤：kind 加覆盖字段——diff 只看序列化文本，不走 schema */
function step(
  kind: UitestStep["kind"],
  overrides: Record<string, unknown> = {},
): UitestStep {
  return { kind, ...overrides } as UitestStep;
}

/** 互不相同的 act 步——定位名即身份 */
const actStep = (name: string): UitestStep =>
  step("act", {
    action: "click",
    locators: [{ by: "role", role: "button", name }],
  });
const stepsJson = (...steps: UitestStep[]): string => JSON.stringify(steps);
/** 两次循环里填一个输入框的 loop 步——子步的 value 是它的变量 */
const loopStep = (value: string): UitestStep =>
  step("loop", {
    count: 2,
    steps: [
      step("act", {
        action: "fill",
        locators: [{ by: "label", label: "用户名" }],
        value,
      }),
    ],
  });

const A = actStep("A");
const B = actStep("B");
const C = actStep("C");
const D = actStep("D");
const X = actStep("X");
const Y = actStep("Y");

describe("diffCaseVersions（DR 批 3 Task 2）", () => {
  it("内容完全相同：全是 same、两侧步骤都在，元信息与配置无变化", () => {
    const same = content({
      name: "登录",
      baseUrl: "https://example.test",
      description: "登录流程",
      tagsJson: '["smoke","登录"]',
      stepsJson: stepsJson(A, B),
      configJson: '{"retryCount":1}',
    });
    expect(diffCaseVersions(same, same)).toStrictEqual({
      steps: [
        { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
        { op: "same", beforeIndex: 1, afterIndex: 1, before: B, after: B },
      ],
      meta: [],
      configKeys: [],
      stepsUnparsable: false,
    });
  });

  // toStrictEqual 把「没有这个键」也钉住：added 不带 beforeIndex / before
  it("中间插入一步：added(X) 的 afterIndex 是 1、没有 beforeIndex", () => {
    const diff = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C) }),
      content({ stepsJson: stepsJson(A, X, B, C) }),
    );
    expect(diff.steps).toStrictEqual([
      { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
      { op: "added", afterIndex: 1, after: X },
      { op: "same", beforeIndex: 1, afterIndex: 2, before: B, after: B },
      { op: "same", beforeIndex: 2, afterIndex: 3, before: C, after: C },
    ]);
  });

  it("删除一步：removed(B) 的 beforeIndex 是 1、没有 afterIndex", () => {
    const diff = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C) }),
      content({ stepsJson: stepsJson(A, C) }),
    );
    expect(diff.steps).toStrictEqual([
      { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
      { op: "removed", beforeIndex: 1, before: B },
      { op: "same", beforeIndex: 2, afterIndex: 1, before: C, after: C },
    ]);
  });

  it("同位置改一步：changed，两个序号都是 1，before 是 B、after 是 B′", () => {
    const BPrime = actStep("B′");
    const diff = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C) }),
      content({ stepsJson: stepsJson(A, BPrime, C) }),
    );
    expect(diff.steps).toStrictEqual([
      { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
      {
        op: "changed",
        beforeIndex: 1,
        afterIndex: 1,
        before: B,
        after: BPrime,
      },
      { op: "same", beforeIndex: 2, afterIndex: 2, before: C, after: C },
    ]);
  });

  it("没对上的段落按位置配：changed(B→X)，多出来的这一版是 added(Y)", () => {
    const diff = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C) }),
      content({ stepsJson: stepsJson(A, X, Y, C) }),
    );
    expect(diff.steps).toStrictEqual([
      { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
      { op: "changed", beforeIndex: 1, afterIndex: 1, before: B, after: X },
      { op: "added", afterIndex: 2, after: Y },
      { op: "same", beforeIndex: 2, afterIndex: 3, before: C, after: C },
    ]);
  });

  it("没对上的段落多出来的是删除：changed(B→X)、removed(C)", () => {
    const diff = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C, D) }),
      content({ stepsJson: stepsJson(A, X, D) }),
    );
    expect(diff.steps).toStrictEqual([
      { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
      { op: "changed", beforeIndex: 1, afterIndex: 1, before: B, after: X },
      { op: "removed", beforeIndex: 2, before: C },
      { op: "same", beforeIndex: 3, afterIndex: 2, before: D, after: D },
    ]);
  });

  it("块整步算一个单位：loop 的子步改了一个值 → 一条 changed，不展开子步", () => {
    const diff = diffCaseVersions(
      content({ stepsJson: stepsJson(A, loopStep("old"), C) }),
      content({ stepsJson: stepsJson(A, loopStep("new"), C) }),
    );
    expect(diff.steps).toStrictEqual([
      { op: "same", beforeIndex: 0, afterIndex: 0, before: A, after: A },
      {
        op: "changed",
        beforeIndex: 1,
        afterIndex: 1,
        before: loopStep("old"),
        after: loopStep("new"),
      },
      { op: "same", beforeIndex: 2, afterIndex: 2, before: C, after: C },
    ]);
  });

  it("元信息：名称变了算，标签只是换了顺序不算", () => {
    const diff = diffCaseVersions(
      content({ name: "旧名", tagsJson: '["a","b"]' }),
      content({ name: "新名", tagsJson: '["b","a"]' }),
    );
    expect(diff.meta).toEqual(["name"]);
  });

  it("配置键：变了的与新增的顶层键，按键名排序", () => {
    const diff = diffCaseVersions(
      content({ configJson: '{"retryCount":1}' }),
      content({ configJson: '{"retryCount":2,"vars":{}}' }),
    );
    expect(diff.configKeys).toEqual(["retryCount", "vars"]);
  });

  it('配置 null 与 "{}" 等价', () => {
    const diff = diffCaseVersions(
      content({ configJson: null }),
      content({ configJson: "{}" }),
    );
    expect(diff.configKeys).toEqual([]);
  });

  // 坏在上一版、坏在这一版都一样；steps 让位但元信息照比
  it.each(["oops", '{"a":1}', "[1]"])(
    "步骤解析不了（%j）：stepsUnparsable、steps 为空",
    (broken) => {
      for (const [prev, next] of [
        [
          content({ stepsJson: broken, name: "旧名" }),
          content({ stepsJson: stepsJson(A), name: "新名" }),
        ],
        [
          content({ stepsJson: stepsJson(A), name: "旧名" }),
          content({ stepsJson: broken, name: "新名" }),
        ],
      ]) {
        expect(diffCaseVersions(prev, next)).toStrictEqual({
          steps: [],
          meta: ["name"],
          configKeys: [],
          stepsUnparsable: true,
        });
      }
    },
  );
});

describe("summarizeVersionDiff（DR 批 3 Task 2）", () => {
  it("按 op 计数（改 / 增 / 删），meta 与 configKeys 原样带出", () => {
    const moreNext = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C), name: "旧名" }),
      content({
        stepsJson: stepsJson(A, X, Y, C),
        name: "新名",
        configJson: '{"retryCount":1}',
      }),
    );
    expect(summarizeVersionDiff(moreNext)).toEqual({
      stepsAdded: 1,
      stepsRemoved: 0,
      stepsChanged: 1,
      meta: ["name"],
      configKeys: ["retryCount"],
    });
    const morePrev = diffCaseVersions(
      content({ stepsJson: stepsJson(A, B, C, D), description: "旧描述" }),
      content({ stepsJson: stepsJson(A, X, D) }),
    );
    expect(summarizeVersionDiff(morePrev)).toEqual({
      stepsAdded: 0,
      stepsRemoved: 1,
      stepsChanged: 1,
      meta: ["description"],
      configKeys: [],
    });
  });
});
