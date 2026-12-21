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
 * - 两入口（openSession/openEphemeral）context 显式 viewport 1280x720
 *   （三期 R28 截图确定性：基线绑定本机视口尺寸，显式化防 Playwright
 *   默认值漂移）；
 * - openEphemeral 独立于会话槽位（T8 裁定增补），三期 R40 增可选
 *   storageStatePath（与 openSession 同款预检+透传，重放登录态链）；
 *   locale 功能批：两入口增可选 locale（照 storageStatePath 先例由调用
 *   方现读现传，host 不读 option；空串不落键——Playwright 拒空 locale）；
 *   工程版批 1（EN6）：openEphemeral 增可选 viewport/timezone（configJson
 *   用例级环境注入，viewport 覆盖缺省视口、timezone 透传 timezoneId）；
 *   工程版批 2（EN8）：openEphemeral 增可选 recordHarPath（configJson.
 *   harReplay 开时 HAR 录制注入面——newContext recordHar.path，context
 *   close 落盘；写盘目录由调用侧 mkdirp）；
 * - closeSession 关单会话，dispose 全量收口（含 browser），之后可重新
 *   拉起；
 * - exportSessionStorageState（三期 R41 写侧捕获源）：活会话 context
 *   storageState() 导出 JSON 串；空态（cookies+origins 全空）返回 null
 *   ——save_case 空登录态跳过铸凭据的判定源；无会话同 null；storageState()
 *   异常原样上抛（调用方自行降级）。
 */
import { readFile } from "node:fs/promises";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { PlaywrightPageLike } from "@tianshu/core";
import type { BinaryResolution } from "./binary-resolver";

/** playwright Browser 裁剪的最小宿主消费面 */
export type PlaywrightBrowserLike = Pick<Browser, "newContext" | "close">;

/** playwright BrowserContext 裁剪（newPage 返回完整 Page；storageState
 *  供 exportSessionStorageState 导出登录态，三期 R41） */
export type PlaywrightContextLike = Pick<
  BrowserContext,
  "newPage" | "close" | "storageState"
>;

/** context 显式视口（三期 R28 截图确定性：视觉基线绑定本机 1280x720，
 *  尺寸漂移即过期重捕获——显式传入防 Playwright 默认值变化）。导出供
 *  recorder host 同值引用（第二批 Task 3：录制与重放同视口，单源防漂移） */
export const CONTEXT_VIEWPORT = { width: 1280, height: 720 } as const;

/** 宿主内部 page 面：core PlaywrightPageLike（T8 driver 消费）+ close */
type HostPageLike = PlaywrightPageLike & Pick<Page, "close">;

/** 会话记录：page 与其独属 context 同生命周期 */
interface SessionRecord {
  page: HostPageLike;
  context: PlaywrightContextLike;
}

interface UitestHostDeps {
  launch: (opts: {
    executablePath?: string;
    channel?: string;
  }) => Promise<PlaywrightBrowserLike>;
  resolveBinary?: () => Promise<BinaryResolution>;
}

export class UitestHost {
  private browser: PlaywrightBrowserLike | null = null;
  private launchPromise: Promise<PlaywrightBrowserLike> | null = null;
  /** dispose 代际计数：识别启动期间被收口的迟到 browser */
  private generation = 0;
  private readonly sessions = new Map<number, SessionRecord>();

  private readonly deps: UitestHostDeps;

  constructor(deps: UitestHostDeps) {
    this.deps = deps;
  }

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
   *  newPage 期间旧会话仍完整——并发交错窗口收窄到替换一瞬）。locale
   *  （locale 功能批）照 storageStatePath 先例由调用方现读现传，host 不
   *  读 option——空串不落键（Playwright 拒空 locale，缺省 en-US 兜底）。 */
  async openSession(
    sessionId: number,
    o: { storageStatePath?: string; locale?: string } = {},
  ): Promise<{ page: PlaywrightPageLike }> {
    if (o.storageStatePath) {
      await UitestHost.assertStorageStateUsable(o.storageStatePath);
    }
    const browser = await this.obtainBrowser();
    const previous = this.sessions.get(sessionId);
    const context = await browser.newContext({
      ...(o.storageStatePath ? { storageState: o.storageStatePath } : {}),
      ...(o.locale ? { locale: o.locale } : {}),
      viewport: CONTEXT_VIEWPORT,
    });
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
   *  重放用，避免冲掉会话活 context；三期 R40 增可选 storageStatePath
   *  （与 openSession 同款预检+透传，重放登录态链）；locale 功能批增
   *  可选 locale（同款 opts 透传）；工程版批 1（EN6）增可选 viewport/
   *  timezone——configJson 用例级环境注入面（viewport 覆盖缺省
   *  CONTEXT_VIEWPORT；timezone 透传 playwright 的 timezoneId，空串不
   *  落键——locale 空串同款先例）；工程版批 2（EN8）增可选 recordHarPath
   *  ——HAR 录制面（newContext recordHar.path；Playwright 语义 context
   *  close 时写 HAR 文件，closeRecord 收口链已覆盖；写盘目录须存在，
   *  由调用侧 mkdirp）；close 收口 page+
   *  context（不动 browser）。newPage 失败回收新 context 后原样抛错
   *  （防泄漏）。 */
  async openEphemeral(
    o: {
      storageStatePath?: string;
      locale?: string;
      viewport?: { width: number; height: number };
      timezone?: string;
      recordHarPath?: string;
    } = {},
  ): Promise<{
    page: PlaywrightPageLike;
    close(): Promise<void>;
  }> {
    if (o.storageStatePath) {
      await UitestHost.assertStorageStateUsable(o.storageStatePath);
    }
    const browser = await this.obtainBrowser();
    const context = await browser.newContext({
      ...(o.storageStatePath ? { storageState: o.storageStatePath } : {}),
      ...(o.locale ? { locale: o.locale } : {}),
      viewport: o.viewport ?? CONTEXT_VIEWPORT,
      ...(o.timezone ? { timezoneId: o.timezone } : {}),
      ...(o.recordHarPath !== undefined
        ? { recordHar: { path: o.recordHarPath } }
        : {}),
    });
    let page: HostPageLike;
    try {
      page = await context.newPage();
    } catch (cause) {
      await context.close().catch(() => {});
      throw cause;
    }
    return { page, close: () => closeRecord({ page, context }) };
  }

  /**
   * 导出会话登录态（三期 R41 vault 写侧捕获源）：活会话 context
   * storageState() 串行化为 JSON；空态（cookies+origins 全空）返回 null
   * ——调用方（save_case）据此跳过铸凭据，防空记录灌水；无会话/已关同
   * null；context.storageState() 异常原样上抛（调用方自行降级）。
   */
  async exportSessionStorageState(sessionId: number): Promise<string | null> {
    const record = this.sessions.get(sessionId);
    if (!record) return null;
    const state = await record.context.storageState();
    if (state.cookies.length === 0 && state.origins.length === 0) return null;
    return JSON.stringify(state);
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
