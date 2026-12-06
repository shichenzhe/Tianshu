/**
 * recorder-host 单测（第二批 Task 3，spec R15/R19/R21）：录制宿主生命周期——
 * 独立 headed 实例装配（launch 恒收 headless:false、exposeBinding 先于
 * addInitScript 硬契约、resolveBinary 二选一透传、storageStatePath 只透传）、
 * binding 载荷分拣（RecorderEvent 五态入 fold 累积流 / pick 态转
 * onPickResult）、拾取活跃窗丢弃非 pick 事件、增量 diff 重放语义（引 Task 1
 * 折叠规则）、未终结 input 段缓发与 stop/关窗兜底冲刷、重开覆盖先停旧会话
 * （R19）、stop 幂等、page close 视为 stop、startUrl 先验后 launch（SSRF 拒
 * 不启浏览器）、启动失败清理与 failed 回调。mock browser 面照
 * uitest-browser.test.ts 先例（launch/newContext/newPage 各自独立实例、
 * page.evaluate 返回 resolved promise）。
 */
import { describe, expect, it, vi } from "vitest";

import { CAPTURE_SCRIPT } from "../../electron/domains/ai/uitest/recorder/capture-script";
import {
  RecorderHost,
  type PickResult,
} from "../../electron/domains/ai/uitest/recorder/recorder-host";
import type { PlaywrightBrowserLike } from "../../electron/domains/ai/uitest/uitest-browser";

/** mock page：宿主消费面（on/exposeBinding/addInitScript/evaluate/goto/close） */
interface PageMock {
  on: ReturnType<typeof vi.fn>;
  exposeBinding: ReturnType<typeof vi.fn>;
  addInitScript: ReturnType<typeof vi.fn>;
  evaluate: ReturnType<typeof vi.fn>;
  goto: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

interface ContextMock {
  newPage: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

interface BrowserMock {
  newContext: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

/** 装配 browser mock：context/page 各自独立实例（隔离断言侧证）；sink 收集
 *  跨多次 launch 的全部实例（重开覆盖断言用） */
function makeBrowserMock(sink: {
  pages: PageMock[];
  contexts: ContextMock[];
}): BrowserMock {
  return {
    newContext: vi.fn(async () => {
      const context: ContextMock = {
        newPage: vi.fn(async () => {
          const page: PageMock = {
            on: vi.fn(),
            exposeBinding: vi.fn(async () => {}),
            addInitScript: vi.fn(async () => {}),
            evaluate: vi.fn(async () => undefined),
            goto: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
          };
          sink.pages.push(page);
          return page;
        }),
        close: vi.fn(async () => {}),
      };
      sink.contexts.push(context);
      return context;
    }),
    close: vi.fn(async () => {}),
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
    return browser as unknown as PlaywrightBrowserLike;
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

/** 取 page 上已注册的 __tianshuRec binding 回调（exposeBinding 第二参），
 *  以脚本同形载荷驱动 host（source 参照真实 exposeBinding 形态占位） */
function binderOf(page: PageMock): (payload: unknown) => void {
  const call = page.exposeBinding.mock.calls.find(
    ([name]) => name === "__tianshuRec",
  );
  if (!call) throw new Error("exposeBinding 未注册 __tianshuRec");
  const handler = call[1] as (source: unknown, payload: unknown) => unknown;
  return (payload: unknown) => {
    handler({}, payload);
  };
}

/** 模拟用户手关浏览器窗：触发 page.on("close") 注册的回调 */
function firePageClose(page: PageMock): void {
  const call = page.on.mock.calls.find(([event]) => event === "close");
  if (!call) throw new Error('page.on 未注册 "close" 监听');
  (call[1] as (page: unknown) => void)(page);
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

  it("startUrl 显式给定 → assertUrl 放行后 goto 该地址", async () => {
    const { host, pages } = makeHarness();

    await host.start({ startUrl: "https://example.com/pricing" });

    expect(pages[0].goto).toHaveBeenCalledWith("https://example.com/pricing");
  });

  it("装配调用序：exposeBinding('__tianshuRec') 先于 addInitScript(CAPTURE_SCRIPT)，均先于 goto（Task 2 硬契约）", async () => {
    const { host, pages } = makeHarness();

    await host.start({});

    const page = pages[0];
    expect(page.exposeBinding.mock.calls[0][0]).toBe("__tianshuRec");
    expect(typeof page.exposeBinding.mock.calls[0][1]).toBe("function");
    expect(page.addInitScript).toHaveBeenCalledWith(CAPTURE_SCRIPT);
    expect(page.exposeBinding.mock.invocationCallOrder[0]).toBeLessThan(
      page.addInitScript.mock.invocationCallOrder[0],
    );
    expect(page.addInitScript.mock.invocationCallOrder[0]).toBeLessThan(
      page.goto.mock.invocationCallOrder[0],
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

  it("重开覆盖（R19）：先停旧会话（page/context/browser 关 + stopped）再启动新实例，事件累积不跨会话", async () => {
    const { host, launch, browsers, pages, contexts, onStep, onStatus } =
      makeHarness();

    await host.start({});
    binderOf(pages[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).toHaveBeenCalledTimes(1);

    await host.start({});

    expect(launch).toHaveBeenCalledTimes(2);
    expect(pages[0].close).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(browsers[0].close).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "started",
      "stopped",
      "started",
    ]);

    // 新会话 step 派发从零计（旧事件不重放、不残留）
    binderOf(pages[1])({ type: "click", chain: CHAIN_NAME, ts: 2 });
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenNthCalledWith(2, {
      kind: "act",
      action: "click",
      locators: CHAIN_NAME,
    });
  });

  it("stop 幂等：未启动 no-op；停止后重复 stop 不再关也不再回调", async () => {
    const { host, browsers, pages, contexts, onStatus } = makeHarness();

    await expect(host.stop()).resolves.toBeUndefined();
    expect(onStatus).not.toHaveBeenCalled();

    await host.start({});
    await host.stop();
    await host.stop();

    expect(pages[0].close).toHaveBeenCalledTimes(1);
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
      on: vi.fn(),
      exposeBinding: vi.fn(async () => {}),
      addInitScript: vi.fn(async () => {}),
      evaluate: vi.fn(async () => undefined),
      goto: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            releaseGoto = resolve;
          }),
      ),
      close: vi.fn(async () => {}),
    };
    const browser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => page),
        close: vi.fn(async () => {}),
      })),
      close: vi.fn(async () => {}),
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
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

    send({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });

    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act",
      action: "click",
      locators: CHAIN_SUBMIT,
    });
  });

  it("连续 input 合并段（Task 1 规则 1）：段内缓发，非 input 事件终结后按末值派发 fill + 终结事件步", async () => {
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep, onStatus } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep, onPickResult } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
    const { host, pages, onStep } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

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
      on: vi.fn(),
      exposeBinding: vi.fn(async () => {}),
      addInitScript: vi.fn(async () => {}),
      evaluate: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            pendingEvaluate.push(resolve);
          }),
      ),
      goto: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const browser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => page),
        close: vi.fn(async () => {}),
      })),
      close: vi.fn(async () => {}),
    };
    const onStep = vi.fn();
    const host = new RecorderHost({
      launch: vi.fn(async () => browser as unknown as PlaywrightBrowserLike),
      onStep,
      onStatus: vi.fn(),
      onPickResult: vi.fn(),
    });

    await host.start({});
    const send = binderOf(page);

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

describe("RecorderHost page close 与启动失败", () => {
  it("page close（用户手关窗）→ 视为 stop：冲刷未终结段 + onStatus stopped + 内部态清零", async () => {
    const { host, pages, onStep, onStatus } = makeHarness();
    await host.start({});
    const send = binderOf(pages[0]);

    send({ type: "input", chain: CHAIN_NAME, value: "draft", ts: 1 });
    expect(onStep).not.toHaveBeenCalled();

    firePageClose(pages[0]);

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

  it("goto 失败：清理已开 page/context/browser、onStatus failed、内部态清零", async () => {
    const pageClose = vi.fn(async () => {});
    const contextClose = vi.fn(async () => {});
    const browserClose = vi.fn(async () => {});
    const page = {
      on: vi.fn(),
      exposeBinding: vi.fn(async () => {}),
      addInitScript: vi.fn(async () => {}),
      evaluate: vi.fn(async () => undefined),
      goto: vi.fn(async () => {
        throw new Error("net::ERR_CONNECTION_REFUSED");
      }),
      close: pageClose,
    };
    const browser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => page),
        close: contextClose,
      })),
      close: browserClose,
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

    expect(pageClose).toHaveBeenCalledTimes(1);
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
