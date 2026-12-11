/**
 * uitest-frame 单测（PA 批 3 Task 2 / Task 3，spec §5 iframe 感知）：frame
 * 路径折算、ref 前缀探测与 aria 表标注，四块——
 * - 浏览器内回调的离线直调：readFrameAttributes 本就自包含（经
 *   frameElement().evaluate 注入页面执行），单测直接传假 DOM 节点——
 *   nth-of-type 路径生成（路径从 html 的子元素起算、同标签兄弟唯一不写
 *   序号）与 id / name / title 读出；
 * - frame 路径折算：framePathOf 逐层候选择优（#id → iframe[name=…] →
 *   iframe[title=…] → nth-of-type 路径）取父文档内首个唯一的、自外向内
 *   多层；嵌套超 FRAME_PATH_MAX_DEPTH 层、主 frame、候选全不唯一 →
 *   undefined；
 * - 前缀探测：probeFrameKeys 对各子 frame 取一行快照读 ref 前缀 →
 *   各自路径；待解释前缀全部折算完即返回（不等挂起的探测，返回的表
 *   不再被追加——折算结束才移出待解释集合）、探测抛错/空快照跳过、
 *   折不出与 frame 已分离都算解释完、全部探测结束也返回、主 frame 不被
 *   探测、page 无探测面（既有替身 page）→ 空表；
 * - 标注与图例（Task 3）：annotateSnapshotFrames——锚点前缀取自快照结构
 *   （不在 iframe 行下的元素前缀一致才取——无前缀的在前、带前缀的在前
 *   两种不一致都不写）、主 frame 首个文档元素保持原形且不探测、iframe
 *   行下的元素带探测到的路径而 iframe 行自身与主页面元素不带、主 frame
 *   导航后 iframe 行下出现无前缀 ref 时空串不进待探测集合（不探测——
 *   首个文档形态下该空串会被「不等于锚点前缀」顺带排除，钉不住）、主
 *   frame 整页导航后主页面元素 frames: [] 且图例「fN=主页面」、锚点是
 *   子 frame 时带锚点路径、探测无果不写不列、图例锚点条目排最前且探测
 *   条目按编号升序。
 * 页面 / frame 全是替身（tests/lib/uitest-frame-fake 的 makeFrameWorld），
 * 不起真浏览器。
 */
import { describe, expect, it } from "vitest";
import { parseAriaSnapshot } from "@tianshu/core";
import {
  annotateSnapshotFrames,
  framePathOf,
  probeFrameKeys,
  readFrameAttributes,
} from "../../electron/domains/ai/uitest/uitest-frame";
import {
  makeFrameWorld,
  sleep,
  type FakeFrameWorld,
} from "../lib/uitest-frame-fake";

interface FakeNode {
  nodeType: number;
  tagName: string;
  id: string;
  parentElement: FakeNode | null;
  previousElementSibling: FakeNode | null;
  nextElementSibling: FakeNode | null;
  getAttribute(name: string): string | null;
}
function el(
  tag: string,
  attrs: Record<string, string> = {},
  children: FakeNode[] = [],
): FakeNode {
  const node: FakeNode = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    getAttribute: (name) => attrs[name] ?? null,
  };
  children.forEach((child, index) => {
    child.parentElement = node;
    child.previousElementSibling = children[index - 1] ?? null;
    child.nextElementSibling = children[index + 1] ?? null;
  });
  return node;
}
const css = (selector: string) => ({ by: "css" as const, selector });
const frame = (world: FakeFrameWorld, index: number) => world.frames[index];
const asNode = (node: FakeNode) => node as unknown as Node;

describe("readFrameAttributes（浏览器内回调，离线直调）", () => {
  it("路径从 html 的子元素起算；同标签兄弟唯一时不写序号", () => {
    const iframe = el("iframe", { title: "标题框" });
    const html = el("html", {}, [
      el("head"),
      el("body", {}, [el("main", {}, [el("button"), el("span"), iframe])]),
    ]);
    expect(readFrameAttributes(asNode(html))).toEqual({
      id: "",
      name: null,
      title: null,
      path: "",
    });
    expect(readFrameAttributes(asNode(iframe))).toEqual({
      id: "",
      name: null,
      title: "标题框",
      path: "body > main > iframe",
    });
  });

  it("同类兄弟中的第二个带 :nth-of-type(2)；id / name / title 原样读出", () => {
    const first = el("iframe");
    const second = el("iframe", { id: "b", name: "nm", title: "tt" });
    el("body", {}, [first, second]);
    expect(readFrameAttributes(asNode(second))).toEqual({
      id: "b",
      name: "nm",
      title: "tt",
      path: "body > iframe:nth-of-type(2)",
    });
    expect(readFrameAttributes(asNode(first))).toMatchObject({
      path: "body > iframe:nth-of-type(1)",
    });
  });
});

describe("framePathOf", () => {
  it("有 id → 单层 [[css #id]]；嵌套两层 → 两层路径（自外向内）", async () => {
    const world = makeFrameWorld([
      {
        probe: "- generic [ref=f1e1]:",
        attrs: { id: "outer" },
        hits: { "#outer": 1 },
      },
      {
        parent: 0,
        probe: "- generic [ref=f5e1]:",
        attrs: { id: "nested" },
        hits: { "#nested": 1 },
      },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([[css("#outer")]]);
    expect(await framePathOf(frame(world, 1))).toEqual([
      [css("#outer")],
      [css("#nested")],
    ]);
  });

  it("无 id 有 name → iframe[name=…]；只有 title → iframe[title=…]；都有时 id 优先", async () => {
    const world = makeFrameWorld([
      { attrs: { name: "nm" }, hits: { 'iframe[name="nm"]': 1 } },
      { attrs: { title: "tt" }, hits: { 'iframe[title="tt"]': 1 } },
      {
        // 第 3 个剧本的 name 不能与第 1 个相同：替身的 count() 对同一父 frame
        // 下各子 frame 的 hits 求和（真实页面里两个同级 iframe 同名时，该
        // 选择器同样命中 2 个），name 候选就不唯一了
        attrs: { id: "i", name: "nm2" },
        hits: { "#i": 1, 'iframe[name="nm2"]': 1 },
      },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([
      [css('iframe[name="nm"]')],
    ]);
    expect(await framePathOf(frame(world, 1))).toEqual([
      [css('iframe[title="tt"]')],
    ]);
    expect(await framePathOf(frame(world, 2))).toEqual([[css("#i")]]);
  });

  it("id 在父文档内命中 2 个 → 退到 name", async () => {
    const world = makeFrameWorld([
      {
        attrs: { id: "dup", name: "nm" },
        hits: { "#dup": 2, 'iframe[name="nm"]': 1 },
      },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([
      [css('iframe[name="nm"]')],
    ]);
  });

  it('id 不是简单 CSS 标识符 → iframe[id="…"]；属性值含引号 → CSS 字符串转义', async () => {
    const world = makeFrameWorld([
      { attrs: { id: ":r1:" }, hits: { 'iframe[id=":r1:"]': 1 } },
      {
        attrs: { name: 'say "hi"' },
        hits: { 'iframe[name="say \\"hi\\""]': 1 },
      },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([
      [css('iframe[id=":r1:"]')],
    ]);
    expect(await framePathOf(frame(world, 1))).toEqual([
      [css('iframe[name="say \\"hi\\""]')],
    ]);
  });

  it("三者皆无 → 浏览器回调给出的 nth-of-type 路径；候选全不唯一 → undefined", async () => {
    const world = makeFrameWorld([
      {
        attrs: { path: "body > div > iframe" },
        hits: { "body > div > iframe": 1 },
      },
      { attrs: { path: "x" }, hits: {} },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([
      [css("body > div > iframe")],
    ]);
    expect(await framePathOf(frame(world, 1))).toBeUndefined();
  });

  it("嵌套超过 FRAME_PATH_MAX_DEPTH 层 → undefined；主 frame → undefined", async () => {
    const specs = Array.from({ length: 4 }, (_, i) => ({
      parent: i === 0 ? undefined : i - 1,
      attrs: { id: `l${i}` },
      hits: { [`#l${i}`]: 1 },
    }));
    const world = makeFrameWorld(specs);
    expect(await framePathOf(frame(world, 3))).toBeUndefined();
    expect(await framePathOf(world.main)).toBeUndefined();
  });
});

describe("probeFrameKeys", () => {
  it("逐 frame 取一行快照读前缀：前缀 → 各自路径；主 frame 不被探测", async () => {
    const world = makeFrameWorld([
      {
        probe: '- button "a" [ref=f1e2]',
        attrs: { id: "outer" },
        hits: { "#outer": 1 },
      },
      { probe: "- generic [ref=f5e1]:", attrs: { id: "b" }, hits: { "#b": 1 } },
    ]);
    const found = await probeFrameKeys(world.page, new Set(["f1", "f5"]), 5000);
    expect([...found]).toEqual([
      ["f1", [[css("#outer")]]],
      ["f5", [[css("#b")]]],
    ]);
    expect(world.probes).toEqual([1, 1]);
    expect(world.mainProbes).toBe(0);
  });

  it("keys 里的前缀全部解释完即返回，不等仍在挂起的探测", async () => {
    const world = makeFrameWorld([
      {
        probe: "- generic [ref=f1e1]:",
        attrs: { id: "outer" },
        hits: { "#outer": 1 },
      },
      { probe: "- generic [ref=f9e1]:", hang: true },
    ]);
    const outcome = await Promise.race([
      probeFrameKeys(world.page, new Set(["f1"]), 5000).then((found) => [
        ...found,
      ]),
      sleep(500).then(() => "TIMEOUT" as const),
    ]);
    expect(outcome).toEqual([["f1", [[css("#outer")]]]]);
  });

  it("探测抛错（已分离）或返回空串（空 frame）的 frame 被跳过", async () => {
    const world = makeFrameWorld([
      { probeError: new Error("Frame was detached") },
      { probe: "" },
      {
        probe: "- generic [ref=f4e1]:",
        attrs: { id: "ok" },
        hits: { "#ok": 1 },
      },
    ]);
    expect([
      ...(await probeFrameKeys(world.page, new Set(["f4"]), 5000)),
    ]).toEqual([["f4", [[css("#ok")]]]]);
  });

  it("待解释的前缀没有任何 frame 能对上 → 全部探测结束后返回空表", async () => {
    const world = makeFrameWorld([
      { probeDelayMs: 20, probeError: new Error("Timeout 5000ms exceeded.") },
    ]);
    expect(await probeFrameKeys(world.page, new Set(["f3"]), 5000)).toEqual(
      new Map(),
    );
  });

  it("路径折不出来（嵌套过深）的前缀不留在待解释集合里——不空等", async () => {
    const specs = [
      ...Array.from({ length: 4 }, (_, i) => ({
        parent: i === 0 ? undefined : i - 1,
        probe: `- generic [ref=f${i + 1}e1]:`,
      })),
      // 挂起的兄弟 frame：没有它，四个探测立即结算，空转的实现也立刻返回
      { probe: "- generic [ref=f9e1]:", hang: true },
    ];
    const outcome = await Promise.race([
      probeFrameKeys(makeFrameWorld(specs).page, new Set(["f4"]), 5000),
      sleep(500).then(() => "TIMEOUT" as const),
    ]);
    expect(outcome).toEqual(new Map());
  });

  it("两个待解释前缀的折算耗时不一：返回时两条都在（清空判定以「折算结束」为准）", async () => {
    const world = makeFrameWorld([
      {
        parent: 1,
        probe: "- generic [ref=f1e1]:",
        attrs: { id: "inner" },
        hits: { "#inner": 1 },
      },
      {
        probe: "- generic [ref=f9e1]:",
        attrs: { id: "outer" },
        hits: { "#outer": 1 },
      },
      {
        probe: "- generic [ref=f5e1]:",
        attrs: { id: "flat" },
        hits: { "#flat": 1 },
      },
    ]);
    expect(
      Object.fromEntries(
        await probeFrameKeys(world.page, new Set(["f1", "f5"]), 5000),
      ),
    ).toEqual({
      f1: [[css("#outer")], [css("#inner")]],
      f5: [[css("#flat")]],
    });
  });

  it("探测出待解释前缀后 frame 已分离（frameElement 抛错）→ 该前缀视为解释完，仍立即返回", async () => {
    const world = makeFrameWorld([
      {
        probe: "- generic [ref=f1e1]:",
        frameError: new Error("Frame has been detached."),
      },
      { probe: "- generic [ref=f9e1]:", hang: true },
    ]);
    const outcome = await Promise.race([
      probeFrameKeys(world.page, new Set(["f1"]), 5000),
      sleep(500).then(() => "TIMEOUT" as const),
    ]);
    expect(outcome).toEqual(new Map());
  });

  it("page 没有 frames()（既有替身 page）→ 空表", async () => {
    expect(await probeFrameKeys({} as never, new Set(["f1"]), 5000)).toEqual(
      new Map(),
    );
  });
});

const WHOLE = [
  '- button "顶层按钮" [ref=e2]',
  "- iframe [ref=e3]:",
  "  - generic [ref=f1e1]:",
  '    - button "外层按钮" [ref=f1e2]',
  "    - iframe [ref=f1e3]:",
  '      - button "内层按钮" [ref=f6e2]',
].join("\n");
const twoLevelWorld = () =>
  makeFrameWorld([
    {
      probe: "- generic [ref=f1e1]:",
      attrs: { id: "outer" },
      hits: { "#outer": 1 },
    },
    {
      parent: 0,
      probe: '- button "x" [ref=f6e2]',
      attrs: { id: "nested" },
      hits: { "#nested": 1 },
    },
  ]);

describe("annotateSnapshotFrames", () => {
  it("主 frame 首个文档（无前缀、无 iframe）：元素原样返回，不写 frames 键，不探测", async () => {
    const parsed = parseAriaSnapshot('- button "登录" [ref=e5]');
    const world = twoLevelWorld();
    const out = await annotateSnapshotFrames(world.page, parsed, [], 5000);
    expect(out).toEqual({ elements: parsed, legend: "" });
    expect(world.probes).toEqual([0, 0]);
  });

  it("整页快照：iframe 行下的元素带探测到的路径，iframe 行自身与主页面元素不带；图例按编号升序", async () => {
    const out = await annotateSnapshotFrames(
      twoLevelWorld().page,
      parseAriaSnapshot(WHOLE),
      [],
      5000,
    );
    expect(out.elements).toEqual([
      { ref: "e2", role: "button", name: "顶层按钮" },
      { ref: "e3", role: "iframe" },
      {
        ref: "f1e1",
        role: "generic",
        inFrame: true,
        frames: [[css("#outer")]],
      },
      {
        ref: "f1e2",
        role: "button",
        name: "外层按钮",
        inFrame: true,
        frames: [[css("#outer")]],
      },
      { ref: "f1e3", role: "iframe", inFrame: true, frames: [[css("#outer")]] },
      {
        ref: "f6e2",
        role: "button",
        name: "内层按钮",
        inFrame: true,
        frames: [[css("#outer")], [css("#nested")]],
      },
    ]);
    expect(out.legend).toBe("f1=#outer; f6=#outer > #nested");
  });

  it("主 frame 整页导航后：主页面元素 frames: []，图例首项 fN=主页面", async () => {
    const parsed = parseAriaSnapshot('- button "第二页按钮" [ref=f3e4]');
    const out = await annotateSnapshotFrames({} as never, parsed, [], 5000);
    expect(out).toEqual({
      elements: [
        { ref: "f3e4", role: "button", name: "第二页按钮", frames: [] },
      ],
      legend: "f3=主页面",
    });
  });

  it("锚点是子 frame（frames 入参）：不在 iframe 行下的元素带锚点路径", async () => {
    const parsed = parseAriaSnapshot('- button "内层按钮" [ref=f6e2]');
    const out = await annotateSnapshotFrames(
      {} as never,
      parsed,
      [[css("#outer")], [css("#nested")]],
      5000,
    );
    expect(out.elements).toEqual([
      {
        ref: "f6e2",
        role: "button",
        name: "内层按钮",
        frames: [[css("#outer")], [css("#nested")]],
      },
    ]);
    expect(out.legend).toBe("f6=#outer > #nested");
  });

  it("探测无果的前缀：元素不写 frames、图例不列", async () => {
    const out = await annotateSnapshotFrames(
      {} as never,
      parseAriaSnapshot(WHOLE),
      [],
      5000,
    );
    expect(out.elements.find((e) => e.ref === "f6e2")).toEqual({
      ref: "f6e2",
      role: "button",
      name: "内层按钮",
      inFrame: true,
    });
    expect(out.legend).toBe("");
  });

  it("不在 iframe 行下的元素前缀不一致（无前缀的在前）→ 都不写 frames、图例为空", async () => {
    const parsed = parseAriaSnapshot(
      '- button "a" [ref=e2]\n- button "b" [ref=f3e4]',
    );
    const out = await annotateSnapshotFrames(
      twoLevelWorld().page,
      parsed,
      [],
      5000,
    );
    expect(out).toEqual({ elements: parsed, legend: "" });
  });

  // 下面三条是 Task 3 审阅补的判别用例——上面几条对四条子规则里的四种错误写法
  // 都不会红（前缀不一致时「取第一个」、空串进探测集合、图例不排序、锚点条目排最后）

  it("不在 iframe 行下的元素前缀不一致（带前缀的在前）→ 都不写 frames、图例为空", async () => {
    const parsed = parseAriaSnapshot(
      '- button "b" [ref=f3e4]\n- button "a" [ref=e2]',
    );
    const out = await annotateSnapshotFrames({} as never, parsed, [], 5000);
    expect(out).toEqual({ elements: parsed, legend: "" });
  });

  // 夹具必须是「主 frame 导航后」的形态：首个文档形态下锚点前缀恰好也是空串，
  // 空串会被「不等于锚点前缀」顺带排除，删掉「前缀非空」的条件用例照样全绿
  it("iframe 行下出现无前缀的 ref（主 frame 导航后）：空串不进待探测集合，不探测", async () => {
    const world = twoLevelWorld();
    const out = await annotateSnapshotFrames(
      world.page,
      parseAriaSnapshot('- iframe [ref=f3e2]:\n  - button "x" [ref=e4]'),
      [],
      5000,
    );
    expect(out).toEqual({
      elements: [
        { ref: "f3e2", role: "iframe", frames: [] },
        { ref: "e4", role: "button", name: "x", inFrame: true },
      ],
      legend: "f3=主页面",
    });
    expect(world.probes).toEqual([0, 0]);
  });

  it("图例：锚点条目排最前，其后探测条目按编号升序（不是插入序，也不是字典序）", async () => {
    const world = makeFrameWorld([
      {
        probe: "- generic [ref=f10e1]:",
        attrs: { id: "ten" },
        hits: { "#ten": 1 },
      },
      {
        probe: "- generic [ref=f9e1]:",
        attrs: { id: "nine" },
        hits: { "#nine": 1 },
      },
    ]);
    const parsed = parseAriaSnapshot(
      [
        '- button "第二页" [ref=f3e1]',
        "- iframe [ref=f3e2]:",
        "  - generic [ref=f10e1]",
        "- iframe [ref=f3e3]:",
        "  - generic [ref=f9e1]",
      ].join("\n"),
    );
    const out = await annotateSnapshotFrames(world.page, parsed, [], 5000);
    expect(out.legend).toBe("f3=主页面; f9=#nine; f10=#ten");
  });
});
