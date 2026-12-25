/**
 * 单节点测试结果：渲染层 TestNodeOutcome ↔ 执行核 TestSingleNodeResult 的
 * 编译期绑定（GA-T3 先例不跨层 import electron——渲染层这一份是手抄副本，
 * 真源在共享包）。两处一起改原本只是注释里的约定，本文件把它变成
 * typecheck:witness 里的一条错误：任一侧改了字段、可空性或分支形状而另一
 * 侧没跟，就红。expectTypeOf 运行时为空操作，文件里仍留一个 it。
 */
import { describe, expect, expectTypeOf, it } from "vitest";

import type { TestNodeOutcome } from "@/domains/ai/orchestration/api/orchestration.api";
import type { TestSingleNodeResult } from "@tianshu/core/graph-executor/executor";

describe("单节点测试结果 witness（渲染层 ↔ 执行核编译期绑定）", () => {
  it("运行时占位：类型断言的牙在 typecheck:witness", () => {
    expect(true).toBe(true);
  });

  it("TestNodeOutcome 与 TestSingleNodeResult 同形，两个方向都成立", () => {
    expectTypeOf<TestSingleNodeResult>().toEqualTypeOf<TestNodeOutcome>();
    expectTypeOf<TestNodeOutcome>().toEqualTypeOf<TestSingleNodeResult>();
  });
});
