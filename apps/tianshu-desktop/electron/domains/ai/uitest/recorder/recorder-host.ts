// electron/domains/ai/uitest/recorder/recorder-host.ts
/**
 * 录制宿主（第二批 Task 3，spec R15/R19/R21；第三批 Task 1 多标签捕获；PA
 * 批 5 Task 3 帧上下文 / FIFO 保序 / 全 frame 拾取 / 双击扣留窗）：录制
 * 专用独立 headed browser 实例的生命周期 + 注入脚本装配 + binding 载荷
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
 *   ——断言草案组装归渲染层/IPC 层，host 保持薄），RecorderEvent 十三态
 *   入 fold 累积流；type 既不在十三态、也不是 pick 的载荷入流前丢弃（载荷
 *   守卫只核 type——fold 的分派表对未知 type 抛错，这种载荷入了流其后每次
 *   派发都再抛；「type 合法、形状畸形」的载荷不在守卫内、照常入流，台账
 *   P3-31）；
 * - 事件 enrich（第三批）：binding 回调 source.page 映射会话内递增序号
 *   （首标签 0，后续首见登记——序号只进 fold per-page 分桶等值判定，
 *   产物步骤不带 page 字段，spec 显式裁定「捕获完整性优先于重放精确
 *   性」，重放核/runner/schema 零改动；精确 page 切换语义记账远期）；
 * - 帧上下文（PA 批 5）：binding 回调 source.frame 是主 frame（或缺席）
 *   → 同步分拣；否则进宿主上的单条 FIFO 串行队列，求 framePathOf 得
 *   frame 路径后再分拣——带定位链且路径非空才落 frames 键（主 frame
 *   产物与无帧时代逐字相同）；求不出（嵌套过深 / 候选全不唯一）或
 *   求值中 frame 已分离而抛错 → 按主 frame 落步，不丢步；非主 frame 的
 *   navigate 入队前即丢弃（脚本的 URL 轮询每个 frame 各跑一份，子
 *   frame 的跳转由其 click 步在重放时自然带出）。已知边界：主 frame 走
 *   同步快路径，可越过还在求路径的子 frame 事件——主 frame 上由机器定时
 *   的事件（脚本的 URL 轮询、浏览器补发的 change / dragend）是人手触发
 *   得到的：子 frame 里的点击让父页面 pushState，父页面的 URL 轮询恰在
 *   求路径的几毫秒内到点，就录成 [goto, click]（约 1–3%，重放后果轻微）；
 * - 保序（PA 批 5）：子 frame 事件按到达序逐个求路径、逐个入流；入队时
 *   记会话世代，会话终结（stop / 关窗 / 重开 / 启动失败）后在途事件
 *   作废——不落进新会话、不在 stopped 之后派发；stop 先有界排空（≤
 *   STOP_DRAIN_MS）再终结，排空内落定的在途事件照录（见 stop 条）；
 * - 事件→步骤流：增量 diff 重放——每条事件入流即 foldHoldingTail(全部
 *   事件)，稳定前缀 = steps.length − held，前缀增长则逐新步 onStep（fold
 *   纯函数重放廉价，host 不复制折叠状态机，产物步骤原样派发不改写）。
 *   held 是产物末尾尚不稳定的步数（对裁定 1 字面的刻意收紧——onStep
 *   只有 append 语义，半截 value / 被回溯的 click 都没有替换通道）：末
 *   事件为 input 时是合并段末步（Task 1 规则 1 后值覆盖前值，当步缓
 *   发——段由下一非 input 事件或 stop/关窗兜底冲刷时按末值派发）；否则
 *   是末尾同目标 click 连段，见下条扣留窗。已派发前缀只增不缩；
 * - 双击扣留窗（PA 批 5）：末事件是 click（held > 0）时起 600ms 定时器
 *   （DEFAULT_DBLCLICK_WINDOW_MS），每个 click 入流重计时；窗内来
 *   dblclick → 被扣的 click 从未派发，只派发一条 act dblclick（Task 1
 *   规则 9 回溯）；窗内来别的事件 → 被扣的 click 立即放行；到点追加
 *   seal 断开 click 连段并派发；stop / 关窗 / 重开先清定时器再冲刷（被扣
 *   click 随冲刷派发，先于 stopped）；启动失败只施加终结态、不冲刷（启动
 *   期没有被扣的步）；派发循环返回后只在会话仍开着时才同步扣留定时器
 *   （消费方在 onStep 里同步关窗后不给已终结的会话重挂）；
 * - 拾取（PA 批 5 全 frame）：startPick 无会话 throw（IPC 层须先
 *   recordStart）；pages() 空（browser 活但无标签）throw「无活动标签页」；
 *   对会话里全部 page 的全部已提交文档的 frame 求值脚本 pick——跳过从未
 *   提交文档的 frame（url() 为空串；对它 evaluate 不自己返回，见
 *   hasCommittedDocument；全部 frame 都是这种时视同成功、窗照开）；逐
 *   frame 落定，全部拒绝才抛首个原因——部分拒绝窗照开；求值
 *   成功且世代未变才置活跃标记（防标记悬挂吞事件）；拾取活跃窗内
 *   （startPick 成功至 pick 载荷到达/cancelPick）丢弃非 pick 事件（Task 2
 *   审查消化项——脚本侧 keydown/input 未按 pickMode 门控，Enter 会漏入录制
 *   流）；pick 载荷只在窗开着时有效（迟到 / 窗已关的 pick 丢弃，不二次
 *   回调）；onPickResult 的 frames 三态（主 frame 拾取 []、子 frame 为其
 *   路径、路径求不出时不带——渲染层「不带不动」被回填步骤的框架层）；
 *   cancelPick 与 pick 结果落位后对全部 frame 求值 pickCancel（fire-and-
 *   forget 吞错——脚本每个 frame 各一份，点击所在 frame 已自行退出，其余
 *   由宿主收口；页面导航中 / frame 已分离属常态；onPickResult 抛错也照常
 *   退出）；cancelPick 与在途 startPick 的交错经拾取世代计数作废（窗口不
 *   重开悬挂）；cancelPick 无会话 / 无活页静默；
 * - 关窗双信号（第三批重裁）：不再监听单 page close（关单个标签不停录
 *   ——多标签语义）；browser.on("disconnected") + context.on("close")
 *   均视为用户关全部标签/浏览器退出 → stop 收口（身份守卫防主动清理/
 *   旧会话迟到事件双结算——session 判空与对象身份同现状做法）；关窗是
 *   同步收口、不排空——关窗时在途的子 frame 事件不录（frame 已没了）；
 * - stop 幂等（无会话 no-op）：有界排空在途的子 frame 事件（等 FIFO 链尾
 *   或 STOP_DRAIN_MS 上限先到——求路径慢于上限的事件不录）→ 冲刷未终结
 *   段与被扣留的 click（先于 session 摘除——冲刷的 onStep 广播仍可读到本
 *   会话 caseId）→ context/browser 各吞错关闭（context.close 连带关全部
 *   标签）→ onStatus("stopped")；排空期间会话若已被关窗终结则直接返回
 *   （不重复发 stopped）；启动任一环失败（launch/newContext/newPage/
 *   exposeBinding/addInitScript/goto）：清理已开资源（各吞错）→
 *   onStatus("failed", 原因) → 原样 rethrow，内部态保持清零（session 只在
 *   全程成功后挂上，关窗信号的身份守卫对清理路径天然 no-op）；
 * - caseId 会话记忆（第三批 spec §3-5）：start 可携带 caseId 入会话，
 *   currentCaseId() 供 IPC 广播闭包读取（recordStep/recordStatus 载荷
 *   「有则带」——空白拾取会话与已终结会话不带键）。
 */
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Frame,
  Page,
} from "playwright-core";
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
import { framePathOf } from "../uitest-frame";
import { CAPTURE_SCRIPT } from "./capture-script";
import {
  DEFAULT_DBLCLICK_WINDOW_MS,
  foldHoldingTail,
  foldRecordedSteps,
  type RecorderEvent,
} from "./recorder-fold";

/** 拾取目标形态（R17 断言工具栏四入口：定位链选取 + 三定向断言） */
export type PickKind =
  "locator" | "assertVisible" | "assertText" | "assertValue";

/** 拾取结果（原始要素——断言草案组装归渲染层/IPC 层，host 不组装 step） */
export interface PickResult {
  kind: PickKind;
  chain: LocatorChain;
  /** 拾取目标所在的 frame 路径：宿主填（PA 批 5），三态（PA 批 5 终审
   *  修复，2026-12-16）——主 frame 拾取为 []、子 frame 为其路径、路径求不出
   *  时**不带**（渲染层「不带不动」被回填步骤的框架层；此前求不出也回填
   *  []，会把某步原本正确的框架层清空）；类型保持可选，只因渲染层与其单测
   *  里有不带 frames 的载荷字面量。渲染层回填口径：载荷带 frames 才写（[]
   *  即删键），不带不动步骤既有的 frames。例外两处载荷的 frames 不落（不写
   *  也不删），定位链照常回填：①目标步骤的表单不出「所在框架」区块时——
   *  expect 的 url / title / screenshot、wait 的非 selector 态（判据
   *  formShowsFrameBlock，渲染层
   *  `src-react/domains/ai/uitest/lib/frames-usage.ts`；act 自 PA 批 4a
   *  Task 8 起各动作恒出区块，含 scroll，不在此列）——落上去的 frames
   *  在表单里看不见也删不掉；②PA 批 4a Task 8：回填到 drag 目标定位链
   *  step.to 时——目标与源同 frame，落上去会盖掉源的路径 */
  frames?: FramePath;
  text?: string;
  value?: string;
}

/** 录制状态回调面（Task 4 转 uitest:recordStatus 广播） */
export type RecorderStatus = "started" | "stopped" | "failed";

/** 注入脚本 pick 态载荷（capture-script 拾取 click 上抛——RecorderEvent
 *  十三态之外的 binding 内部态，host 分拣消化不进 fold 流） */
interface PickPayload {
  type: "pick";
  mode: PickKind;
  chain: LocatorChain;
  text?: string;
  value?: string;
  ts: number;
}

type BindingPayload = RecorderEvent | PickPayload;

/** binding 回调的 source（playwright 真身恒带 page / frame / context；替身
 *  与异常载荷可缺成员） */
interface BindingSource {
  page?: Page;
  frame?: Frame;
}

/**
 * 录制 context 消费面（第三批 Task 1，controller 裁定）：共享
 * PlaywrightContextLike 之上扩 context 级装配（exposeBinding/addInitScript
 * 作用于全部 page 含未来新开）、pages（拾取的 page 全集）、on("close")
 * （关窗双信号之一）——不动 uitest-browser.ts 共享类型（UitestHost 零
 * 波及），录制侧本地扩形。
 */
export type RecorderContextLike = PlaywrightContextLike &
  Pick<
    BrowserContext,
    "exposeBinding" | "addInitScript" | "pages" | "on" | "storageState"
  >;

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

/** start 入参（各字段的去向见文件头）：startUrl 安检、storageStatePath 与
 *  locale 透传 newContext、caseId 会话记忆（宿主内部类型——无外部消费者） */
interface RecorderStartOpts {
  startUrl?: string;
  storageStatePath?: string;
  caseId?: number;
  locale?: string;
}

/** 会话记录：context（含其全部标签）与其独属 browser 同生命周期（录制
 *  一会话一进程）；caseId 为 spec §3-5 的会话记忆（广播附带面） */
interface RecorderSession {
  browser: RecorderBrowserLike;
  context: RecorderContextLike;
  caseId?: number;
}

/** 打开录制上下文的产物（挂 session 用） */
interface OpenedRecorder {
  browser: RecorderBrowserLike;
  context: RecorderContextLike;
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

/** stop 的排空上限（ms）：等在途的子 frame 事件求完路径入流，最多等这么久 */
export const STOP_DRAIN_MS = 500;

/** 事件态全集（键集即 RecorderEvent 的 type 全集——fold 处理表同款穷举
 *  约束：新增事件态漏登记即编译期报错） */
const EVENT_TYPES: Record<RecorderEvent["type"], true> = {
  click: true,
  input: true,
  change: true,
  keydown: true,
  toggle: true,
  filechange: true,
  dblclick: true,
  contextmenu: true,
  dragstart: true,
  drop: true,
  dragend: true,
  seal: true,
  navigate: true,
};

/** binding 载荷的合法 type：十三事件态 + pick（载荷守卫的查表） */
const BINDING_TYPES: ReadonlySet<string> = new Set([
  ...Object.keys(EVENT_TYPES),
  "pick",
]);

export class RecorderHost {
  private session: RecorderSession | null = null;
  /** 本会话事件累积（增量 diff 重放的输入面；start 时清零） */
  private events: RecorderEvent[] = [];
  /** 已派发步数（fold 重放产物的稳定前缀长度，只增不缩） */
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
  /** 子 frame 事件的 FIFO 串行队列（宿主上的单条 promise 链）：按到达序
   *  逐个求 frame 路径、逐个入流；会话重置时换新链——旧会话在途的求路径
   *  不挡新会话，其事件由世代比对作废 */
  private queue: Promise<void> = Promise.resolve();
  /** 双击扣留窗定时器（末事件是 click 时在计时；到点 / 会话终结清掉） */
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** 会话世代：入队时记下，会话终结后自增——在途子 frame 事件据此作废 */
  private sessionGeneration = 0;

  private readonly deps: RecorderHostDeps;

  constructor(deps: RecorderHostDeps) {
    this.deps = deps;
  }

  /**
   * 启动录制会话：并发重入共享同一次启动（startPromise 备忘录——后到
   * 调用的 opts 被首次启动吞并）；已完结会话的重开覆盖（先 stop 旧会
   * 话）→ startUrl 安检（先验后 launch）→ launch（恒 headless:false +
   * resolveBinary 二选一透传）→ newContext（storageStatePath 透传 + 显式
   * 视口；locale 功能批：locale 同款 opts 透传，空串不落键）→ newPage →
   * context.exposeBinding → context.addInitScript → goto（仍走首 page）。
   * 任一环失败清理已开资源并 onStatus("failed") 后原样上抛。
   */
  start(o: RecorderStartOpts = {}): Promise<void> {
    this.startPromise ??= this.startSession(o).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  /** 启动主体（次序见 start 注释）：停旧会话 → 会话态归零 → startUrl 安检
   *  → 打开录制上下文 → 挂 session → onStatus("started")——session 只在
   *  全程成功后挂上 */
  private async startSession(o: RecorderStartOpts): Promise<void> {
    await this.stop();
    this.resetSessionState();
    const startUrl = this.resolveStartUrl(o.startUrl);
    const opened = await this.openRecorder(o, startUrl);
    this.session = {
      browser: opened.browser,
      context: opened.context,
      ...(o.caseId !== undefined ? { caseId: o.caseId } : {}),
    };
    this.deps.onStatus("started");
  }

  /** startUrl 安检（先验后 launch）：缺省 about:blank 跳过校验（about:
   *  协议过不了 http/https 门，属有意豁免）；被拒 → onStatus("failed") +
   *  throw，浏览器不启动。返回实际要打开的地址 */
  private resolveStartUrl(startUrl: string | undefined): string {
    const url = startUrl || "about:blank";
    if (url === "about:blank") return url;
    const rejection = assertUrl(url);
    if (rejection) {
      this.deps.onStatus("failed", rejection);
      throw new Error(`录制 startUrl 被拒: ${rejection}`);
    }
    return url;
  }

  /** 打开录制上下文（已开资源逐级记下，失败收尾逐级回收）：launch →
   *  newContext → newPage → 装配；任一环失败走失败收尾后原样上抛 */
  private async openRecorder(
    o: RecorderStartOpts,
    startUrl: string,
  ): Promise<OpenedRecorder> {
    let browser: RecorderBrowserLike | null = null;
    let context: RecorderContextLike | null = null;
    try {
      const launched = (browser = await this.deps.launch(
        await this.launchOpts(),
      ));
      const ctx = (context = await launched.newContext(contextOptions(o)));
      const page = await this.openFirstPage(ctx);
      await this.assembleRecorder(launched, ctx, page, startUrl);
      return { browser: launched, context: ctx };
    } catch (cause) {
      await this.failStart(cause, context, browser);
      throw cause;
    }
  }

  /** 首标签：开 page 并登记会话内序号（首标签 0） */
  private async openFirstPage(context: RecorderContextLike): Promise<Page> {
    const page = await context.newPage();
    this.pageNumbers.set(page, this.pageCounter);
    this.pageCounter += 1;
    return page;
  }

  /** 装配：关窗双信号监听 → 开闸 → exposeBinding（先）→ addInitScript
   *  （后——硬契约见文件头）→ goto（仍走首 page） */
  private async assembleRecorder(
    browser: RecorderBrowserLike,
    context: RecorderContextLike,
    page: Page,
    startUrl: string,
  ): Promise<void> {
    // 关窗双信号：browser disconnected / context close（用户关全部标签/
    // 浏览器退出）→ 视为 stop；关单个标签不再触发（多标签语义）。身份
    // 守卫：主动清理/旧会话的迟到事件不双结算
    browser.on("disconnected", () => this.onExternalGone(browser));
    context.on("close", () => this.onExternalGone(context));
    this.accepting = true;
    await context.exposeBinding(BINDING_NAME, (source, payload) => {
      this.ingest(source, payload);
    });
    await context.addInitScript(CAPTURE_SCRIPT);
    await page.goto(startUrl);
  }

  /** 启动失败收尾（内部态保持清零——session 只在全程成功后挂上）：会话
   *  终结态 → 关已开资源（各吞错）→ onStatus("failed", 原因)；原样上抛由
   *  调用方紧随其后完成 */
  private async failStart(
    cause: unknown,
    context: RecorderContextLike | null,
    browser: RecorderBrowserLike | null,
  ): Promise<void> {
    this.endSession();
    await closeAllQuietly(context, browser);
    this.deps.onStatus(
      "failed",
      cause instanceof Error ? cause.message : String(cause),
    );
  }

  /** 停止录制会话（幂等）：有界排空在途的子 frame 事件（drainQueue）→
   *  会话终结态 → 冲刷未终结段与被扣留的 click（先于 session 摘除——冲刷的
   *  onStep 广播仍可读到本会话 caseId，IPC 闭包据此附带）→ 导出登录态（清欠
   *  批 2026-12-28，先于关 context——关了就导不出）→ 关 context/browser
   *  （各吞错，context.close 连带关全部标签）→ onStatus("stopped")。
   *  出参是会话登录态的 JSON（context.storageState()；cookies 与 origins 全
   *  空 = 没登录过 → null；导出失败吞掉回 null——录制的步骤已拿到，登录态
   *  存不了只少一个保存选项，不能让停录失败）。无会话 no-op（不回调）回
   *  null；排空期间会话若已被关窗终结（或并发的另一次 stop 已收口）则直接
   *  返回——不重复发 stopped。两条边界：求路径慢于上限的在途事件不录；关窗
   *  不排空（见 onExternalGone）——关窗时在途的事件不录，关窗终结路径也
   *  拿不到登录态（context 已关，用户关窗 = 放弃本次登录态） */
  async stop(): Promise<string | null> {
    const session = this.session;
    if (!session) return null;
    await this.drainQueue();
    if (this.session !== session) return null;
    this.endSession();
    this.flushPendingSteps();
    this.session = null;
    let loginState: string | null = null;
    try {
      const state = await session.context.storageState();
      loginState =
        state.cookies.length + state.origins.length > 0
          ? JSON.stringify(state)
          : null;
    } catch {
      // context 已关 / 导出失败：本次没有登录态可保存
    }
    await closeAllQuietly(session.context, session.browser);
    this.deps.onStatus("stopped");
    return loginState;
  }

  /** 有界排空：等 FIFO 链尾（链尾已吞错、不会拒绝）或 STOP_DRAIN_MS 上限
   *  先到；排空定时器在 finally 里清掉（链尾先到时不留残留）。只等调用
   *  这一刻已在链上的事件——stop() 之后才入队的子 frame 事件不等（属
   *  「停止」之后的事件，由世代比对丢弃） */
  private async drainQueue(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, STOP_DRAIN_MS);
    });
    try {
      await Promise.race([this.queue, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 当前会话 caseId（spec §3-5 广播附带面）：无会话（含已终结——
   *  stopped/failed 广播时点 session 已摘除）与空白拾取会话返回
   *  undefined——IPC 装配闭包「有则带」 */
  currentCaseId(): number | undefined {
    return this.session?.caseId;
  }

  /** 进入拾取模式：无会话 throw（IPC 层须先 recordStart）；pages() 空抛
   *  「无活动标签页」；对会话里全部 page 的全部 frame 求值脚本 pick——全部
   *  拒绝才上抛首个原因（部分拒绝窗照开），求值落定且拾取世代未变（在途
   *  期间未被 cancelPick / 会话终结）才置活跃标记（防标记悬挂吞事件） */
  async startPick(kind: PickKind): Promise<void> {
    const session = this.session;
    if (!session) throw new Error("录制会话未启动，无法开始拾取");
    if (session.context.pages().length === 0) throw new Error("无活动标签页");
    const generation = this.pickGeneration;
    const settled = await this.evaluateOnFrames(
      `window.__tianshuRec && window.__tianshuRec.pick(${JSON.stringify(kind)})`,
    );
    const failure = allRejectedReason(settled);
    if (failure !== undefined) throw failure;
    if (generation !== this.pickGeneration) return;
    this.pickActive = true;
  }

  /** 取消拾取（同步、吞错）：作废在途 startPick + 复位活跃标记 + 全部
   *  frame 退出拾取态（fire-and-forget）；无会话 / 无活页静默——拾取随
   *  会话终结消失，现状语义 */
  cancelPick(): void {
    this.pickGeneration += 1;
    this.pickActive = false;
    this.exitPickOnFrames();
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

  /** 会话态归零（startSession 入口，stop 之后）：事件累积 / 派发游标 /
   *  page 序号登记重建，FIFO 队列换新链，会话终结态一并施加 */
  private resetSessionState(): void {
    this.endSession();
    this.queue = Promise.resolve();
    this.events = [];
    this.dispatchedSteps = 0;
    this.pageNumbers = new WeakMap();
    this.pageCounter = 0;
  }

  /** 会话终结态（stop / 关窗 / 启动失败 / 重开共用）：闸门关（迟到
   *  binding 整段丢弃）、拾取窗关、扣留定时器清、世代自增（在途子 frame
   *  事件与在途 startPick 作废） */
  private endSession(): void {
    this.pickActive = false;
    this.pickGeneration += 1;
    this.accepting = false;
    this.sessionGeneration += 1;
    this.clearHoldTimer();
  }

  /** binding 载荷分拣入口：闸门 → 载荷守卫（未知 type 丢弃）→ 拾取活跃窗
   *  内非 pick 事件丢弃 → 主 frame 同步分拣（source.frame 缺席或即 page
   *  主 frame；frames 显式给 []——事件面被 withFrames 吸收、拾取面据此落
   *  「主 frame」）/ 子 frame 入 FIFO；非主 frame 的 navigate 入队前即丢弃 */
  private ingest(source: BindingSource | undefined, raw: unknown): void {
    if (!this.accepting) return;
    const payload = bindingPayloadOf(raw);
    if (payload === undefined) return;
    if (payload.type !== "pick" && this.pickActive) return;
    if (isMainFrame(source)) {
      this.route(source?.page, [], payload);
    } else if (payload.type !== "navigate") {
      this.enqueue(source, payload);
    }
  }

  /** 子 frame 事件入 FIFO（宿主上的单条 promise 链）：按到达序逐个求
   *  frame 路径、逐个入流；入队时记会话世代，求路径返回后比对——会话
   *  终结后在途事件作废。链尾吞错：分拣内的回调异常、fold 对畸形事件（type
   *  合法、形状畸形）的抛错都不毒化队列——其后子 frame 事件照常入流；代价
   *  是两者都被静默吞掉（后者会让之后的派发不再产步，台账 P3-31） */
  private enqueue(
    source: BindingSource | undefined,
    payload: BindingPayload,
  ): void {
    const generation = this.sessionGeneration;
    this.queue = this.queue
      .then(() => framesOf(source?.frame))
      .then((frames) => {
        if (generation === this.sessionGeneration) {
          this.route(source?.page, frames, payload);
        }
      })
      .catch(() => {
        /* 回调异常不反噬队列 */
      });
  }

  /** 载荷落位（主 frame 同步 / 子 frame 出队后共用）：pick 态只在拾取窗
   *  开着时有效（迟到 / 窗已关的 pick 丢弃，不二次回调；frames 原样交给
   *  settlePick——求不出时是 undefined，落「不带」）；事件态 → enrich page
   *  序号与 frame 路径后入 fold 累积流 */
  private route(
    page: Page | undefined,
    frames: FramePath | undefined,
    payload: BindingPayload,
  ): void {
    if (payload.type === "pick") {
      if (this.pickActive) this.settlePick(payload, frames);
      return;
    }
    this.events.push(withFrames(this.withPageNumber(page, payload), frames));
    this.dispatchFold();
  }

  /** 拾取结果落位：窗关 + onPickResult（frames 三态：主 frame []、子 frame
   *  为其路径、路径求不出时不带——渲染层「不带不动」被回填步骤的框架层）
   *  + 全部 frame 退出拾取态（onPickResult 抛错也照常退出——finally；异常
   *  照常上抛） */
  private settlePick(
    payload: PickPayload,
    frames: FramePath | undefined,
  ): void {
    this.pickActive = false;
    try {
      this.deps.onPickResult({
        kind: payload.mode,
        chain: payload.chain,
        ...(frames !== undefined ? { frames } : {}),
        ...(payload.text !== undefined ? { text: payload.text } : {}),
        ...(payload.value !== undefined ? { value: payload.value } : {}),
      });
    } finally {
      this.exitPickOnFrames();
    }
  }

  /** 会话里全部 page 的全部已提交文档的 frame 上求值页面侧表达式（拾取
   *  表达式的求值面）：逐 frame 落定、结果原样返回，拒绝原因交调用方分流
   *  （startPick 全部拒绝才上抛；退出拾取态 fire-and-forget 吞错）；无会话
   *  → []。跳过从未提交文档的 frame（hasCommittedDocument）——零 frame 可
   *  求值时返回 []（allRejectedReason 视同成功） */
  private async evaluateOnFrames(
    expression: string,
  ): Promise<PromiseSettledResult<void>[]> {
    const context = this.session?.context;
    if (context === undefined) return [];
    const frames = context
      .pages()
      .flatMap((page) => page.frames())
      .filter(hasCommittedDocument);
    return Promise.allSettled(
      frames.map((frame) => frame.evaluate<void>(expression)),
    );
  }

  /** 全部 frame 退出拾取态（cancelPick / pick 结果落位后共用）：
   *  fire-and-forget——求值失败吞掉（页面导航中 / frame 已分离属常态，
   *  拾取随会话终结消失） */
  private exitPickOnFrames(): void {
    void this.evaluateOnFrames(PICK_CANCEL_EXPRESSION).catch(() => {
      /* 求值失败静默 */
    });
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

  /** 增量 diff 重放派发：稳定前缀 = steps.length − held——held 是产物末尾
   *  尚不稳定的步数（末事件为 input ⟺ 合并段开放：后值覆盖前值，早发即
   *  派发半截 value；否则是末尾同目标 click 连段：窗内 dblclick 会回溯并
   *  掉），前缀增长则逐新步 onStep；已派发前缀只增不缩 */
  private dispatchFold(): void {
    const { steps, held } = foldHoldingTail(this.events);
    const stable = steps.length - held;
    for (let i = this.dispatchedSteps; i < stable; i += 1) {
      this.deps.onStep(steps[i]);
    }
    this.dispatchedSteps = Math.max(this.dispatchedSteps, stable);
    // 消费方在 onStep 里同步终结了会话（关窗回调）→ 不给已终结的会话重挂
    // 扣留定时器（否则到点还在 stopped 之后跑 releaseHold）
    if (this.accepting) this.syncHoldTimer(held);
  }

  /** 扣留窗定时器随末事件态同步：末事件是 click（held > 0——末尾同目标
   *  click 连段）→ 清旧起新（每个 click 入流重计时）；否则清掉（input
   *  段由后续事件 / 会话终结冲刷，不计时） */
  private syncHoldTimer(held: number): void {
    this.clearHoldTimer();
    if (held === 0 || this.events.at(-1)?.type !== "click") return;
    this.holdTimer = setTimeout(
      () => this.releaseHold(),
      DEFAULT_DBLCLICK_WINDOW_MS,
    );
  }

  /** 扣留窗到点：封口——追加 seal 断开末尾 click 连段，被扣的 click 步
   *  成为稳定前缀而派发 */
  private releaseHold(): void {
    this.holdTimer = null;
    this.events.push({ type: "seal", ts: Date.now() });
    this.dispatchFold();
  }

  private clearHoldTimer(): void {
    if (this.holdTimer === null) return;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  /** 会话终结（stop/关窗）兜底冲刷：未终结 input 段与被扣留的 click 按
   *  当前 fold 产物派发（不看 held） */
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
   *  （stop 已摘 session）或旧会话的迟到事件不结算。同步收口、不排空
   *  （frame 已没了）——关窗时在途的子 frame 事件不录；stop 的排空期间
   *  撞上关窗由 stop 的 session 比对收口（不重复发 stopped）。 */
  private onExternalGone(
    owner: RecorderBrowserLike | RecorderContextLike,
  ): void {
    const session = this.session;
    if (!session) return;
    if (owner !== session.browser && owner !== session.context) return;
    this.endSession();
    this.flushPendingSteps();
    this.session = null;
    this.deps.onStatus("stopped");
  }
}

/** 主 frame 判定：source.frame 缺席（旧形态 / 异常载荷 / 替身）或即
 *  source.page 的主 frame */
function isMainFrame(source: BindingSource | undefined): boolean {
  const frame = source?.frame;
  return frame === undefined || frame === source?.page?.mainFrame();
}

/** 已提交过文档的 frame 才有可求值的页面（PA 批 5 终审修复，2026-12-16）。
 *  真浏览器实测（Windows 版 chromium-1255）：对从未提交过任何文档的 frame
 *  （初始导航一直没完成，url() 是空串）调 evaluate 不自己返回——控制器探针
 *  报挂到 Playwright 的默认超时（30 秒），终审修复执行期 headed 复测 45 秒
 *  仍不落定；已提交过文档的 frame（about:blank 或真实页面）即使正在导航去
 *  一个永不应答的地址，url() 仍是旧文档的地址、evaluate 在旧文档里即时返回
 *  （2–5ms）——url() === "" 因此精确圈出会挂的 frame。没有文档的 frame 没有
 *  可拾取的内容、注入脚本也装不进去——拾取求值跳过它们。不加逐次求值的
 *  超时 */
function hasCommittedDocument(frame: Frame): boolean {
  return frame.url() !== "";
}

/** 帧上下文 enrich（PA 批 5）：带定位链且路径非空才落 frames 键——主
 *  frame（路径 [] 或求不出）与无链事件（navigate / dragend / seal）原样
 *  返回 */
function withFrames(
  event: RecorderEvent,
  frames: FramePath | undefined,
): RecorderEvent {
  if (!("chain" in event) || frames === undefined || frames.length === 0) {
    return event;
  }
  return { ...event, frames };
}

/** 子 frame → frame 路径（吞错）：求不出（嵌套过深 / 候选全不唯一）或
 *  求值中 frame 已分离而抛错 → undefined，调用方按主 frame 落步 */
function framesOf(frame: Frame | undefined): Promise<FramePath | undefined> {
  if (frame === undefined) return Promise.resolve(undefined);
  return framePathOf(frame).catch(() => undefined);
}

/** 载荷守卫：type 既不是十三事件态、也不是 pick → undefined（调用方
 *  丢弃）——fold 的分派表对未知 type 抛错，这种载荷入了流其后每次派发都
 *  再抛。只核 type、不核形状：「type 合法、形状畸形」的载荷不在守卫内
 *  （台账 P3-31） */
function bindingPayloadOf(raw: unknown): BindingPayload | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { type } = raw as { type?: unknown };
  if (typeof type !== "string" || !BINDING_TYPES.has(type)) return undefined;
  return raw as BindingPayload;
}

/** 全部 frame 的求值都拒绝 → 首个拒绝原因；有任一成功（或无 frame 可
 *  求值）→ undefined（部分拒绝不算失败——能拾取的 frame 照常进入拾取态） */
function allRejectedReason(
  results: PromiseSettledResult<void>[],
): unknown | undefined {
  const [first] = results;
  if (first === undefined || results.some((r) => r.status === "fulfilled")) {
    return undefined;
  }
  return first.status === "rejected" ? first.reason : undefined;
}

/** newContext 入参：storageStatePath / locale 有则透传（空串不落键），显式
 *  视口（CONTEXT_VIEWPORT 单源——录制/重放同视口） */
function contextOptions(o: RecorderStartOpts): BrowserContextOptions {
  return {
    ...(o.storageStatePath ? { storageState: o.storageStatePath } : {}),
    ...(o.locale ? { locale: o.locale } : {}),
    viewport: CONTEXT_VIEWPORT,
  };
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
