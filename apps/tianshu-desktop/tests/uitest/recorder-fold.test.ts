// tests/uitest/recorder-fold.test.ts
/**
 * recorder-fold 纯函数单测（第二批 Task 1，spec R15 前置）：录制事件流
 * 去噪折叠全分支——
 * - 规则 1：同链连续 input 合并单 fill（后值覆盖；无时间窗限制，仅要求
 *   中间无其他事件——异链 / 隔 click / 隔 navigate 均不合并）；
 * - 规则 2：input 后 ≤linkNavMs 内同链 Enter → fill+press 两步（press
 *   value="Enter"）；Enter 终结合并段（后续同链 input 产新 fill）；
 * - 规则 3：无前置 input 的独立 Enter → act press；
 * - 规则 4：change → act select（value=选中值）；
 * - 规则 5：click → act click（链接判定职责前置注入脚本侧，fold 不做
 *   ——click 后窗内 navigate 仍两步并存）；
 * - 规则 6：navigate 去抖（与前一声 goto 同 URL / 与前一 navigate 间隔
 *   <linkNavMs 丢弃；恰等窗界保留；linkNavMs 可注入收紧）；
 * - 规则 7：空事件流 → []；
 * - 组合例：click→input→input→Enter→navigate → click/fill/press/goto
 *   四步。
 */
import type { LocatorChain } from "@tianshu/core/uitest/schema";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_LINK_NAV_MS,
  foldRecordedSteps,
  type RecorderEvent,
} from "../../electron/domains/ai/uitest/recorder/recorder-fold";

const CHAIN_INPUT: LocatorChain = [
  { by: "role", role: "textbox", name: "用户名" },
  { by: "css", selector: "#username" },
];
const CHAIN_INPUT_B: LocatorChain = [{ by: "testId", id: "keyword" }];
const CHAIN_BUTTON: LocatorChain = [
  { by: "role", role: "button", name: "提交" },
];
const CHAIN_SELECT: LocatorChain = [{ by: "label", label: "城市" }];
const CHAIN_LINK: LocatorChain = [{ by: "role", role: "link", name: "详情" }];

describe("foldRecordedSteps", () => {
  it("规则 1：同链连续 input 合并为单 fill，后值覆盖且无时间窗限制", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "h", ts: 0 },
      { type: "input", chain: CHAIN_INPUT, value: "he", ts: 90_000 },
      { type: "input", chain: CHAIN_INPUT, value: "hello", ts: 120_000 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "hello" },
    ]);
  });

  it("规则 1：异链 input 不合并，各自产 fill", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "h", ts: 0 },
      { type: "input", chain: CHAIN_INPUT_B, value: "x", ts: 10 },
      { type: "input", chain: CHAIN_INPUT_B, value: "xy", ts: 20 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "h" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT_B, value: "xy" },
    ]);
  });

  it("规则 1：中间隔着其他事件（click/navigate）终结合并段", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "h", ts: 0 },
      { type: "click", chain: CHAIN_BUTTON, ts: 10 },
      { type: "input", chain: CHAIN_INPUT, value: "hello", ts: 20 },
      { type: "navigate", url: "https://x.test/list", ts: 30 },
      { type: "input", chain: CHAIN_INPUT, value: "world", ts: 40 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "h" },
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "hello" },
      { kind: "goto", url: "https://x.test/list" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "world" },
    ]);
  });

  it("规则 2：input 后 ≤linkNavMs 内同链 Enter → fill+press 两步", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "hello", ts: 100 },
      {
        type: "keydown",
        chain: CHAIN_INPUT,
        key: "Enter",
        ts: 100 + DEFAULT_LINK_NAV_MS,
      },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "hello" },
      { kind: "act", action: "press", locators: CHAIN_INPUT, value: "Enter" },
    ]);
  });

  it("规则 2/3 衔接：Enter 终结合并段，后续同链 input 产新 fill", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "hello", ts: 0 },
      { type: "keydown", chain: CHAIN_INPUT, key: "Enter", ts: 50 },
      { type: "input", chain: CHAIN_INPUT, value: "world", ts: 100 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "hello" },
      { kind: "act", action: "press", locators: CHAIN_INPUT, value: "Enter" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "world" },
    ]);
  });

  it("规则 3：无前置 input 的独立 Enter → act press", () => {
    const steps = foldRecordedSteps([
      { type: "keydown", chain: CHAIN_INPUT, key: "Enter", ts: 0 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "press", locators: CHAIN_INPUT, value: "Enter" },
    ]);
  });

  it("规则 4：change → act select（value=选中值）", () => {
    const steps = foldRecordedSteps([
      { type: "change", chain: CHAIN_SELECT, value: "hangzhou", ts: 0 },
    ]);
    expect(steps).toEqual([
      {
        kind: "act",
        action: "select",
        locators: CHAIN_SELECT,
        value: "hangzhou",
      },
    ]);
  });

  it("规则 5：click → act click；窗内 navigate 不吞 click（链接判定在注入脚本侧）", () => {
    const steps = foldRecordedSteps([
      { type: "click", chain: CHAIN_LINK, ts: 0 },
      { type: "navigate", url: "https://x.test/detail", ts: 100 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "click", locators: CHAIN_LINK },
      { kind: "goto", url: "https://x.test/detail" },
    ]);
  });

  it("规则 6：与前一声 goto 同 URL 的 navigate 丢弃（间隔再远也丢）", () => {
    const steps = foldRecordedSteps([
      { type: "navigate", url: "https://x.test/a", ts: 0 },
      { type: "navigate", url: "https://x.test/a", ts: 5_000 },
    ]);
    expect(steps).toEqual([{ kind: "goto", url: "https://x.test/a" }]);
  });

  it("规则 6：与前一 navigate 间隔 <linkNavMs 的异 URL 重复丢弃", () => {
    const steps = foldRecordedSteps([
      { type: "navigate", url: "https://x.test/a", ts: 0 },
      { type: "navigate", url: "https://x.test/b", ts: 200 },
    ]);
    expect(steps).toEqual([{ kind: "goto", url: "https://x.test/a" }]);
  });

  it("规则 6：间隔恰等于 linkNavMs 不丢（丢弃判据为严格小于）", () => {
    const steps = foldRecordedSteps([
      { type: "navigate", url: "https://x.test/a", ts: 0 },
      { type: "navigate", url: "https://x.test/b", ts: DEFAULT_LINK_NAV_MS },
    ]);
    expect(steps).toEqual([
      { kind: "goto", url: "https://x.test/a" },
      { kind: "goto", url: "https://x.test/b" },
    ]);
  });

  it("规则 6：linkNavMs 可注入收紧去抖窗", () => {
    const events: RecorderEvent[] = [
      { type: "navigate", url: "https://x.test/a", ts: 0 },
      { type: "navigate", url: "https://x.test/b", ts: 200 },
    ];
    expect(foldRecordedSteps(events, { linkNavMs: 100 })).toEqual([
      { kind: "goto", url: "https://x.test/a" },
      { kind: "goto", url: "https://x.test/b" },
    ]);
  });

  it("规则 7：空事件流 → []", () => {
    expect(foldRecordedSteps([])).toEqual([]);
  });

  it("组合例：click→input→input→Enter→navigate → click/fill/press/goto 四步", () => {
    const steps = foldRecordedSteps([
      { type: "click", chain: CHAIN_LINK, ts: 0 },
      { type: "input", chain: CHAIN_INPUT, value: "h", ts: 50 },
      { type: "input", chain: CHAIN_INPUT, value: "he", ts: 100 },
      { type: "keydown", chain: CHAIN_INPUT, key: "Enter", ts: 200 },
      { type: "navigate", url: "https://x.test/done", ts: 300 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "click", locators: CHAIN_LINK },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "he" },
      { kind: "act", action: "press", locators: CHAIN_INPUT, value: "Enter" },
      { kind: "goto", url: "https://x.test/done" },
    ]);
  });
});

describe("foldRecordedSteps per-page 分桶（第三批多标签捕获）", () => {
  it("跨 page 同链 input 不合并（各自产 fill）；同 page 连续仍合并", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "a", ts: 0, page: 0 },
      { type: "input", chain: CHAIN_INPUT, value: "ab", ts: 10, page: 1 },
      { type: "input", chain: CHAIN_INPUT, value: "ab!", ts: 20, page: 1 },
      { type: "click", chain: CHAIN_BUTTON, ts: 30, page: 1 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "a" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "ab!" },
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
    ]);
  });

  it("跨 page 同 URL navigate 不去抖（各自产 goto）；同 page 去抖照旧", () => {
    const steps = foldRecordedSteps([
      { type: "navigate", url: "https://x.test/a", ts: 0, page: 0 },
      { type: "navigate", url: "https://x.test/a", ts: 10, page: 1 },
      { type: "navigate", url: "https://x.test/a", ts: 20, page: 0 },
      { type: "navigate", url: "https://x.test/a", ts: 30, page: 1 },
    ]);
    expect(steps).toEqual([
      { kind: "goto", url: "https://x.test/a" },
      { kind: "goto", url: "https://x.test/a" },
    ]);
  });

  it("同 page 间隔 <linkNavMs 的异 URL 重复丢弃；异 page 同间隔不去抖", () => {
    const steps = foldRecordedSteps([
      { type: "navigate", url: "https://x.test/a", ts: 0, page: 0 },
      { type: "navigate", url: "https://x.test/b", ts: 100, page: 1 },
      { type: "navigate", url: "https://x.test/c", ts: 200, page: 0 },
    ]);
    // b 异 page 不受 a 的间隔窗牵连（去抖若不分桶：100<500 会丢）；
    // c 回到 page 0：与同桶 a 间隔 200<500 异 URL → 丢弃
    expect(steps).toEqual([
      { kind: "goto", url: "https://x.test/a" },
      { kind: "goto", url: "https://x.test/b" },
    ]);
  });

  it("时序交错：步骤产出顺序仍为事件时间序（分桶只影响合并/去抖判定）", () => {
    const steps = foldRecordedSteps([
      { type: "click", chain: CHAIN_BUTTON, ts: 0, page: 0 },
      { type: "input", chain: CHAIN_INPUT, value: "a", ts: 10, page: 1 },
      { type: "input", chain: CHAIN_INPUT, value: "b", ts: 20, page: 0 },
      { type: "navigate", url: "https://x.test/1", ts: 30, page: 1 },
      { type: "input", chain: CHAIN_INPUT, value: "bb", ts: 40, page: 0 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "a" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "b" },
      { kind: "goto", url: "https://x.test/1" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "bb" },
    ]);
  });

  it("无 page 旧事件归同一桶：同链连续 input 仍合并（既有例零破坏）", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "h", ts: 0 },
      { type: "input", chain: CHAIN_INPUT, value: "hello", ts: 100 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "hello" },
    ]);
  });

  it("无 page 旧事件与带 page 事件互为异桶（同链不合并、同 URL 不去抖）", () => {
    const steps = foldRecordedSteps([
      { type: "input", chain: CHAIN_INPUT, value: "old", ts: 0 },
      { type: "input", chain: CHAIN_INPUT, value: "new", ts: 10, page: 0 },
      { type: "navigate", url: "https://x.test/a", ts: 20 },
      { type: "navigate", url: "https://x.test/a", ts: 30, page: 0 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "old" },
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "new" },
      { kind: "goto", url: "https://x.test/a" },
      { kind: "goto", url: "https://x.test/a" },
    ]);
  });
});
