// tests/uitest/recorder-fold.test.ts
/**
 * recorder-fold 纯函数单测（第二批 Task 1，spec R15 前置；PA 批 5 Task 1
 * 扩至规则 13 与 foldHoldingTail）：录制事件流去噪折叠全分支——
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
 *   四步；
 * - 规则 8：toggle → act check / act uncheck（checked 定动作，不带
 *   value）；
 * - 规则 9：dblclick 回溯末尾同目标连续 click——窗口内至多两条并入
 *   （恰等窗界保留；隔着其他事件 / seal 之后 / 异 frames / 异 page 不回溯；
 *   三条窗口内 click 只并入末尾两条——上界钉住；dblclickWindowMs 可注入
 *   收紧）；
 * - 规则 10：contextmenu → act rightclick；
 * - 规则 11：dragstart + drop → act drag（locators=源链、to=目标链；
 *   frames 深等才配对；dragend 与产不产步的 drop 都清待配对；新 dragstart
 *   覆盖旧源；拖拽中不会出现的事件入流即清源——dragend 丢失时旧源不滞留）；
 * - 规则 12：filechange → act upload（前 UPLOAD_MAX_FILES 个文件名各成
 *   一个空内容占位；空列表不产步）；
 * - 规则 13：事件 frames 非空才落产物键（缺省 / 空数组不落键）；
 * - 同链判定含 frames 深等（input 合并 / 双击回溯 / held 连段；缺省与
 *   空数组等价）；
 * - seal 不产步，且终结 input 合并段与 click 连段；
 * - foldHoldingTail：held = 末事件为 input → 1，否则末尾同目标 click
 *   连段长，其余 0。
 */
import type {
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import { UPLOAD_MAX_FILES } from "@tianshu/core/uitest/upload";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_DBLCLICK_WINDOW_MS,
  DEFAULT_LINK_NAV_MS,
  foldHoldingTail,
  foldRecordedSteps,
  type RecorderEvent,
} from "../../electron/domains/ai/uitest/recorder/recorder-fold";

/** act 步窄类型（断言里直读 files 等可选键，UitestStep 联合上不可直取） */
type ActStep = Extract<UitestStep, { kind: "act" }>;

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

const CHAIN_CB: LocatorChain = [
  { by: "role", role: "checkbox" },
  { by: "css", selector: "#cb" },
];
const CHAIN_DBL: LocatorChain = [
  { by: "text", text: "双击目标" },
  { by: "css", selector: "#dbl" },
];
const CHAIN_SRC: LocatorChain = [{ by: "css", selector: "#src" }];
const CHAIN_DST: LocatorChain = [{ by: "css", selector: "#dst" }];
const CHAIN_FILES: LocatorChain = [{ by: "css", selector: "#files" }];
const IN_FRAME: FramePath = [[{ by: "css", selector: "#rec-frame" }]];

describe("foldRecordedSteps 新动作折叠（PA 批 5 规则 8–13）", () => {
  // 事件构造简写：click / dblclick 缺省落 CHAIN_BUTTON，input 缺省落 CHAIN_INPUT
  const click = (ts: number, chain = CHAIN_BUTTON): RecorderEvent => ({
    type: "click",
    chain,
    ts,
  });
  const dblclick = (ts: number, chain = CHAIN_BUTTON): RecorderEvent => ({
    type: "dblclick",
    chain,
    ts,
  });
  const input = (
    value: string,
    chain = CHAIN_INPUT,
    ts = 0,
  ): RecorderEvent => ({
    type: "input",
    chain,
    value,
    ts,
  });

  it("规则 8：toggle → act check / act uncheck（checked 定动作；不带 value）", () => {
    expect(
      foldRecordedSteps([
        { type: "toggle", chain: CHAIN_CB, checked: true, ts: 0 },
        { type: "toggle", chain: CHAIN_CB, checked: false, ts: 100 },
      ]),
    ).toEqual([
      { kind: "act", action: "check", locators: CHAIN_CB },
      { kind: "act", action: "uncheck", locators: CHAIN_CB },
    ]);
  });

  it("规则 9：dblclick 回溯窗口内末尾至多两条同链连续 click，再追加 act dblclick", () => {
    expect(
      foldRecordedSteps([
        { type: "click", chain: CHAIN_BUTTON, ts: 0 },
        { type: "click", chain: CHAIN_BUTTON, ts: 120 },
        { type: "click", chain: CHAIN_DBL, ts: 1_000 },
        { type: "click", chain: CHAIN_DBL, ts: 1_090 },
        { type: "dblclick", chain: CHAIN_DBL, ts: 1_090 },
      ]),
    ).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "dblclick", locators: CHAIN_DBL },
    ]);
  });

  it('规则 12：filechange → act upload——每个文件名一个占位 { name, content: "" }', () => {
    expect(
      foldRecordedSteps([
        {
          type: "filechange",
          chain: CHAIN_FILES,
          files: ["a.txt", "b.csv"],
          ts: 0,
        },
      ]),
    ).toEqual([
      {
        kind: "act",
        action: "upload",
        locators: CHAIN_FILES,
        files: [
          { name: "a.txt", content: "" },
          { name: "b.csv", content: "" },
        ],
      },
    ]);
  });

  it("规则 12：超过 UPLOAD_MAX_FILES 只录前 UPLOAD_MAX_FILES 个；空列表不产步", () => {
    const names = Array.from(
      { length: UPLOAD_MAX_FILES + 2 },
      (_, i) => `f${i}.txt`,
    );
    const [upload, ...rest] = foldRecordedSteps([
      {
        type: "filechange",
        chain: CHAIN_FILES,
        files: names,
        ts: 0,
        frames: IN_FRAME,
      },
    ]) as ActStep[];
    expect(rest).toEqual([]);
    expect(upload).toEqual({
      kind: "act",
      action: "upload",
      locators: CHAIN_FILES,
      frames: IN_FRAME,
      files: names
        .slice(0, UPLOAD_MAX_FILES)
        .map((name) => ({ name, content: "" })),
    });
    // 产物键序（JSON 文本会被下游逐字比对）：frames 在 files 前
    expect(Object.keys(upload)).toEqual([
      "kind",
      "action",
      "locators",
      "frames",
      "files",
    ]);
    expect(
      foldRecordedSteps([
        { type: "filechange", chain: CHAIN_FILES, files: [], ts: 0 },
      ]),
    ).toEqual([]);
  });

  it("规则 10：contextmenu → act rightclick", () => {
    expect(
      foldRecordedSteps([{ type: "contextmenu", chain: CHAIN_BUTTON, ts: 0 }]),
    ).toEqual([{ kind: "act", action: "rightclick", locators: CHAIN_BUTTON }]);
    // 规则 13：带 frames 的右键产物步带 frames
    expect(
      foldRecordedSteps([
        { type: "contextmenu", chain: CHAIN_BUTTON, ts: 0, frames: IN_FRAME },
      ]),
    ).toEqual([
      {
        kind: "act",
        action: "rightclick",
        locators: CHAIN_BUTTON,
        frames: IN_FRAME,
      },
    ]);
  });

  it("规则 11：dragstart + drop → act drag（locators=源链、to=目标链）", () => {
    const steps = foldRecordedSteps([
      { type: "dragstart", chain: CHAIN_SRC, ts: 0 },
      { type: "drop", chain: CHAIN_DST, ts: 50 },
      { type: "dragend", ts: 60 },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "drag", locators: CHAIN_SRC, to: CHAIN_DST },
    ]);
    // 产物键序：to 在 frames 前
    expect(Object.keys(steps[0])).toEqual(["kind", "action", "locators", "to"]);
    // 源与 drop 同帧（frames 深等）→ 产步并带该 frames
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0, frames: IN_FRAME },
        { type: "drop", chain: CHAIN_DST, ts: 50, frames: IN_FRAME },
      ]),
    ).toEqual([
      {
        kind: "act",
        action: "drag",
        locators: CHAIN_SRC,
        to: CHAIN_DST,
        frames: IN_FRAME,
      },
    ]);
  });

  it("规则 11：dragend 清掉待配对——取消的拖拽不产步；drop 之后待配对也清掉", () => {
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0 },
        { type: "dragend", ts: 10 },
        { type: "drop", chain: CHAIN_DST, ts: 20 },
      ]),
    ).toEqual([]);
    // 无源的 drop 不产步
    expect(
      foldRecordedSteps([{ type: "drop", chain: CHAIN_DST, ts: 0 }]),
    ).toEqual([]);
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0 },
        { type: "drop", chain: CHAIN_DST, ts: 50 },
        { type: "drop", chain: CHAIN_FILES, ts: 60 },
      ]),
    ).toEqual([
      { kind: "act", action: "drag", locators: CHAIN_SRC, to: CHAIN_DST },
    ]);
  });

  it("规则 11：源与 drop 的 frames 不同（跨 frame）不产步", () => {
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0, frames: IN_FRAME },
        { type: "drop", chain: CHAIN_DST, ts: 50 },
      ]),
    ).toEqual([]);
    // 不产步的 drop 同样清掉待配对：其后带 frames 的 drop 无源可配
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0, frames: IN_FRAME },
        { type: "drop", chain: CHAIN_DST, ts: 50 },
        { type: "drop", chain: CHAIN_DST, ts: 60, frames: IN_FRAME },
      ]),
    ).toEqual([]);
  });

  it("规则 11：dragstart 之后来了拖拽中不会出现的事件 → 待配对的源作废，其后的 drop 不配对（拖拽源滞留）", () => {
    // dragend 丢失（拖拽途中源文档被替换 / 跨帧乱序）：没有这条，滞留的源会
    // 与 9 秒后的 drop 配出并不存在的 act drag
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0 },
        click(5_000),
        { type: "drop", chain: CHAIN_DST, ts: 9_000 },
      ]),
    ).toEqual([{ kind: "act", action: "click", locators: CHAIN_BUTTON }]);
    // 拖拽进行中物理上不会出现的事件逐个清源
    const interrupting: RecorderEvent[] = [
      { type: "keydown", chain: CHAIN_INPUT, key: "Enter", ts: 5_000 },
      input("a", CHAIN_INPUT, 5_000),
      { type: "toggle", chain: CHAIN_CB, checked: true, ts: 5_000 },
      { type: "filechange", chain: CHAIN_FILES, files: ["a.txt"], ts: 5_000 },
      dblclick(5_000),
      { type: "contextmenu", chain: CHAIN_BUTTON, ts: 5_000 },
      { type: "navigate", url: "https://x.test/next", ts: 5_000 },
    ];
    for (const event of interrupting) {
      const steps = foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0 },
        event,
        { type: "drop", chain: CHAIN_DST, ts: 9_000 },
      ]);
      const dragged = steps.some(
        (step) => step.kind === "act" && step.action === "drag",
      );
      expect(dragged, `隔 ${event.type} 之后仍配出 drag`).toBe(false);
    }
  });

  it("规则 11：新的 dragstart 覆盖旧源——配对取最近一声 dragstart", () => {
    expect(
      foldRecordedSteps([
        { type: "dragstart", chain: CHAIN_SRC, ts: 0 },
        { type: "dragstart", chain: CHAIN_FILES, ts: 10 },
        { type: "drop", chain: CHAIN_DST, ts: 20 },
      ]),
    ).toEqual([
      { kind: "act", action: "drag", locators: CHAIN_FILES, to: CHAIN_DST },
    ]);
  });

  it("规则 9：窗口外的单击不回溯（时间差恰等于窗口也保留）", () => {
    expect(
      foldRecordedSteps([click(0), dblclick(DEFAULT_DBLCLICK_WINDOW_MS)]),
    ).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
    expect(foldRecordedSteps([click(0), click(100), dblclick(100)])).toEqual([
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
  });

  it("规则 9：隔着其他事件的 click 不回溯", () => {
    expect(
      foldRecordedSteps([
        click(0, CHAIN_DBL),
        input("a", CHAIN_DBL, 10),
        click(20, CHAIN_DBL),
        dblclick(20, CHAIN_DBL),
      ]),
    ).toEqual([
      { kind: "act", action: "click", locators: CHAIN_DBL },
      { kind: "act", action: "fill", locators: CHAIN_DBL, value: "a" },
      { kind: "act", action: "dblclick", locators: CHAIN_DBL },
    ]);
  });

  it("规则 9：三击 → dblclick + click", () => {
    expect(
      foldRecordedSteps([click(0), click(91), dblclick(91), click(183)]),
    ).toEqual([
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
    ]);
  });

  it("规则 9：至多并入两条——三条窗口内的同链 click 只回溯末尾两条（钉 DBLCLICK_ABSORB_MAX）", () => {
    expect(
      foldRecordedSteps([click(0), click(100), click(200), dblclick(200)]),
    ).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
  });

  it("规则 9：dblclick 不回溯异 page 的 click（同链判定含 page）", () => {
    expect(
      foldRecordedSteps([
        { type: "click", chain: CHAIN_BUTTON, ts: 0, page: 0 },
        { type: "dblclick", chain: CHAIN_BUTTON, ts: 100, page: 1 },
      ]),
    ).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
  });

  it("规则 9：seal 之后到达的 dblclick 不回溯已放行的 click", () => {
    expect(
      foldRecordedSteps([click(0), { type: "seal", ts: 300 }, dblclick(100)]),
    ).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
  });

  it("dblclickWindowMs 可注入收紧", () => {
    const events: RecorderEvent[] = [click(0), dblclick(300)];
    expect(foldRecordedSteps(events)).toEqual([
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
    expect(foldRecordedSteps(events, { dblclickWindowMs: 200 })).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
  });

  it("同链判定含 frames：同 page 同 chain 异 frames 的 input 不合并；dblclick 不回溯异 frames 的 click", () => {
    // 规则 1：异 frames 的连续 input 是两段 fill
    expect(
      foldRecordedSteps([
        { type: "input", chain: CHAIN_INPUT, value: "a", ts: 0 },
        {
          type: "input",
          chain: CHAIN_INPUT,
          value: "ab",
          ts: 10,
          frames: IN_FRAME,
        },
      ]),
    ).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "a" },
      {
        kind: "act",
        action: "fill",
        locators: CHAIN_INPUT,
        frames: IN_FRAME,
        value: "ab",
      },
    ]);
    // 规则 9：异 frames 的 click 不回溯；同 frames 照常回溯
    const inFrameClick: RecorderEvent = {
      type: "click",
      chain: CHAIN_BUTTON,
      ts: 0,
      frames: IN_FRAME,
    };
    expect(foldRecordedSteps([inFrameClick, dblclick(100)])).toEqual([
      {
        kind: "act",
        action: "click",
        locators: CHAIN_BUTTON,
        frames: IN_FRAME,
      },
      { kind: "act", action: "dblclick", locators: CHAIN_BUTTON },
    ]);
    expect(
      foldRecordedSteps([
        inFrameClick,
        { type: "dblclick", chain: CHAIN_BUTTON, ts: 100, frames: IN_FRAME },
      ]),
    ).toEqual([
      {
        kind: "act",
        action: "dblclick",
        locators: CHAIN_BUTTON,
        frames: IN_FRAME,
      },
    ]);
    // 缺省与空数组等价：均为同链
    expect(
      foldRecordedSteps([
        { type: "input", chain: CHAIN_INPUT, value: "a", ts: 0 },
        { type: "input", chain: CHAIN_INPUT, value: "ab", ts: 10, frames: [] },
      ]),
    ).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_INPUT, value: "ab" },
    ]);
    expect(
      foldRecordedSteps([
        { type: "click", chain: CHAIN_BUTTON, ts: 0, frames: [] },
        dblclick(100),
      ]),
    ).toEqual([{ kind: "act", action: "dblclick", locators: CHAIN_BUTTON }]);
  });

  it("规则 13：带 frames 的事件产物步带 frames；缺省或空数组的步不落键", () => {
    const steps = foldRecordedSteps([
      { type: "click", chain: CHAIN_BUTTON, ts: 0, frames: [] },
      { type: "click", chain: CHAIN_BUTTON, ts: 10, frames: IN_FRAME },
      {
        type: "input",
        chain: CHAIN_INPUT,
        value: "a",
        ts: 20,
        frames: IN_FRAME,
      },
      {
        type: "toggle",
        chain: CHAIN_CB,
        checked: true,
        ts: 30,
        frames: IN_FRAME,
      },
      {
        type: "keydown",
        chain: CHAIN_INPUT,
        key: "Enter",
        ts: 40,
        frames: IN_FRAME,
      },
      {
        type: "change",
        chain: CHAIN_SELECT,
        value: "hangzhou",
        ts: 50,
        frames: IN_FRAME,
      },
    ]);
    expect(steps).toEqual([
      { kind: "act", action: "click", locators: CHAIN_BUTTON },
      {
        kind: "act",
        action: "click",
        locators: CHAIN_BUTTON,
        frames: IN_FRAME,
      },
      {
        kind: "act",
        action: "fill",
        locators: CHAIN_INPUT,
        frames: IN_FRAME,
        value: "a",
      },
      { kind: "act", action: "check", locators: CHAIN_CB, frames: IN_FRAME },
      {
        kind: "act",
        action: "press",
        locators: CHAIN_INPUT,
        frames: IN_FRAME,
        value: "Enter",
      },
      {
        kind: "act",
        action: "select",
        locators: CHAIN_SELECT,
        frames: IN_FRAME,
        value: "hangzhou",
      },
    ]);
    expect(steps[0]).not.toHaveProperty("frames");
    // 产物键序：frames 在 value 前
    expect(Object.keys(steps[2])).toEqual([
      "kind",
      "action",
      "locators",
      "frames",
      "value",
    ]);
  });

  it("foldHoldingTail：末事件 input → held 1；末尾同链 click 连段 → 段长；异链 / 异 page / 异 frames / 其他事件截断；稳定流 0", () => {
    const heldOf = (events: RecorderEvent[]): number =>
      foldHoldingTail(events).held;
    expect(heldOf([input("a"), input("ab", CHAIN_INPUT, 10)])).toBe(1);
    expect(heldOf([click(0), click(100), click(200)])).toBe(3);
    // 异链 / 异 page / 异 frames 截断：连段只剩末尾一条
    expect(heldOf([click(0), click(100, CHAIN_DBL)])).toBe(1);
    expect(
      heldOf([
        { type: "click", chain: CHAIN_BUTTON, ts: 0, page: 0 },
        { type: "click", chain: CHAIN_BUTTON, ts: 100, page: 1 },
      ]),
    ).toBe(1);
    expect(
      heldOf([
        { type: "click", chain: CHAIN_BUTTON, ts: 0 },
        { type: "click", chain: CHAIN_BUTTON, ts: 100, frames: IN_FRAME },
      ]),
    ).toBe(1);
    // 其他事件截断：input 之后的 click 自成新连段；navigate / dblclick 之后稳定
    expect(heldOf([input("a"), click(10)])).toBe(1);
    expect(heldOf([click(0), click(100), dblclick(100)])).toBe(0);
    expect(
      heldOf([click(0), { type: "navigate", url: "https://x.test/a", ts: 10 }]),
    ).toBe(0);
    expect(heldOf([])).toBe(0);
    // steps 与 foldRecordedSteps 同一份产物
    const events: RecorderEvent[] = [click(0), input("a", CHAIN_BUTTON, 10)];
    expect(foldHoldingTail(events).steps).toEqual(foldRecordedSteps(events));
  });

  it("seal 不产步，且终结 input 合并段与 click 连段", () => {
    // 甲：seal 终结 input 合并段——seal 收尾的流稳定（合并段末步由缓发放行，
    // held 0），其后的同链 input 产新 fill
    const sealed = foldHoldingTail([
      input("a", CHAIN_DBL, 0),
      input("ab", CHAIN_DBL, 10),
      { type: "seal", ts: 20 },
    ]);
    expect(sealed.steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_DBL, value: "ab" },
    ]);
    expect(sealed.held).toBe(0);
    const jia = foldHoldingTail([
      input("a", CHAIN_DBL, 0),
      input("ab", CHAIN_DBL, 10),
      { type: "seal", ts: 20 },
      input("abc", CHAIN_DBL, 30),
    ]);
    expect(jia.steps).toEqual([
      { kind: "act", action: "fill", locators: CHAIN_DBL, value: "ab" },
      { kind: "act", action: "fill", locators: CHAIN_DBL, value: "abc" },
    ]);
    expect(jia.held).toBe(1);
    // 乙：seal 断开 click 连段——其前的 click 不再与其后的 click 连成一段（否则 held 为 2）
    const yi = foldHoldingTail([
      click(0, CHAIN_DBL),
      { type: "seal", ts: 300 },
      click(400, CHAIN_DBL),
    ]);
    expect(yi.steps).toEqual([
      { kind: "act", action: "click", locators: CHAIN_DBL },
      { kind: "act", action: "click", locators: CHAIN_DBL },
    ]);
    expect(yi.held).toBe(1);
  });
});
