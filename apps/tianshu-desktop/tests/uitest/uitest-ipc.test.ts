/**
 * uitest-ipc 单测（T9 装配）：九通道注册与安全义务——screenshotRead 验
 * 归属 + 路径限数据根 uitest/runs/ 内（防 ../ 穿越）、runCase 重放 happy
 * path（全 mock：repo/host 不真启浏览器——openEphemeral 喂 fake page 经真实
 * makePlaywrightDriver 适配）与落库中断 best-effort error 收口（runId 已落
 * 行 → finishRun error）。
 * 二期 T4：runCase observe 观察流（缺省 true——runStarted 事件推送 + CDP
 * screencast 启停；false 零 CDP；runStarted 自 DR 批1 起恒发；replayCase
 * 直调面 automation 透传）。
 * 三期 Task 6（视觉）：replayCase 视觉 ctx 全链（捕获→基线落盘 / diff 超阈
 * →failed+diff 落盘+diffImageRelPath 入库）、screenshotRead baselines 域
 * 扩展（绑当 run 所属用例）、setBaseline（复制覆盖/非视觉步拒绝/跨用户拒绝）。
 * 第二批 Task 4（录制 IPC，spec R20/R21）：RecorderHost 整模块 mock——
 * 装配断言（launch headless 透传链经 mock chromium 层 + resolveBinaryForHost
 * 同引用）、三回调→事件广播接线、credentialId 解封失败拒录（真实
 * resolveStorageState + openSecret null 桩）、recordStop 广播由 host 回调
 * 承担（通道自身不广播）、pickStart 枚举校验/无会话透传、record 通道 FIFO
 * 串行链（stop 撞在途 start 排队执行）。
 * handleUser 经捕获 mock 直调 handler（file-write 先例）；prisma/electron/
 * UitestHost 全 stub（uitest-repo.test 先例）。
 * DR 批1 Task 4（DR66/DR70）：目录与本地字段七通道（注册在
 * uitest-ipc-organize.ts，registerUitestIpc 末尾转调）——入参校验、
 * {updated, skipped} 出参、归属被拒不写；仓储语义在 uitest-repo.test。
 * DR 批1 Task 5（DR24–DR26/DR67）：uitest:caseCreate 多收 folderId / priority
 * 两个可选键；uitest:caseDuplicate（注册在 uitest-ipc-organize.ts）——入参
 * 校验、归属被拒不写；仓储语义在 uitest-repo.test 同名 describe。
 * DR 批1 Task 6（DR61）：prismaStub 补 testCaseVersion 桩——caseCreate /
 * caseUpdate / caseDelete 自此走到版本记录，缺桩时写入失败被吞成 warn 而
 * 测试照样绿；版本语义的断言在 uitest-repo.test「版本记录」。
 * DR 批1 Task 7（DR28/DR72）：uitest:caseRunStats 取代批 6 的
 * uitest:flakeSummary（通道总数不变——一删一加仍三十三）；通道只校入参与
 * 透传，SQL 与归一在 uitest-repo.test。
 * DR 批1 Task 8（DR23/DR69）：批量运行两通道 uitest:runMany /
 * uitest:runManyCancel（注册在 uitest-ipc-batch.ts，registerUitestIpc 末尾
 * 转调并注入 replayCase）——通道总数三十五；顺序执行、停止与事件时序的
 * 状态机在 case-batch-run.test，这里钉通道面：observe=false（零 CDP）、
 * batchProgress 载荷、入参校验（空/非整数/超过 500）、归属（别人的用例
 * id 收进结果行、不建运行行）、进行中再发起被拒与停止通道接线。
 * DR 批2 Task 1（DR35/DR36/DR66）：uitest:runListAll（注册在
 * uitest-ipc-runs.ts）——通道总数三十六；入参校验与透传在
 * uitest-ipc-runs.test，SQL 与归一在 uitest-repo.test，这里只钉注册。
 * DR 批2 Task 2（DR37）：uitest:runPrune（同在 uitest-ipc-runs.ts）——通道
 * 总数三十七；入参校验与透传在 uitest-ipc-runs.test，候选 SQL / 删行 /
 * 重算 / 删目录在 uitest-repo.test 的 pruneRuns describe，这里只钉注册。
 * DR 批3 Task 3（DR46 / DR74–DR76）：replayCase 的每步截图接线
 * （cfg.stepScreenshots 透传 runTestSteps——runnerOverride.lastOptions 锚）
 * 与 uitest:runCase 的第五个位置参数 harName（路径由主进程拼；归属先于
 * 文件系统——fs 替身锚 existsSync / readFile 记调用）。
 * DR 批3 Task 4（DR30/DR33，P3-99）：运行中的逐步结果——replayCase 给
 * runTestSteps 的 onStep 推进内存表（live-steps）并广播 uitest:stepFinished
 * （经 runnerOverride.lastOptions.onStep 手动驱动）；运行结束与重放中断都
 * 清表；uitest:runGet 在 running 且内存里有行时顶替库里的步骤行。
 * DR 批3 Task 5（DR45 / DR61–DR64）：uitest:caseUpdate 多收 configJson（字符串
 * 先过 parseCaseConfig、不合法原样报错；null=清配置）；详情页四通道
 * caseVersions / caseVersionGet / caseRollback / harList（注册在
 * uitest-ipc-case-detail.ts）——通道总数四十一，这里只钉注册，入参校验与
 * 透传在 uitest-ipc-case-detail.test；runGet 对别人的 runId 回 null（归属先于
 * 内存表顶替）。
 * DR 批3 Task 15（DR72）：删 uitest:runList——详情页重建后失去调用方（运行
 * 记录标签页用带 caseId 的 uitest:runListAll）；通道总数四十。
 * DR 批4 Task 3（DR66）：+uitest:overview（注册在 uitest-ipc-overview.ts，
 * 这里用真仓储钉「300 个用例也还是四条语句」）；通道总数四十一。
 * 批 2 Task 2（AJ15，spec 2026-12-31-uitest-llm-judgment）：replayCase
 * 收口派发视觉复核的集成链——三闸（aiReview/用例闸/总闸）与三态落列
 * （testStepResult.updateMany）；invoke 面经 vi.mock uitest-ai-model 的
 * makeUitestVisionInvoke 假回（对收口处的动态 import 同样生效）。
 * 批 4 Task 2（AJ27，同 spec）：replayCase 装配 AI 断言 judge 的集成链
 * ——三态（总闸关恒 fail 指引 / 总闸开真模型链 / unavailable 带原因）与
 * E2E env 注入缝（TIANSHU_E2E_AI_JUDGE_RESPONSE 优先于总闸）。judge 的
 * invoke 在 makeUitestJudge 内部同模块直调 makeUitestVisionInvoke——部分
 * mock 拦不到模块内部调用（vi.mock 只替换 import 面，实证见
 * createChatModelMock 注释），假回打在 langchain-model-factory 的
 * createChatModel 交叉导入层：真 makeUitestVisionInvoke（真 prompt 组装 /
 * 真 usage 提取）+ 假 chatModel.invoke（不真调网络）。
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import type { StepOutcome } from "@tianshu/core";
import {
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

const prismaStub = vi.hoisted(() => ({
  testCase: {
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
  testRun: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  testStepResult: {
    findMany: vi.fn(),
    create: vi.fn(),
    // 批 2 Task 2（AJ15 复核落列）：repo updateStepReview 的写面
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  credentialRecord: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  option: {
    // locale 功能批：uitest.locale option 行读取面（缺省空 → auto 跟随
    // appLocale）；per-test mockResolvedValue 配置具体值
    findMany: vi.fn(async (): Array<{ name: string; value: string }> => []),
  },
  // 批 2 Task 2（AJ15 复核集成链）：uitest-review 依赖的模型解析三面
  // （model/workspace/provider——resolveUitestAiModel 消费）与监控埋点
  // （llmCallEvent.create——recordLlmCall 消费）；缺省空数组 = 未配置
  // 可用模型 → 复核 unavailable 静默跳过（安全缺省）
  model: {
    findMany: vi.fn(
      async (): Array<{
        id: number;
        providerId: number;
        modelId: string;
        enabled: boolean;
      }> => [],
    ),
  },
  workspace: {
    findMany: vi.fn(async (): Array<{ defaultModelId: number | null }> => []),
  },
  provider: {
    findUnique: vi.fn(),
  },
  llmCallEvent: {
    create: vi.fn(),
  },
  // 目录表（testFolder，DR 批1 v20）：目录与本地字段七通道消费
  testFolder: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  // 版本历史表（testCaseVersion，DR 批1 v20——Task 6 起版本记录在仓储层）：
  // 缺桩时版本写入失败会被吞成一条 warn，测试照样绿却没走到版本记录
  testCaseVersion: {
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  $transaction: vi.fn(),
  $executeRawUnsafe: vi.fn(),
  $queryRawUnsafe: vi.fn(),
}));

const handleUserMock = vi.hoisted(() => vi.fn());

/** security 域密封/解封替身（uitest-storage-state 读侧与 R40 解封失败路径
 *  的确定性控制面；缺省恒等——入什么返什么） */
const secretFieldMock = vi.hoisted(() => ({
  sealSecret: vi.fn(async (_field: string, value: string | null) => value),
  openSecret: vi.fn(async (_field: string, stored: string | null) => stored),
}));
vi.mock("../../electron/domains/security/secret-field", () => secretFieldMock);

/** BrowserWindow 替身：getAllWindows 按测试配置返回假窗（观察流广播捕获） */
const browserWindowMock = vi.hoisted(() => ({
  getAllWindows: vi.fn(
    (): Array<{
      isDestroyed: () => boolean;
      webContents: { send: (channel: string, payload: unknown) => void };
    }> => [],
  ),
}));

/** 对话框替身：保存对话框（exportSpec 消费）与打开对话框（PA 批 4b Task 7
 *  pickUploadFiles 消费）；缺省取消——不触写盘 / 读文件路径 */
const dialogMock = vi.hoisted(() => ({
  showSaveDialog: vi.fn(
    async (): Promise<{ canceled: boolean; filePath?: string }> => ({
      canceled: true,
    }),
  ),
  showOpenDialog: vi.fn(
    async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({
      canceled: true,
      filePaths: [],
    }),
  ),
}));

/** host 单例替身：openEphemeral 喂 fake page（per-test 配置返回值） */
const hostMock = vi.hoisted(() => ({
  openEphemeral: vi.fn(),
  openSession: vi.fn(),
  forSession: vi.fn(() => null),
  closeSession: vi.fn(),
  dispose: vi.fn(),
}));

/** Electron app.getLocale 替身（locale 功能批装配面）：缺省 en-US，
 *  per-test 覆写驱动 auto 路径断言 */
const appGetLocaleMock = vi.hoisted(() => vi.fn((): string => "en-US"));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-uitest-ipc/${key}`),
    isPackaged: false,
    getLocale: appGetLocaleMock,
  },
  BrowserWindow: browserWindowMock,
  ipcMain: { handle: vi.fn() },
  dialog: dialogMock,
}));
// Log 模块加载即 ensureTianshuData（→ app.getAppPath 等），winston 链整体
// 替换（automation-runner.test 先例；channel 降级 warn 分支有断言）
const logMock = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));
vi.mock("../../electron/commons/Log", () => ({ default: logMock }));
const resolveChromiumBinaryMock = vi.hoisted(() => vi.fn());
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (ch: string, fn: (...args: unknown[]) => unknown) =>
    handleUserMock(ch, fn),
}));
vi.mock(
  "../../electron/domains/ai/uitest/uitest-browser",
  async (importOriginal) => ({
    // 批 4（EN12）：真实模块的常量面照载（CONTEXT_VIEWPORT 值引用——
    // makeReplayVisual 缺省视口单源），仅 UitestHost 换替身
    ...(await importOriginal<object>()),
    // 普通函数（箭头函数不可 new）：构造返回 hostMock 单例替身
    UitestHost: vi.fn(function UitestHostFake() {
      return hostMock;
    }),
  }),
);
vi.mock("../../electron/domains/ai/uitest/binary-resolver", () => ({
  resolveChromiumBinary: resolveChromiumBinaryMock,
}));

/** @tianshu/core runTestSteps 替身钩（DR 批2 终审修复 F-M1）：缺省原样透传
 *  （runner 全真，既有用例零影响）；个别用例经 next 塞一次返回值——要钉
 *  「finishRun 的 durationMs 不含块汇总行」得让 outcomes 带一条汇总行，
 *  真跑 runner 对 fake page 的各步行耗时都是 0、没有判别力（uitest-tools.test
 *  的 runnerCalls.options 同款包装）。用例之间在 beforeEach 清掉没消费的。
 *  DR 批3 Task 3：另记最近一次调用的选项实参（lastOptions，第 3 参）——
 *  cfg.stepScreenshots 落键与否的透传锚（next 替换与否都记，beforeEach 清） */
const runnerOverride = vi.hoisted(() => ({
  next: null as null | (() => Promise<unknown>),
  lastOptions: null as unknown,
}));
vi.mock("@tianshu/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tianshu/core")>();
  return {
    ...actual,
    runTestSteps: (...args: Parameters<typeof actual.runTestSteps>) => {
      runnerOverride.lastOptions = args[2];
      const once = runnerOverride.next;
      if (once === null) return actual.runTestSteps(...args);
      runnerOverride.next = null;
      return once() as ReturnType<typeof actual.runTestSteps>;
    },
  };
});

/** 视觉 invoke 替身（批 2 Task 2，AJ15 复核集成链）：makeUitestVisionInvoke
 *  假回（不真调网络）；resolveUitestAiModel / parseVisionVerdict 等其余
 *  面照真模块（上面 @tianshu/core 替身同款部分 mock）——对 replayCase
 *  收口处的动态 import 同样生效（vitest 拦模块解析器） */
const visionInvokeMock = vi.hoisted(() => vi.fn());
vi.mock(
  "../../electron/domains/ai/uitest/uitest-ai-model",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../electron/domains/ai/uitest/uitest-ai-model")
      >();
    return { ...actual, makeUitestVisionInvoke: visionInvokeMock };
  },
);

/** chatModel 构造替身（批 4 Task 2，AJ27 judge 集成链）：langchain-model-
 *  factory 的 createChatModel 假回。judge 的 invoke 在 makeUitestJudge
 * 内部同模块直调 makeUitestVisionInvoke——vi.mock 的部分 mock 只替换
 * import 面、不拦同模块本地绑定（probe 实证：部分 mock 后模块内函数
 * 调本模块导出拿到的仍是真身），visionInvokeMock 拦不到该调用；假回
 * 打在 createChatModel 交叉导入层：真 makeUitestVisionInvoke（真 prompt
 * 组装/真 usage 提取/HumanMessage 多模态 part）+ 假 chatModel.invoke
 * （不真调网络）。既有 AJ15/批 3 复核/诊断链不受影响（resolution 的
 * chatModel 被丢弃、invoke 已被 visionInvokeMock 替换）。缺省裸 vi.fn
 * 回 undefined——复核/诊断只看 resolution.kind==="ok" 不消费返回值。 */
const createChatModelMock = vi.hoisted(() => vi.fn());
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../electron/domains/ai/orchestration/langchain-model-factory")
      >();
    return { ...actual, createChatModel: createChatModelMock };
  },
);

/** fs 替身锚（DR 批3 Task 3）：包装转发 + 记调用——harName 的归属用例要钉
 *  「先验用例归属、再碰文件系统」（existsSync / readFile 零调用），harName
 *  命中用例要钉读盘路径就是拼出来的那个。实现透传真 fs，行为逐字不变
 *  （skill-loader-peek.test 的 readFileSync 包装同款） */
const fsSpy = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFile: vi.fn(),
  rm: vi.fn(),
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  fsSpy.existsSync.mockImplementation(actual.existsSync);
  return { ...actual, existsSync: fsSpy.existsSync };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  fsSpy.readFile.mockImplementation(actual.readFile);
  fsSpy.rm.mockImplementation(actual.rm);
  return { ...actual, readFile: fsSpy.readFile, rm: fsSpy.rm };
});

/** 录制宿主装配 deps 形状（RecorderHostDeps 的测试侧投影——参数宽化，
 *  直调驱动回调→广播接线断言） */
interface RecorderDepsShape {
  launch: (opts: {
    executablePath?: string;
    channel?: string;
    headless: boolean;
  }) => Promise<unknown>;
  resolveBinary?: () => Promise<unknown>;
  onStep: (step: unknown) => void;
  onStatus: (status: string, error?: string) => void;
  onPickResult: (result: unknown) => void;
}

/** 录制宿主替身（第二批 Task 4）：构造捕获装配 deps，实例方法共享 vi.fn
 *  ——回调→事件广播接线由测试直调 deps.onStatus 等驱动（真实生命周期与
 *  binding 分拣行为契约在 recorder-host.test，此处只测 IPC 装配与通道面） */
const recorderMock = vi.hoisted(() => {
  const instance = {
    start: vi.fn(
      async (
        _o: {
          startUrl?: string;
          storageStatePath?: string;
          caseId?: number;
        } = {},
      ): Promise<void> => {},
    ),
    stop: vi.fn(async (): Promise<string | null> => null),
    startPick: vi.fn(async (_kind: string): Promise<void> => {}),
    cancelPick: vi.fn((): void => {}),
    currentCaseId: vi.fn((): number | undefined => undefined),
  };
  const deps: { current: RecorderDepsShape | null } = { current: null };
  const RecorderHost = vi.fn(function RecorderHostFake(d: unknown) {
    deps.current = d as RecorderDepsShape;
    return instance;
  });
  return { instance, deps, RecorderHost };
});
vi.mock("../../electron/domains/ai/uitest/recorder/recorder-host", () => ({
  RecorderHost: recorderMock.RecorderHost,
}));

/** playwright chromium 层替身：uitest-ipc 录制 launch 闭包消费——装配断言
 *  经直调 deps.launch 验证 headless 透传链（不真启浏览器；本文件依赖图中
 *  playwright-core 仅 uitest-ipc 一处运行时值引用 chromium） */
const chromiumLaunchMock = vi.hoisted(() =>
  vi.fn(async () => ({ marked: "fake-recorder-browser" })),
);
vi.mock("playwright-core", () => ({
  chromium: { launch: chromiumLaunchMock },
}));

import {
  readChromiumRevision,
  recorderHost,
  registerUitestIpc,
  replayCase,
  resolveBinaryForHost,
  SPEC_EXPORT_MAX_LENGTH,
} from "../../electron/domains/ai/uitest/uitest-ipc";
import {
  CREDENTIAL_FIELD,
  sweepStaleTempStorageStates,
} from "../../electron/domains/ai/uitest/uitest-storage-state";
import { registerUitestBatchIpc } from "../../electron/domains/ai/uitest/uitest-ipc-batch";
import type { BatchReplayResult } from "../../electron/domains/ai/uitest/case-batch-run";
import {
  clearLiveSteps,
  pushLiveStep,
  readLiveSteps,
  type LiveStepRow,
} from "../../electron/domains/ai/uitest/live-steps";
import { appDataHome, uitestHarDir } from "../../electron/commons/paths";
import { compressGotoSettle, restoreGotoSettle } from "./goto-settle-compress";

/** 测试用户 id（handleUser 剥 token 后注入） */
const UID = 3;

/** 取已注册的 handler（registerUitestIpc 后 handleUser 捕获） */
function handler(channel: string) {
  const call = vi
    .mocked(handleUserMock)
    .mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`handler ${channel} 未注册`);
  return call[1] as (
    event: unknown,
    userId: number,
    ...args: unknown[]
  ) => Promise<unknown>;
}

/** fake page：仅 goto（goto-only 步骤的最小消费面，真实 driver 适配）+
 *  CDP 会话薄壳（observe screencast 走真实 startScreencast——context()
 *  .newCDPSession 返回记调用的 mock 会话，Page.startScreencast/detach
 *  供断言）；opts.screenshot 注入视口截图实现（三期 Task 6 视觉步消费，
 *  真实 driver 的 viewportScreenshot 复用 page.screenshot fullPage:false）；
 *  route 注册面常驻（工程版批 2 EN7：netMocks 透传断言锚——replayCase →
 *  runTestSteps opts → driver.applyNetMocks → page.route 的 pattern 实参；
 *  不传 netMocks 时 runner 不触 route，既有用例零影响） */
function makeFakePage(opts: { screenshot?: () => Promise<Buffer> } = {}) {
  const cdp = {
    send: vi.fn(async (_method: string, _params?: unknown) => {}),
    on: vi.fn(),
    detach: vi.fn(async () => {}),
  };
  const newCDPSession = vi.fn(async () => cdp);
  return {
    goto: vi.fn(async () => null),
    context: vi.fn(() => ({ newCDPSession })),
    newCDPSession,
    __cdp: cdp,
    route: vi.fn(
      async (
        _pattern: RegExp | string,
        _handler: (route: unknown) => Promise<void>,
      ) => {},
    ),
    ...(opts.screenshot !== undefined
      ? { screenshot: vi.fn(async () => opts.screenshot!()) }
      : {}),
  };
}

/** 黑底合成 png + 左上角 bw×bh 白色实心块（alpha 恒 255）：视觉全链用例的
 *  基线/实际图（实色块避 pixelmatch AA 判定，差像素计数即块面积——与
 *  core runner.test/visual.test 同口径，测试件各自内联不进 src 源） */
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

function makeCaseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    userId: UID,
    workspaceId: 7,
    name: "登录冒烟",
    description: null,
    baseUrl: "http://example.com",
    stepsJson: '[{"kind":"goto","url":"/"}]',
    configJson: null,
    tagsJson: null,
    enabled: true,
    credentialId: null,
    storageStateRelPath: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  browserWindowMock.getAllWindows.mockReturnValue([]);
  runnerOverride.next = null;
  runnerOverride.lastOptions = null;
  registerUitestIpc();
  // 回放类用例（runCase / runMany / heal…）经真 runner 跑步骤：goto 步之后的
  // 稳定窗不必真等（本文件原先 31 秒里有 30 秒在等它）——见 goto-settle-compress.ts
  compressGotoSettle();
});

afterEach(() => {
  restoreGotoSettle();
});

describe("registerUitestIpc 通道注册", () => {
  it("四十三通道全注册（handleUser 捕获；三期 Task 5 起含凭据三通道 + Task 6 setBaseline + Task 8 exportSpec；四期 T4 +中心库编排三通道；四期四线 T3 +团队凭据上传编排；第二批 Task 4 +录制四通道；工程版批 5 +traceRead；DR 批1 Task 7 +caseRunStats 取代批 6 flakeSummary；PA 批 4b +pickUploadFiles；DR 批1 Task 4 +目录与本地字段七通道；DR 批1 Task 5 +caseDuplicate；DR 批1 Task 8 +runMany/runManyCancel；DR 批2 Task 1 +runListAll；DR 批2 Task 2 +runPrune；DR 批3 Task 5 +详情页四通道 caseVersions/caseVersionGet/caseRollback/harList；DR 批4 Task 3 +概览通道 overview；清欠批 2026-12-28 +harDelete；AI 判定批 3 +aiDiagnose）", () => {
    const channels = vi
      .mocked(handleUserMock)
      .mock.calls.map(([ch]) => ch as string);
    expect(channels).toEqual(
      expect.arrayContaining([
        "uitest:caseList",
        "uitest:caseCreate",
        "uitest:caseUpdate",
        "uitest:caseDelete",
        "uitest:caseGet",
        "uitest:runCase",
        "uitest:runGet",
        "uitest:screenshotRead",
        "uitest:traceRead",
        "uitest:caseRunStats",
        "uitest:setBaseline",
        "uitest:credentialList",
        "uitest:credentialRename",
        "uitest:credentialDelete",
        "uitest:exportSpec",
        "uitest:casePublishToTeam",
        "uitest:casePullFromTeam",
        "uitest:caseSyncFromTeam",
        "uitest:vaultUploadFromLocal",
        "uitest:recordStart",
        "uitest:recordStop",
        "uitest:pickStart",
        "uitest:pickCancel",
        "uitest:pickUploadFiles",
        "uitest:folderList",
        "uitest:folderCreate",
        "uitest:folderRename",
        "uitest:folderDelete",
        "uitest:caseSetFolder",
        "uitest:caseSetPriority",
        "uitest:caseSetEnabled",
        "uitest:caseDuplicate",
        "uitest:runMany",
        "uitest:runManyCancel",
        "uitest:runListAll",
        "uitest:runPrune",
        "uitest:caseVersions",
        "uitest:caseVersionGet",
        "uitest:caseRollback",
        "uitest:harList",
        "uitest:overview",
        "uitest:harDelete",
        "uitest:aiDiagnose",
      ]),
    );
    expect(channels).toHaveLength(43);
  });

  /** uitest:harDelete 的文件夹具：用例 5 的 HAR 目录里现建一份，回绝对路径
   *  （replayCase 的 recordHar 同款） */
  function recordHarForDelete(fileName: string): string {
    const file = path.join(uitestHarDir(), "5", fileName);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "{}");
    return file;
  }

  it("uitest:harDelete（清欠批 2026-12-28）：他人的用例 → 抛「用例不存在或无权访问」，不碰文件系统（rm 零调用）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:harDelete")(undefined, UID, 5, "a.har"),
    ).rejects.toThrow("用例不存在或无权访问");
    expect(fsSpy.rm).not.toHaveBeenCalled();
  });

  it("uitest:harDelete：带路径的 fileName → 抛「fileName 必须是 .har 文件名（不含路径）」，不碰文件系统", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    await expect(
      handler("uitest:harDelete")(undefined, UID, 5, "../x.har"),
    ).rejects.toThrow("fileName 必须是 .har 文件名（不含路径）");
    expect(fsSpy.rm).not.toHaveBeenCalled();
  });

  it("uitest:harDelete：单删真删——目标消失、其余不动", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    recordHarForDelete("a.har");
    recordHarForDelete("b.har");
    await handler("uitest:harDelete")(undefined, UID, 5, "a.har");
    expect(existsSync(path.join(uitestHarDir(), "5", "a.har"))).toBe(false);
    expect(existsSync(path.join(uitestHarDir(), "5", "b.har"))).toBe(true);
  });

  it("uitest:harDelete：不给 fileName → 清空整个用例目录", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    recordHarForDelete("a.har");
    recordHarForDelete("b.har");
    await handler("uitest:harDelete")(undefined, UID, 5, undefined);
    expect(existsSync(path.join(uitestHarDir(), "5"))).toBe(false);
  });

  it("uitest:harDelete：目录/文件不存在 → 幂等成功", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    await expect(
      handler("uitest:harDelete")(undefined, UID, 5, undefined),
    ).resolves.toBeUndefined();
    await expect(
      handler("uitest:harDelete")(undefined, UID, 5, "gone.har"),
    ).resolves.toBeUndefined();
  });

  it("caseGet 透传 getCase（userId 归属）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    const row = await handler("uitest:caseGet")(undefined, UID, 5);
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
    });
    expect(row).toMatchObject({ id: 5 });
  });

  it("caseList 透传 listCases（userId + workspaceId）", async () => {
    prismaStub.testCase.findMany.mockResolvedValue([makeCaseRow()]);
    const rows = await handler("uitest:caseList")(undefined, UID, 7);
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7 },
      orderBy: { updatedAt: "desc" },
    });
    expect(rows).toHaveLength(1);
  });

  it("caseCreate 透传 createCase（userId 注入）", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await handler("uitest:caseCreate")(undefined, UID, {
      workspaceId: 7,
      name: "登录冒烟",
      stepsJson: "[]",
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        workspaceId: 7,
        name: "登录冒烟",
        description: null,
        baseUrl: null,
        stepsJson: "[]",
        configJson: null,
        tagsJson: null,
      },
    });
  });

  it("caseDelete 透传 deleteCase（非本人 0 不动库）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    const n = await handler("uitest:caseDelete")(undefined, UID, 5);
    expect(n).toBe(0);
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
  });
});

/** 凭据 vault 三通道（三期 Task 5，R35/R36）：列表只给字节数/加密标记
 *  不回显内容；重命名校验非空；删除带引用拦截（{ok:false, caseNames}） */
describe("uitest:credential 三通道（三期 Task 5，R35/R36）", () => {
  it("credentialList 透传 listCredentials（userId 隔离；encrypted/byteSize/usedBy 装配）", async () => {
    prismaStub.credentialRecord.findMany.mockResolvedValue([
      {
        id: 66,
        name: "主站登录态",
        kind: "storageState",
        sealedBlob: "enc:v1:AAA",
        updatedAt: new Date("2026-11-27T08:00:00.000Z"),
        lastUsedAt: null,
      },
    ]);
    prismaStub.testCase.findMany.mockResolvedValue([
      { credentialId: 66, id: 7, name: "登录冒烟" },
      { credentialId: 66, id: 8, name: "下单流" },
      { credentialId: 77, id: 9, name: "库存预警" },
    ]);
    const rows = (await handler("uitest:credentialList")(
      undefined,
      UID,
    )) as Array<{
      id: number;
      encrypted: boolean;
      byteSize: number;
      usedBy: Array<{ caseId: number; name: string }>;
    }>;
    expect(prismaStub.credentialRecord.findMany).toHaveBeenCalledWith({
      where: { userId: UID },
      orderBy: { updatedAt: "desc" },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 66,
      encrypted: true,
      byteSize: expect.any(Number),
      usedBy: [
        { caseId: 7, name: "登录冒烟" },
        { caseId: 8, name: "下单流" },
      ],
    });
  });

  it("credentialRename 校验整数 id 与非空名后透传（userId 注入）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 66 });
    await handler("uitest:credentialRename")(undefined, UID, 66, "新名");
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 66 },
      data: { name: "新名" },
    });
    await expect(
      handler("uitest:credentialRename")(undefined, UID, 66, ""),
    ).rejects.toThrow("name 必须为非空字符串");
    await expect(
      handler("uitest:credentialRename")(undefined, UID, "66", "x"),
    ).rejects.toThrow("credentialId 必须为整数");
  });

  it("credentialDelete 被引拦截：{ok:false, caseNames} 不删行", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 66 });
    prismaStub.testCase.findMany.mockResolvedValue([
      { name: "登录冒烟" },
      { name: "下单流" },
    ]);
    const result = await handler("uitest:credentialDelete")(undefined, UID, 66);
    expect(result).toEqual({ ok: false, caseNames: ["登录冒烟", "下单流"] });
    expect(prismaStub.credentialRecord.deleteMany).not.toHaveBeenCalled();
  });

  it("credentialDelete 无引用：{ok:true} 删行（userId 隔离）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 66 });
    prismaStub.testCase.findMany.mockResolvedValue([]);
    prismaStub.credentialRecord.deleteMany.mockResolvedValue({ count: 1 });
    const result = await handler("uitest:credentialDelete")(undefined, UID, 66);
    expect(result).toEqual({ ok: true });
    expect(prismaStub.credentialRecord.deleteMany).toHaveBeenCalledWith({
      where: { id: 66, userId: UID },
    });
  });
});

describe("uitest:runGet / screenshotRead", () => {
  it("runGet 走 getRunWithSteps（归属内含：run→case→userId）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const result = await handler("uitest:runGet")(undefined, UID, 9);
    expect(prismaStub.testRun.findUnique).toHaveBeenCalledWith({
      where: { id: 9 },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { id: true },
    });
    expect(result).toMatchObject({ run: { id: 9 }, steps: [] });
  });

  it("screenshotRead 越权 run → 拒绝（getRunWithSteps null）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue(null);
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/9/a.png",
      ),
    ).rejects.toThrow("运行不存在或无权访问");
  });

  it("screenshotRead ../ 穿越拒绝（resolve 后前缀校验）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/../../database/local.db",
      ),
    ).rejects.toThrow("截图路径越界");
    // 兄弟目录变体（runs-evil）同样拒绝——前缀须带分隔符
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs-evil/secret.png",
      ),
    ).rejects.toThrow("截图路径越界");
  });

  it("screenshotRead 跨 run 越权拒绝：持自己 run 借 relPath 读他人 run 截图（终审 C1）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    // 归属校验只认 runId=9，relPath 却指他人 run（10）的截图——路径校验
    // 须绑当次 runId（uitest/runs/<runId>/ 子树），runs 根校验拦不住
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/10/step-0.png",
      ),
    ).rejects.toThrow("截图路径越界");
  });

  it("screenshotRead 归属 + 界内路径 → 返回 base64", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const shotPath = path.join(
      appDataHome(),
      "uitest",
      "runs",
      "9",
      "step-0.png",
    );
    mkdirSync(path.dirname(shotPath), { recursive: true });
    writeFileSync(shotPath, Buffer.from("png-bytes"));
    const base64 = await handler("uitest:screenshotRead")(
      undefined,
      UID,
      9,
      "uitest/runs/9/step-0.png",
    );
    expect(Buffer.from(base64 as string, "base64").toString()).toBe(
      "png-bytes",
    );
    rmSync(path.dirname(shotPath), { recursive: true, force: true });
  });

  it("screenshotRead baselines 域扩展（三期 R27）：本 run 所属用例的基线图可读", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const baselinePath = path.join(
      appDataHome(),
      "uitest",
      "baselines",
      "5",
      "step-1.png",
    );
    mkdirSync(path.dirname(baselinePath), { recursive: true });
    writeFileSync(baselinePath, Buffer.from("baseline-png"));
    const base64 = await handler("uitest:screenshotRead")(
      undefined,
      UID,
      9,
      "uitest/baselines/5/step-1.png",
    );
    expect(Buffer.from(base64 as string, "base64").toString()).toBe(
      "baseline-png",
    );
    rmSync(path.dirname(baselinePath), { recursive: true, force: true });
  });

  it("screenshotRead 旧名基线 miss → 回退命中同目录 step-<n>@*.png（批 4 fix r1 P1-2：前端拼旧名 relPath，新基线落新名仍可预览）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const caseDir = path.join(appDataHome(), "uitest", "baselines", "5");
    mkdirSync(caseDir, { recursive: true });
    // 盘上只有新名文件（批 4 写侧一律落新名——旧名恒 miss）
    writeFileSync(
      path.join(caseDir, "step-1@1280x720.png"),
      Buffer.from("new-name-baseline"),
    );
    const base64 = await handler("uitest:screenshotRead")(
      undefined,
      UID,
      9,
      "uitest/baselines/5/step-1.png",
    );
    expect(Buffer.from(base64 as string, "base64").toString()).toBe(
      "new-name-baseline",
    );
    rmSync(caseDir, { recursive: true, force: true });
  });

  it("screenshotRead 旧名 miss 多新名并存 → 取 mtime 最新（预览近似语义，批 4 fix r1 P1-2）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const caseDir = path.join(appDataHome(), "uitest", "baselines", "5");
    mkdirSync(caseDir, { recursive: true });
    const older = path.join(caseDir, "step-1@1280x720.png");
    const newer = path.join(caseDir, "step-1@375x667.png");
    writeFileSync(older, Buffer.from("older-viewport"));
    writeFileSync(newer, Buffer.from("newer-viewport"));
    const t = Date.now() / 1000;
    utimesSync(older, t - 3600, t - 3600);
    utimesSync(newer, t, t);
    const base64 = await handler("uitest:screenshotRead")(
      undefined,
      UID,
      9,
      "uitest/baselines/5/step-1.png",
    );
    expect(Buffer.from(base64 as string, "base64").toString()).toBe(
      "newer-viewport",
    );
    rmSync(caseDir, { recursive: true, force: true });
  });

  it("screenshotRead 旧名新名并存 → 旧名形状请求返回新名内容（Task 5 P2：bless 落新名后预览即时更新，不滞留旧图）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const caseDir = path.join(appDataHome(), "uitest", "baselines", "5");
    mkdirSync(caseDir, { recursive: true });
    // 混合并存窗口：旧名文件仍在（批 4 前老基线）+ bless 落新名——旧名
    // 直读会滞留 bless 前旧图（执行面 loadBaseline 新名优先，预览面须
    // 同向：新名候选优先，无候选才回落旧名直读）
    writeFileSync(path.join(caseDir, "step-1.png"), Buffer.from("stale-old"));
    writeFileSync(
      path.join(caseDir, "step-1@1280x720.png"),
      Buffer.from("fresh-blessed"),
    );
    const base64 = await handler("uitest:screenshotRead")(
      undefined,
      UID,
      9,
      "uitest/baselines/5/step-1.png",
    );
    expect(Buffer.from(base64 as string, "base64").toString()).toBe(
      "fresh-blessed",
    );
    rmSync(caseDir, { recursive: true, force: true });
  });

  it("screenshotRead 旧名 miss 无同号 @ 候选 → 维持「截图读取失败」（步号锚定，批 4 fix r1 P1-2）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const caseDir = path.join(appDataHome(), "uitest", "baselines", "5");
    mkdirSync(caseDir, { recursive: true });
    // 只有 step-2 的新名文件——step-1 旧名 miss 时不得错配他步候选
    writeFileSync(
      path.join(caseDir, "step-2@1280x720.png"),
      Buffer.from("step-two"),
    );
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/baselines/5/step-1.png",
      ),
    ).rejects.toThrow("截图读取失败");
    rmSync(caseDir, { recursive: true, force: true });
  });

  it("screenshotRead 旧名 miss 在 runs 域 → 不回退维持「截图读取失败」（回退仅 baselines 域，批 4 fix r1 P1-2）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    // runs 域 step-<n>.png 是 actual 视口图归档（无 @ 变体语义）——
    // miss 即真缺图，不适用基线回退
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/9/step-0.png",
      ),
    ).rejects.toThrow("截图读取失败");
  });

  it("screenshotRead baselines 域绑定当 run 所属用例：他用例基线借 relPath 拒绝（C1 同款绑定）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    // caseId=999 非本 run 所属用例（即便存在也拒绝——域绑定 caseId=5）
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/baselines/999/step-0.png",
      ),
    ).rejects.toThrow("截图路径越界");
  });
});

/** 重放 happy path 桩：归属用例 + run 建行/收口 + 临时 context（runCase
 *  IPC 面与 replayCase 直调面共用） */
function stubHappyPath() {
  prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
  prismaStub.testRun.create.mockResolvedValue({ id: 9 });
  prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
  // 落库中断用例的 mockRejectedValue 会跨用例残留（clearAllMocks 只清
  // calls 不清实现）——桩内统一还原健康实现，返回值 persist 不消费
  prismaStub.testStepResult.create.mockResolvedValue(undefined);
  const fake = makeFakePage();
  const close = vi.fn(async () => {});
  hostMock.openEphemeral.mockResolvedValue({ page: fake, close });
  return { close, page: fake };
}

describe("uitest:runCase 重放（openEphemeral 无会话场景）", () => {
  it("happy path：createRun(replay)→openEphemeral→runTestSteps→步骤结果整批落库→finishRun", async () => {
    const { close } = stubHappyPath();
    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      id: number;
      status: string;
      passedSteps: number;
      totalSteps: number;
    };
    expect(summary).toEqual({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    // ruling 4 时序：归属 → createRun(replay，无 sessionId) → openEphemeral
    expect(prismaStub.testRun.create.mock.invocationCallOrder[0]).toBeLessThan(
      hostMock.openEphemeral.mock.invocationCallOrder[0],
    );
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: {
        caseId: 5,
        triggerType: "replay",
        stepsSnapshotJson: '[{"kind":"goto","url":"/"}]',
        // DR60：无数据集不落 datasetIndex，attempt 恒为 1
        attempt: 1,
        status: "running",
      },
      select: { id: true },
    });
    expect(prismaStub.testStepResult.create).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        runId: 9,
        stepIndex: 0,
        status: "passed",
      }),
    });
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({
        status: "passed",
        passedSteps: 1,
        failedSteps: 0,
        totalSteps: 1,
      }),
      select: { caseId: true },
    });
    // finishRun 同步用例三个「最近」字段——原生 SQL 写（不再 update 用例
    // 行，不刷新 updatedAt，DR59）
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(
        "UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ?",
      ),
      expect.any(Date),
      9,
      "passed",
      9,
      9,
    );
    // 验证 context 必收口
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("finishRun 的 durationMs 不含块汇总行（终审修复 F-M1）：子行 10 + 20、汇总 30 → 30（不是 60）", async () => {
    stubHappyPath();
    // 带块的 outcomes（runner 平铺口径：子行与汇总行的 index 都是父步的）：
    // 两轮 goto 各一行 + 一条「共 2 轮」的 loop 汇总行（durationMs 已覆盖子行）
    runnerOverride.next = async () => ({
      status: "passed",
      outcomes: [
        { index: 0, kind: "goto", status: "passed", durationMs: 10 },
        { index: 0, kind: "goto", status: "passed", durationMs: 20 },
        {
          index: 0,
          kind: "loop",
          status: "passed",
          durationMs: 30,
          detail: "共 2 轮",
        },
      ],
    });
    await handler("uitest:runCase")(undefined, UID, 5);
    // 步骤结果行三行照落（步骤计数的口径不动）；耗时只数子行
    expect(prismaStub.testStepResult.create).toHaveBeenCalledTimes(3);
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "passed", durationMs: 30 }),
      select: { caseId: true },
    });
  });

  it("用例不存在/非本人 → 拒绝且不建 run", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "用例不存在或无权访问",
    );
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
    expect(hostMock.openEphemeral).not.toHaveBeenCalled();
  });

  it("createRun 后落库中断（recordStepResult 拒）→ best-effort error 收口", async () => {
    const { close } = stubHappyPath();
    prismaStub.testStepResult.create.mockRejectedValue(new Error("db locked"));
    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "db locked",
    );
    // 业务 finishRun 未达（persist 先抛）：仅 best-effort error 收口一次 update
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({
        status: "error",
        totalSteps: 1,
        error: expect.stringContaining("重放中断"),
      }),
      select: { caseId: true },
    });
    // 验证 context 无论成败必收口（Review Focus 5 同款）
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("openEphemeral 失败 → 已落 run 收口 error 后上抛", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    hostMock.openEphemeral.mockRejectedValue(new Error("launch timeout"));
    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "launch timeout",
    );
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "error" }),
      select: { caseId: true },
    });
  });
});

/** 广播捕获：getAllWindows 返回带 webContents.send 记录的假窗（T4 观察
 *  流与三期 runFinished 完成事件两个 describe 共用，置模块层防复制） */
function captureBroadcast() {
  const sends: Array<{ channel: string; payload: unknown }> = [];
  browserWindowMock.getAllWindows.mockReturnValue([
    {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) =>
          sends.push({ channel, payload }),
      },
    },
  ]);
  return sends;
}

/** T2 参数化面直调（不经 IPC）：opts.triggerType 透传 createRun（automation
 *  T3 复用）、缺省 "replay" 回归钉住、返回形状逐字段不变 */
describe("replayCase 参数化 triggerType（automation 复用）", () => {
  it('opts.triggerType:"schedule" → createRun 收到 "schedule"', async () => {
    stubHappyPath();
    await replayCase(UID, 5, { triggerType: "schedule" });
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ triggerType: "schedule" }),
      select: { id: true },
    });
  });

  it("缺省调用 createRun 仍收 replay，返回形状逐字段不变", async () => {
    stubHappyPath();
    const summary = await replayCase(UID, 5);
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ triggerType: "replay" }),
      select: { id: true },
    });
    expect(summary).toEqual({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
  });
});

/** 是否发出过凭据 lastUsedAt 的裸更新（「不 touch」断言的依据）：DR59 起
 *  finishRun 也走 $executeRawUnsafe 写用例最近结果三字段，不能再断言整个
 *  通道零调用——只看有没有 credentialRecord 的语句 */
function touchedCredential(): boolean {
  return prismaStub.$executeRawUnsafe.mock.calls.some((c) =>
    String(c[0]).includes("credentialRecord"),
  );
}

/** 重放读侧登录态（三期 T4，R40 一期欠账补建）：用例行 credentialId ??
 *  storageStateRelPath 两源回落——vault 解封→数据根临时文件→finally 删
 *  →touch；解封失败/凭据缺失 → run 收口 error 拒绝匿名照跑（四期对齐
 *  server 评审 I1，撤销三期 Review Focus 4 匿名降级——基建故障不得
 *  伪装登录墙失败污染台账/误触发 heal）；relPath 直读；automation
 *  schedule 触发同链零分支自动继承。 */
describe("replayCase 重放读侧登录态（R40 一期欠账补建）", () => {
  /** openEphemeral 消费点桩：记录临时文件在消费瞬间的存在性与内容 */
  function stubEphemeralCapture() {
    let pathAtEphemeral: string | undefined;
    let contentAtEphemeral: string | null = null;
    hostMock.openEphemeral.mockImplementation(
      async (o: { storageStatePath?: string } = {}) => {
        pathAtEphemeral = o?.storageStatePath;
        contentAtEphemeral =
          o?.storageStatePath && existsSync(o.storageStatePath)
            ? readFileSync(o.storageStatePath, "utf8")
            : null;
        const fake = makeFakePage();
        return { page: fake, close: vi.fn(async () => {}) };
      },
    );
    return {
      get path() {
        return pathAtEphemeral;
      },
      get content() {
        return contentAtEphemeral;
      },
    };
  }

  it("credentialId 命中：解封→数据根 uitest/tmp/ 临时文件喂 openEphemeral→finally 删→touchCredentialUsed", async () => {
    const stateJson = JSON.stringify({
      cookies: [{ name: "sid", value: "abc" }],
      origins: [],
    });
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(stateJson);
    const cap = stubEphemeralCapture();
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });

    await replayCase(UID, 5);

    const used = cap.path;
    expect(used).toBeDefined();
    expect(used.startsWith(path.join(appDataHome(), "uitest", "tmp"))).toBe(
      true,
    );
    expect(used.endsWith(".json")).toBe(true);
    expect(cap.content).toBe(stateJson);
    // 读侧解封走单点 CREDENTIAL_FIELD（AAD 附加数据——评审 Important 1
    // 相等性钉：写侧 seal 与读侧 open 必须同源常量，漂移即解封 null
    // → 静默匿名）
    expect(secretFieldMock.openSecret).toHaveBeenCalledWith(
      CREDENTIAL_FIELD,
      "enc:v1:SEALED",
    );
    // 返回后 finally 已删临时文件（凭据内容不驻盘长存）
    expect(existsSync(used)).toBe(false);
    // 命中 vault 成功加载 → touch（裸 UPDATE 只写 lastUsedAt）
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      expect.any(Date),
      66,
      UID,
    );
  });

  it("解封失败（openSecret null）→ run 收口 error 拒绝匿名照跑（对齐 server 评审 I1：基建故障不伪装登录墙失败污染台账），不 touch 不 openEphemeral", async () => {
    // 先 happy 桩后覆写行（stubHappyPath 内部默认行会覆盖先前 mock）
    stubHappyPath();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(null);
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });

    // 上抛受控错误（replayCase catch 收口 error 后 rethrow——原语义
    // Review Focus 4 匿名降级已于四期对齐 server I1 撤销：凭据不可用
    // 必须显式失败，登录墙步骤 failed 会污染回归台账并误触发 heal 链）
    await expect(replayCase(UID, 5)).rejects.toThrow("凭据不可用");

    // run 落行收口 error（不悬挂 running），error 文案带凭据类别
    expect(prismaStub.testRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 9 },
        data: expect.objectContaining({ status: "error" }),
      }),
    );
    const finishCall = prismaStub.testRun.update.mock.calls.find(
      (c) => (c[0] as { where?: { id?: number } }).where?.id === 9,
    );
    expect(
      (finishCall?.[0] as { data?: { error?: string | null } } | undefined)
        ?.data?.error,
    ).toContain("凭据不可用");
    // DR60：中断收口按中断原因归类——「uitest 凭据不可用（密钥不匹配…）」
    // 不命中前四类、命中词表 credential 类（core failure-classify）
    const finishData = (finishCall?.[0] as { data?: Record<string, unknown> })
      .data;
    expect(finishData.failureCategory).toBe("credential");
    // 解析失败先于浏览器启动——匿名照跑面彻底关闭
    expect(hostMock.openEphemeral).not.toHaveBeenCalled();
    // 不 touch：中断收口的 finishRun 照写用例最近结果（DR59），凭据表零写入
    expect(touchedCredential()).toBe(false);
  });

  it("credentialId 指向他人/缺失凭据（repo null）→ 同款 error 收口拒绝匿名照跑", async () => {
    stubHappyPath();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 77 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });

    await expect(replayCase(UID, 5)).rejects.toThrow("凭据不可用");

    expect(hostMock.openEphemeral).not.toHaveBeenCalled();
    expect(touchedCredential()).toBe(false);
  });

  it("无 credentialId 走 relPath 直读（数据根 join），不解封不 touch 不落临时文件", async () => {
    const { close } = stubHappyPath();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        credentialId: null,
        storageStateRelPath: "uitest/storage-states/legacy.json",
      }),
    );

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({
      locale: "en-US",
      storageStatePath: path.join(
        appDataHome(),
        "uitest",
        "storage-states",
        "legacy.json",
      ),
    });
    expect(secretFieldMock.openSecret).not.toHaveBeenCalled();
    expect(touchedCredential()).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("两源皆无 → openEphemeral({locale}) 匿名重放（一期行为保持 + locale 跟随 appLocale）", async () => {
    stubHappyPath();

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({ locale: "en-US" });
    expect(prismaStub.credentialRecord.findFirst).not.toHaveBeenCalled();
  });

  it("automation schedule 触发同链继承（读侧零分支——定时批自动获得登录态）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(
      JSON.stringify({ cookies: [{ name: "sid" }], origins: [] }),
    );
    const cap = stubEphemeralCapture();
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });

    await replayCase(UID, 5, { triggerType: "schedule", observe: false });

    expect(cap.path).toBeDefined();
    expect(cap.path.startsWith(path.join(appDataHome(), "uitest", "tmp"))).toBe(
      true,
    );
    expect(existsSync(cap.path)).toBe(false);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      expect.any(Date),
      66,
      UID,
    );
  });

  it("openEphemeral 失败窗口：已落临时文件仍被回收（不泄漏凭据内容）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(
      JSON.stringify({ cookies: [], origins: [] }),
    );
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    let leakedPath: string | undefined;
    hostMock.openEphemeral.mockImplementationOnce(
      async (o: { storageStatePath?: string } = {}) => {
        leakedPath = o?.storageStatePath;
        throw new Error("launch timeout");
      },
    );

    await expect(replayCase(UID, 5)).rejects.toThrow("launch timeout");

    // openEphemeral 拒前临时文件已落盘；中断路径仍回收（rm force 幂等）
    expect(leakedPath).toBeDefined();
    expect(existsSync(leakedPath)).toBe(false);
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "error" }),
      select: { caseId: true },
    });
  });
});

describe("chromium 二进制解析装配", () => {
  it("readChromiumRevision 经 playwright-core browsers.json 读实值 1255/159.0.8154.6", () => {
    // ruling 2：require.resolve("playwright-core/package.json") 的 dirname 拼
    // browsers.json（exports map 不含子路径）；当前装订 1.65.1 的 chromium 实值
    expect(readChromiumRevision()).toEqual({
      revision: "1255",
      browserVersion: "159.0.8154.6",
    });
  });

  it("resolveBinaryForHost：channel 降级记 warn 并透传结果（T6 点名）", async () => {
    resolveChromiumBinaryMock.mockResolvedValue({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    const resolution = await resolveBinaryForHost();
    expect(resolution).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    expect(logMock.warn).toHaveBeenCalledTimes(1);
    expect(logMock.info).not.toHaveBeenCalled();
  });

  it("resolveBinaryForHost：cached 直用不记 warn，deps 携实值 revision", async () => {
    resolveChromiumBinaryMock.mockResolvedValue({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "cached",
    });
    const resolution = await resolveBinaryForHost();
    expect(resolution.source).toBe("cached");
    expect(logMock.warn).not.toHaveBeenCalled();
    expect(logMock.info).not.toHaveBeenCalled();
    expect(resolveChromiumBinaryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        browsersJson: { revision: "1255", browserVersion: "159.0.8154.6" },
        platform: process.platform,
        // 下载超时兜底必传（2026-12-07 事故：fetch 无超时挂死面）
        downloadTimeoutMs: 120_000,
      }),
    );
  });

  it("resolveBinaryForHost：downloaded 记 info、不记 warn（首装或本地缓存判坏后重下——判坏重下要留痕）", async () => {
    // 整批终审修复（台账 P2 清偿批 1，B1）：PD2 之后「上次还好好的缓存被判坏、
    // 移除、重下」是一条真实会走的路径，结局也是 downloaded——桌面主进程原先
    // 只在降级时记 warn，这条路径一个字不记。文案须点明两种来路
    resolveChromiumBinaryMock.mockResolvedValue({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "downloaded",
    });
    const resolution = await resolveBinaryForHost();
    expect(resolution.source).toBe("downloaded");
    expect(logMock.warn).not.toHaveBeenCalled();
    expect(logMock.info).toHaveBeenCalledTimes(1);
    expect(logMock.info.mock.calls[0][0]).toContain("判坏");
  });

  it("resolveBinaryForHost：在途共享——并发两次只解析一次、同一份结果、留痕一次（冷缓存首启录制器与测试宿主并发）", async () => {
    // 台账 P3-277：两个宿主各有并发去重（launchPromise / startPromise）但
    // 互不相识，冷缓存并发首启各调一次入口——原先各下载一份、归位清场交错
    let release!: (r: {
      executablePath: string | null;
      channel: string | null;
      source: "cached" | "downloaded" | "channel";
    }) => void;
    // 底值：在途共享若被破坏（每次调用各解析一遍），多出来的那次也拿到合法
    // 结果——红在下面的次数断言上，而不是 undefined 进留痕的 TypeError 上
    resolveChromiumBinaryMock.mockResolvedValue({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "downloaded",
    });
    resolveChromiumBinaryMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const first = resolveBinaryForHost();
    const second = resolveBinaryForHost();
    // 调用次数等落定之后再断——这句若红在 release 之前，那个没释放的 promise
    // 会一直挂在模块级在途登记上，连累后面两条用例以超时的面目红
    const callsWhileInflight = resolveChromiumBinaryMock.mock.calls.length;
    release({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "downloaded",
    });

    const [a, b] = await Promise.all([first, second]);

    // 第二次调用发起时第一次还没落定——不该再解析一遍
    expect(callsWhileInflight).toBe(1);
    expect(a).toBe(b);
    expect(a.source).toBe("downloaded");
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(1);
    // 留痕跟着解析走、不跟着调用方走
    expect(logMock.info).toHaveBeenCalledTimes(1);
  });

  it("resolveBinaryForHost：落定后不缓存——下一次调用重新解析（缓存判坏后的自愈要在下一次解析里生效）", async () => {
    resolveChromiumBinaryMock.mockResolvedValueOnce({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "cached",
    });
    await resolveBinaryForHost();
    resolveChromiumBinaryMock.mockResolvedValueOnce({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });

    const again = await resolveBinaryForHost();

    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(2);
    expect(again.source).toBe("channel");
  });

  it("resolveBinaryForHost：那一次解析抛错——两个等待者都收到拒绝、在途登记清掉（下一次照常发起）", async () => {
    resolveChromiumBinaryMock.mockRejectedValueOnce(new Error("boom"));

    const first = resolveBinaryForHost();
    const second = resolveBinaryForHost();
    await expect(first).rejects.toThrow("boom");
    await expect(second).rejects.toThrow("boom");
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(1);

    resolveChromiumBinaryMock.mockResolvedValueOnce({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "cached",
    });
    await expect(resolveBinaryForHost()).resolves.toMatchObject({
      source: "cached",
    });
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(2);
  });
});

/** 二期 T4 重放观察流：runCase observe 参（缺省 true）与 replayCase 直调
 *  observe 透传（automation T3 面）。广播经 browserWindowMock 假窗
 *  webContents.send 捕获；CDP 启动/停止经 fake page 的 mock CDP 会话
 *  （Page.startScreencast / detach）断言——真实 startScreencast 消费。 */
describe("uitest:runCase observe 观察流（二期 T4）", () => {
  it("observe 缺省（true）：runStarted 推送 + CDP screencast 启动 + 结束 stop detach", async () => {
    const sends = captureBroadcast();
    const { close, page } = stubHappyPath();

    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      id: number;
    };

    expect(summary.id).toBe(9);
    // runStarted + stepFinished（DR 批3 Task 4，每条步骤结果一条——本例
    // 一步）+ runFinished（三期完成事件）；payload 逐字
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      // DR 批3 Task 4：每条步骤结果一条 stepFinished（本例一步）
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    // CDP 会话已开且 Page.startScreencast 参数逐字（真实 startScreencast）
    expect(page.newCDPSession).toHaveBeenCalledTimes(1);
    expect(page.__cdp.send).toHaveBeenCalledWith("Page.startScreencast", {
      format: "jpeg",
      maxWidth: 1280,
      quality: 70,
    });
    // 结束 stop：detach 收口，先于验证 context close
    expect(page.__cdp.detach).toHaveBeenCalledTimes(1);
    expect(page.__cdp.detach.mock.invocationCallOrder[0]).toBeLessThan(
      close.mock.invocationCallOrder[0],
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("observe=false：仍推 runStarted（DR68），但零 CDP——帧流只在 observe 时开", async () => {
    const sends = captureBroadcast();
    const { close, page } = stubHappyPath();

    const summary = (await handler("uitest:runCase")(
      undefined,
      UID,
      5,
      false,
    )) as { id: number };

    expect(summary.id).toBe(9);
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      // DR 批3 Task 4：每条步骤结果一条 stepFinished（本例一步）
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).not.toHaveBeenCalled();
    expect(page.__cdp.send).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("observe 显式 true：同缺省路径（runStarted/runFinished + screencast 启停）", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();

    await handler("uitest:runCase")(undefined, UID, 5, true);

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      // DR 批3 Task 4：每条步骤结果一条 stepFinished（本例一步）
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).toHaveBeenCalledTimes(1);
    expect(page.__cdp.detach).toHaveBeenCalledTimes(1);
  });

  it("replayCase 直调不传 observe（automation 缺省面）：runStarted 与 runFinished 都推，零 CDP", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();

    await replayCase(UID, 5);

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      // DR 批3 Task 4：每条步骤结果一条 stepFinished（本例一步）
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).not.toHaveBeenCalled();
  });

  it("replayCase 直调 observe:true（automation T3 透传面）：runStarted/runFinished + CDP 启停", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();

    await replayCase(UID, 5, { observe: true });

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      // DR 批3 Task 4：每条步骤结果一条 stepFinished（本例一步）
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).toHaveBeenCalledTimes(1);
    expect(page.__cdp.send).toHaveBeenCalledWith("Page.startScreencast", {
      format: "jpeg",
      maxWidth: 1280,
      quality: 70,
    });
    expect(page.__cdp.detach).toHaveBeenCalledTimes(1);
  });

  it("observe 非布尔 → 拒绝（参数校验）", async () => {
    stubHappyPath();
    await expect(
      handler("uitest:runCase")(undefined, UID, 5, "yes"),
    ).rejects.toThrow("observe 必须为布尔值");
  });
});

/** 三期 Task 1 完成事件：replayCase 返回前广播 uitest:runFinished——手动
 *  runCase handler 与 automation executeUitestTask 双路径共用 replayCase
 *  自动覆盖；与 observe 解耦（observe=false 也推，统一收口 automation
 *  observe 完成面）；重放中断 catch 收口 error 路径同推（payload.status
 *  与 finishRun 落库 status 同源）。 */
describe("uitest:runFinished 完成事件（三期 Task 1，与 observe 解耦）", () => {
  it("passed：finishRun 后返回前广播，payload 逐字（runId/caseId/status）", async () => {
    const sends = captureBroadcast();
    stubHappyPath();

    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      status: string;
    };

    expect(summary.status).toBe("passed");
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      // DR 批3 Task 4：每条步骤结果一条 stepFinished（本例一步）
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
  });

  it("failed：步骤失败 run → status failed（与 finishRun 落库 status 同源）", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();
    page.goto.mockRejectedValue(new Error("导航失败"));

    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      status: string;
    };

    expect(summary.status).toBe("failed");
    // 失败步也是一条步骤结果——stepFinished 照发（DR 批3 Task 4）
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "failed" },
      },
    ]);
    // 落库 status 与事件 status 同源（finishRun failed）
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "failed" }),
      select: { caseId: true },
    });
  });

  it("error：重放中断（openEphemeral 拒）→ best-effort 收口 error 后广播再上抛", async () => {
    const sends = captureBroadcast();
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    hostMock.openEphemeral.mockRejectedValue(new Error("launch timeout"));

    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "launch timeout",
    );

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "error" },
      },
    ]);
  });
});

/** 三期 Task 6 视觉 ctx 全链（R25/R26/R27）：replayCase 注入真实文件 IO
 *  的 VisualContext——无基线捕获落盘+passed；diff 超阈 failed+diff 文件
 *  落盘+diffImageRelPath 入库。图用真实 png（pngjs 合成）——compareVisual
 *  真解码比对（与 core runner.test 同口径 canvasPng）。 */
describe("replayCase 视觉 ctx 全链（三期 Task 6，R25/R27）", () => {
  const VISUAL_STEPS_JSON = JSON.stringify([
    { kind: "goto", url: "/" },
    { kind: "expect", matcher: "screenshot", args: {} },
  ]);

  function stubVisualRun(stepsJson: string) {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ stepsJson }));
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testStepResult.create.mockResolvedValue(undefined);
  }

  /** 基线绝对路径（批 4 EN12：文件名带 viewport 归属
   *  step-<n>@<w>x<h>.png——写侧一律新名；旧名 step-<n>.png 只在读侧
   *  回退命中，老基线零迁移） */
  function baselineAbs(file: string): string {
    return path.join(appDataHome(), "uitest", "baselines", "5", file);
  }

  function cleanupVisualArtifacts() {
    rmSync(path.join(appDataHome(), "uitest", "baselines", "5"), {
      recursive: true,
      force: true,
    });
    rmSync(path.join(appDataHome(), "uitest", "runs", "9"), {
      recursive: true,
      force: true,
    });
  }

  it("无基线 → 捕获即基线：baselines/<caseId>/step-1@1280x720.png 落盘（cfg.viewport 缺省 CONTEXT_VIEWPORT）+ 步 passed「已捕获基线」+ 视口图归档（R26/R29①，批 4 EN12）", async () => {
    stubVisualRun(VISUAL_STEPS_JSON);
    const actual = canvasPng(100, 100);
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({ screenshot: async () => actual }),
      close: vi.fn(async () => {}),
    });
    try {
      const summary = await replayCase(UID, 5);
      expect(summary.status).toBe("passed");
      // 基线文件落新名（png 原样）；旧名不落（写侧一律新名）
      expect(existsSync(baselineAbs("step-1@1280x720.png"))).toBe(true);
      expect(readFileSync(baselineAbs("step-1@1280x720.png"))).toEqual(actual);
      expect(existsSync(baselineAbs("step-1.png"))).toBe(false);
      // 视觉步 outcome：passed + detail「已捕获基线」+ 视口图归档
      // screenshotPath（「设为新基线」数据源）
      expect(prismaStub.testStepResult.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          stepIndex: 1,
          stepKind: "expect",
          status: "passed",
          detail: "已捕获基线",
          screenshotPath: "uitest/runs/9/step-1.png",
          diffImageRelPath: null,
        }),
      });
      expect(
        readFileSync(
          path.join(appDataHome(), "uitest", "runs", "9", "step-1.png"),
        ),
      ).toEqual(actual);
    } finally {
      cleanupVisualArtifacts();
    }
  });

  it("diff 超阈 → failed + diff 图落盘 + diffImageRelPath 入库（R27；批 4 起旧名基线经读侧回退命中——老基线零迁移）", async () => {
    stubVisualRun(VISUAL_STEPS_JSON);
    // 基线全黑 100×100 vs 白块 50×50（25% 差异 > 缺省阈 2%）；预置**旧名**
    // step-1.png（模拟批 4 前捕获的老基线）→ loadBaseline 新名 miss →
    // 旧名回退命中走比对
    mkdirSync(path.dirname(baselineAbs("step-1.png")), { recursive: true });
    writeFileSync(baselineAbs("step-1.png"), canvasPng(100, 100));
    const actual = canvasPng(100, 100, 50, 50);
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({ screenshot: async () => actual }),
      close: vi.fn(async () => {}),
    });
    try {
      const summary = await replayCase(UID, 5);
      expect(summary.status).toBe("failed");
      expect(summary.failedSteps).toBe(1);
      // diff 图落 runs 域
      const diffAbs = path.join(
        appDataHome(),
        "uitest",
        "runs",
        "9",
        "step-1-diff.png",
      );
      expect(existsSync(diffAbs)).toBe(true);
      // 相对路径经 persist 面入 testStepResult.diffImageRelPath；视口图
      // 归档 screenshotPath（非失败步 fullPage 存证图——R29① 口径）
      expect(prismaStub.testStepResult.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          stepIndex: 1,
          status: "failed",
          detail: "视觉基线不一致：diff 25% > 阈 2%",
          screenshotPath: "uitest/runs/9/step-1.png",
          diffImageRelPath: "uitest/runs/9/step-1-diff.png",
        }),
      });
      expect(readFileSync(diffAbs).length).toBeGreaterThan(0);
    } finally {
      cleanupVisualArtifacts();
    }
  });

  it("盘上只有旧名 step-1.png（老基线）→ 回退命中走比对：同图 passed 不重捕获，旧名零迁移、新名不落（批 4 EN12）", async () => {
    stubVisualRun(VISUAL_STEPS_JSON);
    const legacy = canvasPng(100, 100);
    mkdirSync(path.dirname(baselineAbs("step-1.png")), { recursive: true });
    writeFileSync(baselineAbs("step-1.png"), legacy);
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({ screenshot: async () => canvasPng(100, 100) }),
      close: vi.fn(async () => {}),
    });
    try {
      const summary = await replayCase(UID, 5);
      // 回退命中旧名基线 → 比对同图通过（而非「已捕获基线」重捕获）
      expect(summary.status).toBe("passed");
      // 老基线零迁移：旧名逐字节未动；比对语义不写新名
      expect(readFileSync(baselineAbs("step-1.png"))).toEqual(legacy);
      expect(existsSync(baselineAbs("step-1@1280x720.png"))).toBe(false);
    } finally {
      cleanupVisualArtifacts();
    }
  });

  it("新旧并存 → 只读新名：新名命中比对，旧名不再被读（读侧新名优先）", async () => {
    stubVisualRun(VISUAL_STEPS_JSON);
    // 旧名=全黑（若被读则 diff 25% 必 failed），新名=白块 50×50 与 actual
    // 同图 → 只有读新名才 passed
    mkdirSync(path.dirname(baselineAbs("step-1.png")), { recursive: true });
    writeFileSync(baselineAbs("step-1.png"), canvasPng(100, 100));
    writeFileSync(
      baselineAbs("step-1@1280x720.png"),
      canvasPng(100, 100, 50, 50),
    );
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({
        screenshot: async () => canvasPng(100, 100, 50, 50),
      }),
      close: vi.fn(async () => {}),
    });
    try {
      const summary = await replayCase(UID, 5);
      expect(summary.status).toBe("passed");
      // 旧名未被覆写（只读不写）
      expect(readFileSync(baselineAbs("step-1.png"))).toEqual(
        canvasPng(100, 100),
      );
    } finally {
      cleanupVisualArtifacts();
    }
  });

  it("cfg.viewport=375×667 → 基线文件名 step-1@375x667.png（viewport 归属随 configJson）", async () => {
    stubVisualRun(VISUAL_STEPS_JSON);
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        stepsJson: VISUAL_STEPS_JSON,
        configJson: JSON.stringify({
          viewport: { width: 375, height: 667 },
        }),
      }),
    );
    const actual = canvasPng(100, 100);
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({ screenshot: async () => actual }),
      close: vi.fn(async () => {}),
    });
    try {
      const summary = await replayCase(UID, 5);
      expect(summary.status).toBe("passed");
      // 捕获落 375×667 归属名；1280×720 名不落
      expect(existsSync(baselineAbs("step-1@375x667.png"))).toBe(true);
      expect(readFileSync(baselineAbs("step-1@375x667.png"))).toEqual(actual);
      expect(existsSync(baselineAbs("step-1@1280x720.png"))).toBe(false);
    } finally {
      cleanupVisualArtifacts();
    }
  });
});

/** 批 2 Task 2（AJ15，spec 2026-12-31-uitest-llm-judgment）：replayCase
 *  收口派发视觉复核的集成链——三闸（aiReview / 用例闸 / 总闸）与三态落列
 *  （testStepResult.updateMany）；复用上方视觉全链 describe 的 png/fs/
 *  prismaStub 形态（旧名基线全黑 vs 白块 25% 差异 → diff 超阈产非空
 *  diffImageRelPath 的步——复核候选）。 */
describe("replayCase 收口派发视觉复核（批 2 Task 2，AJ15）", () => {
  const VISUAL_STEPS_JSON = JSON.stringify([
    { kind: "goto", url: "/" },
    { kind: "expect", matcher: "screenshot", args: {} },
  ]);

  /** 基线绝对路径（旧名 step-1.png——复核读侧新名 miss 后回退命中） */
  function baselineAbs(file: string): string {
    return path.join(appDataHome(), "uitest", "baselines", "5", file);
  }

  function cleanupReviewArtifacts() {
    rmSync(path.join(appDataHome(), "uitest", "baselines", "5"), {
      recursive: true,
      force: true,
    });
    rmSync(path.join(appDataHome(), "uitest", "runs", "9"), {
      recursive: true,
      force: true,
    });
  }

  /** 用例闸开 + diff 超阈的视觉链设置（照上方 describe 的 diff 用例形态：
   *  旧名基线全黑 vs 白块 25% > 缺省阈 2% → failed + diff 落盘 +
   *  diffImageRelPath 非空；actual 视口图由 persist 归档
   *  uitest/runs/9/step-1.png——复核两图的读来源都在场） */
  function stubDiffCase() {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        stepsJson: VISUAL_STEPS_JSON,
        configJson: JSON.stringify({ ai: { review: { enabled: true } } }),
      }),
    );
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testStepResult.create.mockResolvedValue(undefined);
    mkdirSync(path.dirname(baselineAbs("step-1.png")), { recursive: true });
    writeFileSync(baselineAbs("step-1.png"), canvasPng(100, 100));
  }

  /** 白块实际图（同上 describe 的 diff 用例形态） */
  function stubDiffPage() {
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({
        screenshot: async () => canvasPng(100, 100, 50, 50),
      }),
      close: vi.fn(async () => {}),
    });
  }

  it(
    "批2：用例开了 ai.review.enabled 时收口后派发复核——diff 步被 updateMany 落列（AJ15）",
    { timeout: 15_000 },
    async () => {
      stubDiffCase();
      // 总闸开（AJ4）：option 行返回 enabled
      prismaStub.option.findMany.mockResolvedValue([
        { name: "uitestAiJudgment", value: JSON.stringify({ enabled: true }) },
      ]);
      // 模型解析链（AJ2）：启用中的 openai-compatible 模型行（构造不发网络
      // 请求）；invoke 假回三态 agrees + usage（监控 tokens 来源）
      prismaStub.model.findMany.mockResolvedValue([
        { id: 11, providerId: 21, modelId: "test-model", enabled: true },
      ]);
      prismaStub.workspace.findMany.mockResolvedValue([
        { defaultModelId: null },
      ]);
      prismaStub.provider.findUnique.mockResolvedValue({
        type: "openai-compatible",
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "test-key",
        extraHeaders: null,
        enabled: true,
      });
      visionInvokeMock.mockImplementation(() => async () => ({
        text: '{"verdict":"agrees","reason":"疑似动态内容"}',
        usage: { inputTokens: 10, outputTokens: 5 },
      }));
      stubDiffPage();
      try {
        const summary = await replayCase(UID, 5);
        expect(summary.status).toBe("failed");
        // 复核是收口后的 fire-and-forget 异步链——waitFor 到三态落列
        //（首次经动态 import 加载 uitest-review 及其 langchain 依赖，余量放宽）
        await vi.waitFor(
          () => expect(prismaStub.testStepResult.updateMany).toHaveBeenCalled(),
          { timeout: 10_000 },
        );
        // 三态之一落列（本用例假回 agrees + reason 原文）
        expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
          where: { runId: 9, stepIndex: 1 },
          data: { reviewStatus: "agrees", reviewText: "疑似动态内容" },
        });
        // A1：advisory 不翻 pass/fail——testRun.update 只有 finishRun 那一次
        //（failed 收口），复核不碰任何 run/outcome 写路径
        expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
        expect(prismaStub.testRun.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 9 },
            data: expect.objectContaining({ status: "failed" }),
            select: { caseId: true },
          }),
        );
      } finally {
        cleanupReviewArtifacts();
      }
    },
  );

  it(
    "批2：总闸关时收口零复核——updateMany 不被调用",
    { timeout: 15_000 },
    async () => {
      stubDiffCase();
      // 总闸关：option 行缺席（parseUitestAiJudgmentValue 缺席=关的归一；
      // 显式置空防前条 mockResolvedValue 跨用例泄漏——clearAllMocks 不清实现）
      prismaStub.option.findMany.mockResolvedValue([]);
      stubDiffPage();
      try {
        const summary = await replayCase(UID, 5);
        expect(summary.status).toBe("failed");
        // 先钉复核链确实跑到了总闸读（option 查过 uitestAiJudgment）——
        // 不然「零调用」可能只是链还没开始（异步时序的假绿）
        await vi.waitFor(
          () =>
            expect(prismaStub.option.findMany).toHaveBeenCalledWith(
              expect.objectContaining({
                where: { type: "app", name: { in: ["uitestAiJudgment"] } },
              }),
            ),
          { timeout: 10_000 },
        );
        expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
      } finally {
        cleanupReviewArtifacts();
      }
    },
  );

  it("批2：aiReview:false（automation 路径）时用例闸开着也不复核", async () => {
    stubDiffCase();
    // 总闸开着也零复核——aiReview 在派发点前置短路（裁定 7）；automation
    // shim 的单行改动由本任务实现覆盖，这里从编排入口钉语义
    prismaStub.option.findMany.mockResolvedValue([
      { name: "uitestAiJudgment", value: JSON.stringify({ enabled: true }) },
    ]);
    stubDiffPage();
    try {
      const summary = await replayCase(UID, 5, { aiReview: false });
      expect(summary.status).toBe("failed");
      // 派发前置条件同步短路——复核编排的门（总闸 option 读）都没碰过，
      // updateMany 零调用（无异步在途链，断言即时成立）
      expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
      expect(prismaStub.option.findMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: { type: "app", name: { in: ["uitestAiJudgment"] } },
        }),
      );
    } finally {
      cleanupReviewArtifacts();
    }
  });
});

/** 批 4 Task 2（AJ27，spec 2026-12-31-uitest-llm-judgment）：replayCase
 *  装配 AI 断言 judge 的集成链——三态（总闸关恒 fail 指引 / 总闸开
 *  assertModelId 真模型链 / 模型 unavailable 带原因）与 E2E env 注入缝
 *  （TIANSHU_E2E_AI_JUDGE_RESPONSE 合法 JSON 优先于总闸——T4 路径 X
 *  消费面）。ai 步走真 judge 链：真 makeUitestJudge（总闸读 + 模型
 *  解析 + parseAssertVerdict + 监控埋点）+ 真 makeUitestVisionInvoke
 *  （真 prompt 组装与 usage 提取）+ 假 chatModel.invoke（
 *  createChatModelMock——不真调网络）。复用上方 describe 的
 *  prismaStub/makeCaseRow/makeFakePage 形态。 */
describe("replayCase 装配 AI 断言 judge（批 4 Task 2，AJ27）", () => {
  /** 含 ai 步的用例步骤（prompt 必填——runner 三处守的驱动侧） */
  const AI_STEPS_JSON = JSON.stringify([
    { kind: "goto", url: "/" },
    { kind: "expect", matcher: "ai", args: { prompt: "页面显示登录成功" } },
  ]);

  function stubAiCase(configJson: string | null) {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ stepsJson: AI_STEPS_JSON, configJson }),
    );
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testStepResult.create.mockResolvedValue(undefined);
    // ai 步截图面：driver.viewportScreenshot 经 page.screenshot（judge 的
    // 判定输入——真 makeUitestVisionInvoke 转 image part）
    hostMock.openEphemeral.mockResolvedValue({
      page: makeFakePage({ screenshot: async () => canvasPng(2, 2) }),
      close: vi.fn(async () => {}),
    });
  }

  /** 总闸（AJ4）：open=true 回 enabled 行；open=false 回空（缺席=关） */
  function stubGate(open: boolean) {
    prismaStub.option.findMany.mockResolvedValue(
      open
        ? [
            {
              name: "uitestAiJudgment",
              value: JSON.stringify({ enabled: true }),
            },
          ]
        : [],
    );
  }

  /** 模型解析链（AJ2）：assertModelId=9 命中启用行 + provider 可用——
   *  构造经 createChatModelMock 假回（不发网络） */
  function stubModelRows() {
    prismaStub.model.findMany.mockResolvedValue([
      { id: 9, providerId: 21, modelId: "test-model", enabled: true },
    ]);
    prismaStub.workspace.findMany.mockResolvedValue([{ defaultModelId: null }]);
    prismaStub.provider.findUnique.mockResolvedValue({
      type: "openai-compatible",
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: "test-key",
      extraHeaders: null,
      enabled: true,
    });
  }

  /** 假 chatModel（judge 链的模型底座）：invoke 回 pass JSON + usage */
  function fakePassChatInvoke() {
    return vi.fn(async () => ({
      content: '{"verdict":"pass","reason":"页面符合预期"}',
      usage_metadata: { input_tokens: 10, output_tokens: 5 },
    }));
  }

  it(
    "批4：总闸开+assertModelId → ai 步走真 judge 链（真 prompt 组装/真 parse/真埋点；chatModel 假回 pass JSON）",
    { timeout: 15_000 },
    async () => {
      stubAiCase(JSON.stringify({ ai: { assertModelId: 9 } }));
      stubGate(true);
      stubModelRows();
      const fakeChatInvoke = fakePassChatInvoke();
      createChatModelMock.mockImplementation(() => ({
        invoke: fakeChatInvoke,
      }));
      try {
        const summary = await replayCase(UID, 5);
        expect(summary.status).toBe("passed");
        // 真链走到模型：chatModel.invoke 恰一次（goto 非 ai 步零判定）
        expect(fakeChatInvoke).toHaveBeenCalledTimes(1);
        // 真链的 prompt 组装（真 makeUitestVisionInvoke）：ai 步视口图进
        // image part、系统提示 + 断言进文本 part
        const [messages] = fakeChatInvoke.mock.calls[0]!;
        const message = messages[0] as {
          content: Array<Record<string, unknown>>;
        };
        expect(message.content).toEqual([
          {
            type: "image_url",
            image_url: {
              url: expect.stringContaining("data:image/png;base64,"),
            },
          },
          {
            type: "text",
            text: expect.stringContaining("AI 断言判定助手"),
          },
        ]);
        expect(String(message.content[1]!.text)).toContain(
          "断言：页面显示登录成功",
        );
        // 步结果落库：detail 以 [AI 断言] 开头（pass 也带——计划期裁定）
        expect(prismaStub.testStepResult.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              runId: 9,
              stepIndex: 1,
              status: "passed",
              detail: "[AI 断言] 页面符合预期",
            }),
          }),
        );
        // testRun 落库正常（finishRun passed）
        expect(prismaStub.testRun.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 9 },
            data: expect.objectContaining({ status: "passed" }),
          }),
        );
        // 监控埋点（AJ6/C6）：scene uitest + purpose "assert" + modelId 9
        //（assertModelId 指定的行）+ tokens 来自真 usage 提取
        expect(prismaStub.llmCallEvent.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              userId: UID,
              scene: "uitest",
              modelId: 9,
              inputTokens: 10,
              outputTokens: 5,
              meta: JSON.stringify({ purpose: "assert", caseId: 5 }),
            }),
          }),
        );
      } finally {
        delete process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE;
      }
    },
  );

  it(
    "批4：总闸关 → ai 步 fail 指引文案（AJ27 恒 fail judge、零模型调用）",
    { timeout: 15_000 },
    async () => {
      stubAiCase(JSON.stringify({ ai: { assertModelId: 9 } }));
      // 总闸关：option 行缺席（缺席=关的归一）；显式置空防前条 mockResolvedValue 跨用例泄漏
      stubGate(false);
      stubModelRows();
      const fakeChatInvoke = fakePassChatInvoke();
      createChatModelMock.mockImplementation(() => ({
        invoke: fakeChatInvoke,
      }));
      const summary = await replayCase(UID, 5);
      // 恒 fail judge 只 fail 该步——run 收口 failed（指引文案进 detail）
      expect(summary.status).toBe("failed");
      expect(summary.error).toContain("总闸未开启");
      // 零模型调用（恒 fail 指引不经模型）与零监控埋点
      expect(fakeChatInvoke).not.toHaveBeenCalled();
      expect(prismaStub.llmCallEvent.create).not.toHaveBeenCalled();
      expect(prismaStub.testStepResult.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            stepIndex: 1,
            status: "failed",
            detail: "[AI 断言] AI 断言总闸未开启：设置 → UI 测试 → AI 判定辅助",
          }),
        }),
      );
    },
  );

  it(
    "批4：总闸开但模型 unavailable → ai 步 fail 带解析原因（provider 禁用）",
    { timeout: 15_000 },
    async () => {
      stubAiCase(JSON.stringify({ ai: { assertModelId: 9 } }));
      stubGate(true);
      stubModelRows();
      // assertModelId=9 指定行在，但其 provider 禁用 → unavailable 带原因
      //（显式指定不回退——裁定 2）
      prismaStub.provider.findUnique.mockResolvedValue({
        type: "openai-compatible",
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "test-key",
        extraHeaders: null,
        enabled: false,
      });
      const fakeChatInvoke = fakePassChatInvoke();
      createChatModelMock.mockImplementation(() => ({
        invoke: fakeChatInvoke,
      }));
      const summary = await replayCase(UID, 5);
      expect(summary.status).toBe("failed");
      // reason 带解析原因（恒 fail 指引 judge——模型不可用）
      expect(summary.error).toContain("AI 断言模型不可用");
      expect(summary.error).toContain("用例指定的 AI 模型的服务商不可用");
      // 指引 judge 不经模型不埋点
      expect(fakeChatInvoke).not.toHaveBeenCalled();
      expect(prismaStub.llmCallEvent.create).not.toHaveBeenCalled();
    },
  );

  it(
    "批4：TIANSHU_E2E_AI_JUDGE_RESPONSE 在场 → 假 judge 直回（优先于总闸——不经总闸不经模型）",
    { timeout: 15_000 },
    async () => {
      stubAiCase(JSON.stringify({ ai: { assertModelId: 9 } }));
      // 总闸关——env 注入缝优先于总闸（env 在场时不读闸不解析模型）
      stubGate(false);
      stubModelRows();
      const fakeChatInvoke = fakePassChatInvoke();
      createChatModelMock.mockImplementation(() => ({
        invoke: fakeChatInvoke,
      }));
      process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE = JSON.stringify({
        verdict: "pass",
        reason: "e2e",
      });
      try {
        const summary = await replayCase(UID, 5);
        // env 假 judge 回 pass → ai 步 passed（env 优先于总闸）
        expect(summary.status).toBe("passed");
        expect(prismaStub.testStepResult.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              stepIndex: 1,
              status: "passed",
              detail: "[AI 断言] e2e",
            }),
          }),
        );
        // 不经模型不经埋点（env 直回）
        expect(fakeChatInvoke).not.toHaveBeenCalled();
        expect(prismaStub.llmCallEvent.create).not.toHaveBeenCalled();
      } finally {
        delete process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE;
      }
    },
  );

  it(
    "批4：env 注入缝非合法两态（verdict maybe）→ 回落正常链：总闸关 → 恒 fail 指引文案（T2 审查顺手项——非法 env 不炸不直回）",
    { timeout: 15_000 },
    async () => {
      stubAiCase(JSON.stringify({ ai: { assertModelId: 9 } }));
      // 总闸关：env 判不合法当缺席走正常链 → 正常链第一步就是总闸检查
      stubGate(false);
      stubModelRows();
      const fakeChatInvoke = fakePassChatInvoke();
      createChatModelMock.mockImplementation(() => ({
        invoke: fakeChatInvoke,
      }));
      // verdict 不是 pass/fail——e2eJudgeResponse 判不合法 → 当缺席
      process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE = JSON.stringify({
        verdict: "maybe",
        reason: "x",
      });
      try {
        const summary = await replayCase(UID, 5);
        // 恒 fail 指引 judge 接住——run 收口 failed、指引文案进 detail
        //（回落而不是炸 / 不是直回非法值）
        expect(summary.status).toBe("failed");
        expect(summary.error).toContain("总闸未开启");
        expect(prismaStub.testStepResult.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              stepIndex: 1,
              status: "failed",
              detail:
                "[AI 断言] AI 断言总闸未开启：设置 → UI 测试 → AI 判定辅助",
            }),
          }),
        );
        // 回落正常链（总闸关在模型解析之前收口）——零模型调用零埋点
        expect(fakeChatInvoke).not.toHaveBeenCalled();
        expect(prismaStub.llmCallEvent.create).not.toHaveBeenCalled();
      } finally {
        delete process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE;
      }
    },
  );
});

/** 批 3（AJ18-AJ21，spec 2026-12-31-uitest-llm-judgment §5.3）：uitest:aiDiagnose
 *  通道（注册在 uitest-ipc-diagnose.ts，registerUitestIpc 末尾转调）的集成链
 *  ——归属校验（getRunWithSteps：run→case→userId）、caseId 防串与 running
 *  拒绝在 handler；per-run 在途、成功落列 testRun.diagnosisText
 *  （updateRunDiagnosis 唯一写径）与失败不落列在 uitest-diagnose.ts 编排
 *  （单测见 tests/ai/uitest-diagnose.test.ts）。复用视觉全链 describe 的
 *  prismaStub 形态：模型解析三面构造不发网络，visionInvokeMock 假回——对
 *  handler 内 makeUitestVisionInvoke 的装配同样生效（批 2 AJ15 同款） */
describe("uitest:aiDiagnose（批 3，AJ18/AJ21）", () => {
  /** 三段式诊断文本（成功链的落列文本与返回值都等于它） */
  const DIAG_TEXT = [
    "1. 发生了什么：结账按钮在等待超时后仍不可见。",
    "2. 怎么修：给按钮加显式等待或修正定位器。",
    "3. 是否设为新基线：不需要。",
  ].join("\n");

  /** 手动 resolve 的门（在途用例——tests/ai/uitest-diagnose.test 的
   *  deferred 同款形态） */
  function deferred(): { promise: Promise<void>; resolve: () => void } {
    let release!: () => void;
    const promise = new Promise<void>((res) => {
      release = res;
    });
    return { promise, resolve: release };
  }

  /** failed run + 失败步行 + 模型解析链 + invoke 假回：getRunWithSteps 的
   *  testRun.findUnique；归属（getRunWithSteps）与 getCase（编排内查用例行，
   *  baseUrl 来源）共用 testCase.findFirst 桩；testStepResult.findMany 失败
   *  步行；model/workspace/provider 三面照 AJ15 复核 describe 的桩形态 */
  function stubDiagnoseEnv() {
    prismaStub.testRun.findUnique.mockResolvedValue({
      id: 9,
      caseId: 5,
      status: "failed",
      error: "expect 失败：结账按钮不可见",
      failureCategory: "assertion",
      stepsSnapshotJson: '[{"kind":"goto","url":"/"}]',
    });
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testStepResult.findMany.mockResolvedValue([
      {
        stepIndex: 0,
        status: "failed",
        detail: "期望元素不可见",
        screenshotPath: null,
        diffImageRelPath: null,
      },
    ]);
    prismaStub.model.findMany.mockResolvedValue([
      { id: 11, providerId: 21, modelId: "test-model", enabled: true },
    ]);
    prismaStub.workspace.findMany.mockResolvedValue([{ defaultModelId: null }]);
    prismaStub.provider.findUnique.mockResolvedValue({
      type: "openai-compatible",
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: "test-key",
      extraHeaders: null,
      enabled: true,
    });
    visionInvokeMock.mockImplementation(() => async () => ({
      text: DIAG_TEXT,
      usage: { inputTokens: 10, outputTokens: 5 },
    }));
  }

  it("批3：aiDiagnose 成功链——归属校验后落列并返回诊断文本（AJ18/AJ21）", async () => {
    stubDiagnoseEnv();
    const result = await handler("uitest:aiDiagnose")(undefined, UID, 9, 5);
    expect(result).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    // 成功才落列：updateRunDiagnosis 是唯一写径，testRun.update 的 data
    // 恰 diagnosisText 一列（A1 变体——不碰 status/outcome/failureCategory）
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { diagnosisText: DIAG_TEXT },
    });
  });

  it("批3：非本人 run → { ok:false } 且 update 零调用（不泄露存在性）", async () => {
    // 归属链（run→case→userId）不通：testCase.findFirst 回 null →
    // getRunWithSteps 同报 null，与 run 不存在不可区分
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    const result = (await handler("uitest:aiDiagnose")(
      undefined,
      111,
      9,
      5,
    )) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("不存在或无权");
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
    expect(visionInvokeMock).not.toHaveBeenCalled();
  });

  it("批3：caseId 不匹配 → { ok:false }（AJ18 入参防串）", async () => {
    stubDiagnoseEnv();
    // run.caseId=5 但传 999——同报不存在（runId+caseId 组合探不出存在性），
    // 也不进编排
    const result = (await handler("uitest:aiDiagnose")(
      undefined,
      UID,
      9,
      999,
    )) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("不存在或无权");
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
    expect(visionInvokeMock).not.toHaveBeenCalled();
  });

  it("批3：run 仍 running → { ok:false }（AJ21 主进程防御）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({
      id: 9,
      caseId: 5,
      status: "running",
    });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const result = (await handler("uitest:aiDiagnose")(
      undefined,
      UID,
      9,
      5,
    )) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("尚未结束");
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
    expect(visionInvokeMock).not.toHaveBeenCalled();
  });

  it("批3：invoke 抛错 → { ok:false } 且 diagnosisText 未被写（AJ21 失败不落列）", async () => {
    stubDiagnoseEnv();
    visionInvokeMock.mockImplementation(() => async () => {
      throw new Error("model down");
    });
    const result = (await handler("uitest:aiDiagnose")(
      undefined,
      UID,
      9,
      5,
    )) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("model down");
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
  });

  it("批3：同 run 在途第二次调用 → { ok:false }（per-run 拒绝）", async () => {
    stubDiagnoseEnv();
    const gate = deferred();
    visionInvokeMock.mockImplementation(() => async () => {
      await gate.promise;
      return { text: DIAG_TEXT, usage: { inputTokens: 5, outputTokens: 5 } };
    });
    // 真并发（AJ18 注记形态）：第一次挂在 invoke 上未收口（Set 已占），
    // 第二次必然落在 in-flight 窗口内被拒——waitFor 等第一次确实进了编排
    const first = handler("uitest:aiDiagnose")(undefined, UID, 9, 5);
    await vi.waitFor(() => expect(visionInvokeMock).toHaveBeenCalledTimes(1));
    const second = await handler("uitest:aiDiagnose")(undefined, UID, 9, 5);
    expect(second).toEqual({
      ok: false,
      error: expect.stringContaining("生成中"),
    });
    // 被拒的那次零落列；放行第一次——收口成功后同 run 可再调
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
    gate.resolve();
    expect(await first).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
  });
});

/** 三期 Task 6 setBaseline（R29①「设为新基线」）：校验 run→用例归属 +
 *  视觉步判定（preflight 裁定双层 gating 的 IPC 侧）+ 复制该步视口 actual
 *  覆盖基线。业务拒绝走 {ok:false, error}（UI toast 直显文案，不抛 IPC 异常）。 */
describe("uitest:setBaseline（三期 Task 6，R29①）", () => {
  const VISUAL_SNAPSHOT_JSON = JSON.stringify([
    { kind: "goto", url: "/" },
    { kind: "expect", matcher: "screenshot", args: {} },
  ]);

  /** run 归属 + 步行 + 快照桩（默认视觉步在 index 1，screenshotPath 有值） */
  function stubRun(
    snapshotJson: string,
    steps: Array<{ stepIndex: number; screenshotPath: string | null }> = [
      { stepIndex: 1, screenshotPath: "uitest/runs/9/step-1.png" },
    ],
  ) {
    prismaStub.testRun.findUnique.mockResolvedValue({
      id: 9,
      caseId: 5,
      stepsSnapshotJson: snapshotJson,
    });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue(steps);
  }

  function actualAbs(): string {
    return path.join(appDataHome(), "uitest", "runs", "9", "step-1.png");
  }

  /** 基线绝对路径（批 4 EN12 裁定 7 机制修订：setBaseline 落「未来重放
   *  读的名」step-<n>@<viewport>x<viewport>.png——viewport 取 case
   *  configJson ?? CONTEXT_VIEWPORT，与 loadBaseline 读侧名同源同规则；
   *  PNG 实际尺寸不参与命名（元素级步 actual=元素图，按尺寸命名会落
   *  读侧永查不到的孤儿名） */
  function baselineAbs(file: string): string {
    return path.join(appDataHome(), "uitest", "baselines", "5", file);
  }

  function cleanup() {
    rmSync(path.join(appDataHome(), "uitest", "runs", "9"), {
      recursive: true,
      force: true,
    });
    rmSync(path.join(appDataHome(), "uitest", "baselines", "5"), {
      recursive: true,
      force: true,
    });
  }

  it("视觉步 + 有 actual：复制视口图覆盖基线 → {ok:true}（fix r1：落名按缺省视口 1280×720——PNG 尺寸 100×60 不参与命名，旧名文件不删零破坏）", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON);
    const actual = canvasPng(100, 60);
    mkdirSync(path.dirname(actualAbs()), { recursive: true });
    writeFileSync(actualAbs(), actual);
    mkdirSync(path.dirname(baselineAbs("step-1.png")), { recursive: true });
    writeFileSync(baselineAbs("step-1.png"), Buffer.from("old-baseline"));
    try {
      const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
      expect(result).toEqual({ ok: true });
      // 落名 = 未来重放读的名（case 无 configJson → 缺省视口名），PNG
      // 实际尺寸不落名（元素级步防孤儿名——裁定 7 机制修订）
      expect(readFileSync(baselineAbs("step-1@1280x720.png"))).toEqual(actual);
      expect(existsSync(baselineAbs("step-1@100x60.png"))).toBe(false);
      // 旧名不删（零破坏——老 viewport 回退语义不被污染也不被清除）
      expect(readFileSync(baselineAbs("step-1.png")).toString()).toBe(
        "old-baseline",
      );
    } finally {
      cleanup();
    }
  });

  it("首建基线（目录不存在）→ 自建目录落盘 {ok:true}（fix r1：缺省视口名 1280×720）", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON);
    const actual = canvasPng(64, 48);
    mkdirSync(path.dirname(actualAbs()), { recursive: true });
    writeFileSync(actualAbs(), actual);
    try {
      const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
      expect(result).toEqual({ ok: true });
      expect(readFileSync(baselineAbs("step-1@1280x720.png"))).toEqual(actual);
      expect(existsSync(baselineAbs("step-1@64x48.png"))).toBe(false);
    } finally {
      cleanup();
    }
  });

  it("case configJson viewport=375×667 → bless 落 step-1@375x667.png（元素级 actual 200×100 不落孤儿名，fix r1 P1-1）", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON);
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      configJson: JSON.stringify({
        viewport: { width: 375, height: 667 },
      }),
    });
    // 元素级步 actual=元素图（200×100 元素框）——按图尺寸命名会落
    // 读侧永查不到的 @200x100 孤儿名（评审 P1-1 失败场景）
    const actual = canvasPng(200, 100);
    mkdirSync(path.dirname(actualAbs()), { recursive: true });
    writeFileSync(actualAbs(), actual);
    try {
      const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
      expect(result).toEqual({ ok: true });
      expect(readFileSync(baselineAbs("step-1@375x667.png"))).toEqual(actual);
      expect(existsSync(baselineAbs("step-1@200x100.png"))).toBe(false);
    } finally {
      cleanup();
    }
  });

  it("case 行缺席（getCase null）→ caseCfg null 落缺省视口名（fix r1 P1-1 null 臂）", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON);
    // Once 链：首次 findFirst（getRunWithSteps 归属）返行，二次（getCase
    // 解析 configJson）返 null——caseRow null → caseCfg null → 缺省名
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce({ id: 5 })
      .mockResolvedValueOnce(null);
    const actual = canvasPng(64, 48);
    mkdirSync(path.dirname(actualAbs()), { recursive: true });
    writeFileSync(actualAbs(), actual);
    try {
      const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
      expect(result).toEqual({ ok: true });
      expect(readFileSync(baselineAbs("step-1@1280x720.png"))).toEqual(actual);
    } finally {
      cleanup();
      // Once 队列残留防泄漏（clearAllMocks 只清 calls 不清实现/Once——
      // 本文件 stubHappyPath 注释同款陷阱）：重置并还原健康桩
      prismaStub.testCase.findFirst.mockReset();
      prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    }
  });

  it("非视觉步（goto）→ {ok:false, error} 不写基线（双层 gating IPC 侧）", async () => {
    stubRun(JSON.stringify([{ kind: "goto", url: "/" }]), [
      { stepIndex: 0, screenshotPath: "uitest/runs/9/step-0.png" },
    ]);
    const result = await handler("uitest:setBaseline")(undefined, UID, 9, 0);
    expect(result).toEqual({
      ok: false,
      error: "仅视觉断言步（expect matcher:screenshot）可设为基线",
    });
    expect(
      existsSync(path.join(appDataHome(), "uitest", "baselines", "5")),
    ).toBe(false);
  });

  it("快照对位步不存在（stepIndex 越界）→ {ok:false}", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON);
    const result = await handler("uitest:setBaseline")(undefined, UID, 9, 7);
    expect(result).toEqual({
      ok: false,
      error: "仅视觉断言步（expect matcher:screenshot）可设为基线",
    });
  });

  it("无 actual（screenshotPath null）→ {ok:false}", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON, [{ stepIndex: 1, screenshotPath: null }]);
    const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
    expect(result).toEqual({
      ok: false,
      error: "该步无实际视口截图，无法设为基线",
    });
  });

  it("跨用户拒绝（getRunWithSteps null）→ {ok:false}（不泄露存在性）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
    expect(result).toEqual({ ok: false, error: "运行不存在或无权访问" });
  });

  it("actual 图源越界（库值污染 relPath 指 runs 域外）→ {ok:false}", async () => {
    stubRun(VISUAL_SNAPSHOT_JSON, [
      { stepIndex: 1, screenshotPath: "uitest/storage-states/evil.json" },
    ]);
    const result = await handler("uitest:setBaseline")(undefined, UID, 9, 1);
    expect(result).toEqual({ ok: false, error: "截图路径越界" });
  });
});

/** 启动清扫（评审 Important 2）：进程崩溃/断电可致解封明文滞留
 *  uitest/tmp/（finally/catch 只覆盖进程内窗口）——应用启动链在孤儿
 *  run 清扫（R12）同点全量清空该目录。残留文件→全删并计数；目录
 *  不存在（从未写过临时文件）→静默 0 不炸。 */
describe("uitest/tmp 明文临时文件启动清扫（评审 Important 2）", () => {
  const tmpDir = () => path.join(appDataHome(), "uitest", "tmp");

  it("残留文件 → 全量清除并返回删除数", async () => {
    mkdirSync(tmpDir(), { recursive: true });
    const keepOutside = path.join(appDataHome(), "uitest", "tmp-keep.json");
    writeFileSync(path.join(tmpDir(), "a.json"), "PLAINTEXT-A");
    writeFileSync(path.join(tmpDir(), "b.json"), "PLAINTEXT-B");
    writeFileSync(keepOutside, "outside-tmp-dir");

    const removed = await sweepStaleTempStorageStates(appDataHome());

    expect(removed).toBe(2);
    expect(existsSync(tmpDir())).toBe(false);
    expect(existsSync(keepOutside)).toBe(true);
    rmSync(keepOutside, { force: true });
  });

  it("目录不存在（从未写过临时文件）→ 静默 0 不炸", async () => {
    rmSync(tmpDir(), { recursive: true, force: true });

    const removed = await sweepStaleTempStorageStates(appDataHome());

    expect(removed).toBe(0);
  });

  it("半破坏目录（tmp 下有子目录）→ 一并清除", async () => {
    mkdirSync(path.join(tmpDir(), "nested"), { recursive: true });
    writeFileSync(path.join(tmpDir(), "nested", "c.json"), "PLAINTEXT-C");

    const removed = await sweepStaleTempStorageStates(appDataHome());

    expect(removed).toBe(1);
    expect(existsSync(tmpDir())).toBe(false);
  });
});

describe("uitest:exportSpec 入参大小上限（T8 minor，file:saveDataUrl 10MB 先例）", () => {
  it("content 超 10MB → SPEC_EXPORT_TOO_LARGE 拒绝（不触达保存对话框）", async () => {
    dialogMock.showSaveDialog.mockClear();
    const big = "x".repeat(SPEC_EXPORT_MAX_LENGTH + 1);
    await expect(
      handler("uitest:exportSpec")(undefined, UID, "登录冒烟", big),
    ).rejects.toThrow(/SPEC_EXPORT_TOO_LARGE/);
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();
  });

  it("恰好等于上限放行（进保存对话框面；取消返回 null 不写盘）", async () => {
    const ok = "x".repeat(SPEC_EXPORT_MAX_LENGTH);
    const result = await handler("uitest:exportSpec")(
      undefined,
      UID,
      "登录冒烟",
      ok,
    );
    expect(result).toBeNull();
    expect(dialogMock.showSaveDialog).toHaveBeenCalledTimes(1);
  });
});

/** 编辑器第一批 IPC 面（spec R8/R9/R10）：caseUpdate 扩 credentialId
 *  （R9——值校验防悬空，null=解绑）与 expectedUpdatedAt（R8 本地乐观锁，
 *  仅人工编辑写径携带）；caseCreate stepsJson 可选缺省 "[]"（R10 空壳
 *  用例）。乐观锁未命中 mock 序列经 P-2 裁定：真实现 where 含 updatedAt
 *  等值条件不匹配时返 null（mock 层不走 where 过滤）→ 实现进入存在性
 *  复查分支 → 第二次 findFirst 命中 → stale。 */
describe("caseUpdate 扩展（编辑器第一批 spec R8/R9）", () => {
  beforeEach(() => {
    prismaStub.testCase.findFirst.mockReset();
    prismaStub.testCase.update.mockReset();
    prismaStub.credentialRecord.findFirst.mockReset();
  });

  it("credentialId patch：透传 repo（null=解绑）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      stepsJson: "[]",
      centralId: null,
    });
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "x",
      sealedBlob: "enc:v1:S",
    });
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ credentialId: 9 }),
    );

    await handler("uitest:caseUpdate")(undefined, UID, 5, { credentialId: 9 });

    expect(prismaStub.testCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({ credentialId: 9 }),
      }),
    );
  });

  it("credentialId 指向不存在/他人凭据 → 拒绝且不落库", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      stepsJson: "[]",
      centralId: null,
    });
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);

    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, { credentialId: 42 }),
    ).rejects.toThrow("凭据不存在或无权访问");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("credentialId 非整数非 null → IPC 层防御拒绝（未知值不透传 repo）", async () => {
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, { credentialId: "9" }),
    ).rejects.toThrow("credentialId 必须为整数或 null");
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  // —— loginStateCapture（清欠批 2026-12-28：录制登录态铸/刷凭据）——

  const capSealed = "enc:v1:CAPTURED";

  it("loginStateCapture mint：铸新凭据并绑定（credentialId 覆盖为新 id、storageStateRelPath 清 null）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 7 }),
    );
    // updateCase 对 clean.credentialId=12 的防悬空校验（本人 credentialRecord 行存在）
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 12 });
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 12 });
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ credentialId: 12 }),
    );

    await handler("uitest:caseUpdate")(undefined, UID, 5, {
      credentialId: 7,
      loginStateCapture: {
        sealed: capSealed,
        mode: "mint",
        name: "  新凭据  ",
      },
    });

    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: { userId: UID, name: "新凭据", sealedBlob: capSealed },
      select: { id: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({
          credentialId: 12,
          storageStateRelPath: null,
        }),
      }),
    );
  });

  it("loginStateCapture refresh：updateCase 成功后刷既有凭据 blob（clean 不带 credentialId）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 9 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "x",
      sealedBlob: "enc:v1:S",
    });
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ credentialId: 9 }),
    );

    await handler("uitest:caseUpdate")(undefined, UID, 5, {
      loginStateCapture: { sealed: capSealed, mode: "refresh" },
    });

    expect(prismaStub.credentialRecord.create).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { sealedBlob: capSealed },
    });
    // refresh 不动用例行的凭据绑定：update 的 data 不带 credentialId
    expect(prismaStub.testCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ credentialId: expect.anything() }),
      }),
    );
  });

  it("loginStateCapture refresh 但用例未绑定凭据 → 抛（凭据不刷、保存已落库）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: null }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ credentialId: null }),
    );

    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        loginStateCapture: { sealed: capSealed, mode: "refresh" },
      }),
    ).rejects.toThrow("未绑定凭据");
    expect(prismaStub.credentialRecord.update).not.toHaveBeenCalled();
  });

  it("loginStateCapture 坏参数 → IPC 层拒绝（不触 repo）：sealed 非串、mode 非法、mint 缺 name", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: null }),
    );
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        loginStateCapture: { sealed: "", mode: "mint", name: "x" },
      }),
    ).rejects.toThrow("sealed 必须为非空字符串");
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        loginStateCapture: { sealed: capSealed, mode: "bogus" },
      }),
    ).rejects.toThrow("mode 必须为 mint | refresh");
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        loginStateCapture: { sealed: capSealed, mode: "mint" },
      }),
    ).rejects.toThrow("name 必须为非空字符串");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.create).not.toHaveBeenCalled();
  });

  it("expectedUpdatedAt 命中 → 正常更新；未命中 → UITEST_CASE_STALE 前缀拒绝", async () => {
    const savedAt = new Date("2026-12-06T00:00:00.000Z");
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    // 命中：findFirst（updateCase 乐观锁查询）匹配到行
    prismaStub.testCase.findFirst.mockResolvedValueOnce({
      id: 5,
      stepsJson: "[]",
      centralId: null,
      updatedAt: savedAt,
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());

    await handler("uitest:caseUpdate")(undefined, UID, 5, {
      name: "新名",
      expectedUpdatedAt: savedAt.toISOString(),
    });
    expect(prismaStub.testCase.update).toHaveBeenCalled();

    // 未命中（P-2 裁定 mock 序列）：乐观锁查询 where 含 updatedAt 等值
    // 条件，真实现不匹配返 null → 实现复查存在性（第二次 findFirst）命中
    // → stale
    prismaStub.testCase.findFirst.mockResolvedValueOnce(null);
    prismaStub.testCase.findFirst.mockResolvedValueOnce({ id: 5 });
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        name: "又改",
        expectedUpdatedAt: savedAt.toISOString(),
      }),
    ).rejects.toThrow("UITEST_CASE_STALE");
  });

  it("expectedUpdatedAt 非字符串 → IPC 层防御拒绝（不触 repo）", async () => {
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        name: "x",
        expectedUpdatedAt: 123,
      }),
    ).rejects.toThrow("expectedUpdatedAt 必须为 ISO 字符串");
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
  });

  // DR 批3 Task 5（DR45）：configJson 进 patch——字符串或 null（null=清配置
  // 回全缺省）；字符串先过 core 的 parseCaseConfig，不合法原样报错（坏配置
  // 落库后要到重放时才炸）；类型不对在触仓储之前拒。patch 里没给 configJson
  // 的既有用例（上面几条）钉的是「不落键」
  it("configJson 合法 → 透传 repo（data 含那个字符串）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      stepsJson: "[]",
      centralId: null,
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    const configJson = JSON.stringify({
      vars: { u: "alice" },
      stepScreenshots: true,
    });

    await handler("uitest:caseUpdate")(undefined, UID, 5, { configJson });

    expect(prismaStub.testCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({ configJson }),
      }),
    );
  });

  it('configJson 是 {"retryCount":9}（取值超上限）→ 抛「configJson 校验失败：…」，不触仓储', async () => {
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        configJson: '{"retryCount":9}',
      }),
    ).rejects.toThrow("configJson 校验失败：");
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("configJson 不是合法 JSON → 抛「configJson 解析失败：…」，不触仓储", async () => {
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        configJson: '{"vars":',
      }),
    ).rejects.toThrow("configJson 解析失败：");
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("configJson: null → data 里 configJson: null（清配置回全缺省）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      stepsJson: "[]",
      centralId: null,
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());

    await handler("uitest:caseUpdate")(undefined, UID, 5, { configJson: null });

    expect(prismaStub.testCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({ configJson: null }),
      }),
    );
  });

  // 标题的 %s 取第一列的标签而不是值本身：%j 碰上数组实参会按 printf
  // 参数表展开，%s 碰上对象只给 [object Object]
  it.each([
    ["数字", 5],
    ["对象", {}],
    ["布尔", true],
    ["数组", []],
  ])(
    "configJson 是%s → 抛「configJson 必须为字符串或 null」，不触仓储",
    async (_label, configJson) => {
      await expect(
        handler("uitest:caseUpdate")(undefined, UID, 5, { configJson }),
      ).rejects.toThrow("configJson 必须为字符串或 null");
      expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
      expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    },
  );

  it('caseCreate stepsJson 缺省 → 落库 "[]"（空壳用例 R10）', async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await handler("uitest:caseCreate")(undefined, UID, {
      workspaceId: 1,
      name: "空壳",
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ stepsJson: "[]" }),
      }),
    );
  });
});

/** 录制 IPC 四通道两事件流（第二批 Task 4，spec R20/R21）：RecorderHost
 *  单例装配（launch 闭包 headless 透传链——mock chromium 层断言；注入
 *  resolveBinaryForHost 同一引用）与三回调→事件广播接线（recordStep/
 *  recordStatus/pickResult 复用 sendScreencastFrame 面，载荷逐字）；recordStart
 *  凭据登录态解析复用单份 resolveStorageState（credentialId 行形状
 *  {credentialId, storageStateRelPath:null}——解封失败拒录：透传 throw 不
 *  start、IPC 不合成 failed 广播；tmp 清扫挂会话终结/替换）；recordStop
 *  通道自身不广播（stopped 由 host onStatus 回调承担）；pickStart 枚举
 *  校验与无会话 throw 透传；record 通道 FIFO 串行链（stop 撞在途 start
 *  排队执行——「停丢」窄窗收口）。 */
describe("录制 IPC 四通道与事件流（第二批 Task 4，spec R20/R21）", () => {
  /** 走一拍宏任务：runRecordOp 链与 handler 内 await 面收敛 */
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  function deps(): RecorderDepsShape {
    if (!recorderMock.deps.current) throw new Error("RecorderHost 未构造");
    return recorderMock.deps.current;
  }

  it("recorderHost 单例装配：launch 闭包 headless 透传链（executablePath/channel 二选一 + opts.headless）、resolveBinaryForHost 同引用、单例恒等", async () => {
    const first = recorderHost();
    expect(recorderHost()).toBe(first);
    expect(recorderMock.RecorderHost).toHaveBeenCalledTimes(1);
    const d = deps();
    expect(d.resolveBinary).toBe(resolveBinaryForHost);
    await d.launch({ headless: false, executablePath: "/tmp/chromium" });
    expect(chromiumLaunchMock).toHaveBeenLastCalledWith({
      executablePath: "/tmp/chromium",
      headless: false,
    });
    await d.launch({ headless: false, channel: "msedge" });
    expect(chromiumLaunchMock).toHaveBeenLastCalledWith({
      channel: "msedge",
      headless: false,
    });
    await d.launch({ headless: false });
    expect(chromiumLaunchMock).toHaveBeenLastCalledWith({ headless: false });
  });

  it("recordStart 无凭据：先幂等 stop 再 start（restart 语义），start 恰收 startUrl 无 storageStatePath", async () => {
    await handler("uitest:recordStart")(undefined, UID, {
      startUrl: "https://example.test",
    });
    expect(recorderMock.instance.stop).toHaveBeenCalledTimes(1);
    expect(recorderMock.instance.start).toHaveBeenCalledTimes(1);
    expect(recorderMock.instance.start).toHaveBeenCalledWith({
      startUrl: "https://example.test",
      locale: "en-US",
    });
    expect(recorderMock.instance.stop.mock.invocationCallOrder[0]).toBeLessThan(
      recorderMock.instance.start.mock.invocationCallOrder[0],
    );
  });

  it("recordStart credentialId 命中：解封→tmp 文件喂 host.start→会话终结（onStatus stopped）回收删除→touch", async () => {
    const stateJson = JSON.stringify({
      cookies: [{ name: "sid", value: "abc" }],
      origins: [],
    });
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(stateJson);
    await handler("uitest:recordStart")(undefined, UID, {
      startUrl: "https://example.test",
      credentialId: 66,
    });
    const opts = recorderMock.instance.start.mock.calls[0][0];
    expect(opts.startUrl).toBe("https://example.test");
    expect(opts.storageStatePath).toBeDefined();
    const used = opts.storageStatePath as string;
    expect(used.startsWith(path.join(appDataHome(), "uitest", "tmp"))).toBe(
      true,
    );
    expect(used.endsWith(".json")).toBe(true);
    expect(readFileSync(used, "utf8")).toBe(stateJson);
    expect(secretFieldMock.openSecret).toHaveBeenCalledWith(
      CREDENTIAL_FIELD,
      "enc:v1:SEALED",
    );
    // 会话终结（host onStatus 回调）→ IPC 层 currentStorage 清扫
    deps().onStatus("stopped");
    await vi.waitFor(() => expect(existsSync(used)).toBe(false));
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      expect.any(Date),
      66,
      UID,
    );
  });

  it("recordStart 替换会话：新 start 前先回收旧 storage（裁定 2）——stop→cleanup→新 start 顺序", async () => {
    const stateA = JSON.stringify({
      cookies: [{ name: "a", value: "1" }],
      origins: [],
    });
    const stateB = JSON.stringify({
      cookies: [{ name: "b", value: "2" }],
      origins: [],
    });
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret
      .mockResolvedValueOnce(stateA)
      .mockResolvedValueOnce(stateB);
    await handler("uitest:recordStart")(undefined, UID, { credentialId: 66 });
    const fileA = recorderMock.instance.start.mock.calls[0][0]
      .storageStatePath as string;
    expect(existsSync(fileA)).toBe(true);
    await handler("uitest:recordStart")(undefined, UID, { credentialId: 66 });
    const fileB = recorderMock.instance.start.mock.calls[1][0]
      .storageStatePath as string;
    expect(fileB).not.toBe(fileA);
    // 旧 storage 已在第二次 start 前回收（替换会话不泄漏 tmp 明文）
    expect(existsSync(fileA)).toBe(false);
    expect(existsSync(fileB)).toBe(true);
    expect(recorderMock.instance.stop.mock.invocationCallOrder[1]).toBeLessThan(
      recorderMock.instance.start.mock.invocationCallOrder[1],
    );
    // 收尾：终结第二会话清 fileB（不污染后续测试的模块级 currentStorage）
    deps().onStatus("stopped");
    await vi.waitFor(() => expect(existsSync(fileB)).toBe(false));
  });

  it("recordStart credentialId 解封失败拒录：透传 throw、不 start、不广播 failed（IPC 不合成）", async () => {
    const sends = captureBroadcast();
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(null);
    await expect(
      handler("uitest:recordStart")(undefined, UID, { credentialId: 66 }),
    ).rejects.toThrow("凭据不可用");
    expect(recorderMock.instance.start).not.toHaveBeenCalled();
    expect(sends).toEqual([]);
  });

  it("recordStart credentialId 指向缺失凭据 → 同款拒录（凭据不可用）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:recordStart")(undefined, UID, { credentialId: 77 }),
    ).rejects.toThrow("凭据不可用");
    expect(recorderMock.instance.start).not.toHaveBeenCalled();
  });

  it("recordStart host.start 失败：host 已广播 failed 后 rethrow——IPC 不重复广播（catch 只透传渲染层）", async () => {
    const sends = captureBroadcast();
    recorderMock.instance.start.mockImplementationOnce(async () => {
      deps().onStatus("failed", "启动失败");
      throw new Error("启动失败");
    });
    await expect(
      handler("uitest:recordStart")(undefined, UID, {}),
    ).rejects.toThrow("启动失败");
    expect(sends).toEqual([
      {
        channel: "uitest:recordStatus",
        payload: { status: "failed", error: "启动失败" },
      },
    ]);
  });

  it("recordStop：host.stop 承担（通道自身不广播 stopped——host 回调才广播）", async () => {
    const sends = captureBroadcast();
    await handler("uitest:recordStop")(undefined, UID);
    expect(recorderMock.instance.stop).toHaveBeenCalledTimes(1);
    expect(sends).toEqual([]);
    deps().onStatus("stopped");
    expect(sends).toEqual([
      { channel: "uitest:recordStatus", payload: { status: "stopped" } },
    ]);
  });

  it("recordStop 出参（清欠批 2026-12-28）：host 导出的登录态经密封回出——写侧密封走单点 CREDENTIAL_FIELD", async () => {
    const stateJson = JSON.stringify({
      cookies: [{ name: "sid", value: "x" }],
      origins: [],
    });
    recorderMock.instance.stop.mockResolvedValueOnce(stateJson);
    secretFieldMock.sealSecret.mockClear();
    // 密封桩恒等——出参即原文 JSON
    await expect(handler("uitest:recordStop")(undefined, UID)).resolves.toBe(
      stateJson,
    );
    expect(secretFieldMock.sealSecret).toHaveBeenCalledWith(
      CREDENTIAL_FIELD,
      stateJson,
    );
  });

  it("recordStop 出参：host 回 null（无会话 / 空登录态 / 导出失败）→ 出参 null，不触密封", async () => {
    recorderMock.instance.stop.mockResolvedValueOnce(null);
    secretFieldMock.sealSecret.mockClear();
    await expect(
      handler("uitest:recordStop")(undefined, UID),
    ).resolves.toBeNull();
    expect(secretFieldMock.sealSecret).not.toHaveBeenCalled();
  });

  it("recordStop 出参：密封返回 null（不可达态）→ 出参 null 只 warn，不让停录失败", async () => {
    recorderMock.instance.stop.mockResolvedValueOnce(
      JSON.stringify({ cookies: [{ name: "sid" }], origins: [] }),
    );
    secretFieldMock.sealSecret.mockResolvedValueOnce(null);
    await expect(
      handler("uitest:recordStop")(undefined, UID),
    ).resolves.toBeNull();
    expect(logMock.warn).toHaveBeenCalled();
  });

  it("三事件广播接线：onStep/onStatus（含 error 分支与省略分支）/onPickResult → recordStep/recordStatus/pickResult 载荷逐字", () => {
    const sends = captureBroadcast();
    const d = deps();
    const step = { kind: "goto", url: "https://example.test" };
    const result = {
      kind: "assertText",
      chain: [{ by: "role", role: "button", name: "Submit" }],
    };
    d.onStep(step);
    d.onStatus("started");
    d.onStatus("failed", "boom");
    d.onPickResult(result);
    expect(sends).toEqual([
      { channel: "uitest:recordStep", payload: { step } },
      { channel: "uitest:recordStatus", payload: { status: "started" } },
      {
        channel: "uitest:recordStatus",
        payload: { status: "failed", error: "boom" },
      },
      { channel: "uitest:pickResult", payload: { result } },
    ]);
  });

  it("pickStart 枚举校验：非四值拒绝（不触 host）；合法值透传 startPick", async () => {
    await expect(
      handler("uitest:pickStart")(undefined, UID, "bogus"),
    ).rejects.toThrow("kind");
    expect(recorderMock.instance.startPick).not.toHaveBeenCalled();
    await handler("uitest:pickStart")(undefined, UID, "assertText");
    expect(recorderMock.instance.startPick).toHaveBeenCalledWith("assertText");
  });

  it("pickStart 无会话：host throw 原样透传", async () => {
    recorderMock.instance.startPick.mockRejectedValueOnce(
      new Error("录制会话未启动，无法开始拾取"),
    );
    await expect(
      handler("uitest:pickStart")(undefined, UID, "locator"),
    ).rejects.toThrow("录制会话未启动");
  });

  it("pickCancel：透传 host.cancelPick", async () => {
    await handler("uitest:pickCancel")(undefined, UID);
    expect(recorderMock.instance.cancelPick).toHaveBeenCalledTimes(1);
  });

  it("串行化链：start 在途时 recordStop 排队执行（「停丢」窄窗收口——两操作顺序断言）", async () => {
    let release!: () => void;
    recorderMock.instance.start.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const startOp = handler("uitest:recordStart")(undefined, UID, {});
    await flush();
    expect(recorderMock.instance.start).toHaveBeenCalledTimes(1);
    // recordStart 内部前置 stop 已发生；recordStop 通道的 stop 尚未执行
    const preStopCount = recorderMock.instance.stop.mock.calls.length;
    const stopOp = handler("uitest:recordStop")(undefined, UID);
    await flush();
    expect(recorderMock.instance.stop).toHaveBeenCalledTimes(preStopCount);
    release();
    await Promise.all([startOp, stopOp]);
    expect(recorderMock.instance.stop).toHaveBeenCalledTimes(preStopCount + 1);
    expect(
      recorderMock.instance.start.mock.invocationCallOrder[0],
    ).toBeLessThan(
      recorderMock.instance.stop.mock.invocationCallOrder[preStopCount],
    );
  });

  it("参数校验：credentialId 非整数拒绝、startUrl 非字符串拒绝（不触凭据查询与 host）", async () => {
    await expect(
      handler("uitest:recordStart")(undefined, UID, { credentialId: "9" }),
    ).rejects.toThrow("credentialId 必须为整数");
    await expect(
      handler("uitest:recordStart")(undefined, UID, { startUrl: 123 }),
    ).rejects.toThrow("startUrl 必须为字符串");
    expect(prismaStub.credentialRecord.findFirst).not.toHaveBeenCalled();
    expect(recorderMock.instance.start).not.toHaveBeenCalled();
  });

  // —— recordStart caseId 面（第三批 spec §3-5）——————————————————————

  it("recordStart caseId：整数透传 host.start（编辑面录制绑定本例）", async () => {
    await handler("uitest:recordStart")(undefined, UID, {
      startUrl: "https://example.test",
      caseId: 12,
    });
    expect(recorderMock.instance.start).toHaveBeenCalledWith({
      startUrl: "https://example.test",
      caseId: 12,
      locale: "en-US",
    });
  });

  it("recordStart caseId 非整数拒绝（不触凭据查询与 host）；缺省不带键", async () => {
    await expect(
      handler("uitest:recordStart")(undefined, UID, { caseId: "12" }),
    ).rejects.toThrow("caseId 必须为整数");
    expect(prismaStub.credentialRecord.findFirst).not.toHaveBeenCalled();
    expect(recorderMock.instance.start).not.toHaveBeenCalled();

    await handler("uitest:recordStart")(undefined, UID, {});
    expect(recorderMock.instance.start).toHaveBeenLastCalledWith({
      locale: "en-US",
    });
    const opts = recorderMock.instance.start.mock.calls.at(-1)?.[0];
    expect(opts).not.toHaveProperty("caseId");
  });

  it("recordStep/recordStatus 广播附带会话 caseId（host 会话记忆「有则带」；空白/已终结会话不带键）", () => {
    const sends = captureBroadcast();
    const d = deps();
    const step = { kind: "goto", url: "https://example.test" } as const;

    // 空白拾取会话（currentCaseId undefined）：载荷不带 caseId 键
    d.onStep(step);
    d.onStatus("started");
    expect(sends).toEqual([
      { channel: "uitest:recordStep", payload: { step } },
      { channel: "uitest:recordStatus", payload: { status: "started" } },
    ]);

    // 编辑面录制会话（currentCaseId 12）：step 与 status 两路附带
    recorderMock.instance.currentCaseId.mockReturnValue(12);
    sends.length = 0;
    d.onStep(step);
    d.onStatus("started");
    d.onStatus("failed", "boom");
    expect(sends).toEqual([
      { channel: "uitest:recordStep", payload: { step, caseId: 12 } },
      {
        channel: "uitest:recordStatus",
        payload: { status: "started", caseId: 12 },
      },
      {
        channel: "uitest:recordStatus",
        payload: { status: "failed", error: "boom", caseId: 12 },
      },
    ]);
    recorderMock.instance.currentCaseId.mockReturnValue(undefined);
  });
});

/** locale 装配（locale 功能批）：uitest.locale option 行由装配层在每次开
 *  context 前现读现解析（auto/非法 → app.getLocale()；具体值直通）——
 *  option 改动无需重启 host 单例。replayCase（openEphemeral）与
 *  recordStart（host.start）两装配面同源；uitest_open/save_case 的工具面
 *  接线在 uitest-tools.test（resolveLocale deps 注入断言），installUitestTools
 *  处一行 deps 传递由 typecheck 把关。置尾：recordStart 用例先构造
 *  recorderSingleton，不抢「单例装配」用例的首次构造断言。 */
describe("locale 装配（locale 功能批：uitest.locale option 行现读现传）", () => {
  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现——本 describe 内覆写前先还原缺省
    prismaStub.option.findMany.mockResolvedValue([]);
    appGetLocaleMock.mockReturnValue("en-US");
  });

  it("option 行具体值 → replayCase openEphemeral 收该 locale（新会话现读，改 option 即生效）", async () => {
    stubHappyPath();
    prismaStub.option.findMany.mockResolvedValue([
      { name: "uitest.locale", value: "zh-CN" },
    ]);

    await replayCase(UID, 5);

    expect(prismaStub.option.findMany).toHaveBeenCalledWith({
      where: { type: "app", name: { in: ["uitest.locale"] } },
      select: { name: true, value: true },
    });
    expect(hostMock.openEphemeral).toHaveBeenCalledWith({ locale: "zh-CN" });
  });

  it("option 行 auto / 无行 → 跟随 app.getLocale()（auto 路径）", async () => {
    stubHappyPath();
    prismaStub.option.findMany.mockResolvedValue([
      { name: "uitest.locale", value: "auto" },
    ]);
    appGetLocaleMock.mockReturnValue("ja-JP");

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({ locale: "ja-JP" });
  });

  it("option 行非法值 → 回落 appLocale（库内垃圾不透传 newContext）", async () => {
    stubHappyPath();
    prismaStub.option.findMany.mockResolvedValue([
      { name: "uitest.locale", value: "not a locale!" },
    ]);

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({ locale: "en-US" });
  });

  it("recordStart → host.start 收现读 locale（录制与重放同源）", async () => {
    prismaStub.option.findMany.mockResolvedValue([
      { name: "uitest.locale", value: "zh-CN" },
    ]);

    await handler("uitest:recordStart")(undefined, UID, {});

    expect(recorderMock.instance.start).toHaveBeenCalledWith({
      locale: "zh-CN",
    });
  });
});

/** 参数化多 run 桩（工程版批 1 Task 11 起、批 2 Task 5 复用）：按 runs
 *  顺序逐 run 配置（id + goto 是否拒绝 + openEphemeral close 钩子——批 2
 *  EN8 HAR 落盘模拟面）——datasets/retry 展开的多 run 断言面
 *  （createRun/openEphemeral 逐次 mockResolvedValueOnce）。mockReset 先清
 *  Once 队列：校验拒绝类用例排队后不消费，残留 Onces 会窜位吞掉后续用例的
 *  首个 run（clearAllMocks 只清 calls 不清实现/队列——stubHappyPath 注释
 *  同款坑）；清后再挂健康缺省（多消费的 run 回落新 fake page 不悬挂） */
function stubRuns(
  caseRow: Record<string, unknown>,
  runs: Array<{
    id: number;
    gotoRejects?: boolean;
    /** openEphemeral 返回的 close 注入（真 Playwright 语义模拟：context
     *  close 时写 HAR 等）；缺省空实现 */
    close?: () => Promise<void>;
  }>,
) {
  prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow(caseRow));
  prismaStub.testRun.create.mockReset().mockResolvedValue({ id: 99 });
  prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
  prismaStub.testStepResult.create.mockResolvedValue(undefined);
  hostMock.openEphemeral.mockReset().mockImplementation(async () => ({
    page: makeFakePage(),
    close: vi.fn(async () => {}),
  }));
  const pages = runs.map((r) => {
    const page = makeFakePage();
    if (r.gotoRejects) {
      page.goto.mockRejectedValue(new Error("net error"));
    }
    return page;
  });
  runs.forEach((r, i) => {
    prismaStub.testRun.create.mockResolvedValueOnce({ id: r.id });
    hostMock.openEphemeral.mockImplementationOnce(async () => ({
      page: pages[i],
      close: vi.fn(async () => {
        await r.close?.();
      }),
    }));
  });
  return { pages };
}

/** 工程版批 1 Task 11（EN2/EN5/EN6 宿主接线）：replayCase varsOverride
 *  入参、configJson datasets 展开（每行一 run，聚合不合并）、retryCount
 *  宿主层重试（仅 failed 重试 / error 不重试 / 上限 2）、stopOnFailure 透传、
 *  viewport/timezone 注入。驱动面全 mock（真实 runTestSteps 经 fake page：
 *  vars 走 ${} 插值断言 goto 实参；failed 用 goto reject 或缺变量插值失败；
 *  error 用 expect:screenshot 步 + fake page 无截图设施——视觉步截图失败
 *  判步 error）。 */
describe("replayCase 工程版参数化（Task 11：EN2 vars/EN5 datasets·retry/EN6 viewport）", () => {
  // clearAllMocks 只清 calls 不清实现——本 describe 涉及 option 行覆写，
  // 每用例先还原缺省空行（auto → appLocale），防跨用例残留
  beforeEach(() => {
    prismaStub.option.findMany.mockResolvedValue([]);
  });

  it("vars 三层合并后层胜：静态 vars < dataset 行 < varsOverride（goto 收插值实参）", async () => {
    const { pages } = stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/${a}-${b}-${c}"}]',
        configJson: JSON.stringify({
          vars: { a: "static", b: "static", c: "static" },
          datasets: [{ b: "row" }],
        }),
      },
      [{ id: 9 }],
    );

    const summary = await replayCase(UID, 5, {
      varsOverride: { c: "override" },
    });

    expect(summary.status).toBe("passed");
    expect(pages[0].goto.mock.calls[0][0]).toBe(
      "http://example.com/static-row-override",
    );
  });

  it("varsOverride 单独生效（无 configJson）：直调与通道面同语义", async () => {
    const { pages } = stubRuns(
      { stepsJson: '[{"kind":"goto","url":"/${env}"}]' },
      [{ id: 9 }],
    );

    await replayCase(UID, 5, { varsOverride: { env: "staging" } });

    expect(pages[0].goto.mock.calls[0][0]).toBe("http://example.com/staging");
  });

  it("datasets 展开：每行一 run（三次 createRun/openEphemeral/close），全过摘要取首个", async () => {
    const { pages } = stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/${u}"}]',
        configJson: JSON.stringify({
          datasets: [{ u: "alice" }, { u: "bob" }, { u: "carol" }],
        }),
      },
      [{ id: 9 }, { id: 10 }, { id: 11 }],
    );

    const summary = await replayCase(UID, 5);

    expect(summary).toEqual({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    expect(prismaStub.testRun.create).toHaveBeenCalledTimes(3);
    expect(hostMock.openEphemeral).toHaveBeenCalledTimes(3);
    // 每行各自收口 context（close 各一次——pages[i] 的 close 在 openEphemeral
    // 闭包里，间接以 createRun 次数与 goto 实参证逐 run 独立执行）
    expect(pages[0].goto.mock.calls[0][0]).toBe("http://example.com/alice");
    expect(pages[1].goto.mock.calls[0][0]).toBe("http://example.com/bob");
    expect(pages[2].goto.mock.calls[0][0]).toBe("http://example.com/carol");
  });

  it("datasets 含失败行：摘要取首个失败 run（后续行照跑不中断）", async () => {
    stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/${u}"}]',
        configJson: JSON.stringify({
          datasets: [{ u: "alice" }, { v: "缺-u-插值失败" }, { u: "carol" }],
        }),
      },
      [{ id: 9 }, { id: 10 }, { id: 11 }],
    );

    const summary = await replayCase(UID, 5);

    // 行 2 缺变量 u → 插值失败判 failed；行 3 仍执行（createRun ×3）
    expect(summary.id).toBe(10);
    expect(summary.status).toBe("failed");
    expect(summary.failedSteps).toBe(1);
    expect(prismaStub.testRun.create).toHaveBeenCalledTimes(3);
  });

  it("retryCount：failed 重试成功覆盖首跑（摘要=重试成功的 run）", async () => {
    stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/"}]',
        configJson: JSON.stringify({ retryCount: 2 }),
      },
      [{ id: 9, gotoRejects: true }, { id: 10 }],
    );

    const summary = await replayCase(UID, 5);

    expect(summary).toEqual({
      id: 10,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    expect(prismaStub.testRun.create).toHaveBeenCalledTimes(2);
  });

  it("retryCount 耗尽：全 failed 摘要取首跑 run，三次尝试各自收口", async () => {
    stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/"}]',
        configJson: JSON.stringify({ retryCount: 2 }),
      },
      [
        { id: 9, gotoRejects: true },
        { id: 10, gotoRejects: true },
        { id: 11, gotoRejects: true },
      ],
    );

    const summary = await replayCase(UID, 5);

    expect(summary.id).toBe(9);
    expect(summary.status).toBe("failed");
    expect(prismaStub.testRun.create).toHaveBeenCalledTimes(3);
    // 每个 attempt 的 run 行都 finishRun 收口（无悬挂 running）
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(3);
  });

  // DR 批1 Task 2（DR60）：失败归类与数据集/重试序号随 run 行落列——
  // failureCategory 由 replayCase 算好传给 finishRun；datasetIndex /
  // attempt 在 createRun 时写入
  it("失败归类落库：失败步 detail 含超时文案 → finishRun 收到 failureCategory: timeout", async () => {
    const { pages } = stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [
      { id: 9, gotoRejects: true },
    ]);
    pages[0]!.goto.mockRejectedValue(new Error("Timeout 30000ms exceeded"));
    await replayCase(UID, 5);
    expect(
      prismaStub.testRun.update.mock.calls[0]![0].data.failureCategory,
    ).toBe("timeout");
  });

  it("datasetIndex / attempt 落列：两组数据集、第二组首跑失败重试通过 → 三条运行依次 1/1、2/1、2/2", async () => {
    stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/${u}"}]',
        configJson: JSON.stringify({
          datasets: [{ u: "alice" }, { u: "bob" }],
          retryCount: 1,
        }),
      },
      [{ id: 9 }, { id: 10, gotoRejects: true }, { id: 11 }],
    );
    await replayCase(UID, 5);
    expect(prismaStub.testRun.create.mock.calls.map((c) => c[0].data)).toEqual([
      expect.objectContaining({ datasetIndex: 1, attempt: 1 }),
      expect.objectContaining({ datasetIndex: 2, attempt: 1 }),
      expect.objectContaining({ datasetIndex: 2, attempt: 2 }),
    ]);
  });

  it("没有数据集：datasetIndex 不落键，attempt 恒为 1", async () => {
    stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [{ id: 9 }]);
    await replayCase(UID, 5);
    const data = prismaStub.testRun.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ attempt: 1 });
    expect(data).not.toHaveProperty("datasetIndex");
  });

  it("error 状态不重试（视觉设施故障=error：单次尝试即收口）", async () => {
    stubRuns(
      {
        stepsJson:
          '[{"kind":"goto","url":"/"},{"kind":"expect","matcher":"screenshot","args":{}}]',
        configJson: JSON.stringify({ retryCount: 2 }),
      },
      [{ id: 9 }],
    );

    const summary = await replayCase(UID, 5);

    // fake page 无 screenshot 方法 → 视觉步截图失败判步 error → run error
    expect(summary.status).toBe("error");
    expect(summary.error).toContain("视觉步截图失败");
    expect(prismaStub.testRun.create).toHaveBeenCalledTimes(1);
  });

  it("重试轮次留痕：failed 首跑后重试遇 error → 摘要 error 前缀 [retry 第2次]", async () => {
    stubRuns(
      {
        stepsJson:
          '[{"kind":"goto","url":"/"},{"kind":"expect","matcher":"screenshot","args":{}}]',
        configJson: JSON.stringify({ retryCount: 2 }),
      },
      [{ id: 9, gotoRejects: true }, { id: 10 }],
    );

    const summary = await replayCase(UID, 5);

    expect(summary.id).toBe(10);
    expect(summary.status).toBe("error");
    expect(summary.error).toMatch(/^\[retry 第2次\]/);
  });

  it("stopOnFailure:false 透传：插值失败步后续照跑收集（passedSteps 1）", async () => {
    stubRuns(
      {
        stepsJson:
          '[{"kind":"goto","url":"/${missing}"},{"kind":"goto","url":"/ok"}]',
        configJson: JSON.stringify({ stopOnFailure: false }),
      },
      [{ id: 9 }],
    );

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("failed");
    expect(summary.passedSteps).toBe(1);
    expect(summary.failedSteps).toBe(1);
  });

  it("stopOnFailure 缺省 true：失败即停（后续步 skipped，passedSteps 0）", async () => {
    stubRuns(
      {
        stepsJson:
          '[{"kind":"goto","url":"/${missing}"},{"kind":"goto","url":"/ok"}]',
      },
      [{ id: 9 }],
    );

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("failed");
    expect(summary.passedSteps).toBe(0);
    expect(summary.failedSteps).toBe(1);
  });

  it("configJson viewport/timezone → openEphemeral 注入；locale 优先 configJson（option 行仅兜底）", async () => {
    stubRuns(
      {
        configJson: JSON.stringify({
          viewport: { width: 390, height: 844 },
          timezone: "Asia/Tokyo",
          locale: "ja-JP",
        }),
      },
      [{ id: 9 }],
    );
    prismaStub.option.findMany.mockResolvedValue([
      { name: "uitest.locale", value: "zh-CN" },
    ]);

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({
      locale: "ja-JP",
      viewport: { width: 390, height: 844 },
      timezone: "Asia/Tokyo",
    });
  });

  it("无 configJson → openEphemeral 不带 viewport/timezone 键（既有行为保持）", async () => {
    stubRuns({}, [{ id: 9 }]);

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({ locale: "en-US" });
  });

  it("configJson 非法 → 受控报错且不建 run（与步骤快照解析失败同口径）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ configJson: "{not-json" }),
    );

    await expect(replayCase(UID, 5)).rejects.toThrow("用例配置解析失败");
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
  });

  it("configJson 结构非法（retryCount 越界）→ 同款受控报错", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ configJson: JSON.stringify({ retryCount: 5 }) }),
    );

    await expect(replayCase(UID, 5)).rejects.toThrow("用例配置解析失败");
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
  });

  it("runCase 通道 varsOverride：合法字符串键值对象转发（goto 收插值实参）", async () => {
    const { pages } = stubRuns(
      { stepsJson: '[{"kind":"goto","url":"/${env}"}]' },
      [{ id: 9 }],
    );

    await handler("uitest:runCase")(undefined, UID, 5, false, {
      env: "staging",
    });

    expect(pages[0].goto.mock.calls[0][0]).toBe("http://example.com/staging");
  });

  it("runCase 通道 varsOverride 非法：非对象/数组/非字符串值一律拒收且不建 run", async () => {
    stubRuns({}, [{ id: 9 }]);

    await expect(
      handler("uitest:runCase")(undefined, UID, 5, false, "bad"),
    ).rejects.toThrow("varsOverride 必须为字符串键值对象");
    await expect(
      handler("uitest:runCase")(undefined, UID, 5, false, [{ env: "x" }]),
    ).rejects.toThrow("varsOverride 必须为字符串键值对象");
    await expect(
      handler("uitest:runCase")(undefined, UID, 5, false, { env: 1 }),
    ).rejects.toThrow("varsOverride.env 必须为字符串");

    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
  });

  it("observe 多 run：screencast 只挂首个 run（后续 run 照发帧不开 CDP 流）", async () => {
    const sends = captureBroadcast();
    const { pages } = stubRuns(
      {
        stepsJson: '[{"kind":"goto","url":"/${u}"}]',
        configJson: JSON.stringify({ datasets: [{ u: "a" }, { u: "b" }] }),
      },
      [{ id: 9 }, { id: 10 }],
    );

    await replayCase(UID, 5, { observe: true });

    expect(pages[0].newCDPSession).toHaveBeenCalledTimes(1);
    expect(pages[1].newCDPSession).not.toHaveBeenCalled();
    // 每个 run：runStarted → stepFinished（一步一条，DR 批3 Task 4）→ runFinished
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
      { channel: "uitest:runStarted", payload: { runId: 10, caseId: 5 } },
      { channel: "uitest:stepFinished", payload: { runId: 10, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 10, caseId: 5, status: "passed" },
      },
    ]);
  });
});

/** EN8 测试件：最小 HAR 内容（withOversized=true 时含 body 超 1MB 条目——
 *  harToNetMocks 跳过锚）。DR 批3 Task 3 起 harName 用例现建的录制文件也
 *  写这一份（回放内容的断言面同款） */
function harFixtureJson(withOversized: boolean): string {
  const entries = [
    {
      request: { method: "GET", url: "https://cdn.example.com/lib.js" },
      response: {
        status: 200,
        headers: [{ name: "content-type", value: "application/javascript" }],
        content: { text: "// har-stub-body" },
      },
    },
    ...(withOversized
      ? [
          {
            request: { method: "GET", url: "https://big.example.com/payload" },
            response: { status: 200, content: { text: "x".repeat(1_000_001) } },
          },
        ]
      : []),
  ];
  return JSON.stringify({ log: { entries } });
}

/** EN8 测试件：最小 HAR 写盘（内容见 harFixtureJson）；落 appDataHome 测试
 *  根下随运行隔离，回文件路径——harReplayPath 入参用 */
function writeHarFixture(withOversized: boolean): string {
  const fixturePath = path.join(appDataHome(), "uitest", "har-fixture.har");
  mkdirSync(path.dirname(fixturePath), { recursive: true });
  writeFileSync(fixturePath, harFixtureJson(withOversized));
  return fixturePath;
}

/** 工程版批 2 Task 5（EN7/EN8 宿主接线）：cfg.netMocks 透传
 *  runTestSteps（断言面=真实 runner → driver.applyNetMocks → fake page
 *  route 的 pattern 实参）、cfg.harReplay → openEphemeral recordHarPath
 *  + 写前 mkdirp、入参 harReplayPath → harToNetMocks 临时并入（不写回
 *  configJson）、HAR 落盘/转换跳过两条 warn 留痕、runCase 通道第 6 位置
 *  参数校验。 */
describe("replayCase 网络执行面（工程版批 2 Task 5：EN7 netMocks/EN8 HAR 录制·回放）", () => {
  beforeEach(() => {
    // 还原缺省空行（Task 11 locale 用例覆写残留——clearAllMocks 不清实现）
    prismaStub.option.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    rmSync(path.join(appDataHome(), "uitest", "har"), {
      recursive: true,
      force: true,
    });
    rmSync(path.join(appDataHome(), "uitest", "har-fixture.har"), {
      force: true,
    });
  });

  it("cfg.netMocks 透传 runTestSteps opts：route 注册锚（glob 转换由 driver 承担）", async () => {
    const { pages } = stubRuns(
      {
        configJson: JSON.stringify({
          netMocks: [
            {
              urlPattern: "https://api.example.com/v1/**",
              respond: { status: 200, body: "ok" },
            },
          ],
        }),
      },
      [{ id: 9 }],
    );

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("passed");
    const route = pages[0].route as Mock;
    expect(route).toHaveBeenCalledTimes(1);
    const pattern = route.mock.calls[0][0] as RegExp;
    expect(pattern).toBeInstanceOf(RegExp);
    expect(pattern.test("https://api.example.com/v1/users")).toBe(true);
    expect(pattern.test("https://api.example.com/v2/users")).toBe(false);
  });

  it("cfg.harReplay → openEphemeral 收 recordHarPath 且目录创建（close 落盘模拟 → 无 warn）", async () => {
    stubRuns({ configJson: JSON.stringify({ harReplay: true }) }, [
      {
        id: 9,
        // 模拟真 Playwright 语义：context close 时写 HAR（目录缺失此写即
        // 炸——顺带锚「写前 mkdirp」）
        close: async () => {
          const o = hostMock.openEphemeral.mock.calls[0][0] as {
            recordHarPath?: string;
          };
          writeFileSync(o.recordHarPath!, "{}");
        },
      },
    ]);

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("passed");
    const opts = hostMock.openEphemeral.mock.calls[0][0] as {
      recordHarPath?: string;
    };
    expect(opts.recordHarPath).toBeDefined();
    expect(path.dirname(opts.recordHarPath!)).toBe(
      path.join(appDataHome(), "uitest", "har", "5"),
    );
    expect(path.basename(opts.recordHarPath!)).toMatch(/^\d+\.har$/);
    expect(existsSync(opts.recordHarPath!)).toBe(true);
    expect(
      logMock.warn.mock.calls.some((c) => String(c[0]).includes("HAR")),
    ).toBe(false);
  });

  it("harReplayPath → harToNetMocks 并入 netMocks（cfg 规则在前）且不写回用例 configJson", async () => {
    const harPath = writeHarFixture(false);
    const { pages } = stubRuns(
      {
        configJson: JSON.stringify({
          netMocks: [
            {
              urlPattern: "https://api.example.com/v1/**",
              respond: { status: 200, body: "ok" },
            },
          ],
        }),
      },
      [{ id: 9 }],
    );

    const summary = await replayCase(UID, 5, { harReplayPath: harPath });

    expect(summary.status).toBe("passed");
    const route = pages[0].route as Mock;
    expect(route).toHaveBeenCalledTimes(2);
    const cfgPattern = route.mock.calls[0][0] as RegExp;
    const harPattern = route.mock.calls[1][0] as RegExp;
    expect(cfgPattern.test("https://api.example.com/v1/users")).toBe(true);
    expect(harPattern.test("https://cdn.example.com/lib.js")).toBe(true);
    // 临时注入不落库（configJson 不写回——finishRun 不再 update 用例行，
    // 最近结果三字段经原生 SQL 写入，DR59；语句只写这三列）
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(
        "UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ?",
      ),
      expect.any(Date),
      9,
      "passed",
      9,
      9,
    );
    const lastRunSql = String(prismaStub.$executeRawUnsafe.mock.calls[0]![0]);
    expect(lastRunSql).not.toContain("configJson");
    expect(lastRunSql).not.toContain("updatedAt");
  });

  it("无 config/无 harReplayPath → 逐行为零变化（openEphemeral 无 recordHar 键、opts 无 netMocks / stepScreenshots 键）", async () => {
    const { pages } = stubRuns({}, [{ id: 9 }]);

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("passed");
    // openEphemeral 恰 locale 一键（exact 匹配防多余键混入）
    expect(hostMock.openEphemeral).toHaveBeenCalledWith({ locale: "en-US" });
    // netMocks 缺席 → runner 不调 applyNetMocks（route 面在也不触）
    expect(pages[0].route as Mock).not.toHaveBeenCalled();
    // DR 批3 Task 3（DR75）：没开每步截图 → runTestSteps 的选项不落
    // stepScreenshots 键（只有 === true 才透传）；先钉选项对象在——runTestSteps
    // 没被调时 lastOptions 还是 beforeEach 留的 null，单报「选项对象不在」
    // 比下一句在 null 上抛 TypeError 好读
    expect(runnerOverride.lastOptions).not.toBeNull();
    expect(runnerOverride.lastOptions).not.toHaveProperty("stepScreenshots");
  });

  it("HAR 录制未落盘 → warn 留痕且不改 run 结论（close 链吞错可观测）", async () => {
    stubRuns({ configJson: JSON.stringify({ harReplay: true }) }, [{ id: 9 }]);
    // 缺省 close 不写文件（模拟磁盘满/录制失败——close 链吞错不炸 run）

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("passed");
    expect(
      logMock.warn.mock.calls.some((c) =>
        String(c[0]).includes("HAR 录制文件未落盘"),
      ),
    ).toBe(true);
  });

  it("HAR 转换 skipped>0 → warn 留痕且仅有效条目注册（body 超 1MB 跳过）", async () => {
    const harPath = writeHarFixture(true);
    const { pages } = stubRuns({}, [{ id: 9 }]);

    const summary = await replayCase(UID, 5, { harReplayPath: harPath });

    expect(summary.status).toBe("passed");
    const route = pages[0].route as Mock;
    expect(route).toHaveBeenCalledTimes(1);
    expect(
      (route.mock.calls[0][0] as RegExp).test("https://cdn.example.com/lib.js"),
    ).toBe(true);
    expect(
      logMock.warn.mock.calls.some((c) => String(c[0]).includes("跳过")),
    ).toBe(true);
  });

  it("runCase 通道 harReplayPath：字符串转发生效；非字符串拒收不建 run", async () => {
    const harPath = writeHarFixture(false);
    const { pages } = stubRuns({}, [{ id: 9 }]);

    await handler("uitest:runCase")(
      undefined,
      UID,
      5,
      false,
      undefined,
      harPath,
    );

    expect(pages[0].route as Mock).toHaveBeenCalledTimes(1);

    const created = prismaStub.testRun.create.mock.calls.length;
    await expect(
      handler("uitest:runCase")(undefined, UID, 5, false, undefined, 42),
    ).rejects.toThrow("harReplayPath 必须为字符串");
    expect(prismaStub.testRun.create.mock.calls.length).toBe(created);
  });
});

/** DR 批3 Task 3（DR46 / DR74–DR76，裁定 B3-2 / B3-3 / B3-10）：replayCase 的
 *  每步截图接线与 uitest:runCase 的第五个位置参数 harName——
 *  - cfg.stepScreenshots === true 才给 runTestSteps 落 stepScreenshots 键
 *   （DR75：只有桌面 replayCase 会传；没开不落键，选项对象逐键不变）；
 *  - harName 只传文件名，路径由主进程按 uitest/har/<caseId>/ 拼（DR46）：
 *   命中 → 回放路径就是拼出来的那个、内容并入 netMocks 并建 run；文件不
 *   存在 / 带路径 / 与 harReplayPath 同给 → 在建立 run 行之前报错；用例不是
 *   本人的 → 先验归属再碰文件系统（existsSync / readFile 零调用——否则报错
 *   文案的差别会成为别人 HAR 文件的存在性探针）。
 *  HAR 文件在用例里现建于 uitest/har/5/，afterEach 删掉（上一个 describe
 *  同款）。 */
describe("replayCase 每步截图与 harName（DR 批3 Task 3：DR46 / DR74–DR76）", () => {
  beforeEach(() => {
    // 还原缺省空行（locale 用例覆写残留——clearAllMocks 不清实现）
    prismaStub.option.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    rmSync(path.join(appDataHome(), "uitest", "har"), {
      recursive: true,
      force: true,
    });
  });

  /** 用例 5 的 HAR 目录里现建一份录制（内容同 harReplayPath 用例的夹具），
   *  回绝对路径 */
  function recordHar(fileName: string): string {
    const file = path.join(uitestHarDir(), "5", fileName);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, harFixtureJson(false));
    return file;
  }

  /** 经通道带 harName 运行（observe=false 不开观察流；varsOverride 缺省） */
  const runWithHarName = (harName: unknown, harReplayPath?: unknown) =>
    handler("uitest:runCase")(
      undefined,
      UID,
      5,
      false,
      undefined,
      harReplayPath,
      harName,
    );

  it("configJson 开了 stepScreenshots → runTestSteps 收到 stepScreenshots: true（DR75）", async () => {
    stubRuns({ configJson: JSON.stringify({ stepScreenshots: true }) }, [
      { id: 9 },
    ]);

    await replayCase(UID, 5);

    expect(runnerOverride.lastOptions).toMatchObject({ stepScreenshots: true });
  });

  it("configJson 的 stepScreenshots: false → 不落键（只有 === true 才透传）", async () => {
    stubRuns({ configJson: JSON.stringify({ stepScreenshots: false }) }, [
      { id: 9 },
    ]);

    await replayCase(UID, 5);

    expect(runnerOverride.lastOptions).not.toBeNull();
    expect(runnerOverride.lastOptions).not.toHaveProperty("stepScreenshots");
  });

  it("harName 指向存在的文件 → 回放路径是 <uitestHarDir>/<caseId>/<文件名>：读的就是它，内容并入 netMocks，建 run", async () => {
    const file = recordHar("a.har");
    const { pages } = stubRuns({}, [{ id: 9 }]);

    const summary = await runWithHarName("a.har");

    expect(summary).toMatchObject({ id: 9, status: "passed" });
    // 读盘路径就是拼出来的那个（渲染层只给了文件名）
    expect(fsSpy.readFile).toHaveBeenCalledWith(file, "utf8");
    // 文件内容经 harToNetMocks 并入 netMocks（断言面同 harReplayPath 用例）
    const route = pages[0].route as Mock;
    expect(route).toHaveBeenCalledTimes(1);
    expect(
      (route.mock.calls[0][0] as RegExp).test("https://cdn.example.com/lib.js"),
    ).toBe(true);
    expect(prismaStub.testRun.create).toHaveBeenCalledTimes(1);
  });

  it("harName 的文件不存在 → 抛「HAR 文件不存在：<文件名>」，不建 run", async () => {
    stubRuns({}, [{ id: 9 }]);

    await expect(runWithHarName("x.har")).rejects.toThrow(
      "HAR 文件不存在：x.har",
    );
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
  });

  it("harName 带路径 → 抛「harName 必须是 .har 文件名（不含路径）」，不建 run", async () => {
    stubRuns({}, [{ id: 9 }]);

    await expect(runWithHarName("../x.har")).rejects.toThrow(
      "harName 必须是 .har 文件名（不含路径）",
    );
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
  });

  it("harName 与 harReplayPath 同给 → 抛「harReplayPath 与 harName 只能给一个」，不建 run", async () => {
    stubRuns({}, [{ id: 9 }]);

    await expect(runWithHarName("a.har", "/elsewhere/x.har")).rejects.toThrow(
      "harReplayPath 与 harName 只能给一个",
    );
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
  });

  // 归属先于文件系统（控制器裁定）：文件在时文案与「先查存在性再验归属」
  // 的实现相同，只能靠 fs 调用断言区分；文件不在时文案本身就是次序探针
  it.each([
    { label: "文件在", fileExists: true },
    { label: "文件不在", fileExists: false },
  ])(
    "harName 给了但用例不是本人的（$label）→ 抛「用例不存在或无权访问」，不碰文件系统、不建 run",
    async ({ fileExists }) => {
      stubRuns({}, [{ id: 9 }]);
      prismaStub.testCase.findFirst.mockResolvedValue(null);
      if (fileExists) recordHar("a.har");

      await expect(runWithHarName("a.har")).rejects.toThrow(
        "用例不存在或无权访问",
      );

      // 文件在不在都不该被看到：存在性检查与读盘零调用
      expect(fsSpy.existsSync).not.toHaveBeenCalled();
      expect(fsSpy.readFile).not.toHaveBeenCalled();
      expect(prismaStub.testRun.create).not.toHaveBeenCalled();
    },
  );
});

/** 工程版批 5（EN13 trace 轻量版 Task 2）：replayCase run 终态
 *  runs/<runId>/trace.json 落盘（buildUitestTrace 组装单源 core，宿主只
 *  IO——network 缓冲取自 driver.network()，目录 mkdir 自带：纯非视觉 run
 *  无 saveDiff 触点）+ uitest:traceRead 归属读通道（照 runGet 形态：
 *  getRunWithSteps 验归属，非本人与不存在同报 {trace:null} 不泄露存在性
 *  ——盘上有档也拒；ENOENT/档损坏宽容 null）；落盘失败吞错记日志不掩
 *  run 结论（照 saveDiff/HAR 可观测口径）。归属区间语义（含首不含尾）
 *  的穷举在 core runner.test buildUitestTrace describe——此处只证宿主
 *  接线：缓冲经真实 makePlaywrightDriver 装配（page.on 挂事件 registry）
 *  流入 trace。 */
describe("replayCase trace 落盘 + uitest:traceRead（工程版批 5 EN13）", () => {
  /** runs/<runId>/trace.json 盘上路径 */
  function tracePath(runId: number): string {
    return path.join(
      appDataHome(),
      "uitest",
      "runs",
      String(runId),
      "trace.json",
    );
  }

  /** getRunWithSteps 归属链桩（run 9 存在且归 UID） */
  function stubOwnedRun() {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
  }

  /** runs/9 子树逐用例清场（断言失败也不漏产物到后续用例——inline
   *  rmSync 在 throw 路径会跳过） */
  afterEach(() => {
    rmSync(path.dirname(tracePath(9)), { recursive: true, force: true });
  });

  it("replayCase 后盘上 trace.json：version:1、steps 长度=步数、network 为数组（替身 page 无 on → 空数组）", async () => {
    stubHappyPath();

    await replayCase(UID, 5);

    expect(existsSync(tracePath(9))).toBe(true);
    const trace = JSON.parse(readFileSync(tracePath(9), "utf-8"));
    expect(trace.version).toBe(1);
    expect(trace.runId).toBe(9);
    expect(trace.caseId).toBe(5);
    expect(typeof trace.finishedAt).toBe("number");
    expect(trace.steps).toHaveLength(1); // makeCaseRow 缺省单 goto 步
    expect(trace.steps[0]).toMatchObject({
      index: 0,
      kind: "goto",
      status: "passed",
      durationMs: expect.any(Number),
    });
    expect(Array.isArray(trace.network)).toBe(true);
    expect(trace.network).toEqual([]);
    expect(trace.networkBuffered).toBe(0);
  });

  it("driver.network 缓冲 → trace.steps[].network 区间归属正确（步执行中派发 request 事件，构造已知 ts/startedAt）", async () => {
    // 带 page.on 的 fake page（driver.network 装配条件——替身无 on 时
    // network 键不落）：goto 步执行中派发当步 request 事件（ts 落当步
    // [startedAt, startedAt+durationMs)——dispatch 后 15ms 睡眠撑开区间
    // 宽度，保严格右开归属确定性）
    const listeners = new Map<string, ((arg: unknown) => void)[]>();
    const page = {
      ...makeFakePage(),
      on: (event: string, handler: (arg: unknown) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(handler);
        listeners.set(event, list);
      },
      goto: vi.fn(async (url: string) => {
        for (const h of listeners.get("request") ?? []) {
          h({ url: () => `net:${url}`, method: () => "GET" });
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
        return null;
      }),
    };
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        stepsJson: '[{"kind":"goto","url":"/a"},{"kind":"goto","url":"/b"}]',
      }),
    );
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testStepResult.create.mockResolvedValue(undefined);
    hostMock.openEphemeral.mockResolvedValue({
      page,
      close: vi.fn(async () => {}),
    });

    await replayCase(UID, 5);

    const trace = JSON.parse(readFileSync(tracePath(9), "utf-8"));
    expect(trace.steps).toHaveLength(2);
    // 每步恰收当步区间内条目（不窜位）；ts 与 startedAt/durationMs 均
    // 真值驱动（Task 1 startedAt 落 outcome），断言区间自洽
    expect(trace.steps[0].network.map((e: { url: string }) => e.url)).toEqual([
      "net:http://example.com/a",
    ]);
    expect(trace.steps[1].network.map((e: { url: string }) => e.url)).toEqual([
      "net:http://example.com/b",
    ]);
    for (const step of trace.steps) {
      expect(step.startedAt).toBeLessThanOrEqual(step.network[0].ts);
      expect(step.network[0].ts).toBeLessThan(step.startedAt + step.durationMs);
    }
    // 顶层全量快照（ts 升序）+ 计数
    expect(trace.network.map((e: { url: string }) => e.url)).toEqual([
      "net:http://example.com/a",
      "net:http://example.com/b",
    ]);
    expect(trace.networkBuffered).toBe(2);
  });

  it("traceRead：归属 run + 盘上 trace.json → 返回 trace 对象", async () => {
    stubOwnedRun();
    const onDisk = {
      version: 1,
      runId: 9,
      caseId: 5,
      finishedAt: 123,
      steps: [
        {
          index: 0,
          kind: "goto",
          status: "passed",
          durationMs: 2,
          network: [],
        },
      ],
      network: [],
      networkBuffered: 0,
    };
    mkdirSync(path.dirname(tracePath(9)), { recursive: true });
    writeFileSync(tracePath(9), JSON.stringify(onDisk));

    const result = (await handler("uitest:traceRead")(undefined, UID, 9)) as {
      trace: unknown;
    };

    expect(result).toEqual({ trace: onDisk });
  });

  it("traceRead：旧 run 无 trace 文件 / 档损坏 → { trace: null }（宽容）；runId 非整数拒绝", async () => {
    stubOwnedRun();
    // 批 5 前旧 run：runs/9/ 目录整个不存在（ENOENT）
    await expect(
      handler("uitest:traceRead")(undefined, UID, 9),
    ).resolves.toEqual({ trace: null });
    // 档损坏（非法 JSON）同样宽容 null——前端段隐藏
    mkdirSync(path.dirname(tracePath(9)), { recursive: true });
    writeFileSync(tracePath(9), "{not-json");
    await expect(
      handler("uitest:traceRead")(undefined, UID, 9),
    ).resolves.toEqual({ trace: null });
    // 入参口径照 runGet 族（requireIntId）
    await expect(
      handler("uitest:traceRead")(undefined, UID, "9"),
    ).rejects.toThrow("runId 必须为整数");
  });

  it("traceRead：他人 runId → 归属拒绝（getRunWithSteps null 同报 { trace:null }，盘上有档也拒、不泄露存在性）", async () => {
    // run 行在（id 9 存在）但归属链 userId 不匹配 → findFirst null
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    mkdirSync(path.dirname(tracePath(9)), { recursive: true });
    writeFileSync(tracePath(9), JSON.stringify({ version: 1 }));

    await expect(
      handler("uitest:traceRead")(undefined, UID, 9),
    ).resolves.toEqual({ trace: null });
    expect(prismaStub.testRun.findUnique).toHaveBeenCalledWith({
      where: { id: 9 },
    });
  });

  it("trace 落盘失败 → 吞错 warn 留痕不掩 run 结论（照 saveDiff/HAR 可观测口径）", async () => {
    stubHappyPath();
    // 落盘失败替身：trace.json 位置预置目录（writeFileSync 必 EISDIR——
    // 比 chmod 只读更确定性，不依赖非 root 运行）
    mkdirSync(tracePath(9), { recursive: true });

    const summary = await replayCase(UID, 5);

    // run 结论照常收口（不被吞错改写成 error）
    expect(summary).toEqual({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "passed" }),
      select: { caseId: true },
    });
    expect(
      logMock.warn.mock.calls.some((c) =>
        String(c[0]).includes("uitest trace 落盘失败"),
      ),
    ).toBe(true);
  });
});

/** DR 批1 Task 7（DR28/DR72）：uitest:caseRunStats 用例运行统计——取代
 *  工程版批 6 的 uitest:flakeSummary（按用例数逐个取数的抖动率聚合）。
 *  通道只校入参与透传：workspaceId 走 requireIntId（坏入参即抛，
 *  requireIntId 族同口径），(userId, workspaceId) 原样交给 repo；归属过滤
 *  与「恒两次查询」在 repo（uitest-repo.test 同名用例钉 SQL 与绑定参数），
 *  注册在 uitest-ipc-organize.ts（registerUitestIpc 末尾转调） */
describe("uitest:caseRunStats 用例运行统计（DR 批1 Task 7）", () => {
  it("caseRunStats：透传 (userId, workspaceId)；workspaceId 非整数被拒", async () => {
    prismaStub.$queryRawUnsafe.mockResolvedValue([]);
    await expect(
      handler("uitest:caseRunStats")(undefined, UID, 7),
    ).resolves.toEqual({ stats: [], runningCaseIds: [] });
    // 两条语句（近窗 + 运行中）的绑定参数都恰是 [userId, workspaceId]
    expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(2);
    expect(prismaStub.$queryRawUnsafe.mock.calls[0]!.slice(1)).toEqual([
      UID,
      7,
    ]);
    expect(prismaStub.$queryRawUnsafe.mock.calls[1]!.slice(1)).toEqual([
      UID,
      7,
    ]);
    await expect(
      handler("uitest:caseRunStats")(undefined, UID, "7"),
    ).rejects.toThrow("workspaceId 必须为整数");
    // 坏入参在查库之前就被拒
    expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(2);
  });
});

/** DR 批4 Task 3（DR66）：uitest:overview 概览通道（注册在
 *  uitest-ipc-overview.ts，registerUitestIpc 末尾转调）——这里用真仓储 +
 *  prisma 替身钉查询次数：恒四条语句（活动 1 + 用例属性 1 + caseRunStats
 *  的 2），不随用例数增长；入参校验与透传在 uitest-ipc-overview.test，SQL
 *  与绑定参数在 uitest-repo.test */
describe("uitest:overview 概览通道（DR 批4 Task 3）", () => {
  it("overview：300 个用例也还是四条语句（活动 1 + 用例属性 1 + caseRunStats 的 2），起点绑 Date", async () => {
    prismaStub.$queryRawUnsafe.mockResolvedValue([]);
    prismaStub.testCase.findMany.mockResolvedValue(
      Array.from({ length: 300 }, (_, i) => ({
        id: i + 1,
        name: `用例${i + 1}`,
        enabled: true,
        priority: null,
        lastRunId: null,
        lastRunAt: null,
      })),
    );
    const out = (await handler("uitest:overview")(undefined, UID, {
      workspaceId: 7,
      days: 7,
    })) as { activity: { runs: number }; health: { caseCount: number } };
    expect(out.health.caseCount).toBe(300);
    expect(out.activity.runs).toBe(0);
    // 四条语句：三条原生查询（活动 1 + caseRunStats 的 2）+ 一次 findMany
    // （用例属性 1）——查询次数不随用例数增长
    expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(3);
    expect(prismaStub.testCase.findMany).toHaveBeenCalledTimes(1);
    // 第一条语句的绑定参数（SQL 之后）：归属两键在前，起点是 Date 实例
    // （绑字符串会在同一天的边界上比错）。registerUitestIpc 的转调不带
    // deps，「现在」取真实时钟——所以只钉类型不钉值
    const params = prismaStub.$queryRawUnsafe.mock.calls[0]!.slice(1);
    expect(params).toEqual([UID, 7, expect.any(Date)]);
    expect(params[2]).toBeInstanceOf(Date);
    // 逐用例取数的模型查询不发生
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
  });
});

// PA 批 4b Task 7：选取本机文件通道——对话框在主进程、通道不收入参。
describe("uitest:pickUploadFiles（PA 批 4b）", () => {
  it("对话框取消 → 两个空数组", async () => {
    dialogMock.showOpenDialog.mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    });
    await expect(
      handler("uitest:pickUploadFiles")(undefined, UID),
    ).resolves.toEqual({ files: [], rejected: [] });
  });

  it("选了文件 → 读成 base64（以桌面端 package.json 为选中的文件）；渲染层多传的参数被忽略", async () => {
    const picked = fileURLToPath(
      new URL("../../package.json", import.meta.url),
    );
    dialogMock.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [picked],
    });
    const out = await handler("uitest:pickUploadFiles")(
      undefined,
      UID,
      "C:/Windows/win.ini",
    );
    expect(out).toEqual({
      files: [
        {
          name: "package.json",
          content: readFileSync(picked).toString("base64"),
          contentBase64: true,
        },
      ],
      rejected: [],
    });
    expect(dialogMock.showOpenDialog).toHaveBeenCalledWith({
      properties: ["openFile", "multiSelections"],
    });
  });
});

/** 目录与本地字段七通道（DR 批1 Task 4，spec 2026-12-19 DR66/DR70）：入参
 *  手写校验（ipc-args——requireCaseIds 去重保序、上限 500）+ 归属在 repo
 *  按 userId（和 workspaceId）过滤；批量三通道出参 {updated, skipped}
 *  （skipped = 去重后个数 − 实际更新数）。仓储语义的穷举在
 *  uitest-repo.test「目录与本地字段」——此处只钉通道面：入参→仓储的透传
 *  形状、校验拒绝、归属被拒时不写（DR81：每个新通道都有别人的 id 被拒）。 */
describe("目录与本地字段七通道（DR 批1 Task 4，DR66/DR70）", () => {
  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现/Once——本组逐测还原缺省，防上一测
    // 的返回值/Once 队列窜位
    for (const fn of [
      prismaStub.testFolder.findFirst,
      prismaStub.testFolder.findMany,
      prismaStub.testFolder.create,
      prismaStub.testFolder.update,
      prismaStub.testFolder.updateMany,
      prismaStub.testFolder.deleteMany,
      prismaStub.$executeRawUnsafe,
      prismaStub.$transaction,
      prismaStub.testCase.findFirst,
      prismaStub.testCase.update,
    ]) {
      fn.mockReset();
    }
    // $transaction 回调形态（uitest-repo.test 同款）：tx 即 stub 本体
    prismaStub.$transaction.mockImplementation(
      async (fn: (tx: typeof prismaStub) => Promise<unknown>) => fn(prismaStub),
    );
  });

  // —— 目录四通道 ————————————————————————————————————————

  it("folderList：透传 listFolders（userId + workspaceId 归属过滤，parentId、name 升序）；workspaceId 非整数拒绝", async () => {
    prismaStub.testFolder.findMany.mockResolvedValue([{ id: 3 }]);
    expect(await handler("uitest:folderList")(undefined, UID, 7)).toEqual([
      { id: 3 },
    ]);
    expect(prismaStub.testFolder.findMany).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7 },
      orderBy: [{ parentId: "asc" }, { name: "asc" }],
    });
    await expect(
      handler("uitest:folderList")(undefined, UID, "7"),
    ).rejects.toThrow("workspaceId 必须为整数");
  });

  it("folderCreate：名称去首尾空格后非空、不超过 50 字；parentId 缺省 0", async () => {
    prismaStub.testFolder.create.mockResolvedValue({ id: 3 });
    await handler("uitest:folderCreate")(undefined, UID, {
      workspaceId: 7,
      name: "  登录流程  ",
    });
    expect(prismaStub.testFolder.create.mock.calls[0]![0].data).toMatchObject({
      parentId: 0,
      name: "登录流程",
    });
    await expect(
      handler("uitest:folderCreate")(undefined, UID, {
        workspaceId: 7,
        name: "   ",
      }),
    ).rejects.toThrow("目录名称不能为空");
    await expect(
      handler("uitest:folderCreate")(undefined, UID, {
        workspaceId: 7,
        name: "长".repeat(51),
      }),
    ).rejects.toThrow("目录名称不能超过 50 个字符");
    expect(prismaStub.testFolder.create).toHaveBeenCalledTimes(1);
  });

  it("folderCreate：恰好 50 字放行；parentId 给了须为整数（null 不当根），userId 由 token 注入", async () => {
    prismaStub.testFolder.create.mockResolvedValue({ id: 10 });
    // 上级目录（id 3，根下第 1 层）归属校验桩
    prismaStub.testFolder.findFirst.mockResolvedValue({
      id: 3,
      workspaceId: 7,
      parentId: 0,
    });
    await handler("uitest:folderCreate")(undefined, UID, {
      workspaceId: 7,
      parentId: 3,
      name: "长".repeat(50),
    });
    expect(prismaStub.testFolder.create).toHaveBeenCalledWith({
      data: { userId: UID, workspaceId: 7, parentId: 3, name: "长".repeat(50) },
    });
    await expect(
      handler("uitest:folderCreate")(undefined, UID, {
        workspaceId: 7,
        parentId: null,
        name: "子",
      }),
    ).rejects.toThrow("parentId 必须为整数");
    await expect(
      handler("uitest:folderCreate")(undefined, UID, { name: "子" }),
    ).rejects.toThrow("workspaceId 必须为整数");
    expect(prismaStub.testFolder.create).toHaveBeenCalledTimes(1);
  });

  it("归属：folderCreate 的上级目录是别人的/不存在 → 报「上级目录不存在」不建行；本人他空间的上级 → 「上级目录不属于当前工作空间」", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    await expect(
      handler("uitest:folderCreate")(undefined, UID, {
        workspaceId: 7,
        parentId: 9,
        name: "子",
      }),
    ).rejects.toThrow("上级目录不存在");
    // 归属查询按 {id, userId}——他人的目录与不存在同报，不泄露存在性
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
    prismaStub.testFolder.findFirst.mockResolvedValueOnce({
      id: 9,
      workspaceId: 8,
    });
    await expect(
      handler("uitest:folderCreate")(undefined, UID, {
        workspaceId: 7,
        parentId: 9,
        name: "子",
      }),
    ).rejects.toThrow("上级目录不属于当前工作空间");
    expect(prismaStub.testFolder.create).not.toHaveBeenCalled();
  });

  it("归属：拿别人的目录 id 改名 → 报「目录不存在或无权访问」，不写", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:folderRename")(undefined, UID, 9, "新名"),
    ).rejects.toThrow("目录不存在或无权访问");
    expect(prismaStub.testFolder.update).not.toHaveBeenCalled();
  });

  it("folderRename：名称同样去首尾空格、空名拒绝；改名透传 renameFolder", async () => {
    await expect(
      handler("uitest:folderRename")(undefined, UID, 9, "  "),
    ).rejects.toThrow("目录名称不能为空");
    await expect(
      handler("uitest:folderRename")(undefined, UID, "9", "新名"),
    ).rejects.toThrow("folderId 必须为整数");
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce({ id: 9, name: "旧名" })
      .mockResolvedValueOnce(null);
    prismaStub.testFolder.update.mockResolvedValue({ id: 9, name: "新名" });
    expect(
      await handler("uitest:folderRename")(undefined, UID, 9, "  新名 "),
    ).toMatchObject({ name: "新名" });
    expect(prismaStub.testFolder.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { name: "新名" },
    });
  });

  it("folderDelete：透传 deleteFolder（出参两个计数）；别人的/不存在的目录 → 两个 0，不进事务", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce({
      id: 9,
      parentId: 0,
    });
    // 上移撞名预检：无子目录
    prismaStub.testFolder.findMany.mockResolvedValue([]);
    prismaStub.$executeRawUnsafe.mockResolvedValue(2);
    prismaStub.testFolder.updateMany.mockResolvedValue({ count: 1 });
    expect(await handler("uitest:folderDelete")(undefined, UID, 9)).toEqual({
      movedCases: 2,
      movedFolders: 1,
    });
    expect(prismaStub.testFolder.deleteMany).toHaveBeenCalledWith({
      where: { id: 9 },
    });
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    expect(await handler("uitest:folderDelete")(undefined, UID, 10)).toEqual({
      movedCases: 0,
      movedFolders: 0,
    });
    expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
  });

  it("folderDelete：子目录上移后与上级目录下的目录重名 → 可读错误原样带出（渲染层 toast 这句，不是 Prisma 的 Unique constraint failed）、不进事务", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce({
      id: 9,
      parentId: 4,
    });
    prismaStub.testFolder.findMany
      .mockResolvedValueOnce([{ name: "登录" }])
      .mockResolvedValueOnce([{ name: "登录" }]);
    await expect(
      handler("uitest:folderDelete")(undefined, UID, 9),
    ).rejects.toThrow("子目录「登录」上移后与上级目录下的目录重名，请先重命名");
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
  });

  // —— 批量三通道 ————————————————————————————————————————

  it("caseSetFolder：caseIds 去重保序，skipped = 去重后个数 − updated；空数组、非整数、超过 500 个都拒绝", async () => {
    prismaStub.$executeRawUnsafe.mockResolvedValue(1);
    expect(
      await handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [4, 4, 5],
        folderId: null,
      }),
    ).toEqual({ updated: 1, skipped: 1 });
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [],
        folderId: null,
      }),
    ).rejects.toThrow();
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [1.5],
        folderId: null,
      }),
    ).rejects.toThrow();
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: Array.from({ length: 501 }, (_, i) => i + 1),
        folderId: null,
      }),
    ).rejects.toThrow("一次最多操作 500 个用例");
    // 去重保序：重复的 4 只传一次，首次出现的先后不变
    expect(prismaStub.$executeRawUnsafe.mock.calls[0]!.slice(1)).toEqual([
      null,
      UID,
      7,
      4,
      5,
    ]);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledTimes(1);
  });

  it("caseSetFolder：恰好 500 个放行（报错线是「超过 500」），id 全走绑定参数", async () => {
    prismaStub.$executeRawUnsafe.mockResolvedValue(500);
    const caseIds = Array.from({ length: 500 }, (_, i) => i + 1);
    expect(
      await handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds,
        folderId: null,
      }),
    ).toEqual({ updated: 500, skipped: 0 });
    const [sql, ...params] = prismaStub.$executeRawUnsafe.mock.calls[0]!;
    expect(sql).toBe(
      "UPDATE testCase SET folderId = ? WHERE userId = ? AND workspaceId = ? AND id IN (" +
        caseIds.map(() => "?").join(", ") +
        ")",
    );
    expect(params).toEqual([null, UID, 7, ...caseIds]);
  });

  it("归属：caseSetFolder 的目标目录不属于本人同一工作空间 → 报「目录不存在或无权访问」不写；更新语句按 userId + workspaceId 过滤，他人/他空间/不存在的 id 计入 skipped", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [1],
        folderId: 99,
      }),
    ).rejects.toThrow("目录不存在或无权访问");
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    // 归属按 id+userId+workspaceId 三键查目标目录——同用户的他空间目录
    // 也算无权
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 99, userId: UID, workspaceId: 7 },
      select: { id: true },
    });
    prismaStub.testFolder.findFirst.mockResolvedValueOnce({ id: 9 });
    prismaStub.$executeRawUnsafe.mockResolvedValue(1);
    expect(
      await handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [4, 5],
        folderId: 9,
      }),
    ).toEqual({ updated: 1, skipped: 1 });
    expect(prismaStub.$executeRawUnsafe).toHaveBeenLastCalledWith(
      "UPDATE testCase SET folderId = ? WHERE userId = ? AND workspaceId = ? AND id IN (?, ?)",
      9,
      UID,
      7,
      4,
      5,
    );
  });

  it("caseSetFolder：folderId 只收整数或 null（移到未分组）；缺省/非整数拒绝不写", async () => {
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [1],
      }),
    ).rejects.toThrow("folderId 必须为整数");
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: [1],
        folderId: "9",
      }),
    ).rejects.toThrow("folderId 必须为整数");
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("caseSetEnabled：团队只读行预检计入 skipped，其余照改", async () => {
    const owned = (id: number, centralId: string | null) => ({
      id,
      stepsJson: "[]",
      centralId,
      name: "a",
      baseUrl: null,
      description: null,
      tagsJson: null,
      configJson: null,
    });
    // 逐个先预检（只取 id 与 centralId）、可写的才进 updateCase（其内部再做
    // 一次归属查询）：id 1 可写 → 预检 + updateCase 两次查询；id 2 只读 →
    // 预检即计入 skipped，不进 updateCase
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(owned(1, null))
      .mockResolvedValueOnce(owned(1, null))
      .mockResolvedValueOnce(owned(2, "c-1"));
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 1 }));
    expect(
      await handler("uitest:caseSetEnabled")(undefined, UID, {
        caseIds: [1, 2],
        enabled: false,
      }),
    ).toEqual({ updated: 1, skipped: 1 });
    expect(prismaStub.testCase.update).toHaveBeenCalledTimes(1);
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { enabled: false },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenNthCalledWith(1, {
      where: { id: 1, userId: UID },
      select: { id: true, centralId: true },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenNthCalledWith(3, {
      where: { id: 2, userId: UID },
      select: { id: true, centralId: true },
    });
  });

  it("caseSetEnabled：可写行上 updateCase 被拒（库锁等意外错误）→ 通道原样带出该错误，不返回 {updated, skipped}；前面已改的行不回滚", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      stepsJson: "[]",
      centralId: null,
    });
    prismaStub.testCase.update
      .mockResolvedValueOnce(makeCaseRow({ id: 5 }))
      .mockRejectedValueOnce(new Error("database is locked"));
    await expect(
      handler("uitest:caseSetEnabled")(undefined, UID, {
        caseIds: [5, 6],
        enabled: true,
      }),
    ).rejects.toThrow("database is locked");
    // id 5 已落库、id 6 的写入被拒——逐个写不回滚（也不是吞成 skipped 的 1/1）
    expect(prismaStub.testCase.update).toHaveBeenCalledTimes(2);
    expect(prismaStub.testCase.update).toHaveBeenNthCalledWith(1, {
      where: { id: 5 },
      data: { enabled: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenNthCalledWith(2, {
      where: { id: 6 },
      data: { enabled: true },
    });
  });

  it("归属：caseSetEnabled 里别人的/不存在的用例 id → 计入 skipped、不落 update；enabled 非布尔拒绝", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    expect(
      await handler("uitest:caseSetEnabled")(undefined, UID, {
        caseIds: [5, 6],
        enabled: true,
      }),
    ).toEqual({ updated: 0, skipped: 2 });
    expect(prismaStub.testCase.findFirst).toHaveBeenLastCalledWith({
      where: { id: 6, userId: UID },
      select: { id: true, centralId: true },
    });
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    await expect(
      handler("uitest:caseSetEnabled")(undefined, UID, {
        caseIds: [5],
        enabled: "yes",
      }),
    ).rejects.toThrow("enabled 必须为布尔值");
  });

  it("caseSetEnabled：caseIds 同样去重（重复 id 只改一次）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 5,
      stepsJson: "[]",
      centralId: null,
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 5 }));
    expect(
      await handler("uitest:caseSetEnabled")(undefined, UID, {
        caseIds: [5, 5],
        enabled: false,
      }),
    ).toEqual({ updated: 1, skipped: 0 });
    expect(prismaStub.testCase.update).toHaveBeenCalledTimes(1);
  });

  it("caseSetPriority：priority 只收 null 或 0–3 的整数；workspaceId 必传且为整数", async () => {
    await expect(
      handler("uitest:caseSetPriority")(undefined, UID, {
        workspaceId: 7,
        caseIds: [1],
        priority: 4,
      }),
    ).rejects.toThrow("priority 必须为 0–3 或 null");
    for (const priority of [-1, 1.5, "1", undefined]) {
      await expect(
        handler("uitest:caseSetPriority")(undefined, UID, {
          workspaceId: 7,
          caseIds: [1],
          priority,
        }),
      ).rejects.toThrow("priority 必须为 0–3 或 null");
    }
    // workspaceId 现在参与归属过滤（进 SQL），不再是可缺省的摆设键
    for (const workspaceId of [undefined, "7"]) {
      await expect(
        handler("uitest:caseSetPriority")(undefined, UID, {
          workspaceId,
          caseIds: [1],
          priority: 1,
        }),
      ).rejects.toThrow("workspaceId 必须为整数");
    }
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("归属：caseSetPriority 的更新语句按 userId + workspaceId 过滤，他人/他空间/不存在的 id 计入 skipped；null=清除优先级", async () => {
    prismaStub.$executeRawUnsafe.mockResolvedValue(0);
    expect(
      await handler("uitest:caseSetPriority")(undefined, UID, {
        workspaceId: 7,
        caseIds: [5],
        priority: 2,
      }),
    ).toEqual({ updated: 0, skipped: 1 });
    expect(prismaStub.$executeRawUnsafe).toHaveBeenLastCalledWith(
      "UPDATE testCase SET priority = ? WHERE userId = ? AND workspaceId = ? AND id IN (?)",
      2,
      UID,
      7,
      5,
    );
    await handler("uitest:caseSetPriority")(undefined, UID, {
      workspaceId: 8,
      caseIds: [5],
      priority: null,
    });
    expect(prismaStub.$executeRawUnsafe.mock.calls.at(-1)!.slice(1)).toEqual([
      null,
      UID,
      8,
      5,
    ]);
  });

  it("批量三通道：caseIds 不是数组或含非整数 → 三个通道都拒绝且不写", async () => {
    for (const caseIds of [undefined, "1,2", null, ["1"]]) {
      await expect(
        handler("uitest:caseSetFolder")(undefined, UID, {
          workspaceId: 7,
          caseIds,
          folderId: null,
        }),
      ).rejects.toThrow("caseIds 必须为非空整数数组");
      await expect(
        handler("uitest:caseSetPriority")(undefined, UID, {
          workspaceId: 7,
          caseIds,
          priority: 1,
        }),
      ).rejects.toThrow("caseIds 必须为非空整数数组");
      await expect(
        handler("uitest:caseSetEnabled")(undefined, UID, {
          caseIds,
          enabled: true,
        }),
      ).rejects.toThrow("caseIds 必须为非空整数数组");
    }
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
  });

  it("批量三通道：超过 500 个 → 三个通道都明确报错（Review Focus 2），不触仓储", async () => {
    const tooMany = Array.from({ length: 501 }, (_, i) => i + 1);
    await expect(
      handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: tooMany,
        folderId: null,
      }),
    ).rejects.toThrow("一次最多操作 500 个用例");
    await expect(
      handler("uitest:caseSetPriority")(undefined, UID, {
        workspaceId: 7,
        caseIds: tooMany,
        priority: 1,
      }),
    ).rejects.toThrow("一次最多操作 500 个用例");
    await expect(
      handler("uitest:caseSetEnabled")(undefined, UID, {
        caseIds: tooMany,
        enabled: true,
      }),
    ).rejects.toThrow("一次最多操作 500 个用例");
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
  });

  it("caseSetFolder：上限按去重后的个数算——600 个重复 id 只操作 1 个用例，不报超限", async () => {
    // 上限守的是进 SQL 的占位符个数（= 去重后的 id 数），不是入参数组长度
    prismaStub.$executeRawUnsafe.mockResolvedValue(1);
    expect(
      await handler("uitest:caseSetFolder")(undefined, UID, {
        workspaceId: 7,
        caseIds: Array.from({ length: 600 }, () => 4),
        folderId: null,
      }),
    ).toEqual({ updated: 1, skipped: 0 });
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE testCase SET folderId = ? WHERE userId = ? AND workspaceId = ? AND id IN (?)",
      null,
      UID,
      7,
      4,
    );
  });
});

/** 新建带目录与优先级、复制用例（DR 批1 Task 5，spec 2026-12-19 DR24–DR26/
 *  DR66/DR67）：uitest:caseCreate 多收 folderId / priority 两个可选键（目录
 *  给了才查归属、优先级只收 0–3）；uitest:caseDuplicate 注册在
 *  uitest-ipc-organize.ts。仓储语义的穷举在 uitest-repo.test 同名 describe——
 *  此处只钉通道面：入参校验、入参→仓储的透传形状、归属被拒不写（DR81：每个
 *  新通道都有别人的 id 被拒）。 */
describe("新建带目录与优先级、复制用例（DR 批1 Task 5，DR24–DR26/DR67）", () => {
  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现/Once——本组逐测还原缺省，防上一测
    // 的返回值/Once 队列窜位
    for (const fn of [
      prismaStub.testFolder.findFirst,
      prismaStub.testCase.findFirst,
      prismaStub.testCase.create,
    ]) {
      fn.mockReset();
    }
  });

  // —— uitest:caseCreate 的两个可选键 ————————————————————————————

  it("caseCreate：folderId 给了就校验归属；priority 只收 0–3；没给的键不透传", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:caseCreate")(undefined, UID, {
        workspaceId: 7,
        name: "a",
        folderId: 4,
      }),
    ).rejects.toThrow("目录不存在或无权访问");
    prismaStub.testFolder.findFirst.mockResolvedValue({
      id: 4,
      userId: UID,
      workspaceId: 8,
      parentId: 0,
      name: "别的空间",
    });
    await expect(
      handler("uitest:caseCreate")(undefined, UID, {
        workspaceId: 7,
        name: "a",
        folderId: 4,
      }),
    ).rejects.toThrow("目录不存在或无权访问");
    await expect(
      handler("uitest:caseCreate")(undefined, UID, {
        workspaceId: 7,
        name: "a",
        priority: 7,
      }),
    ).rejects.toThrow("priority 必须为 0–3");
    // 上面被拒的三次都不落库
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await handler("uitest:caseCreate")(undefined, UID, {
      workspaceId: 7,
      name: "a",
    });
    const data = prismaStub.testCase.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("folderId");
    expect(data).not.toHaveProperty("priority");
    // 没给目录就不查目录
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledTimes(2);
  });

  it("caseCreate：目录与优先级都给 → 落键；priority=0（P0）放行；目录归属按 {id, userId} 查，userId 取自 token 而不是入参", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue({
      id: 4,
      userId: UID,
      workspaceId: 7,
    });
    prismaStub.testCase.create.mockResolvedValue(
      makeCaseRow({ folderId: 4, priority: 0 }),
    );
    const row = await handler("uitest:caseCreate")(undefined, UID, {
      workspaceId: 7,
      name: "a",
      folderId: 4,
      priority: 0,
      // 渲染层塞进来的 userId 不参与归属：查目录用的是 token 解出的 UID
      userId: 999,
    });
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 4, userId: UID },
    });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({
      userId: UID,
      workspaceId: 7,
      folderId: 4,
      priority: 0,
    });
    expect(row).toMatchObject({ id: 5 });
  });

  it("caseCreate：folderId 只收整数（null、字符串、小数拒绝），priority 越界/非整数/null 拒绝——入参层拦下，不查目录、不落库", async () => {
    for (const folderId of ["4", null, 1.5]) {
      await expect(
        handler("uitest:caseCreate")(undefined, UID, {
          workspaceId: 7,
          name: "a",
          folderId,
        }),
      ).rejects.toThrow("folderId 必须为整数");
    }
    // 目录是合法整数：优先级不合法照样在查目录之前被拦下（桩没配目录——
    // 先查了目录会报成「目录不存在或无权访问」）
    for (const priority of [-1, 4, 1.5, "1", null]) {
      await expect(
        handler("uitest:caseCreate")(undefined, UID, {
          workspaceId: 7,
          name: "a",
          folderId: 4,
          priority,
        }),
      ).rejects.toThrow("priority 必须为 0–3");
    }
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
  });

  // —— uitest:caseDuplicate ————————————————————————————————————

  it("caseDuplicate：name 去首尾空格后必须非空；透传 (id, userId, { name, folderId? })", async () => {
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 1, { name: "  " }),
    ).rejects.toThrow("name 必须为非空字符串");
    // 指定的目标目录要过归属校验（DR66）：本人的、与源用例同一工作空间的目录
    prismaStub.testFolder.findFirst.mockResolvedValue({
      id: 4,
      userId: UID,
      workspaceId: 7,
    });
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ id: 1 }));
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    await handler("uitest:caseDuplicate")(undefined, UID, 1, {
      name: " 副本 ",
      folderId: 4,
    });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({
      name: "副本",
      folderId: 4,
    });
    // 空名那次没走到仓储：查源用例、建行各一次
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaStub.testCase.create).toHaveBeenCalledTimes(1);
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 1, {
        name: "x",
        folderId: "4",
      }),
    ).rejects.toThrow("folderId 必须为整数");
  });

  it("caseDuplicate：folderId 传 null → 副本放到未分组（通道放行、不查目录、不落 folderId）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 1, folderId: 4 }),
    );
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    await handler("uitest:caseDuplicate")(undefined, UID, 1, {
      name: "副本",
      folderId: null,
    });
    expect(
      prismaStub.testCase.create.mock.calls[0]![0].data,
    ).not.toHaveProperty("folderId");
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({
      name: "副本",
    });
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
  });

  it("caseDuplicate：id 非整数、name 不是字符串或只有空格 → 入参层拒绝，不触仓储", async () => {
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, "1", { name: "x" }),
    ).rejects.toThrow("caseId 必须为整数");
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 1, { name: 7 }),
    ).rejects.toThrow("name 必须为非空字符串");
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 1),
    ).rejects.toThrow("name 必须为非空字符串");
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
  });

  it("caseDuplicate：没给 folderId 就照抄源用例的目录——通道不查目录，出参是新建的用例行", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 1, name: "登录冒烟", folderId: 4 }),
    );
    prismaStub.testCase.create.mockResolvedValue(
      makeCaseRow({ id: 2, name: "登录冒烟 (副本)" }),
    );
    const row = await handler("uitest:caseDuplicate")(undefined, UID, 1, {
      name: "登录冒烟 (副本)",
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
    });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({
      name: "登录冒烟 (副本)",
      folderId: 4,
    });
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    expect(row).toMatchObject({ id: 2, name: "登录冒烟 (副本)" });
  });

  it("归属：caseDuplicate 的源用例是别人的/不存在 → 报 not found，不查目录、不建行", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 9, { name: "x" }),
    ).rejects.toThrow("uitest case 9 not found");
    // 归属在 where 里：他人的用例与不存在同报（不泄露存在性）
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
  });

  it("归属：caseDuplicate 指定的目标目录是别人的/不存在，或是本人另一工作空间的 → 报「目录不存在或无权访问」，不建行", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ id: 1 }));
    prismaStub.testFolder.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 1, {
        name: "x",
        folderId: 9,
      }),
    ).rejects.toThrow("目录不存在或无权访问");
    prismaStub.testFolder.findFirst.mockResolvedValue({
      id: 9,
      userId: UID,
      workspaceId: 8,
    });
    await expect(
      handler("uitest:caseDuplicate")(undefined, UID, 1, {
        name: "x",
        folderId: 9,
      }),
    ).rejects.toThrow("目录不存在或无权访问");
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
  });
});

/** DR 批1 Task 8（DR23/DR69）：批量运行两通道——注册在 uitest-ipc-batch.ts，
 *  registerUitestIpc 末尾转调并注入 replayCase(observe=false)。顺序执行、
 *  停止与事件时序的状态机在 case-batch-run.test；这里钉通道面：observe=false
 *  （零 CDP）、batchProgress 载荷逐字、入参校验（空/非整数/超过 500）、归属
 *  （别人的用例 id 被 replayCase 拒绝后收进结果行，不建运行行，DR81）、
 *  进行中再发起被拒与停止通道的接线。批量运行时每个用例照常发
 *  uitest:runStarted / runFinished（DR68），所以广播断言先按通道过滤。 */
describe("批量运行两通道（DR 批1 Task 8，DR23/DR69）", () => {
  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现/Once——本组逐测还原重放链上的桩，
    // 防上一测的返回值/Once 队列/拒绝实现窜位
    for (const fn of [
      prismaStub.testCase.findFirst,
      prismaStub.testRun.create,
      prismaStub.testRun.update,
      prismaStub.testStepResult.create,
      prismaStub.$executeRawUnsafe,
      hostMock.openEphemeral,
    ]) {
      fn.mockReset();
    }
  });

  const batchProgress = (sends: Array<{ channel: string; payload: unknown }>) =>
    sends
      .filter((s) => s.channel === "uitest:batchProgress")
      .map((s) => s.payload);

  it("runMany：两个用例顺序跑、observe=false（零 CDP）；batchProgress 五条；入参非法被拒", async () => {
    const sends = captureBroadcast();
    const { pages } = stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [
      { id: 9 },
      { id: 10 },
    ]);
    const items = await handler("uitest:runMany")(undefined, UID, {
      caseIds: [5, 6],
    });
    expect(items).toEqual([
      { caseId: 5, status: "passed" },
      { caseId: 6, status: "passed" },
    ]);
    expect(batchProgress(sends)).toEqual([
      { phase: "started", index: 1, total: 2, caseId: 5 },
      {
        phase: "finished",
        index: 1,
        total: 2,
        caseId: 5,
        runId: 9,
        status: "passed",
      },
      { phase: "started", index: 2, total: 2, caseId: 6 },
      {
        phase: "finished",
        index: 2,
        total: 2,
        caseId: 6,
        runId: 10,
        status: "passed",
      },
      { phase: "done", index: 2, total: 2, cancelled: false },
    ]);
    expect(pages.every((p) => p.newCDPSession.mock.calls.length === 0)).toBe(
      true,
    );
    await expect(
      handler("uitest:runMany")(undefined, UID, { caseIds: [] }),
    ).rejects.toThrow();
    await expect(
      handler("uitest:runMany")(undefined, UID, { caseIds: ["5"] }),
    ).rejects.toThrow();
    expect(await handler("uitest:runManyCancel")(undefined, UID)).toEqual({
      cancelled: false,
    });
  });

  it("runMany：上一个用例收口（finishRun）之后才开下一个的浏览器上下文——顺序执行，不并发", async () => {
    stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [
      { id: 9 },
      { id: 10 },
    ]);

    await handler("uitest:runMany")(undefined, UID, { caseIds: [5, 6] });

    expect(
      prismaStub.testRun.create.mock.calls.map((c) => c[0]!.data.caseId),
    ).toEqual([5, 6]);
    // 第一次 finishRun（第一个用例收口）早于第二次 openEphemeral（第二个
    // 用例开跑）——并发的话第二个上下文会抢在第一个收口之前打开
    expect(prismaStub.testRun.update.mock.invocationCallOrder[0]).toBeLessThan(
      hostMock.openEphemeral.mock.invocationCallOrder[1],
    );
  });

  it("归属：runMany 里别人的/不存在的用例 id → 那一项记 error、不建运行行，后面的用例照跑（DR81）", async () => {
    const sends = captureBroadcast();
    stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [{ id: 9 }]);
    // 归属在 getCase 的 where 里（userId 取自 token，不取入参）：只有 6 查得到
    prismaStub.testCase.findFirst.mockImplementation(
      async (args: { where: { id: number; userId: number } }) =>
        args.where.id === 6 ? makeCaseRow({ id: 6 }) : null,
    );

    const items = await handler("uitest:runMany")(undefined, UID, {
      caseIds: [5, 6],
      // 渲染层塞进来的 userId 不参与归属：查用例用的是 token 解出的 UID
      userId: 999,
    });

    // 整批不 reject：拒绝被收进结果行，后面的 6 照跑
    expect(items).toEqual([
      { caseId: 5, status: "error", error: "用例不存在或无权访问" },
      { caseId: 6, status: "passed" },
    ]);
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 6, userId: UID },
    });
    // 没为 5 建运行行、没为它开浏览器：唯一一条运行行属于 6
    expect(
      prismaStub.testRun.create.mock.calls.map((c) => c[0]!.data.caseId),
    ).toEqual([6]);
    expect(hostMock.openEphemeral).toHaveBeenCalledTimes(1);
    // 5 没有运行行可指：它的 finished 事件不带 runId
    expect(batchProgress(sends)).toEqual([
      { phase: "started", index: 1, total: 2, caseId: 5 },
      { phase: "finished", index: 1, total: 2, caseId: 5, status: "error" },
      { phase: "started", index: 2, total: 2, caseId: 6 },
      {
        phase: "finished",
        index: 2,
        total: 2,
        caseId: 6,
        runId: 9,
        status: "passed",
      },
      { phase: "done", index: 2, total: 2, cancelled: false },
    ]);
  });

  it("runMany：caseIds 超过 500 个 → 明确报错，replay 一次都没调、槽位没被占；恰好 500 个放行", async () => {
    // 这一条直接测通道装配（uitest-ipc-batch.ts），replay 换成立即返回的
    // 替身：500 个用例走真重放要 500 次开浏览器/落库。userId 由 token 解出
    // 后原样交给 replay（归属在它里面按 userId 查用例）
    const replay = vi.fn(
      async (_userId: number, caseId: number): Promise<BatchReplayResult> => ({
        id: caseId + 100,
        status: "passed",
        error: null,
      }),
    );
    vi.mocked(handleUserMock).mockReset();
    registerUitestBatchIpc({ replay, emit: () => {} });

    const over = Array.from({ length: 501 }, (_, i) => i + 1);
    await expect(
      handler("uitest:runMany")(undefined, UID, { caseIds: over }),
    ).rejects.toThrow("一次最多操作 500 个用例");
    expect(replay).not.toHaveBeenCalled();
    // 被拒的请求不留下一个「进行中」的批量
    expect(await handler("uitest:runManyCancel")(undefined, UID)).toEqual({
      cancelled: false,
    });

    const caseIds = Array.from({ length: 500 }, (_, i) => i + 1);
    const items = await handler("uitest:runMany")(undefined, UID, { caseIds });
    expect(items).toHaveLength(500);
    expect(replay).toHaveBeenCalledTimes(500);
    expect(replay.mock.calls.every(([userId]) => userId === UID)).toBe(true);
    // userId 在这一层只用于日志：开始一条、结束一条（带结果分布）
    expect(logMock.info.mock.calls.map((c) => c[0])).toEqual([
      "uitest 批量运行开始（userId 3，500 个用例）",
      "uitest 批量运行结束（userId 3，通过 500、失败 0、异常 0、跳过 0）",
    ]);
  });

  it("进行中：再次发起被拒（已有批量运行在进行中）；runManyCancel 回 {cancelled:true}，手里这个跑完、余下记 skipped", async () => {
    const sends = captureBroadcast();
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testStepResult.create.mockResolvedValue(undefined);
    // 第一个用例停在开浏览器这一步，直到测试放行；之后的调用立即返回——
    // 停止没生效时第二个用例也会走到这里，让它跑完，测试才不会挂到超时
    let release: () => void = () => {};
    let opened = 0;
    hostMock.openEphemeral.mockImplementation(() => {
      opened += 1;
      const context = {
        page: makeFakePage(),
        close: vi.fn(async () => {}),
      };
      return opened === 1
        ? new Promise((resolve) => {
            release = () => resolve(context);
          })
        : Promise.resolve(context);
    });

    const pending = handler("uitest:runMany")(undefined, UID, {
      caseIds: [5, 6],
    });
    let items: unknown;
    try {
      await vi.waitFor(() =>
        expect(hostMock.openEphemeral).toHaveBeenCalledTimes(1),
      );
      await expect(
        handler("uitest:runMany")(undefined, UID, { caseIds: [7] }),
      ).rejects.toThrow("已有批量运行在进行中");
      expect(await handler("uitest:runManyCancel")(undefined, UID)).toEqual({
        cancelled: true,
      });
    } finally {
      // 断言失败也放行并等整批收口：不留一个「进行中」的批量给后面的用例
      release();
      items = await pending;
    }

    expect(items).toEqual([
      { caseId: 5, status: "passed" },
      { caseId: 6, status: "skipped" },
    ]);
    // 被拒的那次发起没碰到重放；手里这个照跑完；余下的没开浏览器
    expect(
      prismaStub.testRun.create.mock.calls.map((c) => c[0]!.data.caseId),
    ).toEqual([5]);
    expect(hostMock.openEphemeral).toHaveBeenCalledTimes(1);
    expect(batchProgress(sends).at(-1)).toEqual({
      phase: "done",
      index: 2,
      total: 2,
      cancelled: true,
    });
    // 整批已结束：停止通道回到 false
    expect(await handler("uitest:runManyCancel")(undefined, UID)).toEqual({
      cancelled: false,
    });
  });
});

/** DR 批3 Task 4（DR30/DR33 批 2 终审订正，P3-99）：运行中的逐步结果。
 *  replayCase 给 runTestSteps 的 onStep 把每条步骤结果推进主进程内存表
 *  （live-steps）并广播 uitest:stepFinished {runId, caseId}；运行结束（成败
 *  或重放中断）内层 finally 清表；uitest:runGet 在 run 仍 running 且内存表
 *  里有这个 run 时用内存行顶替库里的步骤行（screenshotPath 恒 null——截图
 *  跑完落库才有），否则回库里的行。落库 / trace / finishRun 计数不动
 *  （裁定 B3-1）。onStep 的驱动经 runnerOverride：替身 runner 在执行中读
 *  选项实参（lastOptions）直调 onStep——接线由 IPC 层给，这里不走真实步骤
 *  （真实 runner 的 onStep 调用面在 core runner.test）。 */
describe("运行中的逐步结果（DR 批3 Task 4：内存表 + uitest:stepFinished + runGet 顶替）", () => {
  const LIVE_RUN = 9;

  afterEach(() => {
    clearLiveSteps(LIVE_RUN);
  });

  /** 替身 runner：执行中经选项实参推进给定的步骤结果，返回同一组
   *  outcomes 让落库 / finishRun 照走；observe 在推进之后、返回之前调
   *  （运行进行中的观察点） */
  function emitDuringRun(outcomes: StepOutcome[], observe?: () => void) {
    runnerOverride.next = async () => {
      const opts = runnerOverride.lastOptions as {
        onStep?: (o: StepOutcome) => void;
      };
      for (const o of outcomes) opts.onStep?.(o);
      observe?.();
      return {
        status: (outcomes.some((o) => o.status === "failed")
          ? "failed"
          : "passed") as "passed" | "failed",
        outcomes,
      };
    };
  }

  it("replayCase：onStep 每调一次推进一行、广播一条 uitest:stepFinished {runId, caseId}", async () => {
    const sends = captureBroadcast();
    stubHappyPath();
    let during: LiveStepRow[] | null = null;
    emitDuringRun(
      [
        { index: 0, kind: "goto", status: "passed", durationMs: 5 },
        {
          index: 1,
          kind: "act",
          action: "click",
          status: "failed",
          detail: "元素不可见",
          durationMs: 9,
        },
      ],
      () => {
        during = readLiveSteps(LIVE_RUN);
      },
    );

    await replayCase(UID, 5);

    // 运行进行中：两行，字段取自 outcome；内存行永远没有截图与 diff
    expect(during).not.toBeNull();
    expect(
      during!.map((r) => [
        r.id,
        r.runId,
        r.stepIndex,
        r.stepKind,
        r.action,
        r.status,
        r.detail,
        r.durationMs,
        r.screenshotPath,
        r.diffImageRelPath,
      ]),
    ).toEqual([
      [1, 9, 0, "goto", null, "passed", null, 5, null, null],
      [2, 9, 1, "act", "click", "failed", "元素不可见", 9, null, null],
    ]);
    // 事件时序：runStarted → 每条步骤结果一条 stepFinished → runFinished
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      { channel: "uitest:stepFinished", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "failed" },
      },
    ]);
  });

  it("运行结束清掉：替身 runner 返回、run 收口后 readLiveSteps(runId) 是 null", async () => {
    stubHappyPath();
    let during: LiveStepRow[] | null = null;
    emitDuringRun(
      [{ index: 0, kind: "goto", status: "passed", durationMs: 1 }],
      () => {
        during = readLiveSteps(LIVE_RUN);
      },
    );

    await replayCase(UID, 5);

    // 运行中确实推进过（否则下面的 null 没有判别力）
    expect(during).toHaveLength(1);
    expect(readLiveSteps(LIVE_RUN)).toBeNull();
  });

  it("中断也清掉：openEphemeral 之后的环节抛错（重放中断收口）→ 同样是 null", async () => {
    stubHappyPath();
    let during: LiveStepRow[] | null = null;
    emitDuringRun(
      [{ index: 0, kind: "goto", status: "passed", durationMs: 1 }],
      () => {
        during = readLiveSteps(LIVE_RUN);
      },
    );
    // 落库中断（既有「createRun 后落库中断」用例同款）→ catch 收口后上抛
    prismaStub.testStepResult.create.mockRejectedValue(new Error("db locked"));

    await expect(replayCase(UID, 5)).rejects.toThrow("db locked");

    expect(during).toHaveLength(1);
    expect(readLiveSteps(LIVE_RUN)).toBeNull();
    // 走的是「重放中断」收口（不是正常 finishRun）
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: LIVE_RUN },
      data: expect.objectContaining({
        status: "error",
        error: expect.stringContaining("重放中断"),
      }),
      select: { caseId: true },
    });
  });

  /** 库里的一行 testStepResult（跑完落库的形态：库行 id、带截图相对路径与复核结论两列） */
  const DB_STEP_ROW = {
    id: 41,
    runId: 9,
    stepIndex: 0,
    stepKind: "goto",
    action: null,
    status: "passed",
    detail: null,
    durationMs: 3,
    screenshotPath: "uitest/runs/9/step-0.png",
    diffImageRelPath: null,
    // v24（uitest AI 判定批）复核结论两列——跑完且复核过的库行带着它们
    //（13 列齐，与 schema.prisma 的 testStepResult 同形）
    reviewStatus: "agrees",
    reviewText: "页面与基线一致",
    startedAt: new Date("2026-12-21T10:00:00.000Z"),
  };

  /** getRunWithSteps 三段桩：run 9（归 UID 的用例 5）的 run 状态与库里的
   *  步骤行 */
  function stubRunDetail(status: string, steps: unknown[]) {
    prismaStub.testRun.findUnique.mockResolvedValue({
      id: 9,
      caseId: 5,
      status,
    });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue(steps);
  }

  it("uitest:runGet：running 且内存里有行 → steps 是内存行（screenshotPath 恒 null），库里的行被顶替", async () => {
    stubRunDetail("running", [DB_STEP_ROW]);
    // 手工推进一条带截图 Buffer 的 outcome——内存行不留它
    pushLiveStep(LIVE_RUN, {
      index: 0,
      kind: "goto",
      status: "passed",
      durationMs: 3,
      screenshot: Buffer.from("png-bytes"),
    });

    const result = (await handler("uitest:runGet")(
      undefined,
      UID,
      LIVE_RUN,
    )) as { run: unknown; steps: LiveStepRow[] };

    expect(result.run).toEqual({ id: 9, caseId: 5, status: "running" });
    // 归属链照走（顶替在归属验证之后，不是绕开 getRunWithSteps）
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { id: true },
    });
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({
      id: 1,
      runId: 9,
      stepIndex: 0,
      stepKind: "goto",
      status: "passed",
      screenshotPath: null,
      diffImageRelPath: null,
    });
    expect("screenshot" in result.steps[0]!).toBe(false);
    // 不是库里那一行（库行 id 41、带截图路径）
    expect(result.steps[0]!.id).not.toBe(DB_STEP_ROW.id);
  });

  it("uitest:runGet：不是 running → 即使内存里有行（手工 pushLiveStep）也回库里的行", async () => {
    stubRunDetail("passed", [DB_STEP_ROW]);
    pushLiveStep(LIVE_RUN, {
      index: 0,
      kind: "goto",
      status: "passed",
      durationMs: 3,
    });

    const result = (await handler("uitest:runGet")(
      undefined,
      UID,
      LIVE_RUN,
    )) as { steps: unknown[] };

    expect(result.steps).toEqual([DB_STEP_ROW]);
  });

  it("uitest:runGet：running 但还没有任何步完成 → 回库里的行（空数组）", async () => {
    stubRunDetail("running", []);

    const result = (await handler("uitest:runGet")(
      undefined,
      UID,
      LIVE_RUN,
    )) as { steps: unknown[] };

    expect(result.steps).toEqual([]);
  });

  it("uitest:runGet：别人的 runId → 即使主进程内存表里有这个 runId 的行也回 null（归属先于顶替）", async () => {
    // run 9 归别人的用例：归属查询不命中 → getRunWithSteps 回 null
    stubRunDetail("running", [DB_STEP_ROW]);
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    // 内存表按 runId 分桶、不带归属——别人的 run 若正在跑，表里就有它的行
    pushLiveStep(LIVE_RUN, {
      index: 0,
      kind: "goto",
      status: "passed",
      durationMs: 3,
    });

    await expect(
      handler("uitest:runGet")(undefined, UID, LIVE_RUN),
    ).resolves.toBeNull();

    // 归属链照走（顶替在 getRunWithSteps 回 null 的早退之后，不是绕开它）
    expect(prismaStub.testRun.findUnique).toHaveBeenCalledWith({
      where: { id: LIVE_RUN },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { id: true },
    });
  });
});
