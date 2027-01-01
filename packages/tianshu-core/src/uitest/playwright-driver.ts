/**
 * uitest 批 Task 4（2026-11-26）：core Playwright driver——makePlaywrightDriver
 * 把 PlaywrightPageLike 适配为 UitestDriver（Task 2 执行核注入面），六 kind
 * 行为契约：
 * - goto：page.goto(url, { timeout })——timeout 为 runner 预算钳后透传值；
 * - act：resolveLocator 纳入 pollUntil 轮询窗（step.timeoutMs，缺省
 *   ACT_LOCATOR_TIMEOUT_MS——元素异步渲染未到是轮询正常中间态，窗尽
 *   才判定位链未命中）后按动作枚举映射——click/fill(value)/select(value)/
 *   press(value 当键名)/hover 直调 locator 方法（命中后仍走 Playwright
 *   actionable auto-wait，本层不另传 timeout）；scroll 走 page.mouse.wheel
 *   (0, value 数值化缺省 400)（像素量；locator 仍先经同一轮询窗解析，
 *   随动作一并校验定位链有效；带 frames 时还先 hover 它——见下文 PA 批
 *   4a 条）；PA 批 4a（2026-12-12）增 dblclick/rightclick
 *   （click({ button: "right" })）/check/uncheck 同名直调，与 drag——源
 *   与目标（step.to）在同一轮询窗、同一作用域内成对解析
 *   （resolveDragPair）后 source.dragTo(target)。窗尽文案两种：源（或
 *   frame 路径）未命中抛「定位链未命中」（与单目标动作同文案，
 *   resolveLocator 直抛），源命中而目标未命中抛「拖拽目标定位链未命中」；
 * - expect：十二 matcher（既有十个定位 / 页面 matcher + PA 批 4c 的 dialog /
 *   download 两个事件 matcher；screenshot 由 runner 视觉分支截流、
 *   AJ 批 4（2026-12-31 spec）的 ai 由 runner AI 断言分支截流——两截
 *   流守卫都在 expectStep 先抛，不进 driver expect）自实现
 *   轮询（POLL_INTERVAL_MS 节拍）重试至 step.timeoutMs（缺省
 *   STEP_TIMEOUT_MS），不依赖任何测试框架断言 API；只报正向匹配（not 反转
 *   在 runner 层），末轮 diff 保留实际 vs 预期；缺必需 args 键、count 的
 *   expected / dialog 的 text 空白串、事件 matcher 缺记录面、url 的 re:
 *   表达式非法属结构 / 配置 / 能力错误，快速抛错不进轮询（expectPrecheck）；
 * - extract：locators 定向 innerText（input 类元素 innerText 为空则回退
 *   inputValue），无 locators 按整页 body 取文，统一截断
 *   EXTRACT_TEXT_MAX_CHARS（结构化解析留消费方，本层返回纯文本）；
 *   PA 批 4a（2026-12-12）起定位解析与 act 同语义等待（纳入轮询窗，
 *   见下文 PA 批 4a 条）；
 * - wait：selector→轮询定位链至命中；url→轮询 page.url() 包含目标；
 *   timeout→直睡 ms；networkidle→转发 page.waitForLoadState（替身未
 *   实现显式抛错）；netMock→网络记录面条目轮询（globToRegExp 匹配
 *   urlPattern，status 已配对条目计次 ≥ times 放行——替身无记录面
 *   快速抛错指名，超时文案含 pattern 与需命中次数；runner 转该步
 *   failed）；
 * - screenshot：page.screenshot({ fullPage: true }) 返回 Buffer。
 * - viewportScreenshot（三期视觉比对，R24/R28）：page.screenshot 复用
 *   通道取视口图（fullPage: false）——尺寸确定性由宿主 context 显式
 *   viewport 保证，基线比对不吃 fullPage 存证图。
 * - locatorScreenshot/locatorRects（EN12 批 4）：元素级截图
 *   （resolveLocator 命中后 locator.screenshot，真身自带 scrollIntoView）
 *   与 mask 定位框（逐链 boundingBox 页面坐标；null 框=不可见/未挂载
 *   指名 throw）——两方法恒在，替身 locator 缺面（可选成员）调用即
 *   指名抛错（照 applyNetMocks 先例）；元素级截图的定位解析自 PA 批 4a
 *   （2026-12-12）起纳入轮询窗（见 PA 批 4a 条）。
 * - PA 批 2（2026-12-10）frame 作用域：act/expect/extract/wait(selector)
 *   四执行面与元素级截图、失败步补捕按步骤 frames（FramePath——外层 →
 *   内层每层一条定位链指向 iframe）经 resolveScope 逐层
 *   resolveLocator(scope, level).contentFrame() 进 frame，在作用域内
 *   解析定位链。解析分两路（见 resolveInScope / pollResolve 头注释）：
 *   expect 的定位类探测与 wait(selector) 走单次解析（多数经
 *   resolveInScope，count 探测直接 resolveScope + firstMatchedLocator），
 *   由各自的轮询每轮重新调用（iframe 晚渲染、被重建照常）；act（含
 *   drag）、extract、元素级截图与失败步补捕的轮询窗走 pollResolve，
 *   每轮重新解析作用域（后三处自 PA 批 4a 起）；frames 缺省/空数组 =
 *   page 本身、零定位调用，执行面与此前逐字节等值；expect 的 url/title
 *   与 wait 的非 selector 各态忽略 frames（照 locators 宽容先例）；
 * - PA2 frame 路径永久性错误（UitestFrameError——轮询不吞、立即上抛，
 *   runner 侧该步 failed 且不经 not 反转）：替身 locator 缺 contentFrame
 *   （驱动不支持）；某层命中多个元素（strict mode violation——实测
 *   FrameLocator 的 count() 不报 strict、静默取其一，须显式判唯一）；
 *   进入后首查 body 抛错（层元素不是 iframe）。层未命中仍是普通的
 *   「定位链未命中」（iframe 晚渲染属轮询中间态）。
 * - PA 批 4a（2026-12-12）定位轮询窗补齐与 frame 内滚动：extract 与
 *   元素级截图的定位解析由单次改为轮询窗（resolveWithWindow——窗长与
 *   口径见其头注释），此前 SPA 晚插入 iframe 后紧接的取值/截图立刻以
 *   「定位链未命中」失败；带 frames 的失败步补捕另用短窗
 *   CAPTURE_LOCATOR_TIMEOUT_MS（2 秒——补捕在失败之后才跑，窗短免得
 *   拖长每个失败步的收尾）；三处的 frame 路径永久性错误仍即时上抛。
 *   act scroll 带 frames 时先 hover 框内目标把指针移进 frame 再
 *   page.mouse.wheel（滚轮落在该 frame 内指针处的滚动容器）；不带
 *   frames 不 hover，调用形状与此前逐字一致。
 * - PA 批 4c（2026-12-15）对话框与下载：makePlaywrightDriver 装配时经
 *   attachPageEvents 挂常驻 dialog / download 监听并建 act 步的对话框策略
 *   闸（记录、处置、策略与探测都在 page-events，本文件只接线）——act 步
 *   的 dialog 自步开始生效、步末进入留驻窗（actWithDialog），goto 步一开始
 *   作废策略；expect 的 dialog / download 两个事件 matcher 读缓冲轮询；
 *   缺记录面与 dialog 的 args.text 空白串在进轮询前快速抛错（结构 /
 *   能力错误——pollUntil 把探测抛的异常按不通过计，抛在探测里到不了调用方）。
 * 单步限时由 runner 的 Promise.race 承担——本层不向 locator 动作另传
 * timeout（避免双重限时语义）。act（含 drag）/expect/wait(selector) 的
 * 轮询窗取 step.timeoutMs，轮询 deadline 与 race 同界先到先停；PA 批 4a
 * 补的三处窗（extract、元素级截图、带 frames 的补捕）窗长固定、不随
 * 步骤的 timeoutMs 收窄，与 runner 的同界定时器不再同界。三处里只有
 * 元素级截图会撞上：步骤 timeoutMs 短于 10 秒窗时 runner 的定时器先
 * 到，该步以「步骤超时」结算（race 不取消驱动调用，窗内的轮询照常
 * 走完）；extract 步没有 timeoutMs 字段——同界定时器撞不上它，但预算
 * 余量短于窗长且未命中时仍由 runner 的预算定时器先结算，detail 是
 * 「步骤超时（预算耗尽，剩余 Nms）」（4a 之前 extract 即时失败、撞不上
 * 这条路）；补捕在步骤结算之后才跑、不经 race。
 * PlaywrightPageLike/PlaywrightLocatorLike 为 playwright-core 类型裁剪的
 * 最小结构面：方法简写声明保留参数双变（真实 Page 的 getByRole(role:
 * AriaRole) 等收窄参数不影响结构可赋值，测试侧另有编译期见证）；测试
 * mock 与真实 Page 同位注入，不起真浏览器。
 */
import type { Locator } from "playwright-core";

import {
  STEP_TIMEOUT_MS,
  type FramePath,
  type LocatorChain,
  type UitestStep,
} from "./schema";
import { NETWORK_BUFFER_MAX } from "./runner";
import type { NetworkEntry, UitestDriver } from "./runner";
import { globToRegExp } from "./netmock";
import {
  attachPageEvents,
  eventFaceMissing,
  probeDialog,
  probeDownload,
  pushCapped,
} from "./page-events";
import type { DialogGate, PageEventReaders } from "./page-events";
import type { MaskRect } from "./visual";
import type { UitestUploadFile } from "./upload";

/** playwright Locator 裁剪的最小定位器面（driver 消费的方法集）。
 *  EN12 扩容（批 4）：交叉式追加可选 screenshot/boundingBox（真身
 *  Locator 有，结构化替身可缺省）——联合式写法上单侧独有成员消费处
 *  TS2339 编译红（Task 0 核查点 4），消费面 undefined 指名 throw
 *  （照 ariaSnapshot? 先例）。PA2（2026-12-10）：同法再追加可选
 *  contentFrame/ariaSnapshot——frame 路径逐层进入（resolveScope）与
 *  frame 内 aria 补捕的消费面，替身缺省时指名抛错。
 *  PA 批 4a（2026-12-12）：必须成员增 dblclick/check/uncheck/dragTo——
 *  act 新动作与拖拽（source.dragTo(target)）的消费面，替身 locator 须
 *  补齐（否则替身 page 过不了 PlaywrightPageLike 结构检查）。
 *  PA 批 4b（2026-12-14）：必须成员增 setInputFiles——act upload 的消费
 *  面，替身 locator 同须补齐 */
export type PlaywrightLocatorLike = Pick<
  Locator,
  | "count"
  | "click"
  | "fill"
  | "selectOption"
  | "press"
  | "hover"
  | "dblclick"
  | "check"
  | "uncheck"
  | "dragTo"
  | "setInputFiles"
  | "innerText"
  | "inputValue"
  | "getAttribute"
  | "isEnabled"
  | "isEditable"
  | "isChecked"
> &
  Partial<
    Pick<
      Locator,
      "screenshot" | "boundingBox" | "contentFrame" | "ariaSnapshot"
    >
  >;

/** playwright Page 裁剪的最小页面面（真实 Page / 结构化 mock 同位注入） */
export interface PlaywrightPageLike {
  locator(selector: string): PlaywrightLocatorLike;
  getByRole(role: string, options?: { name?: string }): PlaywrightLocatorLike;
  getByText(text: string): PlaywrightLocatorLike;
  getByLabel(label: string): PlaywrightLocatorLike;
  getByPlaceholder(text: string): PlaywrightLocatorLike;
  getByTestId(id: string): PlaywrightLocatorLike;
  url(): string;
  title(): Promise<string>;
  /**
   * EN4 networkidle 等待面（可选——真身 Playwright Page 有，结构化替身
   * 可不实现；未实现时 wait for=networkidle 步 failed 带明确文案）
   */
  waitForLoadState?(
    state: "networkidle",
    options?: { timeout?: number },
  ): Promise<void>;
  /**
   * EN9 网络事件面（可选——真身 Playwright Page 有，结构化替身可不
   * 实现）：attachNetworkRecording 挂 request/requestfinished/
   * requestfailed 三事件；PA 批 4c（2026-12-15）起 attachPageEvents 另挂
   * dialog / download 两事件（对话框 / 下载记录面的在场条件，装配细节在
   * page-events）；handler arg 真型各异（Request），消费侧 as
   * 结构断言（照 storageState 先例）。方法签名声明（非箭头属性）——
   * 真 Page.on 是逐事件字面量重载、无 string 全量重载，方法声明比较
   * 双变（strictFunctionTypes 豁免面）保真实 Page 结构可赋值
   */
  on?(event: string, handler: (arg: unknown) => void): void;
  /**
   * EN7 网络桩注册面（可选——真身 Playwright Page 有，结构化替身可不
   * 实现）：applyNetMocks 逐 mock 经 globToRegExp 转 RegExp 注册本面。
   * 方法签名声明（非箭头属性）同 on? 先例——方法声明比较双变保真实
   * Page 结构可赋值；返回收宽 Promise<unknown>——真 Page.route 返回
   * Promise&lt;Disposable&gt;（playwright-core 1.65 起），void 泛型参数位
   * 不接受 Disposable（双变只豁免参数不豁免返回值），本面不消费
   * disposable 故收宽保真身可赋值。
   * glob 方言注记（Task 1 备忘）：方言无 `?` 通配（与 Playwright 原生
   * glob 不同）；query 含字面 `/` 的 pattern 需用 `**` 才能越过路径段
   * 边界（单 `*` 是 `[^/]*` 不跨段）。
   */
  route?(
    pattern: RegExp | string,
    handler: (route: UitestRouteLike) => Promise<void>,
  ): Promise<unknown>;
  /**
   * EN11 aria 快照面（可选——真身 Playwright Page 有，结构化替身可不
   * 实现）：失败步 aria 补捕消费（makePlaywrightDriver 接线——截断
   * 16KB + 显式 timeout 5000ms）。方法签名声明（非箭头属性）同
   * on?/route? 先例——真 Page.ariaSnapshot options 形参结构更宽
   * （boxes/depth/mode/signal 等，types.d.ts:2101-2139），方法声明比
   * 较双变保真实 Page 结构可赋值；真身 options.timeout 缺省 0=无超时，
   * 接线侧显式限时（失败步补捕不得挂死）。
   */
  ariaSnapshot?(options?: { timeout?: number }): Promise<string>;
  goto(url: string, options?: { timeout?: number }): Promise<unknown>;
  screenshot(options?: { fullPage?: boolean }): Promise<Buffer>;
  mouse: { wheel(deltaX: number, deltaY: number): Promise<void> };
}

/** PA2（2026-12-10）：六种定位方法的作用域——page 本身，或逐层
 *  contentFrame() 进到的 frame。buildLocator / resolveLocator 的入参面
 *  （PlaywrightPageLike 结构上即满足；真实 FrameLocator 可赋值——该赋值
 *  关系发生在 resolveScope 内，由 core build 的 tsc 把关） */
export type PlaywrightScopeLike = Pick<
  PlaywrightPageLike,
  | "locator"
  | "getByRole"
  | "getByText"
  | "getByLabel"
  | "getByPlaceholder"
  | "getByTestId"
>;

/**
 * playwright Route 裁剪的最小路由面（applyNetMocks handler 消费集，
 * 测试替身结构参照本类型）：fulfill 选项无 encoding 键
 * （playwright-core 1.65.1 实测）——响应体仅 body: string | Buffer 一条
 * 通道，netMock bodyBase64 在 applyNetMocks 消费端解码为 Buffer 直传；
 * abort 码取 Playwright 语义名（裁定 1：connectionrefused/
 * connectionreset 同名直映、timeout→timedout、notfound→fulfill 404）。
 */
export interface UitestRouteLike {
  request(): { method(): string; url(): string };
  fulfill(options: {
    status?: number;
    headers?: Record<string, string>;
    contentType?: string;
    body?: string | Buffer;
  }): Promise<void>;
  abort(errorCode?: string): Promise<void>;
  fallback(): Promise<void>;
}

/** expect/wait 轮询节拍（ms） */
const POLL_INTERVAL_MS = 100;
/** extract 文本截断上限（8KB 字符） */
export const EXTRACT_TEXT_MAX_CHARS = 8 * 1024;
/** diff 用实际值预览长度（长文本截断保可读） */
const DIFF_PREVIEW_CHARS = 200;
/**
 * act 定位解析轮询窗缺省（ms）——元素异步渲染未到是轮询正常中间态：
 * act 定位解析与 expect 同语义等待，窗尽才判定位链未命中（h6 案例
 * 2026-12-07 组织列表 AJAX 加载竞态——goto 后页面刚导航、列表还在
 * 加载，即时判定把 Playwright 原生 auto-wait 短路成「定位链未命中」
 * 误报）。PA 批 4a（2026-12-12）：extract 与元素级截图的定位解析
 * 复用本窗（resolveWithWindow）。
 */
export const ACT_LOCATOR_TIMEOUT_MS = 10_000;
/**
 * 失败步 aria 补捕的定位轮询窗（ms，PA 批 4a 2026-12-12）——带 frames
 * 的补捕等 frame 出现的窗：SPA 晚插入 iframe 后紧接的失败步，单次解析
 * 会立刻以「定位链未命中」丢掉快照。不沿用 ACT_LOCATOR_TIMEOUT_MS 的
 * 10 秒：补捕在该步已经失败之后才跑、只为自愈上下文取证，runner 同步
 * 等它返回——窗越长每个失败步的收尾越慢，故取短窗（2 秒，与会话工具
 * 定向快照等目标的轮询窗同值）。frame 路径的永久性错误
 * （UitestFrameError）不消耗窗，仍即时上抛。
 */
export const CAPTURE_LOCATOR_TIMEOUT_MS = 2_000;

type ActStep = Extract<UitestStep, { kind: "act" }>;
type ExtractStep = Extract<UitestStep, { kind: "extract" }>;
type ExpectStep = Extract<UitestStep, { kind: "expect" }>;
type WaitStep = Extract<UitestStep, { kind: "wait" }>;

/** expect 单轮探测结果（正向匹配；diff 人类可读实际 vs 预期） */
type CheckResult = { passed: boolean; diff: string };

/** 通过态工厂（每次新对象，避免共享可变引用） */
function ok(): CheckResult {
  return { passed: true, diff: "" };
}

/** 未知异常转可读文案 */
function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** PA2：frame 路径的永久性错误（驱动不支持/层命中不唯一/层不可进入）——
 *  不是「元素还没渲染」的轮询中间态：轮询不得吞、立即上抛。runner 侧驱动
 *  抛错即该步 failed，且不经 not 反转（防假绿） */
class UitestFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UitestFrameError";
  }
}

/** 轮询吞掉的异常里唯一不吞的一类：frame 路径永久性错误（PA2） */
function rethrowFrameError(cause: unknown): false {
  if (cause instanceof UitestFrameError) throw cause;
  return false;
}

/**
 * timeoutMs 内反复探测，任一轮通过即 true；探测自身异常按不通过计
 * （结构配置错误应在进入前校验，不靠这里吞）。deadline 前最后一次休眠
 * 收窄到剩余时长，不越界。
 * PA2：frame 路径永久性错误（UitestFrameError）是唯一不被吞的例外——
 * 原样上抛（rethrowFrameError）。「不吞」的责任分散在本函数与 pollResolve /
 * withLocator / probeVisible / probeCount / waitForSelector 各自的 catch
 * 共 6 处：其中 withLocator / probeVisible / probeCount 是把异常转成结果
 * （passed:false）的壳，漏一处
 * 该异常就会在轮询窗尽后变成「未通过」，再被 runner 的 not 反转成通过
 * （假绿）——playwright-driver.test「frame 作用域」对八个定向 matcher 逐个
 * 钉了拒绝。
 */
async function pollUntil(
  timeoutMs: number,
  probe: () => Promise<boolean>,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await probe().catch(rethrowFrameError)) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await sleep(Math.min(POLL_INTERVAL_MS, remaining));
  }
}

/**
 * 定位解析轮询窗（PA 批 4a，自 actStep 抽出）：timeoutMs 内每轮重新解析
 * 作用域（iframe 晚渲染、被重建照常）再跑 resolve；本轮抛错按未命中计
 * 继续轮询，frame 路径永久性错误（UitestFrameError）立即上抛；resolve
 * 返回 undefined = 本轮未命中，同样继续轮询。窗尽返回 undefined——失败
 * 文案由调用方给（单目标「定位链未命中」）。
 */
async function pollResolve<T>(
  page: PlaywrightPageLike,
  frames: FramePath | undefined,
  timeoutMs: number,
  resolve: (scope: PlaywrightScopeLike) => Promise<T>,
): Promise<T | undefined> {
  let hit: T | undefined;
  const met = await pollUntil(timeoutMs, async () => {
    try {
      hit = await resolve(await resolveScope(page, frames));
      return hit !== undefined;
    } catch (cause) {
      return rethrowFrameError(cause);
    }
  });
  return met ? hit : undefined;
}

/** 单 hint → locator 构造（六 by 判别映射，role 无 name 时 options 传 undefined） */
function buildLocator(
  page: PlaywrightScopeLike,
  hint: LocatorChain[number],
): PlaywrightLocatorLike {
  switch (hint.by) {
    case "role":
      return page.getByRole(
        hint.role,
        hint.name === undefined ? undefined : { name: hint.name },
      );
    case "text":
      return page.getByText(hint.text);
    case "label":
      return page.getByLabel(hint.label);
    case "placeholder":
      return page.getByPlaceholder(hint.text);
    case "testId":
      return page.getByTestId(hint.id);
    case "css":
      return page.locator(hint.selector);
  }
}

/**
 * 链内按序构造 locator，第一个 count()>0 者胜出（链回退）；全不命中
 * 返回 undefined——count 断言据此把「元素不存在」报成实际数 0。
 * PA 批 3：导出供会话工具的定向解析区分『未命中』（返回 `undefined`）
 * 与『抛错』。
 */
export async function firstMatchedLocator(
  scope: PlaywrightScopeLike,
  chain: LocatorChain,
) {
  for (const hint of chain) {
    const locator = buildLocator(scope, hint);
    if ((await locator.count()) > 0) return locator;
  }
  return undefined;
}

/**
 * 定位链解析：链内按序构造 locator，第一个 count()>0 者胜出（链回退）；
 * 全不命中（含空链）throw Error("定位链未命中")——可选 locators 的调用
 * 方先经 chainOrBody 兜底，直达此处的空链属调用方误配。
 * PA2：scope 可为 frame，调用方先 resolveScope。
 */
export async function resolveLocator(
  page: PlaywrightScopeLike,
  chain: LocatorChain,
): Promise<PlaywrightLocatorLike> {
  const locator = await firstMatchedLocator(page, chain);
  if (locator === undefined) throw new Error("定位链未命中");
  return locator;
}

const BODY_CHAIN: LocatorChain = [{ by: "css", selector: "body" }];

/** 可选 locators 兜底：缺省/空链按整页 body（extract/expect/wait 同语义） */
function chainOrBody(locators: LocatorChain | undefined): LocatorChain {
  return locators !== undefined && locators.length > 0 ? locators : BODY_CHAIN;
}

/** frames 非空（PA 批 4a）：frames 缺省/空数组 = 主 frame（与 resolveScope
 *  的归一一致）——scrollStep（带 frames 才先 hover）与 captureAria（带
 *  frames 才进 frame 取快照）共用 */
function hasFrames(frames: FramePath | undefined): boolean {
  return frames !== undefined && frames.length > 0;
}

function frameLevelLabel(level: number): string {
  return `frame 路径第 ${level + 1} 层`;
}

/** 进入 frame：进入后首查 body——层元素不是 iframe 时 Playwright 在此抛
 *  「<iframe> was expected」（永久性错误，不进轮询） */
async function enterFrame(
  frame: PlaywrightScopeLike,
  level: number,
): Promise<PlaywrightScopeLike> {
  try {
    await frame.locator("body").count();
  } catch (cause) {
    throw new UitestFrameError(
      `${frameLevelLabel(level)}无法进入（须指向 iframe 元素）——${describeCause(cause)}`,
    );
  }
  return frame;
}

/**
 * PA2 frame 作用域解析（spec §4）：frames 缺省/空 → page 本身（零调用，与
 * 此前逐字节等值）；否则逐层 resolveLocator(scope, level).contentFrame()。
 * 三类永久性错误（UitestFrameError，立即上抛）：替身 locator 缺
 * contentFrame；层命中多个元素（实测 FrameLocator 的 count() 不报 strict、
 * 静默取其一，只看 count 的「可见/等待出现」会被放行——须显式判唯一）；
 * 进入后首查 body 抛错（层元素不是 iframe）。层未命中是普通的「定位链
 * 未命中」（iframe 晚渲染属轮询中间态）。
 */
export async function resolveScope(
  page: PlaywrightPageLike,
  frames?: FramePath,
): Promise<PlaywrightScopeLike> {
  let scope: PlaywrightScopeLike = page;
  const levels = frames ?? [];
  for (const [i, level] of levels.entries()) {
    const locator = await resolveLocator(scope, level);
    if (locator.contentFrame === undefined) {
      throw new UitestFrameError(
        "当前驱动不支持 frame 定位（需真实 Playwright 页面）",
      );
    }
    const hits = await locator.count();
    if (hits > 1) {
      throw new UitestFrameError(
        `${frameLevelLabel(i)}命中 ${hits} 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）`,
      );
    }
    scope = await enterFrame(locator.contentFrame(), i);
  }
  return scope;
}

/** 步骤作用域内解析定位链（PA2）：单次解析，供 expect 的定位类探测
 *  （withLocator / probeVisible）与 wait(selector) 的轮询每轮调用——
 *  iframe 晚渲染、被重建靠调用方再调一轮。act / drag / extract / 元素级
 *  截图 / 失败步补捕的轮询窗走 pollResolve，不经过本函数 */
async function resolveInScope(
  page: PlaywrightPageLike,
  frames: FramePath | undefined,
  chain: LocatorChain,
) {
  return resolveLocator(await resolveScope(page, frames), chain);
}

/** 定位链解析纳入轮询窗（PA 批 4a）：pollResolve + resolveLocator——
 *  元素/iframe 晚渲染是轮询中间态，窗尽才抛「定位链未命中」（与
 *  resolveLocator 直抛逐字一致——既有测试/错误分类依赖）；窗内 resolve
 *  自身抛错按本轮未命中计（frame 路径永久性错误 UitestFrameError 除外，
 *  立即上抛）。窗长由调用方给：act 取 step.timeoutMs（缺省
 *  ACT_LOCATOR_TIMEOUT_MS）；extract 与元素级截图固定取
 *  ACT_LOCATOR_TIMEOUT_MS——与 act 的缺省窗同一扇，这两个调用面没有可
 *  按步调的 timeoutMs（extract 步 schema 无此字段，元素级截图只有定位链
 *  与 frames 两参）；带 frames 的失败步补捕取 CAPTURE_LOCATOR_TIMEOUT_MS */
async function resolveWithWindow(
  page: PlaywrightPageLike,
  frames: FramePath | undefined,
  chain: LocatorChain,
  timeoutMs: number,
): Promise<PlaywrightLocatorLike> {
  const locator = await pollResolve(page, frames, timeoutMs, (scope) =>
    resolveLocator(scope, chain),
  );
  if (locator === undefined) throw new Error("定位链未命中");
  return locator;
}

/** diff 用实际值预览（长文本截 DIFF_PREVIEW_CHARS 字符） */
function preview(text: string): string {
  return text.length > DIFF_PREVIEW_CHARS
    ? `${text.slice(0, DIFF_PREVIEW_CHARS)}…`
    : text;
}

/** 单目标 act 步（PA 批 4a）：drag 之外的动作——目标定位链 to 不在其中
 *  （to 只属于 drag），消费面据此免判 to */
type SingleTargetStep = Omit<ActStep, "action" | "to"> & {
  action: Exclude<ActStep["action"], "drag">;
};

/** 拖拽对（PA 批 4a）：源与目标在同一轮的同一个作用域内解析 */
type DragPair = {
  source: PlaywrightLocatorLike;
  target: PlaywrightLocatorLike;
};

/** 拖拽对解析单轮：同一轮的同一个作用域内先解析源、再解析目标。源未命中
 *  抛「定位链未命中」（轮询按本轮未命中计）；源命中而目标未命中返回
 *  undefined（同样继续轮询） */
async function attemptDragPair(
  scope: PlaywrightScopeLike,
  step: ActStep,
): Promise<DragPair | undefined> {
  const source = await resolveLocator(scope, step.locators);
  const target = await firstMatchedLocator(scope, step.to ?? []);
  return target === undefined ? undefined : { source, target };
}

/** 拖拽对解析（PA 批 4a）：源与目标在同一个轮询窗（step.timeoutMs，缺省
 *  ACT_LOCATOR_TIMEOUT_MS）内成对解析——每轮重新解析作用域（iframe 被重建、
 *  目标稍后才渲染都照常）；frame 路径的永久性错误立即上抛 */
async function resolveDragPair(
  page: PlaywrightPageLike,
  step: ActStep,
): Promise<DragPair> {
  const hit = await pollResolve(
    page,
    step.frames,
    step.timeoutMs ?? ACT_LOCATOR_TIMEOUT_MS,
    (scope) => attemptDragPair(scope, step),
  );
  if (hit === undefined) return rejectDragMiss(page, step);
  return hit;
}

/** 拖拽窗尽的拒绝（PA 批 4a）：窗尽后再探一轮区分——源（或 frame 路径）
 *  未命中是「定位链未命中」（与单目标动作同文案，resolveLocator 直抛），
 *  源命中而目标未命中是「拖拽目标定位链未命中」 */
async function rejectDragMiss(
  page: PlaywrightPageLike,
  step: ActStep,
): Promise<never> {
  const scope = await resolveScope(page, step.frames);
  await resolveLocator(scope, step.locators);
  throw new Error("拖拽目标定位链未命中");
}

/**
 * act 动作枚举映射（定位先行）：定位解析经 resolveWithWindow 纳入
 * pollUntil 轮询窗——窗长 step.timeoutMs（缺省 ACT_LOCATOR_TIMEOUT_MS），
 * 元素异步渲染未到按本轮未命中计继续轮询，窗尽才判「定位链未命中」
 * （文案与 resolveLocator 直抛逐字一致——既有测试/错误分类依赖）。窗内
 * 命中后 click/fill 等动作仍走 Playwright actionable auto-wait（本层不向
 * locator 动作另传 timeout，避免双重限时语义）；scroll 分支同经轮询窗
 * （统一语义：动作前定位链必须有效；带 frames 时命中后先 hover 再滚轮，
 * 见 scrollStep）。drag 不走单目标解析：源与目标经 resolveDragPair 在
 * 同一轮询窗、同一作用域内成对解析后 source.dragTo(target)。窗尽文案
 * 两种：源（或 frame 路径）未命中抛「定位链未命中」（与单目标动作同
 * 文案），源命中而目标未命中抛「拖拽目标定位链未命中」
 * （rejectDragMiss）。
 */
async function actStep(page: PlaywrightPageLike, step: ActStep): Promise<void> {
  if (step.action === "drag") {
    const { source, target } = await resolveDragPair(page, step);
    // dragTo 真身形参是 Locator 类而非最小面——目标与源同出作用域的构造
    // 方法，真页面下即真 Locator，此处按结构断言收窄（替身下是 mock）
    await source.dragTo(target as Locator);
    return;
  }
  // drag 已提前返回——action 在此已收窄；展开只换类型（运行期 to 照拷，
  // 单目标面不读它）
  const single: SingleTargetStep = { ...step, action: step.action };
  const locator = await resolveWithWindow(
    page,
    single.frames,
    single.locators,
    single.timeoutMs ?? ACT_LOCATOR_TIMEOUT_MS,
  );
  await runActAction(page, locator, single);
}

/** act 的对话框策略（PA 批 4c）：自本步开始生效，步末进入留驻窗——同步弹出
 *  的框在动作返回前已处置完（实测），留驻窗接住点击之后才异步弹出的那一种 */
async function actWithDialog(
  page: PlaywrightPageLike,
  step: ActStep,
  gate: DialogGate,
): Promise<void> {
  const token = gate.arm(step.dialog);
  try {
    await actStep(page, step);
  } finally {
    gate.release(token);
  }
}

/** 单目标动作分发（PA 批 4a）：scroll → scrollStep；fill/select/press →
 *  valuedAction；upload → uploadStep（PA 批 4b：files 解码后
 *  setInputFiles，空列表/空内容快速失败）；其余六个
 *  （click/rightclick/dblclick/check/uncheck/hover）→ plainAction */
async function runActAction(
  page: PlaywrightPageLike,
  locator: PlaywrightLocatorLike,
  step: SingleTargetStep,
): Promise<void> {
  switch (step.action) {
    case "scroll":
      return scrollStep(page, locator, step);
    case "fill":
    case "select":
    case "press":
      return valuedAction(locator, step.action, step.value ?? "");
    case "upload":
      return uploadStep(locator, step.files ?? []);
    default:
      return plainAction(locator, step.action);
  }
}

/** act scroll（PA 批 4a 进 frame）：带 frames（非空）时先 hover 框内目标把
 *  指针移进该 frame，滚轮落在 frame 内指针处的滚动容器；不带 frames 不
 *  hover——滚轮落在指针原先所在的文档，调用形状与此前逐字一致 */
async function scrollStep(
  page: PlaywrightPageLike,
  locator: PlaywrightLocatorLike,
  step: SingleTargetStep,
): Promise<void> {
  if (hasFrames(step.frames)) {
    await locator.hover();
  }
  // value 为滚动像素量：缺省/空串 400，非数值兜底 400（wheel NaN 无效）
  const dyRaw = Number(step.value || 400);
  await page.mouse.wheel(0, Number.isFinite(dyRaw) ? dyRaw : 400);
}

/** 带值三动作：fill/press 同名方法直传 value；select 走 selectOption
 *  （返回已选值数组，动作侧不消费） */
async function valuedAction(
  locator: PlaywrightLocatorLike,
  action: "fill" | "select" | "press",
  value: string,
): Promise<void> {
  if (action === "select") {
    await locator.selectOption(value);
    return;
  }
  await locator[action](value);
}

/** 无参动作：rightclick 走 click({ button: "right" })，其余同名方法无参
 *  直调（click/hover 调用形状不变） */
async function plainAction(
  locator: PlaywrightLocatorLike,
  action: "click" | "rightclick" | "dblclick" | "check" | "uncheck" | "hover",
): Promise<void> {
  if (action === "rightclick") {
    await locator.click({ button: "right" });
    return;
  }
  await locator[action]();
}

/** 单个文件 → setInputFiles 的 payload：base64 在消费端解码（netMock
 *  bodyBase64 同款）；不给 mimeType 时不带该键——浏览器按扩展名推断 */
function uploadPayload(file: UitestUploadFile): {
  name: string;
  mimeType?: string;
  buffer: Buffer;
} {
  return {
    name: file.name,
    ...(file.mimeType !== undefined ? { mimeType: file.mimeType } : {}),
    buffer: Buffer.from(
      file.content,
      file.contentBase64 === true ? "base64" : "utf8",
    ),
  };
}

/** act upload（PA 批 4b）：没有文件抛「upload 步没有文件」；某个文件内容
 *  为空（录制占位没补）指名第几个与文件名——都在触达页面前快速失败，
 *  不上传 0 字节文件冒充成功 */
async function uploadStep(
  locator: PlaywrightLocatorLike,
  files: UitestUploadFile[],
): Promise<void> {
  const empty = files.findIndex((file) => file.content.length === 0);
  if (files.length === 0 || empty !== -1) {
    throw new Error(
      empty === -1
        ? "upload 步没有文件"
        : `upload 的第 ${empty + 1} 个上传文件「${files[empty]?.name}」内容为空——录制来的上传步须先在编辑器里补上内容`,
    );
  }
  // playwright-core 的 FilePayload 类型把 mimeType 记为必填；运行期缺省即由
  // 浏览器按扩展名推断（PA 批 4b 实测）——照 dragTo 先例按结构断言放行
  await locator.setInputFiles(
    files.map(uploadPayload) as Parameters<Locator["setInputFiles"]>[0],
  );
}

/**
 * 定位失败的探测结果：diff 带原因。frame 路径永久性错误不转结果、原样
 * 上抛（withLocator / probeCount 的解析段共用）。
 */
function locateFailed(cause: unknown): CheckResult {
  rethrowFrameError(cause);
  return { passed: false, diff: `定位失败：${describeCause(cause)}` };
}

/**
 * 定位类探测公共壳：resolveLocator / 元素读取异常均按本轮不通过计
 * （元素未出现/未就绪是轮询的正常中间态），diff 带原因。PA2：在步骤
 * 作用域内解析（step.frames），frame 路径永久性错误除外——原样上抛。
 */
async function withLocator(
  page: PlaywrightPageLike,
  step: ExpectStep,
  read: (locator: PlaywrightLocatorLike) => Promise<CheckResult>,
): Promise<CheckResult> {
  let locator: PlaywrightLocatorLike;
  try {
    locator = await resolveInScope(
      page,
      step.frames,
      chainOrBody(step.locators),
    );
  } catch (cause) {
    return locateFailed(cause);
  }
  try {
    return await read(locator);
  } catch (cause) {
    return { passed: false, diff: `读取失败：${describeCause(cause)}` };
  }
}

/** text：定向 innerText 子串包含 */
async function probeText(
  page: PlaywrightPageLike,
  step: ExpectStep,
): Promise<CheckResult> {
  const expected = String(step.args.text);
  return withLocator(page, step, async (locator) => {
    const actual = await locator.innerText();
    return actual.includes(expected)
      ? ok()
      : {
          passed: false,
          diff: `期望文本包含「${expected}」，实际「${preview(actual)}」`,
        };
  });
}

/**
 * visible：定位链可解析即可见——resolveLocator 的胜出判据本就是候选
 * count()>0，元素缺失（count=0）时链不命中，正是「不可见」的实际态
 * （不套 withLocator：那会把本应报告的 count=0 吞成定位失败）。PA2：
 * 在步骤作用域内解析（step.frames），frame 路径永久性错误原样上抛。
 */
async function probeVisible(
  page: PlaywrightPageLike,
  step: ExpectStep,
): Promise<CheckResult> {
  try {
    await resolveInScope(page, step.frames, chainOrBody(step.locators));
    return ok();
  } catch (cause) {
    rethrowFrameError(cause);
    return {
      passed: false,
      diff: `期望元素可见，实际定位未命中（${describeCause(cause)}）`,
    };
  }
}

/**
 * url 的 re: 表达式编译：非法返回 undefined（两处消费同源——precheckUrlRegex
 * 进轮询前快速抛错、probeUrl 轮询内防御兜底，避免重复 try/catch）。
 */
function tryCompileUrlRegex(source: string): RegExp | undefined {
  try {
    return new RegExp(source);
  } catch {
    return undefined;
  }
}

/**
 * url：page.url() 包含 args.contains（不触达 locator）；值以 re: 开头转
 * RegExp test（正则预编译在 precheckUrlRegex——非法属结构错误不进轮询，
 * 此处 try/catch 为防御兜底）。
 */
function probeUrl(page: PlaywrightPageLike, step: ExpectStep): CheckResult {
  const raw = String(step.args.contains);
  if (raw.startsWith("re:")) {
    const re = tryCompileUrlRegex(raw.slice(3));
    if (re === undefined) {
      return { passed: false, diff: `re: 表达式非法：${raw.slice(3)}` };
    }
    const actual = page.url();
    return re.test(actual)
      ? ok()
      : {
          passed: false,
          diff: `url 期望匹配 /${raw.slice(3)}/，实际「${actual}」`,
        };
  }
  const actual = page.url();
  return actual.includes(raw)
    ? ok()
    : {
        passed: false,
        diff: `期望 url 包含「${raw}」，实际「${actual}」`,
      };
}

/** value：inputValue() 与 args.value 相等 */
async function probeValue(
  page: PlaywrightPageLike,
  step: ExpectStep,
): Promise<CheckResult> {
  const expected = String(step.args.value);
  return withLocator(page, step, async (locator) => {
    const actual = await locator.inputValue();
    return actual === expected
      ? ok()
      : {
          passed: false,
          diff: `期望输入值「${expected}」，实际「${preview(actual)}」`,
        };
  });
}

/**
 * count：实际数与 Number(args.expected) 等值。不套 withLocator——那会把
 * 「元素不存在」吞成「定位失败」，expected=0 的断言就永远过不了（P2-7
 * 存量缺陷，2026-12-11 修）：定位链全不命中时实际数记 0，首轮即可判定。
 * 链回退语义不变（首个命中的 hint 计数）。frame 路径层未命中不算框内
 * 0 个——仍按定位失败计（iframe 晚渲染照常轮询），frame 永久性错误上抛。
 * 命中后的第二次 count() 抛错时 diff 前缀是「定位失败」而非 withLocator
 * 读取段的「读取失败」（两个前缀都不含失败聚类词表词，归类只取决于原因
 * 后缀；无消费方依赖前缀）。
 */
async function probeCount(
  page: PlaywrightPageLike,
  step: ExpectStep,
): Promise<CheckResult> {
  const expected = Number(step.args.expected);
  try {
    const scope = await resolveScope(page, step.frames);
    const matched = await firstMatchedLocator(
      scope,
      chainOrBody(step.locators),
    );
    const actual = matched === undefined ? 0 : await matched.count();
    return actual === expected
      ? ok()
      : { passed: false, diff: `期望匹配 ${expected} 个，实际 ${actual} 个` };
  } catch (cause) {
    return locateFailed(cause);
  }
}

/**
 * 非 screenshot 的 matcher → 单轮探测（args 必需键已由 expectStep 前置校验）。
 * Exclude screenshot：视觉 matcher 由 runner 视觉分支截流（R24/R42），
 * driver expect 只见其余 matcher 的探测——五定向 + EN4 五属性态
 * （2026-12-07）各有真探测；PA 批 4c（2026-12-15）的 dialog / download
 * 两臂读页面事件缓冲（第三参 readers——page-events 的两个读取面，不触达
 * page）。第三参对既有十个探测是多出来的尾参，两参函数照样可赋值。
 */
type DirectedMatcher = Exclude<ExpectStep["matcher"], "screenshot">;
const EXPECT_PROBES: Record<
  DirectedMatcher,
  (
    page: PlaywrightPageLike,
    step: ExpectStep,
    readers: PageEventReaders,
  ) => CheckResult | Promise<CheckResult>
> = {
  text: probeText,
  visible: probeVisible,
  url: probeUrl,
  value: probeValue,
  count: probeCount,
  attr: async (page, step) => {
    const name = String(step.args.name);
    const expected =
      step.args.value !== undefined ? String(step.args.value) : undefined;
    return withLocator(page, step, async (locator) => {
      const actual = await locator.getAttribute(name);
      if (expected === undefined) {
        return actual !== null
          ? ok()
          : { passed: false, diff: `属性「${name}」不存在` };
      }
      return actual === expected
        ? ok()
        : {
            passed: false,
            diff: `属性「${name}」期望「${expected}」，实际「${actual}」`,
          };
    });
  },
  title: async (page, step) => {
    const expected = String(step.args.text);
    const actual = await page.title();
    return actual.includes(expected)
      ? ok()
      : {
          passed: false,
          diff: `title 期望含「${expected}」，实际「${actual}」`,
        };
  },
  enabled: async (page, step) =>
    withLocator(page, step, async (locator) =>
      (await locator.isEnabled())
        ? ok()
        : { passed: false, diff: "期望元素可用，实际禁用" },
    ),
  editable: async (page, step) =>
    withLocator(page, step, async (locator) =>
      (await locator.isEditable())
        ? ok()
        : { passed: false, diff: "期望元素可编辑，实际只读" },
    ),
  checked: async (page, step) =>
    withLocator(page, step, async (locator) =>
      (await locator.isChecked())
        ? ok()
        : { passed: false, diff: "期望元素已勾选，实际未选" },
    ),
  // PA 批 4c：读缓冲的单轮探测（缓冲是运行期范围的、不看步序；匹配语义与
  // 未命中文案在 page-events）——记录面在场才走得到这里（缺面预检在先）
  dialog: (_page, step, readers) =>
    probeDialog(readers.dialogs?.() ?? [], step),
  download: (_page, step, readers) =>
    probeDownload(readers.downloads?.() ?? [], step),
  // AJ 批 4（2026-12-31 spec，2027-01-01 战线收官）：AI 断言 matcher——
  // 无定位无探测（判定语义在 runner 截流的 judge 端口，runAiExpect——
  // Record 穷举要求本键）；直达本表属上游误配，快速抛错不进轮询
  // （防御占位：expectStep 的截流守卫先抛，运行期不可达）
  ai: () => {
    throw new Error(
      "ai matcher 应由 runner AI 断言分支处理，不进 driver expect",
    );
  },
};

/**
 * matcher → 必需 args 键（visible/enabled/editable/checked/download 无参；
 * attr 的 value 可选——缺省只验属性存在性，download 的 name 可选——缺省
 * 任意（建议文件名的 glob）；缺键属结构配置错误）
 */
const REQUIRED_ARG_KEY: Record<DirectedMatcher, string | undefined> = {
  text: "text",
  visible: undefined,
  url: "contains",
  value: "value",
  count: "expected",
  attr: "name",
  title: "text",
  enabled: undefined,
  editable: undefined,
  checked: undefined,
  dialog: "text",
  download: undefined,
  // AJ 批 4（2026-12-31 spec）：ai 无必需键（matcher=ai 由 runner 截流
  // ——防御占位，运行期不可达；必需 args.prompt 的守在 runner 的
  // runAiExpect——三处守的驱动侧）
  ai: undefined,
};

/** 缺必需 args 键属结构配置错误——快速抛错不进轮询（expectPrecheck 首条） */
function precheckArgKey(step: ExpectStep, matcher: DirectedMatcher): void {
  const argKey = REQUIRED_ARG_KEY[matcher];
  if (argKey !== undefined && step.args[argKey] === undefined) {
    throw new Error(
      `断言缺少参数：matcher ${step.matcher} 需要 args.${argKey}`,
    );
  }
}

/**
 * url matcher 的 re: 正则前置预编译：非法属结构配置错误，快速抛错不进轮询
 * （轮询内恒 false 会烧满 timeoutMs——与缺 args 键同层）。
 */
function precheckUrlRegex(step: ExpectStep): void {
  const raw = String(step.args.contains);
  if (raw.startsWith("re:") && tryCompileUrlRegex(raw.slice(3)) === undefined) {
    throw new Error(`re: 表达式非法：${raw.slice(3)}`);
  }
}

/**
 * expect 进轮询前的预检（PA 批 4c 收拢成函数）——结构 / 配置 / 能力错误
 * 快速抛错不进轮询：pollUntil 把探测函数抛的异常按不通过计，抛在探测里
 * 到不了调用方，只会烧满轮询窗后以 failed 收场。五条按序：
 * - 缺必需 args 键（precheckArgKey）；
 * - count 的 expected 空白串：Number("") 是 0，放行会在元素不存在时假绿
 *   ——数据驱动用例的空单元格经 ${n} 插值即此形态；
 * - dialog / download 两个事件 matcher 缺记录面：能力错误（eventFaceMissing
 *   ——页面的读取面在场即放行）；
 * - dialog 的 args.text 空白串：空串让「消息包含」恒真，同属数据驱动的
 *   空单元格形态（裁定 18）；
 * - url 的 re: 表达式非法（precheckUrlRegex）。
 */
function expectPrecheck(
  step: ExpectStep,
  matcher: DirectedMatcher,
  readers: PageEventReaders,
): void {
  precheckArgKey(step, matcher);
  if (matcher === "count" && String(step.args.expected).trim() === "") {
    throw new Error("断言参数非法：matcher count 的 args.expected 不能为空");
  }
  const missingFace = eventFaceMissing(matcher, readers);
  if (missingFace !== null) throw new Error(missingFace);
  if (matcher === "dialog" && String(step.args.text).trim() === "") {
    throw new Error("断言参数非法：matcher dialog 的 args.text 不能为空");
  }
  if (matcher === "url") precheckUrlRegex(step);
}

/**
 * expect 轮询重试：结构校验先行（expectPrecheck——缺 args 键 / 空白串 /
 * 缺记录面 / re: 非法快速抛错，不进轮询），随后 POLL_INTERVAL_MS 节拍重试
 * 至 step.timeoutMs（缺省 STEP_TIMEOUT_MS）；末轮 diff 保留（not 反转在
 * runner 层，diff 恒描述正向匹配）。readers 是 page-events 的两个读取面
 * （PA 批 4c）——两个事件 matcher 的探测读它。
 */
async function expectStep(
  page: PlaywrightPageLike,
  step: ExpectStep,
  readers: PageEventReaders,
): Promise<CheckResult> {
  // 防御 + 收窄：screenshot matcher 由 runner 视觉分支截流（R24/R42），
  // 直达此处属上游误配——快速抛错不进轮询
  if (step.matcher === "screenshot") {
    throw new Error(
      "screenshot matcher 应由 runner 视觉分支处理，不进 driver expect",
    );
  }
  // AJ 批 4（2026-12-31 spec，2027-01-01 战线收官）：ai matcher 同款截流
  // 守卫——runner 的 runAiExpect 截流（judge 端口注入判定），直达此处
  // 属上游误配——快速抛错不进轮询（pollUntil 会把探测抛的异常按不通过
  // 计，烧满轮询窗后才以 failed 收场）
  if (step.matcher === "ai") {
    throw new Error(
      "ai matcher 应由 runner AI 断言分支处理，不进 driver expect",
    );
  }
  // 截流守卫后收窄为非 screenshot 的 matcher（闭包内窄化失效，取局部快照）
  const matcher: DirectedMatcher = step.matcher;
  expectPrecheck(step, matcher, readers);
  let lastDiff = "断言失败（未取到检查结果）";
  const met = await pollUntil(step.timeoutMs ?? STEP_TIMEOUT_MS, async () => {
    const result = await EXPECT_PROBES[matcher](page, step, readers);
    lastDiff = result.diff;
    return result.passed;
  });
  return met ? ok() : { passed: false, diff: lastDiff };
}

function truncateText(text: string): string {
  return text.length > EXTRACT_TEXT_MAX_CHARS
    ? text.slice(0, EXTRACT_TEXT_MAX_CHARS)
    : text;
}

/**
 * extract 定向取文：resolveLocator 后 innerText（子树文本）；空白/不可读
 * 回退 inputValue（input 类元素 innerText 为空串）；无 locators 按整页
 * body。统一截断 EXTRACT_TEXT_MAX_CHARS。PA 批 4a（2026-12-12）：定位
 * 解析经 resolveWithWindow 纳入轮询窗（窗长与口径见其头注释）。
 */
async function extractStep(
  page: PlaywrightPageLike,
  step: ExtractStep,
): Promise<string> {
  const locator = await resolveWithWindow(
    page,
    step.frames,
    chainOrBody(step.locators),
    ACT_LOCATOR_TIMEOUT_MS,
  );
  const text = await locator.innerText().then(
    (value) => value,
    () => "",
  );
  if (text.trim() !== "") return truncateText(text);
  const value = await locator.inputValue().then(
    (item) => item,
    () => "",
  );
  return truncateText(value);
}

/** wait selector（PA2 带作用域）：轮询定位链至命中；frame 路径永久性错误
 *  立即上抛，其余未命中按未见计 */
async function waitForSelector(
  page: PlaywrightPageLike,
  step: WaitStep,
  timeoutMs: number,
): Promise<void> {
  const chain = chainOrBody(step.locators);
  const met = await pollUntil(timeoutMs, async () => {
    const locator = await resolveInScope(page, step.frames, chain).catch(
      (cause: unknown): null => {
        rethrowFrameError(cause);
        return null;
      },
    );
    return locator !== null && (await locator.count()) > 0;
  });
  if (!met) {
    throw new Error(`等待元素可见超时（${timeoutMs}ms）`);
  }
}

/**
 * wait 五态：selector→轮询定位链至命中（resolveLocator 未命中/读取异常
 * 均按未见计）；url→轮询 page.url() 包含目标；timeout→直睡 ms（ms 本即
 * 目标时长，不受 timeoutMs 轮询约束）；networkidle→转发 waitForLoadState
 * （替身未实现属驱动能力缺失，快速抛错不进轮询）；netMock→网络记录面
 * 条目轮询（EN9：globToRegExp 匹配 urlPattern，status 已配对条目计次
 * ≥ times 放行——缺 network 面或 urlPattern 属配置/能力缺失，快速抛错；
 * 超时文案含 pattern 与需命中次数）。
 * 前两态超时抛错带实际态。
 */
async function waitStep(
  page: PlaywrightPageLike,
  step: WaitStep,
  network?: () => NetworkEntry[],
): Promise<void> {
  const timeoutMs = step.timeoutMs ?? STEP_TIMEOUT_MS;
  switch (step.for) {
    case "timeout":
      await sleep(step.ms ?? 0);
      return;
    case "url": {
      if (step.url === undefined) {
        throw new Error("wait for=url 缺少 url 字段");
      }
      const target = step.url;
      const met = await pollUntil(timeoutMs, async () =>
        page.url().includes(target),
      );
      if (!met) {
        throw new Error(
          `等待 url 超时：期望包含「${target}」，实际「${page.url()}」`,
        );
      }
      return;
    }
    case "selector":
      return waitForSelector(page, step, timeoutMs);
    case "networkidle": {
      if (page.waitForLoadState === undefined) {
        throw new Error(
          "当前驱动不支持 networkidle 等待（需真实 Playwright 页面）",
        );
      }
      await page.waitForLoadState("networkidle", { timeout: timeoutMs });
      return;
    }
    case "netMock": {
      if (network === undefined) {
        throw new Error("当前驱动不支持 netMock 等待（需网络记录面）");
      }
      if (step.urlPattern === undefined) {
        throw new Error("wait for=netMock 缺少 urlPattern 字段");
      }
      const need = step.times ?? 1;
      const re = globToRegExp(step.urlPattern);
      const met = await pollUntil(timeoutMs, async () => {
        const arrived = network().filter(
          (e) => e.status !== undefined && re.test(e.url),
        ).length;
        return arrived >= need;
      });
      if (!met) {
        throw new Error(
          `等待网络响应超时（${timeoutMs}ms，pattern=${step.urlPattern}，需命中 ${need} 次）`,
        );
      }
      return;
    }
  }
}

/**
 * EN9 网络记录面（裁定 7/8）：page.on 三事件挂环形缓冲（容量
 * NETWORK_BUFFER_MAX，超出挤掉最旧）；request 入队（ts/url/method），
 * requestfinished 异步配对补 status 与 durationMs（request.response()
 * 是 async——Task 0 实测；fulfill 含 404 走 finished 可配对，abort 与
 * 真网络错误走 requestfailed 留 status undefined——Playwright 语义），
 * requestfailed 无需补（status 缺席即失败语义）。返回活缓冲引用——
 * driver.network() 以快照拷贝暴露，内部条目对象可变（配对补写）。
 */
function attachNetworkRecording(page: PlaywrightPageLike): NetworkEntry[] {
  if (page.on === undefined) return [];
  const buf: NetworkEntry[] = [];
  // 环形缓冲入队与对话框 / 下载缓冲同形——共用 pushCapped（page-events）
  const push = (e: NetworkEntry): void =>
    pushCapped(buf, e, NETWORK_BUFFER_MAX);
  page.on("request", (arg) => {
    const r = arg as { url(): string; method(): string };
    push({ ts: Date.now(), url: r.url(), method: r.method() });
  });
  page.on("requestfinished", (arg) => {
    // request.response() 是 async（Task 0 实测 :22793）——handler 内
    // await 后补 status；fulfill(含 404) 走 finished 可配对，abort 走
    // requestfailed 留 status undefined（Playwright :1165-1170 语义）
    const r = arg as {
      url(): string;
      response(): Promise<{ status(): number } | null>;
    };
    void (async () => {
      const res = await r.response();
      if (res === null) return;
      for (let i = buf.length - 1; i >= 0; i--) {
        const e = buf[i]!;
        if (
          e.url === r.url() &&
          e.status === undefined &&
          e.durationMs === undefined
        ) {
          e.status = res.status();
          e.durationMs = Date.now() - e.ts;
          return;
        }
      }
    })().catch(() => {
      // browser crash/硬断连时 response() reject——配对失败仅损一条记录的
      // status，不值得 unhandled rejection crash 整个 run（无人值守定时批
      // 后果放大）
    });
  });
  page.on("requestfailed", (_arg) => {
    /* status 缺席即失败语义——条目已在 request 时入队，无需补 */
  });
  return buf;
}

/** PA2 失败步补捕取快照：无 frames → page.ariaSnapshot（调用形状与此前逐
 *  字一致）；带 frames → 进入该 frame 取其 body 快照（真身实测只含该 frame
 *  的子树）。模式、截断、超时均不变。PA 批 4a（2026-12-12）：带 frames
 *  的定位解析经 resolveWithWindow 纳入补捕窗 CAPTURE_LOCATOR_TIMEOUT_MS
 *  ——iframe 晚渲染时等窗再取，窗尽抛「定位链未命中」（runner 侧降级
 *  undefined），frame 路径永久性错误仍即时上抛 */
async function captureAria(
  page: PlaywrightPageLike,
  frames: FramePath | undefined,
): Promise<string> {
  if (!hasFrames(frames)) {
    return page.ariaSnapshot!({ timeout: 5000 });
  }
  const locator = await resolveWithWindow(
    page,
    frames,
    BODY_CHAIN,
    CAPTURE_LOCATOR_TIMEOUT_MS,
  );
  if (locator.ariaSnapshot === undefined) {
    throw new Error(
      "当前驱动不支持 frame 内 aria 快照（需真实 Playwright 页面）",
    );
  }
  return locator.ariaSnapshot({ timeout: 5000 });
}

/**
 * PlaywrightPageLike → UitestDriver 适配（Task 2 执行核注入面）：真实
 * Page 与结构化 mock 同位注入（测试侧全 mock，不起真浏览器）。
 * 不变量（PA 批 4c）：同一个页面只装配一次驱动——装配即挂常驻 dialog 监听，
 * 同页两份常驻监听并存时先登记的那份处置生效，后一份驱动的 dialog 策略
 * 静默失效（它的缓冲仍把那个框记成 action: "accept"——记的是处置意图，不是
 * 实际处置）。调用方各自守约：会话工具按会话缓存驱动（uitest_open 时建、
 * close 或重开换页时换），重放侧一个运行一个页面一个驱动。幂等化
 * （WeakMap<page, UitestDriver>）属设计变更，未做。
 */
export function makePlaywrightDriver(page: PlaywrightPageLike): UitestDriver {
  // EN9 网络记录面（裁定 7）：缓冲挂 driver 装配层——两端重放均经本装配
  // （桌面 uitest-ipc / server executor），宿主零改动即得；替身 page 无
  // on → network 不落键（undefined = 无记录面，wait netMock 步级降级
  // 指名——裁定 3，照 networkidle 替身先例）
  const networkBuf = attachNetworkRecording(page);
  const network =
    page.on !== undefined ? (): NetworkEntry[] => [...networkBuf] : undefined;
  // PA 批 4c：对话框 / 下载记录面与 act 步的对话框策略闸（装配细节都在
  // page-events——attachPageEvents 是唯一入口）；替身 page 无 on 面时
  // readers 是 {}，两个读取面同样不落键
  const events = attachPageEvents(page);
  return {
    goto: async (url, timeoutMs) => {
      // 上一个 act 步的对话框策略到 goto 开始即作废（留驻窗内也不留）
      events.gate.disarm();
      await page.goto(url, { timeout: timeoutMs });
    },
    act: (step) => actWithDialog(page, step, events.gate),
    extract: (step) => extractStep(page, step),
    expect: (step) => expectStep(page, step, events.readers),
    wait: (step) => waitStep(page, step, network),
    screenshot: async (_note) => page.screenshot({ fullPage: true }),
    // 视觉比对取图（runner 视觉分支消费）：与 screenshot 步同通道
    // page.screenshot，仅 fullPage 差异——视口图（R28 尺寸确定性依赖
    // context 显式 viewport 1280×720）
    viewportScreenshot: async () => page.screenshot({ fullPage: false }),
    // EN12 元素级截图（批 4）：resolveLocator 命中后 locator.screenshot
    // （真身自带 scrollIntoView）；替身 locator 无此面指名 throw——
    // 方法恒在（照 applyNetMocks「能力缺失内层快速抛错」先例，UitestDriver
    // 接口的 ? 是给替身 driver 的豁免，非本装配的条件键）。PA2：带
    // frames 时在 frame 作用域内解析（第二参）。PA 批 4a（2026-12-12）：
    // 定位解析经 resolveWithWindow 纳入轮询窗（窗长与口径见其头注释）
    locatorScreenshot: async (chain, frames) => {
      const locator = await resolveWithWindow(
        page,
        frames,
        chain,
        ACT_LOCATOR_TIMEOUT_MS,
      );
      if (locator.screenshot === undefined) {
        throw new Error("当前驱动不支持元素级截图");
      }
      return locator.screenshot();
    },
    // EN12 mask 定位框（批 4）：逐链 boundingBox 页面坐标；不可见/未挂载
    // 指名 throw（null 框比 silent 空矩形安全——涂色语义不容含糊）
    locatorRects: async (chains) => {
      const rects: MaskRect[] = [];
      for (const chain of chains) {
        const locator = await resolveLocator(page, chain);
        if (locator.boundingBox === undefined) {
          throw new Error("当前驱动不支持定位框");
        }
        const box = await locator.boundingBox();
        if (box === null) {
          throw new Error("定位元素不可见或未挂载（boundingBox null）");
        }
        rects.push(box);
      }
      return rects;
    },
    ...(network !== undefined ? { network } : {}),
    ...events.readers,
    // EN7 网络桩注册面：方法恒在（照 networkidle「能力缺失快速抛错」
    // 先例——替身 page 无 route 面时调用即指名，不静默）；语义：
    // globToRegExp 转 pattern 逐 mock 注册；method 不匹配/超 times 次数
    // fallback 放行；abort 四值映射（裁定 1）；delayMs 先睡再 fulfill；
    // bodyBase64 消费端解码 Buffer 直传（fulfill 无 encoding 键）；
    // headers 原样透传（含 content-type 时以 headers 为准，勿合并）
    applyNetMocks: async (mocks) => {
      if (page.route === undefined) {
        throw new Error("当前驱动不支持网络桩（需真实 Playwright 页面）");
      }
      for (const m of mocks) {
        const re = globToRegExp(m.urlPattern);
        let hits = 0;
        await page.route(re, async (route) => {
          const req = route.request();
          // method 过滤先于 times 计次——不匹配的请求不消耗命中额度
          if (m.method !== undefined && req.method() !== m.method) {
            await route.fallback();
            return;
          }
          if (m.times !== undefined && hits >= m.times) {
            await route.fallback();
            return;
          }
          hits++;
          if (m.abort !== undefined) {
            if (m.abort === "notfound") {
              await route.fulfill({
                status: 404,
                body: "",
                contentType: "text/plain",
              });
            } else {
              // connectionrefused/connectionreset 同名直映；timeout→
              // timedout（Playwright abort 码名）
              const code = m.abort === "timeout" ? "timedout" : m.abort;
              await route.abort(code);
            }
            return;
          }
          const respond = m.respond!;
          if (respond.delayMs !== undefined && respond.delayMs > 0) {
            await sleep(respond.delayMs);
          }
          await route.fulfill({
            status: respond.status,
            ...(respond.headers !== undefined
              ? { headers: respond.headers }
              : {}),
            ...(respond.body !== undefined
              ? {
                  // fulfill 无 encoding 键（playwright-core 1.65.1 实测）
                  // ——bodyBase64 在消费端解码为 Buffer 直传；string 原样
                  body: respond.bodyBase64
                    ? Buffer.from(respond.body, "base64")
                    : respond.body,
                }
              : {}),
          });
        });
      }
    },
    // EN11 失败步 aria 捕获面：照 network 两档先例（:720-721）——替身
    // page 无此面则方法缺席（runner 判 undefined 跳过，零行为变化）；
    // 真身 options.timeout 缺省 0=无超时，显式 5000ms（失败步补捕不得
    // 挂死）；截断 16KB 与会话 snapshot 工具先例一致
    ...(page.ariaSnapshot !== undefined
      ? {
          ariaSnapshot: async (options) => {
            const raw = await captureAria(page, options?.frames);
            return raw.length > 16384
              ? `${raw.slice(0, 16384)}\n…（截断）`
              : raw;
          },
        }
      : {}),
  };
}
