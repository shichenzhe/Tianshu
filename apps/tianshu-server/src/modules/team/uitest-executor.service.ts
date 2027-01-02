/**
 * uitest 四期三线 server 执行器（spec 2026-11-29 §5/R97，Task 2）：中心
 * 用例库重放的执行语义与 FIFO 队列——数据层在 T1 UitestRunRepository，
 * 通道/capability 归 T3（本服务由 T3 装配进 module）。
 *
 * - 执行语义（runOnce）：getCase → parseSteps（快照内容坏上抛，不落行，
 *   照桌面 replayCase 先例）→ FG 批混版本守卫 assertRunnableOnThisRuntime
 *   （运行时 core 不认得 frames 而用例带 frames 同样上抛不落行——防陈旧
 *   core dist 剥 frames 落主 frame 假绿）→ parseCaseConfig（工程版批 1
 *   EN1：configJson 坏同口径先于 run 行上抛）→ 凭据（credentialRef 有则
 *   VaultService.get 解封注入 storageState；解封/JSON 校验失败**硬失败不
 *   落行上抛**——评审 I1：无人值守匿名降级把基建故障伪装成登录墙测试
 *   失败污染团队回归台账；明文只在内存流转不入日志/台账/错误响应——
 *   R91/Review Focus 4）→
 *   chromium launch（browser-supply 解析：env > cached > downloaded >
 *   channel；downloaded/channel 降级档记 warn 带实际路径/channel——评审
 *   I2/桌面 T6 review 点名项：视觉基线绑定浏览器，静默漂移污染比对）→
 *   makePlaywrightDriver → core runTestSteps（EN2 vars 三层合并注入 +
 *   EN1 stopOnFailure 透传——桌面 replayCase Task 11 同构；视觉上下文：
 *   基线
 *   uitest/baselines/<centralCaseId>/step-<n>@<w>x<h>.png（批 4 EN12：
 *   viewport 归属恒 CONTEXT_VIEWPORT；读侧旧名 step-<n>.png 回退）、
 *   diff/截图落
 *   uitest/runs/<runId>/，数据根 uitest/ 子树按 centralId 键控——R90）→
 *   逐步 appendStep + finishRun；中心用例不存在（404 语义）→ 不落 run
 *   行直接上抛（批语义全缺硬停判定用）；EN5 datasets 每行/EN6 retry 每
 *   attempt 各自独立 run 行与浏览器会话（runOnceLocked 外围组装，桌面
 *   逐字对齐）；
 * - R97 并发：v1 全局单浏览器 FIFO 排队——enqueue 受理面返回 boolean
 *   （批 7 竞态修复）：同 centralCaseId+triggerType in-flight（含排队中）
 *   去重命中返回 false，controller 据此显式 409（不再静默吞）；TestRun 行
 *   锁获取后（浏览器会话在手）才落（排队不进台账，防僵尸 running 行）；
 *   onModuleInit 启动装配：运行时 core 自检（warnIfRuntimeCoreStale，FG
 *   批——不认得 frames 只在这里告警一次）+ failStaleRunning("进程重启
 *   中断")扫行 + dequeue 循环（onModuleDestroy 置停——队列中未起跑项
 *   随进程退出丢弃，无台账残留）；队内执行错误只记日志不外抛（受理即
 *   返回，runList 见行为准）；不并发多浏览器（YAGNI，⑤ 之后再议）；
 * - 视觉三态语义在 core runner（first-run 捕获=passed；size mismatch=
 *   failed；截图失败=step error 且基线不写——Review Focus 2），本层只
 *   供宿主文件 IO 面；persist 面照桌面 persistUitestOutcomes：视觉 expect
 *   步成败均归档视口图（「设为新基线」数据源 R29①）、failed 步强制
 *   fullPage 存证（取图失败仅缺 relPath 不拦当步）、screenshot 步产物归
 *   档——存证在 persist 阶段故会话收口放其后（失败步截图依赖 page 仍活）；
 *   createRun 后任一环中断 best-effort 把 run 收口 error（防悬挂 running）。
 * - 终态通知（四期五线通知关注 spec 2026-11-30）：成功/捕获两挂点在
 *   finishRun 后经 notifyFinished 发布 uitestRun.finished（受众
 *   computeAudience 单源、空受众不发、publish 异常吞掉+warn；启动扫行
 *   failStaleRunning 不发布——R108 运维事件非测试信号）。
 * - EN13 trace 轻量版（工程版批 5）：每执行单元 run 终态经 core
 *   buildUitestTrace 组装落 uitest/runs/<runId>/trace.json（归属/截断/
 *   结构单源 core——宿主只做 IO：network 缓冲现取+落盘+独立
 *   run-trace-read 端点读；落盘失败吞错不掩 run 结论）。
 * launch/resolveBinary 经 deps 注入可测（fake browser page 不起真浏览器
 * ——真浏览器面留 T5 E2E）；session/page 面与 core PlaywrightPageLike 对齐。
 */
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContextOptions } from 'playwright-core';
import {
  assertUrl,
  baselineFileName,
  buildUitestTrace,
  harToNetMocks,
  makePlaywrightDriver,
  mergeVars,
  parseCaseConfig,
  parseSteps,
  runTestSteps,
} from '@tianshu/core';
import type {
  PlaywrightPageLike,
  StepOutcome,
  UitestCaseConfig,
  UitestNetMock,
  UitestStep,
  VisualContext,
} from '@tianshu/core';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import type { UitestRunFinishedPayload } from '@tianshu/protocol';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import type { UitestReplaySummary } from '../automation/uitest-batch';
import { CentralCaseService } from './central-case.service';
import {
  resolveBrowserSupply,
  type BrowserLaunchOptions,
  type BrowserResolution,
} from './uitest-browser-supply';
import { TeamFollowService } from './team-follow.service';
import {
  assertRunnableOnThisRuntime,
  warnIfRuntimeCoreStale,
} from './uitest-step-features';
import { UitestRunRepository } from './uitest-run.repository';
import { VaultService, VaultKeyMismatchError } from './vault.service';

/** 执行请求（R100：caseRun=manual 单跑；调度批成员=schedule 带批跑关联；
 *  varsOverride（工程版批 1 EN2）=触发面变量覆盖层——调度批透传
 *  （uitestTargetJson → batch replay opts → 此处），runTestSteps vars
 *  最上层（后层胜）；harReplayPath（工程版批 2 EN8）=HAR 回放临时注入面
 *  ——读盘经 harToNetMocks 转 netMocks 并入（不写回中心用例
 *  configJson），桌面 replayCase 入参对称 */
export interface ExecuteRequest {
  centralCaseId: string;
  triggeredByMemberId: string;
  triggerType: 'manual' | 'schedule';
  automationRunId?: number;
  varsOverride?: Record<string, string>;
  harReplayPath?: string;
}

/** 浏览器会话面：page（core driver 消费）+ 收口（page/context/browser） */
export interface UitestSession {
  page: PlaywrightPageLike;
  close(): Promise<void>;
}

/** 测试 seam：resolveBinary/launch 可注入替身（缺省真实供给链+playwright） */
export interface UitestExecutorDeps {
  resolveBinary?: () => Promise<BrowserResolution>;
  launch?: (opts: BrowserLaunchOptions) => Promise<UitestSession>;
}

/** in-flight 去重键（同任务=centralCaseId+triggerType；照 automation
 *  inflight 先例语义，R97「含排队中」） */
function inflightKey(req: ExecuteRequest): string {
  return `${req.centralCaseId}:${req.triggerType}`;
}

/** 未知异常转可读文案 */
function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** 步骤标题合成（stepTitle 列读面，批 7 源化）：以 outcome 为源——act 带
 *  动作、其余 kind 原样；expect 的 matcher 不在 outcome 字段（core
 *  StepOutcome 无此键），顶层步经 steps[] index 对位取 matcher（对位
 *  准确），块内 expect 子步对位到块步（EN3 平铺 index=父步 index）降级
 *  裸 'expect'。旧快照对位法把块子步标题恒推成父块名（「loop 子步恒
 *  title loop」缺陷根源）；outcome.kind 恒在，step-<n> fallback 不再需要 */
function stepTitleOf(
  step: UitestStep | undefined,
  outcome: StepOutcome,
): string {
  if (outcome.kind === 'act' && outcome.action !== undefined) {
    return `act:${outcome.action}`;
  }
  if (outcome.kind === 'expect') {
    return step?.kind === 'expect' ? `expect:${step.matcher}` : 'expect';
  }
  return outcome.kind;
}

/** context 显式视口（照桌面三期 R28：基线绑定本机视口尺寸，显式传防
 *  Playwright 默认值漂移） */
const CONTEXT_VIEWPORT = { width: 1280, height: 720 } as const;

/**
 * 缺省 launch 闭包（playwright 真实链）：headless 恒 true，
 * executablePath/channel 二选一透传；storageState 为解封明文 JSON 串
 * （只在内存流转）解析后喂 context；viewport 显式 1280×720。close 收口
 * page/context/browser 三层（吞错——清理失败不掩执行结论）。
 */
async function defaultLaunch(
  opts: BrowserLaunchOptions,
): Promise<UitestSession> {
  const browser = await chromium.launch({
    ...(opts.executablePath !== undefined
      ? { executablePath: opts.executablePath }
      : {}),
    ...(opts.channel !== undefined ? { channel: opts.channel } : {}),
    headless: true,
  });
  const context = await browser.newContext({
    ...(opts.storageState !== undefined
      ? {
          // as 单跳断言：解封登录态 JSON 串解析面收窄到 playwright
          // storageState 契约形状（坏档由 playwright 运行时校验拒绝）
          storageState: JSON.parse(opts.storageState) as NonNullable<
            BrowserContextOptions['storageState']
          >,
        }
      : {}),
    // EN8 HAR 录制（工程版批 2）：recordHarPath !== undefined 才落键
    //（Playwright 语义 context close 落盘——写前 mkdirp 在 executor 侧）
    ...(opts.recordHarPath !== undefined
      ? { recordHar: { path: opts.recordHarPath } }
      : {}),
    viewport: CONTEXT_VIEWPORT,
  });
  const page = await context.newPage();
  const close = async (): Promise<void> => {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  };
  return { page, close };
}

/**
 * 重放视觉上下文（desktop makeReplayVisual 同构，键控换 centralCaseId，
 * R90）：真实文件 IO 实现 core VisualContext——基线落
 * uitest/baselines/<centralCaseId>/step-<n>@<w>x<h>.png（存在即基线），
 * diff 落 uitest/runs/<runId>/step-<n>-diff.png 且 saveDiff 成功后按步收集
 * 相对路径（persist 面 diffImageRelPath）。loadBaseline 文件不存在 → null
 * （首跑捕获语义）；其余 IO 异常上抛（core 转步 failed——不静默重捕获
 * 覆盖既有基线）。
 * 工程版批 4（EN12 多 viewport）：基线文件名带 viewport 归属
 * （step-<n>@<w>x<h>.png，单源 core baselineFileName）——写侧一律落新名；
 * 读侧新名 miss → 旧名 step-<n>.png 回退（批 4 前捕获的老基线零迁移）。
 * viewport 实参恒 CONTEXT_VIEWPORT（裁定 6：server 无 cfg.viewport 通道，
 * 与 desktop cfg?.viewport ?? CONTEXT_VIEWPORT 的差异面仅值来源——格式
 * 单源同构）。
 */
function makeServerVisualContext(
  dataRoot: string,
  centralCaseId: string,
  runId: string,
  viewport: { width: number; height: number },
): VisualContext & { diffByStep: ReadonlyMap<number, string> } {
  const diffByStep = new Map<number, string>();
  const baselinePath = (stepIndex: number): string =>
    path.join(
      dataRoot,
      'uitest',
      'baselines',
      centralCaseId,
      baselineFileName(stepIndex, viewport),
    );
  const legacyBaselinePath = (stepIndex: number): string =>
    path.join(
      dataRoot,
      'uitest',
      'baselines',
      centralCaseId,
      `step-${stepIndex}.png`,
    );
  return {
    loadBaseline: async (stepIndex) => {
      try {
        return await readFile(baselinePath(stepIndex));
      } catch (cause) {
        if (!isEnoent(cause)) throw cause;
      }
      try {
        // 老基线零迁移回退（EN12）：批 4 前捕获的基线无 viewport 归属
        return await readFile(legacyBaselinePath(stepIndex));
      } catch (cause) {
        if (isEnoent(cause)) return null;
        throw cause;
      }
    },
    saveBaseline: async (stepIndex, png) => {
      await mkdir(path.dirname(baselinePath(stepIndex)), { recursive: true });
      await writeFile(baselinePath(stepIndex), png);
    },
    saveDiff: async (stepIndex, diffPng) => {
      const rel = `uitest/runs/${runId}/step-${stepIndex}-diff.png`;
      const abs = path.join(
        dataRoot,
        'uitest',
        'runs',
        runId,
        `step-${stepIndex}-diff.png`,
      );
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, diffPng);
      diffByStep.set(stepIndex, rel);
    },
    diffByStep,
  };
}

/** IO 异常是否 ENOENT（基线缺失判定的窄口径——其余 IO 异常不静默吞） */
function isEnoent(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

@Injectable()
export class UitestExecutorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('UitestExecutor');

  /** FIFO 队列（R97 撞锁入队不拒绝） */
  private readonly queue: ExecuteRequest[] = [];
  /** in-flight 注册表（enqueue 即登记，runOnce 收尾清——含排队中；受理面
   *  dedup 命中显式 409——批 7 竞态修复，controller 消费 enqueue false） */
  private readonly inflight = new Set<string>();
  private loopActive = false;
  private stopped = false;
  private wake: (() => void) | null = null;

  private readonly deps: Required<
    Pick<UitestExecutorDeps, 'resolveBinary' | 'launch'>
  >;

  constructor(
    private readonly repo: UitestRunRepository,
    private readonly centralCases: CentralCaseService,
    private readonly vault: VaultService,
    private readonly follows: TeamFollowService,
    private readonly bus: EventBusService,
    private readonly dataRoot: string,
    deps?: UitestExecutorDeps,
  ) {
    this.deps = {
      resolveBinary:
        deps?.resolveBinary ??
        (async () =>
          resolveBrowserSupply({
            dataRoot: this.dataRoot,
            downloadTimeoutMs: 120_000,
          })),
      launch: deps?.launch ?? defaultLaunch,
    };
  }

  /**
   * 启动装配（T3 装配进 module 后随生命周期自动调；Review Focus 3）：
   * 先自检运行时 core 认不认得 frames（FG 批），再 failStaleRunning 扫行
   * （进程重启遗留 running 置 error——须先于 dequeue 循环，防误扫本轮新
   * 落行），再起 FIFO 出队循环。
   */
  async onModuleInit(): Promise<void> {
    // FG 批启动自检：陈旧 core dist 下「不认得 frames」只在这里说一次——
    // 上报（/info 等）与拒绝执行都不逐次告警
    warnIfRuntimeCoreStale(this.logger);
    const swept = await this.repo.failStaleRunning('进程重启中断');
    if (swept > 0) {
      this.logger.log(`uitest 启动扫行：已收口 ${swept} 条遗留 running run`);
    }
    void this.pumpLoop();
  }

  /** 停机：置停标并唤醒空转等待（当前执行中的 run 完整收尾后循环退出） */
  onModuleDestroy(): void {
    this.stopped = true;
    this.wakeUp();
  }

  /** FIFO 入队（R97 撞锁入队）；同任务 in-flight（含排队中）去重命中 →
   *  返回 false（受理面显式 409 消费——批 7 竞态修复，不再静默吞；重触
   *  发不算 missed，照 automation inflight 先例）；受理成功 → true。 */
  enqueue(req: ExecuteRequest): boolean {
    const key = inflightKey(req);
    if (this.inflight.has(key)) return false;
    this.inflight.add(key);
    this.queue.push(req);
    this.wakeUp();
    return true;
  }

  /** 队列深度观测面（测试/通道用——不含执行中项） */
  queueDepth(): number {
    return this.queue.length;
  }

  /**
   * 单次执行（出队循环内部调用；测试/T3 调度批面可直接调——R97 全局
   * 单浏览器互斥在本方法内部收口：pump 循环（enqueue 面）与调度批直调
   * 共用同一把 promise 链锁，任一入口都在链尾等待前序 settle 才起跑，
   * 浏览器会话互不重叠，批面 bypass 队列数组但同锁串行）。
   * 锁获取（浏览器会话在手）后才 createRun（R97 排队不进台账）；
   * 404 语义（中心用例不存在）/凭据解封失败不落行直接上抛（批语义
   * case_missing/error 判定消费同一异常面）。返回重放摘要（批聚合项
   * 数据源：TestRun id/终态/步数/墙钟）；上抛路径无摘要（批落 error 项）。
   */
  runOnce(req: ExecuteRequest): Promise<UitestReplaySummary> {
    return this.locked(() => this.runOnceLocked(req));
  }

  /** R97 全局单浏览器互斥（promise 链锁——尾插等待前序 settle；执行异常
   *  不毒化链：锁引用只吞错续链） */
  private browserLock: Promise<unknown> = Promise.resolve();

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.browserLock.then(fn, fn);
    this.browserLock = run.catch(() => undefined);
    return run;
  }

  /**
   * runOnce 真身（锁内；执行链/上抛面/摘要契约见 runOnce 头注释）。
   * 工程版批 1（Task 12b，EN1/EN2/EN5/EN6 同构消费——与桌面 replayCase
   * Task 11 逐字对齐）：configJson 驱动三层参数化——
   * - vars（EN2）：runTestSteps 收 mergeVars(cfg.vars, datasetRow,
   *   req.varsOverride)（后层胜；varsOverride 为调度触发面入参）；
   * - datasets（EN5）：非空数组每行展开一条独立 run（各 run 独立
   *   createRun/finishRun/浏览器会话，聚合不合并——摘要取首个失败 run，
   *   无失败取首个）；
   * - retryCount（EN6）：单 run 执行函数外围重试循环——仅 failed 重试、
   *   error 不重试（基建故障重试烧资源，heal 链依赖 error/failed 区分）、
   *   上限 2（schema 面 zod 钳制）；真实留痕=每 attempt 一行 TestRun，
   *   重试轮次经返回摘要 error 前缀「[retry 第N次]」（工程版批 6 D-i 后
   *   failed 终态摘要 error 携带失败步 detail——前缀链对 failed 重试轮
   *   同样生效）；
   * - stopOnFailure（EN1）：!== undefined 才落键透传（core 缺省 true）。
   * 工程版批 2（Task 6，EN7/EN8 server 同构——桌面 replayCase Task 5
   * 逐字对齐）：cfg.netMocks 透传 runTestSteps opts（与可选入参
   * req.harReplayPath 的 HAR 转换条目合并——cfg 规则在前，HAR 条目不写回
   * 中心用例 configJson，批内裁定 5）；cfg.harReplay 开 → launch 注入
   * recordHarPath（uitest/har/<centralCaseId>/<ts>.har，Playwright 语义
   * context close 落盘、写前 mkdir recursive——runs 先例同款）。
   * 无 configJson（null）+ 无 varsOverride/harReplayPath 时逐行为零变化
   * （单 run、无重试、无注入键）。server 无 screencast/observe 面（桌面 observe 分支
   * 不对应）；工程版批 4（EN12）后 viewport 恒定不开放（裁定 6：server 无
   * cfg.viewport 通道，基线文件名归属恒 CONTEXT_VIEWPORT 1280×720——本批
   * 起 makeServerVisualContext 按 viewport 参与命名但值恒定）；timezone/
   * locale 仍不开放，需要时再扩 BrowserLaunchOptions。
   */
  private async runOnceLocked(
    req: ExecuteRequest,
  ): Promise<UitestReplaySummary> {
    // 1) 中心用例 404 语义：不落 run 行，上抛（批语义全缺硬停判定用）
    const kase = await this.centralCases.getCase(req.centralCaseId);
    // 2) 步骤快照解析（内容坏上抛不落行——照桌面 replayCase 先例）
    const steps = parseSteps(kase.stepsJson);
    // 2b) FG 批混版本守卫（台账 P2-9）：运行时 core 不认得 frames 而用例带
    //     frames → 上抛不落行（与上一步同一上抛面：调度批落 error 项、手动
    //     运行记 warn）；一致构建下短路，永不触发
    assertRunnableOnThisRuntime(kase.stepsJson);
    // 3) EN1 configJson 解析（步骤快照同口径）：非法即受控报错——先于
    //    任何 run 行（不落残缺行）；null/空串 → null = 全缺省
    const cfg: UitestCaseConfig | null = parseCaseConfig(kase.configJson);
    // 3b) EN8 HAR 回放（批内裁定 5，桌面 replayCase 同构）：req.harReplayPath
    //     → harToNetMocks 临时注入 netMocks 池（不写回中心用例 configJson）；
    //     读盘/解析失败原样上抛——位于 createRun 之前不落残缺 run 行
    //     （configJson 解析同口径）。skipped>0 留痕不静默（缺 url/status 或
    //     body 超 1MB 的条目静默丢失会误导批 3 推导）
    let harMocks: UitestNetMock[] = [];
    if (req.harReplayPath !== undefined) {
      const harJson = await readFile(req.harReplayPath, 'utf8');
      const converted = harToNetMocks(harJson);
      if (converted.skipped > 0) {
        this.logger.warn(
          `uitest HAR 回放转换跳过 ${converted.skipped} 条目（缺 url/status 或 body 超 1MB）: ${req.harReplayPath}`,
        );
      }
      harMocks = converted.mocks;
    }
    // 4) 凭据解封（明文只在内存；失败硬失败不落行——评审 I1，早于浏览器
    //    供给链：不触 resolveBinary/launch）
    const storageState = await this.resolveCredential(kase.credential?.ref);
    // 5) 浏览器二进制解析（降级档 / 首用下载档 warn 每次 runOnce 一次——不随
    //    dataset/retry attempt 刷屏；下载档的文案点明也可能是本地缓存判坏后
    //    的重下）：env/解析链供给，storageState 注入在每 attempt 的 launch
    //    （会话按 attempt 全新开）。
    const resolution = await this.deps.resolveBinary();
    if (resolution.source === 'channel') {
      this.logger.warn(
        `uitest chromium 不可用（首启下载失败、本地未装、本地缓存判坏后重下未成或检查出错），已降级系统浏览器 channel=${resolution.channel}——视觉基线绑定浏览器，降级漂移或污染比对`,
      );
    } else if (resolution.source === 'downloaded') {
      this.logger.warn(
        `uitest chromium 首用下载完成（cached 未命中——可能是首装，也可能是本地缓存判坏后重下），本次以下载二进制执行 binary=${resolution.executablePath}`,
      );
    }
    /** 单 run 执行单元（照桌面 executeOnce）：datasets 每行与 retry 每
     *  attempt 各调一次——全新浏览器会话 + 全新 run 行（状态不跨 run 串
     *  味）。中断收口按窗口分两段：launch 失败在 createRun 之前——无行
     *  可收口，直接上抛（catch 的 runId 守卫跳过收口段）；createRun 后
     *  任一环中断（runTestSteps/persist/finishRun）best-effort 把当次
     *  run 收口 error 后原样上抛。两者均由外层循环传播出 runOnce（后续
     *  dataset 行不再执行，桌面同构） */
    const executeOnce = async (
      datasetRow?: Record<string, string>,
    ): Promise<UitestReplaySummary> => {
      const startedAtMs = Date.now();
      // EN8 HAR 录制路径（cfg.harReplay 开，逐 run 计算——桌面同构）：
      // <dataRoot>/uitest/har/<centralCaseId>/<ts>.har（Playwright 语义
      // context close 落盘；写盘目录须存在，写前 mkdir recursive——runs
      // 先例同款）
      const harPath = cfg?.harReplay
        ? path.join(
            this.dataRoot,
            'uitest',
            'har',
            req.centralCaseId,
            `${Date.now()}.har`,
          )
        : undefined;
      if (harPath !== undefined) {
        await mkdir(path.dirname(harPath), { recursive: true });
      }
      const session = await this.deps.launch({
        ...(resolution.executablePath
          ? { executablePath: resolution.executablePath }
          : {}),
        ...(resolution.channel ? { channel: resolution.channel } : {}),
        ...(storageState !== undefined ? { storageState } : {}),
        ...(cfg?.harReplay ? { recordHarPath: harPath } : {}),
      });
      // 锁内落 run 行（执行时步骤快照逐字）
      let runId: string | undefined;
      try {
        const { id } = await this.repo.createRun({
          centralCaseId: req.centralCaseId,
          triggerType: req.triggerType,
          stepsSnapshotJson: kase.stepsJson,
          triggeredByMemberId: req.triggeredByMemberId,
          ...(req.automationRunId !== undefined
            ? { automationRunId: req.automationRunId }
            : {}),
        });
        runId = id;
        // 执行核（core 单份）：视觉 ctx 注入数据根 uitest/ 子树
        const driver = makePlaywrightDriver(session.page);
        const visual = makeServerVisualContext(
          this.dataRoot,
          req.centralCaseId,
          id,
          CONTEXT_VIEWPORT,
        );
        const results = await runTestSteps(driver, steps, {
          ...(kase.baseUrl !== undefined && kase.baseUrl !== ''
            ? { baseUrl: kase.baseUrl }
            : {}),
          assertUrl,
          visual,
          // EN2 三层变量池：静态 vars < dataset 行 < 触发面 varsOverride
          // （mergeVars 后层胜；全 undefined 时为空池 = 既有行为）
          vars: mergeVars(cfg?.vars, datasetRow, req.varsOverride),
          ...(cfg?.stopOnFailure !== undefined
            ? { stopOnFailure: cfg.stopOnFailure }
            : {}),
          // EN7/EN8：用例级桩规则 + HAR 回放临时条目（cfg 规则在前、
          // HAR 条目不写回中心用例——req.harReplayPath 读文件转 mocks
          // 并入，批内裁定 5；非空才落键——桌面 replayCase 逐字同构）
          ...((cfg?.netMocks !== undefined && cfg.netMocks.length > 0) ||
          harMocks.length > 0
            ? { netMocks: [...(cfg?.netMocks ?? []), ...harMocks] }
            : {}),
        });
        // EN13 trace 轻量版（批 5 裁定 6）：run 终态组装落盘——aria 经
        // 返回 outcomes 按引用可见（裁定 1，不经 onStep）；network 缓冲
        // 此处现取（Task 0 C3：catch/finally 会话收口前，runTestSteps
        // 返回后立即读）；id 收宽 string|number（Task 0 D1——server 侧
        // runId=uuid 字符串、centralCaseId=中心库字符串，桌面数字同构）
        try {
          const trace = buildUitestTrace(
            id,
            req.centralCaseId,
            results.outcomes,
            driver.network?.() ?? [],
            Date.now(),
          );
          // Task 0 D3：server 无 runsDir 常量——照 saveShot 内联拼形自带
          // mkdir（纯非视觉 run 目录可能不存在）
          const traceDir = path.join(this.dataRoot, 'uitest', 'runs', id);
          await mkdir(traceDir, { recursive: true });
          await writeFile(
            path.join(traceDir, 'trace.json'),
            JSON.stringify(trace),
          );
        } catch (cause) {
          // 落盘失败吞错记日志不掩 run 结论（照 saveShot/HAR 可观测口径）
          this.logger.warn(
            `uitest trace 落盘失败（不影响 run 结论）: ${describeCause(cause)}`,
          );
        }
        // persist（存证截图依赖 page 仍活——收口放 persist 后）
        await this.persistOutcomes(
          id,
          steps,
          results.outcomes,
          driver,
          visual.diffByStep,
        );
        // finishRun（终态 + 计数；failed 取失败步 detail——回退仅进返回
        // 摘要，run 行 error 列语义不动仍只认 results.error）
        const stepPassed = results.outcomes.filter(
          (o) => o.status === 'passed',
        ).length;
        const stepFailed = results.outcomes.filter(
          (o) => o.status === 'failed',
        ).length;
        await this.repo.finishRun(id, {
          status: results.status,
          stepTotal: results.outcomes.length,
          stepPassed,
          stepFailed,
          ...(results.error !== undefined ? { errorText: results.error } : {}),
        });
        // 通知挂点一·成功路径（四期五线 R108：finishRun 后发布；非抛出）
        await this.notifyFinished(req, id, kase.name, {
          status: results.status,
          stepTotal: results.outcomes.length,
          stepPassed,
          stepFailed,
        });
        // 重放摘要（批聚合项数据源，T3）：id/终态/步数 + 本 attempt 墙钟；
        // error=EN6 retry 前缀留痕面（真实留痕=每 attempt 一行 TestRun）
        return {
          id,
          status: results.status,
          passedSteps: stepPassed,
          failedSteps: stepFailed,
          totalSteps: results.outcomes.length,
          durationMs: Date.now() - startedAtMs,
          // EN16 批 6（D-i，桌面 replayCase 摘要组装点镜像）：failed 终态
          // 回退失败步 detail——core runner 仅 error 终态置 runError，
          // failed（断言失败）文本在 outcomes 首个失败步；run 行 error
          // 列语义不动（finishRun 仍只在 results.error 有值时落库）。
          // 批聚合 failureHint 以此文本为分类数据源
          error:
            results.error ??
            (results.status === 'failed'
              ? (results.outcomes.find((o) => o.status === 'failed')?.detail ??
                null)
              : null),
        };
      } catch (cause) {
        // createRun 后任一环中断 best-effort error 收口（防悬挂 running；
        // 原因文案不触凭据明文——解封面已隔离）——照桌面 replayCase catch 面
        if (runId !== undefined) {
          // stepTotal 用 steps.length（P2-6 口径收口）：与已落库 N 行步骤结果
          // 一致（persistOutcomes 中途失败时已落行数 ≤ steps.length），桌面
          // replayCase 同路径同口径——0 会与步骤快照行数矛盾
          await this.repo
            .finishRun(runId, {
              status: 'error',
              stepTotal: steps.length,
              stepPassed: 0,
              stepFailed: 0,
              errorText: `重放中断: ${describeCause(cause)}`,
            })
            .catch(() => {});
          // 通知挂点二·捕获路径（R108：error 终态同发布；error 收口后、
          // 原因上抛前——非抛出设计不会替换原始 cause）
          await this.notifyFinished(req, runId, kase.name, {
            status: 'error',
            stepTotal: steps.length,
            stepPassed: 0,
            stepFailed: 0,
          });
        }
        throw cause;
      } finally {
        // 会话无论成败必收口（吞错——清理失败不掩执行结论）
        await session.close().catch(() => {});
        // EN8 落盘可观测（批 2 挂账 P3-1 收口）：close 链吞错——HAR 未
        // 落盘静默会误导后续推导；仅告警不改 run 结论
        if (
          harPath !== undefined &&
          !(await access(harPath).then(
            () => true,
            () => false,
          ))
        ) {
          this.logger.warn(`HAR 录制文件未落盘（录制可能失败）: ${harPath}`);
        }
      }
    };
    // EN5 外围组装（桌面 replayCase 逐字同构）：datasets 每行一 run（空/
    // 缺席 = 单 run 无 dataset 行）；retry 仅 failed 触发（error/基建上抛
    // 不重试）；返回摘要取首个失败 run，无失败取首个（spec EN5 定案）。
    // best! 安全：rows 至少一项、attempt 至少执行一次，datasetResult 必非
    // null（基建异常路径已在上抛面短路，到达此处必有过至少一次返回）
    const rows =
      cfg?.datasets !== undefined && cfg.datasets.length > 0
        ? cfg.datasets
        : [undefined];
    const retry = cfg?.retryCount ?? 0;
    let best: UitestReplaySummary | null = null;
    for (const datasetRow of rows) {
      let datasetResult: UitestReplaySummary | null = null;
      for (let attempt = 0; attempt <= retry; attempt++) {
        const r = await executeOnce(datasetRow);
        // EN16 批 6（D-i 补值后）：failed 重试轮 error 已非空（摘要组装点
        // 回退失败步 detail），retry 前缀链对 failed 轮同样生效——留痕增强
        // 非回归（现款仅 error 轮带前缀）
        if (attempt > 0 && r.error != null) {
          r.error = `[retry 第${attempt + 1}次] ${r.error}`;
        }
        if (datasetResult === null) datasetResult = r;
        if (r.status === 'failed' && attempt < retry) {
          continue; // failed 重试（error 不进此支）
        }
        if (r.status !== 'failed' && datasetResult.status === 'failed') {
          datasetResult = r; // 重试成功覆盖首跑
        }
        break; // 成功 / error（不重试）/ failed 重试耗尽——任一终态收口本 dataset
      }
      if (best === null) best = datasetResult;
      else if (
        datasetResult !== null &&
        datasetResult.status === 'failed' &&
        best.status !== 'error'
      ) {
        best = datasetResult; // 返回摘要取首个失败 run，无失败取首个（spec EN5 定案）
      }
    }
    return best!;
  }

  /**
   * run 终态通知挂点（四期五线通知关注 spec 2026-11-30 §3，R101/R102/
   * R103/R108）：finishRun 后算受众并 publish uitestRun.finished——受众
   * R101 并集 + R102 打扰规则筛由 TeamFollowService.computeAudience 单源
   * （passed 仅 manual 触发者、failed/error 全集）；筛后空受众（schedule
   * passed 静默/无身份面 legacy）不发；scheduleTaskId 经 automationRun
   * 反查还原（TestRun 只挂 run 级 id——见 repo.findScheduleTaskId）。
   * **非抛出设计**（fire-and-forget 从属面，R103「发布不阻塞 run 落账」）：
   * 反查/受众计算/publish 任一环抛错吞掉+warn——run 落账（finishRun 已先
   * 于本方法）与 runOnce 返回面不受阻；成功路径若上抛会被外层 catch 误当
   * 执行中断（再 best-effort 收口+原因上抛），故必须吞尽全部异常。
   */
  private async notifyFinished(
    req: ExecuteRequest,
    runId: string,
    caseName: string,
    counts: {
      status: 'passed' | 'failed' | 'error';
      stepTotal: number;
      stepPassed: number;
      stepFailed: number;
    },
  ): Promise<void> {
    try {
      const scheduleTaskId =
        req.triggerType === 'schedule' && req.automationRunId !== undefined
          ? await this.repo.findScheduleTaskId(req.automationRunId)
          : null;
      // 吊销成员幽灵 memberId 不滤——广播+self-match 语义，滤除成本>0 收益
      // ≈0（T1 评审遗留裁定，照办）：TeamFollow 行不级联成员吊销（硬删无
      // 外键），遗留行产出的幽灵 id 随 audienceMemberIds 下发后自然不命中
      // 任何在线成员（桌面主进程按自身缓存 memberId 过滤，R105）
      const audience = await this.follows.computeAudience({
        centralCaseId: req.centralCaseId,
        triggerType: req.triggerType,
        triggeredByMemberId: req.triggeredByMemberId,
        scheduleTaskId,
        status: counts.status,
      });
      if (audience.length === 0) return;
      const payload: UitestRunFinishedPayload = {
        runId,
        centralCaseId: req.centralCaseId,
        caseName,
        status: counts.status,
        stepTotal: counts.stepTotal,
        stepPassed: counts.stepPassed,
        stepFailed: counts.stepFailed,
        triggerType: req.triggerType,
        triggeredByMemberId: req.triggeredByMemberId,
        ...(scheduleTaskId !== null ? { scheduleTaskId } : {}),
        audienceMemberIds: audience,
      };
      this.bus.publish({ type: 'uitestRun.finished', payload });
    } catch (cause) {
      this.logger.warn(
        `uitest run 终态通知失败（runId=${runId}）: ${describeCause(cause)}`,
      );
    }
  }

  /**
   * 凭据解封（R91 明文不出进程）：credentialRef 有则 vault.get 取当前版
   * 明文并 JSON 健全校验（playwright storageState 形态），串透传 launch
   * 喂 context。失败（缺失/软删/钥不匹配/非合法 JSON）→ **硬失败不落
   * run 行上抛**（评审 I1：无人值守宿主匿名降级把基建故障伪装成登录墙
   * 测试失败污染团队回归台账——与「中心用例不存在」同一上抛面，批语义
   * 全缺硬停判定消费同一异常面）。告警/异常文案只带类别（VaultKeyMismatch
   * → 密钥不匹配；BusinessException → 凭据不存在或已删除；其余 → 解封
   * 失败）与 ref，不带原因原文（JSON.parse 报错文本自带输入片段，透传即
   * 回显明文）。
   */
  private async resolveCredential(
    ref: string | null | undefined,
  ): Promise<string | undefined> {
    if (!ref) return undefined;
    try {
      const { plaintext } = await this.vault.get(ref);
      JSON.parse(plaintext); // 健全校验：非合法 JSON 同样硬失败
      return plaintext;
    } catch (cause) {
      const kind =
        cause instanceof VaultKeyMismatchError
          ? '密钥不匹配，凭据需重录'
          : cause instanceof BusinessException
            ? '凭据不存在或已删除'
            : '解封失败';
      this.logger.warn(
        `uitest 凭据不可用（credentialRef=${ref}，${kind}），run 不落行中止`,
      );
      throw new Error(
        `uitest 凭据不可用（credentialRef=${ref}，${kind}），run 不落行中止`,
      );
    }
  }

  /**
   * persist 面（照桌面 persistUitestOutcomes 形状）：视觉 expect 步成败
   * 均归档视口图（R29①「设为新基线」数据源）、failed 步强制 fullPage
   * 存证（取图失败仅缺 relPath 不拦当步）、screenshot 步产物归档 runs
   * 域；逐步 appendStep（error/skipped 步无存证——error 步的 fullPage
   * 兜底不触达防存证图铸成基线，终审 Important-1 污染链）。
   * EN3 平铺落表（工程版批 1，桌面 Task 6 同构）：loop/branch 子步
   * outcome 与父步同 index——重复 index 的截图按「同 index 第几次出现」
   * （0 基 occurrence）加 -<k> 后缀防同名覆盖（k=0 文件名与既有
   * step-<n>.png 逐字节一致——无重复 index 的历史行为零变化）。已知
   * 边界（桌面同款可接受降级）：视觉 diff 的 diffByStep Map 同 index
   * 覆盖，UI 显示最后一张；appendStep 平铺行照常逐条落库（无
   * (runId, stepIndex) 唯一约束）。
   */
  private async persistOutcomes(
    runId: string,
    steps: UitestStep[],
    outcomes: StepOutcome[],
    driver: ReturnType<typeof makePlaywrightDriver>,
    diffByStep: ReadonlyMap<number, string>,
  ): Promise<void> {
    // 同 index 出现计数（EN3 平铺）：截图文件名 occurrence 后缀的依据
    // ——计数按 outcome 行递增（含无截图行，与桌面 persistUitestOutcomes
    // 同口径），非按实际落盘张数
    const indexOccurrence = new Map<number, number>();
    for (const outcome of outcomes) {
      const occurrence = indexOccurrence.get(outcome.index) ?? 0;
      indexOccurrence.set(outcome.index, occurrence + 1);
      let screenshotRelPath: string | null = null;
      if (outcome.kind === 'expect' && outcome.screenshot) {
        // 视觉 expect 步：outcome.screenshot=比对用视口图，成败均归档
        screenshotRelPath = await this.saveShot(
          runId,
          outcome.index,
          outcome.screenshot,
          occurrence,
        );
      } else if (outcome.status === 'failed') {
        // 失败步强制存证（fullPage）；取图失败仅缺 relPath 不拦当步
        const data = await driver.screenshot().catch(() => null);
        if (data)
          screenshotRelPath = await this.saveShot(
            runId,
            outcome.index,
            data,
            occurrence,
          );
      } else if (outcome.kind === 'screenshot' && outcome.screenshot) {
        screenshotRelPath = await this.saveShot(
          runId,
          outcome.index,
          outcome.screenshot,
          occurrence,
        );
      }
      await this.repo.appendStep(runId, {
        stepIndex: outcome.index,
        stepTitle: stepTitleOf(steps[outcome.index], outcome),
        status: outcome.status,
        errorText: outcome.detail ?? null,
        screenshotRelPath,
        diffImageRelPath: diffByStep.get(outcome.index) ?? null,
        durationMs: outcome.durationMs,
      });
    }
  }

  /** 失败/截图步产物：写 <dataRoot>/uitest/runs/<runId>/step-<n>.png，
   *  返回相对路径（正斜杠）供 screenshotRelPath 落库（照桌面
   *  saveStepScreenshot 形状；runId 为 uuid 字符串）。occurrence（EN3
   *  平铺，桌面 Task 6 同构）：同 index 第几次出现（0 基）——loop/branch
   *  子步与父步同 index，重复 index 的截图按 step-<n>-<k>.png 加后缀防
   *  同名覆盖；缺省 0 文件名与既有 step-<n>.png 逐字节一致（无重复
   *  index 的历史行为零变化） */
  private async saveShot(
    runId: string,
    stepIndex: number,
    data: Buffer,
    occurrence = 0,
  ): Promise<string> {
    const fileName = `step-${stepIndex}${
      occurrence > 0 ? `-${occurrence}` : ''
    }.png`;
    const rel = `uitest/runs/${runId}/${fileName}`;
    const dir = path.join(this.dataRoot, 'uitest', 'runs', runId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, fileName), data);
    return rel;
  }

  /** FIFO 出队循环（onModuleInit 起，onModuleDestroy 停）：空队挂起等
   *  唤醒；队内执行错误只记日志不外抛（受理即返回，runList 见行为准）；
   *  in-flight 键随 run 收尾清（执行完才允许同任务再入队）。 */
  private async pumpLoop(): Promise<void> {
    if (this.loopActive) return;
    this.loopActive = true;
    try {
      while (!this.stopped) {
        const req = this.queue.shift();
        if (req === undefined) {
          await this.waitForWork();
          continue;
        }
        const key = inflightKey(req);
        try {
          await this.runOnce(req);
        } catch (cause) {
          // 404（中心已删）/步骤快照坏等无台账错误同样只记——批语义全缺
          // 判定归 T3 批面
          this.logger.warn(
            `uitest run 执行失败（centralCaseId=${req.centralCaseId}）: ${describeCause(cause)}`,
          );
        } finally {
          this.inflight.delete(key);
        }
      }
    } finally {
      this.loopActive = false;
    }
  }

  /** 空队挂起：enqueue/onModuleDestroy 唤醒（无定时轮询） */
  private waitForWork(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.wake = resolve;
    });
  }

  private wakeUp(): void {
    const w = this.wake;
    this.wake = null;
    w?.();
  }
}
