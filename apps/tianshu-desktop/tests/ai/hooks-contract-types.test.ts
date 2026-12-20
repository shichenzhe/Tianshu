/**
 * 渲染层 Hook 契约 ↔ 主进程类型的编译期绑定（HK 批修复轮 1，审阅 Mi-9）：
 * hooks.api 的内联契约是手抄副本（GA-T3 先例不跨层 import electron），本文件
 * 把它与 hook-service / core 的真源钉住——主进程改字段类型 / 可空性、渲染层
 * 删改字段名，witness 段（typecheck:witness）变红。
 * 方向语义：toMatchTypeOf = 左侧类型可赋给右侧。HookListItem 的 event 渲染层
 * 放宽为 string（同 HookRunRecord 的 event / decision / hookType 先例），
 * 全量反向不成立——反向断言按 Omit("event") 钉住其余 14 字段；其余三型主进程
 * → 渲染层单向（渲染层另放宽 hooks 为 unknown[]）。expectTypeOf 运行时为空
 * 操作，文件里仍留一个 it。
 */
import { describe, expect, expectTypeOf, it } from "vitest";

import type {
  HookConfigFile,
  HookListItem,
  HookRunRecord,
  HooksListView,
} from "@/domains/ai/hooks/api/hooks.api";
import type {
  HookListItem as MainHookListItem,
  HookRunRecord as MainHookRunRecord,
  HooksListView as MainHooksListView,
} from "../../electron/domains/ai/hooks/hook-service";
import type { ParsedHookFile } from "@tianshu/core/hooks";

describe("Hook 契约类型 witness（渲染层 ↔ 主进程编译期绑定）", () => {
  it("运行时占位：类型断言的牙在 typecheck:witness", () => {
    expect(true).toBe(true);
  });

  it("HookListItem：主进程 → 渲染层全量；反向除 event（渲染层放宽 string）外钉住", () => {
    expectTypeOf<MainHookListItem>().toMatchTypeOf<HookListItem>();
    expectTypeOf<Omit<HookListItem, "event">>().toMatchTypeOf<
      Omit<MainHookListItem, "event">
    >();
  });

  it("HooksListView / HookConfigFile / HookRunRecord：主进程 → 渲染层单向", () => {
    expectTypeOf<MainHooksListView>().toMatchTypeOf<HooksListView>();
    expectTypeOf<ParsedHookFile>().toMatchTypeOf<HookConfigFile>();
    expectTypeOf<MainHookRunRecord>().toMatchTypeOf<HookRunRecord>();
  });
});
