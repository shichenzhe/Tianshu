/**
 * recorder-host 单测（第二批 Task 3，spec R15/R19/R21；第三批 Task 1 多
 * 标签捕获；PA 批 5 Task 3 帧上下文 / FIFO 保序 / 全 frame 拾取 / 双击扣留
 * 窗）：录制宿主生命周期——独立 headed 实例装配（launch 恒收 headless:false、
 * context 级 exposeBinding/addInitScript（作用于全部 page 含未来新开）先于
 * goto 硬契约、resolveBinary 二选一透传、storageStatePath 只透传）、binding
 * 载荷分拣（RecorderEvent 十三态入 fold 累积流 / pick 态转 onPickResult /
 * 未知 type 丢弃）+ host 侧 enrich（page 序号首见递增的 per-page 分桶；子
 * frame 事件经 FIFO 队列求 framePathOf，求不出按主 frame 落步）、拾取活跃
 * 窗丢弃非 pick 事件、增量 diff 重放语义（引 fold 折叠规则；末尾 click
 * 扣留 600ms——窗内 dblclick 回溯、到点或被别的事件放行）、未终结 input 段
 * 缓发与 stop/关窗兜底冲刷、重开覆盖先停旧会话（R19，在途子 frame 事件按
 * 会话世代作废）、stop 幂等、关窗双信号（browser disconnected / context
 * close → stop，身份守卫防主动清理双结算；关单个标签不停录）、拾取作用于
 * 全部 page 的全部 frame（pages() 空 startPick throw「无活动标签页」、
 * cancelPick 静默）、startUrl 先验后 launch（SSRF 拒不启浏览器）、启动失败
 * 清理与 failed 回调。PA 批 5 终审修复（2026-12-16）：stop 有界排空在途的
 * 子 frame 事件（上限 STOP_DRAIN_MS，排空期间被关窗终结则直接返回）；拾取
 * 的求值跳过从未提交文档的 frame（url() 为空串）；路径求不出的拾取不带
 * frames 键；onPickResult 抛错仍退全部 frame 的拾取态；onStep 回调里终结
 * 会话后不重挂扣留定时器。mock browser 面照 uitest-browser.test.ts 先例
 * （launch/newContext/newPage 各自独立实例）；帧一律用批 3 的替身页助手
 * makeFrameWorld（tests/lib/uitest-frame-fake——假 frame 驱动真实的
 * framePathOf）。文件级 fake timers：扣留窗经 fireHoldWindow 推进；子
 * frame 事件入流走微任务链，断言前经 flushMicrotasks 冲刷。
 */
import type { Frame } from "playwright-core";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import type { UitestStep } from "@tianshu/core/uitest/schema";

import { CAPTURE_SCRIPT } from "../../electron/domains/ai/uitest/recorder/capture-script";
import { DEFAULT_DBLCLICK_WINDOW_MS } from "../../electron/domains/ai/uitest/recorder/recorder-fold";
import {
  RecorderHost,
  type PickResult,
  type RecorderBrowserLike,
  type RecorderHostDeps,
  type RecorderStatus,
  STOP_DRAIN_MS,
} from "../../electron/domains/ai/uitest/recorder/recorder-host";
import { makeFrameWorld, type FakeFrameWorld } from "../lib/uitest-frame-fake";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

type EventHandler = () => void;

/** mock page：导航与生命周期消费面（goto/close）+ frame 面（mainFrame /
 *  frames 取自替身帧世界——拾取表达式的求值与 frame 路径都落在 frame 上；
 *  装配已上移 context，page 侧不挂 exposeBinding/addInitScript/on） */
interface PageMock {
  goto: Mock<() => Promise<void>>;
  close: Mock<() => Promise<void>>;
  mainFrame: () => Frame;
  frames: () => Frame[];
}

interface ContextMock {
  newPage: Mock<() => Promise<PageMock>>;
  close: Mock<() => Promise<void>>;
  exposeBinding: Mock<
    (
      name: string,
      callback: (source: unknown, payload: unknown) => unknown,
    ) => Promise<void>
  >;
  addInitScript: Mock<(script: string) => Promise<void>>;
  pages: Mock<() => PageMock[]>;
  on: Mock<(event: string, handler: EventHandler) => void>;
  storageState: Mock<() => Promise<{ cookies: unknown[]; origins: unknown[] }>>;
}

/** newContext 的入参（storageState / locale / viewport——装配透传断言用） */
type ContextOptions = Record<string, unknown>;

interface BrowserMock {
  newContext: Mock<(options?: ContextOptions) => Promise<ContextMock>>;
  close: Mock<() => Promise<void>>;
  on: Mock<(event: string, handler: EventHandler) => void>;
}

/** 单个替身 page：frame 面取自给定的替身帧世界，goto / close 可定制 */
function makePageMock(
  world: FakeFrameWorld,
  o: { goto?: PageMock["goto"]; close?: PageMock["close"] } = {},
): PageMock {
  return {
    goto: o.goto ?? vi.fn(async (): Promise<void> => {}),
    close: o.close ?? vi.fn(async (): Promise<void> => {}),
    mainFrame: world.page.mainFrame,
    frames: world.page.frames,
  };
}

/** 装配 browser mock：context/page 各自独立实例（隔离断言侧证）；sink 收集
 *  跨多次 launch 的全部实例（重开覆盖断言用）；context.pages() 返回本
 *  context 名下已开且未关的 page（close 即摘除——照真实 playwright）；每个
 *  page 持一个空帧世界（worlds 下标同 pages，子 frame 由用例按需 addFrame） */
function makeBrowserMock(sink: {
  pages: PageMock[];
  worlds: FakeFrameWorld[];
  contexts: ContextMock[];
}): BrowserMock {
  return {
    newContext: vi.fn(
      async (_options?: ContextOptions): Promise<ContextMock> => {
        const owned: PageMock[] = [];
        const context: ContextMock = {
          newPage: vi.fn(async (): Promise<PageMock> => {
            const world = makeFrameWorld([]);
            const page = makePageMock(world, {
              close: vi.fn(async (): Promise<void> => {
                const at = owned.indexOf(page);
                if (at >= 0) owned.splice(at, 1);
              }),
            });
            owned.push(page);
            sink.pages.push(page);
            sink.worlds.push(world);
            return page;
          }),
          close: vi.fn(async (): Promise<void> => {}),
          exposeBinding: vi.fn(async (): Promise<void> => {}),
          addInitScript: vi.fn(async (): Promise<void> => {}),
          pages: vi.fn(() => [...owned]),
          on: vi.fn<(event: string, handler: EventHandler) => void>(),
          // 缺省空登录态（stop 回 null——大多数用例与登录态无关）
          storageState: vi.fn(
            async (): Promise<{ cookies: unknown[]; origins: unknown[] }> => ({
              cookies: [],
              origins: [],
            }),
          ),
        };
        sink.contexts.push(context);
        return context;
      },
    ),
    close: vi.fn(async (): Promise<void> => {}),
    on: vi.fn<(event: string, handler: EventHandler) => void>(),
  };
}

type ResolveBinary = () => Promise<{
  executablePath: string | null;
  channel: "msedge" | null;
  source: "cached" | "downloaded" | "channel";
}>;

/** host + launch mock（每次 launch 新 browser 实例）+ 三回调记录 */
function makeHarness(o: { resolveBinary?: ResolveBinary } = {}) {
  const pages: PageMock[] = [];
  const worlds: FakeFrameWorld[] = [];
  const contexts: ContextMock[] = [];
  const browsers: BrowserMock[] = [];
  const launch = vi.fn<RecorderHostDeps["launch"]>(async () => {
    const browser = makeBrowserMock({ pages, worlds, contexts });
    browsers.push(browser);
    return browser as unknown as RecorderBrowserLike;
  });
  const onStep = vi.fn<(step: UitestStep) => void>();
  const onStatus = vi.fn<(status: RecorderStatus, error?: string) => void>();
  const onPickResult = vi.fn<(result: PickResult) => void>();
  const host = new RecorderHost({
    launch,
    ...(o.resolveBinary ? { resolveBinary: o.resolveBinary } : {}),
    onStep,
    onStatus,
    onPickResult,
  });
  return {
    host,
    launch,
    browsers,
    pages,
    worlds,
    contexts,
    onStep,
    onStatus,
    onPickResult,
  };
}

type Send = (payload: unknown, page?: PageMock, frame?: Frame) => void;

/** 取 context 上已注册的 __tianshuRec binding 回调（exposeBinding 第二
 *  参），以脚本同形载荷驱动 host。page / frame 指定 binding source：都缺省
 *  → 事件不带 page 维度、按主 frame 同步分拣（归 undefined 桶，等价旧单页
 *  行为）；给 frame 即子 frame 事件，经 FIFO 队列求路径后入流 */
function binderOf(context: ContextMock): Send {
  const call = context.exposeBinding.mock.calls.find(
    ([name]) => name === "__tianshuRec",
  );
  if (!call) throw new Error("exposeBinding 未注册 __tianshuRec");
  const handler = call[1] as (source: unknown, payload: unknown) => unknown;
  return (payload, page, frame) => {
    handler({ page, frame }, payload);
  };
}

/** 模拟用户关全部标签/浏览器退出：触发 browser.on("disconnected") 回调 */
function fireBrowserDisconnected(browser: BrowserMock): void {
  fireOn(browser, "disconnected");
}

/** 模拟 context 关闭（browser 退出连带的第二信号）：触发
 *  context.on("close") 回调 */
function fireContextClose(context: ContextMock): void {
  fireOn(context, "close");
}

function fireOn(target: { on: BrowserMock["on"] }, event: string): void {
  const call = target.on.mock.calls.find(([e]) => e === event);
  if (!call) throw new Error(`on 未注册 "${event}" 监听`);
  call[1]();
}

const CHAIN_SUBMIT = [{ by: "role", role: "button", name: "Submit" }];
const CHAIN_NAME = [{ by: "testId", id: "name" }];
const CHAIN_TARGET = [{ by: "role", role: "listitem", name: "Target" }];
const PICK_EXPRESSION =
  'window.__tianshuRec && window.__tianshuRec.pick("locator")';
const CANCEL_EXPRESSION =
  "window.__tianshuRec && window.__tianshuRec.pickCancel()";

/** css 单 hint 的 frame 路径（替身帧世界里各层 iframe 都以 #id 唯一命中） */
const cssPath = (...selectors: string[]) =>
  selectors.map((selector) => [{ by: "css", selector }]);

/** act 步窄取（UitestStep 联合上没有 action——按断言需要收窄） */
type ActStep = Extract<UitestStep, { kind: "act" }>;
const actStepsOf = (onStep: Mock<(step: UitestStep) => void>): ActStep[] =>
  onStep.mock.calls.map(([step]) => step as ActStep);

/** 扣留窗到点：fake 计时推进一个双击窗（定时器回调同步派发） */
const fireHoldWindow = () => vi.advanceTimersByTime(DEFAULT_DBLCLICK_WINDOW_MS);

/** 冲微任务：子 frame 事件经 promise 链入流（framePathOf 里 frameElement →
 *  evaluate → locator().count() 几跳 await），不冲就断言不到；0ms 推进只让
 *  出事件循环，不动 fake 计时 */
const flushMicrotasks = () => vi.advanceTimersByTimeAsync(0);

/** 给替身世界挂一个可定位的子 frame（#<id> 在父文档内唯一命中） */
function addChildFrame(world: FakeFrameWorld, id = "rec-frame"): Frame {
  return world.addFrame({ attrs: { id }, hits: { [`#${id}`]: 1 } });
}

/** 把替身 frame 的求路径挂起：frameElement() 等放行后才返回原句柄；返回
 *  放行函数 */
function hangFramePath(frame: Frame): () => void {
  const frameElement = frame.frameElement.bind(frame);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  Object.assign(frame, {
    frameElement: async () => {
      await gate;
      return frameElement();
    },
  });
  return release;
}

/** 替身 frame 的 evaluate spy（frame 经 cast 成 playwright Frame——mock 面
 *  在这里还原） */
function evaluateSpy(frame: Frame): Mock<() => Promise<void>> {
  return (frame as unknown as { evaluate: Mock<() => Promise<void>> }).evaluate;
}

/** 跑一段逻辑并收集其间产生的未处理拒绝（vitest 4 把未处理拒绝记在整跑
 *  级、不归到具体用例——用例自己监听，「不产生未处理拒绝」才能断言成红绿） */
async function unhandledRejectionsOf(
  run: () => Promise<void>,
): Promise<unknown[]> {
  const caught: unknown[] = [];
  const listener = (reason: unknown): void => {
    caught.push(reason);
  };
  process.on("unhandledRejection", listener);
  try {
    await run();
  } finally {
    process.off("unhandledRejection", listener);
  }
  return caught;
}

describe("RecorderHost 装配与生命周期", () => {
  it("start 装配：launch 恒收 headless:false、newContext 显式 1280x720、缺省 goto about:blank（跳过 assertUrl）", async () => {
    const { host, launch, browsers, pages, onStatus } = makeHarness();

    await host.start({});

    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledWith({ headless: false });
    expect(browsers[0].newContext).toHaveBeenCalledWith({
      viewport: { width: 1280, height: 720 },
    });
    expect(pages[0].goto).toHaveBeenCalledWith("about:blank");
    expect(onStatus).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenCalledWith("started");
  });

  it("startUrl 显式给定 → assertUrl 放行后 goto 该地址（仍走首 page）", async () => {
    const { host, pages } = makeHarness();

    await host.start({ startUrl: "https://example.com/pricing" });

    expect(pages[0].goto).toHaveBeenCalledWith("https://example.com/pricing");
  });

  it("装配调用序：context.exposeBinding('__tianshuRec') 先于 context.addInitScript(CAPTURE_SCRIPT)，均先于 goto（Task 2 硬契约——context 级装配作用于全部 page 含未来新开）", async () => {
    const { host, contexts, pages } = makeHarness();

    await host.start({});

    const context = contexts[0];
    expect(context.exposeBinding.mock.calls[0][0]).toBe("__tianshuRec");
    expect(typeof context.exposeBinding.mock.calls[0][1]).toBe("function");
    expect(context.addInitScript).toHaveBeenCalledWith(CAPTURE_SCRIPT);
    expect(context.exposeBinding.mock.invocationCallOrder[0]).toBeLessThan(
      context.addInitScript.mock.invocationCallOrder[0],
    );
    expect(context.addInitScript.mock.invocationCallOrder[0]).toBeLessThan(
      pages[0].goto.mock.invocationCallOrder[0],
    );
  });

  it("storageStatePath 只透传 newContext（resolve 与 tmp 清扫归调用方 Task 4——host 不管凭据文件生命周期）", async () => {
    const { host, browsers } = makeHarness();

    await host.start({ storageStatePath: "/tmp/rec-state-42.json" });

    expect(browsers[0].newContext).toHaveBeenCalledWith({
      storageState: "/tmp/rec-state-42.json",
      viewport: { width: 1280, height: 720 },
    });
  });

  it("locale → newContext 透传（locale 功能批：opts 注入同 storageStatePath 先例，host 不读 option）", async () => {
    const { host, browsers } = makeHarness();

    await host.start({ locale: "zh-CN" });

    expect(browsers[0].newContext).toHaveBeenCalledWith({
      locale: "zh-CN",
      viewport: { width: 1280, height: 720 },
    });
  });

  it("locale 与 storageStatePath 并传（录制登录态 + locale 共存）；locale 空串不落键", async () => {
    const { host, browsers } = makeHarness();

    await host.start({
      storageStatePath: "/tmp/rec-state-43.json",
      locale: "ja-JP",
    });
    await host.start({ locale: "" });

    expect(browsers[0].newContext).toHaveBeenCalledWith({
      storageState: "/tmp/rec-state-43.json",
      locale: "ja-JP",
      viewport: { width: 1280, height: 720 },
    });
    const secondOpts = browsers[1].newContext.mock.calls[0][0] ?? {};
    expect(secondOpts).toEqual({ viewport: { width: 1280, height: 720 } });
    expect("locale" in secondOpts).toBe(false);
  });

  it("resolveBinary 给 executablePath → launch 二选一透传（headless 恒 false）", async () => {
    const { host, launch } = makeHarness({
      resolveBinary: async () => ({
        executablePath: "/pw/chromium-1255/chrome",
        channel: null,
        source: "cached" as const,
      }),
    });

    await host.start({});

    expect(launch).toHaveBeenCalledWith({
      headless: false,
      executablePath: "/pw/chromium-1255/chrome",
    });
  });

  it("resolveBinary 降级 channel → launch 只收 channel（executablePath 不混传）", async () => {
    const { host, launch } = makeHarness({
      resolveBinary: async () => ({
        executablePath: null,
        channel: "msedge",
        source: "channel" as const,
      }),
    });

    await host.start({});

    const opts = launch.mock.calls[0][0];
    expect(opts).toEqual({ headless: false, channel: "msedge" });
    expect(opts).not.toHaveProperty("executablePath");
  });

  it("重开覆盖（R19）：先停旧会话（context/browser 关 + stopped）再启动新实例，事件累积不跨会话", async () => {
    const { host, launch, browsers, contexts, onStep, onStatus } =
      makeHarness();

    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);

    await host.start({});

    expect(launch).toHaveBeenCalledTimes(2);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(browsers[0].close).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "started",
      "stopped",
      "started",
    ]);

    // 新会话 step 派发从零计（旧事件不重放、不残留）
    binderOf(contexts[1])({ type: "click", chain: CHAIN_NAME, ts: 2 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
  });

  it("stop 幂等：未启动 no-op；停止后重复 stop 不再关也不再回调", async () => {
    const { host, browsers, contexts, onStatus } = makeHarness();

    await expect(host.stop()).resolves.toBeNull();
    expect(onStatus).not.toHaveBeenCalled();

    await host.start({});
    await host.stop();
    await host.stop();

    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(browsers[0].close).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "started",
      "stopped",
    ]);
  });

  it("start 并发重入：共享同一次启动（launch 恰一次、goto 恰一次、started 不双发、会话存活）", async () => {
    let releaseGoto!: () => void;
    const page = makePageMock(makeFrameWorld([]), {
      goto: vi.fn<() => Promise<void>>(
        () =>
          new Promise<void>((resolve) => {
            releaseGoto = resolve;
          }),
      ),
    });
    const context: ContextMock = {
      newPage: vi.fn(async (): Promise<PageMock> => page),
      close: vi.fn(async (): Promise<void> => {}),
      exposeBinding: vi.fn(async (): Promise<void> => {}),
      addInitScript: vi.fn(async (): Promise<void> => {}),
      pages: vi.fn(() => [page]),
      on: vi.fn<(event: string, handler: EventHandler) => void>(),
    };
    const browser: BrowserMock = {
      newContext: vi.fn(async (): Promise<ContextMock> => context),
      close: vi.fn(async (): Promise<void> => {}),
      on: vi.fn<(event: string, handler: EventHandler) => void>(),
    };
    const launch = vi.fn<RecorderHostDeps["launch"]>(
      async () => browser as unknown as RecorderBrowserLike,
    );
    const onStatus = vi.fn<(status: RecorderStatus, error?: string) => void>();
    const host = new RecorderHost({
      launch,
      onStatus,
      onStep: vi.fn<(step: UitestStep) => void>(),
      onPickResult: vi.fn<(result: PickResult) => void>(),
    });

    const first = host.start({ startUrl: "https://first.example/" });
    // 等首个启动推进到 goto（此后再发第二个才是真正的重入窗口）
    await vi.waitFor(() => expect(page.goto).toHaveBeenCalledTimes(1));
    const second = host.start({ startUrl: "https://second.example/" });

    releaseGoto();
    await Promise.all([first, second]);

    expect(launch).toHaveBeenCalledTimes(1);
    expect(page.goto).toHaveBeenCalledTimes(1);
    // 后到调用的 opts 被共享启动吞并（备忘录语义）
    expect(page.goto).toHaveBeenCalledWith("https://first.example/");
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual(["started"]);
    // 共享启动的会话正常存活（拾取可达）
    await expect(host.startPick("locator")).resolves.toBeUndefined();
  });
});

describe("RecorderHost 事件折叠流（增量 diff 重放，引 Task 1 语义）", () => {
  it("连续 input 合并段（Task 1 规则 1）：段内缓发，非 input 事件终结后按末值派发 fill + 终结事件步", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "hel", ts: 1 });
    send({ type: "input", chain: CHAIN_NAME, value: "hell", ts: 2 });
    send({ type: "input", chain: CHAIN_NAME, value: "hello", ts: 3 });
    expect(onStep).not.toHaveBeenCalled();

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 4 });

    // 被终结的 fill 步已放行；终结它的 click 落入扣留窗，未派发
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hello",
    });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
  });

  it("input 后 Enter：终结合并段并追加 press（Task 1 规则 2）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "hi", ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    send({ type: "keydown", chain: CHAIN_NAME, key: "Enter", ts: 2 });

    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hi",
    });
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "press",
      locators: CHAIN_NAME,
      value: "Enter",
    });
  });

  it("change 即时派发 act select 步（Task 1 规则 4）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "change", chain: CHAIN_NAME, value: "opt1", ts: 1 });

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "select",
      locators: CHAIN_NAME,
      value: "opt1",
    });
  });

  it("navigate 派发 goto 步；同 URL 重复 navigate 去抖不产步（重放语义侧证）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "navigate", url: "https://a.test/", ts: 1000 });
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "goto",
      url: "https://a.test/",
    });

    send({ type: "navigate", url: "https://a.test/", ts: 1200 });
    expect(onStep).toHaveBeenCalledTimes(1);

    send({ type: "navigate", url: "https://b.test/", ts: 9000 });
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "goto",
      url: "https://b.test/",
    });
  });

  it("stop 兜底冲刷未终结 input 合并段（末值派发）", async () => {
    const { host, contexts, onStep, onStatus } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "hel", ts: 1 });
    send({ type: "input", chain: CHAIN_NAME, value: "hello", ts: 2 });
    expect(onStep).not.toHaveBeenCalled();

    await host.stop();

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hello",
    });
    expect(onStatus).toHaveBeenCalledWith("stopped");
  });

  // —— stop 导出登录态（清欠批 2026-12-28）——

  it("stop 导出登录态：storageState 先于关 context 调用，非空登录态回 JSON 字符串", async () => {
    const { host, contexts } = makeHarness();
    await host.start({});
    const state = { cookies: [{ name: "sid", value: "x" }], origins: [] };
    contexts[0].storageState.mockResolvedValue(state);

    const exported = await host.stop();

    expect(exported).toBe(JSON.stringify(state));
    // 时序：导出在 context.close 之前（关了就导不出）
    const exportAt = contexts[0].storageState.mock.invocationCallOrder[0];
    const closeAt = contexts[0].close.mock.invocationCallOrder[0];
    expect(exportAt).toBeLessThan(closeAt);
  });

  it("空登录态（cookies 与 origins 全空）→ stop 回 null（没东西可保存）", async () => {
    const { host } = makeHarness();
    await host.start({});
    // 缺省 mock 即空登录态
    await expect(host.stop()).resolves.toBeNull();
  });

  it("storageState 抛（context 已关等）→ stop 回 null、停录照常收口（stopped 回调、context/browser 照关）", async () => {
    const { host, contexts, browsers, onStatus } = makeHarness();
    await host.start({});
    contexts[0].storageState.mockRejectedValue(new Error("Target closed"));

    await expect(host.stop()).resolves.toBeNull();
    expect(onStatus).toHaveBeenCalledWith("stopped");
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(browsers[0].close).toHaveBeenCalledTimes(1);
  });

  it("stop 后迟到的 binding 在途回调整段丢弃（stopped 之后不再派发步骤）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);

    await host.stop();
    send({ type: "click", chain: CHAIN_NAME, ts: 2 });

    expect(onStep).toHaveBeenCalledTimes(1);
  });
});

describe("RecorderHost 拾取（startPick/cancelPick/pick 载荷分拣）", () => {
  it("startPick 无会话 → throw（IPC 层须先 recordStart）", async () => {
    const { host } = makeHarness();

    await expect(host.startPick("locator")).rejects.toThrow(/未启动/);
  });

  it("拾取活跃窗：非 pick 事件（含 keydown Enter/input/click）整段丢弃；pick 载荷转 onPickResult 且窗关闭", async () => {
    const { host, contexts, onStep, onPickResult } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    await host.startPick("assertText");
    send({ type: "keydown", chain: CHAIN_NAME, key: "Enter", ts: 1 });
    send({ type: "input", chain: CHAIN_NAME, value: "x", ts: 2 });
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 3 });
    expect(onStep).not.toHaveBeenCalled();

    send({
      type: "pick",
      mode: "assertText",
      chain: CHAIN_SUBMIT,
      text: "Submit",
      value: "",
      ts: 4,
    });

    expect(onPickResult).toHaveBeenCalledTimes(1);
    // 主 frame 拾取 → frames: []（宿主对主 frame 显式给 []；求不出路径的
    // 子 frame 拾取不带这个键；渲染层「[] 即删键」）
    expect(onPickResult).toHaveBeenCalledWith({
      kind: "assertText",
      chain: CHAIN_SUBMIT,
      frames: [],
      text: "Submit",
      value: "",
    });

    // 窗已随 pick 关闭：后续事件恢复入流（click 过扣留窗后派发）
    send({ type: "click", chain: CHAIN_NAME, ts: 5 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("cancelPick：evaluate 调脚本 pickCancel + 拾取窗关闭（后续事件入流）", async () => {
    const { host, contexts, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    await host.startPick("assertVisible");
    send({ type: "click", chain: CHAIN_NAME, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    host.cancelPick();

    expect(worlds[0].main.evaluate).toHaveBeenCalledWith(CANCEL_EXPRESSION);
    send({ type: "click", chain: CHAIN_NAME, ts: 2 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("cancelPick 无会话 no-op：不抛，也不对上一会话残留的 frame 求值", async () => {
    const { host, worlds } = makeHarness();
    await host.start({});
    await host.stop();
    const evaluate = evaluateSpy(worlds[0].main);
    evaluate.mockClear();

    expect(() => host.cancelPick()).not.toThrow();

    expect(evaluate).not.toHaveBeenCalled();
  });

  it("startPick 在途时 cancelPick：世代比对防窗口重开悬挂（后续事件不丢）", async () => {
    const { host, contexts, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const evaluate = evaluateSpy(worlds[0].main);
    // 主 frame 的 pick 求值挂起（全部 frame 落定前 startPick 不返回）
    const pendingEvaluate: Array<() => void> = [];
    evaluate.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          pendingEvaluate.push(resolve);
        }),
    );

    const picking = host.startPick("locator");
    await vi.waitFor(() => expect(evaluate).toHaveBeenCalledTimes(1));
    // startPick 的 evaluate 在途期间取消（cancelPick 自身的 pickCancel
    // evaluate 排在其后，同样挂起不干扰断言）
    host.cancelPick();
    pendingEvaluate.shift()?.();
    await expect(picking).resolves.toBeUndefined();

    // 拾取窗未重开：后续事件照常入流派发
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
  });
});

describe("RecorderHost 关窗双信号（第三批多标签：browser disconnected / context close）", () => {
  it("关单个标签不停录：首标签 close 后第二标签事件照常入流、会话存活（拾取可达）", async () => {
    const { host, contexts, pages, worlds, onStep, onStatus } = makeHarness();
    await host.start({});
    const page2 = await contexts[0].newPage();
    const send = binderOf(contexts[0]);

    // 模拟用户关首标签（替身的 pages() 随 close 摘除它；host 不再注册 page
    // close 监听——多标签语义）
    await pages[0].close();
    expect(contexts[0].pages()).toEqual([page2]);
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, page2);

    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual(["started"]);
    // 会话仍活：拾取可达——只剩第二标签，pick 表达式只落在它的主 frame 上
    await expect(host.startPick("locator")).resolves.toBeUndefined();
    expect(worlds[0].main.evaluate).not.toHaveBeenCalled();
    expect(worlds[1].main.evaluate).toHaveBeenCalledTimes(1);
    expect(worlds[1].main.evaluate).toHaveBeenCalledWith(PICK_EXPRESSION);
  });

  it("browser disconnected（用户关全部标签/浏览器退出）→ 视为 stop：冲刷未终结段 + stopped + 内部态清零", async () => {
    const { host, browsers, contexts, onStep, onStatus } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "draft", ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    fireBrowserDisconnected(browsers[0]);

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "draft",
    });
    expect(onStatus).toHaveBeenCalledWith("stopped");

    // 内部态清零：stop 再调 no-op、startPick 拒
    await host.stop();
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "started",
      "stopped",
    ]);
    await expect(host.startPick("locator")).rejects.toThrow(/未启动/);
  });

  it("context close（双信号另一路）→ 同款 stop 收口", async () => {
    const { host, contexts, onStatus } = makeHarness();
    await host.start({});

    fireContextClose(contexts[0]);

    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "started",
      "stopped",
    ]);
  });

  it("双信号不双结算：disconnected 已 stop 后迟到的 context close 不再回调", async () => {
    const { host, browsers, contexts, onStatus } = makeHarness();
    await host.start({});

    fireBrowserDisconnected(browsers[0]);
    fireContextClose(contexts[0]);

    expect(onStatus.mock.calls.filter((c) => c[0] === "stopped")).toHaveLength(
      1,
    );
  });

  it("身份守卫：主动 stop 清理引发的迟到 disconnected/context close 不双结算（stopped 恰一次）", async () => {
    const { host, browsers, contexts, onStatus } = makeHarness();
    await host.start({});

    await host.stop();
    // 真实 playwright 关 browser/context 会异步派发 disconnected/close
    // ——迟到的回调撞上已清空的 session，不得再结算一次
    fireBrowserDisconnected(browsers[0]);
    fireContextClose(contexts[0]);

    expect(onStatus.mock.calls.filter((c) => c[0] === "stopped")).toHaveLength(
      1,
    );
  });

  it("身份守卫：旧会话的 disconnected 迟到抵达时不误杀新会话（无额外 stopped、新会话拾取可达）", async () => {
    const { host, launch, browsers, contexts, onStatus } = makeHarness();
    await host.start({});
    const staleBrowser = browsers[0];

    await host.start({});
    expect(launch).toHaveBeenCalledTimes(2);

    fireBrowserDisconnected(staleBrowser);

    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "started",
      "stopped",
      "started",
    ]);
    // 新会话不受影响
    await expect(host.startPick("locator")).resolves.toBeUndefined();
    expect(contexts[1].newPage).toHaveBeenCalledTimes(1);
  });
});

describe("RecorderHost 多标签事件 enrich（page 序号，第三批 Task 1）", () => {
  it("第二标签首见递增登记：跨 page 同 URL navigate 不去抖、同 page 去抖照旧", async () => {
    const { host, contexts, pages, onStep } = makeHarness();
    await host.start({});
    const page2 = await contexts[0].newPage();
    const send = binderOf(contexts[0]);

    send({ type: "navigate", url: "https://a.test/", ts: 1000 }, pages[0]);
    send({ type: "navigate", url: "https://a.test/", ts: 1100 }, page2);
    send({ type: "navigate", url: "https://b.test/", ts: 9000 }, pages[0]);
    send({ type: "navigate", url: "https://b.test/", ts: 9100 }, page2);

    // 每标签独立去抖桶：a×2 + b×2 共四步（若 enrich 失效归同桶则仅 2 步）
    expect(onStep).toHaveBeenCalledTimes(4);
    expect(onStep.mock.calls.map((c) => c[0])).toEqual([
      { kind: "goto", url: "https://a.test/" },
      { kind: "goto", url: "https://a.test/" },
      { kind: "goto", url: "https://b.test/" },
      { kind: "goto", url: "https://b.test/" },
    ]);
  });

  it("跨 page 同链 input 不合并（per-page 分桶经 enrich 生效）", async () => {
    const { host, contexts, pages, onStep } = makeHarness();
    await host.start({});
    const page2 = await contexts[0].newPage();
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "a", ts: 1 }, pages[0]);
    send({ type: "input", chain: CHAIN_NAME, value: "ab", ts: 2 }, page2);
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 3 }, page2);

    // 两段 fill 各被后一事件终结而放行；末尾 click 在扣留窗里
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "a",
    });
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "ab",
    });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(3);
    expect(onStep).toHaveBeenNthCalledWith(3, {
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
  });

  it("source 无 page 的事件归 undefined 桶（等价旧单页行为）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "h", ts: 1 });
    send({ type: "input", chain: CHAIN_NAME, value: "hello", ts: 2 });
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 3 });

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hello",
    });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
  });

  it("page 序号不跨会话残留：重开后首标签仍从 0 计（同 URL 去抖恢复单桶语义）", async () => {
    const { host, contexts, pages, onStep } = makeHarness();
    await host.start({});
    const page2 = await contexts[0].newPage();
    binderOf(contexts[0])(
      { type: "navigate", url: "https://a.test/", ts: 1 },
      page2,
    );
    expect(onStep).toHaveBeenCalledTimes(1);

    await host.start({});
    // sink.pages：[首会话首页, 首会话第二页, 新会话首页]
    binderOf(contexts[1])(
      { type: "navigate", url: "https://a.test/", ts: 9000 },
      pages[2],
    );

    // 新会话事件累积已清零——此声 navigate 为新会话首声必产步
    expect(onStep).toHaveBeenCalledTimes(2);
  });
});

describe("RecorderHost 无活动标签页（pages() 空）", () => {
  it("pages() 空（browser 活但无标签）→ startPick throw「无活动标签页」", async () => {
    const { host, contexts } = makeHarness();
    await host.start({});
    contexts[0].pages.mockReturnValue([]);

    await expect(host.startPick("locator")).rejects.toThrow("无活动标签页");
  });

  it("pages() 空 → cancelPick 不抛也不 evaluate（无 frame 可退，现状语义）", async () => {
    const { host, contexts, worlds } = makeHarness();
    await host.start({});
    contexts[0].pages.mockReturnValue([]);

    expect(() => host.cancelPick()).not.toThrow();
    expect(worlds[0].main.evaluate).not.toHaveBeenCalled();
  });
});

describe("RecorderHost 启动失败", () => {
  it("goto 失败：清理已开 context/browser、onStatus failed、内部态清零", async () => {
    const contextClose = vi.fn(async (): Promise<void> => {});
    const browserClose = vi.fn(async (): Promise<void> => {});
    const page = makePageMock(makeFrameWorld([]), {
      goto: vi.fn<() => Promise<void>>(async () => {
        throw new Error("net::ERR_CONNECTION_REFUSED");
      }),
    });
    const context: ContextMock = {
      newPage: vi.fn(async (): Promise<PageMock> => page),
      close: contextClose,
      exposeBinding: vi.fn(async (): Promise<void> => {}),
      addInitScript: vi.fn(async (): Promise<void> => {}),
      pages: vi.fn(() => [page]),
      on: vi.fn<(event: string, handler: EventHandler) => void>(),
    };
    const browser: BrowserMock = {
      newContext: vi.fn(async (): Promise<ContextMock> => context),
      close: browserClose,
      on: vi.fn<(event: string, handler: EventHandler) => void>(),
    };
    const onStatus = vi.fn<(status: RecorderStatus, error?: string) => void>();
    const host = new RecorderHost({
      launch: vi.fn<RecorderHostDeps["launch"]>(
        async () => browser as unknown as RecorderBrowserLike,
      ),
      onStep: vi.fn<(step: UitestStep) => void>(),
      onStatus,
      onPickResult: vi.fn<(result: PickResult) => void>(),
    });

    await expect(
      host.start({ startUrl: "https://example.com" }),
    ).rejects.toThrow("net::ERR_CONNECTION_REFUSED");

    expect(contextClose).toHaveBeenCalledTimes(1);
    expect(browserClose).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenCalledWith(
      "failed",
      "net::ERR_CONNECTION_REFUSED",
    );

    await host.stop();
    expect(onStatus).toHaveBeenCalledTimes(1);
    await expect(host.startPick("locator")).rejects.toThrow(/未启动/);
  });

  it("newPage 失败：回收 context 与 browser、failed 回调、原样上抛", async () => {
    const contextClose = vi.fn(async (): Promise<void> => {});
    const browserClose = vi.fn(async (): Promise<void> => {});
    const browser: BrowserMock = {
      newContext: vi.fn(async (): Promise<ContextMock> => ({
        newPage: vi.fn(async (): Promise<PageMock> => {
          throw new Error("newPage 失败");
        }),
        close: contextClose,
        exposeBinding: vi.fn(async (): Promise<void> => {}),
        addInitScript: vi.fn(async (): Promise<void> => {}),
        pages: vi.fn((): PageMock[] => []),
        on: vi.fn<(event: string, handler: EventHandler) => void>(),
      })),
      close: browserClose,
      on: vi.fn<(event: string, handler: EventHandler) => void>(),
    };
    const onStatus = vi.fn<(status: RecorderStatus, error?: string) => void>();
    const host = new RecorderHost({
      launch: vi.fn<RecorderHostDeps["launch"]>(
        async () => browser as unknown as RecorderBrowserLike,
      ),
      onStep: vi.fn<(step: UitestStep) => void>(),
      onStatus,
      onPickResult: vi.fn<(result: PickResult) => void>(),
    });

    await expect(host.start({})).rejects.toThrow("newPage 失败");

    expect(contextClose).toHaveBeenCalledTimes(1);
    expect(browserClose).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenCalledWith("failed", "newPage 失败");
  });
});

describe("RecorderHost caseId 会话记忆（第三批 spec §3-5）", () => {
  it("start 携带 caseId 入会话；stop 后 undefined；空白会话（缺省）undefined", async () => {
    const { host } = makeHarness();
    expect(host.currentCaseId()).toBeUndefined();

    await host.start({ caseId: 7 });
    expect(host.currentCaseId()).toBe(7);

    await host.stop();
    expect(host.currentCaseId()).toBeUndefined();

    await host.start({});
    expect(host.currentCaseId()).toBeUndefined();
  });

  it("stop 冲刷先于 session 摘除：flush 的 onStep 回调内 currentCaseId 仍可读（广播附带顺序契约）", async () => {
    const caseIdAtStep: Array<number | undefined> = [];
    const onStep = vi.fn<(step: UitestStep) => void>(() => {
      // host 构造先于赋值——以闭包外变量取（currentCaseId 经 host 引用）
      caseIdAtStep.push(hostRef.current?.currentCaseId());
    });
    const hostRef: { current: RecorderHost | null } = { current: null };
    const harness = makeHarness();
    hostRef.current = new RecorderHost({
      launch: harness.launch,
      onStep,
      onStatus: vi.fn<(status: RecorderStatus, error?: string) => void>(),
      onPickResult: vi.fn<(result: PickResult) => void>(),
    });

    await hostRef.current.start({ caseId: 7 });
    binderOf(harness.contexts[0])({
      type: "input",
      chain: CHAIN_NAME,
      value: "draft",
      ts: 1,
    });
    expect(onStep).not.toHaveBeenCalled();

    await hostRef.current.stop();

    // 冲刷步派发时会话尚未摘除——caseId 可读（IPC 闭包据此附带，防他例
    // 乐观所有权视图吞掉本会话末段步骤）
    expect(caseIdAtStep).toEqual([7]);
  });
});

describe("RecorderHost startUrl 安检（先验后 launch）", () => {
  it("SSRF 云 metadata 地址 → failed 回调 + throw + 不启动浏览器", async () => {
    const { host, launch, onStatus } = makeHarness();

    await expect(
      host.start({ startUrl: "http://169.254.169.254/latest/meta-data" }),
    ).rejects.toThrow(/禁止访问云 metadata/);

    expect(launch).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenCalledWith(
      "failed",
      expect.stringContaining("禁止访问云 metadata"),
    );
  });

  it("非 http/https 协议同样拒（不 launch）", async () => {
    const { host, launch } = makeHarness();

    await expect(
      host.start({ startUrl: "ftp://example.com/pub" }),
    ).rejects.toThrow(/仅支持 http\/https/);

    expect(launch).not.toHaveBeenCalled();
  });
});

describe("RecorderHost 双击扣留窗（PA 批 5）", () => {
  it("click 扣留窗：600ms 内无后续事件才派发 act click 步", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEFAULT_DBLCLICK_WINDOW_MS - 1);
    expect(onStep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
  });

  it("扣留窗未到点 stop：被扣的 click 在 stopped 之前派发", async () => {
    const { host, contexts, onStep, onStatus } = makeHarness();
    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    const order: string[] = [];
    onStep.mockImplementation(() => {
      order.push("step");
    });
    onStatus.mockImplementation((status) => {
      order.push(status);
    });
    await host.stop();
    expect(order).toEqual(["step", "stopped"]);
  });

  it("窗内来了 dblclick：两条 click 从未派发，只派发一条 act dblclick", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 2 });
    send({ type: "dblclick", chain: CHAIN_SUBMIT, ts: 3 });

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "dblclick",
      locators: CHAIN_SUBMIT,
    });
  });

  it("窗内来了别的事件：先放行被扣的 click 再处理新事件", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    send({ type: "input", chain: CHAIN_NAME, value: "hi", ts: 2 });

    // click 被放行立即到达；新开的 input 段待冲刷
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });

    await host.stop();

    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hi",
    });
  });

  it("关窗（browser disconnected）冲刷被扣留的 click", async () => {
    const { host, browsers, contexts, onStep, onStatus } = makeHarness();
    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    fireBrowserDisconnected(browsers[0]);

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
    expect(onStatus).toHaveBeenCalledWith("stopped");
  });

  it("每个 click 入流重计时", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    vi.advanceTimersByTime(400);
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 2 });
    vi.advanceTimersByTime(400);
    expect(onStep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);

    // 第二个 click 起算满 600ms：两条 click 一并派发
    expect(actStepsOf(onStep).map((step) => step.action)).toEqual([
      "click",
      "click",
    ]);
  });

  it("扣留窗到点放行后到达的 dblclick：click 步已派发，dblclick 步照常追加（不丢步）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 100 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);

    send({ type: "dblclick", chain: CHAIN_SUBMIT, ts: 200 });

    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "dblclick",
      locators: CHAIN_SUBMIT,
    });
  });

  it("会话终结清掉扣留窗定时器：stop / 关窗 / 重开后不留定时器", async () => {
    const { host, browsers, contexts } = makeHarness();
    // 起一个带扣留定时器的会话（最新 context 的主 frame 上 click 一次）
    const startHolding = async (): Promise<void> => {
      await host.start({});
      binderOf(contexts[contexts.length - 1])({
        type: "click",
        chain: CHAIN_SUBMIT,
        ts: 1,
      });
      expect(vi.getTimerCount()).toBe(1);
    };

    await startHolding();
    await host.stop();
    expect(vi.getTimerCount()).toBe(0);

    await startHolding();
    fireBrowserDisconnected(browsers[browsers.length - 1]);
    expect(vi.getTimerCount()).toBe(0);

    await startHolding();
    await host.start({});
    expect(vi.getTimerCount()).toBe(0);
  });

  it("扣留窗定时器不跨会话泄漏（行为）：stop 后立刻重开并 click，旧窗的余下时间不会提前放行新会话的 click", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    // 旧窗已走过 400ms：若定时器泄漏（如丢了句柄的孤儿定时器），它会在
    // 200ms 后到点、追加 seal 把新会话的 click 提前派发
    vi.advanceTimersByTime(400);
    await host.stop();
    expect(vi.getTimerCount()).toBe(0);

    await host.start({});
    binderOf(contexts[1])({ type: "click", chain: CHAIN_NAME, ts: 2 });
    const dispatched = onStep.mock.calls.length;
    vi.advanceTimersByTime(300);
    expect(onStep).toHaveBeenCalledTimes(dispatched);
    vi.advanceTimersByTime(300);
    expect(onStep).toHaveBeenCalledTimes(dispatched + 1);
    expect(onStep).toHaveBeenLastCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
  });

  it("onStep 回调里调 stop()：之后推进一个扣留窗不再派发、不留定时器", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    onStep.mockImplementation(() => {
      void host.stop();
    });

    binderOf(contexts[0])({
      type: "input",
      chain: CHAIN_NAME,
      value: "hi",
      ts: 1,
    });
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 2 });
    await flushMicrotasks();
    const dispatched = onStep.mock.calls.length;

    vi.advanceTimersByTime(DEFAULT_DBLCLICK_WINDOW_MS);
    expect(onStep).toHaveBeenCalledTimes(dispatched);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("onStep 回调里同步关窗：派发循环返回后不重挂扣留定时器（stopped 之后不留定时器、不再派发）", async () => {
    const { host, browsers, contexts, onStep, onStatus } = makeHarness();
    await host.start({});
    // 只关一次：关窗回调同步重入 onStep 时（冲刷重发当前步）不再二次关窗
    let closed = false;
    onStep.mockImplementation(() => {
      if (closed) return;
      closed = true;
      fireBrowserDisconnected(browsers[0]);
    });

    binderOf(contexts[0])({
      type: "input",
      chain: CHAIN_NAME,
      value: "hi",
      ts: 1,
    });
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 2 });
    expect(onStatus).toHaveBeenLastCalledWith("stopped");
    const dispatched = onStep.mock.calls.length;
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(DEFAULT_DBLCLICK_WINDOW_MS);
    expect(onStep).toHaveBeenCalledTimes(dispatched);
  });
});

describe("RecorderHost 帧上下文（PA 批 5）", () => {
  it("子 frame 的 click → 步骤带 frames；主 frame 的 click 不带 frames 键", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const child = addChildFrame(worlds[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], child);
    await flushMicrotasks();
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
      frames: cssPath("#rec-frame"),
    });

    send({ type: "click", chain: CHAIN_NAME, ts: 700 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(2);
    const mainStep = onStep.mock.calls[1][0];
    expect(mainStep).toEqual({
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
    expect("frames" in mainStep).toBe(false);
  });

  it("嵌套两层：孙 frame 的 click → 两层路径", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const outer = addChildFrame(worlds[0], "outer");
    const deep = worlds[0].addFrame({
      parent: worlds[0].frames.indexOf(outer),
      attrs: { id: "deep" },
      hits: { "#deep": 1 },
    });

    binderOf(contexts[0])(
      { type: "click", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      deep,
    );
    await flushMicrotasks();
    fireHoldWindow();

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
      frames: cssPath("#outer", "#deep"),
    });
  });

  it("求不出 frame 路径 → 按主 frame 落步，不丢步", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    // 态一：求值中 frame 已分离（frameElement() 抛错）——异步路径上的抛错由
    // framesOf 吞掉（求不出即按主 frame 落步），步照录
    const detached = worlds[0].addFrame({
      attrs: { id: "rec-frame" },
      hits: { "#rec-frame": 1 },
      frameError: new Error("Frame detached"),
    });
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], detached);
    await flushMicrotasks();
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
    expect("frames" in onStep.mock.calls[0][0]).toBe(false);

    // 态二：iframe 元素候选在父文档内全不唯一（hits 不登记任何选择器——
    // id 与态一不同，避免借用它的命中数）
    const anonymous = worlds[0].addFrame({ attrs: { id: "anonymous" } });
    send({ type: "click", chain: CHAIN_NAME, ts: 2 }, pages[0], anonymous);
    await flushMicrotasks();
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
  });

  it("子 frame 的 navigate 丢弃（修 D5，宿主侧）：不产 goto、不打断 input 合并段", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const child = addChildFrame(worlds[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "a", ts: 1 });
    send(
      { type: "navigate", url: "https://child.test/", ts: 2 },
      pages[0],
      child,
    );
    send({ type: "input", chain: CHAIN_NAME, value: "ab", ts: 3 });
    await flushMicrotasks();
    await host.stop();

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "ab",
    });
  });

  it("toggle / filechange / dblclick / rightclick / dragstart+drop 载荷经宿主折成对应步", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const child = addChildFrame(worlds[0]);

    // 五种载荷都来自同一个子 frame：各带该 frame 的路径
    send(
      { type: "toggle", chain: CHAIN_NAME, checked: true, ts: 1 },
      pages[0],
      child,
    );
    send(
      { type: "filechange", chain: CHAIN_NAME, files: ["a.txt"], ts: 2 },
      pages[0],
      child,
    );
    send({ type: "dblclick", chain: CHAIN_NAME, ts: 3 }, pages[0], child);
    send({ type: "contextmenu", chain: CHAIN_NAME, ts: 4 }, pages[0], child);
    send({ type: "dragstart", chain: CHAIN_NAME, ts: 5 }, pages[0], child);
    send({ type: "drop", chain: CHAIN_TARGET, ts: 6 }, pages[0], child);
    await flushMicrotasks();
    await host.stop();

    const frames = cssPath("#rec-frame");
    expect(onStep.mock.calls.map(([step]) => step)).toEqual([
      { kind: "act", action: "check", locators: CHAIN_NAME, frames },
      {
        kind: "act",
        action: "upload",
        locators: CHAIN_NAME,
        frames,
        files: [{ name: "a.txt", content: "" }],
      },
      { kind: "act", action: "dblclick", locators: CHAIN_NAME, frames },
      { kind: "act", action: "rightclick", locators: CHAIN_NAME, frames },
      {
        kind: "act",
        action: "drag",
        locators: CHAIN_NAME,
        to: CHAIN_TARGET,
        frames,
      },
    ]);
  });
});

describe("RecorderHost FIFO 保序（PA 批 5）", () => {
  it("两个子 frame 交错操作：步骤序 = 事件到达序", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const first = addChildFrame(worlds[0], "a");
    const second = addChildFrame(worlds[0], "b");
    // 先到的子 frame A 求路径挂起
    const releaseFirst = hangFramePath(first);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], first);
    await flushMicrotasks();
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 2 }, pages[0], second);
    await flushMicrotasks();

    releaseFirst();
    await flushMicrotasks();
    // A、B 在不同 frame（异目标）：B 入流即放行被扣的 A——先派发的必须是
    // 先到达的 A（若 B 在 A 挂起期间越过它入流，这里先派发的就是 B）
    expect(actStepsOf(onStep).map((step) => step.frames)).toEqual([
      cssPath("#a"),
    ]);
    fireHoldWindow();

    expect(actStepsOf(onStep).map((step) => step.frames)).toEqual([
      cssPath("#a"),
      cssPath("#b"),
    ]);
  });

  it("子 frame 双击：两条 click + dblclick 经异步队列只派发一条 act dblclick", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const child = addChildFrame(worlds[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], child);
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], child);
    send({ type: "dblclick", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], child);
    await flushMicrotasks();

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "dblclick",
      locators: CHAIN_SUBMIT,
      frames: cssPath("#rec-frame"),
    });
  });

  it("stop 有界排空在途的子 frame 事件：求路径在上限内落定的 click 步先于 stopped 派发", async () => {
    const { host, contexts, pages, worlds, onStep, onStatus } = makeHarness();
    await host.start({});
    const child = addChildFrame(worlds[0]);
    setTimeout(hangFramePath(child), 50);
    binderOf(contexts[0])(
      { type: "click", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      child,
    );
    const order: string[] = [];
    onStep.mockImplementation(() => {
      order.push("step");
    });
    onStatus.mockImplementation((status) => {
      order.push(status);
    });

    const stopping = host.stop();
    await vi.advanceTimersByTimeAsync(50);
    await stopping;

    expect(order).toEqual(["step", "stopped"]);
  });

  it("stop 的排空有上限：求路径永不落定的在途事件不录——推进到上限即返回，零派发、末状态 stopped、不留定时器", async () => {
    const { host, contexts, pages, worlds, onStep, onStatus } = makeHarness();
    await host.start({});
    hangFramePath(addChildFrame(worlds[0]));
    binderOf(contexts[0])(
      { type: "click", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      worlds[0].frames[0],
    );
    let settled = false;
    const stopping = host.stop().then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(STOP_DRAIN_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;

    expect(onStep).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenLastCalledWith("stopped");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("排空期间会话被关窗终结：stop 直接返回，不重复发 stopped", async () => {
    const { host, browsers, contexts, pages, worlds, onStatus } = makeHarness();
    await host.start({});
    hangFramePath(addChildFrame(worlds[0]));
    binderOf(contexts[0])(
      { type: "click", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      worlds[0].frames[0],
    );

    const stopping = host.stop();
    fireBrowserDisconnected(browsers[0]);
    await vi.advanceTimersByTimeAsync(STOP_DRAIN_MS);
    await stopping;

    expect(onStatus.mock.calls.filter((c) => c[0] === "stopped")).toHaveLength(
      1,
    );
  });

  it("旧会话在途的子 frame 事件：重开时排空到上限仍求不出路径 → 作废（会话世代），不落进新会话", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const child = addChildFrame(worlds[0]);
    const release = hangFramePath(child);
    binderOf(contexts[0])(
      { type: "click", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      child,
    );
    await flushMicrotasks();

    // 重开先 stop：排空等满上限（假定时器推进）后放弃在途事件
    const restarting = host.start({});
    await vi.advanceTimersByTimeAsync(STOP_DRAIN_MS);
    await restarting;
    release();
    await flushMicrotasks();
    fireHoldWindow();

    expect(onStep).not.toHaveBeenCalled();
    // 新会话自身照常入流（作废的只是旧会话的在途事件）
    binderOf(contexts[1])({ type: "click", chain: CHAIN_NAME, ts: 2 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("主 frame 同步快路径：子 frame 求路径挂起时主 frame 的 navigate 照常即时派发", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const child = addChildFrame(worlds[0]);
    hangFramePath(child);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, pages[0], child);
    await flushMicrotasks();
    send({ type: "navigate", url: "https://a.test/", ts: 1000 });

    // 不冲微任务、不推进计时：goto 步同步到达
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "goto",
      url: "https://a.test/",
    });
  });

  it("旧会话挂起的求路径不挡新会话：重开（排空到上限即放弃）后新会话的子 frame 事件照常派发", async () => {
    const { host, contexts, pages, worlds, onStep } = makeHarness();
    await host.start({});
    // 旧会话：子 frame 的求路径永不返回（测试不放行）
    hangFramePath(addChildFrame(worlds[0], "old"));
    binderOf(contexts[0])(
      { type: "click", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      worlds[0].frames[0],
    );
    await flushMicrotasks();

    const restarting = host.start({});
    await vi.advanceTimersByTimeAsync(STOP_DRAIN_MS);
    await restarting;
    binderOf(contexts[1])(
      { type: "click", chain: CHAIN_NAME, ts: 2 },
      pages[1],
      addChildFrame(worlds[1], "fresh"),
    );
    await flushMicrotasks();
    fireHoldWindow();

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
      frames: cssPath("#fresh"),
    });
  });
});

describe("RecorderHost 全 frame 拾取（PA 批 5）", () => {
  it("startPick 对全部 page 的全部 frame 求值脚本 pick；cancelPick 对全部 frame 求值 pickCancel", async () => {
    const { host, contexts, worlds } = makeHarness();
    await host.start({});
    await contexts[0].newPage();
    const childFrames = worlds.map((world) => addChildFrame(world));
    const allFrames = worlds.flatMap((world, i) => [
      world.main,
      childFrames[i],
    ]);

    await host.startPick("locator");

    expect(allFrames).toHaveLength(4);
    for (const frame of allFrames) {
      expect(frame.evaluate).toHaveBeenCalledTimes(1);
      expect(frame.evaluate).toHaveBeenCalledWith(PICK_EXPRESSION);
    }

    host.cancelPick();

    for (const frame of allFrames) {
      expect(frame.evaluate).toHaveBeenCalledTimes(2);
      expect(frame.evaluate).toHaveBeenLastCalledWith(CANCEL_EXPRESSION);
    }
  });

  it("子 frame 拾取 → onPickResult 带该 frame 的路径；随后全部 frame 收 pickCancel", async () => {
    const { host, contexts, pages, worlds, onPickResult } = makeHarness();
    await host.start({});
    const child = addChildFrame(worlds[0]);
    await host.startPick("assertText");

    binderOf(contexts[0])(
      {
        type: "pick",
        mode: "assertText",
        chain: CHAIN_SUBMIT,
        text: "Submit",
        ts: 1,
      },
      pages[0],
      child,
    );
    await flushMicrotasks();

    expect(onPickResult).toHaveBeenCalledTimes(1);
    expect(onPickResult).toHaveBeenCalledWith({
      kind: "assertText",
      chain: CHAIN_SUBMIT,
      frames: cssPath("#rec-frame"),
      text: "Submit",
    });
    // 脚本每个 frame 各一份：点击所在的 frame 已自行退出拾取态，其余由宿主收口
    expect(worlds[0].main.evaluate).toHaveBeenCalledWith(CANCEL_EXPRESSION);
    expect(child.evaluate).toHaveBeenCalledWith(CANCEL_EXPRESSION);
  });

  it("路径求不出的子 frame 拾取 → onPickResult 不带 frames 键（渲染层「不带不动」被回填步骤的框架层；主 frame 的 [] 由 ingest 显式给出）", async () => {
    const { host, contexts, pages, worlds, onPickResult } = makeHarness();
    await host.start({});
    const detached = worlds[0].addFrame({
      attrs: { id: "rec-frame" },
      hits: { "#rec-frame": 1 },
      frameError: new Error("Frame detached"),
    });
    await host.startPick("locator");

    binderOf(contexts[0])(
      { type: "pick", mode: "locator", chain: CHAIN_SUBMIT, ts: 1 },
      pages[0],
      detached,
    );
    await flushMicrotasks();

    expect(onPickResult).toHaveBeenCalledTimes(1);
    const result = onPickResult.mock.calls[0][0];
    // toHaveBeenCalledWith 对值为 undefined 的键不敏感——用 in 钉「没有这个键」
    expect("frames" in result).toBe(false);
    expect(result).toEqual({ kind: "locator", chain: CHAIN_SUBMIT });
  });

  it("onPickResult 抛错时各 frame 仍收到 pickCancel（异常照常上抛）", async () => {
    const { host, contexts, worlds, onPickResult } = makeHarness();
    await host.start({});
    const child = addChildFrame(worlds[0]);
    await host.startPick("locator");
    onPickResult.mockImplementation(() => {
      throw new Error("boom");
    });

    expect(() =>
      binderOf(contexts[0])({
        type: "pick",
        mode: "locator",
        chain: CHAIN_SUBMIT,
        ts: 1,
      }),
    ).toThrow("boom");

    expect(worlds[0].main.evaluate).toHaveBeenLastCalledWith(CANCEL_EXPRESSION);
    expect(child.evaluate).toHaveBeenLastCalledWith(CANCEL_EXPRESSION);
  });

  it("从未提交文档的 frame（url() 为空串）不被求值：startPick 跳过它——对这种 frame 调 evaluate 不自己返回（真浏览器实测）", async () => {
    const { host, worlds } = makeHarness();
    await host.start({});
    const pending = worlds[0].addFrame({ attrs: { id: "pending" }, url: "" });
    const committed = addChildFrame(worlds[0]);

    await host.startPick("locator");

    expect(worlds[0].main.evaluate).toHaveBeenCalledWith(PICK_EXPRESSION);
    expect(committed.evaluate).toHaveBeenCalledWith(PICK_EXPRESSION);
    expect(pending.evaluate).not.toHaveBeenCalled();
  });

  it("全部 frame 都是未提交文档的空串 url() 时 startPick 视同成功、窗照开（零 frame 视同成功）", async () => {
    const { host, contexts, worlds, onStep, onPickResult } = makeHarness();
    await host.start({});
    Object.assign(worlds[0].main, { url: () => "" });
    worlds[0].addFrame({ attrs: { id: "pending" }, url: "" });

    await expect(host.startPick("locator")).resolves.toBeUndefined();
    expect(worlds[0].main.evaluate).not.toHaveBeenCalled();

    // 窗开着：非 pick 事件丢弃、pick 载荷照常回调
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();
    binderOf(contexts[0])({
      type: "pick",
      mode: "locator",
      chain: CHAIN_NAME,
      ts: 2,
    });
    expect(onPickResult).toHaveBeenCalledTimes(1);
  });

  it("pickCancel 求值失败不抛（fire-and-forget）", async () => {
    const { host, worlds } = makeHarness();
    await host.start({});
    const child = addChildFrame(worlds[0]);
    await host.startPick("locator");
    // 不经 vi.fn：vitest 4 的 spy 会给自己返回的 thenable 挂落定处理器，
    // 钉不住未处理拒绝——用真拒绝 promise
    Object.assign(child, {
      evaluate: () => Promise.reject(new Error("Frame detached")),
    });

    const unhandled = await unhandledRejectionsOf(async () => {
      expect(() => host.cancelPick()).not.toThrow();
      await flushMicrotasks();
    });

    expect(unhandled).toEqual([]);
  });

  it("startPick：全部 frame 的 pick 求值都拒绝 → 抛首个原因、窗不开；部分拒绝 → 窗照开", async () => {
    const { host, contexts, worlds, onStep, onPickResult } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);
    const child = addChildFrame(worlds[0]);
    Object.assign(worlds[0].main, {
      evaluate: () => Promise.reject(new Error("main detached")),
    });
    Object.assign(child, {
      evaluate: () => Promise.reject(new Error("child detached")),
    });

    // 全部拒绝：抛首个原因（frame 序：主 frame 在前）
    await expect(host.startPick("locator")).rejects.toThrow("main detached");
    // 窗不开：其后的 click 照常入流
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    fireHoldWindow();
    expect(onStep).toHaveBeenCalledTimes(1);

    // 部分拒绝：主 frame 的求值恢复，子 frame 仍拒绝
    Object.assign(worlds[0].main, {
      evaluate: async (): Promise<void> => {},
    });
    await expect(host.startPick("locator")).resolves.toBeUndefined();
    send({ type: "pick", mode: "locator", chain: CHAIN_NAME, ts: 2 });
    expect(onPickResult).toHaveBeenCalledTimes(1);
  });

  it("窗已关的迟到 pick 丢弃，不二次回调", async () => {
    const { host, contexts, onPickResult } = makeHarness();
    await host.start({});
    await host.startPick("locator");

    host.cancelPick();
    binderOf(contexts[0])({
      type: "pick",
      mode: "locator",
      chain: CHAIN_SUBMIT,
      ts: 1,
    });

    expect(onPickResult).not.toHaveBeenCalled();
  });
});

describe("RecorderHost 载荷守卫（PA 批 5）", () => {
  it("未知 type 的载荷丢弃：不入流（不产步、不起扣留定时器）、不影响后续事件", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "bogus", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    send({ type: "click", chain: CHAIN_NAME, ts: 2 });
    fireHoldWindow();

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
  });
});
