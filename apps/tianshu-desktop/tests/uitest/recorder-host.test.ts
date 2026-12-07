/**
 * recorder-host 单测（第二批 Task 3，spec R15/R19/R21；第三批 Task 1 多
 * 标签捕获）：录制宿主生命周期——独立 headed 实例装配（launch 恒收
 * headless:false、context 级 exposeBinding/addInitScript（作用于全部 page
 * 含未来新开）先于 goto 硬契约、resolveBinary 二选一透传、storageStatePath
 * 只透传）、binding 载荷分拣（RecorderEvent 五态入 fold 累积流 / pick 态
 * 转 onPickResult）+ host 侧 page 序号 enrich（首见递增，per-page 分桶）、
 * 拾取活跃窗丢弃非 pick 事件、增量 diff 重放语义（引 fold 折叠规则）、
 * 未终结 input 段缓发与 stop/关窗兜底冲刷、重开覆盖先停旧会话（R19）、
 * stop 幂等、关窗双信号（browser disconnected / context close → stop，
 * 身份守卫防主动清理双结算；关单个标签不停录）、拾取作用于 pages() 末位
 * （空页 startPick throw「无活动标签页」、cancelPick 静默）、startUrl 先
 * 验后 launch（SSRF 拒不启浏览器）、启动失败清理与 failed 回调。mock
 * browser 面照 uitest-browser.test.ts 先例（launch/newContext/newPage 各自
 * 独立实例、page.evaluate 返回 resolved promise）。
 */
import { describe, expect, it, vi } from "vitest";

import { CAPTURE_SCRIPT } from "../../electron/domains/ai/uitest/recorder/capture-script";
import {
  RecorderHost,
  type PickResult,
  type RecorderBrowserLike,
} from "../../electron/domains/ai/uitest/recorder/recorder-host";
import type { PlaywrightBrowserLike } from "../../electron/domains/ai/uitest/uitest-browser";

/** mock page：拾取/导航消费面（evaluate/goto/close）——装配已上移 context，
 *  page 侧不再挂 exposeBinding/addInitScript/on（第三批 Task 1） */
interface PageMock {
  evaluate: ReturnType<typeof vi.fn>;
  goto: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

interface ContextMock {
  newPage: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  exposeBinding: ReturnType<typeof vi.fn>;
  addInitScript: ReturnType<typeof vi.fn>;
  pages: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
}

interface BrowserMock {
  newContext: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
}

/** 装配 browser mock：context/page 各自独立实例（隔离断言侧证）；sink 收集
 *  跨多次 launch 的全部实例（重开覆盖断言用）；context.pages() 返回本
 *  context 名下已开 page（拾取末位断言用） */
function makeBrowserMock(sink: {
  pages: PageMock[];
  contexts: ContextMock[];
}): BrowserMock {
  return {
    newContext: vi.fn(async () => {
      const owned: PageMock[] = [];
      const context: ContextMock = {
        newPage: vi.fn(async () => {
          const page: PageMock = {
            evaluate: vi.fn(async () => undefined),
            goto: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
          };
          owned.push(page);
          sink.pages.push(page);
          return page;
        }),
        close: vi.fn(async () => {}),
        exposeBinding: vi.fn(async () => {}),
        addInitScript: vi.fn(async () => {}),
        pages: vi.fn(() => [...owned]),
        on: vi.fn(),
      };
      sink.contexts.push(context);
      return context;
    }),
    close: vi.fn(async () => {}),
    on: vi.fn(),
  };
}

/** host + launch mock（每次 launch 新 browser 实例）+ 三回调记录 */
function makeHarness(
  o: {
    resolveBinary?: () => Promise<{
      executablePath: string | null;
      channel: "msedge" | null;
      source: "cached" | "downloaded" | "channel";
    }>;
  } = {},
) {
  const pages: PageMock[] = [];
  const contexts: ContextMock[] = [];
  const browsers: BrowserMock[] = [];
  const launch = vi.fn(async () => {
    const browser = makeBrowserMock({ pages, contexts });
    browsers.push(browser);
    return browser as unknown as RecorderBrowserLike;
  });
  const onStep = vi.fn();
  const onStatus = vi.fn();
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
    contexts,
    onStep,
    onStatus,
    onPickResult,
  };
}

/** 取 context 上已注册的 __tianshuRec binding 回调（exposeBinding 第二
 *  参），以脚本同形载荷驱动 host；source.page 可指定发送页（缺省 {} ——
 *  事件不带 page 维度，归 undefined 桶，等价旧单页行为） */
function binderOf(
  context: ContextMock,
): (payload: unknown, page?: unknown) => void {
  const call = context.exposeBinding.mock.calls.find(
    ([name]) => name === "__tianshuRec",
  );
  if (!call) throw new Error("exposeBinding 未注册 __tianshuRec");
  const handler = call[1] as (source: unknown, payload: unknown) => unknown;
  return (payload: unknown, page?: unknown) => {
    handler(page === undefined ? {} : { page }, payload);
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

function fireOn(target: { on: ReturnType<typeof vi.fn> }, event: string): void {
  const call = target.on.mock.calls.find(([e]) => e === event);
  if (!call) throw new Error(`on 未注册 "${event}" 监听`);
  (call[1] as () => void)();
}

const CHAIN_SUBMIT = [{ by: "role", role: "button", name: "Submit" }];
const CHAIN_NAME = [{ by: "testId", id: "name" }];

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
    const secondOpts = browsers[1].newContext.mock.calls[0][0] as Record<
      string,
      unknown
    >;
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
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
  });

  it("stop 幂等：未启动 no-op；停止后重复 stop 不再关也不再回调", async () => {
    const { host, browsers, contexts, onStatus } = makeHarness();

    await expect(host.stop()).resolves.toBeUndefined();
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
    const page = {
      evaluate: vi.fn(async () => undefined),
      goto: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            releaseGoto = resolve;
          }),
      ),
      close: vi.fn(async () => {}),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => {}),
      exposeBinding: vi.fn(async () => {}),
      addInitScript: vi.fn(async () => {}),
      pages: vi.fn(() => [page]),
      on: vi.fn(),
    };
    const browser = {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => {}),
      on: vi.fn(),
    };
    const launch = vi.fn(
      async () => browser as unknown as PlaywrightBrowserLike,
    );
    const onStatus = vi.fn();
    const host = new RecorderHost({
      launch,
      onStatus,
      onStep: vi.fn(),
      onPickResult: vi.fn(),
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
  it("click 即时派发 act click 步", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
  });

  it("连续 input 合并段（Task 1 规则 1）：段内缓发，非 input 事件终结后按末值派发 fill + 终结事件步", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "hel", ts: 1 });
    send({ type: "input", chain: CHAIN_NAME, value: "hell", ts: 2 });
    send({ type: "input", chain: CHAIN_NAME, value: "hello", ts: 3 });
    expect(onStep).not.toHaveBeenCalled();

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 4 });

    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hello",
    });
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

  it("stop 后迟到的 binding 在途回调整段丢弃（stopped 之后不再派发步骤）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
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

  it("startPick 经 page.evaluate 调脚本 pick", async () => {
    const { host, pages } = makeHarness();
    await host.start({});

    await host.startPick("locator");

    expect(pages[0].evaluate).toHaveBeenCalledWith(
      'window.__tianshuRec && window.__tianshuRec.pick("locator")',
    );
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
    expect(onPickResult).toHaveBeenCalledWith({
      kind: "assertText",
      chain: CHAIN_SUBMIT,
      text: "Submit",
      value: "",
    });

    // 窗已随 pick 关闭：后续事件恢复入流
    send({ type: "click", chain: CHAIN_NAME, ts: 5 });
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("cancelPick：evaluate 调脚本 pickCancel + 拾取窗关闭（后续事件入流）", async () => {
    const { host, contexts, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    await host.startPick("assertVisible");
    send({ type: "click", chain: CHAIN_NAME, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    host.cancelPick();

    expect(pages[0].evaluate).toHaveBeenCalledWith(
      "window.__tianshuRec && window.__tianshuRec.pickCancel()",
    );
    send({ type: "click", chain: CHAIN_NAME, ts: 2 });
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("cancelPick 无会话 no-op（不抛不 evaluate）", async () => {
    const { host } = makeHarness();

    expect(() => host.cancelPick()).not.toThrow();
  });

  it("startPick 在途时 cancelPick：世代比对防窗口重开悬挂（后续事件不丢）", async () => {
    const pendingEvaluate: Array<() => void> = [];
    const page = {
      evaluate: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            pendingEvaluate.push(resolve);
          }),
      ),
      goto: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => {}),
      exposeBinding: vi.fn(async () => {}),
      addInitScript: vi.fn(async () => {}),
      pages: vi.fn(() => [page]),
      on: vi.fn(),
    };
    const browser = {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => {}),
      on: vi.fn(),
    };
    const onStep = vi.fn();
    const host = new RecorderHost({
      launch: vi.fn(async () => browser as unknown as PlaywrightBrowserLike),
      onStep,
      onStatus: vi.fn(),
      onPickResult: vi.fn(),
    });

    await host.start({});
    const send = binderOf(context);

    const picking = host.startPick("locator");
    await vi.waitFor(() => expect(page.evaluate).toHaveBeenCalledTimes(1));
    // startPick 的 evaluate 在途期间取消（cancelPick 自身的 pickCancel
    // evaluate 排在其后，同样挂起不干扰断言）
    host.cancelPick();
    pendingEvaluate.shift()?.();
    await expect(picking).resolves.toBeUndefined();

    // 拾取窗未重开：后续事件照常入流派发
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).toHaveBeenCalledTimes(1);
  });
});

describe("RecorderHost 关窗双信号（第三批多标签：browser disconnected / context close）", () => {
  it("关单个标签不停录：首标签 close 后第二标签事件照常入流、会话存活（拾取可达）", async () => {
    const { host, contexts, pages, onStep, onStatus } = makeHarness();
    await host.start({});
    const page2 = await contexts[0].newPage();
    const send = binderOf(contexts[0]);

    // 模拟用户关首标签（host 不再注册 page close 监听——多标签语义）
    await pages[0].close();
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 }, page2);

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual(["started"]);
    // 会话仍活：拾取可达（作用于 pages() 末位 = 第二标签）
    await expect(host.startPick("locator")).resolves.toBeUndefined();
    expect(pages[0].evaluate).not.toHaveBeenCalled();
    expect(page2.evaluate).toHaveBeenCalledTimes(1);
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

    expect(onStep).toHaveBeenCalledTimes(3);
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
  });

  it("source 无 page 的事件归 undefined 桶（等价旧单页行为）", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(contexts[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "h", ts: 1 });
    send({ type: "input", chain: CHAIN_NAME, value: "hello", ts: 2 });
    send({ type: "click", chain: CHAIN_SUBMIT, ts: 3 });

    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(1, {
      kind: "act",
      action: "fill",
      locators: CHAIN_NAME,
      value: "hello",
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

describe("RecorderHost 拾取目标页（pages() 末位，第三批 Task 1）", () => {
  it("多标签下 startPick/cancelPick 作用于 pages() 末位（最新标签）", async () => {
    const { host, contexts, pages } = makeHarness();
    await host.start({});
    const page2 = await contexts[0].newPage();

    await host.startPick("locator");

    expect(pages[0].evaluate).not.toHaveBeenCalled();
    expect(page2.evaluate).toHaveBeenCalledTimes(1);
    expect(page2.evaluate).toHaveBeenCalledWith(
      'window.__tianshuRec && window.__tianshuRec.pick("locator")',
    );

    host.cancelPick();
    expect(page2.evaluate).toHaveBeenCalledTimes(2);
    expect(page2.evaluate).toHaveBeenNthCalledWith(
      2,
      "window.__tianshuRec && window.__tianshuRec.pickCancel()",
    );
  });

  it("pages() 空（browser 活但无标签）→ startPick throw「无活动标签页」", async () => {
    const { host, contexts } = makeHarness();
    await host.start({});
    contexts[0].pages.mockReturnValue([]);

    await expect(host.startPick("locator")).rejects.toThrow("无活动标签页");
  });

  it("pages() 空 → cancelPick 静默吞错（不抛不 evaluate，现状语义）", async () => {
    const { host, contexts, pages } = makeHarness();
    await host.start({});
    contexts[0].pages.mockReturnValue([]);

    expect(() => host.cancelPick()).not.toThrow();
    expect(pages[0].evaluate).not.toHaveBeenCalled();
  });
});

describe("RecorderHost 启动失败", () => {
  it("goto 失败：清理已开 context/browser、onStatus failed、内部态清零", async () => {
    const contextClose = vi.fn(async () => {});
    const browserClose = vi.fn(async () => {});
    const page = {
      evaluate: vi.fn(async () => undefined),
      goto: vi.fn(async () => {
        throw new Error("net::ERR_CONNECTION_REFUSED");
      }),
      close: vi.fn(async () => {}),
    };
    const browser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => page),
        close: contextClose,
        exposeBinding: vi.fn(async () => {}),
        addInitScript: vi.fn(async () => {}),
        pages: vi.fn(() => [page]),
        on: vi.fn(),
      })),
      close: browserClose,
      on: vi.fn(),
    };
    const onStep = vi.fn();
    const onStatus = vi.fn();
    const onPickResult = vi.fn();
    const host = new RecorderHost({
      launch: vi.fn(async () => browser as unknown as PlaywrightBrowserLike),
      onStep,
      onStatus,
      onPickResult,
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
    const contextClose = vi.fn(async () => {});
    const browserClose = vi.fn(async () => {});
    const browser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => {
          throw new Error("newPage 失败");
        }),
        close: contextClose,
      })),
      close: browserClose,
      on: vi.fn(),
    };
    const onStatus = vi.fn();
    const host = new RecorderHost({
      launch: vi.fn(async () => browser as unknown as PlaywrightBrowserLike),
      onStep: vi.fn(),
      onStatus,
      onPickResult: vi.fn(),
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
    const onStep = vi.fn(() => {
      // host 构造先于赋值——以闭包外变量取（currentCaseId 经 host 引用）
      caseIdAtStep.push(hostRef.current?.currentCaseId());
    });
    const hostRef: { current: RecorderHost | null } = { current: null };
    const harness = makeHarness();
    hostRef.current = new RecorderHost({
      launch: harness.launch,
      onStep,
      onStatus: vi.fn(),
      onPickResult: vi.fn(),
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
