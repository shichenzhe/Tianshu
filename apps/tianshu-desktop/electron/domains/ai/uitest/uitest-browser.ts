/**
 * UI 测试（uitest）浏览器宿主（T6）：会话 → 独立 BrowserContext/Page 的
 * 生命周期管理。零 electron（launch 闭包由 T9 薄壳接 playwright
 * chromium.launch，二进制解析 resolveBinary 亦构造注入；缺省不解析——
 * 假定 launch 闭包自带，宿主测试不依赖 resolver）。行为契约：
 * - ensureBrowser 懒启动单例 browser（并发调用去重为一次 launch），
 *   resolveBinary 注入时 executablePath/channel 二选一透传 launch；
 * - openSession 每 session 一个独立 context（会话 cookie/存储互不串扰），
 *   storageState 先预检（读取/JSON 校验）——失败抛「storageState 文件不可用」
 *   受控文案，原因只含错误码/类别、绝不回显文件内容（JSON.parse 报错文本
 *   自带输入片段，不可透传）；预检/建 context/newPage 失败均不破坏既有
 *   会话（newPage 失败回收新 context 后原样抛）；重开同 session 待新
 *   page 就绪后关旧 page/context 再替换；
 * - closeSession 关单会话，dispose 全量收口（含 browser），之后可重新拉起。
 */
import { readFile } from "node:fs/promises";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { PlaywrightPageLike } from "@tianshu/core";
import type { BinaryResolution } from "./binary-resolver";

/** playwright Browser 裁剪的最小宿主消费面 */
export type PlaywrightBrowserLike = Pick<Browser, "newContext" | "close">;

/** playwright BrowserContext 裁剪（newPage 返回完整 Page） */
export type PlaywrightContextLike = Pick<BrowserContext, "newPage" | "close">;

/** 宿主内部 page 面：core PlaywrightPageLike（T8 driver 消费）+ close */
type HostPageLike = PlaywrightPageLike & Pick<Page, "close">;

/** 会话记录：page 与其独属 context 同生命周期 */
interface SessionRecord {
  page: HostPageLike;
  context: PlaywrightContextLike;
}

export class UitestHost {
  private browser: PlaywrightBrowserLike | null = null;
  private launchPromise: Promise<PlaywrightBrowserLike> | null = null;
  /** dispose 代际计数：识别启动期间被收口的迟到 browser */
  private generation = 0;
  private readonly sessions = new Map<number, SessionRecord>();

  constructor(
    private readonly deps: {
      launch: (opts: {
        executablePath?: string;
        channel?: string;
      }) => Promise<PlaywrightBrowserLike>;
      resolveBinary?: () => Promise<BinaryResolution>;
    },
  ) {}

  /** 懒启动单例 browser（幂等；并发首开去重为一次 launch/resolve） */
  async ensureBrowser(): Promise<void> {
    await this.obtainBrowser();
  }

  private obtainBrowser(): Promise<PlaywrightBrowserLike> {
    if (this.browser) return Promise.resolve(this.browser);
    this.launchPromise ??= this.launchBrowser().finally(() => {
      this.launchPromise = null;
    });
    return this.launchPromise;
  }

  private async launchBrowser(): Promise<PlaywrightBrowserLike> {
    const generation = this.generation;
    const opts: { executablePath?: string; channel?: string } = {};
    if (this.deps.resolveBinary) {
      const resolution = await this.deps.resolveBinary();
      if (resolution.executablePath) {
        opts.executablePath = resolution.executablePath;
      } else {
        opts.channel = resolution.channel ?? "msedge";
      }
    }
    const browser = await this.deps.launch(opts);
    if (generation !== this.generation) {
      // dispose 竞态：启动期间宿主已收口——关掉迟到的 browser 防进程泄漏，
      // 让等待方拿到明确报错而非悄悄复活的 browser
      await browser.close().catch(() => {});
      throw new Error("browser 启动期间宿主已 dispose，本次启动作废");
    }
    this.browser = browser;
    return browser;
  }

  /** 开会话：storageState 预检 → browser → 新 context/page → 覆盖旧会话。
   *  newPage 失败回收新 context 后原样抛错（openEphemeral 同款防泄漏，
   *  终审 I2）；旧 context 回收挪到新 page 就绪之后（新 context 建成/
   *  newPage 期间旧会话仍完整——并发交错窗口收窄到替换一瞬）。 */
  async openSession(
    sessionId: number,
    o: { storageStatePath?: string } = {},
  ): Promise<{ page: PlaywrightPageLike }> {
    if (o.storageStatePath) {
      await UitestHost.assertStorageStateUsable(o.storageStatePath);
    }
    const browser = await this.obtainBrowser();
    const previous = this.sessions.get(sessionId);
    const context = await browser.newContext(
      o.storageStatePath ? { storageState: o.storageStatePath } : undefined,
    );
    let page: HostPageLike;
    try {
      page = await context.newPage();
    } catch (cause) {
      await context.close().catch(() => {});
      throw cause;
    }
    this.sessions.set(sessionId, { page, context });
    if (previous) await closeRecord(previous);
    return { page };
  }

  /** 存活会话查询（未开/已关为 null） */
  forSession(sessionId: number): { page: PlaywrightPageLike } | null {
    const record = this.sessions.get(sessionId);
    return record ? { page: record.page } : null;
  }

  /** 开临时上下文（T8 裁定增补）：独立于会话槽位——save_case 同步验证
   *  重放用，避免冲掉会话活 context；close 收口 page+context（不动
   *  browser）。newPage 失败回收新 context 后原样抛错（防泄漏）。 */
  async openEphemeral(): Promise<{
    page: PlaywrightPageLike;
    close(): Promise<void>;
  }> {
    const browser = await this.obtainBrowser();
    const context = await browser.newContext();
    let page: HostPageLike;
    try {
      page = await context.newPage();
    } catch (cause) {
      await context.close().catch(() => {});
      throw cause;
    }
    return { page, close: () => closeRecord({ page, context }) };
  }

  /** 关单会话（page+context，幂等；不动 browser） */
  async closeSession(sessionId: number): Promise<void> {
    const record = this.sessions.get(sessionId);
    if (!record) return;
    this.sessions.delete(sessionId);
    await closeRecord(record);
  }

  /** 全量收口：全部会话 + browser；清空后宿主可重新拉起（复用同一实例） */
  async dispose(): Promise<void> {
    this.generation += 1;
    const records = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(records.map(closeRecord));
    const browser = this.browser;
    this.browser = null;
    if (browser) await browser.close().catch(() => {});
  }

  /**
   * storageState 预检：文件可读且为合法 JSON。失败统一抛「storageState
   * 文件不可用: <原因>」——原因仅取 fs 错误码或「内容不是合法 JSON」类别，
   * 不带 err.message 原文（JSON.parse 报错会引用输入片段，防内容回显）。
   */
  private static async assertStorageStateUsable(p: string): Promise<void> {
    let text: string;
    try {
      text = await readFile(p, "utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      throw new Error(`storageState 文件不可用: ${code ?? "读取失败"}`, {
        cause: err,
      });
    }
    try {
      JSON.parse(text);
    } catch {
      // 有意不带 cause：JSON.parse 报错文本自带输入片段，透传即回显文件内容
      throw new Error("storageState 文件不可用: 内容不是合法 JSON");
    }
  }
}

/** 会话收尾：page 与 context 并行关、互不等候（清理路径吞错——单个会话
 * 关闭失败不应打断宿主其余生命周期；真实 playwright 中关 context 连带
 * 关其下全部 page，两调用并发安全） */
function closeRecord(record: SessionRecord): Promise<void> {
  return Promise.allSettled([record.page.close(), record.context.close()]).then(
    () => {},
  );
}
