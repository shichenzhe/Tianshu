/**
 * UI 测试（uitest）域装配与 IPC（T9）：T5–T8 产物接进主进程。
 * - 工具组装配 installUitestTools：makeUitestTools 真实 deps（host 单例/
 *   repo/数据分组根/storageState 目录/CDP screencast 推送）经 registerTools
 *   注册（MCP 先例）——不走 tool-registry 静态 definitions：uitest.repo 的
 *   prisma 值引入会把建目录/连库副作用传染 registry 全部传递消费方
 *   （mcp-manager.test 等无 electron mock 的测试面即崩）；
 * - 浏览器宿主：launch 闭包接 playwright chromium.launch（headless 恒 true，
 *   executablePath/channel 二选一透传），resolveBinary 注入 binary-resolver
 *   （browsers.json 经 require.resolve("playwright-core/package.json") 的
 *   dirname 拼取——exports map 不含 browsers.json 子路径）；降级系统 Edge
 *   （source==="channel"）记 Winston warn；
 * - IPC 通道数照实况数（目录与本地字段七个、复制用例一个与用例运行统计
 *   一个在 uitest-ipc-organize.ts，批量运行两个在 uitest-ipc-batch.ts，跨
 *   用例的运行查询（uitest:runListAll）与清理旧记录（uitest:runPrune）两个
 *   在 uitest-ipc-runs.ts，详情页四个（uitest:caseVersions / caseVersionGet
 *   / caseRollback / harList，DR 批3 Task 5）在 uitest-ipc-case-detail.ts，
 *   概览一个（uitest:overview，DR 批4 Task 3）在 uitest-ipc-overview.ts，
 *   失败诊断一个（uitest:aiDiagnose，AI 判定批 3 AJ18）在
 *   uitest-ipc-diagnose.ts，都由本文件末尾转调注册；
 *   handleUser userId）：
 *   CRUD 直通
 *   repo（caseCreate 多收目录与优先级两个可选键，DR 批1 Task 5 / DR67——目录
 *   给了先过归属 DR66；caseUpdate 多收 configJson，DR 批3 Task 5 / DR45——
 *   字符串先过 core 的 parseCaseConfig、不合法原样报错，null=清配置）；
 *   runGet 走 getRunWithSteps（归属内含）；traceRead（工程版批 5 EN13）同归属
 *   形态读 runs/<runId>/trace.json（replayCase run 终态经 core
 *   buildUitestTrace 组装落盘——落盘失败吞错记日志不掩 run 结论；旧
 *   run 无档/损坏宽容 {trace:null}）；screenshotRead 先 runGet 验归属 + 截图
 *   路径限定数据根下两个域内——uitest/runs/<runId>/（绑当次 runId，拼绝对
 *   路径后前缀校验，防 ../ 穿越与跨 run 越权读取；diff 图同在本域）与
 *   uitest/baselines/<run.caseId>/（三期 R27 扩基线域，绑当 run 所属用例
 *   ——C1 同款绑定）；runCase 重放（无会话场景）：getCase → createRun(replay)
 *   → openEphemeral → runTestSteps → 步骤结果整批落库（runTestSteps 返回后
 *   persistUitestOutcomes 一次写入）→ finishRun → run 摘要（三期 R40：
 *   openEphemeral 前按用例行 credentialId ?? relPath 解析登录态，vault 解封
 *   经临时文件，finally 删；
 *   三期 Task 6：runTestSteps 注入真实文件 IO 的视觉 ctx——基线/ diff 落盘
 *   + saveDiff 相对路径经 persist 面入 testStepResult.diffImageRelPath）；
 *   DR 批3 Task 3：位置参数从四个变五个——第五个 harName（DR46 / DR67，HAR
 *   回放只传文件名，路径由主进程拼、归属先于文件系统，见
 *   resolveRunCaseHarInput）；用例配置开了 stepScreenshots 时 runTestSteps
 *   透传每步截图（DR75）；DR 批3 Task 4（DR30/DR33）：runTestSteps 的
 *   onStep 把每条步骤结果推进主进程内存表（live-steps）并广播
 *   uitest:stepFinished，运行结束（成败或重放中断）清表；runGet 在 run
 *   仍 running 且内存表里有行时用内存行顶替库里的步骤行（截图与 diff
 *   跑完落库才有——落库口径不动，裁定 B3-1）；
 *   AI 判定批 4（AJ27，spec 2026-12-31-uitest-llm-judgment §5.4）：
 *   replayCase 装配 AI 断言 judge（expect matcher=ai 步的判定端口——
 *   makeUitestJudge 三态：总闸关恒 fail 指引 / 总闸开 assertModelId 真
 *   模型链 / unavailable 恒 fail 指引带原因；E2E env 注入缝
 *   TIANSHU_E2E_AI_JUDGE_RESPONSE 优先于总闸），每 replayCase 装配一次
 *   注入 runTestSteps opts.judge；uitest-tools 的 save_case 验证重放同
 *   语义经 installUitestTools 的 makeJudge deps 注入（该模块图不引
 *   prisma）；
 *   uitest:setBaseline（三期 R29①）：视觉步「设为新基线」——校验 run→用例
 *   归属 + 视觉步判定（快照对位 expect matcher:screenshot，双层 gating 的
 *   IPC 侧）后复制该步视口 actual 覆盖基线；createRun 后落库中断
 *   best-effort error 收口
 *   （T8 修法：runId 已落行 → finishRun error）；runStarted 事件恒发
 *   （DR 批1 DR68）；observe 缺省 true（R21）时另开 runId 维度 CDP
 *   screencast 帧流随 run 启停（二期 T4——帧流仍只在 observe 开）。
 * - 选取本机文件通道（PA 批 4b Task 7）：uitest:pickUploadFiles 不收入参——
 *   主进程开文件对话框并读文件（upload-pick 纯逻辑：超限/读不了进
 *   rejected），渲染层只拿到读好的内容、传不了路径（不给 AI 开放读取
 *   本机任意路径的能力）。
 * - 录制四通道（第二批 Task 4，spec R20/R21）：RecorderHost 单例装配
 *   （独立 headed 实例，launch 闭包透传 opts.headless + 注入
 *   resolveBinaryForHost）+ 三回调转事件广播（recordStep/recordStatus/
 *   pickResult 复用 sendScreencastFrame 面）；recordStart 凭据登录态复用
 *   单份 resolveStorageState（解封失败拒录——透传 throw 不 start），tmp
 *   清扫挂会话终结/替换；record 通道 FIFO 串行链（stop 撞在途 start 收口）；
 * - locale 装配（locale 功能批）：uitest.locale option 行（auto 缺省/具体
 *   BCP-47）经 currentUitestLocale 在每次开 context 前现读现解析（读库
 *   异常降级 app.getLocale()），replayCase/recordStart/installUitestTools
 *   三装配面同源透传 host——option 改动后下一次开 context 即生效。
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  access,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import { chromium, type Page } from "playwright-core";
import {
  baselineFileName,
  buildUitestTrace,
  harToNetMocks,
  makePlaywrightDriver,
  mergeVars,
  parseCaseConfig,
  parseSteps,
  runTestSteps,
  stepsHaveAiExpect,
  stepsUseFrames,
  type PlaywrightPageLike,
  type UitestCaseConfig,
  type UitestNetMock,
  type UitestStep,
  type UitestTrace,
  type UitestUploadPickResult,
  type VisualContext,
} from "@tianshu/core";
import { ENDPOINTS, UITEST_FRAMES_CAPABILITY } from "@tianshu/protocol";
import { handleUser } from "../../../commons/ipc-user";
import Log from "../../../commons/Log";
import prisma from "../../../commons/prisma-client";
import {
  appDataHome,
  uitestBaselinesDir,
  uitestBrowserDir,
  uitestHarDir,
  uitestRunsDir,
  uitestStorageStatesDir,
} from "../../../commons/paths";
import {
  serverConnections,
  type ConnectionRegistry,
} from "../../console/connections";
import { registerTools } from "../agent/tool-registry";
import { assertUrl } from "../../security/assert-url";
import {
  describeCause,
  optionalIntId,
  optionalString,
  requireIntId,
  requireNonEmptyString,
  requirePriority,
} from "./ipc-args";
import UitestRepo from "./uitest.repo";
import { makeUitestJudge } from "./uitest-ai-model";
import { CONTEXT_VIEWPORT, UitestHost } from "./uitest-browser";
import { sanitizeSpecSaveName } from "./spec-save";
import { readUploadFiles } from "./upload-pick";
import { runDurationMs } from "./run-duration";
import { harCaseDir, resolveHarReplayInput } from "./har-files";
import {
  failureCategoryOf,
  makeUitestTools,
  persistUitestOutcomes,
} from "./uitest-tools";
import { registerUitestOrganizeIpc } from "./uitest-ipc-organize";
import { registerUitestBatchIpc } from "./uitest-ipc-batch";
import { registerUitestRunsIpc } from "./uitest-ipc-runs";
import { registerUitestCaseDetailIpc } from "./uitest-ipc-case-detail";
import { registerUitestOverviewIpc } from "./uitest-ipc-overview";
import { registerUitestDiagnoseIpc } from "./uitest-ipc-diagnose";
import type { BatchProgressEvent } from "./case-batch-run";
import {
  resolveStorageState,
  CREDENTIAL_FIELD,
  type ResolvedStorageState,
} from "./uitest-storage-state";
import { sealSecret } from "../../security/secret-field";
import {
  startScreencast,
  type CdpSessionLike,
  type ScreencastHandle,
} from "./uitest-screencast";
import {
  resolveChromiumBinary,
  type BinaryResolution,
} from "./binary-resolver";
import {
  RecorderHost,
  type PickKind,
  type PickResult,
  type RecorderStatus,
} from "./recorder/recorder-host";
import { readUitestLocale } from "./uitest-locale";
import { clearLiveSteps, pushLiveStep, readLiveSteps } from "./live-steps";
// AJ15（批 2）：复核派发直传的步结果行契约——type-only（编译期擦除，
// 闸关时连 uitest-review 模块都不加载的零成本不变式不受影响；该模块不
// import 本文件，无环）
import type { UitestRunStepRow } from "./uitest-review";

const nodeRequire = createRequire(import.meta.url);

/** spec 导出内容长度上限：10MB 字符（file:saveDataUrl media-export
 *  10MB 先例同款；uitest:exportSpec 消费，超限 SPEC_EXPORT_TOO_LARGE
 *  拒绝——渲染层 mapIpcError 映射友好文案） */
export const SPEC_EXPORT_MAX_LENGTH = 10 * 1024 * 1024;

/** browsers.json 的 chromium 条目（binary-resolver 判定本地已装依据：
 *  revision 定安装目录名 + browserVersion 定 CFT 下载 URL）。require.
 *  resolve("playwright-core/package.json") 后拼同名 browsers.json
 *  ——playwright-core 1.65.1 的 exports map 不含该子路径，直接 resolve
 *  子路径会失败（T6 交接实测）。 */
export function readChromiumRevision(): {
  revision: string;
  browserVersion: string;
} {
  const dir = path.dirname(nodeRequire.resolve("playwright-core/package.json"));
  const browsers = JSON.parse(
    readFileSync(path.join(dir, "browsers.json"), "utf8"),
  ) as {
    browsers: Array<{ name: string; revision: string; browserVersion: string }>;
  };
  const entry = browsers.browsers.find((b) => b.name === "chromium");
  if (!entry) {
    throw new Error("playwright-core browsers.json 缺 chromium 条目");
  }
  return { revision: entry.revision, browserVersion: entry.browserVersion };
}

/** chromium 解析结果的日志文案（resolveBinaryForHost 的留痕）。降级文案点明
 *  全部来路：首启下载失败、本地未装，以及本地缓存判坏（伴随文件缺 / 清单外
 *  缺失）后重下未成、或伴随文件检查出错（台账 P2 清偿批 1 整批终审修复 B1） */
const CHROMIUM_FALLBACK_LOG =
  "uitest chromium 不可用（首启下载失败、本地未装、本地缓存判坏后重下未成或检查出错），已降级系统 Edge（channel msedge）";
/** downloaded 的留痕：可能是首装，也可能是本地缓存判坏后的重下——后者不记
 *  一笔就无从得知「上次还好好的缓存被删掉重下过」（措辞对齐无头端
 *  uitest-executor.service 的那条） */
const CHROMIUM_DOWNLOADED_LOG =
  "uitest chromium 下载就位（可能是首装，也可能是本地缓存判坏后重下）";

/** 解析结果留痕：降级系统 Edge 记 warn（不注则 msedge 降级静默消失——T6
 *  review 点名）；downloaded 记 info；cached 静默。单独成函数——让
 *  resolveBinaryForHost 保持 20 行内 */
function logBinaryResolution(resolution: BinaryResolution): void {
  if (resolution.source === "channel") {
    Log.warn(CHROMIUM_FALLBACK_LOG);
  } else if (resolution.source === "downloaded") {
    Log.info(CHROMIUM_DOWNLOADED_LOG);
  }
}

/** 在途的解析（台账 P3-277）：录制器（RecorderHost）与测试宿主（UitestHost）
 *  各自有并发去重（startPromise / launchPromise 备忘录）但互不相识，冷缓存
 *  并发首启时各调一次本入口、共用同一个安装目录——原先各下载一份、归位
 *  清场交错。落定即清（finally）；不缓存落定结果——缓存好不好由
 *  binary-resolver 每次现判（缓存判坏后的自愈要在下一次解析里生效）。 */
let inflightResolution: Promise<BinaryResolution> | null = null;

/** chromium 解析闭包（UitestHost.resolveBinary 注入）：cached/downloaded 直
 *  用，降级系统 Edge 记 warn、downloaded 记 info（见 logBinaryResolution）。
 *  在途共享：上一次解析还没落定时再调用，拿到的是同一个 promise（见
 *  inflightResolution）。导出供单测钉住 warn / info 分支
 *  （vector-index toUnpackedIfPresent 先例）。 */
export function resolveBinaryForHost(): Promise<BinaryResolution> {
  inflightResolution ??= resolveAndLogBinary().finally(() => {
    inflightResolution = null;
  });
  return inflightResolution;
}

/** 解析 + 留痕（原 resolveBinaryForHost 函数体；在途共享登记在其外） */
async function resolveAndLogBinary(): Promise<BinaryResolution> {
  const resolution = await resolveChromiumBinary({
    browsersJson: readChromiumRevision(),
    platform: process.platform,
    installDir: uitestBrowserDir(),
    fetchImpl: async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`chromium 下载失败 HTTP ${res.status}`);
      return res.arrayBuffer();
    },
    existsImpl: async (p) => existsSync(p),
    // 下载超时兜底（2026-12-07 事故：网络对 CDN 挂死 + fetch 无超时 =
    // 重放永久卡死）——超时进 binary-resolver 既有 catch 降级 Edge
    downloadTimeoutMs: 120_000,
  });
  logBinaryResolution(resolution);
  return resolution;
}

/** 宿主单例：会话 context 与重放临时 context 共享同一 browser 进程 */
let hostSingleton: UitestHost | null = null;

/** 测试浏览器 locale 现读（locale 功能批）：每次开 context 前由调用方
 *  现读现解析（option 行 uitest.locale：auto/非法 → app.getLocale()，
 *  具体值直通——readUitestLocale 单份收口，读库异常降级跟随系统）——
 *  host 是长生命周期单例，option 改动后下一次 openSession/openEphemeral/
 *  recordStart 即生效，无需重启。 */
function currentUitestLocale(): Promise<string> {
  return readUitestLocale(prisma.option, app.getLocale());
}

export function uitestHost(): UitestHost {
  hostSingleton ??= new UitestHost({
    // executablePath/channel 由 host 按 resolveBinary 结果二选一透传；
    // headless 恒 true（观察走 CDP screencast 帧流，不开有头窗）
    launch: (opts) =>
      chromium.launch({
        ...(opts.executablePath !== undefined
          ? { executablePath: opts.executablePath }
          : {}),
        ...(opts.channel !== undefined ? { channel: opts.channel } : {}),
        headless: true,
      }),
    resolveBinary: resolveBinaryForHost,
  });
  return hostSingleton;
}

/** screencast 帧与 runStarted/runFinished 事件推渲染层：主窗
 *  webContents.send（file-write-ipc 广播先例，isDestroyed 守卫 + 单窗失败
 *  不阻断其余）。第二批 Task 4 起录制三名事件（uitest:recordStep/
 *  recordStatus/pickResult）复用本函数面——裁定沿用不改名，channel 联合
 *  与 payload 联合同步扩（渲染层契约载荷逐字：{step}/{status, error?}/
 *  {result}）；第三批 spec §3-5 起 recordStep/recordStatus 增可选 caseId
 *  （「有则带」——渲染层按本例过滤防多详情页串写）；DR 批1 Task 8 起批量
 *  运行进度 uitest:batchProgress（载荷 BatchProgressEvent：started /
 *  finished / done 三相）同样复用本函数面；DR 批3 Task 4 起逐步结果
 *  uitest:stepFinished（载荷 {runId, caseId}，每条步骤结果推进内存表后
 *  广播一次）同复用——通道联合与 payload 联合同步扩；批 2 Task 2（AJ15）
 *  起复核完成广播 uitest:reviewUpdated（载荷 {runId, caseId} 复用
 *  stepFinished 的现成臂——通知面，通道联合同步扩；白名单登记在 Task 3） */
function sendScreencastFrame(
  channel:
    | "uitest:screencastFrame"
    | "uitest:runStarted"
    | "uitest:runFinished"
    | "uitest:stepFinished"
    | "uitest:recordStep"
    | "uitest:recordStatus"
    | "uitest:pickResult"
    | "uitest:batchProgress"
    | "uitest:reviewUpdated",
  payload:
    | { sessionId?: number; runId?: number; jpegBase64: string }
    | { runId: number; caseId: number }
    | { runId: number; caseId: number; status: "passed" | "failed" | "error" }
    | { step: UitestStep; caseId?: number }
    | { status: RecorderStatus; error?: string; caseId?: number }
    | { result: PickResult }
    | BatchProgressEvent,
): void {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      try {
        win.webContents.send(channel, payload);
      } catch {
        // 单窗发送失败（半销毁等）不阻断其余窗口
      }
    }
  } catch {
    // 无窗可播（如测试环境未提供 BrowserWindow）：静默
  }
}

// —— 录制宿主装配（第二批 Task 4，spec R15/R19/R20/R21）——————————————
// 与执行宿主 hostSingleton 完全隔离的独立 headed 实例（R15）：launch 闭包
// 为执行宿主形态的反写——headless 不硬编码，透传 host 给的 opts.headless
// （RecorderHost 恒传 false，R15 headed 铁律）；resolveBinary 注入同一
// resolveBinaryForHost（cached/downloaded/系统 Edge 降级同链）；三回调转
// sendScreencastFrame 广播（渲染层 Task 5 消费契约）。onStatus 先 void
// maybeCleanupStorage()：会话终结（stopped/failed）即回收当前登录态临时
// 文件（started 时 newContext 已消费 storageState，回收无副作用——tmp
// 明文不驻盘长存，R21 登录态清扫）

/** IPC 层持有的当前录制会话登录态（tmp 清扫账本）：recordStart 解析产物，
 *  会话终结（recordStop / host stopped/failed 回调）或替换会话时回收 */
let currentStorage: ResolvedStorageState | null = null;

async function maybeCleanupStorage(): Promise<void> {
  const storage = currentStorage;
  currentStorage = null;
  await storage?.cleanup();
}

/** record 通道 FIFO 串行链（server executor promise 链锁先例的桌面迷你
 *  形态）：recordStart/recordStop 排队执行——收口 stop 撞在途 start 的
 *  「停丢」窄窗（stop 抢先返回、start 随后完成重开致停不掉）；链吞前序
 *  失败（then(run, run)），reject 只回传给当次调用方 */
let recordOpChain: Promise<unknown> = Promise.resolve();

function runRecordOp<T>(run: () => Promise<T>): Promise<T> {
  const op = recordOpChain.then(run, run);
  recordOpChain = op.catch(() => {});
  return op;
}

/** 录制宿主单例（模块级，与 hostSingleton 并列；同一时刻至多一个录制
 *  会话由 host 内部保证——R19） */
let recorderSingleton: RecorderHost | null = null;

/** 录制广播附带的会话 caseId（第三批 spec §3-5）：host 会话记忆，
 *  「有则带」——空白拾取会话与已终结会话（stopped/failed 广播时点
 *  session 已摘除）不带键 */
function broadcastCaseId(): { caseId?: number } {
  const caseId = recorderSingleton?.currentCaseId();
  return caseId !== undefined ? { caseId } : {};
}

export function recorderHost(): RecorderHost {
  recorderSingleton ??= new RecorderHost({
    launch: (opts) =>
      chromium.launch({
        ...(opts.executablePath !== undefined
          ? { executablePath: opts.executablePath }
          : {}),
        ...(opts.channel !== undefined ? { channel: opts.channel } : {}),
        headless: opts.headless,
      }),
    resolveBinary: resolveBinaryForHost,
    onStep: (step) =>
      sendScreencastFrame("uitest:recordStep", {
        step,
        ...broadcastCaseId(),
      }),
    onStatus: (status, error) => {
      // tmp 清扫吞错（final 顺手 #11）：Windows EBUSY 等清理失败不应
      // 拒绝 onStatus 后续广播（.catch 显式未处理拒绝面）
      void maybeCleanupStorage().catch(() => {});
      sendScreencastFrame("uitest:recordStatus", {
        status,
        ...(error !== undefined ? { error } : {}),
        ...broadcastCaseId(),
      });
    },
    onPickResult: (result) =>
      sendScreencastFrame("uitest:pickResult", { result }),
  });
  return recorderSingleton;
}

/** CDP 会话薄壳：host 吐出的 page 即完整 playwright Page（core 裁剪面无
 *  context），装配处转型还原后开 CDP 会话（T8 交接注记） */
const newCdp = async (page: PlaywrightPageLike): Promise<CdpSessionLike> => {
  const full = page as Page;
  const session = await full.context().newCDPSession(full);
  return session as unknown as CdpSessionLike;
};

/** 工具组注册（Application 装配调一次；registerTools 写时复制并入
 *  registry——B2 T1 快照化后消费面经 getDefinitions 快照即取即用，chat 侧
 *  collectToolDefinitions 运行期消费） */
export function installUitestTools(): void {
  registerTools(
    makeUitestTools({
      host: uitestHost(),
      repo: UitestRepo,
      // 数据分组根：repo 内部自拼 uitest/runs、uitest/session 子树——传
      // uitestRunsDir() 会双拼（T8 报告裁定 1）
      shotsRootDir: appDataHome,
      storageStatesDir: uitestStorageStatesDir,
      // 视觉基线目录（三期 R25）：save_case 捕获模式 ctx 落基线图
      baselinesDir: uitestBaselinesDir,
      // HAR 录制目录（工程版批 3 EN10）：uitest_har 工具列/读批 2 录制产物
      harDir: uitestHarDir,
      startScreencastFn: startScreencast,
      newCdp,
      sendFrame: sendScreencastFrame,
      // locale 现读面（locale 功能批）：uitest_open/save_case 开 context 前
      // 现读现传（同 replayCase/recordStart 一源）
      resolveLocale: currentUitestLocale,
      // 批 4（AJ27）：save_case 验证重放的 AI 断言 judge 装配——deps 注入
      //（resolveLocale 同款先例：uitest-tools 模块图不引 prisma/langchain，
      // 真装配在此闭包注入）；ai 步判定语义与 replayCase 同一份
      // makeUitestJudge（总闸双态 + assertModelId + E2E env 注入缝都在里面）
      makeJudge: (userId, caseId, caseRow) =>
        makeUitestJudge(userId, caseId, caseRow, { db: prisma }),
    }),
  );
}

/** IO 异常是否 ENOENT（基线缺失判定的窄口径——其余 IO 异常不静默吞） */
function isEnoent(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/** 旧名形状请求的新名候选探测（EN12 批 4，Task 3 review P1-2 + Task 5
 *  P2）：叶名须为严格旧名形状 step-<n>.png（锚定叶名与步号，防通配越权/
 *  错配他步），同目录取 step-<n>@<w>x<h>.png 中 mtime 最新者返回；无候选
 *  返回 null（调用侧回落旧名直读，miss 时原错误口径）。多 viewport 并存
 *  取最新=预览近似语义——仅 screenshotRead 展示面消费（新名候选优先→
 *  无候选旧名直读），执行面比对走 loadBaseline 读侧回退不经此处。内部
 *  任何 IO 异常吞回 null（回退失败回落原读取错误口径）。 */
async function newestViewportBaseline(
  legacyAbs: string,
): Promise<Buffer | null> {
  const matched = /^step-(\d+)\.png$/.exec(path.basename(legacyAbs));
  if (!matched) return null;
  const dir = path.dirname(legacyAbs);
  const viewportShape = new RegExp(`^step-${matched[1]}@\\d+x\\d+\\.png$`);
  try {
    let newest: { file: string; mtimeMs: number } | null = null;
    for (const entry of await readdir(dir)) {
      if (!viewportShape.test(entry)) continue;
      const st = await stat(path.join(dir, entry));
      if (newest === null || st.mtimeMs > newest.mtimeMs) {
        newest = { file: path.join(dir, entry), mtimeMs: st.mtimeMs };
      }
    }
    return newest === null ? null : await readFile(newest.file);
  } catch {
    return null;
  }
}

/**
 * 重放视觉 ctx（三期 Task 6，R25/R26/R27）：真实文件 IO 实现 core
 * VisualContext——基线落 uitest/baselines/<caseId>/step-<n>@<w>x<h>.png
 * （存在即基线），diff 落 uitest/runs/<runId>/step-<n>-diff.png；saveDiff
 * 成功后按步收集相对路径，persist 面经 diffImageRelPathByStep 落
 * testStepResult.diffImageRelPath（视觉步 actual 视口图归档 screenshotPath
 * 在 persist 侧，R29①「设为新基线」数据源）。loadBaseline：文件不存在 →
 * null（首跑捕获语义 R26）；其余 IO 异常上抛（core 转步 failed——不静默
 * 重捕获覆盖既有基线）。
 * 工程版批 4（EN12 多 viewport）：基线文件名带 viewport 归属
 * （step-<n>@<w>x<h>.png，单源 core baselineFileName）——写侧一律落新名；
 * 读侧新名 miss → 旧名 step-<n>.png 回退（批 4 前捕获的老基线零迁移），
 * viewport 实参来自 cfg?.viewport ?? CONTEXT_VIEWPORT（与 openEphemeral
 * 同源同值，裁定 6）。
 */
function makeReplayVisual(
  caseId: number,
  runId: number,
  viewport: { width: number; height: number },
): VisualContext & { diffByStep: ReadonlyMap<number, string> } {
  const diffByStep = new Map<number, string>();
  const baselinePath = (stepIndex: number): string =>
    path.join(
      uitestBaselinesDir(),
      String(caseId),
      baselineFileName(stepIndex, viewport),
    );
  const legacyBaselinePath = (stepIndex: number): string =>
    path.join(uitestBaselinesDir(), String(caseId), `step-${stepIndex}.png`);
  return {
    loadBaseline: async (stepIndex) => {
      try {
        return readFileSync(baselinePath(stepIndex));
      } catch (cause) {
        if (!isEnoent(cause)) throw cause;
      }
      try {
        // 老基线零迁移回退（EN12）：批 4 前捕获的基线无 viewport 归属
        return readFileSync(legacyBaselinePath(stepIndex));
      } catch (cause) {
        if (isEnoent(cause)) return null;
        throw cause;
      }
    },
    saveBaseline: async (stepIndex, png) => {
      mkdirSync(path.dirname(baselinePath(stepIndex)), { recursive: true });
      writeFileSync(baselinePath(stepIndex), png);
    },
    saveDiff: async (stepIndex, diffPng) => {
      const rel = `uitest/runs/${runId}/step-${stepIndex}-diff.png`;
      mkdirSync(path.join(uitestRunsDir(), String(runId)), {
        recursive: true,
      });
      writeFileSync(
        path.join(uitestRunsDir(), String(runId), `step-${stepIndex}-diff.png`),
        diffPng,
      );
      diffByStep.set(stepIndex, rel);
    },
    diffByStep,
  };
}

/** 中心 get 端点 query 路径（casePull 的 server 面=get 端点，不另设通道
 *  ——T2 protocol 裁定；id encodeURIComponent 防 query 串注入） */
function centralGetPath(centralCaseId: string): string {
  return `${ENDPOINTS.caseLibrary.get}?id=${encodeURIComponent(centralCaseId)}`;
}

/** 团队凭据 get 端点 query 路径（blob 面服务端点，仅主进程编排直调——
 *  R77/R82，渲染层无此通道）；id encodeURIComponent 防 query 串注入 */
function vaultGetPath(teamCredentialId: string): string {
  return `${ENDPOINTS.vault.get}?id=${encodeURIComponent(teamCredentialId)}`;
}

/** 中心用例库 remote 信封拆封：success=false / 非协议形状上抛（message
 *  原文透传——编排层不吞不改；409 恰三键载荷信封只在 update/rollback
 *  直通通道出现，由渲染层 CaseLibraryApi 消费）。remote 失败即短路——
 *  编排「先远端后本地」，失败窗口本地零半写。信封不成功又不带 message 时
 *  用兜底文案：缺省「团队用例库<action>失败」；与用例库无关的调用点（FG 批
 *  的 GET info 能力探测）经 fallbackCopy 另给（整批终审 M-5） */
function requireCentralData<T>(
  envelope: { status: number; body: unknown } | undefined,
  action: string,
  fallbackCopy = `团队用例库${action}失败`,
): T {
  const wire = envelope?.body as
    { success?: unknown; data?: unknown; message?: unknown } | undefined;
  if (!wire || typeof wire !== "object" || wire.success !== true) {
    throw new Error(
      typeof wire?.message === "string" && wire.message
        ? wire.message
        : fallbackCopy,
    );
  }
  return wire.data as T;
}

/** FG 批（混版本能力门控，台账 P2-9）发布口守卫：带 frames 的用例发出前，
 *  确认目标服务端认得 frames——旧服务端 / 陈旧 core dist 会把 frames 静默
 *  剥掉、步骤落到主 frame，可能假绿。能力恒经 GET info 现取、不读连接
 *  注册表：直连传输的能力清单来自后台 SSE 的首帧，与首个请求并发——空闲
 *  连接此刻注册表里可能还是空的，会把「还没协商」误判成「不支持」。
 *  fail-closed：请求失败原样上抛；回包不成形（缺 capabilities / 不是数组）
 *  或清单里没有 uitestFrames 一律按不支持抛——宁可不发（拒绝可见），不冒
 *  假绿。调用方保证调用点在凭据上传之前（拒发不留孤儿凭据 blob） */
async function assertTargetKeepsFrames(
  registry: ConnectionRegistry,
  connId: string,
): Promise<void> {
  const capabilities = await fetchRuntimeCapabilities(registry, connId);
  if (
    !Array.isArray(capabilities) ||
    !capabilities.includes(UITEST_FRAMES_CAPABILITY)
  ) {
    throw new Error(
      "当前服务端不支持 frame 定位（步骤的 frames）——请先升级服务端（或重建其 @tianshu/core）再发布这个用例",
    );
  }
}

/** 能力探测（assertTargetKeepsFrames 的取数半段）：GET info 的 capabilities。
 *  非粘性请求（整批终审 M-3）：registry.request 缺省粘性——显式 connId 即
 *  切为活动连接；探测只是只读 GET，拒发时不该顺手切走应用的活动连接
 *  （graphLibrary 四条只读 GET 同款，P-63）；发布请求本身照旧粘性（用户
 *  动作）。信封不成形且无 message 时兜底「读取服务端能力信息失败」——/info
 *  与用例库无关，不借 requireCentralData 缺省的「团队用例库…失败」（M-5） */
async function fetchRuntimeCapabilities(
  registry: ConnectionRegistry,
  connId: string,
): Promise<unknown> {
  const info = requireCentralData<{ capabilities?: unknown } | null>(
    await registry.request(connId, "GET", ENDPOINTS.info, undefined, {
      sticky: false,
    }),
    "能力协商",
    "读取服务端能力信息失败",
  );
  return info?.capabilities;
}

/** 团队凭据对齐账本（R83 对照值不落库——计划裁定「对齐即时比对，避免
 *  v6 之外再加列」）：`${userId}:${teamCredentialId}` → 该用户本机最近
 *  一次对齐到的中心版本。键含 userId（评审 F-1）：账本值是「机器观察到的
 *  版本」而非各用户本地行的真值——同机双账号若共享键，后对齐账号会把
 *  「已最新」快速路径错借给本地行落后的先到账号，静默用陈旧登录态。账本
 *  在 vaultGet 响应 upsert 落库成功后记账；进程重启清零 → 对照值缺失一律
 *  视为落后走刷新分支（vaultGet 幂等就地刷新，R41 同内容重密封无害——
 *  宁冗余一次也不冒陈旧登录态） */
const alignedTeamVersions = new Map<string, number>();

/** 中心凭据元数据块（R83 caseGet 载荷附带；lastRefreshedAt 不消费——
 *  对照以 version 单值为准） */
interface TeamCredentialMeta {
  ref: string;
  version: number;
}

/** 团队凭据对齐（pull/sync 统一「对齐到中心当前版」语义，R83）：
 * - 已持有且账本对照值一致（已最新）→ 零 vaultGet，仅回本地行 id 供挂接；
 * - 未持有/对照值缺失（重启）/中心 version 变化 → vaultGet（404=软删/
 *   竞态 → 跳过保留本地不落半成品）→ vaultList 查团队名（本地行命名=
 *   团队名，上传对话框缺省名回传同名团队凭据——按名 upsert 不 fork）→
 *   sealSecret 本机密封（CREDENTIAL_FIELD 不变）→ upsertCredentialFromTeam
 *   （新建/就地刷新 id 不变照 R41）→ 账本前进；
 * - vaultGet 失败（非 404）原样上抛——调用方保证此刻本地零写（先远端后
 *   本地，Review Focus 5「对齐失败不半写」）。
 * 返回 localCredentialId=对齐产物本地行 id（404 跳过时为既有持有行 id 或
 * null）；skipped=true 表示凭据面跳过（调用方回传 credentialSkipped 且不
 * 挂接——不清引用不中断） */
async function alignTeamCredential(
  registry: ConnectionRegistry,
  userId: number,
  connId: string,
  meta: TeamCredentialMeta,
  fallbackName: string,
): Promise<{ localCredentialId: number | null; skipped: boolean }> {
  const local = await UitestRepo.getCredentialByTeamId(userId, meta.ref);
  if (
    local &&
    alignedTeamVersions.get(`${userId}:${meta.ref}`) === meta.version
  ) {
    return { localCredentialId: local.id, skipped: false };
  }
  const envelope = await registry.request(
    connId,
    "GET",
    vaultGetPath(meta.ref),
  );
  if (envelope.status === 404) {
    // 软删/竞态：跳过+保留本地（不清引用不中断——用例仍可本地重放，R83）
    return { localCredentialId: local?.id ?? null, skipped: true };
  }
  const vault = requireCentralData<{
    plaintext: string;
    version: number;
    lastRefreshedAt: string;
  }>(envelope, "凭据拉取");
  const name = await teamCredentialName(
    registry,
    connId,
    meta.ref,
    fallbackName,
  );
  const sealed = await sealSecret(CREDENTIAL_FIELD, vault.plaintext);
  const upserted = await UitestRepo.upsertCredentialFromTeam(userId, {
    teamCredentialId: meta.ref,
    name,
    sealedBlob: sealed ?? vault.plaintext,
    version: vault.version,
  });
  alignedTeamVersions.set(`${userId}:${meta.ref}`, vault.version);
  return { localCredentialId: upserted.credentialId, skipped: false };
}

/** 团队凭据名查取（vaultList 元数据面）：本地团队派生行命名跟随团队名
 *  （重命名/追版后刷新名）；列表查无此 id（窄竞态）回退「团队凭据（<case
 *  名>）」占位——vaultGet 刚成功，此分支仅防御性保底 */
async function teamCredentialName(
  registry: ConnectionRegistry,
  connId: string,
  teamCredentialId: string,
  fallbackName: string,
): Promise<string> {
  const envelope = await registry.request(connId, "GET", ENDPOINTS.vault.list);
  const items = requireCentralData<Array<{ id: string; name: string }>>(
    envelope,
    "凭据列表",
  );
  return (
    items.find((item) => item.id === teamCredentialId)?.name ?? fallbackName
  );
}

/** 单 run 重放摘要（replayCase 返回面；工程版批 1 EN5 的 datasets/retry
 *  外围循环在多 run 间选优——见 replayCase 组装注释） */
interface ReplayRunSummary {
  id: number;
  status: "passed" | "failed" | "error";
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  error: string | null;
}

/** AJ15（批 2）：executeOnce 的内层返回——摘要与步结果行平行外透
 *  （摘要形状不动：replayCase 返回面契约零变化）；行是 persist 段写列
 *  的同一批内存行（executeOnce 内 tee 捕获，见 persist 调用处注释），
 *  在选组逻辑里与摘要成对覆盖/保留——bestSteps 即最终保留 run 的步
 *  结果行，复核派发直传它们（AJ9 签名：编排不查步表；重试轮与 dataset
 *  其他轮的行不在其中，天然不复核，裁定 6） */
interface ReplayOnceResult {
  summary: ReplayRunSummary;
  steps: UitestRunStepRow[];
}

/**
 * uitest:runCase 的 HAR 回放入参解析（DR 批3 Task 3，DR46 / DR67）：两个入参
 * （harReplayPath 路径形态——桌面 E2E 在用；harName 文件名形态——渲染层
 * 「运行 ▾」菜单用）合成一个回放路径，规则在 har-files.ts。给了 harName
 * 时先验用例归属、再碰文件系统：反过来的话，报错文案的差别（「HAR 文件
 * 不存在」对「用例不存在或无权访问」）会成为别人 HAR 文件的存在性探针；
 * 归属一律按 userId（仓库约定）。不给 harName 时不查行——既有
 * harReplayPath 面的调用次序逐字不变（归属由 replayCase 开头那次查行把关）
 */
async function resolveRunCaseHarInput(
  userId: number,
  caseId: number,
  harReplayPath: unknown,
  harName: unknown,
): Promise<string | undefined> {
  if (
    harName !== undefined &&
    (await UitestRepo.getCase(caseId, userId)) === null
  ) {
    throw new Error("用例不存在或无权访问");
  }
  return resolveHarReplayInput(caseId, harReplayPath, harName);
}

/** uitest:caseUpdate 的 configJson 入参（DR 批3 Task 5，DR45）：字符串或
 *  null（null=清配置回全缺省）；字符串先过 core 的 parseCaseConfig——不合法
 *  原样上抛（坏配置落库后要到重放时才炸，保存时就该报）；类型不对抛
 *  「configJson 必须为字符串或 null」。只校验不改写——落库的是渲染层给的
 *  原串 */
function requireCaseConfigJson(value: unknown): string | null {
  if (value !== null && typeof value !== "string") {
    throw new Error("configJson 必须为字符串或 null");
  }
  if (typeof value === "string") parseCaseConfig(value);
  return value;
}

/** runCase 重放主体（无会话场景，spec §6）：createRun(triggerType 缺省
 *  replay) → 独立临时 context 跑 runTestSteps → 步骤结果整批落库
 *  （runTestSteps 返回后 persistUitestOutcomes 一次写入，含失败步截图）→
 *  finishRun → 摘要；createRun 后任一环中断 best-effort 把 run 收口 error
 *  （防悬挂 running——R12 启动清扫只兜应用重启）。二期参数化（automation
 *  定时回归 T3 复用）：opts.triggerType 透传 createRun（schedule），IPC 面
 *  不传 opts 除 runStarted 恒发（DR 批1 DR68——事件与 observe 解耦，「开始
 *  运行」不取决于是否观察）外行为不变；createRun 后先推 uitest:runStarted
 *  {runId, caseId}（runId 先行，渲染层先挂观察区再收帧），observe=true 时
 *  再对 ephemeral page 开 CDP screencast 推 runId 帧（实时观察流，R21，
 *  spec §4；帧流只在 observe 时开——automation observe 与手动重放共用），
 *  执行完 finally stop；启动失败
 *  吞错不拖垮重放（照 T8 launchScreencast 口径，兜底 detach 已开会话）。
 *  三期 Task 1 完成事件：finishRun 后返回前广播 uitest:runFinished
 *  {runId, caseId, status}（status 与 finishRun 落库同源；重放中断 catch
 *  收口 error 同推）——与 observe 解耦，手动 runCase 与 automation
 *  executeUitestTask 双路径共用本函数自动覆盖（统一收口完成通知面）。
 *  三期 Task 4 读侧登录态（R40 一期欠账补建）：开临时 context 前按用例行
 *  credentialId ?? storageStateRelPath 解析（resolveStorageState 单份，
 *  save_case 验证重放同语义）——vault 命中解封落临时文件喂 context、
 *  finally 回收；解封失败/凭据缺失抛受控错误 → 本函数 catch 收口
 *  run=error（四期对齐 server 评审 I1，撤销三期匿名降级——基建故障
 *  不伪装登录墙 failed 污染台账/误触发 heal）。automation schedule
 *  触发同函数零分支自动继承。
 *  工程版批 1（Task 11，EN2/EN5/EN6 宿主接线）：configJson（EN1）驱动
 *  三层参数化——
 *  - vars（EN2）：runTestSteps 收 mergeVars(cfg.vars, datasetRow,
 *    opts.varsOverride)（后层胜；varsOverride 为 IPC/调度触发面入参）；
 *  - datasets（EN5）：非空数组每行展开一条独立 run（聚合不合并——各 run
 *    独立 createRun/finishRun；返回摘要取 failed 的那组，多组都失败取
 *    最后一组、首组是 error 时保持首组，没有 failed 取首组——选法全文见
 *    replayCase 末尾的组装注释，规格 §15 DR66 订正）；
 *  - retryCount（EN5）：单 run 执行函数外围重试循环——仅 failed 重试、
 *    error 不重试（基建故障重试无益）、上限 2（schema 面 zod 钳制），
 *    重试轮次经返回摘要 error 前缀「[retry 第N次]」留痕；每 attempt 全新
 *    run 行与 RUN_BUDGET_MS 预算；
 *  - viewport/timezone/locale（EN6）：openEphemeral 注入（locale 优先
 *    configJson，缺省回落 option 行现读值）；
 *  - stopOnFailure（EN1）：!== undefined 才落键透传（core 缺省 true）。
 *  工程版批 2（Task 5，EN7/EN8 宿主接线）：cfg.netMocks 透传
 *  runTestSteps opts（与可选入参 harReplayPath 的 HAR 转换条目合并——
 *  cfg 规则在前，HAR 条目不写回用例 configJson，批内裁定 5）；
 *  cfg.harReplay 开 → openEphemeral 注入 recordHarPath
 *  （uitest/har/<caseId>/<ts>.har，context close 落盘、写前 mkdirp），
 *  录制未落盘 Log.warn 留痕（close 链吞错的可观测面，不改 run 结论）。
 *  DR 批3 Task 3（DR75）：cfg.stepScreenshots === true 时给 runTestSteps
 *  落 stepScreenshots 键（每步截图——core 补的视口图挂在 outcome
 *  screenshot 上，落盘规则见 persistUitestOutcomes）；没开不落键。只有本
 *  函数会传（uitest_save_case 的验证重放与无头端都不传，DR76）。
 *  DR 批3 Task 4（DR30/DR33，裁定 B3-1）：runTestSteps 的 onStep 每条步骤
 *  结果产生时推进主进程内存表（live-steps）并广播 uitest:stepFinished
 *  {runId, caseId}——运行中的结果页经 uitest:runGet 读内存行；内层 finally
 *  末尾清表（成败与重放中断都触达；runTestSteps 之前的环节抛错时没有行，
 *  无需清）。落库、trace 配对、失败步整页兜底图与 finishRun 的计数不动。
 *  DR 批1 Task 2（DR60）：每条 run 行随 createRun 落数据集序号
 *  datasetIndex（datasets 展开时第几组、从 1 起；无数据集不落键）与尝试
 *  序号 attempt（从 1 起，重试每轮加一）；finishRun 带失败归类
 *  failureCategory——成功路径经 failureCategoryOf 按运行级错误文本（没有
 *  则第一个失败/异常步的 detail）归类，中断收口按中断原因归类。
 *  无 configJson（null）+ 无 varsOverride 时逐行为零变化（单 run、无
 *  重试、无注入键）。帧流面只对首个 run startScreencast 且只在 observe 时
 *  开——后续 run 事件照发（runStarted 恒发）不开 CDP 流（帧流绑 run
 *  生命周期）。 */
export async function replayCase(
  userId: number,
  caseId: number,
  opts: {
    triggerType?: "replay" | "schedule";
    observe?: boolean;
    varsOverride?: Record<string, string>;
    /** EN8 HAR 回放临时注入面（工程版批 2）：HAR 文件路径——读盘经
     *  harToNetMocks 转 netMocks 并入（不写回用例 configJson）；
     *  Task 7 E2E 消费 */
    harReplayPath?: string;
    /** AJ15（批 2，裁定 7）：视觉复核派发闸——缺省 true（页面单跑与
     *  手动批量 uitest:runMany 自然继承）；automation 定时批传 false
     *  显式关（无人值守不消耗模型额度）；false 时收口零复核、连
     *  uitest-review 模块都不加载 */
    aiReview?: boolean;
  } = {},
): Promise<ReplayRunSummary> {
  const row = await UitestRepo.getCase(caseId, userId);
  if (!row) throw new Error("用例不存在或无权访问");
  let steps: UitestStep[];
  try {
    steps = parseSteps(row.stepsJson);
  } catch (cause) {
    throw new Error(`步骤快照解析失败: ${describeCause(cause)}`, { cause });
  }
  // EN1 configJson 解析（步骤快照同口径）：非法即受控报错——先于 createRun
  // （不落残缺 run 行）；null/空串 → null = 全缺省
  let cfg: UitestCaseConfig | null;
  try {
    cfg = parseCaseConfig(row.configJson);
  } catch (cause) {
    throw new Error(`用例配置解析失败: ${describeCause(cause)}`, { cause });
  }
  // EN8 HAR 回放（批内裁定 5）：可选入参 harReplayPath → harToNetMocks
  // 临时注入 netMocks 池（不写回用例 configJson）；读盘/解析失败原样上抛
  // ——位于 createRun 之前不落残缺 run 行（configJson 解析同口径）。
  // skipped>0 留痕不静默（缺 url/status 或 body 超 1MB 的条目静默丢失
  // 会误导批 3 推导）
  let harMocks: UitestNetMock[] = [];
  if (opts.harReplayPath !== undefined) {
    const harJson = await readFile(opts.harReplayPath, "utf8");
    const converted = harToNetMocks(harJson);
    if (converted.skipped > 0) {
      Log.warn(
        `uitest HAR 回放转换跳过 ${converted.skipped} 条目（缺 url/status 或 body 超 1MB）: ${opts.harReplayPath}`,
      );
    }
    harMocks = converted.mocks;
  }
  const observe = opts.observe === true;
  // screencast 只挂首个 run 且只在 observe 时开（DR68 runStarted 事件恒发
  // 不受此限）：首 run 的 executeOnce 消费置 false，后续 run 只发事件帧
  // 不开 CDP 流
  let screencastPending = observe;
  // 批 4（AJ27）：AI 断言 judge 装配——总闸与模型解析都在 makeUitestJudge
  // 内部（本函数不重复判闸，见其 doc 注释三态）；每 replayCase 装配一次
  // （datasets 各轮与 retry 各 attempt 共用同一 judge——闸与模型在单次
  // 重放内不翻转）。懒装配：只有含 ai 步的用例才装（judge 只被
  // matcher:"ai" 步消费——无 ai 步的用例装它是白费总闸/模型两次 prisma
  // 读，也会破坏「aiReview:false 时 replayCase 不读总闸」的既有 AJ15
  // 断言语义）。恒 fail 指引 judge（总闸关/模型不可用）不抛错——ai 步
  // fail 指引文案、不拦截整次重放（AJ27 advisory 语义）。谓词单份在
  // core 的 stepsHaveAiExpect（批 4 顺手项 ③：递归含 loop/branch 子步
  // ——runner 会执行嵌套 ai 步并消费同一份 opts.judge，装配条件覆盖到
  // 嵌套形态；与 save_case 验证重放共用一份）
  const hasAiStep = stepsHaveAiExpect(steps);
  const judge = hasAiStep
    ? await makeUitestJudge(userId, caseId, row, { db: prisma })
    : undefined;
  /** 单 run 执行单元（createRun → 登录态/浏览器 → runTestSteps → 落库 →
   *  finishRun → 完成帧 → 摘要）：datasets 每行与 retry 每 attempt 各调
   *  一次（全新 run 行 + 全新 RUN_BUDGET_MS 预算）；基建面异常（登录态
   *  解析/openEphemeral/落库中断）best-effort 把当次 run 收口 error 后
   *  原样上抛——由 replayCase 整体传播（与既有单 run 语义一致）。
   *  datasetIndex / attempt（DR60）随 createRun 落列：数据集第几组（无
   *  数据集 undefined 不落键）与第几次尝试（从 1 起） */
  const executeOnce = async (
    datasetRow: Record<string, string> | undefined,
    datasetIndex: number | undefined,
    attempt: number,
  ): Promise<ReplayOnceResult> => {
    const run = await UitestRepo.createRun({
      caseId,
      triggerType: opts.triggerType ?? "replay",
      stepsSnapshotJson: row.stepsJson,
      ...(datasetIndex !== undefined ? { datasetIndex } : {}),
      attempt,
    });
    const runId = run.id;
    // DR68：runStarted 恒发（「开始运行」不取决于是否观察）；CDP 帧流
    // 仍只在 observe 时开（下方 screencastPending）
    sendScreencastFrame("uitest:runStarted", { runId, caseId });
    // 登录态解析提升到 try 外层：storage 在内层 finally（成功窗口）与
    // catch（openEphemeral 失败窗口）都触达 cleanup——rm force 幂等，
    // 两处重叠无害
    let storage: ResolvedStorageState | null = null;
    // EN8 HAR 录制路径（cfg.harReplay 开）：let 提升到 try 外，供内层
    // finally 的落盘存在性检查可见（openEphemeral 失败时内层 finally 不
    // 执行，无空告警）
    let harPath: string | undefined;
    try {
      storage = await resolveStorageState(userId, row, {
        dataRoot: appDataHome(),
        repo: UitestRepo,
      });
      // EN8 HAR 录制：cfg.harReplay 开 → harCaseDir(caseId)/<ts>.har
      //（<uitestHarDir>/<caseId>/——与 harList / runCase 取回放共用 har-files
      // 的拼法；Playwright 语义 context close 落盘，写盘目录须存在，写前
      // mkdirp）
      harPath = cfg?.harReplay
        ? path.join(harCaseDir(row.id), `${Date.now()}.har`)
        : undefined;
      if (harPath !== undefined) {
        await mkdir(path.dirname(harPath), { recursive: true });
      }
      const ephemeral = await uitestHost().openEphemeral({
        ...(storage ? { storageStatePath: storage.path } : {}),
        // EN6 locale 优先级：configJson.locale ?? option 行现读值（空串/
        // 缺席回落——Playwright 拒空 locale）
        locale: cfg?.locale ? cfg.locale : await currentUitestLocale(),
        ...(cfg?.viewport !== undefined ? { viewport: cfg.viewport } : {}),
        ...(cfg?.timezone ? { timezone: cfg.timezone } : {}),
        ...(cfg?.harReplay ? { recordHarPath: harPath } : {}),
      });
      // 观察流柄提升到外层 try：run 中断时 finally 仍 stop（帧流随 run 收口）
      let screencast: ScreencastHandle | null = null;
      if (screencastPending) {
        screencastPending = false;
        // newCdp 闭包记录已开会话：start 中途失败兜底 detach（T7 deferred，
        // 照 T8 launchScreencast 口径）
        let opened: CdpSessionLike | null = null;
        try {
          screencast = await startScreencast({
            newCdp: async () => {
              opened = await newCdp(ephemeral.page);
              return opened;
            },
            runId,
            send: sendScreencastFrame,
          });
        } catch (cause) {
          // 启动失败不拖垮重放（观察是辅助面）
          const leaked = opened as CdpSessionLike | null;
          await leaked?.detach().catch(() => {});
          Log.warn(
            `uitest 重放观察流启动失败（runId ${runId}，重放不受影响）: ${describeCause(cause)}`,
          );
        }
      }
      try {
        const driver = makePlaywrightDriver(ephemeral.page);
        // 视觉 ctx（三期 Task 6）：baselines/diff 真实文件 IO——无基线捕获
        // /超阈 diff 落盘语义在 core runner，此处只供宿主 IO 面；save_case
        // 同步验证走 T4 捕获模式 ctx（uitest-tools），重放走比对模式本 ctx。
        // 批 4（EN12 裁定 6）：基线文件名 viewport 归属 = 实际生效视口
        //（cfg?.viewport ?? CONTEXT_VIEWPORT，与 openEphemeral 同源同值）
        const visual = makeReplayVisual(
          caseId,
          runId,
          cfg?.viewport ?? CONTEXT_VIEWPORT,
        );
        const results = await runTestSteps(driver, steps, {
          ...(row.baseUrl ? { baseUrl: row.baseUrl } : {}),
          assertUrl,
          visual,
          // EN2 三层变量池：静态 vars < dataset 行 < 触发面 varsOverride
          //（mergeVars 后层胜；全 undefined 时为空池 = 既有行为）
          vars: mergeVars(cfg?.vars, datasetRow, opts.varsOverride),
          ...(cfg?.stopOnFailure !== undefined
            ? { stopOnFailure: cfg.stopOnFailure }
            : {}),
          // EN7/EN8：用例级桩规则 + HAR 回放临时条目（不写回用例——
          // harReplayPath 读文件转 mocks 并入，批内裁定 5）
          ...((cfg?.netMocks !== undefined && cfg.netMocks.length > 0) ||
          harMocks.length > 0
            ? { netMocks: [...(cfg?.netMocks ?? []), ...harMocks] }
            : {}),
          // DR 批3 Task 3（DR75）：每步截图只有桌面的 replayCase 会传——
          // 用例配置开了（=== true）才落键，没开不落（选项对象逐键不变）
          ...(cfg?.stepScreenshots === true ? { stepScreenshots: true } : {}),
          // 批 4（AJ27）：AI 断言端口注入——真 judge 或恒 fail 指引 judge
          //（都在上方装配好的闭包里，形态即 core UitestAiJudge）；prompt
          // 守/次数闸/异常重试在 core runner 的 runAiExpect 消费它
          judge,
          // DR 批3 Task 4（DR30/DR33）：每条步骤结果产生即推进内存表并广播
          // uitest:stepFinished——同步回调，只做内存操作与 best-effort 广播
          //（不抛：core 把 onStep 抛错按运行级 error 处理）
          onStep: (outcome) => {
            pushLiveStep(runId, outcome);
            sendScreencastFrame("uitest:stepFinished", { runId, caseId });
          },
        });
        // EN13 trace 轻量版（批 5 裁定 6）：run 终态组装落盘——aria 经
        // 返回 outcomes 按引用可见（裁定 1，不经 onStep）；network 缓冲
        // 此处现取（Task 0 C3：finally ephemeral.close() 收口前）；
        // 落盘失败吞错记日志不掩 run 结论（照 saveDiff 口径）
        try {
          const trace = buildUitestTrace(
            runId,
            caseId,
            results.outcomes,
            driver.network?.() ?? [],
            Date.now(),
          );
          // Task 0 C2：runs/<runId>/ 目录 mkdir 只由视觉步 saveDiff 触发
          // ——trace 落盘自带 mkdirSync
          mkdirSync(path.join(uitestRunsDir(), String(runId)), {
            recursive: true,
          });
          writeFileSync(
            path.join(uitestRunsDir(), String(runId), "trace.json"),
            JSON.stringify(trace),
          );
        } catch (cause) {
          // Task 0 D2：本文件 Log 形态为单参模板串（Winston printf 只取
          // message，第二对象参会丢）——照既有 describeCause 形
          Log.warn(
            `uitest trace 落盘失败（不影响 run 结论）: ${describeCause(cause)}`,
          );
        }
        // AJ15（批 2）：persist 段写列的同一批内存行 tee 捕获——复核派发
        // 直传这些行（AJ9 签名直传，编排不查步表）。screenshotPath 的落盘
        // 名（EN3 同 index 重复步的 occurrence 后缀）由
        // persistUitestOutcomes 内部组装，不在此重复公式——经子类 tee
        // recordStepResult 单源捕获，其余静态成员原样继承转发
        // （saveStepScreenshot 照真写盘，行为逐字节不变）
        const stepRows: UitestRunStepRow[] = [];
        class UitestRepoTee extends UitestRepo {
          static recordStepResult(
            teeRunId: number,
            o: Parameters<typeof UitestRepo.recordStepResult>[1],
          ) {
            stepRows.push({
              stepIndex: o.stepIndex,
              screenshotPath: o.screenshotPath ?? null,
              diffImageRelPath: o.diffImageRelPath ?? null,
            });
            return super.recordStepResult(teeRunId, o);
          }
        }
        await persistUitestOutcomes(
          UitestRepoTee,
          runId,
          results.outcomes,
          driver,
          appDataHome(),
          { diffImageRelPathByStep: visual.diffByStep },
        );
        const passedSteps = results.outcomes.filter(
          (o) => o.status === "passed",
        ).length;
        const failedSteps = results.outcomes.filter(
          (o) => o.status === "failed",
        ).length;
        await UitestRepo.finishRun(runId, {
          status: results.status,
          passedSteps,
          failedSteps,
          totalSteps: steps.length,
          // 运行耗时不含块汇总行（终审修复 F-M1，见 run-duration）：通过的
          // loop / branch 各有一条已覆盖子行耗时的汇总行，全加会把块时长
          // 多算一遍——步骤计数三个字段的口径不动
          durationMs: runDurationMs(results.outcomes),
          ...(results.error !== undefined ? { error: results.error } : {}),
          // DR60：失败归类由调用方算好传入（通过的运行 undefined——不落键）
          failureCategory: failureCategoryOf(
            results.status,
            results.error,
            results.outcomes,
          ),
        });
        // 完成事件（三期 Task 1）：finishRun 落库后、返回前广播——status 与
        // 落库/返回值同源；与 observe 解耦（observe=false 也推）
        sendScreencastFrame("uitest:runFinished", {
          runId,
          caseId,
          status: results.status,
        });
        return {
          summary: {
            id: runId,
            status: results.status,
            passedSteps,
            failedSteps,
            totalSteps: steps.length,
            // EN16 批 6（D-i）：failed 终态回退失败步 detail——core runner 仅
            // error 终态置 runError，failed（断言失败）文本在 outcomes 首个
            // 失败步；run 行 error 列语义不动（finishRun 仍只在 results.error
            // 有值时落库）
            error:
              results.error ??
              (results.status === "failed"
                ? (results.outcomes.find((o) => o.status === "failed")
                    ?.detail ?? null)
                : null),
          },
          // AJ15（批 2）：本 run 的步结果行（tee 捕获的 persist 写列行）
          // 随摘要平行外透——不进摘要形状（返回面契约零变化），在下方
          // 选组逻辑里与摘要成对跟随
          steps: stepRows,
        };
      } finally {
        // 观察流随 run 收口（R21：执行完 stop）——先断 CDP 帧流再关 context
        await screencast?.stop().catch(() => {});
        // 验证 context 无论成败必收口（截图取证在 persist 阶段，故收口放
        // runTestSteps 之后——失败步截图依赖 page 仍活）
        await ephemeral.close().catch(() => {});
        // EN8 落盘可观测：close 链吞错（closeRecord allSettled），HAR 未落
        // 盘（磁盘满等）静默会误导后续 AI 推导——此处仅告警不改动 run 结论
        if (
          harPath !== undefined &&
          !(await access(harPath).then(
            () => true,
            () => false,
          ))
        ) {
          Log.warn(`HAR 录制文件未落盘（录制可能失败）: ${harPath}`);
        }
        // vault 临时文件随重放收口删除（凭据内容不驻盘长存；匿名重放
        // storage 为 null 跳过）
        await storage?.cleanup();
        // DR 批3 Task 4：运行结束清掉内存表里的逐步结果——此后 runGet 回
        // 库里的行（成败都走这里；重放中断同触达）
        clearLiveSteps(runId);
      }
    } catch (cause) {
      // openEphemeral 失败窗口的临时文件回收（rm force 幂等，与 finally
      // 内回收可重叠）
      await storage?.cleanup();
      await UitestRepo.finishRun(runId, {
        status: "error",
        passedSteps: 0,
        failedSteps: 0,
        totalSteps: steps.length,
        durationMs: 0,
        error: `重放中断: ${describeCause(cause)}`,
        failureCategory: failureCategoryOf("error", describeCause(cause), []),
      }).catch(() => {});
      // 完成事件 error 面（三期 Task 1）：中断收口后同样广播（收口本身
      // best-effort 已吞错），通知面不区分成败路径
      sendScreencastFrame("uitest:runFinished", {
        runId,
        caseId,
        status: "error",
      });
      throw cause;
    }
  };
  // EN5 外围组装：datasets 每行一 run（空/缺席 = 单 run 无 dataset 行）；
  // retry 仅 failed 触发（error/基建上抛不重试）。返回摘要的选法（规格 §15
  // DR66 订正——不是「首个失败 run」）：组间取 failed 的那组，多组都失败取
  // 最后一组，首组是 error 时保持首组，没有 failed 取首组；组内末次尝试不是
  // failed 就取末次，否则取首次。best! 安全：rows 至少一项、attempt 至少
  // 执行一次，datasetResult 必非 null。DR60：datasetIndex 只在 datasets
  // 展开时有值（第几组，从 1 起），attempt 恒落（内层循环变量加一）
  const datasetRows = cfg?.datasets;
  const hasDatasets = datasetRows !== undefined && datasetRows.length > 0;
  const rows: Array<Record<string, string> | undefined> = hasDatasets
    ? datasetRows
    : [undefined];
  const retry = cfg?.retryCount ?? 0;
  let best: ReplayRunSummary | null = null;
  // AJ15（批 2）：best 的平行变量——最终保留 run 的步结果行（tee 捕获的
  // persist 写列行），与 best 在下方选组逻辑里成对覆盖/保留（复核派发
  // 直传，AJ9 签名——编排不查步表）
  let bestSteps: UitestRunStepRow[] = [];
  for (const [i, datasetRow] of rows.entries()) {
    const datasetIndex = hasDatasets ? i + 1 : undefined;
    let datasetResult: ReplayRunSummary | null = null;
    // datasetResult 的平行变量（同上成对——先到先得 / 重试成功覆盖首跑 /
    // 选组覆盖三处同步跟随）
    let datasetSteps: UitestRunStepRow[] = [];
    for (let attempt = 0; attempt <= retry; attempt++) {
      const once = await executeOnce(datasetRow, datasetIndex, attempt + 1);
      // AJ15（批 2）：executeOnce 返回 { summary, steps }（见其接口注释）
      const r = once.summary;
      // EN16 批 6（D-i 补值后）：failed 重试轮 error 已非空（摘要组装点
      // 回退失败步 detail），retry 前缀链对 failed 轮同样生效——留痕增强
      // 非回归（现款仅 error 轮带前缀）
      if (attempt > 0 && r.error !== null) {
        r.error = `[retry 第${attempt + 1}次] ${r.error}`;
      }
      if (datasetResult === null) {
        datasetResult = r;
        datasetSteps = once.steps;
      }
      if (r.status === "failed" && attempt < retry) continue; // failed 重试（error 不进此支）
      if (r.status !== "failed" && datasetResult.status === "failed") {
        datasetResult = r; // 重试成功覆盖首跑
        datasetSteps = once.steps;
      }
      break; // 成功 / error（不重试）/ failed 重试耗尽——任一终态收口本 dataset
    }
    if (best === null) {
      best = datasetResult;
      bestSteps = datasetSteps;
    } else if (
      datasetResult !== null &&
      datasetResult.status === "failed" &&
      best.status !== "error"
    ) {
      best = datasetResult; // failed 组覆盖前面的 passed 组：多组都失败取最后一组；best 是 error（首组）时上面已拦，保持首组
      bestSteps = datasetSteps;
    }
  }
  // AJ15（批 2）：收口后异步派发视觉复核——只挂最终保留 run（best.id，
  // 裁定 6——重试轮与 dataset 其他轮的行不在 bestSteps 里，天然不复核）；
  // 用例闸在此查（cfg 在手），全局总闸与在途锁在编排内查（纵深防御）；
  // 动态 import 保证闸关时零模块加载（uitest-ipc.test 的 langchain import
  // 成本不增加）；广播跟派发点走（sendScreencastFrame 是本文件私有，编排
  // 模块不得反向 import——见其头注释）。advisory 不翻 pass/fail（A1——
  // 编排只经 repo 的 updateStepReview 落两列）；复核是 fire-and-forget，
  // 失败只 Log.warn 不外抛不重试。
  if (best && opts.aiReview !== false && cfg?.ai?.review?.enabled === true) {
    const reviewedRunId = best.id;
    void import("./uitest-review")
      .then((m) =>
        m.reviewRunVisualDiffs(userId, {
          runId: reviewedRunId,
          caseId,
          // 最终保留结果的步结果行——persist 段写列所用同一批内存行
          //（tee 捕获直传，AJ9 签名——编排不再查步表）
          steps: bestSteps,
        }),
      )
      .then(() => {
        sendScreencastFrame("uitest:reviewUpdated", {
          runId: reviewedRunId,
          caseId,
        });
      })
      .catch((cause: unknown) => {
        Log.warn(
          `uitest AI 视觉复核未完成（runId ${reviewedRunId}）: ${describeCause(cause)}`,
        );
      });
  }
  return best!;
}

/** 通道注册（Application 装配调一次，browser-actions-ipc 先例；
 *  registry 可注入——中心库编排三通道消费连接注册表 request 面，测试
 *  注独立替身，registerServerIpc(registry) 同款口径；含第二批 Task 4
 *  录制四通道 recordStart/recordStop/pickStart/pickCancel；PA 批 4b
 *  +pickUploadFiles；DR 批1 Task 4 起末尾转调
 *  registerUitestOrganizeIpc——目录与本地字段七通道（Task 4）、复制用例通道
 *  （Task 5）与用例运行统计通道 caseRunStats（Task 7，取代批 6 的
 *  flakeSummary）在 uitest-ipc-organize；DR 批1 Task 8 起末尾另调
 *  registerUitestBatchIpc——批量运行两通道在 uitest-ipc-batch（replayCase
 *  由这里注入）；DR 批2 Task 1 起末尾另调 registerUitestRunsIpc——跨用例
 *  的运行查询通道 runListAll（Task 1）与清理旧记录通道 runPrune（Task 2）
 *  在 uitest-ipc-runs；DR 批3 Task 5 起末尾另调
 *  registerUitestCaseDetailIpc——详情页四通道 caseVersions / caseVersionGet
 *  / caseRollback / harList 在 uitest-ipc-case-detail；DR 批4 Task 3 起末尾
 *  另调 registerUitestOverviewIpc——概览通道 uitest:overview 在
 *  uitest-ipc-overview；AI 判定批 3 起末尾另调 registerUitestDiagnoseIpc
 *  ——失败诊断通道 uitest:aiDiagnose 在 uitest-ipc-diagnose（编排在
 *  uitest-diagnose）；通道计数照实况数，见裁定 9） */
export function registerUitestIpc(
  registry: ConnectionRegistry = serverConnections,
): void {
  handleUser(
    "uitest:caseList",
    async (_event, userId, workspaceId: unknown) => {
      return UitestRepo.listCases(
        userId,
        requireIntId(workspaceId, "workspaceId"),
      );
    },
  );

  handleUser(
    "uitest:caseCreate",
    async (
      _event,
      userId,
      input: {
        workspaceId?: unknown;
        name?: unknown;
        description?: unknown;
        baseUrl?: unknown;
        stepsJson?: unknown;
        tagsJson?: unknown;
        folderId?: unknown;
        priority?: unknown;
      },
    ) => {
      if (typeof input?.name !== "string" || input.name.length === 0) {
        throw new Error("name 必须为非空字符串");
      }
      if (
        input?.stepsJson !== undefined &&
        typeof input.stepsJson !== "string"
      ) {
        throw new Error("stepsJson 必须为字符串");
      }
      // R10 空壳用例：stepsJson 可选，缺省 "[]"（建后进编辑器补步骤）
      const stepsJson =
        typeof input?.stepsJson === "string" ? input.stepsJson : "[]";
      const workspaceId = requireIntId(input.workspaceId, "workspaceId");
      // 目录与优先级（DR 批1 Task 5，DR67）都是可选键：没给就不落键（列默认
      // null=未分组/未设置）；priority=0 是 P0，所以判的是给没给
      const folderId = optionalIntId(input?.folderId, "folderId");
      const priority =
        input?.priority === undefined
          ? undefined
          : requirePriority(input.priority);
      // 目录给了才查归属（DR66）：本人的、同一工作空间的目录才放行
      if (folderId !== undefined) {
        await UitestRepo.requireFolderInWorkspace(
          folderId,
          userId,
          workspaceId,
        );
      }
      return UitestRepo.createCase({
        userId,
        workspaceId,
        name: input.name,
        description: optionalString(input.description, "description"),
        baseUrl: optionalString(input.baseUrl, "baseUrl"),
        stepsJson,
        tagsJson: optionalString(input.tagsJson, "tagsJson"),
        folderId,
        priority,
      });
    },
  );

  handleUser(
    "uitest:caseUpdate",
    async (
      _event,
      userId,
      id: unknown,
      patch: {
        name?: unknown;
        description?: unknown;
        baseUrl?: unknown;
        stepsJson?: unknown;
        tagsJson?: unknown;
        configJson?: unknown;
        enabled?: unknown;
        credentialId?: unknown;
        loginStateCapture?: unknown;
        expectedUpdatedAt?: unknown;
      },
    ) => {
      const caseId = requireIntId(id, "caseId");
      const clean: {
        name?: string;
        description?: string;
        baseUrl?: string;
        stepsJson?: string;
        tagsJson?: string;
        configJson?: string | null;
        enabled?: boolean;
        credentialId?: number | null;
        // vault 单轨（R33 写侧）：repo 只收显式 null（清 legacy 残留），
        // 不收字符串值
        storageStateRelPath?: null;
      } = {};
      for (const key of [
        "name",
        "description",
        "baseUrl",
        "stepsJson",
        "tagsJson",
      ] as const) {
        const v = patch?.[key];
        if (v !== undefined) {
          if (typeof v !== "string") throw new Error(`${key} 必须为字符串`);
          clean[key] = v;
        }
      }
      if (patch?.enabled !== undefined) {
        if (typeof patch.enabled !== "boolean") {
          throw new Error("enabled 必须为布尔值");
        }
        clean.enabled = patch.enabled;
      }
      // 编辑器一批 R9：credentialId 绑定/解绑（null=解绑）——repo 侧值
      // 校验防悬空（本人 credentialRecord 行存在）
      if (patch?.credentialId !== undefined) {
        if (
          patch.credentialId !== null &&
          !Number.isInteger(patch.credentialId)
        ) {
          throw new Error("credentialId 必须为整数或 null");
        }
        clean.credentialId = patch.credentialId as number | null;
      }
      // 录制登录态铸/刷凭据（清欠批 2026-12-28；渲染层经 recordStop 出参
      // 拿到的密封登录态）。语义对齐 AI 通道 save_case：mint=新铸并绑定
      // （credentialId 覆盖为新 id、storageStateRelPath 清 null——vault 落位
      // 即迁移完成态，终审 I1 同款）；refresh=就地刷既有凭据 blob（id 不变
      // ——共享凭据一处重录多用例生效），在 updateCase 成功之后刷（保存
      // 撞乐观锁失败时不刷凭据）。坏入参即抛、不触 repo
      let credentialCapture: {
        sealed: string;
        mode: "mint" | "refresh";
        name?: string;
      } | null = null;
      if (patch?.loginStateCapture !== undefined) {
        const c = patch.loginStateCapture as Record<string, unknown> | null;
        if (c === null || typeof c !== "object" || Array.isArray(c)) {
          throw new Error("loginStateCapture 必须是对象");
        }
        if (typeof c.sealed !== "string" || c.sealed.length === 0) {
          throw new Error("loginStateCapture.sealed 必须为非空字符串");
        }
        if (c.mode !== "mint" && c.mode !== "refresh") {
          throw new Error("loginStateCapture.mode 必须为 mint | refresh");
        }
        if (
          c.mode === "mint" &&
          (typeof c.name !== "string" || c.name.trim().length === 0)
        ) {
          throw new Error(
            "loginStateCapture.mode=mint 时 name 必须为非空字符串",
          );
        }
        credentialCapture = {
          sealed: c.sealed,
          mode: c.mode,
          ...(c.mode === "mint" ? { name: (c.name as string).trim() } : {}),
        };
        if (credentialCapture.mode === "mint") {
          const created = await UitestRepo.createCredential(
            userId,
            credentialCapture.name!,
            credentialCapture.sealed,
          );
          clean.credentialId = created.id;
          clean.storageStateRelPath = null;
        }
      }
      // DR 批3 Task 5（DR45）：用例级配置——字符串先过 core 的 parseCaseConfig
      // （不合法原样报错：坏配置落库后要到重放时才炸），null=清配置回全缺省
      if (patch?.configJson !== undefined) {
        clean.configJson = requireCaseConfigJson(patch.configJson);
      }
      // 编辑器一批 R8：本地乐观锁——仅人工编辑写径携带（AI save_case
      // 直调 repo 不经此，最后写入胜）
      const expectedUpdatedAt =
        typeof patch?.expectedUpdatedAt === "string"
          ? patch.expectedUpdatedAt
          : undefined;
      if (
        patch?.expectedUpdatedAt !== undefined &&
        expectedUpdatedAt === undefined
      ) {
        throw new Error("expectedUpdatedAt 必须为 ISO 字符串");
      }
      const updated = await UitestRepo.updateCase(caseId, userId, clean, {
        ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}),
      });
      if (credentialCapture?.mode === "refresh") {
        if (updated.credentialId === null) {
          throw new Error(
            "该用例未绑定凭据，无法刷新登录态（请先选择或新铸凭据）",
          );
        }
        await UitestRepo.updateCredentialBlob(
          userId,
          updated.credentialId,
          credentialCapture.sealed,
        );
      }
      return updated;
    },
  );

  handleUser("uitest:caseDelete", async (_event, userId, id: unknown) => {
    return UitestRepo.deleteCase(requireIntId(id, "caseId"), userId);
  });

  handleUser("uitest:caseGet", async (_event, userId, id: unknown) => {
    return UitestRepo.getCase(requireIntId(id, "caseId"), userId);
  });

  handleUser(
    "uitest:runCase",
    async (
      _event,
      userId,
      caseId: unknown,
      observe: unknown,
      varsOverride: unknown,
      harReplayPath: unknown,
      harName: unknown,
    ) => {
      // observe 可选（R21：手动重放用户在场，缺省 true 开实时观察流）；
      // automation 定时批不经此通道（executeUitestTask 直调 replayCase，
      // observe 照任务快照，缺省 false 省流）
      if (observe !== undefined && typeof observe !== "boolean") {
        throw new Error("observe 必须为布尔值");
      }
      // varsOverride 可选（工程版批 1 EN2：触发面变量覆盖层——configJson
      // 静态 vars 与 dataset 行之后最优先）：仅收 Record<string,string>
      // 字符串键值，非对象/数组/非字符串值一律拒收（automation schedule
      // 参数化走 uitestTargetJson，不经此通道）
      let vars: Record<string, string> | undefined;
      if (varsOverride !== undefined) {
        if (
          typeof varsOverride !== "object" ||
          varsOverride === null ||
          Array.isArray(varsOverride)
        ) {
          throw new Error("varsOverride 必须为字符串键值对象");
        }
        vars = {};
        for (const [key, value] of Object.entries(varsOverride)) {
          if (typeof value !== "string") {
            throw new Error(`varsOverride.${key} 必须为字符串`);
          }
          vars[key] = value;
        }
      }
      // harReplayPath 可选（工程版批 2 EN8：HAR 回放临时注入面——文件
      // 路径，replayCase 侧读文件转 netMocks 并入，不写回用例 configJson）
      if (harReplayPath !== undefined && typeof harReplayPath !== "string") {
        throw new Error("harReplayPath 必须为字符串");
      }
      // 两个 HAR 入参合成一个回放路径（DR 批3 Task 3：harName 只传文件名，
      // 路径由主进程拼；归属先于文件系统——见 resolveRunCaseHarInput）
      const id = requireIntId(caseId, "caseId");
      const harPath = await resolveRunCaseHarInput(
        userId,
        id,
        harReplayPath,
        harName,
      );
      return replayCase(userId, id, {
        observe: observe !== false,
        ...(vars !== undefined ? { varsOverride: vars } : {}),
        ...(harPath !== undefined ? { harReplayPath: harPath } : {}),
      });
    },
  );

  handleUser("uitest:runGet", async (_event, userId, runId: unknown) => {
    // 归属内含（run → case → userId；非本人与不存在同报 null 不泄露存在性）
    const detail = await UitestRepo.getRunWithSteps(
      requireIntId(runId, "runId"),
      userId,
    );
    // DR 批3 Task 4（DR30/DR33）：run 还在跑且主进程内存表里有它的步骤
    // 结果时，用内存行顶替库里的行（步骤结果跑完成批落库，运行中的结果页
    // 靠内存行逐步显示；内存行没有截图、diff 与复核结论）——归属验证在顶替之前；
    // 不是 running 或还没有任何步完成（表里没这个 run）照旧回库里的行
    if (detail === null || detail.run.status !== "running") return detail;
    const live = readLiveSteps(detail.run.id);
    return live === null ? detail : { ...detail, steps: live };
  });

  // EN13 trace 轻量版（批 5）：run 终态 trace.json 归属读——照 runGet
  // 形态验归属（非本人与不存在同报 {trace:null} 不泄露存在性）；旧 run
  // 无文件（批 5 前无 trace）/ 档损坏宽容 null（前端段隐藏，不报错）
  handleUser("uitest:traceRead", async (_event, userId, runId: unknown) => {
    const id = requireIntId(runId, "runId");
    const owned = await UitestRepo.getRunWithSteps(id, userId);
    if (!owned) return { trace: null };
    try {
      return {
        trace: JSON.parse(
          readFileSync(
            path.join(uitestRunsDir(), String(id), "trace.json"),
            "utf-8",
          ),
        ) as UitestTrace,
      };
    } catch {
      // 旧 run 无 trace 或档损坏——宽容 null（前端段隐藏）
      return { trace: null };
    }
  });

  handleUser(
    "uitest:screenshotRead",
    async (_event, userId, runId: unknown, relPath: unknown) => {
      const id = requireIntId(runId, "runId");
      if (typeof relPath !== "string" || relPath.length === 0) {
        throw new Error("截图路径必须为非空字符串");
      }
      // 先验 run 归属（同 runGet 口径），再把截图路径限定到白名单域内
      // （resolve 抹平 ../ 与分隔符后前缀校验）：
      // - uitest/runs/<runId>/：绑当次 runId——持自己 run 的用户不可借
      //   relPath 读他人 run 的截图（终审 C1）；diff 图
      //   step-<n>-diff.png（三期 R27）同在本域，前缀校验自然覆盖；
      // - uitest/baselines/<run.caseId>/（三期 R27 扩基线域）：绑当 run
      //   所属用例（C1 同款绑定，他人用例基线借 relPath 不可读）——归属
      //   经 getRunWithSteps 的 run→case→userId 链内含
      const owned = await UitestRepo.getRunWithSteps(id, userId);
      if (!owned) throw new Error("运行不存在或无权访问");
      const root = appDataHome();
      const abs = path.resolve(root, relPath);
      const runRoot = path.resolve(root, "uitest", "runs", String(id));
      const baselineRoot = path.resolve(
        root,
        "uitest",
        "baselines",
        String(owned.run.caseId),
      );
      if (
        !abs.startsWith(runRoot + path.sep) &&
        !abs.startsWith(baselineRoot + path.sep)
      ) {
        throw new Error("截图路径越界");
      }
      // EN12 批 4（Task 3 review P1-2 + Task 5 P2 顺序反转）：运行结果页的
      // 截图标签（run-viewer/screenshot-tab.tsx 的 baselineRelPath）仍拼旧名
      // relPath（step-<n>.png），而批 4 写侧一律落新名——baselines 域旧名形状
      // 请求「新名候选优先」：同目录
      // step-<n>@*.png 取 mtime 最新（多 viewport 并存取最新=预览近似
      // 语义），命中即返回；「旧名文件存在 + bless 落新名」混合并存窗口
      // 里旧名直读会滞留 bless 前旧图（执行面 loadBaseline 新名优先，
      // 预览面须同向）。无候选回落旧名直读（批 4 前老基线零迁移；miss
      // 时原错误口径不变）。注意语义分工：本通道是预览面「最新 bless
      // 优先」——执行面 loadBaseline 按 viewport 归属（新名→旧名回退），
      // 两通道语义不同勿混同。runs 域与新名形状（叶名形状守卫恒 null）
      // 直读不回退。
      try {
        if (abs.startsWith(baselineRoot + path.sep)) {
          const blessed = await newestViewportBaseline(abs);
          if (blessed !== null) return blessed.toString("base64");
        }
        const data = await readFile(abs);
        return data.toString("base64");
      } catch (cause) {
        throw new Error(`截图读取失败: ${describeCause(cause)}`, { cause });
      }
    },
  );

  // —— 视觉基线（三期 Task 6，R29①「设为新基线」）——————————————————
  // 业务拒绝走 {ok:false, error}（UI toast 直显文案，不抛 IPC 异常）；
  // 视觉步判定（preflight 裁定双层 gating 的 IPC 侧）：执行时快照对位步须
  // expect 且 matcher=screenshot——非视觉步的截图可能是 fullPage 存证图，
  // 覆盖基线会与 R28 尺寸检查自锁；actual 图源取该步行 screenshotPath
  // （persist 面保证视觉步落比对用视口图，成败均落）
  handleUser(
    "uitest:setBaseline",
    async (_event, userId, runId: unknown, stepIndex: unknown) => {
      const id = requireIntId(runId, "runId");
      const stepNo = requireIntId(stepIndex, "stepIndex");
      const owned = await UitestRepo.getRunWithSteps(id, userId);
      if (!owned) return { ok: false as const, error: "运行不存在或无权访问" };
      let snapshot: UitestStep[];
      try {
        snapshot = parseSteps(owned.run.stepsSnapshotJson);
      } catch (cause) {
        return {
          ok: false as const,
          error: `步骤快照解析失败: ${describeCause(cause)}`,
        };
      }
      const snapStep = snapshot[stepNo];
      if (snapStep?.kind !== "expect" || snapStep.matcher !== "screenshot") {
        return {
          ok: false as const,
          error: "仅视觉断言步（expect matcher:screenshot）可设为基线",
        };
      }
      const stepRow = owned.steps.find((s) => s.stepIndex === stepNo);
      const shotRel = stepRow?.screenshotPath ?? null;
      if (shotRel === null) {
        return {
          ok: false as const,
          error: "该步无实际视口截图，无法设为基线",
        };
      }
      // actual 图源须在本次 run 产物域内（防库值污染 relPath 越界读）
      const root = appDataHome();
      const actualAbs = path.resolve(root, shotRel);
      const runRoot = path.resolve(root, "uitest", "runs", String(id));
      if (!actualAbs.startsWith(runRoot + path.sep)) {
        return { ok: false as const, error: "截图路径越界" };
      }
      try {
        const png = await readFile(actualAbs);
        const dir = path.join(uitestBaselinesDir(), String(owned.run.caseId));
        mkdirSync(dir, { recursive: true });
        // EN12 批 4（裁定 7 机制修订，Task 3 review P1-1）：落「未来重放
        // 读的名」——case configJson viewport ?? CONTEXT_VIEWPORT，与
        // loadBaseline 读侧名同源同规则（初版按 PNG 实际尺寸命名在元素级
        // 步落孤儿名：元素图尺寸≠viewport，读侧永查不到，bless 静默无效）；
        // 旧名文件不删（零破坏）
        const caseRow = await UitestRepo.getCase(owned.run.caseId, userId);
        const caseCfg = caseRow
          ? parseCaseConfig(caseRow.configJson ?? null)
          : null;
        writeFileSync(
          path.join(
            dir,
            baselineFileName(stepNo, caseCfg?.viewport ?? CONTEXT_VIEWPORT),
          ),
          png,
        );
        return { ok: true as const };
      } catch (cause) {
        return {
          ok: false as const,
          error: `基线写入失败: ${describeCause(cause)}`,
        };
      }
    },
  );

  // —— 凭据 vault 三通道（三期 Task 5，R35/R36）——————————————
  // 直通 repo（userId 隔离在 repo 内）；列表只给字节数与加密标记不回显
  // 内容；删除带引用拦截（{ok:false, caseNames} 由面板提示引用用例名）

  handleUser("uitest:credentialList", async (_event, userId) => {
    return UitestRepo.listCredentials(userId);
  });

  handleUser(
    "uitest:credentialRename",
    async (_event, userId, id: unknown, name: unknown) => {
      const credId = requireIntId(id, "credentialId");
      if (typeof name !== "string" || name.length === 0) {
        throw new Error("name 必须为非空字符串");
      }
      return UitestRepo.renameCredential(userId, credId, name);
    },
  );

  handleUser("uitest:credentialDelete", async (_event, userId, id: unknown) => {
    return UitestRepo.deleteCredential(
      userId,
      requireIntId(id, "credentialId"),
    );
  });

  // —— spec 导出保存通道（三期 Task 8，R39 逃生舱）————————————————
  // 内容在渲染层生成（纯模板零依赖，src-react uitest lib/spec-export），
  // 主进程只管保存对话框与写盘；默认文件名不信任渲染层（spec-save 清洗
  // 强制 .spec.ts 后缀，防目录注入），用户自选路径尊重原值、仅在无扩展
  // 时补齐后缀（media-export 同口径）；取消返回 null
  // 入参大小上限（T8 minor）：10MB（file:saveDataUrl 仓库先例同款——
  // spec 模板正常远小于此，防御渲染层异常巨包撑爆 IPC 通道）；超限
  // SPEC_EXPORT_TOO_LARGE 前置拒绝，不触达对话框与写盘
  handleUser(
    "uitest:exportSpec",
    async (
      _event,
      _userId,
      defaultName: unknown,
      content: unknown,
    ): Promise<string | null> => {
      if (
        typeof defaultName !== "string" ||
        typeof content !== "string" ||
        content.length === 0
      ) {
        throw new Error("SPEC_EXPORT_INVALID");
      }
      if (content.length > SPEC_EXPORT_MAX_LENGTH) {
        throw new Error(
          `SPEC_EXPORT_TOO_LARGE: ${content.length} > ${SPEC_EXPORT_MAX_LENGTH}`,
        );
      }
      const result = await dialog.showSaveDialog({
        defaultPath: sanitizeSpecSaveName(defaultName),
        filters: [{ name: "Playwright spec", extensions: ["ts"] }],
      });
      if (result.canceled || !result.filePath) {
        return null;
      }
      const target = path.extname(result.filePath)
        ? result.filePath
        : `${result.filePath}.spec.ts`;
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
      return target;
    },
  );

  // —— 选取本机文件通道（PA 批 4b Task 7）—————————————————————————————
  // 对话框与读文件都在主进程、通道不收入参（渲染层传不了路径——不给 AI
  // 开放读取本机任意路径的能力）；读入与分拣在 upload-pick（超限/读不了
  // 进 rejected，不抛错）；取消返回两个空数组
  handleUser(
    "uitest:pickUploadFiles",
    async (): Promise<UitestUploadPickResult> => {
      const result = await dialog.showOpenDialog({
        properties: ["openFile", "multiSelections"],
      });
      if (result.canceled) return { files: [], rejected: [] };
      return readUploadFiles(result.filePaths, {
        sizeOf: async (filePath) => (await stat(filePath)).size,
        readFile: (filePath) => readFile(filePath),
      });
    },
  );

  // —— 中心用例库编排三通道（四期 spec 2026-11-28 §3，R61/R62/R67/R68/
  //    R73；四期四线 2026-11-29 扩凭据携带与对齐，R77/R83/R85）—————————
  // 拒发前置与载荷收窄全在主进程（R73）；remote 失败原样透传且本地不动
  // （先远端后本地）；团队区 CRUD/版本/租约编辑面走 server:caseLibrary*
  // 直通通道（server/ipc.ts，publish 无直通——发布必经本编排口）

  /** 发布（R61/R85 三态）：getCase → 前置拒发（storageStateRelPath 用例
   *  永久拒发——legacy 登录态不可携带，R85 文案引导重录铸凭据；
   *  credentialId 用例 carry=false 维持 R62 拒发；空 baseUrl → R62；AI
   *  判定批 4（AJ30）导出闸——含 loop/branch 子步遍历里 ai 断言步缺
   *  prompt 拒发，三处守之一）→ FG 批混版本门控（带 frames 才 GET info
   *  现取能力，缺 uitestFrames 拒发）→ 携带流（缺省 carry=true）：
   *  getCredentialPlaintext 解封 → vault/upload 上传（名字=
   *  teamCredentialName ?? 本地凭据名——按名 upsert 团队侧）→ publish
   *  载荷 +credentialRef；无凭据用例载荷恰六字段（configJson 为 EN1
   *  工程版批 1 第六字段，nullable 直传——旧 server 无 whitelist
   *  静默忽略不拒收，Task 0 兼容定案）→ attachCentral 回填 centralId
   *  （回填不经 updateCase——patch 白名单无此键且 R69 方向相反）。
   *  blob 明文只在主进程内存（R77——不落渲染层返回值/日志） */
  /** AJ30 导出闸（AI 判定批 4 三处守之一；编辑器闸在渲染层 step-forms 的
   *  EXPECT_REQUIRED_KEYS.ai、驱动侧在 core runner 的 runAiExpect）：含
   *  loop / branch 子步的平铺遍历里有没有缺 prompt 的 ai 断言步（缺键或
   *  纯空白都拦——与驱动侧同口径）——有返回错误文案，无返回 null */
  function aiPromptGate(steps: UitestStep[]): string | null {
    const walk = (list: UitestStep[]): UitestStep[] =>
      list.flatMap((step) => {
        // 块子步字段名以 core schema 实况为准：loop 是 steps、branch 是
        // then / else 两臂（同 walk 各自展开）
        if (step.kind === "loop") return [step, ...walk(step.steps)];
        if (step.kind === "branch") {
          return [
            step,
            ...walk(step.then),
            ...(step.else !== undefined ? walk(step.else) : []),
          ];
        }
        return [step];
      });
    const missing = walk(steps).some(
      (step) =>
        step.kind === "expect" &&
        step.matcher === "ai" &&
        (typeof step.args.prompt !== "string" ||
          step.args.prompt.trim().length === 0),
    );
    return missing
      ? "AI 判定断言必须填写判定提示词（args.prompt）后再发布"
      : null;
  }

  handleUser(
    "uitest:casePublishToTeam",
    async (
      _event,
      userId,
      input: {
        caseId?: unknown;
        connId?: unknown;
        carryCredential?: unknown;
        teamCredentialName?: unknown;
      },
    ) => {
      const caseId = requireIntId(input?.caseId, "caseId");
      const connId = requireNonEmptyString(input?.connId, "connId");
      if (
        input?.carryCredential !== undefined &&
        typeof input.carryCredential !== "boolean"
      ) {
        throw new Error("carryCredential 必须为布尔值");
      }
      const carry = input?.carryCredential !== false;
      const teamName = optionalString(
        input?.teamCredentialName,
        "teamCredentialName",
      );
      const row = await UitestRepo.getCase(caseId, userId);
      if (!row) throw new Error("用例不存在或无权访问");
      if (row.storageStateRelPath !== null) {
        // R85：legacy 登录态文件不可凭据化携带——永久拒发（carry 与否均拒，
        // 不调 upload），文案引导重录铸凭据
        throw new Error("请先重录铸凭据再发布");
      }
      if (row.credentialId !== null && !carry) {
        // R62 维持：不携带登录态的登录态用例不发
        throw new Error("登录态用例待团队凭据线");
      }
      if (!row.baseUrl) throw new Error("请先补 baseUrl");
      // AJ30 导出闸：发布前拦下缺 prompt 的 ai 断言步（见上方 aiPromptGate
      // ——三处守之一）；stepsJson 解析失败受控报错（同 replayCase 的读侧
      // 口径——发布不该把解析不了的步骤送进中心库）
      let gateSteps: UitestStep[];
      try {
        gateSteps = parseSteps(row.stepsJson);
      } catch (cause) {
        throw new Error(`步骤快照解析失败: ${describeCause(cause)}`, { cause });
      }
      const gateError = aiPromptGate(gateSteps);
      if (gateError !== null) throw new Error(gateError);
      // FG 批（混版本能力门控，台账 P2-9）：带 frames 的用例先向目标服务端
      // 现取能力、不认得就拒发（见上方 assertTargetKeepsFrames）；放在凭据
      // 上传之前——拒发不留孤儿凭据 blob；不带 frames 零额外请求
      if (stepsUseFrames(gateSteps)) {
        await assertTargetKeepsFrames(registry, connId);
      }
      let credentialRef: string | undefined;
      if (row.credentialId !== null) {
        const plaintext = await UitestRepo.getCredentialPlaintext(
          row.credentialId,
          userId,
        );
        if (plaintext === null) {
          throw new Error("凭据解封失败，请重录后再发布");
        }
        const cred = await UitestRepo.getCredential(userId, row.credentialId);
        const uploaded = requireCentralData<{ id: string; version: number }>(
          await registry.request(connId, "POST", ENDPOINTS.vault.upload, {
            name: teamName ?? cred?.name ?? `凭据${row.credentialId}`,
            plaintext,
          }),
          "凭据上传",
        );
        credentialRef = uploaded.id;
      }
      const published = requireCentralData<{ id: string; version: number }>(
        await registry.request(connId, "POST", ENDPOINTS.caseLibrary.publish, {
          name: row.name,
          baseUrl: row.baseUrl,
          description: row.description,
          stepsJson: row.stepsJson,
          tagsJson: row.tagsJson,
          configJson: row.configJson,
          ...(credentialRef !== undefined ? { credentialRef } : {}),
        }),
        "发布",
      );
      // attachCentral 失败缓解（P2-4 廉价方案，spec 第三批 §3-2）：此刻
      // 中心行已落（publish 成功），本地行却未回填 centralId——原样透传会
      // 让用户重试发布，在中心库再产出一份重复行。改抛带 centralId 的自
      // 救文案（拉取对齐即恢复关联）；进程日志侧留痕（warn 带 caseId/
      // centralId/底层错误）。协议级补偿（publish 幂等键）记账远期
      try {
        await UitestRepo.attachCentral(caseId, userId, published.id);
      } catch (e) {
        Log.warn(
          `uitest 发布回填失败 (case ${caseId}, centralId ${published.id})`,
          e,
        );
        throw new Error(
          `发布成功但本地关联失败（centralId=${published.id} 已在团队库）——重试发布将产生重复，请以该 centralId 拉取对齐或联系管理员清理`,
          { cause: e },
        );
      }
      return { centralId: published.id, version: published.version };
    },
  );

  /** 拉取（R68 幂等双用途 + R83 凭据对齐）：remote get 全量 → 凭据对齐
   *  （vaultGet 失败窗口本地零写——对齐先于落库）→ upsertCentralCache 六
   *  字段建行/刷新（configJson 转发 detail 值——EN1 工程版批 1 Task 12a，
   *  旧 server 载荷缺席归一 null）→ 对齐产物挂接（credentialId 补挂，
   *  upsertCentralCache 不动本地字段）；凭据软删 404 → credentialSkipped:
   *  true（用例照常落库，不挂接不清引用） */
  handleUser(
    "uitest:casePullFromTeam",
    async (
      _event,
      userId,
      input: {
        centralCaseId?: unknown;
        connId?: unknown;
        workspaceId?: unknown;
      },
    ) => {
      const centralCaseId = requireNonEmptyString(
        input?.centralCaseId,
        "centralCaseId",
      );
      const connId = requireNonEmptyString(input?.connId, "connId");
      const workspaceId = requireIntId(input?.workspaceId, "workspaceId");
      const detail = requireCentralData<{
        id: string;
        name: string;
        baseUrl: string;
        description?: string | null;
        stepsJson: string;
        tagsJson?: string | null;
        configJson?: string | null;
        credential?: TeamCredentialMeta | null;
      }>(
        await registry.request(connId, "GET", centralGetPath(centralCaseId)),
        "拉取",
      );
      let aligned: {
        localCredentialId: number | null;
        skipped: boolean;
      } | null = null;
      if (detail.credential?.ref) {
        aligned = await alignTeamCredential(
          registry,
          userId,
          connId,
          detail.credential,
          `团队凭据（${detail.name}）`,
        );
      }
      const cache = await UitestRepo.upsertCentralCache(userId, workspaceId, {
        centralId: detail.id,
        name: detail.name,
        baseUrl: detail.baseUrl,
        description: detail.description ?? null,
        stepsJson: detail.stepsJson,
        tagsJson: detail.tagsJson ?? null,
        configJson: detail.configJson ?? null,
      });
      if (aligned && !aligned.skipped && aligned.localCredentialId !== null) {
        await UitestRepo.attachCaseCredential(
          cache.caseId,
          userId,
          aligned.localCredentialId,
        );
      }
      return {
        caseId: cache.caseId,
        created: cache.created,
        ...(aligned?.skipped ? { credentialSkipped: true as const } : {}),
      };
    },
  );

  /** 同步（R67/R68 + R83 对齐同径）：本地行查 centralId（无 → 拒——未关联
   *  无同步面）→ remote get：HTTP 404 = 中心已删 → detachCentral 恢复私有；
   *  成功 → 凭据对齐（同拉取四分支）→ upsertCentralCache 刷新（查径沿用
   *  本地行 workspaceId，行随空间移动后仍命中自己）→ 挂接；其余 remote
   *  失败透传不误 detach */
  handleUser(
    "uitest:caseSyncFromTeam",
    async (_event, userId, input: { caseId?: unknown; connId?: unknown }) => {
      const caseId = requireIntId(input?.caseId, "caseId");
      const connId = requireNonEmptyString(input?.connId, "connId");
      const row = await UitestRepo.getCase(caseId, userId);
      if (!row) throw new Error("用例不存在或无权访问");
      if (!row.centralId) throw new Error("未关联团队用例，无法同步");
      const envelope = await registry.request(
        connId,
        "GET",
        centralGetPath(row.centralId),
      );
      if (envelope.status === 404) {
        await UitestRepo.detachCentral(caseId, userId);
        return { synced: false, detached: true };
      }
      const detail = requireCentralData<{
        id: string;
        name: string;
        baseUrl: string;
        description?: string | null;
        stepsJson: string;
        tagsJson?: string | null;
        configJson?: string | null;
        credential?: TeamCredentialMeta | null;
      }>(envelope, "同步");
      let aligned: {
        localCredentialId: number | null;
        skipped: boolean;
      } | null = null;
      if (detail.credential?.ref) {
        aligned = await alignTeamCredential(
          registry,
          userId,
          connId,
          detail.credential,
          `团队凭据（${detail.name}）`,
        );
      }
      await UitestRepo.upsertCentralCache(userId, row.workspaceId, {
        centralId: row.centralId,
        name: detail.name,
        baseUrl: detail.baseUrl,
        description: detail.description ?? null,
        stepsJson: detail.stepsJson,
        tagsJson: detail.tagsJson ?? null,
        configJson: detail.configJson ?? null,
      });
      if (aligned && !aligned.skipped && aligned.localCredentialId !== null) {
        await UitestRepo.attachCaseCredential(
          caseId,
          userId,
          aligned.localCredentialId,
        );
      }
      return {
        synced: true,
        detached: false,
        ...(aligned?.skipped ? { credentialSkipped: true as const } : {}),
      };
    },
  );

  // —— 团队凭据上传编排（四期四线 T3，R77/R82）————————————————————
  // 本地凭据选取上传团队 vault：blob 明文只在主进程内存流转（解封 →
  // transport 直调 vault/upload），invoke 返回值恰 {id, version, restored}
  // 无 plaintext（Review Focus 1）；渲染层无 vault/upload 直通通道

  handleUser(
    "uitest:vaultUploadFromLocal",
    async (
      _event,
      userId,
      input: { localCredentialId?: unknown; name?: unknown; connId?: unknown },
    ) => {
      const localCredentialId = requireIntId(
        input?.localCredentialId,
        "localCredentialId",
      );
      const connId = requireNonEmptyString(input?.connId, "connId");
      const name = optionalString(input?.name, "name");
      const cred = await UitestRepo.getCredential(userId, localCredentialId);
      if (!cred) throw new Error("凭据不存在或无权访问");
      const plaintext = await UitestRepo.getCredentialPlaintext(
        localCredentialId,
        userId,
      );
      if (plaintext === null) {
        throw new Error("凭据解封失败，请重录后再上传");
      }
      return requireCentralData<{
        id: string;
        version: number;
        restored: boolean;
      }>(
        await registry.request(connId, "POST", ENDPOINTS.vault.upload, {
          name: name ?? cred.name,
          plaintext,
        }),
        "凭据上传",
      );
    },
  );

  // —— 录制四通道（第二批 Task 4，spec R20/R21）————————————————————
  // recordStart/recordStop 经 runRecordOp FIFO 串行（stop 撞在途 start 的
  // 「停丢」窄窗收口）；recordStart：credentialId 非空先经 resolveStorageState
  // 解登录态（解封失败拒录——受控错误原样透传不 catch 不 start；行形状恰
  // {credentialId, storageStateRelPath:null}，录制只走 vault 源）→ 幂等
  // stop（无会话 no-op 不回调；已录 → stopped→started 时序由 host 回调
  // 自发，IPC 不合成）→ 回收旧 storage（替换会话先清旧 tmp）→ start；
  // start 失败 host 已广播 failed 再 rethrow——此处无 catch，不重复广播

  /** 拾取目标枚举（PickKind 的值面单源；渲染层断言工具栏四入口 R17） */
  const PICK_KINDS: readonly PickKind[] = [
    "locator",
    "assertVisible",
    "assertText",
    "assertValue",
  ];
  const isPickKind = (value: string): value is PickKind =>
    (PICK_KINDS as readonly string[]).includes(value);

  handleUser(
    "uitest:recordStart",
    async (
      _event,
      userId,
      input: {
        startUrl?: unknown;
        credentialId?: unknown;
        caseId?: unknown;
      },
    ) => {
      const startUrl = optionalString(input?.startUrl, "startUrl");
      let credentialId: number | undefined;
      if (input?.credentialId !== undefined) {
        if (!Number.isInteger(input.credentialId)) {
          throw new Error("credentialId 必须为整数");
        }
        // Number.isInteger 不收窄 unknown（caseUpdate 先例同款 cast）
        credentialId = input.credentialId as number;
      }
      // 可选 caseId（第三批 spec §3-5）：编辑面录制传本例 id，host 会话
      // 记忆并随 recordStep/recordStatus 广播附带（空白拾取会话缺省不带）
      let caseId: number | undefined;
      if (input?.caseId !== undefined) {
        if (!Number.isInteger(input.caseId)) {
          throw new Error("caseId 必须为整数");
        }
        caseId = input.caseId as number;
      }
      return runRecordOp(async () => {
        // 解析先于任何停启动作：拒录时旧会话与旧 storage 均不受影响
        let storage: ResolvedStorageState | null = null;
        if (credentialId !== undefined) {
          storage = await resolveStorageState(
            userId,
            { credentialId, storageStateRelPath: null },
            { dataRoot: appDataHome(), repo: UitestRepo },
          );
        }
        await recorderHost().stop();
        await maybeCleanupStorage();
        // 先挂账再 start：start 失败经 host failed 回调回收新 tmp（无泄漏窗）
        currentStorage = storage;
        await recorderHost().start({
          ...(startUrl !== undefined ? { startUrl } : {}),
          ...(storage ? { storageStatePath: storage.path } : {}),
          ...(caseId !== undefined ? { caseId } : {}),
          locale: await currentUitestLocale(),
        });
      });
    },
  );

  handleUser("uitest:recordStop", async () => {
    // stopped 广播由 host onStatus 回调承担（幂等：无会话 no-op 不回调）
    // ——通道自身不广播。出参（清欠批 2026-12-28）：停录前导出的登录态经
    // sealSecret 密封回给渲染层（保存用例时可铸新凭据 / 刷新既有凭据）；
    // 无会话 / 空登录态 / 导出失败时 host 回 null。密封返回 null 属不可达
    // 态（导出非空时）——只 warn 不抛：录制的步骤已拿到，登录态存不了
    // 只少一个保存选项，不能让停录失败
    return runRecordOp(async () => {
      const exported = await recorderHost().stop();
      if (exported === null) return null;
      const sealed = await sealSecret(CREDENTIAL_FIELD, exported);
      if (sealed === null) {
        Log.warn(
          "uitest 录制登录态密封返回空（导出非空时不可达）——本次不提供凭据保存",
        );
        return null;
      }
      return sealed;
    });
  });

  handleUser("uitest:pickStart", async (_event, _userId, kind: unknown) => {
    if (typeof kind !== "string" || !isPickKind(kind)) {
      throw new Error(
        "kind 必须为 locator | assertVisible | assertText | assertValue 之一",
      );
    }
    // 无会话 host throw 原样透传（IPC 层须先 recordStart）
    await recorderHost().startPick(kind);
  });

  handleUser("uitest:pickCancel", async () => {
    recorderHost().cancelPick();
  });

  // 目录与本地字段七通道（DR 批1 Task 4）与复制用例通道（DR 批1 Task 5）在
  // 独立文件注册——Application 装配与 E2E 冒烟都只调本函数，通道集合对外
  // 仍是这一个入口
  registerUitestOrganizeIpc();

  // 批量运行两通道（DR 批1 Task 8，DR23/DR69）：顺序执行与停止在
  // case-batch-run.ts（纯逻辑），这里注入无会话重放——用例页的批量运行不
  // 带实时画面（observe=false，DR23）；进度经 sendScreencastFrame 推
  // batchProgress
  registerUitestBatchIpc({
    replay: (userId, caseId) => replayCase(userId, caseId, { observe: false }),
    emit: (event) => sendScreencastFrame("uitest:batchProgress", event),
  });

  // 跨用例的运行查询通道（DR 批2 Task 1，DR35/DR36/DR66）：运行记录页的
  // 数据源——行 / 总数 / 分状态计数恒三条原生查询，归属过滤在 repo 的
  // SQL 里；入参校验在 uitest-ipc-runs（ipc-args 助手）。DR 批2 Task 2 起
  // 同一次调用另注册清理旧记录通道 uitest:runPrune（DR37）
  registerUitestRunsIpc();

  // 详情页四通道（DR 批3 Task 5，DR45/DR61–DR64/DR66）：版本历史 / 单版
  // 读取 / 回滚，与已录 HAR 文件清单——归属校验与入参校验在
  // uitest-ipc-case-detail，版本差异摘要在那里现算（core 的 version-diff）
  registerUitestCaseDetailIpc();

  // 概览通道（DR 批4 Task 3，DR66）：概览页的数据源——入参 { workspaceId,
  // days }，时间窗 / 活动面 / 健康面 / 「需要关注」在主进程算好；恒四条
  // 语句依次执行，归属过滤在 repo 的 SQL 里，入参校验与取数在
  // uitest-ipc-overview。不带 deps：「现在」取真实时钟
  registerUitestOverviewIpc();

  // 失败诊断通道（uitest AI 判定批 3，AJ18，spec 2026-12-31-uitest-llm-judgment
  // §5.3）：错误摘要卡「AI 解释」的通道面——归属 / caseId 防串 / running
  // 拒绝在 uitest-ipc-diagnose，per-run 在途与三段 prompt 编排在
  // uitest-diagnose（成功落列 testRun.diagnosisText、失败不落列）
  registerUitestDiagnoseIpc();
}
