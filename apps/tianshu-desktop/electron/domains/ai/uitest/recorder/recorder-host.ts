// electron/domains/ai/uitest/recorder/recorder-host.ts
/**
 * 录制宿主（第二批 Task 3，spec R15/R19/R21；第三批 Task 1 多标签捕获）：
 * 录制专用独立 headed browser 实例的生命周期 + 注入脚本装配 + binding 载荷
 * 分拣。与 UitestHost 执行宿主完全隔离（R15——不动单例、执行核零回归）；
 * launch/resolveBinary 与 UitestHost 同款依赖注入（装配点在 Task 4 ipc 层
 * 组合 resolveBinaryForHost——本文件禁 import uitest-ipc，零循环）。行为
 * 契约：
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
 * - 装配硬契约（Task 2，第三批起 context 级）：context.exposeBinding
 *   ("__tianshuRec") 必须先于 context.addInitScript(CAPTURE_SCRIPT)——
 *   脚本求值时把 window.__tianshuRec 捕获为 send，顺序颠倒则 binding
 *   覆盖脚本命名空间；挂 context 而非单 page，作用于全部 page 含未来
 *   新开（target=_blank/window.open 不再静默丢事件——注入脚本零改动，
 *   每标签各自求值，录制指示条/拾取高亮天然每标签一份）；binding 载荷
 *   按 type 分拣：pick 态转 onPickResult（传原始拾取要素而非组装 step
 *   ——断言草案组装归渲染层/IPC 层，host 保持薄），RecorderEvent 五态
 *   入 fold 累积流；
 * - 事件 enrich（第三批）：binding 回调 source.page 映射会话内递增序号
 *   （首标签 0，后续首见登记——序号只进 fold per-page 分桶等值判定，
 *   产物步骤不带 page 字段，spec 显式裁定「捕获完整性优先于重放精确
 *   性」，重放核/runner/schema 零改动；精确 page 切换语义记账远期）；
 * - 事件→步骤流：增量 diff 重放——每条事件到达即 foldRecordedSteps(全部
 *   事件)、步数增长则逐新步 onStep（fold 纯函数重放廉价，host 不复制折叠
 *   状态机）。一处对裁定 1 字面的刻意收紧：末事件为 input 时合并段未终结
 *   （Task 1 规则 1 后值覆盖前值），当步缓发——段由下一非 input 事件或
 *   stop/关窗兜底冲刷时按末值派发；若按步数增长即发，追加型消费者会拿到
 *   半截 value 且无替换通道（onStep 只有 append 语义）；
 * - 拾取：startPick 无会话 throw（IPC 层须先 recordStart）；目标页取
 *   context.pages() 末位（最新标签——想拾取哪个标签，最后切到/打开它再
 *   发起；「焦点标签」精确跟踪记账远期）；pages() 空（browser 活但无
 *   标签）throw「无活动标签页」；拾取活跃窗内（startPick 成功至 pick
 *   载荷到达/cancelPick）丢弃非 pick 事件（Task 2 审查消化项——脚本侧
 *   keydown/input 未按 pickMode 门控，Enter 会漏入录制流）；cancelPick
 *   与在途 startPick 的交错经拾取世代计数作废（窗口不重开悬挂）；
 *   cancelPick 吞错（页面导航中/已关，拾取随会话终结消失；无活页静默）；
 * - 关窗双信号（第三批重裁）：不再监听单 page close（关单个标签不停录
 *   ——多标签语义）；browser.on("disconnected") + context.on("close")
 *   均视为用户关全部标签/浏览器退出 → stop 收口（身份守卫防主动清理/
 *   旧会话迟到事件双结算——session 判空与对象身份同现状做法）；
 * - stop 幂等（无会话 no-op）：冲刷未终结段（先于 session 摘除——冲刷
 *   的 onStep 广播仍可读到本会话 caseId）→ context/browser 各吞错关闭
 *   （context.close 连带关全部标签）→ onStatus("stopped")；启动任一环
 *   失败（launch/newContext/newPage/exposeBinding/addInitScript/goto）：
 *   清理已开资源（各吞错）→ onStatus("failed", 原因) → 原样 rethrow，
 *   内部态保持清零（session 只在全程成功后挂上，关窗信号的身份守卫对
 *   清理路径天然 no-op）；
 * - caseId 会话记忆（第三批 spec §3-5）：start 可携带 caseId 入会话，
 *   currentCaseId() 供 IPC 广播闭包读取（recordStep/recordStatus 载荷
 *   「有则带」——空白拾取会话与已终结会话不带键）。
 */
import type { Browser, BrowserContext, Page } from "playwright-core";
import type {
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";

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
  /** 拾取目标所在的 frame 路径（PA 批 3 Task 8 只定契约——录制器 frame
   *  上下文属 PA 批 5，本字段届时由生产侧填；渲染层回填口径：载荷带
   *  frames 才写（[] 即删键），不带不动步骤既有的 frames。例外两处载荷的
   *  frames 不落（不写也不删）：①目标步骤的表单不出「所在框架」区块时
   *  ——expect 的 url / title / screenshot、wait 的非 selector 态（判据
   *  formShowsFrameBlock，渲染层
   *  `src-react/domains/ai/uitest/lib/frames-usage.ts`；act 自 PA 批 4a
   *  Task 8 起各动作恒出区块，含 scroll，不在此列）——落上去的 frames 在
   *  表单里看不见也删不掉；②PA 批 4a Task 8：回填到 drag 目标定位链
   *  step.to 时——目标与源同 frame，落上去会盖掉源的路径。两种例外下
   *  定位链照常回填 */
  frames?: FramePath;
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

/**
 * 录制 context 消费面（第三批 Task 1，controller 裁定）：共享
 * PlaywrightContextLike 之上扩 context 级装配（exposeBinding/addInitScript
 * 作用于全部 page 含未来新开）、pages（拾取末位页）、on("close")（关窗
 * 双信号之一）——不动 uitest-browser.ts 共享类型（UitestHost 零波及），
 * 录制侧本地扩形。
 */
export type RecorderContextLike = PlaywrightContextLike &
  Pick<BrowserContext, "exposeBinding" | "addInitScript" | "pages" | "on">;

/**
 * 录制 browser 消费面（第三批 Task 1）：共享 PlaywrightBrowserLike 之上
 * 加 on("disconnected")（用户关全部标签/浏览器退出 → stop 的双信号另一
 * 路）；导出供测试 mock 面对齐。
 */
export type RecorderBrowserLike = PlaywrightBrowserLike & Pick<Browser, "on">;

/** launch 入参（UitestHost 同款二选一透传 + headless——录制恒 false） */
export type RecorderLaunchOpts = {
  executablePath?: string;
  channel?: string;
  headless: boolean;
};

/** 会话记录：context（含其全部标签）与其独属 browser 同生命周期（录制
 *  一会话一进程）；caseId 为 spec §3-5 的会话记忆（广播附带面） */
interface RecorderSession {
  browser: RecorderBrowserLike;
  context: RecorderContextLike;
  caseId?: number;
}

export interface RecorderHostDeps {
  launch: (opts: RecorderLaunchOpts) => Promise<RecorderBrowserLike>;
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
  /** 会话内 page 序号登记（第三批 enrich）：首标签启动时登记 0，后续
   *  page 首见 binding 载荷时递增——首见登记与 context.on("page") 开序
   *  登记等价（序号只进 fold 分桶等值判定，开序与首事件序对分桶语义无
   *  差）；会话重开整体重建（序号归零、旧 page 残号不复活） */
  private pageNumbers: WeakMap<Page, number> = new WeakMap();
  private pageCounter = 0;

  constructor(private readonly deps: RecorderHostDeps) {}

  /**
   * 启动录制会话：并发重入共享同一次启动（startPromise 备忘录——后到
   * 调用的 opts 被首次启动吞并）；已完结会话的重开覆盖（先 stop 旧会
   * 话）→ startUrl 安检（先验后 launch）→ launch（恒 headless:false +
   * resolveBinary 二选一透传）→ newContext（storageStatePath 透传 + 显式
   * 视口；locale 功能批：locale 同款 opts 透传，空串不落键）→ newPage →
   * context.exposeBinding → context.addInitScript → goto（仍走首 page）。
   * 任一环失败清理已开资源并 onStatus("failed") 后原样上抛。
   */
  start(
    o: {
      startUrl?: string;
      storageStatePath?: string;
      caseId?: number;
      locale?: string;
    } = {},
  ): Promise<void> {
    this.startPromise ??= this.startSession(o).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startSession(o: {
    startUrl?: string;
    storageStatePath?: string;
    caseId?: number;
    locale?: string;
  }): Promise<void> {
    await this.stop();
    this.events = [];
    this.dispatchedSteps = 0;
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;
    this.pageNumbers = new WeakMap();
    this.pageCounter = 0;

    const startUrl = o.startUrl || "about:blank";
    if (startUrl !== "about:blank") {
      const rejection = assertUrl(startUrl);
      if (rejection) {
        this.deps.onStatus("failed", rejection);
        throw new Error(`录制 startUrl 被拒: ${rejection}`);
      }
    }

    let browser: RecorderBrowserLike | null = null;
    let context: RecorderContextLike | null = null;
    try {
      const launched = (browser = await this.deps.launch(
        await this.launchOpts(),
      ));
      const ctx = (context = await launched.newContext({
        ...(o.storageStatePath ? { storageState: o.storageStatePath } : {}),
        ...(o.locale ? { locale: o.locale } : {}),
        viewport: CONTEXT_VIEWPORT,
      }));
      const opened = await ctx.newPage();
      this.pageNumbers.set(opened, this.pageCounter);
      this.pageCounter += 1;
      // 关窗双信号：browser disconnected / context close（用户关全部标签/
      // 浏览器退出）→ 视为 stop；关单个标签不再触发（多标签语义）。身份
      // 守卫：主动清理/旧会话的迟到事件不双结算
      launched.on("disconnected", () => this.onExternalGone(launched));
      ctx.on("close", () => this.onExternalGone(ctx));
      this.accepting = true;
      await ctx.exposeBinding(BINDING_NAME, (source, payload) => {
        this.ingest(source?.page, payload);
      });
      await ctx.addInitScript(CAPTURE_SCRIPT);
      await opened.goto(startUrl);
    } catch (cause) {
      this.accepting = false;
      await closeAllQuietly(context, browser);
      this.deps.onStatus(
        "failed",
        cause instanceof Error ? cause.message : String(cause),
      );
      throw cause;
    }
    this.session = {
      browser: browser,
      context: context,
      ...(o.caseId !== undefined ? { caseId: o.caseId } : {}),
    };
    this.deps.onStatus("started");
  }

  /** 停止录制会话（幂等）：冲刷未终结段（先于 session 摘除——冲刷的
   *  onStep 广播仍可读到本会话 caseId，IPC 闭包据此附带）→ 关 context/
   *  browser（各吞错，context.close 连带关全部标签）→ onStatus("stopped")。
   *  无会话 no-op（不回调）。 */
  async stop(): Promise<void> {
    const session = this.session;
    if (!session) return;
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;
    this.flushPendingSteps();
    this.session = null;
    await closeAllQuietly(session.context, session.browser);
    this.deps.onStatus("stopped");
  }

  /** 当前会话 caseId（spec §3-5 广播附带面）：无会话（含已终结——
   *  stopped/failed 广播时点 session 已摘除）与空白拾取会话返回
   *  undefined——IPC 装配闭包「有则带」 */
  currentCaseId(): number | undefined {
    return this.session?.caseId;
  }

  /** 进入拾取模式：无会话 throw（IPC 层须先 recordStart）；目标页取
   *  context.pages() 末位（最新标签），无活页 throw「无活动标签页」；
   *  evaluate 成功且世代未变（在途期间未被 cancelPick/会话终结）才置
   *  活跃标记——evaluate 失败上抛，窗不开（防标记悬挂吞事件） */
  async startPick(kind: PickKind): Promise<void> {
    const session = this.session;
    if (!session) throw new Error("录制会话未启动，无法开始拾取");
    const target = lastPageOf(session.context);
    if (!target) throw new Error("无活动标签页");
    const generation = this.pickGeneration;
    await target.evaluate(
      `window.__tianshuRec && window.__tianshuRec.pick(${JSON.stringify(kind)})`,
    );
    if (generation !== this.pickGeneration) return;
    this.pickActive = true;
  }

  /** 取消拾取（同步、吞错）：作废在途 startPick + 复位活跃标记 + 页面侧
   *  退出拾取态（作用于 pages() 末位；无会话/无活页静默——拾取随会话
   *  终结消失，现状语义） */
  cancelPick(): void {
    this.pickGeneration += 1;
    this.pickActive = false;
    const target = this.session ? lastPageOf(this.session.context) : undefined;
    if (!target) return;
    void target.evaluate(PICK_CANCEL_EXPRESSION).catch(() => {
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

  /** binding 载荷分拣：pick 态 → onPickResult；五态事件 → enrich page
   *  序号后入 fold 累积流（拾取活跃窗内丢弃——防 keydown Enter 等漏入
   *  录制流；会话终结后的迟到在途回调整段丢弃） */
  private ingest(page: Page | undefined, raw: unknown): void {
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
    this.events.push(this.withPageNumber(page, payload));
    this.dispatchFold();
  }

  /** 事件 enrich：page 首见递增登记序号（首标签已在启动时登记 0），带
   *  序号入流——序号只服务 fold per-page 分桶（产物步骤不带 page 字段，
   *  spec 显式裁定）；source 无 page（异常/旧形态载荷）原样入 undefined
   *  桶（等价旧单页行为） */
  private withPageNumber(
    page: Page | undefined,
    payload: RecorderEvent,
  ): RecorderEvent {
    if (page === undefined) return payload;
    let number = this.pageNumbers.get(page);
    if (number === undefined) {
      number = this.pageCounter;
      this.pageCounter += 1;
      this.pageNumbers.set(page, number);
    }
    return { ...payload, page: number };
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

  /** browser.on("disconnected") / context.on("close")（用户关全部标签/
   *  浏览器退出）→ 视为 stop：冲刷（session 尚在——caseId 仍可读）+
   *  摘除 + onStatus("stopped")；不发其他事件（stopped 广播即此回调，
   *  归 IPC 层）；不显式关资源（浏览器已在退出）。身份守卫：主动清理
   *  （stop 已摘 session）或旧会话的迟到事件不结算。 */
  private onExternalGone(
    owner: RecorderBrowserLike | RecorderContextLike,
  ): void {
    const session = this.session;
    if (!session) return;
    if (owner !== session.browser && owner !== session.context) return;
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;
    this.flushPendingSteps();
    this.session = null;
    this.deps.onStatus("stopped");
  }
}

/** 拾取目标页：context.pages() 末位（最新标签）——想拾取哪个标签，最后
 *  切到/打开它再发起；空列表返回 undefined（startPick throw / cancelPick
 *  静默由调用方分流） */
function lastPageOf(context: RecorderContextLike): Page | undefined {
  const pages = context.pages();
  return pages.length > 0 ? pages[pages.length - 1] : undefined;
}

/** 清理路径吞错：context/browser 逐个关（真实 playwright 关 browser 连带
 *  关 context 与其下全部标签，并发关互不阻断；单个失败不打断其余生命
 *  周期——UitestHost.closeRecord 同款语义，host 零 electron 依赖不引
 *  Log） */
function closeAllQuietly(
  context: RecorderContextLike | null,
  browser: RecorderBrowserLike | null,
): Promise<void> {
  return Promise.allSettled([
    context ? context.close() : Promise.resolve(),
    browser ? browser.close() : Promise.resolve(),
  ]).then(() => {});
}
