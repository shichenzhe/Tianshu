// 四期三线 server 执行（spec 2026-11-29）Task 2：UitestExecutorService 执行器
// 单测——runOnce happy path（fake browser page 全绿：步骤结果/finishRun 状态/
// 截图落盘 relPath/绝对 url 导航）/TestRun 行锁后才落（执行前 listRuns 空，
// R97）/FIFO 串行（前 run 收尾后下个 run 才进 getCase）+ queueDepth 观测/
// enqueue 同任务 in-flight 去重（含排队中；跨 triggerType 不互斥）/凭据注入
// （vault.get 被调 + storageState 入 launch；日志/台账/错误路径无明文——
// Review Focus 4；解封失败硬失败不落行上抛+类别标注——评审 I1）/视觉三态
// （first-run 捕获=passed+基线落盘按 centralId 键控；size mismatch=failed；
// 截图失败=step error 且基线不写——Review Focus 2）/降级路径 warn 日志
// （channel 降级/首用下载记 warn——评审 I2）/中心用例不存在不落行上抛/
// onModuleInit failStaleRunning 启动扫行（"进程重启中断"）/混版本守卫接线
// （FG 批：守卫上抛不落行不起浏览器不解封凭据、放行不多拦、onModuleInit
// 启动自检调一次）；五线通知关注（spec 2026-11-30）
// run 终态通知：两挂点 publish（passed/failed 载荷全字段+受众组成 R101/R102
// +scheduleTaskId 经 automationRun 反查）/publish 抛错 run 照常落账
// （finishRun 先于 publish、行终态、runOnce 正常返回）/computeAudience 抛错
// 同面吞掉+warn/schedule passed 不 publish（R102 静默）/failStaleRunning
// 零 publish（spy 钉 R108）。fake page 替身照
// @tianshu/core runner.test.ts / playwright-driver.test.ts 先例（结构化 mock，
// 不起真浏览器——真浏览器面留 T5 E2E）；browser-supply 解析链（env 命中/
// cached 真实 fs 命中/下载失败降级 channel）随文件尾 describe 钉住。
// 运行时桩（fake page/launch/fetch）窄面结构类型引出 require-await——
// 照 test/core/graph-checkpoint-store.spec.ts 先例文件级熄灭
//（unsafe-return/call 系已随 test 类型化批源头真类型化，不再熄灭）。
/* eslint-disable @typescript-eslint/require-await */

import { Logger } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { TeamFollowService } from 'src/modules/team/team-follow.service';
import { CentralCaseService } from 'src/modules/team/central-case.service';
import { UitestRunRepository } from 'src/modules/team/uitest-run.repository';
import { UitestExecutorService } from 'src/modules/team/uitest-executor.service';
import * as stepFeatures from 'src/modules/team/uitest-step-features';
import type { EventBusService } from 'src/commons/event-bus/event-bus.service';
import type { ServerEvent, UitestRunFinishedPayload } from '@tianshu/protocol';
import {
  resolveBrowserSupply,
  type BrowserLaunchOptions,
  type BrowserResolution,
} from 'src/modules/team/uitest-browser-supply';
import type { VaultService } from 'src/modules/team/vault.service';
import { VaultKeyMismatchError } from 'src/modules/team/vault.service';
import type { PlaywrightPageLike } from '@tianshu/core';
import { createTestDb, type TestDb } from '../support/test-db';
import { waitForAsync } from '../support/wait-for';

// —— fake browser page 替身（runner.test.ts / playwright-driver.test.ts 先例）——

/** 页行为注入面（按用例覆写截图/导航/动作失败；缺省全绿） */
interface PageBehavior {
  screenshot?: (opts?: { fullPage?: boolean }) => Promise<Buffer>;
  goto?: (url: string, options?: { timeout?: number }) => Promise<unknown>;
  /** act 动作抛错文案（driver 转该步 failed） */
  actError?: string;
  /** EN7 route 注册面在场（工程版批 2 Task 6 netMocks 透传断言锚——真实
   *  runner → driver.applyNetMocks → page.route 的 pattern 实参；缺省
   *  缺席 = 无 route 面（假绿防线用例消费）） */
  withRoute?: boolean;
}

/** 全方法 jest.fn 的 locator mock（缺省 count=1 命中；行为按用例覆写） */
function makeMockLocator(behavior: PageBehavior) {
  return {
    count: jest.fn(async () => 1),
    click: jest.fn(async () => {
      if (behavior.actError) throw new Error(behavior.actError);
    }),
    fill: jest.fn(async () => {
      if (behavior.actError) throw new Error(behavior.actError);
    }),
    selectOption: jest.fn(async () => [] as string[]),
    press: jest.fn(async () => {
      if (behavior.actError) throw new Error(behavior.actError);
    }),
    hover: jest.fn(async () => {
      if (behavior.actError) throw new Error(behavior.actError);
    }),
    // 缺省含「欢迎」：expect text 断言步（innerText 包含探测）可过
    innerText: jest.fn(async () => '欢迎登录'),
    inputValue: jest.fn(async () => ''),
  };
}

/** 结构化 mock page：六定位构造各返回独立 locator mock；url/goto/screenshot/
 *  按用例覆写。结构满足 PlaywrightPageLike（driver 形参处检查）。 */
function makeMockPage(behavior: PageBehavior) {
  const loc = {
    role: makeMockLocator(behavior),
    text: makeMockLocator(behavior),
    label: makeMockLocator(behavior),
    placeholder: makeMockLocator(behavior),
    testId: makeMockLocator(behavior),
    css: makeMockLocator(behavior),
    body: makeMockLocator(behavior),
  };
  const page = {
    getByRole: jest.fn(() => loc.role),
    getByText: jest.fn(() => loc.text),
    getByLabel: jest.fn(() => loc.label),
    getByPlaceholder: jest.fn(() => loc.placeholder),
    getByTestId: jest.fn(() => loc.testId),
    locator: jest.fn((selector: string) =>
      selector === 'body' ? loc.body : loc.css,
    ),
    url: jest.fn((): string => 'https://example.com/login'),
    goto: jest.fn(
      behavior.goto ??
        (async (_url: string, _options?: { timeout?: number }) => {
          void _url;
          void _options;
          return null;
        }),
    ),
    screenshot: jest.fn(
      behavior.screenshot ??
        (async (): Promise<Buffer> => Buffer.from('fake-shot')),
    ),
    mouse: { wheel: jest.fn(async () => {}) },
    ...(behavior.withRoute
      ? {
          // EN7 注册面替身：只记录（pattern, handler）实参——断言面即
          // applyNetMocks 收到的规则集合（glob→RegExp 由真实 driver 承担）
          route: jest.fn(
            async (
              _pattern: RegExp | string,
              _handler: (route: unknown) => Promise<void>,
            ): Promise<void> => {
              void _pattern;
              void _handler;
            },
          ),
        }
      : {}),
  };
  return { page: page as unknown as PlaywrightPageLike, loc, raw: page };
}

type MockPageBundle = ReturnType<typeof makeMockPage>;

/** route 注册面替身取回（typed 泛型——mock.calls[n][0] 即 pattern 实参，
 *  免 unsafe member access 警告；withRoute 缺席时为未调用的 undefined 断言面） */
function routeOf(
  bundle: MockPageBundle,
): jest.Mock<
  Promise<void>,
  [RegExp | string, (route: unknown) => Promise<void>]
> {
  return bundle.raw.route as jest.Mock<
    Promise<void>,
    [RegExp | string, (route: unknown) => Promise<void>]
  >;
}

/** 轮询等待（谓词可异步、为假即重试；谓词抛错同样重试、预算耗尽后抛最后一个错——原实现抛错即红；节拍随
 *  共享助手统一为 20ms——原 25ms 是为了防 DB 断言轮询对引擎的突发压力，
 *  预算不变、失败路径多四分之一查询；真实 timers，队列循环/异步收尾无
 *  fake-timer 干扰）：实现单源在 support/wait-for 的 waitForAsync，这里只留
 *  预算（3s）与超时文案 */
const waitFor = (
  assertion: () => boolean | Promise<boolean>,
  timeoutMs = 3000,
): Promise<void> =>
  waitForAsync(async () => {
    if (!(await assertion())) throw new Error('waitFor 超时');
  }, timeoutMs);

/** 黑底合成 png + 左上角 bw×bh 白色实心块（视觉用例基线/实际图，与
 *  core runner.test.ts 同口径） */
function canvasPng(w: number, h: number, bw = 0, bh = 0): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const white = x < bw && y < bh;
      png.data[p] = white ? 255 : 0;
      png.data[p + 1] = white ? 255 : 0;
      png.data[p + 2] = white ? 255 : 0;
      png.data[p + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/** 全绿步骤快照（goto+act+expect text+screenshot） */
function happyStepsJson(): string {
  return JSON.stringify([
    { kind: 'goto', url: '/login' },
    {
      kind: 'act',
      action: 'fill',
      locators: [{ by: 'role', role: 'textbox' }],
      value: '天枢',
    },
    {
      kind: 'expect',
      matcher: 'text',
      locators: [{ by: 'text', text: '欢迎' }],
      args: { text: '欢迎' },
    },
    { kind: 'screenshot', note: '登录页' },
  ]);
}

/** 视觉断言步用例（goto + expect screenshot；stepIndex 1 为视觉步） */
function visualStepsJson(): string {
  return JSON.stringify([
    { kind: 'goto', url: '/login' },
    { kind: 'expect', matcher: 'screenshot', args: {} },
  ]);
}

// —— harness ——

describe('UitestExecutorService（四期三线 server 执行 spec 2026-11-29）', () => {
  let db: TestDb;
  let teamMembers: TeamMemberService;
  let repo: UitestRunRepository;
  let centralCases: CentralCaseService;
  let dataRoot: string;
  /** 页行为注入（每用例覆写后由 fake launch 组装 page） */
  let behavior: PageBehavior;
  /** fake launch 调用记录（storageState 注入面断言） */
  let launchCalls: BrowserLaunchOptions[];
  /** fake 会话页记录（按 launch 次序） */
  let sessions: MockPageBundle[];
  /** 每个 launch 出来的 session close 记录 */
  let closeFns: Array<jest.Mock>;
  /** 凭据 get 替身 */
  let vaultGet: jest.Mock;
  let vault: VaultService;
  /** 受众计算真服务（真库——通知测试真装配，不入桩） */
  let follows: TeamFollowService;
  /** 事件总线 publish 替身（通知测试断言面） */
  let publishSpy: jest.MockedFunction<(...args: unknown[]) => unknown>;
  let service: UitestExecutorService;

  /** 直插中心用例行并回 id（credentialId 给定时连带直插凭据行——getCase
   *  的 credential 元数据块需 teamCredential 行在场才透出 ref；configJson
   *  =工程版批 1 EN1 执行配置列） */
  async function insertCase(
    overrides: {
      stepsJson?: string;
      baseUrl?: string;
      credentialId?: string | null;
      configJson?: string | null;
    } = {},
  ): Promise<string> {
    const row = await db.prisma.centralTestCase.create({
      data: {
        name: '团队用例',
        baseUrl: overrides.baseUrl ?? 'https://example.com',
        stepsJson: overrides.stepsJson ?? happyStepsJson(),
        configJson: overrides.configJson ?? null,
        credentialId: overrides.credentialId ?? null,
        createdByMemberId: 'member-1',
        lastModifiedByMemberId: 'member-1',
      },
    });
    if (overrides.credentialId) {
      await db.prisma.teamCredential.create({
        data: {
          id: overrides.credentialId,
          name: `凭据-${overrides.credentialId}`,
          version: 3,
          createdByMemberId: 'member-1',
          lastModifiedByMemberId: 'member-1',
        },
      });
    }
    return row.id;
  }

  /** 装配执行器（launch/resolveBinary 走 fake；vaultGet 可按用例覆写）。
   *  overrides.launch 缺省=即时开 fake 会话并记录；resolveBinaryImpl
   *  缺省=cached 档（executor 不触真供给链）。 */
  function buildService(
    overrides: {
      launch?: (
        opts: BrowserLaunchOptions,
      ) => Promise<{ page: PlaywrightPageLike; close(): Promise<void> }>;
      vaultGetImpl?: jest.Mock;
      resolveBinaryImpl?: () => Promise<BrowserResolution>;
      /** EventBus.publish 替身实现（缺省记录调用——抛错面按用例注入） */
      publishImpl?: (...args: unknown[]) => unknown;
    } = {},
  ): UitestExecutorService {
    launchCalls = [];
    sessions = [];
    closeFns = [];
    follows = new TeamFollowService(db.prisma);
    publishSpy = jest.fn(
      overrides.publishImpl as (...args: unknown[]) => unknown,
    );
    const bus = { publish: publishSpy } as unknown as EventBusService;
    const launch =
      overrides.launch ??
      (async (opts: BrowserLaunchOptions) => {
        launchCalls.push(opts);
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      });
    vaultGet =
      overrides.vaultGetImpl ??
      jest.fn(async () => {
        throw new Error('凭据不存在');
      });
    vault = { get: vaultGet } as unknown as VaultService;
    return new UitestExecutorService(
      repo,
      centralCases,
      vault,
      follows,
      bus,
      dataRoot,
      {
        resolveBinary:
          overrides.resolveBinaryImpl ??
          (async () => ({
            executablePath: '/fake/chrome',
            channel: null,
            source: 'cached',
          })),
        launch,
      },
    );
  }

  beforeEach(() => {
    behavior = {};
  });

  afterEach(async () => {
    if (service) service.onModuleDestroy(); // 同步置停（当前 run 收尾后循环退出）
    service = undefined as unknown as UitestExecutorService;
    jest.restoreAllMocks();
  });

  beforeAll(async () => {
    db = await createTestDb();
    teamMembers = new TeamMemberService(db.prisma);
    repo = new UitestRunRepository(db.prisma, teamMembers);
    centralCases = new CentralCaseService(db.prisma, teamMembers);
    dataRoot = db.dataRoot;
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  // —— runOnce happy path ——

  it('runOnce happy path：fake page 全绿——步骤落行/finishRun passed/截图落盘 relPath/绝对 url 导航', async () => {
    const stepsJson = happyStepsJson();
    const caseId = await insertCase({ stepsJson });
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });

    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      centralCaseId: caseId,
      triggerType: 'manual',
      status: 'passed',
      stepTotal: 4,
      stepPassed: 4,
      stepFailed: 0,
      triggeredByMemberId: 'member-1',
      automationRunId: null,
      finishedAt: expect.any(Date) as Date,
      errorText: null,
    });
    // 执行时步骤快照 = 用例当前版 stepsJson 逐字
    expect(rows[0].stepsSnapshotJson).toBe(stepsJson);

    const runId = rows[0].id;
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId },
      orderBy: { stepIndex: 'asc' },
    });
    expect(steps.map((s) => s.status)).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
    ]);
    expect(steps.map((s) => s.stepTitle)).toEqual([
      'goto',
      'act:fill',
      'expect:text',
      'screenshot',
    ]);
    // screenshot 步产物归档 runs 域（rel 正斜杠 + 文件真实存在）
    expect(steps[3].screenshotRelPath).toBe(`uitest/runs/${runId}/step-3.png`);
    expect(
      existsSync(join(dataRoot, 'uitest', 'runs', runId, 'step-3.png')),
    ).toBe(true);
    // goto 以 baseUrl 解析为绝对地址（相对 /login → host 拼接；timeout
    // 以 options 对象透传——driver 面 page.goto(url, { timeout })）
    expect(sessions[0].raw.goto).toHaveBeenCalledWith(
      'https://example.com/login',
      { timeout: expect.any(Number) as number },
    );
    // 会话收口（执行完 close 闭包被调）
    expect(closeFns[0]).toHaveBeenCalledTimes(1);
  });

  // —— R97：TestRun 行锁后才落 ——

  it('TestRun 行锁后才落：launch 挂起窗口 listRuns 空且不落行，释放后才落（R97 排队不进台账）', async () => {
    const caseId = await insertCase();
    let release!: () => void;
    const gated = new Promise<void>((resolve) => {
      release = resolve;
    });
    service = buildService({
      launch: async (opts) => {
        launchCalls.push(opts);
        await gated;
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    const createSpy = jest.spyOn(repo, 'createRun');
    const running = service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    // launch 挂起（锁未获取）：台账零行、createRun 未触
    await waitFor(() => launchCalls.length === 1);
    expect(await repo.listRuns(caseId)).toEqual([]);
    expect(createSpy).not.toHaveBeenCalled();
    release();
    await running;
    expect(await repo.listRuns(caseId)).toHaveLength(1);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  // —— FIFO 串行 + queueDepth ——

  it('FIFO 串行：前 run 收尾后下个 run 才进 getCase，queueDepth 观测排队', async () => {
    const caseA = await insertCase();
    const caseB = await insertCase();
    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    service = buildService({
      // 首个 launch 挂起（锁持有面），可释放；后续 launch 即时
      launch: async (opts) => {
        launchCalls.push(opts);
        if (launchCalls.length === 1) await gateA;
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    // 事件序表（经真实服务透传记录；事件先记后委托——引擎瞬态不打断
    // 事件面；runId→caseId 由 createRun 捕获映射，spy 内零 DB 读）
    const events: string[] = [];
    const origGetCase = centralCases.getCase.bind(
      centralCases,
    ) as typeof centralCases.getCase;
    const getCaseSpy = jest
      .spyOn(centralCases, 'getCase')
      .mockImplementation(async (id: string) => {
        events.push(`getCase:${id}`);
        return origGetCase(id);
      });
    const runCaseById = new Map<string, string>();
    const origCreate = repo.createRun.bind(repo) as typeof repo.createRun;
    jest.spyOn(repo, 'createRun').mockImplementation(async (input) => {
      const created = await origCreate(input);
      runCaseById.set(created.id, input.centralCaseId);
      events.push(`createRun:${input.centralCaseId}`);
      return created;
    });
    const origFinish = repo.finishRun.bind(repo) as typeof repo.finishRun;
    const finishSpy = jest
      .spyOn(repo, 'finishRun')
      .mockImplementation(async (id, result) => {
        events.push(`finishRun:${runCaseById.get(id) ?? id}`);
        return origFinish(id, result);
      });

    await service.onModuleInit();
    service.enqueue({
      centralCaseId: caseA,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    service.enqueue({
      centralCaseId: caseB,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });

    // A 已开跑（锁持有）：B 尚未入 getCase——串行实证；B 在队里
    await waitFor(() => launchCalls.length === 1);
    expect(getCaseSpy.mock.calls.length).toBe(1);
    expect(service.queueDepth()).toBe(1);

    releaseA();
    await waitFor(() => finishSpy.mock.calls.length === 2);
    // FIFO：A 全程（含 finishRun）先于 B 的 getCase
    expect(events.filter((e) => e.startsWith('finishRun'))).toEqual([
      `finishRun:${caseA}`,
      `finishRun:${caseB}`,
    ]);
    const idxA = events.indexOf(`finishRun:${caseA}`);
    const idxB = events.indexOf(`getCase:${caseB}`);
    expect(idxA).toBeGreaterThan(-1);
    expect(idxB).toBeGreaterThan(idxA);
    expect(service.queueDepth()).toBe(0);
  });

  // —— enqueue 去重 ——

  it('enqueue 同任务 in-flight 去重：执行中二次 enqueue 被拒；跨 triggerType 不互斥照常排队', async () => {
    const caseId = await insertCase();
    let release!: () => void;
    const gated = new Promise<void>((resolve) => {
      release = resolve;
    });
    service = buildService({
      launch: async (opts) => {
        launchCalls.push(opts);
        if (launchCalls.length === 1) await gated;
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    await service.onModuleInit();
    service.enqueue({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    service.enqueue({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    }); // 同任务 in-flight（含排队中）→ 去重跳过
    await waitFor(() => launchCalls.length === 1);
    expect(service.queueDepth()).toBe(0); // 第二次未入队
    // 跨 triggerType 不互斥（manual 与 schedule 是不同任务面）→ 照常入队
    service.enqueue({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'schedule',
      automationRunId: 7,
    });
    expect(service.queueDepth()).toBe(1);
    release();
    await waitFor(async () => {
      const list = await repo.listRuns(caseId);
      return list.length === 2 && list.every((r) => r.status !== 'running');
    }, 5000);
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
      orderBy: { startedAt: 'asc' },
    });
    expect(rows.map((r) => r.triggerType)).toEqual(['manual', 'schedule']);
    expect(rows[1].automationRunId).toBe(7);
  });

  // —— 凭据注入（Review Focus 4） ——

  it('凭据注入：vault.get 被调 + plaintext 入 launch storageState；失败步日志/台账/错误路径无明文', async () => {
    const PLAINTEXT = '{"cookies":[],"origins":[]}';
    const caseId = await insertCase({
      credentialId: 'cred-ref-1',
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'act',
          action: 'click',
          locators: [{ by: 'testId', id: 'btn' }],
        },
      ]),
    });
    behavior.actError = '元素不可点击';
    service = buildService({
      vaultGetImpl: jest.fn(async () => ({
        plaintext: PLAINTEXT,
        version: 3,
        lastRefreshedAt: new Date(),
      })),
    });
    const logMessages: string[] = [];
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, m).mockImplementation(function (
        ...args: unknown[]
      ) {
        logMessages.push(args.map((a) => String(a)).join(' '));
        return undefined;
      });
    }

    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });

    expect(vaultGet).toHaveBeenCalledWith('cred-ref-1');
    expect(launchCalls[0].storageState).toBe(PLAINTEXT);
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows[0]).toMatchObject({ status: 'failed', errorText: null });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: rows[0].id },
    });
    const failed = steps.find((s) => s.status === 'failed');
    expect(failed?.errorText).toBe('元素不可点击');
    // 明文不出进程：日志与台账全部文本均无凭据内容（R81/R91）
    const allText = [
      ...logMessages,
      ...steps.map((s) => s.errorText ?? ''),
      rows[0].errorText ?? '',
    ].join('\n');
    expect(allText).not.toContain(PLAINTEXT);
    expect(allText).not.toContain('cookies');
  });

  it('凭据解封失败硬失败（评审 I1）：不落行+上抛+类别标注；VaultKeyMismatch 与其他错误分档', async () => {
    const caseId = await insertCase({
      credentialId: 'cred-ref-missing',
      stepsJson: happyStepsJson(),
    });
    // 档一：密钥不匹配（VaultKeyMismatchError）→ 类别入文案
    service = buildService({
      vaultGetImpl: jest.fn(async () => {
        throw new VaultKeyMismatchError();
      }),
    });
    const logMessages: string[] = [];
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, m).mockImplementation(function (
        ...args: unknown[]
      ) {
        logMessages.push(args.map((a) => String(a)).join(' '));
        return undefined;
      });
    }
    const createSpy = jest.spyOn(repo, 'createRun');
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toThrow(/凭据不可用.*密钥不匹配/);
    expect(createSpy).not.toHaveBeenCalled();
    expect(launchCalls).toHaveLength(0); // 硬失败在 launch 前（不触供给/浏览器）
    expect(await repo.listRuns(caseId)).toEqual([]); // 不落行
    expect(logMessages.join('\n')).toContain('凭据不可用');

    // 档二：其他错误（内部原因原文）→ 类别「解封失败」，原文不透传
    // （错误文案/日志只带类别+ref——JSON.parse/解密报错文本可能自带输入
    // 片段，透传即回显凭据内容）
    logMessages.length = 0;
    const service2 = buildService({
      vaultGetImpl: jest.fn(async () => {
        throw new Error('内部解密细节泄露风险片段');
      }),
    });
    await expect(
      service2.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toThrow(/凭据不可用.*解封失败/);
    // 错误文案与日志只有类别+ref——原因原文（伪造的内部细节）不透传
    expect(logMessages.join('\n')).not.toContain('内部解密细节泄露风险片段');
    service2.onModuleDestroy();
  });

  // —— 混版本守卫（FG 批 2027-01-02，混版本能力门控，台账 P2-9）：守卫与
  //     启动自检的判定逻辑在 uitest-step-features*.spec 钉，这里只钉执行器
  //     接线——对模块导出打桩（chat-runner.spec 的 chatStreamOrchestrator
  //     先例）；三条都不留桩到下一条（afterEach restoreAllMocks）——

  describe('混版本守卫（FG 批，台账 P2-9）', () => {
    it('守卫上抛 → 不落 run 行、不起浏览器、不解封凭据', async () => {
      const caseId = await insertCase({
        stepsJson: JSON.stringify([
          {
            kind: 'act',
            action: 'click',
            locators: [{ by: 'css', selector: '#a' }],
            frames: [[{ by: 'css', selector: 'iframe' }]],
          },
        ]),
        credentialId: 'cred-frames',
      });
      jest
        .spyOn(stepFeatures, 'assertRunnableOnThisRuntime')
        .mockImplementation(() => {
          throw new Error(stepFeatures.UITEST_FRAMES_UNSUPPORTED_MESSAGE);
        });
      service = buildService();
      const createSpy = jest.spyOn(repo, 'createRun');
      await expect(
        service.runOnce({
          centralCaseId: caseId,
          triggeredByMemberId: 'member-1',
          triggerType: 'schedule',
        }),
      ).rejects.toThrow(stepFeatures.UITEST_FRAMES_UNSUPPORTED_MESSAGE);
      expect(createSpy).not.toHaveBeenCalled();
      expect(launchCalls).toHaveLength(0);
      expect(vaultGet).not.toHaveBeenCalled();
      expect(await repo.listRuns(caseId)).toEqual([]);
    });

    it('守卫放行时不多拦', async () => {
      const caseId = await insertCase();
      jest
        .spyOn(stepFeatures, 'assertRunnableOnThisRuntime')
        .mockImplementation(() => undefined);
      service = buildService();
      await expect(
        service.runOnce({
          centralCaseId: caseId,
          triggeredByMemberId: 'member-1',
          triggerType: 'manual',
        }),
      ).resolves.toBeDefined();
      const rows = await repo.listRuns(caseId);
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('passed');
    });

    it('启动自检接线：onModuleInit 调一次 warnIfRuntimeCoreStale', async () => {
      const warnSpy = jest
        .spyOn(stepFeatures, 'warnIfRuntimeCoreStale')
        .mockImplementation(() => undefined);
      service = buildService();
      await service.onModuleInit();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.any(Logger));
    });
  });

  it('降级路径 warn 日志（评审 I2）：channel 降级带 channel 名、首用下载带二进制路径；首选档静默', async () => {
    const caseId = await insertCase();
    const logMessages: string[] = [];
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, m).mockImplementation(function (
        ...args: unknown[]
      ) {
        logMessages.push(args.map((a) => String(a)).join(' '));
        return undefined;
      });
    }
    // channel 降级档：warn 含实际 channel
    service = buildService({
      resolveBinaryImpl: async () => ({
        executablePath: null,
        channel: 'msedge',
        source: 'channel',
      }),
    });
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(logMessages.join('\n')).toContain('channel=msedge');

    // downloaded 档：warn 含二进制路径
    logMessages.length = 0;
    const service2 = buildService({
      resolveBinaryImpl: async () => ({
        executablePath: '/opt/dl/chromium-1234/chrome',
        channel: null,
        source: 'downloaded',
      }),
    });
    await service2.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(logMessages.join('\n')).toContain('chromium-1234');
    service2.onModuleDestroy();

    // 首选档（cached）：静默——无降级/下载 warn
    logMessages.length = 0;
    const service3 = buildService(); // 缺省 cached fake
    await service3.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(logMessages.join('\n')).not.toContain('降级');
    expect(logMessages.join('\n')).not.toContain('首用下载');
    service3.onModuleDestroy();
  });

  // —— 视觉三态 ——

  it('first-run 捕获=passed+基线落新名 step-1@1280x720.png（centralId 键控）+视口图归档（批 4 EN12：server 恒 CONTEXT_VIEWPORT）', async () => {
    const caseId = await insertCase({ stepsJson: visualStepsJson() });
    const actual = canvasPng(100, 100, 50, 50);
    behavior.screenshot = async () => actual;
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows[0]).toMatchObject({
      status: 'passed',
      stepTotal: 2,
      stepPassed: 2,
    });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: rows[0].id },
      orderBy: { stepIndex: 'asc' },
    });
    expect(steps[1]).toMatchObject({
      status: 'passed',
      errorText: '已捕获基线',
      screenshotRelPath: `uitest/runs/${rows[0].id}/step-1.png`,
    });
    // 基线落盘（R90 server 独立演进：centralId 键控；批 4 EN12：文件名带
    // viewport 归属——server 无 cfg.viewport 通道恒 CONTEXT_VIEWPORT
    // 1280×720，写侧一律新名）+ 字节即视口图
    const baselinePath = join(
      dataRoot,
      'uitest',
      'baselines',
      caseId,
      'step-1@1280x720.png',
    );
    expect(existsSync(baselinePath)).toBe(true);
    expect(readFileSync(baselinePath)).toEqual(actual);
    // 旧名不落（写侧一律新名——老基线只经读侧回退命中，零迁移）
    expect(
      existsSync(join(dataRoot, 'uitest', 'baselines', caseId, 'step-1.png')),
    ).toBe(false);
    // 视口图归档「设为新基线」数据源（R29① 同构）
    expect(
      existsSync(join(dataRoot, 'uitest', 'runs', rows[0].id, 'step-1.png')),
    ).toBe(true);
  });

  it('size mismatch=failed：基线尺寸过期文案，不落 diff 图（批 4：预置旧名基线经读侧回退命中）', async () => {
    const caseId = await insertCase({ stepsJson: visualStepsJson() });
    mkdirSync(join(dataRoot, 'uitest', 'baselines', caseId), {
      recursive: true,
    });
    // 预置**旧名** step-1.png（模拟批 4 前捕获的老基线）→ loadBaseline
    // 新名 miss → 旧名回退命中走比对
    writeFileSync(
      join(dataRoot, 'uitest', 'baselines', caseId, 'step-1.png'),
      canvasPng(10, 10),
    );
    const actual = canvasPng(20, 20);
    behavior.screenshot = async () => actual;
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows[0]).toMatchObject({ status: 'failed', errorText: null });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: rows[0].id },
      orderBy: { stepIndex: 'asc' },
    });
    expect(steps[1]).toMatchObject({
      status: 'failed',
      errorText: '基线尺寸过期：10×10→20×20',
      diffImageRelPath: null,
      screenshotRelPath: `uitest/runs/${rows[0].id}/step-1.png`,
    });
  });

  it('盘上只有旧名 step-1.png（老基线）→ 回退命中走比对：同图 passed 不重捕获，旧名零迁移、新名不落（批 4 EN12）', async () => {
    const caseId = await insertCase({ stepsJson: visualStepsJson() });
    const legacy = canvasPng(100, 100);
    const baselineDir = join(dataRoot, 'uitest', 'baselines', caseId);
    mkdirSync(baselineDir, { recursive: true });
    writeFileSync(join(baselineDir, 'step-1.png'), legacy);
    behavior.screenshot = async () => canvasPng(100, 100);
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows[0]).toMatchObject({ status: 'passed' });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: rows[0].id },
      orderBy: { stepIndex: 'asc' },
    });
    // 回退命中旧名基线 → 比对同图通过（而非「已捕获基线」重捕获）
    expect(steps[1]).toMatchObject({ status: 'passed', errorText: null });
    // 老基线零迁移：旧名逐字节未动；比对语义不写新名
    expect(readFileSync(join(baselineDir, 'step-1.png'))).toEqual(legacy);
    expect(existsSync(join(baselineDir, 'step-1@1280x720.png'))).toBe(false);
  });

  it('新旧并存 → 只读新名：新名命中比对，旧名不再被读（读侧新名优先，批 4 EN12）', async () => {
    const caseId = await insertCase({ stepsJson: visualStepsJson() });
    // 旧名=全黑（若被读则 diff 25% 必 failed），新名=白块 50×50 与 actual
    // 同图 → 只有读新名才 passed
    const baselineDir = join(dataRoot, 'uitest', 'baselines', caseId);
    mkdirSync(baselineDir, { recursive: true });
    writeFileSync(join(baselineDir, 'step-1.png'), canvasPng(100, 100));
    writeFileSync(
      join(baselineDir, 'step-1@1280x720.png'),
      canvasPng(100, 100, 50, 50),
    );
    behavior.screenshot = async () => canvasPng(100, 100, 50, 50);
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows[0]).toMatchObject({ status: 'passed' });
    // 旧名未被覆写（只读不写）
    expect(readFileSync(join(baselineDir, 'step-1.png'))).toEqual(
      canvasPng(100, 100),
    );
  });

  it('截图失败=step error 且基线不写（Review Focus 2）：run error、无存证图、余步 skipped', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        { kind: 'expect', matcher: 'screenshot', args: {} },
        { kind: 'screenshot', note: '兜底' },
      ]),
    });
    behavior.screenshot = async () => {
      throw new Error('CDP 瞬断');
    };
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows[0]).toMatchObject({
      status: 'error',
      errorText: '视觉步截图失败：CDP 瞬断',
    });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: rows[0].id },
      orderBy: { stepIndex: 'asc' },
    });
    expect(steps[1]).toMatchObject({
      status: 'error',
      errorText: '视觉步截图失败：CDP 瞬断',
      screenshotRelPath: null,
    });
    expect(steps[2].status).toBe('skipped');
    // 基线不写：目标名文件不存在（取图失败进不了比对，捕获门不开；
    // 批 4：基线名=step-<n>@1280x720.png）
    const baselineDir = join(dataRoot, 'uitest', 'baselines', caseId);
    expect(existsSync(join(baselineDir, 'step-1@1280x720.png'))).toBe(false);
  });

  // —— 404 语义 ——

  it('中心用例不存在：不落 run 行，上抛「用例不存在」', async () => {
    service = buildService();
    const createSpy = jest.spyOn(repo, 'createRun');
    await expect(
      service.runOnce({
        centralCaseId: 'missing-case',
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toMatchObject({ message: '用例不存在' });
    expect(createSpy).not.toHaveBeenCalled();
    expect(await repo.listRuns('missing-case')).toEqual([]);
  });

  // —— run 终态通知（四期五线通知关注 spec 2026-11-30，R101/R102/R103/R108） ——

  /** 直插关注行（受众面只关心订阅集本身——toggle 面已在 service spec 钉） */
  async function insertFollow(
    memberId: string,
    targetType: 'case' | 'schedule',
    targetId: string,
  ): Promise<void> {
    await db.prisma.teamFollow.create({
      data: { memberId, targetType, targetId },
    });
  }

  /** 取 publish 替身首帧的载荷（通知测试断言面——帧形状单面） */
  function firstPublishedPayload(): UitestRunFinishedPayload {
    expect(publishSpy).toHaveBeenCalled();
    const event = publishSpy.mock.calls[0][0] as ServerEvent;
    expect(event.type).toBe('uitestRun.finished');
    return event.payload as UitestRunFinishedPayload;
  }

  it('manual passed：publish 载荷全字段且受众=触发者（R102 case 关注者 passed 不收），publish 在 finishRun 之后', async () => {
    const caseId = await insertCase();
    await insertFollow('member-2', 'case', caseId); // 关注者对 passed 静默
    service = buildService();
    const finishSpy = jest.spyOn(repo, 'finishRun');
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const payload = firstPublishedPayload();
    expect(payload).toEqual({
      runId: expect.any(String) as string,
      centralCaseId: caseId,
      caseName: '团队用例',
      status: 'passed',
      stepTotal: 4,
      stepPassed: 4,
      stepFailed: 0,
      triggerType: 'manual',
      triggeredByMemberId: 'member-1',
      audienceMemberIds: ['member-1'],
    });
    // manual 不携 scheduleTaskId（载荷可选键缺席——非 null 占位）
    expect('scheduleTaskId' in payload).toBe(false);
    expect(payload.runId).toBe(
      (
        await db.prisma.testRun.findFirstOrThrow({
          where: { centralCaseId: caseId },
        })
      ).id,
    );
    // R108 挂点序：finishRun 先于 publish
    expect(publishSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
      finishSpy.mock.invocationCallOrder[0],
    );
  });

  it('manual failed：受众=触发者∪case 关注者（R102 failed 全集），载荷计数与台账一致', async () => {
    const caseId = await insertCase();
    await insertFollow('member-2', 'case', caseId);
    await insertFollow('member-3', 'case', caseId);
    behavior.actError = '元素不可点击';
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const payload = firstPublishedPayload();
    expect(payload).toMatchObject({
      centralCaseId: caseId,
      status: 'failed',
      triggerType: 'manual',
      triggeredByMemberId: 'member-1',
    });
    expect([...payload.audienceMemberIds].sort()).toEqual(
      ['member-1', 'member-2', 'member-3'].sort(),
    );
    // 载荷计数与台账行一致（同源数据面）
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(payload).toMatchObject({
      runId: row.id,
      stepTotal: row.stepTotal,
      stepPassed: row.stepPassed,
      stepFailed: row.stepFailed,
    });
    expect(payload.stepFailed).toBeGreaterThan(0);
  });

  it('schedule failed：受众=创建者∪双粒度关注者去重（R101），scheduleTaskId 经 automationRun 反查携带', async () => {
    const caseId = await insertCase();
    await insertFollow('member-2', 'case', caseId);
    await insertFollow('member-3', 'schedule', '4242');
    await insertFollow('member-2', 'schedule', '4242'); // 双粒度重复成员——去重
    const autoRun = await db.prisma.automationRun.create({
      data: { taskId: 4242, triggerType: 'schedule', status: 'running' },
    });
    behavior.actError = '元素不可点击'; // 必败步——run failed（failed 全集保留）
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1', // 调度创建者即触发者（R110）
      triggerType: 'schedule',
      automationRunId: autoRun.id,
    });
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const payload = firstPublishedPayload();
    expect(payload.scheduleTaskId).toBe(4242);
    expect(payload.triggerType).toBe('schedule');
    expect([...payload.audienceMemberIds].sort()).toEqual(
      ['member-1', 'member-2', 'member-3'].sort(),
    );
    expect(new Set(payload.audienceMemberIds).size).toBe(
      payload.audienceMemberIds.length,
    );
  });

  it('schedule passed：不 publish（R102 调度 passed 静默——受众筛后空），run 照常落账', async () => {
    const caseId = await insertCase();
    await insertFollow('member-2', 'case', caseId); // 关注者不收 passed
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'schedule',
    }); // 无 automationRunId（直调面）——反查短路，受众 passed 恒空
    expect(publishSpy).not.toHaveBeenCalled();
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row.status).toBe('passed');
  });

  it('schedule passed 全链（真实调度形状）：automationRunId 入队→反查→受众全链走通，passed 照样零 publish（R102 端到端钉）', async () => {
    const caseId = await insertCase();
    await insertFollow('member-2', 'case', caseId);
    // taskId 5151 与兄弟例 4242 异号——同文件共享 TestDb，唯一三元组避撞
    await insertFollow('member-3', 'schedule', '5151'); // 双粒度关注者在场——R102 筛后仍空
    const autoRun = await db.prisma.automationRun.create({
      data: { taskId: 5151, triggerType: 'schedule', status: 'running' },
    });
    service = buildService();
    // 全链实证（区分既有「直调面」例）：反查与受众计算被真实触达——
    // automationRunId 在场即走 findScheduleTaskId 反查→computeAudience 全量，
    // R102 passed 筛（仅 manual 触发者保留）把受众清空 → 零 publish
    const findSpy = jest.spyOn(repo, 'findScheduleTaskId');
    const audienceSpy = jest.spyOn(follows, 'computeAudience');
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'schedule',
      automationRunId: autoRun.id,
    });
    expect(findSpy).toHaveBeenCalledWith(autoRun.id);
    expect(audienceSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        centralCaseId: caseId,
        triggerType: 'schedule',
        triggeredByMemberId: 'member-1',
        scheduleTaskId: 5151,
        status: 'passed',
      }),
    );
    expect(publishSpy).not.toHaveBeenCalled();
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row).toMatchObject({
      status: 'passed',
      triggerType: 'schedule',
      automationRunId: autoRun.id,
    });
  });

  it('publish 抛错 run 照常落账（Review Focus 2）：finishRun 先已发生、恰一次收口、runOnce 正常返回', async () => {
    const caseId = await insertCase();
    behavior.actError = '元素不可点击';
    service = buildService({
      publishImpl: () => {
        throw new Error('订阅者异常风暴');
      },
    });
    const finishSpy = jest.spyOn(repo, 'finishRun');
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).resolves.toMatchObject({ status: 'failed' });
    // finishRun 先于 publish（落账在通知前——Review Focus 2 断言面）
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(publishSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
      finishSpy.mock.invocationCallOrder[0],
    );
    // 恰一次 finishRun（publish 抛错未误触捕获路径二次收口——终态守卫虽
    // 兜住行不动，runOnce 返回面不被打断才算吞干净）
    expect(finishSpy).toHaveBeenCalledTimes(1);
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row.status).toBe('failed');
  });

  it('computeAudience 抛错同面吞掉+warn（fire-and-forget 全链）：run 照常落账、零 publish', async () => {
    const caseId = await insertCase();
    service = buildService();
    const logMessages: string[] = [];
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, m).mockImplementation(function (
        ...args: unknown[]
      ) {
        logMessages.push(args.map((a) => String(a)).join(' '));
        return undefined;
      });
    }
    const audienceSpy = jest
      .spyOn(follows, 'computeAudience')
      .mockRejectedValue(new Error('受众库断连'));
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).resolves.toMatchObject({ status: 'passed' });
    expect(audienceSpy).toHaveBeenCalled();
    expect(publishSpy).not.toHaveBeenCalled();
    expect(logMessages.join('\n')).toContain('终态通知');
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row.status).toBe('passed');
  });

  it('捕获路径挂点（R108 挂点二）：执行中断 error 收口后同发布（status=error 计数 4/0/0，finishRun 后）', async () => {
    const caseId = await insertCase();
    service = buildService();
    // 首次 finishRun 抛错（模拟收口面中断）→ catch 路径二次收口 error +
    // 挂点二发布；mock 首调抛错、次调委托真库（收口面真实落行）
    const origFinish = repo.finishRun.bind(repo) as typeof repo.finishRun;
    let finishCalls = 0;
    const finishSpy = jest
      .spyOn(repo, 'finishRun')
      .mockImplementation(async (id, result) => {
        finishCalls += 1;
        if (finishCalls === 1) throw new Error('收口面中断');
        return origFinish(id, result);
      });
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toThrow(/收口面中断/);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const payload = firstPublishedPayload();
    expect(payload).toEqual({
      runId: expect.any(String) as string,
      centralCaseId: caseId,
      caseName: '团队用例',
      status: 'error',
      stepTotal: 4,
      stepPassed: 0,
      stepFailed: 0,
      triggerType: 'manual',
      triggeredByMemberId: 'member-1',
      audienceMemberIds: ['member-1'],
    });
    // 挂点二序：二次 finishRun（error 收口）先于 publish
    expect(publishSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
      finishSpy.mock.invocationCallOrder[1],
    );
    // 行已收口 error（best-effort 收口真实落行——防悬挂 running）
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row).toMatchObject({
      status: 'error',
      errorText: '重放中断: 收口面中断',
    });
  });

  it('中断收口 stepTotal 口径（P2-6）：catch 路径 finishRun 落 steps.length 非零（与已解析步骤数一致）', async () => {
    const caseId = await insertCase();
    service = buildService();
    // 照既有中断用例形态：首次 finishRun 抛错 → catch 路径二次收口——
    // stepTotal 必须是 steps.length（happyStepsJson 四步）非 0，与桌面
    // replayCase 同路径口径一致
    const origFinish = repo.finishRun.bind(repo) as typeof repo.finishRun;
    let finishCalls = 0;
    jest.spyOn(repo, 'finishRun').mockImplementation(async (id, result) => {
      finishCalls += 1;
      if (finishCalls === 1) throw new Error('收口面中断');
      return origFinish(id, result);
    });
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toThrow(/收口面中断/);
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row.stepTotal).toBe(4);
    expect(firstPublishedPayload().stepTotal).toBe(4);
  });

  it('failStaleRunning 零 publish（Review Focus 3）：重启扫行不发布（R108 运维事件非测试信号）', async () => {
    const caseId = await insertCase();
    await db.prisma.testRun.create({
      data: {
        centralCaseId: caseId,
        triggerType: 'schedule',
        status: 'running',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: 'member-1',
      },
    });
    service = buildService();
    await service.onModuleInit();
    const row = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    expect(row.status).toBe('error');
    expect(publishSpy).not.toHaveBeenCalled();
  });

  // —— 启动扫行 ——

  it('onModuleInit failStaleRunning：遗留 running 行置 error「进程重启中断」', async () => {
    const caseId = await insertCase();
    await db.prisma.testRun.create({
      data: {
        centralCaseId: caseId,
        triggerType: 'manual',
        status: 'running',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: 'member-1',
      },
    });
    service = buildService();
    await service.onModuleInit();
    const row = await db.prisma.testRun.findFirst({
      where: { centralCaseId: caseId },
    });
    expect(row).toMatchObject({
      status: 'error',
      errorText: '进程重启中断',
      finishedAt: expect.any(Date) as Date,
    });
    // 扫行后队列循环已就位（空队 idle 不炸）——enqueue 可正常处理
    service.enqueue({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    await waitFor(async () => (await repo.listRuns(caseId)).length === 2);
  });

  // —— 工程版批 1 Task 12b（EN1/EN2/EN5/EN6 executor 同构消费——语义与
  //     桌面 replayCase Task 11 逐字对齐：重试留痕=每 attempt 一行 TestRun、
  //     dataset 摘要取首个失败无失败取首个；server 无 observe/screencast 面） ——

  it('configJson=null 回归：单 run 无重试无注入（无配置逐行为零变化）', async () => {
    const caseId = await insertCase();
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary).toMatchObject({
      status: 'passed',
      totalSteps: 4,
      passedSteps: 4,
    });
    expect(
      await db.prisma.testRun.count({ where: { centralCaseId: caseId } }),
    ).toBe(1);
    expect(launchCalls).toHaveLength(1);
  });

  it('configJson 非法：先于 run 行受控上抛（不落残缺行、不触浏览器——照桌面口径）', async () => {
    const caseId = await insertCase({ configJson: '{"vars":1}' });
    service = buildService();
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toThrow(/configJson/);
    expect(launchCalls).toHaveLength(0);
    expect(
      await db.prisma.testRun.count({ where: { centralCaseId: caseId } }),
    ).toBe(0);
  });

  it('EN2 vars 三层合并后层胜：静态 vars < dataset 行 < ExecuteRequest.varsOverride（goto 收插值实参）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login?env=${env}&user=${user}' },
      ]),
      configJson: JSON.stringify({
        vars: { env: 'dev', user: 'static' },
        datasets: [{ user: 'row-user' }],
      }),
    });
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
      varsOverride: { env: 'staging' },
    });
    expect(sessions[0].raw.goto).toHaveBeenCalledWith(
      'https://example.com/login?env=staging&user=row-user',
      { timeout: expect.any(Number) as number },
    );
  });

  it('EN2 varsOverride 单独生效（无 configJson）：ExecuteRequest 直调面注入插值', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/x?env=${env}' }]),
    });
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
      varsOverride: { env: 'qa' },
    });
    expect(sessions[0].raw.goto).toHaveBeenCalledWith(
      'https://example.com/x?env=qa',
      { timeout: expect.any(Number) as number },
    );
  });

  it('EN5/EN6 retryCount=1 首跑 failed：重试一次成功——两行 TestRun（failed+passed）、每 attempt 全新会话、返回摘要=重试成功 run', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'act',
          action: 'click',
          locators: [{ by: 'testId', id: 'btn' }],
        },
      ]),
      configJson: JSON.stringify({ retryCount: 1 }),
    });
    behavior.actError = '元素不可点击';
    service = buildService({
      // 第二次 launch 起放行（首跑 failed → retry 全新会话转绿）
      launch: async (opts) => {
        launchCalls.push(opts);
        if (launchCalls.length > 1) behavior.actError = undefined;
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary).toMatchObject({ status: 'passed', error: null });
    // 每 attempt 全新浏览器会话（桌面 executeOnce 同构——状态不跨 run 串味）
    expect(launchCalls).toHaveLength(2);
    expect(closeFns).toHaveLength(2);
    expect(closeFns.every((c) => c.mock.calls.length === 1)).toBe(true);
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows.map((r) => r.status).sort()).toEqual(['failed', 'passed']);
    expect(rows.some((r) => r.id === summary.id && r.status === 'passed')).toBe(
      true,
    );
  });

  it('EN6 error 不重试：截图失败步=error 终态，retryCount=1 也只一行一 attempt', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        { kind: 'expect', matcher: 'screenshot', args: {} },
      ]),
      configJson: JSON.stringify({ retryCount: 1 }),
    });
    behavior.screenshot = async () => {
      throw new Error('CDP 瞬断');
    };
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('error');
    expect(launchCalls).toHaveLength(1);
    expect(
      await db.prisma.testRun.count({ where: { centralCaseId: caseId } }),
    ).toBe(1);
  });

  it('EN6 重试轮次留痕：failed 首跑后重试遇 error → 摘要 error 前缀 [retry 第2次]（真实留痕=两行 TestRun；耗尽 failed 无 error 字段不前缀——桌面 uitest-ipc.test 同构）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'act',
          action: 'click',
          locators: [{ by: 'testId', id: 'btn' }],
        },
        { kind: 'expect', matcher: 'screenshot', args: {} },
      ]),
      configJson: JSON.stringify({ retryCount: 2 }),
    });
    behavior.actError = '元素不可点击';
    service = buildService({
      // 第二次 launch 起：click 放行、截图改抛——重试 attempt 转 error
      // 终态（首跑 failed：click 败即停，截图步 skipped 不触达）
      launch: async (opts) => {
        launchCalls.push(opts);
        if (launchCalls.length > 1) {
          behavior.actError = undefined;
          behavior.screenshot = async () => {
            throw new Error('CDP 瞬断');
          };
        }
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    // 重试后终态 error（带 errorText）→ 摘要=该 run 且前缀留痕
    expect(summary.status).toBe('error');
    expect(summary.error).toMatch(/^\[retry 第2次\]/);
    expect(summary.error).toContain('视觉步截图失败');
    // 真实留痕=每 attempt 一行 TestRun（首 failed + 重试 error）
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows.map((r) => r.status).sort()).toEqual(['error', 'failed']);
    expect(rows.some((r) => r.id === summary.id && r.status === 'error')).toBe(
      true,
    );
  });

  it('EN5 datasets 两行两 run：每行独立 TestRun 各自插值、全新会话；全 passed 摘要取首个', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login?user=${user}' }]),
      configJson: JSON.stringify({
        datasets: [{ user: 'alice' }, { user: 'bob' }],
      }),
    });
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    expect(
      await db.prisma.testRun.count({ where: { centralCaseId: caseId } }),
    ).toBe(2);
    expect(sessions).toHaveLength(2);
    // dataset 行序=launch 序（批内顺序执行）：行 alice/bob 各自插值导航
    expect(sessions[0].raw.goto).toHaveBeenCalledWith(
      'https://example.com/login?user=alice',
      { timeout: expect.any(Number) as number },
    );
    expect(sessions[1].raw.goto).toHaveBeenCalledWith(
      'https://example.com/login?user=bob',
      { timeout: expect.any(Number) as number },
    );
    // 摘要=实落 run 行之一（全 passed 无失败取首个——不断行序防时间戳并列）
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows.some((r) => r.id === summary.id)).toBe(true);
  });

  it('EN5 dataset 摘要规则：行 2 失败 → 返回摘要取首个失败 run（无失败取首个，桌面逐字对齐）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'expect',
          matcher: 'text',
          locators: [{ by: 'text', text: '${user}' }],
          args: { text: '${user}' },
          // 失败步轮询到步限时才结算——测试面给短限时防默认 30s 拖超时
          timeoutMs: 1000,
        },
      ]),
      configJson: JSON.stringify({
        datasets: [{ user: 'alice' }, { user: 'bob' }],
      }),
    });
    service = buildService({
      // 会话页文案固定 alice：行 user=alice 过、行 user=bob 的 text 期望步败
      launch: async (opts) => {
        launchCalls.push(opts);
        const mock = makeMockPage(behavior);
        for (const locator of Object.values(mock.loc)) {
          locator.innerText.mockImplementation(async () => '欢迎 alice');
        }
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary).toMatchObject({ status: 'failed', failedSteps: 1 });
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows.map((r) => r.status).sort()).toEqual(['failed', 'passed']);
    // 摘要=首个失败 run（bob 行），非首个执行 run（alice 行）
    expect(rows.some((r) => r.id === summary.id && r.status === 'failed')).toBe(
      true,
    );
  });

  it('EN1 stopOnFailure=false 透传：failed 步后续步照跑（收集全部失败非 skipped）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'act',
          action: 'click',
          locators: [{ by: 'testId', id: 'a' }],
        },
        {
          kind: 'act',
          action: 'click',
          locators: [{ by: 'testId', id: 'b' }],
        },
      ]),
      configJson: JSON.stringify({ stopOnFailure: false }),
    });
    behavior.actError = '元素不可点击';
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('failed');
    const run = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: run.id },
      orderBy: { stepIndex: 'asc' },
    });
    // stopOnFailure=false：两个 act 均执行均 failed（缺省 true 时第二行为
    // skipped——本例钉住透传面）
    expect(steps.map((s) => s.status)).toEqual(['passed', 'failed', 'failed']);
  });

  it('EN3 平铺截图 occurrence：loop 两轮 screenshot 子步两文件（k=0/k=1 后缀）+ 异 index 重置 k=0（桌面 persistUitestOutcomes 同构）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        {
          kind: 'loop',
          count: 2,
          steps: [{ kind: 'screenshot', note: '轮内取证' }],
        },
        { kind: 'screenshot', note: '收尾取证' },
      ]),
    });
    // 产物内容按序可区分——证明先写文件未被后写覆盖（同名覆盖缺陷即
    // step-0.png 内容被 shot-2 覆盖且 DB 首行 relPath 指向被覆盖文件）
    let shotSeq = 0;
    behavior.screenshot = async () => Buffer.from(`shot-${++shotSeq}`);
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    const run = await db.prisma.testRun.findFirstOrThrow({
      where: { centralCaseId: caseId },
    });
    const steps = await db.prisma.testStepResult.findMany({
      where: { runId: run.id },
    });
    // 平铺四行（uuid 主键无插入序——按产物/index 分组断言；子步行标题
    // 沿 stepTitleOf 快照 index 推导为父步「loop」，不以 title 区分）：
    // loop 两轮 screenshot 子步（index 0 同 index）+ 块通过摘要（无截图）+
    // 收尾主步（index 1）
    expect(steps).toHaveLength(4);
    // 同 index 两产物 k=0/k=1 两文件名（后缀防同名覆盖）；异 index 重置 k=0
    expect(
      steps
        .filter((s) => s.stepIndex === 0 && s.screenshotRelPath !== null)
        .map((s) => s.screenshotRelPath)
        .sort(),
    ).toEqual([
      `uitest/runs/${run.id}/step-0-1.png`,
      `uitest/runs/${run.id}/step-0.png`,
    ]);
    // 块通过摘要行照常落表（无截图产物）
    const loopSummary = steps.find(
      (s) => s.stepIndex === 0 && s.screenshotRelPath === null,
    );
    expect(loopSummary?.status).toBe('passed');
    expect(
      steps.filter((s) => s.stepIndex === 1).map((s) => s.screenshotRelPath),
    ).toEqual([`uitest/runs/${run.id}/step-1.png`]);
    const runsDir = join(dataRoot, 'uitest', 'runs', run.id);
    expect(readFileSync(join(runsDir, 'step-0.png')).toString()).toBe('shot-1');
    expect(readFileSync(join(runsDir, 'step-0-1.png')).toString()).toBe(
      'shot-2',
    );
    expect(readFileSync(join(runsDir, 'step-1.png')).toString()).toBe('shot-3');
  });

  // —— 工程版批 2 Task 6（EN7/EN8 server 同构，桌面 replayCase Task 5 对齐）——
  // 断言面 = 真实 runner → driver.applyNetMocks → fake page.route 的 pattern
  // 实参（launch seam 收 recordHarPath——server 的 context 装配在 defaultLaunch）

  it('EN7 cfg.netMocks 透传 runTestSteps：route 注册锚收到合并数组（glob 转换由真实 driver 承担）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
      configJson: JSON.stringify({
        netMocks: [
          {
            urlPattern: 'https://cdn.example.com/app.js',
            respond: { status: 200, body: 'stub' },
          },
        ],
      }),
    });
    behavior.withRoute = true;
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    const route = routeOf(sessions[0]);
    expect(route).toHaveBeenCalledTimes(1);
    expect(
      (route.mock.calls[0][0] as RegExp).test('https://cdn.example.com/app.js'),
    ).toBe(true);
  });

  it('EN8 cfg.harReplay → launch 收 recordHarPath（uitest/har/<centralCaseId>/<ts>.har，写前 mkdirp）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
      configJson: JSON.stringify({ harReplay: true }),
    });
    service = buildService();
    await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    const recordHarPath = launchCalls[0].recordHarPath;
    expect(recordHarPath).toBeDefined();
    expect(dirname(recordHarPath!)).toBe(
      join(dataRoot, 'uitest', 'har', caseId),
    );
    expect(basename(recordHarPath!)).toMatch(/^\d+\.har$/);
    // 写前 mkdirp：run 收口时 har 目录已在盘（Playwright 语义 context close
    // 落盘——落盘本体在真实浏览器面，E2E 留真链路）
    expect(existsSync(join(dataRoot, 'uitest', 'har', caseId))).toBe(true);
  });

  it('EN8 HAR 落盘可观测（批 2 挂账 P3-1）：close 落盘在——零 warn（正常路径零噪音）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
      configJson: JSON.stringify({ harReplay: true }),
    });
    // 替身在 close 时真写 HAR 文件（Playwright 语义 context close 落盘——
    // 真落盘是浏览器行为，替身面由 fake close 承担，两用例判定面真实）
    service = buildService({
      launch: async (opts) => {
        launchCalls.push(opts);
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const recordHarPath = opts.recordHarPath;
        const close = jest.fn(async () => {
          if (recordHarPath !== undefined) {
            writeFileSync(recordHarPath, '{}');
          }
        });
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn');
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    // HAR 文件真实在盘（close 落盘替身面）+ warn 全程未被调（cached 档
    // happy path 无降级告警——正常落盘零噪音）
    expect(existsSync(launchCalls[0].recordHarPath!)).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('EN8 HAR 未落盘告警：close 后 harPath 缺席——warn 带路径、不改 run 结论', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
      configJson: JSON.stringify({ harReplay: true }),
    });
    service = buildService(); // 缺省替身 close 只 close 不落盘（无真浏览器）
    const warnSpy = jest.spyOn(Logger.prototype, 'warn');
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    // 仅告警不改 run 结论（close 链吞错的落盘可观测面——磁盘满等静默
    // 失败会误导后续推导）
    expect(summary.status).toBe('passed');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0].join(' ')).toContain('HAR 录制文件未落盘');
    expect(warnSpy.mock.calls[0].join(' ')).toContain(
      launchCalls[0].recordHarPath!,
    );
  });

  it('EN8 req.harReplayPath → HAR 转临时 mocks 并入（cfg 规则在前、不写回中心用例 configJson）', async () => {
    const cfgJson = JSON.stringify({
      netMocks: [
        {
          urlPattern: 'https://cfg.example.com/rule',
          respond: { status: 204, body: '' },
        },
      ],
    });
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
      configJson: cfgJson,
    });
    // HAR 夹具落独立临时文件夹（真实读盘路径——桌面同构的入参面）
    const fixtureDir = mkdtempSync(join(tmpdir(), 'uitest-har-replay-'));
    const harPath = join(fixtureDir, 'replay.har');
    writeFileSync(
      harPath,
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: 'GET', url: 'https://har.example.com/user' },
              response: {
                status: 200,
                headers: [{ name: 'content-type', value: 'application/json' }],
                content: { text: '{"ok":true}' },
              },
            },
          ],
        },
      }),
    );
    behavior.withRoute = true;
    service = buildService();
    try {
      const summary = await service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
        harReplayPath: harPath,
      });
      expect(summary.status).toBe('passed');
      const route = routeOf(sessions[0]);
      expect(route).toHaveBeenCalledTimes(2);
      // 合并形状（批内裁定 5）：cfg 规则在前、HAR 条目在后
      expect(
        (route.mock.calls[0][0] as RegExp).test('https://cfg.example.com/rule'),
      ).toBe(true);
      expect(
        (route.mock.calls[1][0] as RegExp).test('https://har.example.com/user'),
      ).toBe(true);
      // 临时注入不写回中心用例 configJson
      const row = await db.prisma.centralTestCase.findFirstOrThrow({
        where: { id: caseId },
      });
      expect(row.configJson).toBe(cfgJson);
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  it('EN7 假绿防线（server 侧同构）：netMocks 非空 + 替身无 route 面 → run 收口 error 指名（不静默放行）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
      configJson: JSON.stringify({
        netMocks: [
          {
            urlPattern: 'https://x.example.com/a',
            respond: { status: 200, body: '' },
          },
        ],
      }),
    });
    service = buildService(); // 缺省 mock page 无 route 面
    await expect(
      service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).rejects.toThrow(/网络桩/);
    const rows = await db.prisma.testRun.findMany({
      where: { centralCaseId: caseId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('error');
    expect(rows[0].errorText).toContain('网络桩');
  });

  it('EN7/EN8 无 config/harReplayPath → 零变化：launch 无 recordHarPath 键、runner 不触 route（netMocks 键缺席）', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([{ kind: 'goto', url: '/login' }]),
    });
    // route 面在场也不触（netMocks 缺席 → runner 不调 applyNetMocks）
    behavior.withRoute = true;
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    expect('recordHarPath' in launchCalls[0]).toBe(false);
    expect(routeOf(sessions[0])).not.toHaveBeenCalled();
  });

  // —— EN13 trace 轻量版（工程版批 5）：executor run 终态 trace 落盘 ——

  it('EN13 trace 落盘：run 终态 runs/<runId>/trace.json——version/runId/caseId 字符串（Task 0 D1）/steps 按 outcomes 含 startedAt/network 空（替身无 on 面）/networkBuffered=0', async () => {
    const caseId = await insertCase(); // happy path 四步（goto/act/expect/screenshot）
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    const tracePath = join(
      dataRoot,
      'uitest',
      'runs',
      summary.id,
      'trace.json',
    );
    expect(existsSync(tracePath)).toBe(true);
    const trace = JSON.parse(readFileSync(tracePath, 'utf8')) as Record<
      string,
      unknown
    >;
    // 顶层结构（裁定 3）：id 双字段收宽——server runId=uuid 字符串、
    // caseId=centralCaseId 字符串（与桌面数字 id JSON 落盘双端同形）
    expect(trace.version).toBe(1);
    expect(trace.runId).toBe(summary.id);
    expect(trace.caseId).toBe(caseId);
    expect(typeof trace.finishedAt).toBe('number');
    expect(Array.isArray(trace.network)).toBe(true);
    expect(trace.networkBuffered).toBe(0);
    // steps 按 outcomes 序（替身 page 无 on → driver.network 缺席 → 每步归属空）
    const steps = trace.steps as Array<Record<string, unknown>>;
    expect(steps).toHaveLength(4);
    expect(steps.map((s) => s.kind)).toEqual([
      'goto',
      'act',
      'expect',
      'screenshot',
    ]);
    expect(steps.map((s) => s.status)).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
    ]);
    // startedAt 经 runStep finish 闭包记录（Task 1）——server 同构透传
    for (const s of steps) {
      expect(typeof s.startedAt).toBe('number');
      expect(s.network).toEqual([]);
    }
    // act 步 action 透传；passed 步无 ariaSnapshot 键（undefined 不落键）
    expect(steps[1].action).toBe('fill');
    expect('ariaSnapshot' in steps[0]).toBe(false);
  });

  it('EN13 trace 落盘失败吞错：uitest 子树占位为文件 → warn 记日志、run 照常 passed 收口（不掩 run 结论——照 saveShot/HAR 可观测口径）', async () => {
    // 两步纯内存链（goto+expect text——persist 无存证 IO），令 trace 落盘段
    // 成为唯一触盘环节
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'expect',
          matcher: 'text',
          locators: [{ by: 'text', text: '欢迎' }],
          args: { text: '欢迎' },
        },
      ]),
    });
    const logMessages: string[] = [];
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, m).mockImplementation(function (
        ...args: unknown[]
      ) {
        logMessages.push(args.map((a) => String(a)).join(' '));
        return undefined;
      });
    }
    // 占位阻塞：dataRoot/uitest 落为普通文件 → mkdir(recursive) ENOTDIR
    const uitestDir = join(dataRoot, 'uitest');
    rmSync(uitestDir, { recursive: true, force: true });
    writeFileSync(uitestDir, 'blocked');
    try {
      service = buildService();
      const summary = await service.runOnce({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      });
      // run 结论不被落盘失败掩写（吞错记日志——run 照常 passed 收口）
      expect(summary.status).toBe('passed');
      const rows = await db.prisma.testRun.findMany({
        where: { centralCaseId: caseId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('passed');
      expect(logMessages.join('\n')).toContain('trace 落盘失败');
      // 台账步骤照常落行（persist 不受 trace 失败牵连）
      const stepRows = await db.prisma.testStepResult.findMany({
        where: { runId: rows[0].id },
      });
      expect(stepRows).toHaveLength(2);
    } finally {
      // 清占位文件（同 describe 共享 dataRoot——后续用例不受牵连）
      rmSync(uitestDir, { force: true });
    }
  });

  // —— 工程版批 7 Task 3（受理面显式化 + 摘要/标题锚定） ——

  it('enqueue 受理返回 boolean（批 7 竞态修复）：空闲首触 true；执行中同任务再触 false 且队列不变', async () => {
    const caseId = await insertCase();
    let release!: () => void;
    const gated = new Promise<void>((resolve) => {
      release = resolve;
    });
    service = buildService({
      launch: async (opts) => {
        launchCalls.push(opts);
        if (launchCalls.length === 1) await gated;
        const mock = makeMockPage(behavior);
        sessions.push(mock);
        const close = jest.fn(async () => {});
        closeFns.push(close);
        return { page: mock.page, close };
      },
    });
    await service.onModuleInit();
    // 空闲首触：受理 true（入队实证=释放后 run 行落库）
    expect(
      service.enqueue({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).toBe(true);
    await waitFor(() => launchCalls.length === 1);
    // 执行中（in-flight 窗口）：同任务再触显式 false——受理面不再静默吞
    expect(
      service.enqueue({
        centralCaseId: caseId,
        triggeredByMemberId: 'member-1',
        triggerType: 'manual',
      }),
    ).toBe(false);
    expect(service.queueDepth()).toBe(0); // 未入队（队列长度不变）
    release();
    await waitFor(async () => {
      const rows = await db.prisma.testRun.findMany({
        where: { centralCaseId: caseId },
      });
      return rows.length === 1 && rows[0].status !== 'running';
    });
  });

  it('D-i 摘要 error 锚定：failed 终态（断言失败）error=首个失败步 detail（批 6 裁定 7 公式 server 测试锚定；run 行 error 列语义不动）', async () => {
    const caseId = await insertCase();
    behavior.actError = '元素不可点击';
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('failed');
    expect(summary.error).toContain('元素不可点击');
    // 公式锚：摘要 error === outcomes 首个失败步 detail（与步骤行 errorText 同源）
    const stepRows = await db.prisma.testStepResult.findMany({
      where: { runId: summary.id, status: 'failed' },
    });
    expect(stepRows).toHaveLength(1);
    expect(summary.error).toBe(stepRows[0].errorText);
    // run 行 error 列语义不动（finishRun 仍只认 results.error——failed 无）
    const runRow = await db.prisma.testRun.findFirstOrThrow({
      where: { id: summary.id },
    });
    expect(runRow.errorText).toBeNull();
  });

  it('D-i 摘要 error 锚定：error 终态 error=results.error（run 行 errorText 同源同值）', async () => {
    const caseId = await insertCase({ stepsJson: visualStepsJson() });
    behavior.screenshot = async () => {
      throw new Error('CDP 瞬断');
    };
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('error');
    expect(summary.error).toContain('视觉步截图失败');
    const runRow = await db.prisma.testRun.findFirstOrThrow({
      where: { id: summary.id },
    });
    expect(runRow.errorText).toBe(summary.error);
  });

  it('stepTitleOf 以 outcome 为源（批 7 源化）：loop 块 act 子步标题 act:click 不再恒父块名；块内 expect 子步降级裸 expect；顶层 expect 仍 expect:<matcher>', async () => {
    const caseId = await insertCase({
      stepsJson: JSON.stringify([
        { kind: 'goto', url: '/login' },
        {
          kind: 'loop',
          count: 2,
          steps: [
            {
              kind: 'act',
              action: 'click',
              locators: [{ by: 'testId', id: 'btn' }],
            },
            {
              kind: 'expect',
              matcher: 'text',
              locators: [{ by: 'text', text: '欢迎' }],
              args: { text: '欢迎' },
            },
          ],
        },
        {
          kind: 'expect',
          matcher: 'text',
          locators: [{ by: 'text', text: '欢迎' }],
          args: { text: '欢迎' },
        },
      ]),
    });
    service = buildService();
    const summary = await service.runOnce({
      centralCaseId: caseId,
      triggeredByMemberId: 'member-1',
      triggerType: 'manual',
    });
    expect(summary.status).toBe('passed');
    const stepRows = await db.prisma.testStepResult.findMany({
      where: { runId: summary.id },
    });
    // 平铺七行（uuid 主键无插入序保证——multiset 断言）：goto + loop 两轮
    // 各（act:click + expect）子步 + 块通过摘要 loop + 顶层 expect:text
    expect(stepRows).toHaveLength(7);
    expect(stepRows.map((r) => r.stepTitle).sort()).toEqual([
      'act:click',
      'act:click',
      'expect',
      'expect',
      'expect:text',
      'goto',
      'loop',
    ]);
  });
});

// —— browser-supply 解析链 ——

describe('uitest-browser-supply', () => {
  const ENV_KEY = 'UITEST_BROWSER_PATH';
  let tmpRoot: string;
  const originalEnv = process.env[ENV_KEY];

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'tianshu-supply-test-'));
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = originalEnv;
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  /** 按 resolveBrowserSupply 读的真实平台造齐伴随文件（2027-01-01 PD2：
   *  标记 + 可执行在场但伴随文件缺 = 坏目录，不再是 cached）——win / linux
   *  与可执行同目录，mac 在上两级（.app/Contents）的 Frameworks/ 下 */
  function plantCompanions(exe: string): void {
    if (process.platform === 'darwin') {
      mkdirSync(
        join(
          dirname(dirname(exe)),
          'Frameworks',
          'Chromium Framework.framework',
        ),
        { recursive: true },
      );
      return;
    }
    const names =
      process.platform === 'win32'
        ? ['chrome.dll', 'chrome_elf.dll', 'icudtl.dat']
        : ['icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin'];
    for (const name of names) writeFileSync(join(dirname(exe), name), '');
  }

  it('UITEST_BROWSER_PATH 命中直用（Docker 内置，R86）：source=env', async () => {
    process.env[ENV_KEY] = join(tmpRoot, 'chrome');
    const r = await resolveBrowserSupply({ dataRoot: tmpRoot });
    expect(r).toEqual({
      executablePath: process.env[ENV_KEY],
      channel: null,
      source: 'env',
    });
  });

  it('env 未设走解析链：cached 命中（真实 fs，INSTALLATION_COMPLETE 标记+可执行）', async () => {
    delete process.env[ENV_KEY];
    const dir = join(tmpRoot, 'uitest', 'browser', 'chromium-9999');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'chrome.exe'), '');
    // 旧版空标记 + 可执行 + 伴随文件齐全才 cached（PD2：只造 exe 会被判坏重下）
    plantCompanions(join(dir, 'chrome.exe'));
    writeFileSync(join(dir, 'INSTALLATION_COMPLETE'), '');
    const r = await resolveBrowserSupply({
      dataRoot: tmpRoot,
      readRevision: () => ({
        revision: '9999',
        browserVersion: '159.0.8154.6',
      }),
      fetchImpl: async () => {
        throw new Error('不应触网');
      },
    });
    expect(r.source).toBe('cached');
    expect(r.executablePath).toContain(join('chromium-9999', 'chrome.exe'));
    expect(r.channel).toBeNull();
  });

  it('cached 缺失且下载失败 → 降级系统 Edge（channel，降级是结果非异常）', async () => {
    delete process.env[ENV_KEY];
    const r = await resolveBrowserSupply({
      dataRoot: tmpRoot,
      readRevision: () => ({ revision: '1', browserVersion: '159.0.8154.6' }),
      fetchImpl: async () => {
        throw new Error('CDN 不通');
      },
    });
    expect(r).toEqual({
      executablePath: null,
      channel: 'msedge',
      source: 'channel',
    });
  });
});
