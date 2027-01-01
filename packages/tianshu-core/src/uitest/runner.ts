/**
 * uitest 域执行核（2026-11-26 uitest spec Task 2）：runTestSteps 顺序驱动
 * UitestDriver 跑步骤数组。driver 为纯注入面（T4 以 playwright-core 实现
 * 本接口），行为契约三条：
 * - 失败即停——任一步 failed 后续全部标 skipped（outcomes 完整保留）；
 * - 单步限时——每步 Promise.race([driverCall, timeout])，未填 timeoutMs
 *   取 STEP_TIMEOUT_MS（schema 只透传不落默认，默认值在此消费）；有效
 *   限时同时受预算余量钳制（min(stepTimeoutMs, RUN_BUDGET_MS - 已耗时)，
 *   单步不可无界突破总预算——命中预算余量的超时文案标「预算耗尽」）；
 *   expect 步例外加宽限 EXPECT_GRACE_MS（driver 自带同界轮询 deadline，
 *   末轮探测产 diff 迟于定时器——宽限让 diff 先结算，race 退化为挂死
 *   保险；仅 expect 分支，act/goto/wait/screenshot 语义不变）；
 * - run 总预算——总时长超 RUN_BUDGET_MS 返回 status:"error"。
 * 资源回收（Review Focus 5）：结束/异常统一走 finally 的 opts.onDispose
 * （重放/工具组侧关浏览器 context），回收失败不改写已定的运行结论。
 * MAX_STEPS 不在此重复校验——parseSteps 已是同值硬上限（preflight 裁定）。
 * 视觉断言（三期 2026-11-27，R24/R26/R28/R31）：expect matcher
 * screenshot 走视觉分支——比对逻辑在 compareVisual（visual.ts），基线/
 * diff 文件 IO 由宿主经 opts.visual（VisualContext）注入，缺省 undefined
 * 时遇 screenshot matcher 步 error「宿主未提供视觉基线设施」（基建缺口
 * 判 error 非 failed，heal 链不误标自愈，后续步照停）；视觉步成败均落
 * 视口 png 到 outcome screenshot（既有 screenshotPath 通道，「设为新基
 * 线」数据源 R29①；取图失败步除外——error 且无图，persist 面不落
 * fullPage 兜底防基线污染）。
 * vars 数据流（EN2 工程版批 1 2026-12-07）：opts.vars 作运行时变量池
 * 初始值（宿主 mergeVars 后传入），executeSteps 逐步 interpolateStep
 * 插值——UitestVarError（未定义变量指名）当步 failed 非 error 且不触
 * 达 driver；extract passed 产出注入池供后续步消费（变量名 = 插值后的
 * extract.name）。
 * loop/branch 块执行（EN3 工程版批 1 2026-12-07）：两 kind 在
 * executeSteps 主循环 interpolateStep 后分流（runStep 保持单步语义，
 * 参数面收窄为原子 kind——块 kind 编译期不可达 driver）；子步 outcome
 * 平铺（index=父步 index，detail 前缀 [as=值] / [branch:op]），块全过
 * 补一条 passed 摘要 outcome（「共 N 轮」/「命中 then/else 分支」，
 * durationMs 以块首起算）；子步 failed/error 恒停块（块语义），外层
 * 续停由主循环既有 failed/error 语义收口（stopOnFailure 交互见
 * Task 7）。loop over 池值解析（Task 5 评审传导裁定）：值本身是
 * string[] 直用；字符串 JSON.parse 得 string[] 亦用（extract 注入的
 * 数组以 JSON 串形态入池）；否则该步 failed 指名变量。
 * stopOnFailure（EN1 工程版批 1 2026-12-07）：opts.stopOnFailure 缺省
 * true 失败即停不变；false 时 failed 步（driver 失败/插值失败/块内子步
 * 失败）继续执行后续步收集全部失败；error 步与预算断路恒停——基建故
 * 障无继续意义。块内停块语义不变（子步失败停整块），外层主步序列按
 * stopOnFailure 续停。
 * netMocks（EN7 工程版批 2 2026-12-08）：opts.netMocks 非空时入口先于
 * 首步/vars 池统一经 driver.applyNetMocks 注册；驱动无应用面（替身或
 * 旧实现）抛错拒绝执行——mock 未生效=断言假绿（裁定 2），宿主 catch
 * 转 run error 非步级 failed 不进 heal 链；缺省/空数组零调用零行为
 * （向后兼容）。
 * 视觉增强（EN12 工程版批 4 2026-12-08）：expect screenshot 带 locators
 * 走元素级截图（driver.locatorScreenshot 可选面——缺失时该步 failed
 * 指名，不静默回退视口图）；maskLocators 非空先经 driver.locatorRects
 * 取页面坐标矩形（比对前置段独立 try，取值失败 failed 非 error——
 * 裁定 5，配置/页面面缺陷进 heal 链），截图后 maskRegions 涂黑再比对/
 * 落基线（基线即涂色图——捕获与比对两侧同语义），元素级时 mask 矩形
 * 按 elRect 平移换算到截图坐标系（裁定 4）；取图失败分类（裁定 5）：
 * 元素级截图失败 failed（自愈上下文有 aria 可修定位链），视口截图失败
 * 维持 error（基建面现款不动）。
 * EN13 trace 轻量版（工程版批 5 2026-12-09）：StepOutcome 加可选
 * startedAt（runStep 记点与 durationMs 同源；skipped/插值失败等
 * durationMs:0 快速路径不填），buildUitestTrace 纯函数组装 trace——
 * 步区间 [startedAt, startedAt+durationMs) 含首不含尾归属
 * NetworkEntry、aria 截 TRACE_ARIA_MAX、顶层 network 全量快照 +
 * networkBuffered 条数；归属/截断/结构单源 core（裁定 5），宿主只做
 * IO（driver.network() 取缓冲 + 落盘 + traceRead 读通道）。
 * PA 批 2（2026-12-10）：驱动接口透传 frames——locatorScreenshot 加可选
 * 第二参、ariaSnapshot 改 options 形（无 frames 调用形状与此前逐字一致），
 * 两处失败步补捕收口 captureStepAria 单份取值（framesOf）。
 * PA 批 4c（2026-12-15）：UitestDriver 增 dialogs / downloads 两个可选
 * 读取面（类型与文案在 page-events，照 network 先例）；步开始到结束之间
 * 被缺省取消的对话框，在该步通过且自己没有 detail 时写进 detail
 * （dismissedDialogsSince）——goto 步不挂，失败步的 detail 仍是失败原因。
 * PA 批 4c 终审修复波（2026-12-16）：步起点改取缓冲末条的序号
 * （dialogMarkOf）、步后按序号取——环形缓冲淘汰旧条目后提示仍在；两个
 * 助手导出给会话工具的每会话回喂游标复用。
 * DR 批 3 Task 1（2026-12-21）：每步截图（DR74）——opts.stepScreenshots
 * 打开时，runStep 产出的结果（顶层步与块内子步）是通过 / 失败 / 异常且
 * 没带截图的，在步结果产出之后、下一步开始之前补一张
 * driver.viewportScreenshot() 视口图挂到 outcome screenshot
 * （attachStepScreenshot——跳过的步、视觉断言步、自带截图的步不补；
 * 限时 STEP_SCREENSHOT_TIMEOUT_MS，失败只少一张图不改这一步的结论；
 * 补图耗时计入该步 durationMs）。缺省不开；只有桌面 replayCase 会传
 * （DR75）。DR 批 3 终审修复波 F-03：落在补图窗内、被缺省取消的对话框
 * 挂到通过步的 detail（补图前取标记、补图后补挂，与 finish 同一套算法）。
 * AJ 批 4（2026-12-31 uitest-llm-judgment spec，2027-01-01 战线收官）：
 * expect matcher=ai 的 AI 断言——judge 可选端口（RunTestStepsOptions.
 * judge，宿主注入的判定函数）截流进 runAiExpect 分支（不触 driver.
 * expect；截图走 viewportScreenshot；裁定 5：core 零模型代码，只有
 * 端口与分支）。prompt 缺失/空白串 failed 固定文案（三处守的驱动侧，
 * AJ22）；judge 缺省 failed「宿主未支持」（A2——判 failed 非 error，
 * 模型装配是宿主可缺省态）；judge 异常重试恰 1 次（重截图再调，AJ25）；
 * 次数闸 AI_ASSERT_MAX_PER_RUN=30（AJ26——run 级计数器在 executeSteps
 * 体里建、真执行才计数，不入 RunTestStepsOptions）；detail 前缀
 * [AI 断言] pass/fail 都带（计划期裁定，spec §11 回写由收口批做）。
 */
import { interpolateStep, UitestVarError } from "./interpolate";
import type { InterpVars } from "./interpolate";
import { describeDismissedDialogs } from "./page-events";
import type { UitestDialogEntry, UitestDownloadEntry } from "./page-events";
import {
  EXPECT_GRACE_MS,
  framesOf,
  RUN_BUDGET_MS,
  STEP_SCREENSHOT_TIMEOUT_MS,
  STEP_TIMEOUT_MS,
} from "./schema";
import type {
  FramePath,
  LocatorChain,
  UitestNetMock,
  UitestStep,
} from "./schema";
import { compareVisual, maskRegions } from "./visual";
import type { MaskRect } from "./visual";

/**
 * EN9 网络记录条目（spec §4 原文形状）：status 缺省缺席 = 请求失败
 * （requestfailed）；环形缓冲由 driver 装配层维护，network() 返回快照
 */
export interface NetworkEntry {
  ts: number;
  url: string;
  method: string;
  status?: number;
  resourceType?: string;
  durationMs?: number;
}

/** EN9 网络记录环形缓冲容量（超出挤掉最旧——有界内存） */
export const NETWORK_BUFFER_MAX = 500;

/** 浏览器驱动注入面：七必选方法（六 kind 各对应一方法 + 视觉面
 *  viewportScreenshot）+ 七个可选能力面（network / dialogs / downloads /
 *  applyNetMocks / ariaSnapshot / locatorScreenshot / locatorRects——替身
 *  缺省不落键零行为变化；T4 playwright 实现） */
export interface UitestDriver {
  goto(url: string, timeoutMs: number): Promise<void>;
  act(step: Extract<UitestStep, { kind: "act" }>): Promise<void>;
  extract(step: Extract<UitestStep, { kind: "extract" }>): Promise<unknown>;
  expect(
    step: Extract<UitestStep, { kind: "expect" }>,
  ): Promise<{ passed: boolean; diff: string }>;
  wait(step: Extract<UitestStep, { kind: "wait" }>): Promise<void>;
  screenshot(note?: string): Promise<Buffer>;
  /**
   * 视觉比对用视口截图（fullPage=false——R28 尺寸确定性依赖 context 显式
   * viewport；与 screenshot 步的 fullPage 存证图区分）
   */
  viewportScreenshot(): Promise<Buffer>;
  /**
   * EN12 元素级截图（工程版批 4，可选面）：定位链解析后对元素截图
   * （scrollIntoView 真身自带）——expect screenshot 带 locators 时视觉
   * 分支消费；缺失时视觉步 failed 指名（照 ariaSnapshot? 先例）。
   * PA2（2026-12-10）可选第二参 frames（FramePath）：步骤带非空 frames
   * 时在 frame 作用域内解析 chain，缺省/空数组时单参调用（形状与此前
   * 逐字一致）；解析抛错——视觉步 failed。PA 批 4a（2026-12-12）起定位
   * 解析有轮询窗（窗长 ACT_LOCATOR_TIMEOUT_MS，10 秒——playwright-driver
   * 的 resolveWithWindow）：层未命中等窗尽才抛「定位链未命中」；frame
   * 路径永久性错误（UitestFrameError，不可进入等）仍即时上抛
   */
  locatorScreenshot?(chain: LocatorChain, frames?: FramePath): Promise<Buffer>;
  /**
   * EN12 mask 定位框（工程版批 4，可选面）：逐链页面坐标矩形（链未命中
   * /元素不可见 throw）——maskLocators 涂色矩形源；缺失时 mask 步 failed
   * 指名
   */
  locatorRects?(chains: LocatorChain[]): Promise<MaskRect[]>;
  /** EN9 网络记录读取面：缺省 undefined = 驱动无记录面（wait netMock
   *  步 failed 指名——照 networkidle 替身先例） */
  network?: () => NetworkEntry[];
  /** PA 批 4c 对话框记录读取面：缺省 undefined = 驱动无记录面（expect
   *  dialog 步快速失败指名）；runner 据它给通过步挂「被缺省取消的对话框」
   *  提示（dialogMarkOf / dismissedDialogsSince） */
  dialogs?: () => UitestDialogEntry[];
  /** PA 批 4c 下载记录读取面：缺省 undefined = 驱动无记录面（expect
   *  download 步快速失败指名） */
  downloads?: () => UitestDownloadEntry[];
  /**
   * EN7 网络桩注册面（批 2）：UitestNetMock 数组逐条经 page.route 注册
   * （globToRegExp 转 pattern；method 过滤/times 失效/delayMs/abort 四值
   * 映射/bodyBase64 解码语义在 playwright-driver 实现面）。缺省
   * undefined = 驱动无网络桩能力；用例 configJson 带 netMocks 而驱动缺
   * 本面的假绿防线由 runner 入口把关（批 2 Task 4——缺面时指名失败，
   * 不静默跳过）。
   */
  applyNetMocks?(mocks: UitestNetMock[]): Promise<void>;
  /** EN11 失败步 aria 摘要捕获面（可缺——替身宿主零行为变化）；实现方负责
   *  截断与超时（core runner 只消费不截）。PA2：带 frames 时补捕该 frame */
  ariaSnapshot?(options?: { frames?: FramePath }): Promise<string>;
}

/**
 * PA 批 4c 终审修复波（2026-12-16）：对话框提示的步起点——驱动没有对话框
 * 读取面 → undefined；否则是缓冲末条的序号（缓冲为空 → 0）。按序号而非按
 * 缓冲条数：环形缓冲淘汰旧条目后 mark 仍指得回「上次取用到的那一条」。
 */
export function dialogMarkOf(driver: UitestDriver): number | undefined {
  if (driver.dialogs === undefined) return undefined;
  const entries = driver.dialogs();
  const last = entries[entries.length - 1];
  return last === undefined ? 0 : last.seq;
}

/**
 * PA 批 4c 终审修复波：mark（dialogMarkOf 的产物）之后由缺省取消的对话框
 * 的提示文案（describeDismissedDialogs；lead 是文案前导——会话工具的迟到
 * 提示点明「上一步之后」）。驱动没有对话框读取面、或 mark 是 undefined
 * （没取——runner 的 goto 步不取：它没有 dialog 字段，加载即弹的框挂上
 * 只是每次运行重复的噪音）→ undefined。
 */
export function dismissedDialogsSince(
  driver: UitestDriver,
  mark: number | undefined,
  lead = "",
): string | undefined {
  const entries = driver.dialogs?.();
  if (entries === undefined || mark === undefined) return undefined;
  return describeDismissedDialogs(entries, mark, lead);
}

/**
 * 视觉基线上下文注入面（宿主文件 IO，core 只管比对语义）：基线落
 * uitest/baselines/<caseId>/step-<n>.png（R25），diff 落
 * uitest/runs/<runId>/step-<n>-diff.png（R27）——路径细节归宿主。
 */
export interface VisualContext {
  /** null = 无基线（首跑捕获语义 R26） */
  loadBaseline(stepIndex: number): Promise<Buffer | null>;
  saveBaseline(stepIndex: number, png: Buffer): Promise<void>;
  saveDiff(stepIndex: number, diffPng: Buffer): Promise<void>;
}

/**
 * 视觉断言缺省整体 diff 率上限（R24：0–1，缺省 0.02 即容忍 2% 像素
 * 不一致；步骤 args.maxDiffRatio 可覆写，语义在本 runner 消费）
 */
export const DEFAULT_MAX_DIFF_RATIO = 0.02;

/**
 * goto 后稳定窗（ms）：goto 返回即后续 act 与 SPA 框架异步挂载竞态
 * （click 落在未挂监听的控件上=静默无效）；h6 案例实证 0ms 失败/
 * 300ms 稳定（2026-12-07），500 留余量。
 */
export const GOTO_SETTLE_MS = 500;

/** 单步结果（skipped 也占位——outcomes 与 steps 等长对齐） */
export interface StepOutcome {
  index: number;
  kind: UitestStep["kind"];
  action?: string;
  /**
   * error = 基建/宿主设施类错误（如视觉步无 VisualContext），非测试
   * 断言失败——run 以 error 收口且不落 failed，避免 heal 链按
   * lastRun.status==="failed" 误标自愈（评审 Issue 1，2026-11-27）
   */
  status: "passed" | "failed" | "error" | "skipped";
  detail?: string;
  durationMs: number;
  extractValue?: unknown;
  screenshot?: Buffer;
  /** EN11 失败步填充（失败瞬间页面 aria 摘要——Task 4 回喂自愈消费）；
   *  persist 白名单外不落库，仅回喂消费 */
  ariaSnapshot?: string;
  /** EN13 trace（批 5）：步开始时刻（区间归属 NetworkEntry.ts 用）；
   *  skipped/中断步可不填 */
  startedAt?: number;
}

/**
 * AJ 批 4（2026-12-31 uitest-llm-judgment spec）：AI 断言端口产物——
 * verdict 由 runner 经 not 反转后决定步成败，reason 只透传进
 * detail（带 [AI 断言] 前缀——pass/fail 都带，计划期裁定）。
 */
export interface UitestAiJudgeResult {
  verdict: "pass" | "fail";
  reason: string;
}

/**
 * AJ 批 4：AI 断言端口——宿主注入的判定函数（截图 + 判定提示词 →
 * verdict/reason；裁定 5：core 零模型代码——端口与分支之外不 import
 * langchain/electron）。经 RunTestStepsOptions.judge 注入；
 * expect matcher=ai 步截流进 runAiExpect 消费（不触 driver.expect）。
 * 实现须自限超时（宿主缺省 30s AbortSignal——桌面 makeUitestVisionInvoke
 * 的 invoke 带 AbortSignal.timeout(30_000)）——runner 不限时，无界实现
 * 会挂死整次 run（AJ25 重试兜不住无界等待：两轮都挂着）。
 */
export type UitestAiJudge = (input: {
  screenshot: Buffer;
  prompt: string;
}) => Promise<UitestAiJudgeResult>;

/**
 * AJ26：单次运行 AI 断言步执行上限（次数闸——防整卷 ai 步烧穿模型配额；
 * run 级计数、真执行才计数，见 runAiExpect）。导出供宿主/E2E 断言引用。
 */
export const AI_ASSERT_MAX_PER_RUN = 30;

/**
 * AI 断言 detail 前缀（pass/fail 都带——计划期裁定；spec §11 回写由
 * 收口批做）
 */
export const AI_ASSERT_DETAIL_PREFIX = "[AI 断言]";

/**
 * AJ22/AJ24：prompt 缺失/空白串的固定失败文案（三处守的驱动侧在
 * runAiExpect——编辑器闸与导出守在宿主；schema 按三处守口径不守）
 */
export const AI_ASSERT_MISSING_PROMPT_DETAIL = `${AI_ASSERT_DETAIL_PREFIX} 缺少 prompt（AI 断言必须填写判定提示词）`;

/**
 * A2/AJ24：宿主未注入 judge 端口的固定失败文案（判 failed 非 error——
 * 模型装配是宿主可缺省态，与视觉步无 ctx 判 error 的基建缺口面不同）
 */
export const AI_ASSERT_UNAVAILABLE_DETAIL = `${AI_ASSERT_DETAIL_PREFIX} AI 断言在当前环境不可用（宿主未支持）`;

/**
 * 步骤列表是否含 AI 断言步（AI 判定批 4 顺手项 ③：原桌面两处字面重复
 * 上收的 judge 装配谓词单份——replayCase 与 save_case 验证重放共用）。
 * **递归遍历 loop / branch 子步**（loop.steps / branch.then / branch.else
 * ——runBlockSteps 会执行嵌套 ai 步并消费同一份 opts.judge，装配条件
 * 必须覆盖到嵌套形态，否则嵌套 ai 步判「宿主未支持」）。懒装配语义不变：
 * 无 ai 步的用例不装 judge（省总闸/模型两次 prisma 读，也不破坏
 * 「aiReview:false 时 replayCase 不读总闸」的既有 AJ15 断言语义）。
 */
export function stepsHaveAiExpect(steps: readonly UitestStep[]): boolean {
  return steps.some(
    (step) =>
      (step.kind === "expect" && step.matcher === "ai") ||
      (step.kind === "loop" && stepsHaveAiExpect(step.steps)) ||
      (step.kind === "branch" &&
        (stepsHaveAiExpect(step.then) ||
          (step.else !== undefined && stepsHaveAiExpect(step.else)))),
  );
}

export interface RunTestStepsOptions {
  baseUrl?: string;
  /** url 安检：非 null = 拒绝原因（goto 导航前先过检） */
  assertUrl: (url: string) => string | null;
  onStep?: (outcome: StepOutcome) => void;
  /** 超时/失败/完成后的资源回收（Review Focus 5） */
  onDispose?: () => Promise<void>;
  /**
   * 视觉基线上下文（三期）：缺省 undefined——遇 screenshot matcher 步
   * error「宿主未提供视觉基线设施」（会话内工具面无基线语义，仅重放
   * 宿主注入；基建缺口判 error 不进 heal 链）
   */
  visual?: VisualContext;
  /** EN2 运行时变量池初始值（宿主 mergeVars(静态, datasetRow, override)
   * 后传入）；extract 产出在 executeSteps 内注入本池供后续步消费 */
  vars?: InterpVars;
  /**
   * EN1 失败续停开关：缺省 true 保持失败即停；false 时 failed 步
   * （driver 失败/插值失败/块内子步失败）继续执行后续步收集全部失败
   * （run 仍以 failed 收口）；error 步与预算断路恒停——基建故障/超
   * 预算无继续意义
   */
  stopOnFailure?: boolean;
  /**
   * EN7 用例级网络桩规则（宿主自 configJson.netMocks 解出；可并 HAR
   * 回放临时条目——EN8）。入口统一注册：规则存在但驱动无应用面时
   * run error（mock 未生效=断言假绿，拒绝执行——visual 设施缺位同款
   * error 语义；非步级 failed 不进 heal 链）
   */
  netMocks?: UitestNetMock[];
  /** DR74：语义同 UitestCaseConfig.stepScreenshots；只有桌面的 replayCase 会传（DR75） */
  stepScreenshots?: boolean;
  /**
   * AJ 批 4（2026-12-31 spec）：AI 断言端口——expect matcher=ai 步的
   * 判定注入面（裁定 5：core 零模型代码）。缺省 undefined 时该步
   * failed 固定文案（AI_ASSERT_UNAVAILABLE_DETAIL，A2）；prompt 守、
   * 重试与次数闸在 runner 的 runAiExpect（run 级计数器不入本
   * options——并发 run 各自计数）
   */
  judge?: UitestAiJudge;
}

/** 未知异常转可读文案 */
function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** 稳定窗等待（模块内无既有 sleep 工具——同 playwright-driver.ts 私有实现口径） */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * SSRF 云 metadata 内网清单（uitest goto 安检面）：与
 * electron/domains/security/ssrf-hosts.ts、tianshu-server
 * src/core/tools/ssrf-hosts.ts 及 graph-http-guard.ts METADATA_HOSTS
 * 三份同步（core 不反向依赖 electron/server，注释锚定）。
 */
const SSRF_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.azure.com",
]);

/**
 * URL 安检（协议白名单 + SSRF 云 metadata 内网清单）：uitest 域 goto
 * 导航前统一安检面——执行核单份（R 系），server executor 二次复制已收编
 * 至本导出（桌面 electron/domains/security/assert-url.ts 同构先例；
 * web-tools 域语义另一套不收编）。判定序与拒绝文案照 server 副本逐字。
 */
export function assertUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "无效 URL";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "仅支持 http/https";
  }
  if (SSRF_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) {
    return "禁止访问云 metadata 内网地址";
  }
  return null;
}

/**
 * 视觉 detail 百分比文案（0.25 → "25%"、0.023 → "2.3%"）：一位小数
 * 四舍五入后去尾零——spec 示例「diff 2.3% > 阈 2%」同款，且规避
 * ratio*100 的浮点尾差（0.29*100 = 28.999…）。
 */
function formatPercent(ratio: number): string {
  return `${Number((ratio * 100).toFixed(1))}%`;
}

/**
 * 步骤 args.maxDiffRatio 解析：未填取缺省（R24 缺省 0.02）；填了但非
 * 有限数值或越 0–1 界返回 null（配置错误——调用方步 failed，不静默
 * 回落，同 driver「缺参快速抛错」口径）。
 */
function resolveMaxDiffRatio(
  args: Record<string, string | number>,
): number | null {
  const raw = args.maxDiffRatio;
  if (raw === undefined) return DEFAULT_MAX_DIFF_RATIO;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

/** runStep 内联 finish 工厂的签名（视觉分支经参数传递复用） */
type StepFinish = (
  status: StepOutcome["status"],
  detail?: string,
  extra?: { extractValue?: unknown; screenshot?: Buffer },
) => StepOutcome;

/** PA2：步骤的有效 frame 路径——缺省与空数组（空 = 主 frame）都归一为
 *  undefined，驱动调用形状与此前逐字一致（locatorScreenshot 单参、
 *  ariaSnapshot 无参）；带 frames 才透传 */
function effectiveFrames(step: UitestStep): FramePath | undefined {
  const frames = framesOf(step);
  return frames !== undefined && frames.length > 0 ? frames : undefined;
}

/** 失败步 aria 补捕取值（EN11；PA2 透传 frames）：步骤带非空 frames 时补
 *  捕该 frame，否则主 frame——缺省与空数组的调用形状都与此前逐字一致
 *  （无参）；捕获失败降级 undefined（不掩盖原失败语义）；截断/超时在
 *  driver 实现内。经 .call(driver, …) 调用——保持方法调用形态（this =
 *  driver）：实现方若在方法体内用 this，脱离绑定时抛的 TypeError 会被下方
 *  catch 吞成「没有快照」，无从察觉（PA2 终审 E-1） */
async function captureStepAria(
  driver: UitestDriver,
  step: UitestStep,
): Promise<string | undefined> {
  const capture = driver.ariaSnapshot;
  if (capture === undefined) return undefined;
  const frames = effectiveFrames(step);
  const captured =
    frames === undefined
      ? capture.call(driver)
      : capture.call(driver, { frames });
  return captured.catch(() => undefined);
}

/**
 * expect screenshot 分支（R24/R26/R28/R31）：视口截图 → 基线比对。
 * - 元素级（EN12 批 4）：step.locators 非空走 driver.locatorScreenshot
 *   元素图（缺面 failed 指名——不静默回退视口图，元素断言语义不容偷换）；
 * - mask（EN12 批 4）：step.maskLocators 非空先经 driver.locatorRects
 *   取页面坐标矩形（前置段独立 try，取值失败/缺面 failed 非 error——
 *   裁定 5，配置/页面面缺陷进 heal 链），截图后 maskRegions 涂黑再进
 *   比对/落基线（基线即涂色图），元素级时矩形按 elRect 平移到截图
 *   坐标系（裁定 4）；
 * - 无 visualCtx → 步 error「宿主未提供视觉基线设施」（spec §3.1 逐字；
 *   基建缺口判 error 非 failed，不触达 driver，余步随停补 skipped）；
 * - 视口截图失败（抛错/竞速超时）→ 步 error「视觉步截图失败：<原因>」
 *   （基建面故障非视觉差异，不进 heal 链；无 outcome screenshot——
 *   persist 面 failed 分支的 fullPage 存证兜底不触达，防存证图经「设
 *   为新基线」铸成基线，终审 Important-1 污染链）；元素级截图失败
 *   同文案但判 failed（裁定 5：定位面缺陷，自愈上下文有 aria 可修
 *   定位链）；
 * - loadBaseline null → 捕获即基线（saveBaseline）+ passed + detail
 *   「已捕获基线」（R26 无人值守首跑不误报）；
 * - size_mismatch → failed「基线尺寸过期：<w×h>→<w×h>」（R28，基线
 *   绑定本机 viewport，尺寸漂移即过期重捕获）；diff 超阈 → failed
 *   「视觉基线不一致：diff <x.x%> > 阈 <y%>」+ saveDiff（saveDiff
 *   失败不改写视觉结论——failed 状态与 detail 是通知/heal 链的语义
 *   载体，同 onDispose「回收失败不改写结论」先例）；
 * - 视觉步成败均落视口 png 到 outcome screenshot（R29①「设为新基线」
 *   数据源）；not 反转不适用（基线比对无反向语义，R24 未定义）。
 * 截图走 driver 限时 race；基线 IO 异常/解码失败转步 failed（detail =
 * 原因文案）。
 */
async function runVisualExpect(
  step: Extract<UitestStep, { kind: "expect" }>,
  index: number,
  visual: VisualContext | undefined,
  driver: UitestDriver,
  limit: <T>(call: Promise<T>) => Promise<T>,
  finish: StepFinish,
): Promise<StepOutcome> {
  if (visual === undefined) {
    // spec §3.1 逐字：宿主设施缺失是基建缺口判步 error（非 failed——
    // heal 链按 failed 误标自愈），余步随 executeSteps 停止补 skipped
    return finish("error", "宿主未提供视觉基线设施");
  }
  const maxDiffRatio = resolveMaxDiffRatio(step.args);
  if (maxDiffRatio === null) {
    return finish(
      "failed",
      `maxDiffRatio 配置非法：${String(step.args.maxDiffRatio)}（需 0–1 数值）`,
    );
  }
  const elChain =
    step.locators !== undefined && step.locators.length > 0
      ? step.locators
      : undefined;
  const maskChains = step.maskLocators ?? [];
  // mask 矩形前置段（裁定 5：配置/页面面失败 failed 不 error——比对前置
  // 面独立 try，不进大 catch 的基建分类）
  let maskRects: MaskRect[] = [];
  let elRect: MaskRect | undefined;
  if (maskChains.length > 0) {
    if (driver.locatorRects === undefined) {
      return finish("failed", "driver 未提供 mask 定位框能力（locatorRects）");
    }
    try {
      // 元素链在前（其矩形即平移换算源 elRect），mask 链随后
      const allRects = await limit(
        driver.locatorRects([
          ...(elChain !== undefined ? [elChain] : []),
          ...maskChains,
        ]),
      );
      elRect = elChain !== undefined ? allRects[0] : undefined;
      maskRects = allRects.slice(elChain !== undefined ? 1 : 0);
    } catch (cause) {
      return finish("failed", `mask 定位失败: ${describeError(cause)}`);
    }
  }
  let viaLocator = false;
  let actual: Buffer | undefined;
  try {
    if (elChain !== undefined) {
      if (driver.locatorScreenshot === undefined) {
        return finish(
          "failed",
          "driver 未提供元素级截图能力（locatorScreenshot）",
        );
      }
      viaLocator = true;
      const frames = effectiveFrames(step);
      actual = await limit(
        frames === undefined
          ? driver.locatorScreenshot(elChain)
          : driver.locatorScreenshot(elChain, frames),
      );
    } else {
      actual = await limit(driver.viewportScreenshot());
    }
    if (maskRects.length > 0) {
      // 元素级坐标系平移换算（裁定 4）：mask 矩形按截图坐标系解析
      const shifted =
        elRect !== undefined
          ? maskRects.map((r) => ({
              x: r.x - elRect.x,
              y: r.y - elRect.y,
              width: r.width,
              height: r.height,
            }))
          : maskRects;
      actual = maskRegions(actual, shifted);
    }
    const baseline = await visual.loadBaseline(index);
    if (baseline === null) {
      await visual.saveBaseline(index, actual);
      return finish("passed", "已捕获基线", { screenshot: actual });
    }
    const r = compareVisual({ baseline, actual, maxDiffRatio });
    if (r.kind === "pass") {
      return finish("passed", undefined, { screenshot: actual });
    }
    if (r.kind === "size_mismatch") {
      return finish(
        "failed",
        `基线尺寸过期：${r.baselineSize.w}×${r.baselineSize.h}→${r.actualSize.w}×${r.actualSize.h}`,
        { screenshot: actual },
      );
    }
    await visual.saveDiff(index, r.diffPng).catch(() => {
      // diff 图落盘失败不改写视觉结论（见上注释）；无 diff 图时消费侧
      // 以 diffImageRelPath 缺省感知
    });
    return finish(
      "failed",
      `视觉基线不一致：diff ${formatPercent(r.diffRatio)} > 阈 ${formatPercent(maxDiffRatio)}`,
      { screenshot: actual },
    );
  } catch (cause) {
    if (actual === undefined) {
      // 取图失败分类（裁定 5）：元素定位面 failed（进 heal——自愈上下文
      // 有 aria 可修定位链）；视口截图面 error（基建，现款不动——无
      // outcome screenshot，persist 面 fullPage 存证兜底不触达，防存证
      // 图经「设为新基线」铸成基线，终审 Important-1 污染链）
      return finish(
        viaLocator ? "failed" : "error",
        `视觉步截图失败：${describeError(cause)}`,
      );
    }
    // 比对后段（基线 IO/解码/涂色）异常转 failed——截图已取且为真比对
    // 图，随 outcome 落 screenshot 通道（「设为新基线」数据源合规）
    return finish("failed", describeError(cause), { screenshot: actual });
  }
}

/**
 * expect matcher=ai 分支（AJ22-AJ26，AI 判定批 4——2026-12-31 spec，
 * 2027-01-01 战线收官）：AI 断言步截流面——不触 driver.expect（判定
 * 语义在宿主注入的 judge 端口，裁定 5：core 零模型代码；截图走
 * viewportScreenshot，与视觉分支同源视口图）。
 * - prompt 守（AJ22/AJ24，三处守的驱动侧）：args.prompt 缺失 / 空白串
 *   （trim 后零长）→ failed 固定文案（AI_ASSERT_MISSING_PROMPT_DETAIL）
 *   ——不触截图与 judge、不占计数；
 * - 次数闸（AJ26）：counter 是 run 级计数器（executeSteps 体里建，
 *   每 runTestSteps 一份——不入 RunTestStepsOptions，并发 run 各自
 *   计数；块内子步与顶层步同闸共享同 run 计数）。同 run 超过
 *   AI_ASSERT_MAX_PER_RUN 上限的 ai 步 failed 指明上限且不执行判定；
 *   计数只算真执行（prompt 缺失 / 超限 / 无端口三种 fail 都不占计数）；
 * - 端口缺位（A2，AJ24）：judge 缺省 undefined → failed 固定文案
 *   （AI_ASSERT_UNAVAILABLE_DETAIL）——判 failed 非 error（模型装配是
 *   宿主可缺省态，非基建缺口面；不触截图）；
 * - 判定（AJ24）：judge({ screenshot, prompt }) → verdict pass/fail 经
 *   not 反转（既有 not 语义）；reason 只透传进 detail、前缀 [AI 断言]
 *   pass/fail 都带（计划期裁定——spec §11 回写由收口批做）；
 * - AJ25：judge 抛错（含超时）重试恰 1 次——重截图再调（窗口内页面
 *   状态可能变，新图才有意义）；fail 判定不是异常不重试；两次都抛 →
 *   failed，detail 带异常摘要与「重试」字样。截图失败直接 failed 不
 *   重试（基建面故障非判定异常——重试同图无意义）。
 */
async function runAiExpect(
  step: Extract<UitestStep, { kind: "expect" }>,
  driver: UitestDriver,
  judge: UitestAiJudge | undefined,
  finish: (status: "passed" | "failed", detail?: string) => StepOutcome,
  counter: { count: number },
): Promise<StepOutcome> {
  const prompt = step.args.prompt;
  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    return finish("failed", AI_ASSERT_MISSING_PROMPT_DETAIL);
  }
  if (counter.count >= AI_ASSERT_MAX_PER_RUN) {
    return finish(
      "failed",
      `${AI_ASSERT_DETAIL_PREFIX} 超过单次运行 AI 断言上限（${AI_ASSERT_MAX_PER_RUN}），本步未执行判定`,
    );
  }
  if (judge === undefined) {
    return finish("failed", AI_ASSERT_UNAVAILABLE_DETAIL);
  }
  // 真执行才计数（prompt 缺失 / 超限 / 无端口三种 fail 都不占计数）
  counter.count += 1;
  // AJ25：judge 异常（含超时）重试1 次——重截图再调；fail 判定不是
  // 异常不重试
  let lastCause: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    let screenshot: Buffer;
    try {
      screenshot = await driver.viewportScreenshot();
    } catch (cause) {
      // 截图失败直接 fail 不重试（截图不是 judge 异常——重试同图
      // 无意义，截不出判定窗口）
      return finish(
        "failed",
        `${AI_ASSERT_DETAIL_PREFIX} 截图失败：${describeError(cause)}`,
      );
    }
    try {
      const result = await judge({ screenshot, prompt });
      // not 反转（AJ24 既有语义）：verdict fail + not:true → passed
      const passed = step.not
        ? result.verdict === "fail"
        : result.verdict === "pass";
      return finish(
        passed ? "passed" : "failed",
        `${AI_ASSERT_DETAIL_PREFIX} ${result.reason}`,
      );
    } catch (cause) {
      // 首次异常落袋重试；两轮都抛走循环外的末次异常收口
      lastCause = cause;
    }
  }
  // 两轮判定都抛（轮内的截图失败与 verdict 出口都 return，能走到这里
  // 只有两次 judge 抛错）——failed 带异常摘要与「重试」字样
  return finish(
    "failed",
    `${AI_ASSERT_DETAIL_PREFIX} 判定异常（重试 1 次后仍失败）：${describeError(lastCause)}`,
  );
}

/** 步骤有效限时：未填（或该 kind 无此字段）取 STEP_TIMEOUT_MS */
function stepTimeoutMs(step: UitestStep): number {
  return "timeoutMs" in step && step.timeoutMs !== undefined
    ? step.timeoutMs
    : STEP_TIMEOUT_MS;
}

/**
 * 单步限时 race：驱动调用与超时 Promise 先到先结算；无论谁胜都清掉
 * 定时器（真实环境未清的 30s 定时器会拖住进程退出）。败者若迟到拒绝，
 * 预挂的 no-op catch 兜住防未处理拒绝告警（race 侧仍正常收到拒绝）。
 * budgetCapped=true 时限时由预算余量收紧（非步骤自报 timeoutMs 到期），
 * 超时文案标「预算耗尽」以示成因。
 */
async function raceTimeout<T>(
  call: Promise<T>,
  timeoutMs: number,
  budgetCapped: boolean,
): Promise<T> {
  void call.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          budgetCapped
            ? new Error(`步骤超时（预算耗尽，剩余 ${timeoutMs}ms）`)
            : new Error(`步骤超时（${timeoutMs}ms）`),
        ),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([call, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type ResolvedUrl = { ok: true; url: string } | { ok: false; reason: string };

/**
 * goto 地址解析：相对 url 以 new URL(url, baseUrl) 解析为绝对地址；无
 * baseUrl 且相对 → 直接 failed（文案含 baseUrl，不静默拼 cwd——
 * Review Focus 1）。绝对 url 传入时 baseUrl 被标准库忽略（原样保留）。
 */
function resolveGotoUrl(url: string, baseUrl: string | undefined): ResolvedUrl {
  try {
    return { ok: true, url: new URL(url, baseUrl).href };
  } catch (cause) {
    const reason = describeError(cause);
    return baseUrl === undefined
      ? {
          ok: false,
          reason: `相对 url「${url}」无法解析：用例未配置 baseUrl（${reason}）`,
        }
      : {
          ok: false,
          reason: `url「${url}」以 baseUrl「${baseUrl}」解析失败：${reason}`,
        };
  }
}

/**
 * EN3 原子步骤面：loop/branch 块 kind 在 executeSteps 主循环/块执行内
 * 分流，不经 runStep（单步语义面——driver 六方法不含块 kind）；参数面
 * 收窄为原子 kind 使块 kind 编译期不可达，runStep 的 switch 保持对原子
 * kind 穷举。
 */
type AtomicStep = Exclude<UitestStep, { kind: "loop" } | { kind: "branch" }>;

/**
 * 单步执行：驱动调用异常/超时转该步 failed（detail=原因文案）。有效
 * 限时 = min(步骤自报 timeoutMs，预算余量)——schema 对 timeoutMs 无上
 * 约束（spec 许可覆写），不钳制则单步可无界突破 RUN_BUDGET_MS。
 * PA 批 4c：步开始到结束之间被缺省取消的对话框，在该步通过且自己没有
 * detail 时写进 detail（finish 闭包）——失败步的 detail 是失败原因，不挂。
 */
async function runStep(
  driver: UitestDriver,
  step: AtomicStep,
  index: number,
  opts: RunTestStepsOptions,
  budgetRemaining: number,
  aiCounter: { count: number },
): Promise<StepOutcome> {
  const startedAt = Date.now();
  // 对话框提示的步起点（缓冲末条的序号）：goto 步不取——goto 不挂提示
  const dialogMark = step.kind === "goto" ? undefined : dialogMarkOf(driver);
  const stepLimit = stepTimeoutMs(step);
  const timeoutMs = Math.min(stepLimit, budgetRemaining);
  const budgetCapped = timeoutMs < stepLimit;
  const limit = <T>(call: Promise<T>): Promise<T> =>
    raceTimeout(call, timeoutMs, budgetCapped);
  // expect 步专属限时（Review 终审 I1）：driver expect 自带同界轮询
  // deadline（timeoutMs），末轮探测跨 deadline 产出 diff 迟于 runner 定时
  // 器——期望失败 detail 恒为「步骤超时」系统性失真。非预算钳制时 race
  // 限时加宽限 EXPECT_GRACE_MS：driver deadline 先到携 diff 结算，race
  // 退化为挂死保险；预算钳制时维持钳后值（保「预算耗尽」语义，不加宽）。
  const expectLimit = <T>(call: Promise<T>): Promise<T> =>
    raceTimeout(
      call,
      budgetCapped ? timeoutMs : timeoutMs + EXPECT_GRACE_MS,
      budgetCapped,
    );
  const finish: StepFinish = (status, detail?, extra?): StepOutcome => ({
    index,
    kind: step.kind,
    ...(step.kind === "act" ? { action: step.action } : {}),
    status,
    // PA 批 4c：对话框提示只挂通过步、且不覆盖步自己的 detail（如 not 断言
    // 通过侧保留的 diff、「已捕获基线」）；failed / error 的 detail 是失败原因
    detail:
      status === "passed"
        ? (detail ?? dismissedDialogsSince(driver, dialogMark))
        : detail,
    durationMs: Date.now() - startedAt,
    // EN13 trace（批 5）：步开始时刻与 durationMs 同源同钟（Task 0 项 8
    // 实况裁定——finish 闭包直取 runStep 入口记点，主步/块子步/视觉步
    // 统一获得；durationMs:0 快速路径不经本闭包，无此键）
    startedAt,
    ...extra,
  });
  switch (step.kind) {
    case "goto": {
      const resolved = resolveGotoUrl(step.url, opts.baseUrl);
      if (!resolved.ok) return finish("failed", resolved.reason);
      const target = resolved.url;
      // 安检先于导航：拒绝即 failed（文案=拒绝原因），不触达 driver
      const denied = opts.assertUrl(target);
      if (denied !== null) return finish("failed", denied);
      try {
        await limit(driver.goto(target, timeoutMs));
        // 稳定窗：goto 返回 ≠ 页面可交互，等 GOTO_SETTLE_MS 再放行后续步
        // （仅 goto 分支——act/expect/wait 语义不变；固定时长有界，不入
        // 单步 race，settle 计入步 durationMs 与总预算口径）
        await sleep(GOTO_SETTLE_MS);
        return finish("passed");
      } catch (cause) {
        return finish("failed", describeError(cause));
      }
    }
    case "act":
      try {
        await limit(driver.act(step));
        return finish("passed");
      } catch (cause) {
        return finish("failed", describeError(cause));
      }
    case "extract":
      try {
        const extractValue = await limit(driver.extract(step));
        return finish("passed", undefined, { extractValue });
      } catch (cause) {
        return finish("failed", describeError(cause));
      }
    case "expect":
      // screenshot matcher 截流进视觉分支（不触 driver.expect——五定向
      // 探测面不含视觉语义，R24/R42）
      if (step.matcher === "screenshot") {
        return runVisualExpect(step, index, opts.visual, driver, limit, finish);
      }
      // AJ 批 4（2026-12-31 spec）：ai matcher 同款截流进 AI 断言分支
      // （判定语义在注入的 judge 端口、截图走视口图；prompt 守、次数闸
      // 与 AJ25 重试收口都在 runAiExpect——run 级计数器 aiCounter 由
      // executeSteps 体里建、逐 runTestSteps 一份，不入 options）
      if (step.matcher === "ai") {
        return runAiExpect(step, driver, opts.judge, finish, aiCounter);
      }
      try {
        const r = await expectLimit(driver.expect(step));
        // not:true 语义反转在 runner 层（Review Focus 2）——diff 仍描述
        // 正向匹配，原样保留进 detail（通过侧也可见）
        const passed = step.not ? !r.passed : r.passed;
        const detail =
          r.diff || (passed ? undefined : "断言失败（driver 未提供 diff）");
        return finish(passed ? "passed" : "failed", detail);
      } catch (cause) {
        return finish("failed", describeError(cause));
      }
    case "wait":
      try {
        await limit(driver.wait(step));
        return finish("passed");
      } catch (cause) {
        return finish("failed", describeError(cause));
      }
    case "screenshot":
      try {
        const screenshot = await limit(driver.screenshot(step.note));
        return finish("passed", undefined, { screenshot });
      } catch (cause) {
        return finish("failed", describeError(cause));
      }
  }
}

/**
 * DR 批 3 Task 1（DR74 / 裁定 B3-2）：每步截图的「补不补」判定——通过 /
 * 失败 / 异常且没带 screenshot 的结果才补。四种不补：
 * - 开关没开（opts.stepScreenshots 缺省 / 非 true——零调用零行为变化）；
 * - 已带 screenshot（screenshot 步、视觉断言步成败落图与比对后段异常
 *   落图）——自带截图的不再补；
 * - status 为 skipped（skipped 补标）；
 * - 视觉断言步（expect + matcher screenshot）——它自己管截图，取不到图
 *   时不落图：防「设为新基线」拿到一张不是比对用的图。
 */
function needsStepScreenshot(
  step: AtomicStep,
  outcome: StepOutcome,
  opts: RunTestStepsOptions,
): boolean {
  if (opts.stepScreenshots !== true || outcome.screenshot !== undefined) {
    return false;
  }
  if (outcome.status === "skipped") return false;
  return !(step.kind === "expect" && step.matcher === "screenshot");
}

/** 补图窗内被缺省取消的对话框挂到通过步（不覆盖步自己的 detail——与
 *  runStep 的 finish 闭包同一套算法，DR 批 3 终审修复波 F-03） */
function withDismissedInShotWindow(
  driver: UitestDriver,
  mark: number | undefined,
  outcome: StepOutcome,
): StepOutcome {
  return outcome.status === "passed" && outcome.detail === undefined
    ? { ...outcome, detail: dismissedDialogsSince(driver, mark) }
    : outcome;
}

/**
 * DR 批 3 Task 1（DR74 / 裁定 B3-2）：每步截图——给 runStep 产出的结果补
 * 一张视口图（driver.viewportScreenshot()）挂到 outcome screenshot。适用面：
 * - 只给 runStep 产出的结果补：顶层步与块内子步（executeSteps 的两个
 *   调用点各套一层）；块汇总行、插值失败的占位、loop over 不是数组的
 *   占位、skipped 补标都不经本函数；补不补由 needsStepScreenshot 判定
 *   （自带截图的不再补、视觉断言步不补）；
 * - 补图限时 STEP_SCREENSHOT_TIMEOUT_MS（raceTimeout，budgetCapped 恒
 *   false——不受步骤预算钳制，超时文案不标「预算耗尽」）；到时或抛错
 *   只少一张图：这一步的结论（status / detail）不动、后续步照常执行；
 * - 补图等掉的时间计入该步 durationMs——成功、回空图（png 为空或零
 *   字节，不挂图）、超时或抛错三个出口对称（withElapsed）；startedAt 不动、
 *   durationMs 加长，trace 的步区间 [startedAt, startedAt + durationMs) 盖住
 *   补图窗；运行耗时（宿主按 durationMs 汇总）与预算（executeSteps 的墙钟）
 *   都计入这段等待，与 startedAt 是否移动无关；
 * - 补图窗内的对话框提示（DR 批 3 终审修复波 F-03）：runStep 的 finish 闭包
 *   在步动作结束那一刻算「被缺省取消的对话框」，补图在其后、下一步的标记
 *   在它自己开始时取——落在补图窗内的框原本两步都不提示。这里补图前对
 *   非 goto 步取标记（dialogMarkOf，与 runStep 同口径）、补图后给通过且没有
 *   detail 的结果补挂 dismissedDialogsSince（与 finish 同一套算法）；下一步的
 *   标记已盖住这些条目，不会重复报。
 */
async function attachStepScreenshot(
  driver: UitestDriver,
  step: AtomicStep,
  outcome: StepOutcome,
  opts: RunTestStepsOptions,
): Promise<StepOutcome> {
  if (!needsStepScreenshot(step, outcome, opts)) return outcome;
  const startedAt = Date.now();
  // 补图窗的对话框提示起点（与 runStep 同口径：goto 步不取）
  const dialogMark = step.kind === "goto" ? undefined : dialogMarkOf(driver);
  /** 等掉的时间计入该步 durationMs——成功 / 空图 / 超时或抛错三个出口共用 */
  const withElapsed = (o: StepOutcome): StepOutcome => ({
    ...o,
    durationMs: o.durationMs + (Date.now() - startedAt),
  });
  /** 三个出口共用的收口：计时 + 补图窗内的对话框提示 */
  const settle = (o: StepOutcome): StepOutcome =>
    withDismissedInShotWindow(driver, dialogMark, withElapsed(o));
  try {
    const png = await raceTimeout(
      driver.viewportScreenshot(),
      STEP_SCREENSHOT_TIMEOUT_MS,
      false,
    );
    if (!png || png.length === 0) return settle(outcome);
    return settle({ ...outcome, screenshot: png });
  } catch {
    return settle(outcome); // 超时或抛错：只少一张图，这一步的结论不动
  }
}

/**
 * EN3 块执行结论（EN1 stopOnFailure 判定面）："failed"/"error" 时
 * failed/runError 已在块内就地置位；"error"（含块内预算断路）恒停，
 * "failed" 由主循环按 opts.stopOnFailure 决定续停。
 */
type BlockVerdict = "ok" | "failed" | "error";

/**
 * 顺序执行步骤数组（主体，由 runTestSteps 包裹）：
 * - 失败续停（EN1 stopOnFailure）：缺省 true 失败即停——failed 步之后
 *   全部标 skipped，status:"failed"；false 时 failed 步（含插值失败/
 *   块内子步失败）继续收集全部失败；error 步与预算断路恒停；
 * - vars 数据流（EN2）：每步先 interpolateStep 以运行时变量池插值，
 *   插值失败（UitestVarError 指名等）当步 failed 且不触达 driver；
 *   extract passed 产出注入池供后续步消费（变量名 = 插值后的 name）；
 * - 块执行（EN3）：loop/branch 在插值后分流进块执行闭包（不经
 *   runStep），子步 outcome 平铺（index=父步 index，detail 前缀块标
 *   签），块全过补 passed 摘要；子步 failed/error 恒停块（块内语义
 *   不变，块失败不补块级失败 outcome——失败子步已在表），外层主步序
 *   列按块结论收口：error 恒停，failed 按 stopOnFailure 续停；
 * - 预算双闸：每步之前查总时长，超 RUN_BUDGET_MS → 余步 skipped +
 *   status:"error"（error 带原因文案）；每步有效限时钳到预算余量——
 *   单步最晚在预算边界被超时叫停（failed，detail 标「预算耗尽」），
 *   不能无界突破；全步跑完但总时长仍超预算同样按 error 上报（brief：
 *   run 总时长超 RUN_BUDGET_MS → status:"error"）；
 * - 基建回调抛错按运行级 error 处理（驱动调用异常已在 runStep 内转为
 *   该步 failed，不进此分支；skipped 补标阶段 onStep 抛错则直接向外
 *   传播——由 runTestSteps 的 finally 保证 onDispose 先行回收）；
 * - 每步截图（DR74）：opts.stepScreenshots 打开时 runStep 的产出经
 *   attachStepScreenshot 补一张视口图（适用面见该函数头注）——补图发生
 *   在步结果产出之后、下一步开始之前，补图耗时进该步 durationMs 与
 *   预算；缺省不开零行为变化。
 */
async function executeSteps(
  driver: UitestDriver,
  steps: UitestStep[],
  opts: RunTestStepsOptions,
): Promise<{
  status: "passed" | "failed" | "error";
  outcomes: StepOutcome[];
  error?: string;
}> {
  const outcomes: StepOutcome[] = [];
  const startedAt = Date.now();
  let executedEnd = 0; // 已产出 outcome 的步数（含失败/超时步）
  let failed = false;
  let runError: string | undefined;
  // AJ26（批 4）：run 级 AI 断言计数器——runAiExpect 的次数闸计数面
  // （executeSteps 每 runTestSteps 恰调一次 → 每 run 一份；不入
  // RunTestStepsOptions——并发 run 各自计数；块内子步与顶层步共享同
  // run 计数）。计数只算真执行：prompt 缺失 / 超限 / 无端口的步不占
  const aiCounter = { count: 0 };
  // EN1：显式开关缺省 true——undefined 等均按即停（!== false 判定）
  const stopOnFailure = opts.stopOnFailure !== false;
  // EN2 运行时变量池：opts.vars 作初始值（浅拷贝隔离宿主入参——池内
  // extract 注入不得回流宿主层）
  const runtimeVars: InterpVars = { ...(opts.vars ?? {}) };
  /** outcome 落表 + onStep 回调单点（主步/块子步/块摘要共用） */
  const emit = (outcome: StepOutcome): void => {
    outcomes.push(outcome);
    opts.onStep?.(outcome);
  };

  /**
   * EN3 loop 执行：over（池中 string[] 直用；字符串 JSON.parse 得
   *  string[] 亦用——extract 注入的数组以 JSON 串形态入池，Task 5 评审
   *  传导裁定）或 count 驱动轮次；as 缺省 item（count 模式注入轮次序号
   *  字符串，over 模式注入元素值）。子步失败/error 恒停块（块语义），
   *  外层续停由主循环按块结论收口（EN1：error 恒停，failed 按
   *  stopOnFailure 续停）。返回 BlockVerdict——"failed"/"error" 时
   *  failed/runError 已就地置位；块全过补一条 passed 摘要 outcome
   * （「共 N 轮」，durationMs 以块首起算）。
   */
  const runLoop = async (
    step: Extract<UitestStep, { kind: "loop" }>,
    stepIndex: number,
  ): Promise<BlockVerdict> => {
    const blockStart = Date.now();
    let iterations: string[];
    if (step.over !== undefined) {
      const v = Object.hasOwn(runtimeVars, step.over)
        ? runtimeVars[step.over]
        : undefined;
      let items: string[] | undefined;
      if (Array.isArray(v)) {
        items = v;
      } else if (typeof v === "string") {
        try {
          const parsed: unknown = JSON.parse(v);
          if (
            Array.isArray(parsed) &&
            parsed.every((item) => typeof item === "string")
          ) {
            items = parsed;
          }
        } catch {
          // 非 JSON 串 → 按非数组值统一走下方失败文案
        }
      }
      if (items === undefined) {
        emit({
          index: stepIndex,
          kind: "loop",
          status: "failed",
          detail: `loop over「${step.over}」不是已定义的字符串数组`,
          durationMs: 0,
        });
        failed = true;
        return "failed";
      }
      iterations = items;
    } else {
      // over/count 二选一由 schema refine 守卫；防御缺 count → 0 轮直通
      iterations = Array.from({ length: step.count ?? 0 }, (_, n) => String(n));
    }
    const asName = step.as ?? "item";
    for (let n = 0; n < iterations.length; n++) {
      runtimeVars[asName] = iterations[n];
      const verdict = await runBlockSteps(
        step.steps,
        stepIndex,
        `${asName}=${iterations[n]}`,
      );
      if (verdict !== "ok") return verdict;
    }
    emit({
      index: stepIndex,
      kind: "loop",
      status: "passed",
      detail: `共 ${iterations.length} 轮`,
      durationMs: Date.now() - blockStart,
    });
    return "ok";
  };

  /**
   * EN3 branch 执行：condition 四 op——exists 按变量定义判定（left 为
   *  ${var} 整体形态且不插值——空串值也算已定义，与 interpolateStep 的
   *  exists 臂不插值口径对齐）；eq/neq/contains 直接比较**已插值**的
   *  left/right（插值单遍发生在上游——主循环/块内分流前的
   *  interpolateStep；此处不二次展开：变量值含字面 ${} 时原样参与比较，
   *  与 goto/act/expect/wait 单遍插值语义一致；条件引用未定义变量的
   *  failed 指名也在上游插值面统一收口）。命中走 then、未命中走 else
   *  （缺省空块=直通）。返回 BlockVerdict；"ok" 全过补 passed 摘要
   *  （「命中 then/else 分支」）。
   */
  const runBranch = async (
    step: Extract<UitestStep, { kind: "branch" }>,
    stepIndex: number,
  ): Promise<BlockVerdict> => {
    const blockStart = Date.now();
    const c = step.condition;
    let hit: boolean;
    if (c.op === "exists") {
      const m = /^\$\{(\w+)\}$/.exec(c.left);
      hit =
        m !== null &&
        Object.hasOwn(runtimeVars, m[1]) &&
        runtimeVars[m[1]] !== undefined;
    } else {
      const left = c.left;
      const right = c.right ?? "";
      hit =
        c.op === "eq"
          ? left === right
          : c.op === "neq"
            ? left !== right
            : left.includes(right);
    }
    const verdict = await runBlockSteps(
      hit ? step.then : (step.else ?? []),
      stepIndex,
      `branch:${c.op}`,
    );
    if (verdict !== "ok") return verdict;
    emit({
      index: stepIndex,
      kind: "branch",
      status: "passed",
      detail: `命中 ${hit ? "then" : "else"} 分支`,
      durationMs: Date.now() - blockStart,
    });
    return "ok";
  };

  /**
   * EN3 块内子步执行（loop 体 / branch then/else 共用）：逐子步预算闸
   * →插值→分流（原子步 runStep；嵌套 loop/branch 递归块执行——
   * schemaDepth ≤2 守卫下的合法形态），子步 outcome 平铺（index=父步
   * index，detail 前缀 `[label] `——passed 无 detail 不加前缀）。返回
   * BlockVerdict："failed"/"error" = 块已停（子步 failed/error 或预算
   * 断路——failed/runError 已就地置位，调用方只须停块；外层按 EN1 收
   * 口——error 恒停，failed 按 stopOnFailure 续停）；"ok" = 块全过。
   */
  const runBlockSteps = async (
    block: UitestStep[],
    stepIndex: number,
    label: string,
  ): Promise<BlockVerdict> => {
    for (const sub of block) {
      const elapsed = Date.now() - startedAt;
      if (elapsed > RUN_BUDGET_MS) {
        // 同主循环预算断路：runError 置位（run 以 error 收口），该子步
        // skipped 占位；余下子步无 outcome（与子步失败停块同口径），未
        // 执行的主步由外层补标循环收口
        runError = `运行超预算：已耗时 ${elapsed}ms，超过 RUN_BUDGET_MS 上限 ${RUN_BUDGET_MS}ms`;
        emit({
          index: stepIndex,
          kind: sub.kind,
          ...(sub.kind === "act" ? { action: sub.action } : {}),
          status: "skipped",
          durationMs: 0,
        });
        return "error";
      }
      // 初值无谓赋值（no-useless-assignment）：catch 恒 return，try 首
      // 语句无条件赋值——TS 定赋分析可通过，target 不会被读未赋值
      let target: UitestStep;
      try {
        target = interpolateStep(sub, runtimeVars);
      } catch (cause) {
        const detail =
          cause instanceof UitestVarError
            ? cause.message
            : `步骤插值失败：${describeError(cause)}`;
        emit({
          index: stepIndex,
          kind: sub.kind,
          ...(sub.kind === "act" ? { action: sub.action } : {}),
          status: "failed",
          detail: `[${label}] ${detail}`,
          durationMs: 0,
        });
        failed = true;
        return "failed";
      }
      if (target.kind === "loop" || target.kind === "branch") {
        const nestedVerdict =
          target.kind === "loop"
            ? await runLoop(target, stepIndex)
            : await runBranch(target, stepIndex);
        if (nestedVerdict !== "ok") return nestedVerdict;
        continue;
      }
      const outcome = await attachStepScreenshot(
        driver,
        target,
        await runStep(
          driver,
          target,
          stepIndex,
          opts,
          RUN_BUDGET_MS - elapsed,
          aiCounter,
        ),
        opts,
      );
      // extract 数据流注入（EN2 同语义下沉块内）：子步 extract 产出同
      // 样入池，供同块后续子步与后续主步消费（变量名 = 插值后 name）
      if (
        outcome.status === "passed" &&
        target.kind === "extract" &&
        outcome.extractValue !== undefined
      ) {
        const v = outcome.extractValue;
        runtimeVars[target.name] =
          typeof v === "string" ? v : JSON.stringify(v);
      }
      const labeled: StepOutcome =
        outcome.detail !== undefined
          ? { ...outcome, detail: `[${label}] ${outcome.detail}` }
          : outcome;
      emit(labeled);
      // error 子步（基建/宿主设施类）与 failed 同停块，run 以 error 收
      // 口且文案 = 子步 detail（含块标签前缀）——与主步 error 语义对齐
      if (outcome.status === "error") {
        runError = labeled.detail ?? "步骤 error 未提供文案";
        return "error";
      }
      if (outcome.status === "failed") {
        failed = true;
        // EN11 失败步 aria 补捕（裁定 3 双点之二——块内子步）：就地写
        // 入已落表的 labeled（emit 以引用 push，detail 前缀副本即表内
        // 对象）；替身无面跳过；捕获失败降级 undefined（不掩盖原失败
        // 语义）；截断/超时在 driver 实现内
        if (driver.ariaSnapshot !== undefined) {
          labeled.ariaSnapshot = await captureStepAria(driver, target);
        }
        return "failed";
      }
    }
    return "ok";
  };

  try {
    for (let i = 0; i < steps.length; i++) {
      const elapsed = Date.now() - startedAt;
      if (elapsed > RUN_BUDGET_MS) {
        runError = `运行超预算：已耗时 ${elapsed}ms，超过 RUN_BUDGET_MS 上限 ${RUN_BUDGET_MS}ms`;
        break;
      }
      // EN2 逐步插值：插值失败当步 failed 非 error（引用错误属用例面
      // 缺陷，不触达 driver、不进 heal 误标面）；EN1：stopOnFailure=
      // false 时续跑后续步（failed 面统一，error 恒停语义不涉此分支）
      let current = steps[i];
      try {
        current = interpolateStep(current, runtimeVars);
      } catch (cause) {
        const detail =
          cause instanceof UitestVarError
            ? cause.message
            : `步骤插值失败：${describeError(cause)}`;
        // act 步补 action（Task 5 评审传导：与 runStep finish/skipped
        // 补标两处 act outcome 形态对称）
        emit({
          index: i,
          kind: current.kind,
          ...(current.kind === "act" ? { action: current.action } : {}),
          status: "failed",
          detail,
          durationMs: 0,
        });
        executedEnd = i + 1;
        failed = true;
        // 开关两态都不得再执行原步：outcome 已产出，fall-through 会以未
        // 插值原步进 runStep（driver 收到 ${var} 字面量 + index=该步的
        // 重复 outcome，破坏 outcomes 与 steps 等长对齐不变式）——false
        // 续跑的是后续步（continue），true 随 break 收口
        if (stopOnFailure) break;
        continue;
      }
      // EN3 块 kind 分流：loop/branch 不进 runStep（单步语义面），块执
      // 行闭包复用同池 runtimeVars；executedEnd 先行更新——块内子步
      // outcome 逐个落表，onStep 抛错走运行级 error 时不被补标循环对
      // 父步重复标记
      if (current.kind === "loop" || current.kind === "branch") {
        executedEnd = i + 1;
        const verdict =
          current.kind === "loop"
            ? await runLoop(current, i)
            : await runBranch(current, i);
        // 块内 failed/error 已由块执行就地置位（块失败不补块级失败
        // outcome——失败子步 outcome 已在表）；error（含块内预算断路）
        // 恒停，failed 按 stopOnFailure 续停（块内停块语义不变）
        if (verdict === "error") break;
        if (verdict === "failed" && stopOnFailure) break;
        continue;
      }
      const outcome = await attachStepScreenshot(
        driver,
        current,
        await runStep(
          driver,
          current,
          i,
          opts,
          RUN_BUDGET_MS - elapsed,
          aiCounter,
        ),
        opts,
      );
      // extract 数据流注入（EN2）：passed 且产出非 undefined → 变量池
      // （变量名 = 插值后的 extract.name；非字符串产出 JSON 序列化）
      if (
        outcome.status === "passed" &&
        current.kind === "extract" &&
        outcome.extractValue !== undefined
      ) {
        const v = outcome.extractValue;
        runtimeVars[current.name] =
          typeof v === "string" ? v : JSON.stringify(v);
      }
      outcomes.push(outcome);
      executedEnd = i + 1;
      // onStep 抛错按运行级 error 处理（executedEnd 先行更新，避免该步
      // 被重复补标为 skipped）
      opts.onStep?.(outcome);
      // error 步（基建/宿主设施类）恒停（EN1：failed 可按 stopOnFailure
      // 续跑收集全部失败，error 不然——基建故障无继续意义），run 以
      // error 收口且 error 文案 = 步 detail 逐字（spec §3.1）——不进 heal
      // 链；detail 缺失走兜底文案（防 run.error 塌缩 undefined → status 判
      // passed，台账 T2 复审②——当前唯一 error 产源恒带 detail，兜底
      // 为未来 error 产源守住语义）
      if (outcome.status === "error") {
        runError = outcome.detail ?? "步骤 error 未提供文案";
        break;
      }
      if (outcome.status === "failed") {
        failed = true;
        // EN11 失败步 aria 补捕（裁定 3 双点之一）：失败瞬间的页面
        // 状态；替身无面跳过；捕获失败降级 undefined（不掩盖原失败
        // 语义）；截断/超时在 driver 实现内
        if (driver.ariaSnapshot !== undefined) {
          outcome.ariaSnapshot = await captureStepAria(driver, current);
        }
        if (stopOnFailure) break;
      }
    }
  } catch (cause) {
    runError = `运行异常中断：${describeError(cause)}`;
  }
  for (let i = executedEnd; i < steps.length; i++) {
    const step = steps[i];
    const skipped: StepOutcome = {
      index: i,
      kind: step.kind,
      ...(step.kind === "act" ? { action: step.action } : {}),
      status: "skipped",
      durationMs: 0,
    };
    outcomes.push(skipped);
    opts.onStep?.(skipped);
  }
  let status: "passed" | "failed" | "error";
  if (failed) {
    status = "failed";
  } else if (runError !== undefined) {
    status = "error";
  } else {
    const elapsed = Date.now() - startedAt;
    if (steps.length > 0 && elapsed > RUN_BUDGET_MS) {
      runError = `运行超预算：总耗时 ${elapsed}ms，超过 RUN_BUDGET_MS 上限 ${RUN_BUDGET_MS}ms`;
      status = "error";
    } else {
      status = "passed";
    }
  }
  return {
    status,
    outcomes,
    ...(runError !== undefined ? { error: runError } : {}),
  };
}

/** 入口（T8 工具组/T9 重放消费）：执行主体外包一层 dispose 保障 */
export async function runTestSteps(
  driver: UitestDriver,
  steps: UitestStep[],
  opts: RunTestStepsOptions,
): Promise<{
  status: "passed" | "failed" | "error";
  outcomes: StepOutcome[];
  error?: string;
}> {
  try {
    // EN7 网络桩注册（批 2 Task 4）：driver 消费前置、vars 池创建之前；
    // 抛错点仍在 finally 保障内——onDispose 照常回收，宿主 catch 转
    // run error（非步级 failed 不进 heal 链）
    if (opts.netMocks !== undefined && opts.netMocks.length > 0) {
      if (driver.applyNetMocks === undefined) {
        throw new Error(
          "宿主未提供网络桩设施（netMocks 规则未生效将致断言假绿，拒绝执行）",
        );
      }
      await driver.applyNetMocks(opts.netMocks);
    }
    return await executeSteps(driver, steps, opts);
  } finally {
    if (opts.onDispose) {
      try {
        await opts.onDispose();
      } catch {
        // 回收失败不改写运行结论（结果已在返回路上）
      }
    }
  }
}

/**
 * EN13 trace 步结构（批 5 裁定 3）：StepOutcome 的 trace 视图——可选
 * 字段缺席不落键（action 仅 act 步、detail/startedAt/ariaSnapshot 按
 * outcome 实际携带）；network 为时间区间归属子集的**复制**数组（非引
 * 用——读侧零计算；条目对象本身共享，落盘 JSON.stringify 无差别）。
 */
export interface UitestTraceStep {
  index: number;
  kind: string;
  action?: string;
  status: string;
  detail?: string;
  durationMs: number;
  startedAt?: number;
  /** 失败步既有 aria 摘要——组装侧按 TRACE_ARIA_MAX 再截断 */
  ariaSnapshot?: string;
  network: NetworkEntry[];
}

/**
 * EN13 trace 顶层结构（批 5 裁定 3）：run 终态文件
 * uitest/runs/<runId>/trace.json 的组装形。runId/caseId 收宽
 * string | number（Task 0 D1——桌面自增数字、server uuid 字符串，
 * JSON 落盘双端同形）；network 为全量缓冲快照、networkBuffered 标注
 * 缓冲条数即全量上限（环形缓冲 NETWORK_BUFFER_MAX=500 有界——被挤掉
 * 的最旧条目无数据源不标 dropped，轻量版边界，裁定 9）。
 */
export interface UitestTrace {
  version: 1;
  runId: string | number;
  caseId: string | number;
  finishedAt: number;
  /** 按 outcomes 序（含 skipped 占位） */
  steps: UitestTraceStep[];
  network: NetworkEntry[];
  networkBuffered: number;
}

/** EN13 aria 摘要 trace 侧截断上限（driver 16KB 捕获基础上再截半——
 *  批 5 裁定 4） */
export const TRACE_ARIA_MAX = 8192;

/** aria 超 TRACE_ARIA_MAX 截到上限并尾部标注（恰在上限内原样） */
function truncateAria(aria: string): string {
  return aria.length > TRACE_ARIA_MAX
    ? `${aria.slice(0, TRACE_ARIA_MAX)}…（截断）`
    : aria;
}

/**
 * EN13 trace 组装纯函数（批 5 裁定 5）：归属/截断/结构单源 core，宿主
 * 只做 IO（driver.network() 取缓冲 + 落盘 + traceRead 读通道）。归属
 * 语义（裁定 2）：步区间 [startedAt, startedAt + durationMs) 含首不
 * 含尾，e.ts 落区间归该步；无 startedAt 的步（skipped/插值失败等
 * durationMs:0 快速路径与块摘要）归属空数组；区间外条目（首步前/步间
 * 空隙/run 尾）不归任何步但仍在顶层 network 全量快照。entries 先按
 * ts 稳定排序（Playwright requestfinished 配对序理论上有序——排序兜
 * 底，入参数组不被就地改写），归属单遍双指针（outcomes 执行序即
 * startedAt 非降序、区间互不重叠——runStep 串行记点保证）。
 * finishedAt 由宿主注入 Date.now()（纯函数性——同入参两次调用 deep
 * equal，无隐藏时钟）。
 */
export function buildUitestTrace(
  runId: string | number,
  caseId: string | number,
  outcomes: StepOutcome[],
  networkEntries: NetworkEntry[],
  finishedAt: number,
): UitestTrace {
  const sorted = [...networkEntries].sort((a, b) => a.ts - b.ts);
  let cursor = 0;
  const steps: UitestTraceStep[] = outcomes.map((outcome) => {
    const step: UitestTraceStep = {
      index: outcome.index,
      kind: outcome.kind,
      ...(outcome.action !== undefined ? { action: outcome.action } : {}),
      status: outcome.status,
      ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
      durationMs: outcome.durationMs,
      ...(outcome.startedAt !== undefined
        ? { startedAt: outcome.startedAt }
        : {}),
      ...(outcome.ariaSnapshot !== undefined
        ? { ariaSnapshot: truncateAria(outcome.ariaSnapshot) }
        : {}),
      network: [],
    };
    if (outcome.startedAt === undefined) return step;
    // 区间前条目（首步前/前序区间右开边界外的空隙）不属本步——跳过
    while (cursor < sorted.length && sorted[cursor].ts < outcome.startedAt) {
      cursor++;
    }
    const end = outcome.startedAt + outcome.durationMs;
    while (cursor < sorted.length && sorted[cursor].ts < end) {
      step.network.push(sorted[cursor]);
      cursor++;
    }
    return step;
  });
  return {
    version: 1,
    runId,
    caseId,
    finishedAt,
    steps,
    network: sorted,
    networkBuffered: sorted.length,
  };
}
