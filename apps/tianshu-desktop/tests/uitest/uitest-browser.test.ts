/**
 * uitest-browser 单测（T6）：UitestHost 生命周期——懒启动单例 browser、
 * 会话独立 context/page、重开覆盖关闭旧会话、storageState 受控报错
 * （不回显文件内容）、closeSession/dispose 全量收口、resolveBinary
 * 注入时 executablePath/channel 二选一透传 launch。launch 闭包 mock
 * （browser/context/page 各自独立实例，隔离断言的 Review Focus 侧证）。
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  UitestHost,
  type PlaywrightBrowserLike,
} from "../../electron/domains/ai/uitest/uitest-browser";

/** mock page：宿主只用 close（对外面经 PlaywrightPageLike 兼容，不展开） */
interface PageMock {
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

/** 装配 browser mock + 其名下的 context/page 记录（各自独立实例，隔离断言侧证） */
function makeBrowserMock(): BrowserMock & {
  pages: PageMock[];
  contexts: ContextMock[];
} {
  const pages: PageMock[] = [];
  const contexts: ContextMock[] = [];
  const browser: BrowserMock & { pages: PageMock[]; contexts: ContextMock[] } =
    {
      newContext: vi.fn(async () => {
        const context: ContextMock = {
          newPage: vi.fn(async () => {
            const page: PageMock = { close: vi.fn(async () => {}) };
            pages.push(page);
            return page;
          }),
          close: vi.fn(async () => {}),
        };
        contexts.push(context);
        return context;
      }),
      close: vi.fn(async () => {}),
      pages,
      contexts,
    };
  return browser;
}

/** host + launch mock + browser 记录 */
function makeHarness() {
  const browser = makeBrowserMock();
  const launch = vi.fn(async () => browser as unknown as PlaywrightBrowserLike);
  const host = new UitestHost({ launch });
  return {
    host,
    launch,
    browser,
    pages: browser.pages,
    contexts: browser.contexts,
  };
}

let workDir: string;

beforeEach(() => {
  workDir = mkdtempSync(path.join(tmpdir(), "uitest-host-"));
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe("UitestHost 会话生命周期", () => {
  it("双会话：browser 懒启动单例，context/page 各自独立", async () => {
    const { host, launch, browser, pages, contexts } = makeHarness();

    const first = await host.openSession(1, {});
    const second = await host.openSession(2, {});

    expect(launch).toHaveBeenCalledTimes(1);
    expect(browser.newContext).toHaveBeenCalledTimes(2);
    expect(contexts).toHaveLength(2);
    expect(contexts[0]).not.toBe(contexts[1]);
    expect(pages).toHaveLength(2);
    expect(first.page).not.toBe(second.page);
    expect(host.forSession(1)?.page).toBe(first.page);
    expect(host.forSession(2)?.page).toBe(second.page);
  });

  it("重开同 session：新 context 就绪后关闭旧 page/context 并替换", async () => {
    const { host, browser, pages, contexts } = makeHarness();

    const first = await host.openSession(7, {});
    const second = await host.openSession(7, {});

    expect(pages[0].close).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(pages[1].close).not.toHaveBeenCalled();
    expect(contexts[1].close).not.toHaveBeenCalled();
    expect(host.forSession(7)?.page).toBe(second.page);
    expect(host.forSession(7)?.page).not.toBe(first.page);
    expect(browser.newContext).toHaveBeenCalledTimes(2);
  });

  it("storageState 合法文件 → newContext 透传路径", async () => {
    const { host, browser } = makeHarness();
    const statePath = path.join(workDir, "state.json");
    writeFileSync(statePath, JSON.stringify({ cookies: [], origins: [] }));

    await host.openSession(1, { storageStatePath: statePath });

    expect(browser.newContext).toHaveBeenCalledWith({
      storageState: statePath,
    });
  });

  it("storageState 非法 JSON → 抛受控错误且 message 不含文件内容", async () => {
    const { host, launch, browser } = makeHarness();
    const statePath = path.join(workDir, "broken.json");
    writeFileSync(statePath, '{"broken": "CANARY-SECRET-9f2a"');

    let caught: unknown;
    try {
      await host.openSession(1, { storageStatePath: statePath });
    } catch (err) {
      caught = err;
    }

    const message = (caught as Error)?.message ?? "";
    expect(message).toBe("storageState 文件不可用: 内容不是合法 JSON");
    expect(message).not.toContain("CANARY-SECRET-9f2a");
    expect(launch).not.toHaveBeenCalled();
    expect(browser.newContext).not.toHaveBeenCalled();
  });

  it("storageState 文件缺失 → 同款受控报错（含错误码）", async () => {
    const { host } = makeHarness();

    await expect(
      host.openSession(1, {
        storageStatePath: path.join(workDir, "absent.json"),
      }),
    ).rejects.toThrow(/storageState 文件不可用: ENOENT/);
  });

  it("storageState 预检失败不破坏既有会话（旧 page/context 不关闭）", async () => {
    const { host, pages, contexts } = makeHarness();
    const first = await host.openSession(3, {});
    const statePath = path.join(workDir, "broken.json");
    writeFileSync(statePath, "not-json");

    await expect(
      host.openSession(3, { storageStatePath: statePath }),
    ).rejects.toThrow("storageState 文件不可用");

    expect(pages[0].close).not.toHaveBeenCalled();
    expect(contexts[0].close).not.toHaveBeenCalled();
    expect(host.forSession(3)?.page).toBe(first.page);
  });

  it("openSession newPage 失败：新 context 被回收、异常上抛、会话表不知情（终审 I2）", async () => {
    const contextClose = vi.fn(async () => {});
    const browserMock = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => {
          throw new Error("newPage 失败");
        }),
        close: contextClose,
      })),
      close: vi.fn(async () => {}),
    };
    const host = new UitestHost({
      launch: vi.fn(
        async () => browserMock as unknown as PlaywrightBrowserLike,
      ),
    });

    await expect(host.openSession(1, {})).rejects.toThrow("newPage 失败");
    expect(contextClose).toHaveBeenCalledTimes(1);
    expect(host.forSession(1)).toBeNull();
  });

  it("重开同 session newPage 失败：旧会话原样保留，仅回收失败的新 context", async () => {
    const badContextClose = vi.fn(async () => {});
    const goodContext = {
      newPage: vi.fn(async () => ({ close: vi.fn(async () => {}) })),
      close: vi.fn(async () => {}),
    };
    const badContext = {
      newPage: vi.fn(async () => {
        throw new Error("newPage 失败");
      }),
      close: badContextClose,
    };
    let ctxIndex = 0;
    const browserMock = {
      newContext: vi.fn(async () =>
        ctxIndex++ === 0 ? goodContext : badContext,
      ),
      close: vi.fn(async () => {}),
    };
    const host = new UitestHost({
      launch: vi.fn(
        async () => browserMock as unknown as PlaywrightBrowserLike,
      ),
    });

    const first = await host.openSession(7, {});
    await expect(host.openSession(7, {})).rejects.toThrow("newPage 失败");
    expect(badContextClose).toHaveBeenCalledTimes(1);
    expect(host.forSession(7)?.page).toBe(first.page);
    expect(goodContext.close).not.toHaveBeenCalled();
  });

  it("closeSession：关 page+context 并移除；重复关无害且不动 browser", async () => {
    const { host, browser, pages, contexts } = makeHarness();
    await host.openSession(1, {});

    await host.closeSession(1);
    await expect(host.closeSession(1)).resolves.toBeUndefined();

    expect(pages[0].close).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(host.forSession(1)).toBeNull();
    expect(browser.close).not.toHaveBeenCalled();
  });

  it("dispose：全部会话与 browser 关闭，清空后可重新拉起", async () => {
    const { host, launch, browser, pages, contexts } = makeHarness();
    await host.openSession(1, {});
    await host.openSession(2, {});

    await host.dispose();

    expect(pages[0].close).toHaveBeenCalledTimes(1);
    expect(pages[1].close).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(contexts[1].close).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(host.forSession(1)).toBeNull();
    expect(host.forSession(2)).toBeNull();

    await host.openSession(3, {});
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("dispose 与首启竞态：迟到的 browser 被关闭、开会话报错、之后可重启", async () => {
    const browser = makeBrowserMock();
    let releaseLaunch!: (b: PlaywrightBrowserLike) => void;
    const launch = vi.fn(
      () =>
        new Promise<PlaywrightBrowserLike>((resolve) => {
          releaseLaunch = resolve;
        }),
    );
    const host = new UitestHost({ launch });

    const opening = host.openSession(1, {});
    await host.dispose();
    releaseLaunch(browser as unknown as PlaywrightBrowserLike);

    await expect(opening).rejects.toThrow("已 dispose");
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(host.forSession(1)).toBeNull();

    const reopened = host.openSession(2, {});
    releaseLaunch(browser as unknown as PlaywrightBrowserLike);
    await expect(reopened).resolves.toHaveProperty("page");
    expect(launch).toHaveBeenCalledTimes(2);
  });
});

describe("UitestHost 临时上下文（openEphemeral，T8 裁定增补）", () => {
  it("独立于会话槽位：新 context/page，close 收口且不动既有会话与 browser", async () => {
    const { host, browser, pages, contexts } = makeHarness();
    const sessionPage = await host.openSession(1, {});

    const ephemeral = await host.openEphemeral();

    expect(browser.newContext).toHaveBeenCalledTimes(2);
    expect(contexts).toHaveLength(2);
    expect(pages).toHaveLength(2);
    expect(ephemeral.page).not.toBe(sessionPage.page);
    // 临时上下文不占会话槽位：既有会话面不变
    expect(host.forSession(1)?.page).toBe(sessionPage.page);

    await ephemeral.close();

    expect(pages[1].close).toHaveBeenCalledTimes(1);
    expect(contexts[1].close).toHaveBeenCalledTimes(1);
    expect(pages[0].close).not.toHaveBeenCalled();
    expect(contexts[0].close).not.toHaveBeenCalled();
    expect(browser.close).not.toHaveBeenCalled();
  });

  it("newPage 失败：新 context 被回收（close）且原样抛错", async () => {
    const contextClose = vi.fn(async () => {});
    const browserMock = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => {
          throw new Error("newPage 失败");
        }),
        close: contextClose,
      })),
      close: vi.fn(async () => {}),
    };
    const host = new UitestHost({
      launch: vi.fn(
        async () => browserMock as unknown as PlaywrightBrowserLike,
      ),
    });

    await expect(host.openEphemeral()).rejects.toThrow("newPage 失败");
    expect(contextClose).toHaveBeenCalledTimes(1);
  });
});

describe("UitestHost 二进制解析接线", () => {
  it("resolveBinary 给 executablePath → launch 只收 executablePath", async () => {
    const launch = vi.fn(
      async () => makeBrowserMock() as unknown as PlaywrightBrowserLike,
    );
    const resolveBinary = vi.fn(async () => ({
      executablePath: "C:/pw/chromium-1255/chrome.exe",
      channel: null,
      source: "cached" as const,
    }));
    const host = new UitestHost({ launch, resolveBinary });

    await host.openSession(1, {});
    await host.openSession(2, {});

    expect(resolveBinary).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledTimes(1);
    const opts = launch.mock.calls[0][0];
    expect(opts).toEqual({ executablePath: "C:/pw/chromium-1255/chrome.exe" });
    expect(opts).not.toHaveProperty("channel");
  });

  it("resolveBinary 降级 channel → launch 只收 channel", async () => {
    const harness = makeHarness();
    const host = new UitestHost({
      launch: harness.launch,
      resolveBinary: async () => ({
        executablePath: null,
        channel: "msedge",
        source: "channel" as const,
      }),
    });

    await host.openSession(1, {});

    const opts = harness.launch.mock.calls[0][0];
    expect(opts).toEqual({ channel: "msedge" });
    expect(opts).not.toHaveProperty("executablePath");
  });

  it("未注入 resolveBinary → 缺省空 opts（假定 launch 闭包自带解析）", async () => {
    const { host, launch } = makeHarness();

    await host.openSession(1, {});

    expect(launch).toHaveBeenCalledWith({});
  });
});
