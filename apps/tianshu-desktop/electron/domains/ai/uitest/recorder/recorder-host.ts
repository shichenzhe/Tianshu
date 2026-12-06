// electron/domains/ai/uitest/recorder/recorder-host.ts
/**
 * 录制宿主（第二批 Task 3，spec R15/R19/R21）：录制专用独立 headed
 * browser 实例的生命周期 + 注入脚本装配 + binding 载荷分拣。与 UitestHost
 * 执行宿主完全隔离（R15——不动单例、执行核零回归）；launch/resolveBinary
 * 与 UitestHost 同款依赖注入（装配点在 Task 4 ipc 层组合
 * resolveBinaryForHost——本文件禁 import uitest-ipc，零循环）。行为契约：
 * - start：重开覆盖（先 stop 旧会话——R19 同时刻至多一个录制会话）；
 *   startUrl 先验后 launch（assertUrl 拒 → onStatus("failed") + throw，
 *   浏览器不启动；缺省 about:blank 跳过校验——about: 协议过不了 http/https
 *   门，属有意豁免）；launch 恒传 headless:false（R15 headed 铁律——
 *   uitest-ipc 执行闭包 headless:true 先例的反写形态，装配闭包把 opts
 *   直透 chromium.launch 即可）+ resolveBinary 注入时 executablePath/
 *   channel 二选一透传；newContext 显式 1280x720（CONTEXT_VIEWPORT 单源
 *   引用——录制/重放同视口，基线确定性）；storageStatePath 只透传
 *   newContext（resolve 与 tmp 清扫归调用方 Task 4——host 不管凭据文件
 *   生命周期）；并发重入共享同一次启动（startPromise 备忘录——重开
 *   覆盖只对已完结会话生效，防重叠 start 各自 launch 致进程泄漏）；
 * - 装配硬契约（Task 2）：exposeBinding("__tianshuRec") 必须先于
 *   addInitScript(CAPTURE_SCRIPT)——脚本求值时把 window.__tianshuRec 捕获
 *   为 send，顺序颠倒则 binding 覆盖脚本命名空间；binding 载荷按 type
 *   分拣：pick 态转 onPickResult（传原始拾取要素而非组装 step——断言草案
 *   组装归渲染层/IPC 层，host 保持薄），RecorderEvent 五态入 fold 累积流；
 * - 事件→步骤流：增量 diff 重放——每条事件到达即 foldRecordedSteps(全部
 *   事件)、步数增长则逐新步 onStep（fold 纯函数重放廉价，host 不复制折叠
 *   状态机）。一处对裁定 1 字面的刻意收紧：末事件为 input 时合并段未终结
 *   （Task 1 规则 1 后值覆盖前值），当步缓发——段由下一非 input 事件或
 *   stop/关窗兜底冲刷时按末值派发；若按步数增长即发，追加型消费者会拿到
 *   半截 value 且无替换通道（onStep 只有 append 语义）；
 * - 拾取：startPick 无会话 throw（IPC 层须先 recordStart）；拾取活跃窗内
 *   （startPick 成功至 pick 载荷到达/cancelPick）丢弃非 pick 事件（Task 2
 *   审查消化项——脚本侧 keydown/input 未按 pickMode 门控，Enter 会漏入
 *   录制流）；cancelPick 与在途 startPick 的交错经拾取世代计数作废（窗口
 *   不重开悬挂）；cancelPick 吞错（页面导航中/已关，拾取随会话终结消失）；
 * - stop 幂等（无会话 no-op）：冲刷未终结段 → page/context/browser 各吞错
 *   关闭 → onStatus("stopped")；page.on("close")（用户手关浏览器窗）视为
 *   stop（清内部态 + 冲刷 + onStatus("stopped")，不发其他事件——广播是
 *   IPC 层事）；启动任一环失败（launch/newContext/newPage/exposeBinding/
 *   addInitScript/goto）：清理已开资源（各吞错）→ onStatus("failed",
 *   原因) → 原样 rethrow，内部态保持清零（session 只在全程成功后挂上，
 *   onPageClosed 身份守卫对清理路径天然 no-op）。
 */
import type { Page } from "playwright-core";
import type { LocatorChain, UitestStep } from "@tianshu/core/uitest/schema";

import { assertUrl } from "../../../security/assert-url";
import type { BinaryResolution } from "../binary-resolver";
import {
  CONTEXT_VIEWPORT,
  type PlaywrightBrowserLike,
  type PlaywrightContextLike,
} from "../uitest-browser";
import { CAPTURE_SCRIPT } from "./capture-script";
import { foldRecordedSteps, type RecorderEvent } from "./recorder-fold";

/** 拾取目标形态（R17 断言工具栏四入口：定位链选取 + 三定向断言） */
export type PickKind =
  "locator" | "assertVisible" | "assertText" | "assertValue";

/** 拾取结果（原始要素——断言草案组装归渲染层/IPC 层，host 不组装 step） */
export interface PickResult {
  kind: PickKind;
  chain: LocatorChain;
  text?: string;
  value?: string;
}

/** 录制状态回调面（Task 4 转 uitest:recordStatus 广播） */
export type RecorderStatus = "started" | "stopped" | "failed";

/** 注入脚本 pick 态载荷（capture-script 拾取 click 上抛——RecorderEvent
 *  五态之外的 binding 第六内部态，host 分拣消化不进 fold 流） */
interface PickPayload {
  type: "pick";
  mode: PickKind;
  chain: LocatorChain;
  text?: string;
  value?: string;
  ts: number;
}

type BindingPayload = RecorderEvent | PickPayload;

/** 录制页消费面：exposeBinding/addInitScript（装配）、evaluate（拾取）、
 *  goto（startUrl）、close + on("close")（生命周期） */
type RecorderPageLike = Pick<
  Page,
  "close" | "evaluate" | "exposeBinding" | "addInitScript" | "goto" | "on"
>;

/** launch 入参（UitestHost 同款二选一透传 + headless——录制恒 false） */
export type RecorderLaunchOpts = {
  executablePath?: string;
  channel?: string;
  headless: boolean;
};

/** 会话记录：page 与其独属 context/browser 同生命周期（录制一会话一进程） */
interface RecorderSession {
  browser: PlaywrightBrowserLike;
  context: PlaywrightContextLike;
  page: RecorderPageLike;
}

export interface RecorderHostDeps {
  launch: (opts: RecorderLaunchOpts) => Promise<PlaywrightBrowserLike>;
  resolveBinary?: () => Promise<BinaryResolution>;
  onStep: (step: UitestStep) => void;
  onStatus: (status: RecorderStatus, error?: string) => void;
  onPickResult: (result: PickResult) => void;
}

/** binding 名（与 CAPTURE_SCRIPT 内 window.__tianshuRec 对齐） */
const BINDING_NAME = "__tianshuRec";

/** 拾取取消的页面侧表达式（Task 2 pickCancel 命名空间） */
const PICK_CANCEL_EXPRESSION =
  "window.__tianshuRec && window.__tianshuRec.pickCancel()";

export class RecorderHost {
  private session: RecorderSession | null = null;
  /** 本会话事件累积（增量 diff 重放的输入面；start 时清零） */
  private events: RecorderEvent[] = [];
  /** 已派发步数（fold 重放产物的前缀长度） */
  private dispatchedSteps = 0;
  /** 拾取活跃标记（startPick 成功置位，pick 载荷到达/cancelPick 复位） */
  private pickActive = false;
  /** 事件收流闸门：exposeBinding 注册起开、会话终结（stop/关窗/启动失败）
   *  关——迟到 binding 回调（stop 后在途载荷）整段丢弃，防 stopped 之后
   *  再派发步骤；早于 session 挂上的合法早事件（goto 期间重定向 navigate）
   *  不受影响 */
  private accepting = false;
  /** 启动备忘录（并发重入守卫）：重叠 start 共享同一次启动——重入门
   *  await stop() 只能收口已挂上的 session，而 session 要 goto 解析后才
   *  赋值，无守卫时两个重叠 start（双击 recordStart）各自 launch headed
   *  browser，后者覆盖 session 致前者进程泄漏、其 binding 仍路由进共享
   *  ingest 且 page-close 身份守卫把它永久锁在外面（UitestHost.
   *  launchPromise 去重先例）；启动完结/失败即清空，其后的新 start 走
   *  全新重开覆盖 */
  private startPromise: Promise<void> | null = null;
  /** 拾取世代计数：cancelPick/会话终结/新会话均使其自增——在途 startPick
   *  的 evaluate 返回后比对世代，未变才置活跃标记（防 cancel 与 startPick
   *  在途交错时窗口重开悬挂、录制事件被静默丢弃） */
  private pickGeneration = 0;

  constructor(private readonly deps: RecorderHostDeps) {}

  /**
   * 启动录制会话：并发重入共享同一次启动（startPromise 备忘录——后到
   * 调用的 opts 被首次启动吞并）；已完结会话的重开覆盖（先 stop 旧会
   * 话）→ startUrl 安检（先验后 launch）→ launch（恒 headless:false +
   * resolveBinary 二选一透传）→ newContext（storageStatePath 透传 + 显式
   * 视口）→ newPage → exposeBinding → addInitScript → goto。任一环失败
   * 清理已开资源并 onStatus("failed") 后原样上抛。
   */
  start(
    o: { startUrl?: string; storageStatePath?: string } = {},
  ): Promise<void> {
    this.startPromise ??= this.startSession(o).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startSession(o: {
    startUrl?: string;
    storageStatePath?: string;
  }): Promise<void> {
    await this.stop();
    this.events = [];
    this.dispatchedSteps = 0;
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;

    const startUrl = o.startUrl || "about:blank";
    if (startUrl !== "about:blank") {
      const rejection = assertUrl(startUrl);
      if (rejection) {
        this.deps.onStatus("failed", rejection);
        throw new Error(`录制 startUrl 被拒: ${rejection}`);
      }
    }

    let browser: PlaywrightBrowserLike | null = null;
    let context: PlaywrightContextLike | null = null;
    let page: RecorderPageLike | null = null;
    try {
      browser = await this.deps.launch(await this.launchOpts());
      context = await browser.newContext({
        ...(o.storageStatePath ? { storageState: o.storageStatePath } : {}),
        viewport: CONTEXT_VIEWPORT,
      });
      const opened = await context.newPage();
      page = opened;
      // 用户手关浏览器窗 → 视为 stop（身份守卫：清理/旧会话回调天然 no-op）
      opened.on("close", () => this.onPageClosed(opened));
      this.accepting = true;
      await opened.exposeBinding(BINDING_NAME, (_source, payload) => {
        this.ingest(payload);
      });
      await opened.addInitScript(CAPTURE_SCRIPT);
      await opened.goto(startUrl);
    } catch (cause) {
      this.accepting = false;
      await closeAllQuietly(page, context, browser);
      this.deps.onStatus(
        "failed",
        cause instanceof Error ? cause.message : String(cause),
      );
      throw cause;
    }
    this.session = {
      browser: browser,
      context: context,
      page: page as RecorderPageLike,
    };
    this.deps.onStatus("started");
  }

  /** 停止录制会话（幂等）：冲刷未终结段 → 关 page/context/browser（各吞错）
   *  → onStatus("stopped")。无会话 no-op（不回调）。 */
  async stop(): Promise<void> {
    const session = this.session;
    if (!session) return;
    this.session = null;
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;
    this.flushPendingSteps();
    await closeAllQuietly(session.page, session.context, session.browser);
    this.deps.onStatus("stopped");
  }

  /** 进入拾取模式：无会话 throw（IPC 层须先 recordStart）；evaluate 成功
   *  且世代未变（在途期间未被 cancelPick/会话终结）才置活跃标记——
   *  evaluate 失败上抛，窗不开（防标记悬挂吞事件） */
  async startPick(kind: PickKind): Promise<void> {
    const session = this.session;
    if (!session) throw new Error("录制会话未启动，无法开始拾取");
    const generation = this.pickGeneration;
    await session.page.evaluate(
      `window.__tianshuRec && window.__tianshuRec.pick(${JSON.stringify(kind)})`,
    );
    if (generation !== this.pickGeneration) return;
    this.pickActive = true;
  }

  /** 取消拾取（同步、吞错）：作废在途 startPick + 复位活跃标记 + 页面侧
   *  退出拾取态 */
  cancelPick(): void {
    this.pickGeneration += 1;
    this.pickActive = false;
    const page = this.session?.page;
    if (!page) return;
    void page.evaluate(PICK_CANCEL_EXPRESSION).catch(() => {
      /* 页面导航中/已关——拾取随会话终结消失，静默 */
    });
  }

  /** resolveBinary 二选一透传（UitestHost.launchBrowser 同款）+ headed 铁律 */
  private async launchOpts(): Promise<RecorderLaunchOpts> {
    const opts: RecorderLaunchOpts = { headless: false };
    if (this.deps.resolveBinary) {
      const resolution = await this.deps.resolveBinary();
      if (resolution.executablePath) {
        opts.executablePath = resolution.executablePath;
      } else {
        opts.channel = resolution.channel ?? "msedge";
      }
    }
    return opts;
  }

  /** binding 载荷分拣：pick 态 → onPickResult；五态事件 → fold 累积流
   *  （拾取活跃窗内丢弃——防 keydown Enter 等漏入录制流；会话终结后的
   *  迟到在途回调整段丢弃） */
  private ingest(raw: unknown): void {
    if (!this.accepting) return;
    if (typeof raw !== "object" || raw === null) return;
    const payload = raw as BindingPayload;
    if (payload.type === "pick") {
      this.pickActive = false;
      this.deps.onPickResult({
        kind: payload.mode,
        chain: payload.chain,
        ...(payload.text !== undefined ? { text: payload.text } : {}),
        ...(payload.value !== undefined ? { value: payload.value } : {}),
      });
      return;
    }
    if (this.pickActive) return;
    this.events.push(payload);
    this.dispatchFold();
  }

  /** 增量 diff 重放派发：fold 规则 1——末事件为 input ⟺ 合并段开放（任何
   *  非 input 事件终结段），开放段的末步缓发（后值覆盖前值，早发即派发
   *  半截 value）；已派发前缀只增不缩。 */
  private dispatchFold(): void {
    const steps = foldRecordedSteps(this.events);
    const last = this.events[this.events.length - 1];
    const stable = last.type === "input" ? steps.length - 1 : steps.length;
    for (let i = this.dispatchedSteps; i < stable; i += 1) {
      this.deps.onStep(steps[i]);
    }
    this.dispatchedSteps = stable;
  }

  /** 会话终结（stop/关窗）兜底冲刷：未终结 input 段按当前末值派发 */
  private flushPendingSteps(): void {
    const steps = foldRecordedSteps(this.events);
    for (let i = this.dispatchedSteps; i < steps.length; i += 1) {
      this.deps.onStep(steps[i]);
    }
    this.dispatchedSteps = steps.length;
  }

  /** page.on("close")（用户手关浏览器窗）→ 视为 stop：清内部态 + 冲刷 +
   *  onStatus("stopped")；不发其他事件（stopped 广播即此回调，归 IPC 层）。
   *  身份守卫：stop/重开/启动失败清理路径触发的 close 不重复结算。 */
  private onPageClosed(page: RecorderPageLike): void {
    if (this.session?.page !== page) return;
    this.session = null;
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;
    this.flushPendingSteps();
    this.deps.onStatus("stopped");
  }
}

/** 清理路径吞错：page/context/browser 逐个关（真实 playwright 关 browser
 *  连带关 context/page，并发关互不阻断；单个失败不打断其余生命周期——
 *  UitestHost.closeRecord 同款语义，host 零 electron 依赖不引 Log） */
function closeAllQuietly(
  page: RecorderPageLike | null,
  context: PlaywrightContextLike | null,
  browser: PlaywrightBrowserLike | null,
): Promise<void> {
  return Promise.allSettled([
    page ? page.close() : Promise.resolve(),
    context ? context.close() : Promise.resolve(),
    browser ? browser.close() : Promise.resolve(),
  ]).then(() => {});
}
