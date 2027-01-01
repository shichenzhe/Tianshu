/**
 * UI 测试（uitest）AI 工具组（T8，spec §5 会话内一期 8 工具 + 工程版
 * 批 3 EN10 uitest_har）：open/snapshot/act/extract/expect/screenshot/
 * uitest_har/save_case/close。全依赖注入
 * （host/repo/screencast 装配/落盘根），零注册副作用——真实接线在 T9
 * tool-registry 装配。行为契约：
 * - 会话门禁：ctx.sessionId null（图执行等无会话面）统一 fail
 *   「uitest 工具仅会话可用」；活跃 page 经 host.forSession 解析，
 *   未开 → fail 引导 uitest_open；
 * - open：assertUrl（SSRF/协议）先于一切；storageState 仅文件名（拼
 *   storageStatesDir，basename 防穿越），预检失败走宿主受控文案——
 *   绝不回显文件内容（Review Focus 4，凭据防泄漏）；observe 经注入
 *   装配启动 CDP screencast，启动失败不拖垮 open 且兜底 detach 已开
 *   CDP 会话（T7 交接注记）；
 * - snapshot：ariaSnapshot 截 16KB 回喂（终审修复：切在上限内最后一个
 *   换行处——回喂里被截短的 ref 会指向 aria 表里另一个真实元素），全文
 *   解析存本会话 aria 表——ref 是即席身份（跨快照不稳），持久化前经
 *   ariaToLocatorChain 折算为语义定位链（R4：产物零 ref/idx）；
 * - act：ref 查 aria 表折算定位链，或 locators 直供；成功后记入会话
 *   轨迹（折算在动作时完成——aria 表随后续快照替换不影响已记步骤）；
 * - PA 批 1（Task 2）：snapshot 改走 Playwright ai 模式取 ref（D1——
 *   1.65.1 默认模式不输出 ref）；按 ref 失败文案引导 locators 直供；
 * - PA 批 1（Task 3）：snapshot 定向与深度参数——locators 非空数组=
 *   定向取该元素子树（firstMatchedLocator 解析、count() 判唯一——多命中
 *   与解析、计数抛错 fail 受控文案；零命中进 Task 5 的轮询窗），depth
 *   透传 ariaSnapshot（1–20 整数）；超 16KB 截断文案指向这两参数；aria
 *   表更新规则见 Task 4；
 * - PA 批 1（Task 4）：aria 表更新规则——整页快照整体替换（旧 ref 全
 *   失效），定向快照按 ref 增补（upsertAriaTable：后到者覆盖同 ref
 *   条目，其余保持原序；元素对象原样合并，inFrame 条目保留）——先整
 *   页后定向下钻时旧 ref 仍可按 ref 操作；
 * - PA 批 3（Task 3）：snapshot 认识 iframe——aria 表元素带 frames（锚点
 *   frame 的元素：主 frame 首个文档不写键、整页导航后 frames: []；iframe
 *   行下的元素：探测到的路径，探测无果不写）；返回末尾另起一行附
 *   「[frame 图例] fN=<路径标签>」（锚点条目排最前、探测条目按编号升序，
 *   超限截断时仍排在截断提示之后；没有条目不附）；新增 frames 入参
 *   （只取该 frame 的快照，与 locators 同传时 locators 在该 frame 内定位；
 *   frames 非空同样按定向增补 aria 表）；探测只针对 iframe 行下元素的
 *   前缀，锚点前缀取自快照结构——主 frame 首个文档（ref 无前缀）且页面
 *   没有 iframe 时零探测、不写 frames 键、不附图例，返回与此前逐字一致
 *   （首个文档带 iframe 时照常探测、附图例）；
 * - PA 批 3（Task 4）：act/extract/expect 带 frames 入参（与 snapshot 共
 *   用 framePathToolSchema）——直供时非空 frames 落进步骤对象（紧跟
 *   locators，空数组不落键），驱动据此进 frame；act 按 ref 时 frame 路
 *   径取自 aria 表条目的 frames（与 frames 入参同传即拒，不静默忽略
 *   其一）——条目没有路径而元素在 iframe 行下、或 ref 带 f 前缀时明确
 *   拒绝并给出重拍与直供两条出路，不落到主 frame；按 ref 的两条失败
 *   引导（折不出定位链、动作失败后缀）在元素带非空 frames 时改提
 *   「locators + frames 直供」，主页面元素的文案不变；
 * - PA 批 3（Task 5）：定向解析加 2 秒轮询窗（SNAPSHOT_TARGET_WAIT_MS，
 *   SNAPSHOT_TARGET_POLL_MS 节拍）——locators 或 frames 非空时「未命中」
 *   （定位链未命中、frame 路径某层未命中）窗内重试、命中即成功；窗尽
 *   才 fail（定位链未命中沿用原文案，frame 路径指名「进入 frame 失败」）；
 *   命中多个、解析/计数抛错、frame 路径的永久性错误（UitestFrameError）
 *   立即失败不进窗；不定向（locators 与 frames 皆空）照旧零新增调用；
 * - PA 批 4a（Task 7，2026-12-12）：uitest_act 增 to / toRef（drag 的目标
 *   定位链——to 直供，toRef 按 ref 折算）；源与目标须在同一 frame（跨
 *   frame 暂不支持）；动作枚举改引 core 的 ACT_ACTIONS；
 * - PA 批 4a 终审修复波（2026-12-12）：源按 ref 的 drag 而驱动报「拖拽
 *   目标定位链未命中」时，失败后缀改谈目标（重拍后换 toRef，或改用 to
 *   直供）——按 ref 的通用后缀谈的是源的 ref；其余失败后缀逐字不变。
 * - PA 批 4b（Task 4，2026-12-14）：uitest_act 增 files（upload 的上传
 *   文件，内容内联）；修复 prompt 的省略哨兵不执行、不进轨迹；save_case
 *   更新模式按步序号 + 文件序号从既有用例回填并做内容保全（heal 触发或
 *   步骤带哨兵；既有用例解析不了则保存失败），新建模式拒收哨兵。
 * - PA 批 4c（Task 1，2026-12-15）：会话级常驻驱动——uitest_open 拿到页面
 *   即为该会话建一次驱动（早于导航，监听在加载期间就在场），close 或重开
 *   换页时失效；act/extract/expect/screenshot 经 resolveSession 取用，不再
 *   每次调用装配（旧做法每次往页面挂 3 个不再摘除的网络监听）；
 * - PA 批 4c（Task 5，2026-12-15）：act 增 dialog（本步触发的对话框的处置
 *   方式，步骤键序在 files 之后、value 之前）；本步有对话框被缺省取消时
 *   回喂附说明与出路（dialogNoteSince）；expect 开放 dialog / download 两个
 *   事件 matcher（读常驻驱动的事件缓冲——语义是本次会话页存活期内出现过）；
 * - PA 批 4c 终审修复波（2026-12-16）：会话侧迟到的对话框——动作返回之后才
 *   弹、被缺省取消的框（接口预检后才弹的确认框、定时器、uitest_open 加载期间
 *   弹的框）此前落在两次取 mark 之间、永不上报；现在每个常驻驱动条目带一个
 *   回喂游标（已回喂到的对话框序号 fedSeq），uitest_act / uitest_expect /
 *   uitest_snapshot 三处取用（dialogNoteSince）：回喂末尾附「上一步之后」的
 *   迟到提示、游标推到缓冲末条——每个框只报一次；act 失败的回喂只带迟到
 *   提示（本步期间的留给下一次），「断言执行失败」那条不取用；
 * - uitest_har（工程版批 3 EN10 情报侧）：caseId 经 getCase(userId)
 *   归属预检（final review P2-1——多账号数据根隔离面），列/读批 2 HAR
 *   录制产物（<harDir>/<caseId>/<ts>.har）供会话 LLM 提炼 netMocks 草案
 *   ——仅请求面摘要回喂（≤20 条截断计数，body 不出），提炼结果经
 *   save_case 的 configJson.netMocks 落库；DR 批3 Task 5：清单的列举与
 *   fileName 的穿越守卫改用 har-files 的 listHarFiles / isHarFileName（规则
 *   单份——详情页的 HAR 清单通道与 runCase 的 harName 同一条），清单的
 *   输出文本不变；
 * - save_case：steps 省略汇总轨迹（白名单 goto/act/expect/screenshot
 *   进，snapshot/extract/close 不进——R11 extract 是证据型无重放语义，
 *   Review Focus 3）；保存后 openEphemeral 独立 context 同步验证重放
 *   （runTestSteps + assertUrl 注入），步骤结果落库并回喂通过率/首
 *   失败（R10：更新模式且该用例最近 run failed → triggerType=heal）；
 *   finishRun 带失败归类 failureCategory（DR60——failureCategoryOf，与
 *   replayCase 共用）；验证 context 必 close（Review Focus 5）；createRun
 *   后落库中断则 run 就地 best-effort 收口 error（防悬挂 running——R12
 *   只兜应用重启）；
 * - vault 写侧（三期 R34/R40/R41）：保存前导出活会话登录态
 *   （exportSessionStorageState）——空态跳过不铸；非空 sealSecret 入库，
 *   首存新铸（缺省名「<用例名>-<月日>」credentialName 可覆写）/更新
 *   模式已有 credentialId 就地刷新（id 不变，共享凭据一处重录多用例
 *   生效）；铸凭据落位即清 relPath（终审 I1 迁移完成语义——credentialId
 *   与 relPath 不双非空，R85 拒发「重录铸凭据再发布」引导可达；就地刷
 *   新分支同款并入 null——杂项收尾批核销）；
 * - 验证重放读侧（三期 R40）：与 replayCase 同语义（resolveStorageState
 *   单份）按保存后用例行 credentialId ?? relPath 解析登录态喂临时
 *   context——后续 replayCase 行为预演；
 * - 验证重放捕获模式视觉 ctx（台账裁定 T2 Ruling 注入）：loadBaseline
 *   读真基线目录（P2-1）——update 模式基线在（stepsJson 未变，repo R29
 *   不清）走比对语义（heal 不再静默 bless 漂移），不在（stepsJson 变 →
 *   repo 已清）走重捕获；create 模式恒 null（首跑捕获），内存 stash 待
 *   保存完成后 flush（detail「已捕获基线」保真），saveDiff no-op；
 * - 一期工具面无 uitest_wait——wait 步仅当 steps 显式提供时存在（其
 *   for:timeout 的 timeoutMs>ms 须知记于 save_case 参数描述）。
 * - 批 4（AJ27/AJ29，spec 2026-12-31-uitest-llm-judgment）：save_case
 *   验证重放装配 AI 断言 judge——deps.makeJudge 注入（resolveLocale
 *   同款先例：本模块图不引 prisma/langchain，真装配经
 *   installUitestTools 注入与 replayCase 同一份 makeUitestJudge 三态；
 *   缺席时 ai 步按 A2 口径 fail）；uitest_expect 拒收 matcher=ai——
 *   zod 枚举天然不含 ai + execute 顶部 guard 显式指引文案（会话内
 *   即时断言无 judge 端口，ai 判定步只能进用例 steps 经重放执行）。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  ACT_ACTIONS,
  ACT_DIALOGS,
  ariaToLocatorChain,
  assertOmittedUploadsKept,
  backfillOmittedUploads,
  baselineFileName,
  classifyUitestFailure,
  dialogMarkOf,
  dismissedDialogsSince,
  FRAME_PATH_MAX_DEPTH,
  firstMatchedLocator,
  frameKeyOfRef,
  makePlaywrightDriver,
  mergeVars,
  omittedUploadAt,
  parseAriaSnapshot,
  parseCaseConfig,
  parseSteps,
  resolveScope,
  runTestSteps,
  serializeCaseConfig,
  serializeSteps,
  stepsHaveAiExpect,
  uitestUploadFilesSchema,
  UPLOAD_CONTENT_OMITTED,
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
  type ActAction,
  type ActDialog,
  type AriaElement,
  type FramePath,
  type LocatorHint,
  type LocatorChain,
  type PlaywrightLocatorLike,
  type PlaywrightPageLike,
  type PlaywrightScopeLike,
  type StepOutcome,
  type UitestAiJudge,
  type UitestCaseConfig,
  type UitestDriver,
  type UitestFailureHint,
  type UitestStep,
  type UitestUploadFile,
  type VisualContext,
} from "@tianshu/core";
import { assertUrl } from "../../security/assert-url";
import { sealSecret } from "../../security/secret-field";
import type { ToolContext, ToolDefinition } from "../agent/file-tools";
import { fail } from "../agent/file-tools";
import { describeCause } from "./ipc-args";
import { isHarFileName, listHarFiles } from "./har-files";
import { runDurationMs } from "./run-duration";
import { CONTEXT_VIEWPORT, type UitestHost } from "./uitest-browser";
import { annotateSnapshotFrames } from "./uitest-frame";
import type UitestRepo from "./uitest.repo";
import {
  CREDENTIAL_FIELD,
  resolveStorageState,
  type ResolvedStorageState,
} from "./uitest-storage-state";
import type {
  CdpSessionLike,
  ScreencastFramePayload,
  ScreencastHandle,
  startScreencast,
} from "./uitest-screencast";

type ActStep = Extract<UitestStep, { kind: "act" }>;
type ExtractStep = Extract<UitestStep, { kind: "extract" }>;
type ExpectStep = Extract<UitestStep, { kind: "expect" }>;

const NO_SESSION_ID = "uitest 工具仅会话可用";
const NO_SESSION =
  "当前会话没有活跃的测试浏览器页——先调用 uitest_open 打开页面";
/** 快照回喂截断（16KB 字符；aria 表按全文解析，截断只影响回喂） */
const SNAPSHOT_FEED_MAX_CHARS = 16 * 1024;
/** 快照超时（ms）：ai 模式快照生成较慢，显式限时防挂死 */
const SNAPSHOT_TIMEOUT_MS = 5000;
/** 快照 depth 上限（PA 批 1 Task 3）：1–20 整数，防超深全树重拍 */
const SNAPSHOT_DEPTH_MAX = 20;
/** 定向快照解析轮询窗（PA 批 3 Task 5）：目标元素与 frame 路径晚渲染是
 *  轮询中间态，窗内未命中才判失败（ms） */
const SNAPSHOT_TARGET_WAIT_MS = 2000;
/** 定向快照解析轮询节拍（ms） */
const SNAPSHOT_TARGET_POLL_MS = 100;
/** 定向快照定位链未命中的窗尽文案（PA 批 1 Task 3 的零命中文案逐字保留
 *  ——Task 5 起零命中先进轮询窗，窗尽才报） */
const SNAPSHOT_TARGET_MISS =
  "定向快照失败：定位链未命中——请确认元素已渲染，或调整 locators";

/** IPC 广播面（T9 薄壳注入 sendScreencastFrame；测试注入 mock）：screencast
 *  帧通道之外扩 run 完成事件（P2 终审修 4）——save_case 验证重放落 run 行
 *  后广播，先例 uitest-ipc replayCase 同事件同载荷（30s staleTime 内列表
 *  徽标不再陈旧）；载荷联合与 sendScreencastFrame 面逐字对齐 */
export type UitestBroadcastFn = (
  channel: "uitest:screencastFrame" | "uitest:runFinished",
  payload:
    | ScreencastFramePayload
    | { runId: number; caseId: number; status: "passed" | "failed" | "error" },
) => void;

export interface UitestToolsDeps {
  host: UitestHost;
  repo: typeof UitestRepo;
  /** 截图落盘根：repo.saveStepScreenshot/saveSessionScreenshot 的 rootDir
   *  形参（数据分组根——repo 内部自拼 uitest/runs、uitest/session 子树；
   *  兼作验证重放读侧登录态解析的 dataRoot——relPath 基准与 vault 临时
   *  文件落点，uitest-storage-state 单份消费） */
  shotsRootDir: () => string;
  /** storageState 文件目录（uitest_open 的 storageState 文件名拼此目录） */
  storageStatesDir: () => string;
  /** 视觉基线目录（三期 R25，save_case 捕获模式 ctx 落基线图的根——
   *  内部自拼 <caseId>/step-<n>.png） */
  baselinesDir: () => string;
  /** HAR 录制目录（工程版批 3 EN10——uitest_har 工具列/读批 2 录制
   *  产物；内部自拼 <caseId>/<ts>.har） */
  harDir: () => string;
  /** observe:true 观察流装配（T9 薄壳注入真实 CDP/IPC send；测试注入
   *  mock）——三者须齐备才启动，缺省 observe 静默跳过；sendFrame 兼作
   *  run 完成事件广播面（P2 终审修 4，类型 UitestBroadcastFn） */
  startScreencastFn?: typeof startScreencast;
  newCdp?: (page: PlaywrightPageLike) => Promise<CdpSessionLike>;
  sendFrame?: UitestBroadcastFn;
  /** 测试浏览器 locale 现读面（locale 功能批）：每次开 context 前由装配
   *  层现读（option 改动无需重启）；缺省/抛错 → 不带 locale 键（Playwright
   *  缺省 en-US，既有行为保持） */
  resolveLocale?: () => Promise<string>;
  /** 批 4（AJ27，spec 2026-12-31-uitest-llm-judgment）：save_case 验证重放
   *  的 AI 断言 judge 装配——deps 注入（resolveLocale 同款先例：本模块
   *  图不引 prisma/langchain，真装配经 installUitestTools 闭包注入——
   *  与 replayCase 同一份 makeUitestJudge 三态语义）。缺省缺席时验证
   *  重放不带 judge：显式 steps 的 ai 步按 core 的 AI_ASSERT_UNAVAILABLE
   *  判 failed（A2 宿主未支持口径） */
  makeJudge?: (
    userId: number,
    caseId: number,
    caseRow: { configJson: string | null },
  ) => Promise<UitestAiJudge>;
}

/** ariaSnapshot 不在 PlaywrightPageLike 裁剪面内（T4 未纳入）——真实
 *  playwright Locator 自带此方法，局部结构收窄消费（不改 core 接口）。
 *  PA 批 1（D1）：快照改走 ai 模式（1.65.1 默认模式不输出 ref）——
 *  options 带 mode/timeout；depth 透传已接线（Task 3 定向与深度参数） */
interface AriaSnapshotArgs {
  mode: "ai";
  timeout: number;
  depth?: number;
}

interface AriaSnapshotFace {
  ariaSnapshot(args: AriaSnapshotArgs): Promise<string>;
}

/** 快照回喂截断（PA 批 1）：在上限内最后一个换行处切——aria 表按全文解析，
 *  回喂里被截短的 ref（如 `[ref=e4300]` 只剩 `[ref=e430`）会指向表里另一个
 *  真实元素；上限内没有换行时退回硬切 */
function truncateSnapshotFeed(raw: string): string {
  const cut = raw.lastIndexOf("\n", SNAPSHOT_FEED_MAX_CHARS);
  return raw.slice(0, cut < 0 ? SNAPSHOT_FEED_MAX_CHARS : cut);
}

/** 快照回喂（PA 批 3 Task 3）：超 16KB 截断与提示照旧；frame 图例非空时
 *  在末尾另起一行追加——排在截断提示之后（图例是整份快照的 frame 索引，
 *  aria 表按全文标注，不随正文截断丢失） */
function buildSnapshotFeed(raw: string, legend: string): string {
  const feed =
    raw.length > SNAPSHOT_FEED_MAX_CHARS
      ? `${truncateSnapshotFeed(raw)}\n…（快照超 16KB 已截断：共 ${raw.length} 字符——可用 locators 定向子树，或 depth 调浅后重拍）`
      : raw;
  return legend === "" ? feed : `${feed}\n[frame 图例] ${legend}`;
}

/** IO 异常是否 ENOENT（基线缺失判定与 uitest_har 探目录的窄口径——其余
 *  IO 异常不静默吞；与 uitest-ipc / har-files 同款单份各持（文件间互不
 *  import 内部助手）） */
function isEnoent(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/** 解析失败的受控结果（判别联合的失败臂）：快照目标、按 ref 的定位目标、
 *  drag 的目标三种解析共用（照 SessionResolution 先例） */
type TargetFailure = { ok: false; result: ReturnType<typeof fail> };

/** 快照目标解析结果（PA 批 1 Task 3）：ok=可取快照的 locator 面，
 *  targeted=是否定向（非空 locators，或非空 frames——PA 批 3 Task 3；
 *  Task 4 aria 表更新规则按此分支，execute 不重算——两处判定不漂移）；
 *  ok=false 时 result 为受控 fail */
type SnapshotTargetResolution =
  { ok: true; targeted: boolean; target: AriaSnapshotFace } | TargetFailure;

/** 快照目标解析成功结果：locator 面统一在此转 AriaSnapshotFace */
function snapshotTarget(
  targeted: boolean,
  target: unknown,
): SnapshotTargetResolution {
  return {
    ok: true,
    targeted,
    target: target as unknown as AriaSnapshotFace,
  };
}

/** 目标解析失败结果：受控 fail（文案由调用点给出）——快照目标、按 ref 的
 *  定位目标、drag 的目标三种解析共用；返回类型是失败臂本身，三种判别
 *  联合都收 */
function targetFailure(message: string): TargetFailure {
  return { ok: false, result: fail(message) };
}

/** setTimeout 的 Promise 包装（定向快照解析的轮询节拍；core 的 sleep 未
 *  导出，本文件自带一份） */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** frame 路径的永久性错误（驱动不支持/层命中不唯一/层不可进入——驱动的
 *  UitestFrameError 类未导出，按构造时设的 name 判别）：路径配置错不是
 *  「还没渲染」的轮询中间态 */
function isFrameError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === "UitestFrameError";
}

/** 定向链解析/计数抛错的受控 fail 文案（解析与计数间页面导航抛错如
 *  Execution context was destroyed 同走此条；PA 批 3 Task 5 起只用于
 *  立即失败——零命中改走轮询窗） */
function chainResolveFailure(cause: unknown): string {
  return `定向快照失败：${describeCause(cause)}——请确认元素已渲染，或调整 locators`;
}

/** 定位链命中多个元素的受控 fail 文案（须唯一——细化建议） */
function multipleHitsFailure(n: number): string {
  return `定向快照失败：定位命中 ${n} 个元素（须唯一）——请用 css 细化（如 :nth-child），或改取其容器`;
}

/** frame 路径窗尽（始终没能进入目标 frame）的受控 fail 文案：指名
 *  「进入 frame 失败」并指向 frames 路径——与定位链未命中的文案区分开 */
function frameEntryFailure(cause: unknown): string {
  return `定向快照失败：进入 frame 失败（${describeCause(cause)}）——请确认 iframe 已渲染，或检查 frames 路径`;
}

/** 窗尽（最后一轮仍是 miss）的受控 fail 文案：定位链未命中沿原文案；
 *  进 frame 未成指名「进入 frame 失败」 */
function windowEndFailure(cause: unknown): string {
  return cause === undefined ? SNAPSHOT_TARGET_MISS : frameEntryFailure(cause);
}

/** 快照目标解析单轮结果（PA 批 3 Task 5）：hit=可取快照的 locator（已判
 *  唯一）；miss=本轮未命中（cause 缺省=定位链未命中，带 cause=进 frame
 *  时抛错——层未命中、进入时的瞬时错误都是轮询中间态）；fail=立即失败
 *  的受控文案（命中多个、解析/计数抛错、frame 路径永久性错误） */
type SnapshotTargetAttempt =
  | { kind: "hit"; target: PlaywrightLocatorLike }
  | { kind: "miss"; cause?: unknown }
  | { kind: "fail"; message: string };

/** 定向链解析单轮（chain 非空）：firstMatchedLocator 链内首个 count()>0
 *  者胜出，唯一性由其后的 count() 复判——零命中是本轮 miss（轮询的中间
 *  态，去留归 pollSnapshotTarget 的轮询窗）；命中多个（>1）与解析、计数
 *  抛错立即 fail。count() 与解析同进一个 try——解析与计数间页面导航抛错
 *  （Execution context was destroyed 等）走同一条受控文案 */
async function attemptDirectedChain(
  scope: PlaywrightScopeLike,
  chain: LocatorChain,
): Promise<SnapshotTargetAttempt> {
  try {
    const matched = await firstMatchedLocator(scope, chain);
    if (matched === undefined) return { kind: "miss" };
    const n = await matched.count();
    if (n > 1) return { kind: "fail", message: multipleHitsFailure(n) };
    return { kind: "hit", target: matched };
  } catch (cause) {
    return { kind: "fail", message: chainResolveFailure(cause) };
  }
}

/** 快照目标解析单轮：先按 frames 经 resolveScope 逐层进 frame（空数组 =
 *  page 本身，零定位调用）——抛错时 frame 路径的永久性错误立即 fail
 *  （原因原文透出），其余（层未命中、进入时的瞬时错误）是本轮 miss；
 *  chain 为空=该 frame 的整页 body，非空在该 frame 内定向
 *  （attemptDirectedChain） */
async function attemptSnapshotTarget(
  page: PlaywrightPageLike,
  chain: LocatorChain,
  frames: FramePath,
): Promise<SnapshotTargetAttempt> {
  let scope: PlaywrightScopeLike;
  try {
    scope = await resolveScope(page, frames);
  } catch (cause) {
    if (isFrameError(cause)) {
      return { kind: "fail", message: `定向快照失败：${describeCause(cause)}` };
    }
    return { kind: "miss", cause };
  }
  if (chain.length === 0) {
    return { kind: "hit", target: scope.locator("body") };
  }
  return attemptDirectedChain(scope, chain);
}

/** 定向快照解析的轮询窗（PA 批 3 Task 5）：hit/fail 立即返回；miss 未过
 *  deadline 睡一拍后重来（iframe 晚渲染、被重建、元素稍后出现都照常），
 *  已过 deadline 按最后一轮的未命中处给窗尽文案 */
async function pollSnapshotTarget(
  page: PlaywrightPageLike,
  chain: LocatorChain,
  frames: FramePath,
): Promise<SnapshotTargetResolution> {
  const deadline = Date.now() + SNAPSHOT_TARGET_WAIT_MS;
  for (;;) {
    const attempt = await attemptSnapshotTarget(page, chain, frames);
    if (attempt.kind === "hit") return snapshotTarget(true, attempt.target);
    if (attempt.kind === "fail") return targetFailure(attempt.message);
    if (Date.now() >= deadline) {
      return targetFailure(windowEndFailure(attempt.cause));
    }
    await sleep(SNAPSHOT_TARGET_POLL_MS);
  }
}

/**
 * 快照目标解析（PA 批 1 Task 3 定向与深度参数；PA 批 3 Task 3 加
 * frames、Task 5 加轮询窗）：locators 与 frames 皆空（不定向）直接取
 * page 的整页 body，零新增调用；否则进 SNAPSHOT_TARGET_WAIT_MS 轮询窗
 * （pollSnapshotTarget）——locators 非空数组=定向取该元素子树、在 frames
 * 指向的 frame 内定位；空数组/缺省=该 frame 的整页 body。ok 分支带
 * targeted 透传「是否定向」（locators 或 frames 非空；execute 据此分支
 * aria 表更新——Task 4）。
 */
async function resolveSnapshotTarget(
  page: PlaywrightPageLike,
  locators: LocatorChain | undefined,
  frames: FramePath,
): Promise<SnapshotTargetResolution> {
  const chain = locators ?? [];
  if (chain.length === 0 && frames.length === 0) {
    return snapshotTarget(false, page.locator("body"));
  }
  return pollSnapshotTarget(page, chain, frames);
}

/**
 * aria 表定向增补（PA 批 1 Task 4）：定向快照的解析产物按 ref 并入既
 * 有表——后到者覆盖同 ref 条目（原位覆盖，其余保持原序），新 ref 追
 * 加表尾。元素对象原样合并（带 inFrame 的条目不拆不折）；table 缺省
 * （undefined，定向先于整页首拍）按空表起底。整页快照不走此助手——
 * 整体替换，旧 ref 全失效（页面可能已整页变化）。
 */
function upsertAriaTable(
  table: AriaElement[] | undefined,
  incoming: AriaElement[],
): AriaElement[] {
  const merged = [...(table ?? [])];
  for (const el of incoming) {
    const idx = merged.findIndex((item) => item.ref === el.ref);
    if (idx >= 0) merged[idx] = el;
    else merged.push(el);
  }
  return merged;
}

/** locale 现读（locale 功能批）：deps 面缺省/抛错 → undefined（newContext
 *  不带 locale 键，Playwright 缺省 en-US——locale 源失败不阻断开测试浏览器） */
async function resolveLocaleQuietly(
  deps: UitestToolsDeps,
): Promise<string | undefined> {
  if (!deps.resolveLocale) return undefined;
  try {
    return await deps.resolveLocale();
  } catch {
    return undefined;
  }
}

// vault 密封字段命名：单点真相在 uitest-storage-state（CREDENTIAL_FIELD
// 导出）——field 参与 AES-GCM AAD，写侧 seal 与读侧 open 漂移即解封
// null → 全部 vault 用例静默匿名重放（评审 Important 1 抽单点）

/** 缺省凭据名后缀（R34「<用例名>-<月日>」）：本地时区 MMDD 两位补零 */
function monthDay(): string {
  const now = new Date();
  return `${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate(),
  ).padStart(2, "0")}`;
}

/** 既有用例的步骤解析不了的报错（PA 批 4b Task 4；终审修复波起带原因——
 *  此前只说「无法解析」，是哪一步哪个字段无从排查） */
function existingStepsUnparseable(cause: string): Error {
  return new Error(
    `既有用例的步骤无法解析（${cause}），无法回填或核对上传内容——请在用例编辑器里操作`,
  );
}

/** 更新模式既有用例的步骤（PA 批 4b Task 4）：哨兵回填与内容保全的来源。
 *  拿不到可解析的步骤就抛 Error 带原因（describeCause，照「步骤校验失败」
 *  的先例）——restoredSteps 不调用它即不抛；调用它的两条路径（heal 触发或
 *  步骤带哨兵）经 execute 的 catch 收作「保存用例失败: …」，不当成「既有
 *  用例没有步骤」放行（那会让保全校验静默失效）。stepsJson 不是字符串与
 *  parseSteps 抛错同权：testCase.stepsJson 在库里是非空列，真实行该列恒
 *  为字符串，拿不到可解析的步骤就是异常 */
function parseExistingSteps(stepsJson: string | undefined): UitestStep[] {
  if (typeof stepsJson !== "string") {
    throw existingStepsUnparseable(
      `stepsJson 不是字符串，而是 ${describeCause(stepsJson)}`,
    );
  }
  try {
    return parseSteps(stepsJson);
  } catch (cause) {
    throw existingStepsUnparseable(describeCause(cause));
  }
}

/** 更新模式保存前的回填与保全（PA 批 4b Task 4）：先把哨兵文件按同位步、
 *  同文件序号从既有用例取回内容，再做保全校验——校验看的是回填之后的
 *  结果（不先回填，哨兵会被当成「长内容被改写」）。
 *  保全与触发类型无关、只看步骤里有没有哨兵：有哨兵就说明这份步骤抄自
 *  省略过的修复 prompt、模型手里没有长内容，被省略的文件须原样保留；不带
 *  哨兵的非 heal 更新不进这里（调用方只在 heal 触发或步骤带哨兵时调用）
 *  ——那种更新模型手里有全文，改写是正当的。
 *  既有用例解析不了时 parseExistingSteps 已抛（带原因，见上）——回填与保全
 *  都没有依据，静默跳过等于没有保全。对不上、被改写同样抛 Error 指明位置
 *  与出路。
 *  返回回填后的步骤 */
function restoredSteps(
  steps: UitestStep[],
  existing: UitestStep[],
): UitestStep[] {
  const backfilled = backfillOmittedUploads(steps, existing);
  assertOmittedUploadsKept(backfilled, existing);
  return backfilled;
}

/**
 * 捕获模式视觉 ctx（台账裁定 T2 Ruling，save_case 同步验证重放注入）：
 * loadBaseline 读真基线文件（P2-1 修）——update 模式文件在（stepsJson 未
 * 变，repo R29 不清基线）返回 Buffer 走**比对**语义（heal 重存相同
 * stepsJson 不再把当前 UI 截图静默铸成新基线）；文件不在（stepsJson 已
 * 变 → repo clearBaselines 已清）返回 null 走首跑捕获重录；create 模式
 * 恒 null（caseId 落库前盘上无基线）。saveBaseline 双态落点——update
 * 模式写真基线目录 write-through（仅捕获分支触达＝重录重捕获语义顺），
 * create 模式进内存 stash（caseId 落库前不触盘），flush 在保存完成路径
 * 显式调用（detail「已捕获基线」回喂保真——落盘失败不打断保存，附注
 * 说明）；saveDiff no-op（捕获面无比对，比对面 diff 图归 runs 域由
 * persist 面另行消费，此处不落）。
 * 工程版批 4（EN12 多 viewport）：基线文件名带 viewport 归属
 * （step-<n>@<w>x<h>.png，单源 core baselineFileName）——写侧一律落新名；
 * 读侧新名 miss → 旧名 step-<n>.png 回退（老基线零迁移，形态与
 * makeReplayVisual 同构）；viewport 实参来自 caseCfg?.viewport ??
 * CONTEXT_VIEWPORT（裁定 6/9：装配在 caseCfg 解析之后）。
 */
function makeCaptureVisual(
  caseId: number,
  mode: "update" | "create",
  baselinesDir: string,
  viewport: { width: number; height: number },
): VisualContext & { flush(): Promise<void> } {
  const stash = new Map<number, Buffer>();
  // 基线路径单源（P2 终审 minor）：read/write 同一处拼 <caseId>/step-<n>@<w>x<h>.png
  const baselinePath = (stepIndex: number): string =>
    path.join(
      baselinesDir,
      String(caseId),
      baselineFileName(stepIndex, viewport),
    );
  const legacyBaselinePath = (stepIndex: number): string =>
    path.join(baselinesDir, String(caseId), `step-${stepIndex}.png`);
  const write = (stepIndex: number, png: Buffer): void => {
    const file = baselinePath(stepIndex);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, png);
  };
  return {
    loadBaseline: async (stepIndex) => {
      if (mode !== "update") return null;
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
      if (mode === "update") {
        write(stepIndex, png);
      } else {
        stash.set(stepIndex, png);
      }
    },
    saveDiff: async () => {},
    flush: async () => {
      for (const [stepIndex, png] of stash) {
        write(stepIndex, png);
      }
      stash.clear();
    },
  };
}

/**
 * 验证重放产物落库（save_case 与 uitest:runCase 重放共用，T9 抽取单份）：
 * 逐步 recordStepResult，截图按两条规则落 runs 域（DR 批3 Task 3，DR76
 * ——替换此前按分支的三条）：
 * 1. 结果带 screenshot 就写它——视觉 expect 步的比对用视口图（三期 T2
 *    语义：成败均归档，「设为新基线」的数据源 R29①——基线须视口图，
 *    fullPage 与 R28 尺寸检查自锁，所以带图的恒走这条、不被整页兜底
 *    覆盖）、screenshot 步的产物、每步截图补的图（DR74：开关打开时
 *    通过 / 失败 / 异常的步各带一张视口图）；不限定 kind；
 * 2. 没带图而状态是 failed：整轮跑完后的整页图兜底（spec §6 失败步强制
 *    存证）——error 不兜（防基线污染的既有意图），跳过的步不截。
 * 对开关没开的现有输入逐条等价：视觉断言步和截图步本来就带图，走第一条；
 * 其余失败步不带图，走第二条。开关打开时失败步带的是失败当时的视口图
 * ——比整轮跑完后的整页图更接近出错现场，兜底不再触达（DR76 原意）。
 * 落盘面只此一处变动：uitest_save_case 的验证重放不传开关（行为不变）；
 * 无头端有自己的一份落盘实现（apps/tianshu-server 的 uitest-executor
 * service），不传开关、不动（DR75 / DR76）。
 * 截图失败仅缺 screenshotPath 不拦当步记录，recordStepResult 失败向上抛由
 * 外层统一收口（error finishRun）。
 * 三期 R27 扩参（步行持久化面透传）：diffImageRelPathByStep 由
 * replayCase 视觉 ctx（T6 接线）在 saveDiff 落盘后按步收集，缺省
 * undefined 行为逐字不变（无 diff 图步 diffImageRelPath 落 null）。
 * EN3 平铺落表（工程版批 1 Task 6）：loop/branch 子步 outcome 与父步
 * 同 index——testStepResult 无 (runId, stepIndex) 唯一约束可重复落行；
 * 唯一冲突面是截图文件名 step-<n>.png 同名覆盖，按「同 index 第几次
 * 出现」（0 基 occurrence）传 saveStepScreenshot 加 -<k> 后缀（k=0 省
 * 略——无重复 index 时文件名与现状逐字节一致）。已知边界：视觉 diff
 * 的 diffImageRelPathByStep Map 同 index 覆盖，UI 显示最后一张（可接
 * 受降级——同 index 多视觉步在块内属罕见形态，批 7 编辑面再议）。
 */
export async function persistUitestOutcomes(
  repo: typeof UitestRepo,
  runId: number,
  outcomes: StepOutcome[],
  driver: UitestDriver,
  shotsRootDir: string,
  opts?: {
    /** 步序 → diff 图相对路径（uitest/runs/<runId>/step-<n>-diff.png） */
    diffImageRelPathByStep?: ReadonlyMap<number, string>;
  },
): Promise<void> {
  // 同 index 出现计数（EN3 平铺）：截图文件名 occurrence 后缀的依据
  const indexOccurrence = new Map<number, number>();
  for (const outcome of outcomes) {
    const occurrence = indexOccurrence.get(outcome.index) ?? 0;
    indexOccurrence.set(outcome.index, occurrence + 1);
    let screenshotPath: string | undefined;
    if (outcome.screenshot) {
      // 结果带图就写它（视觉步的比对图、截图步的产物、每步截图补的图）
      screenshotPath = await repo.saveStepScreenshot(
        runId,
        outcome.index,
        outcome.screenshot,
        shotsRootDir,
        occurrence,
      );
    } else if (outcome.status === "failed") {
      // 没带图而状态是 failed：整轮跑完后的整页图兜底（error 不兜——防基线污染的既有意图）
      const data = await driver.screenshot().catch(() => null);
      if (data) {
        screenshotPath = await repo.saveStepScreenshot(
          runId,
          outcome.index,
          data,
          shotsRootDir,
          occurrence,
        );
      }
    }
    const diffImageRelPath = opts?.diffImageRelPathByStep?.get(outcome.index);
    await repo.recordStepResult(runId, {
      stepIndex: outcome.index,
      stepKind: outcome.kind,
      ...(outcome.action !== undefined ? { action: outcome.action } : {}),
      status: outcome.status,
      ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
      durationMs: outcome.durationMs,
      ...(screenshotPath !== undefined ? { screenshotPath } : {}),
      ...(diffImageRelPath !== undefined ? { diffImageRelPath } : {}),
    });
  }
}

/**
 * 失败归类（DR60）：replayCase（uitest-ipc）与 save_case 两处 finishRun
 * 调用方共用——取运行级错误文本，没有就取第一个失败或异常步的结果文本，
 * 交给 core classifyUitestFailure（七类词表）。通过的运行返回 undefined
 * （repo 不落键）；两处都没有文本归 unknown（词表空串兜底）
 */
export function failureCategoryOf(
  status: "passed" | "failed" | "error",
  error: string | undefined,
  outcomes: readonly StepOutcome[],
): UitestFailureHint | undefined {
  if (status === "passed") return undefined;
  const firstBad = outcomes.find(
    (o) => o.status === "failed" || o.status === "error",
  );
  return classifyUitestFailure(error ?? firstBad?.detail ?? "");
}

// —— zod 参数面 ————————————————————————————————————————————————
// 定位链六 by 判别（core schema.ts 的镜像——core 未导出 zod 对象且本批
// 不改 core；z.ZodType<LocatorHint> 注解与 core 类型单向锁定，漂移即红）
const locatorHintSchema: z.ZodType<LocatorHint> = z.discriminatedUnion("by", [
  z.object({
    by: z.literal("role"),
    role: z.string(),
    name: z.string().optional(),
  }),
  z.object({ by: z.literal("text"), text: z.string() }),
  z.object({ by: z.literal("label"), label: z.string() }),
  z.object({ by: z.literal("placeholder"), text: z.string() }),
  z.object({ by: z.literal("testId"), id: z.string() }),
  z.object({ by: z.literal("css"), selector: z.string() }),
]);
const locatorChainSchema = z.array(locatorHintSchema);
const actChainSchema = locatorChainSchema.min(1);
/** frame 路径入参（PA 批 3 Task 3；uitest_snapshot 与 Task 4 的三个工具
 *  同用）：每层一条定位链、至少一条 hint，最多 FRAME_PATH_MAX_DEPTH 层；
 *  空数组 = 主 frame（合法），缺省同 */
const framePathToolSchema = z
  .array(locatorChainSchema.min(1, "frame 路径每一层须至少一条定位 hint"))
  .max(FRAME_PATH_MAX_DEPTH, `frame 路径最多 ${FRAME_PATH_MAX_DEPTH} 层`)
  .optional();
/** frames 入参的参数说明（PA 批 3 Task 4）：act/extract/expect 三个工具共用
 *  一份文案；层数上限取 FRAME_PATH_MAX_DEPTH（与校验同一常量） */
const FRAMES_PARAM_DESCRIPTION = `所在 frame 的路径：外层→内层，每层一条指向 iframe 元素的定位链（最多 ${FRAME_PATH_MAX_DEPTH} 层）；缺省主 frame`;
/** files 入参的参数说明（PA 批 4b Task 4；uitest_act 的 upload 专用）：个数
 *  与内容上限取 upload.ts 的三个常量（与校验同一来源） */
const FILES_PARAM_DESCRIPTION = `仅 upload：要上传的文件数组（1–${UPLOAD_MAX_FILES} 个），每项 { name（纯文件名，含扩展名）, mimeType?（不给则浏览器按扩展名推断）, content（文件内容全文；contentBase64=true 时为 base64）, contentBase64? }；单个文件 content ≤ ${UPLOAD_FILE_CONTENT_MAX} 字符、一步合计 ≤ ${UPLOAD_STEP_CONTENT_MAX} 字符`;

/** 步骤对象的 frames 落键口径（PA 批 3 Task 4）：非空数组才落——空数组
 *  （= 主 frame）与缺省都返回 undefined，步骤对象不写 frames 键（不带
 *  frame 的步骤与此前逐键同形） */
function scopedFrames(frames: FramePath | undefined): FramePath | undefined {
  return frames !== undefined && frames.length > 0 ? frames : undefined;
}

/** 按 ref 操作时所在 frame 路径未能确定的受控文案（PA 批 3 Task 4）：
 *  给出重拍与直供两条出路；层数上限取 FRAME_PATH_MAX_DEPTH（超出即折不出
 *  路径） */
function framePathUnresolved(ref: string): string {
  return `ref「${ref}」所在 iframe 的路径未能确定（iframe 可能已分离、仍在加载，或嵌套超过 ${FRAME_PATH_MAX_DEPTH} 层）——请重新 uitest_snapshot，或改用 locators + frames 直供`;
}

/** act 失败后缀里的直供说法（PA 批 3 Task 4）：按 ref 的元素带非空 frames
 *  时直供要连 frames 一起给——只说 locators 直供会把模型引回主 frame、
 *  必败再重拍；主页面元素的说法不变 */
function directSupplyHint(hasFrames: boolean): string {
  return hasFrames
    ? "locators + frames 直供（frames 取快照末尾 [frame 图例] 给出的路径）"
    : "locators 直供（如 css 选择器）";
}

/** 折不出定位链的受控文案（PA 批 3 Task 4）：元素带非空 frames 时同样改提
 *  locators + frames 直供（理由同 directSupplyHint） */
function refFoldFailureHint(ref: string, hasFrames: boolean): string {
  const supply = hasFrames
    ? "locators + frames 直供（该元素在 iframe 内：frames 取快照末尾 [frame 图例] 给出的路径）"
    : "locators 直供（如 css 选择器）";
  return `ref「${ref}」无法折算定位链——请改用 ${supply}`;
}

/** act 失败后缀（PA 批 1 两支；PA 批 3 Task 4 按 ref 再分主页面与 iframe
 *  内）：按 ref 失败给出直供与重拍两条出路（无名元素折算出的 role 定位链
 *  会多匹配是 ref 路径特有失败因），直供失败只提示重拍 */
function actFailureSuffix(byRef: boolean, hasFrames: boolean): string {
  if (!byRef) return "——页面可能已变化，请重新 uitest_snapshot";
  return `——该元素可能没有可访问名称（无名元素折算出的 role 定位链会多匹配），或页面已变化；可改用 ${directSupplyHint(hasFrames)}，或重新 uitest_snapshot`;
}

/** core 驱动 drag 窗尽时「源已定位、目标未命中」的文案（playwright-driver
 *  的 rejectDragMiss 抛出的 Error message 逐字；core 未导出常量） */
const DRAG_TARGET_MISS = "拖拽目标定位链未命中";

/** drag 目标未命中的失败后缀（PA 批 4a 终审修复波）：没找到的是目标、源已
 *  定位到——按 ref 的通用后缀谈的是源 ref 的元素（无名元素折算出的 role
 *  定位链会多匹配），对目标是错位的指引；这里指名目标并给出两条出路 */
function dragTargetMissSuffix(): string {
  return "——拖拽的目标元素没找到（源已定位到）：页面可能已变化，请重新 uitest_snapshot 后换 toRef，或改用 to 直供目标定位链";
}

/** act 失败后缀的取用（PA 批 4a 终审修复波）：源按 ref、驱动报的是
 *  「拖拽目标定位链未命中」时换成目标后缀（dragTargetMissSuffix）；其余
 *  照 actFailureSuffix——单目标动作与 drag 源未命中的后缀逐字不变，源
 *  直供的 drag 目标未命中仍是直供后缀（只提示重新 uitest_snapshot） */
function actFailureSuffixFor(
  byRef: boolean,
  hasFrames: boolean,
  cause: unknown,
): string {
  if (byRef && describeCause(cause) === DRAG_TARGET_MISS) {
    return dragTargetMissSuffix();
  }
  return actFailureSuffix(byRef, hasFrames);
}

/** ref 未命中 aria 表的受控文案（PA 批 4a 起由 refTargetOf 单点产出——
 *  act 的源 ref 与 drag 的 toRef 共用） */
function refMissFailure(ref: string): string {
  return `ref「${ref}」未命中——先 uitest_snapshot 获取当前页面有效 ref`;
}

/** 条目的 frame 路径未能确定（PA 批 3 Task 4）：条目没有 frames、而元素在
 *  iframe 行下（探测无果）或 ref 带 f 前缀——照常执行会落到主 frame 去找
 *  同名元素。主 frame 整页导航后主页面元素的 ref 同样带 f 前缀（e3→f3e3），
 *  但快照标注给它写了 frames: []（= 主 frame），不落进这里 */
function isFramePathUnknown(el: AriaElement): boolean {
  return (
    el.frames === undefined &&
    (el.inFrame === true || frameKeyOfRef(el.ref) !== "")
  );
}

/** uitest_act 的入参面（PA 批 4b Task 4 提到模块级）：入参搭配检查
 *  （dragParamIssue / uploadParamIssue）、drag 目标解析（dragTargetOf）与
 *  步骤组装（buildActStep）共用；files 仅 upload 可带 */
interface ActToolArgs {
  action: ActAction;
  ref?: string;
  locators?: LocatorChain;
  frames?: FramePath;
  value?: string;
  timeoutMs?: number;
  to?: LocatorChain;
  toRef?: string;
  files?: UitestUploadFile[];
  /** PA 批 4c：本步触发的对话框的处理方式——任何动作都可带，缺省按驱动
   *  缺省取消 */
  dialog?: ActDialog;
}

/** act 步骤对象（PA 批 4b Task 4 提到模块级）：键序照步骤 schema 的登记序
 *  （kind, action, locators, to, frames, files, dialog, value, timeoutMs），
 *  没有的键不落——不带 to / frames / files / dialog 的步骤与此前逐键同形 */
function buildActStep(
  args: ActToolArgs,
  locators: LocatorChain,
  frames: FramePath | undefined,
  to: LocatorChain | undefined,
): ActStep {
  return {
    kind: "act",
    action: args.action,
    locators,
    ...(to !== undefined ? { to } : {}),
    ...(frames !== undefined ? { frames } : {}),
    ...(args.files !== undefined ? { files: args.files } : {}),
    ...(args.dialog !== undefined ? { dialog: args.dialog } : {}),
    ...(args.value !== undefined ? { value: args.value } : {}),
    ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
  };
}

/** 按 ref 取到的定位目标（PA 批 4a）：act 的源 ref 与 drag 的 toRef 共用
 *  （refTargetOf 的产物）；frames 已过 scopedFrames（空数组与缺省同为
 *  undefined = 主 frame）；失败臂是 TargetFailure */
type RefTarget =
  | { ok: true; locators: LocatorChain; frames: FramePath | undefined }
  | TargetFailure;

/** drag 的 to / toRef 入参搭配检查（PA 批 4a）：跨字段约束 zod 表达不了，
 *  execute 在查 aria 表之前判——非 drag 带目标参数不静默忽略，drag 缺
 *  目标或两者同给也在这里拒绝；无问题返回 null */
function dragParamIssue(
  args: Pick<ActToolArgs, "action" | "to" | "toRef">,
): string | null {
  const hasTo = args.to !== undefined;
  const hasToRef = args.toRef !== undefined;
  if (args.action !== "drag") {
    return hasTo || hasToRef ? "只有 drag 动作可以使用 to / toRef" : null;
  }
  if (!hasTo && !hasToRef) {
    return "drag 需要 to（目标定位链）或 toRef（目标 ref）之一";
  }
  return hasTo && hasToRef ? "drag 的 to 与 toRef 只给一个" : null;
}

/** upload 的 files 入参搭配检查（PA 批 4b Task 4）：与 dragParamIssue 同理
 *  ——非 upload 带 files 不静默忽略，upload 缺 files 指名要什么；files 里
 *  混进修复 prompt 的省略哨兵也在这里拒：真实内容没有交到模型手上，照
 *  执行页面上会多出一个内容是哨兵串的假文件，所以不执行、不进轨迹，并
 *  指明保存时怎么把哨兵交回 uitest_save_case；无问题返回 null */
function uploadParamIssue(
  args: Pick<ActToolArgs, "action" | "files">,
): string | null {
  if (args.action !== "upload") {
    return args.files !== undefined ? "只有 upload 动作可以使用 files" : null;
  }
  if (args.files === undefined) {
    return `upload 需要 files（1–${UPLOAD_MAX_FILES} 个文件，内容内联给出）`;
  }
  const sentinel = args.files.findIndex(
    (file) => file.content === UPLOAD_CONTENT_OMITTED,
  );
  if (sentinel === -1) return null;
  return `上传内容不能是修复 prompt 的省略哨兵 ${UPLOAD_CONTENT_OMITTED}（第 ${sentinel + 1} 个文件）——真实内容没有交到你手上，这一步没有执行：复现时跳过它；保存时把哨兵原样写进 steps 的同一步、同一文件位，uitest_save_case 会从既有用例回填`;
}

/** drag 的目标定位链（PA 批 4a；dragTargetOf 的产物）：to 缺省 = 没带目标
 *  参数（非 drag 动作）；失败臂是 TargetFailure */
type DragTarget = { ok: true; to: LocatorChain | undefined } | TargetFailure;

/** 拖拽的源与目标不在同一 frame 的受控文案（PA 批 4a）：驱动只在源所在的
 *  frame 作用域内解析目标，跨 frame 的拖拽无从表达——真跨 frame 时改用 to
 *  也是死路（目标在源的 frame 里找不到），所以「改用 to 直供」只对「其实
 *  在同一 frame、只是 frames 写法与快照折算出的路径不一致」成立。源直供
 *  时没有 ref 可指名，只指名目标 */
function dragCrossFrameFailure(
  sourceRef: string | undefined,
  targetRef: string,
): string {
  const source =
    sourceRef === undefined ? "locators 直供的源" : `ref「${sourceRef}」`;
  return `拖拽的源与目标须在同一 frame（${source}与 ref「${targetRef}」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链`;
}

/** act 的成功回喂（PA 批 4a 起带 drag 的 toRef）：按 ref 的两端各指名、
 *  箭头相连；直供的不指名——非 drag 与全直供的文案与此前逐字一致 */
function actDoneMessage(
  action: ActAction,
  ref: string | undefined,
  toRef: string | undefined,
): string {
  const ends = [ref ? `ref ${ref}` : "", toRef ? `toRef ${toRef}` : ""].filter(
    (part) => part !== "",
  );
  return ends.length === 0
    ? `已执行 ${action}`
    : `已执行 ${action}（${ends.join(" → ")}）`;
}

/** 会话的常驻驱动条目（PA 批 4c；终审修复波 2026-12-16 加游标）：driver
 *  之外带一个回喂游标 fedSeq——已回喂到的对话框序号（缓冲末条的 seq；新驱动
 *  为 0），uitest_act / uitest_expect / uitest_snapshot 的回喂以它为起点结清
 *  「上一步之后才弹的框」，随 sessionDrivers 的条目生灭 */
interface SessionDriver {
  page: PlaywrightPageLike;
  driver: UitestDriver;
  fedSeq: number;
}

/** 回喂里的对话框提示（PA 批 4c 终审修复波；三个工具共用一份）：自回喂游标
 *  以来被缺省取消的对话框 → 「——{lead}出现对话框并已取消（未指定 dialog）：
 *  …；要接受或显式取消它，带 dialog 参数重做{redo}」，并把游标推到缓冲末条
 *  （取用即结清——每个框只报一次）；没有 → 空串。迟到提示的 lead 点明「上一步
 *  之后」、redo 是「触发它的那一步」；act 本步的提示不带 lead（文案与 PA 批
 *  4c Task 5 起逐字一致——此时游标就是本步执行前的缓冲末条）、redo 是
 *  「这一步」 */
function dialogNoteSince(
  entry: SessionDriver,
  lead: string,
  redo: string,
): string {
  const dismissed = dismissedDialogsSince(entry.driver, entry.fedSeq, lead);
  entry.fedSeq = dialogMarkOf(entry.driver) ?? 0;
  return dismissed === undefined
    ? ""
    : `——${dismissed}；要接受或显式取消它，带 dialog 参数重做${redo}`;
}

/** 迟到提示：上一步返回之后才弹、被缺省取消的框（动作在执行时够不着它——
 *  接口预检后才弹的确认框、定时器、uitest_open 加载期间弹的框） */
const lateDialogNote = (entry: SessionDriver): string =>
  dialogNoteSince(entry, "上一步之后", "触发它的那一步");

export function makeUitestTools(deps: UitestToolsDeps): ToolDefinition[] {
  const { host, repo } = deps;
  /** 会话 → aria 表（snapshot 解析产物：整页快照整体替换、定向快照按
   *  ref 增补——Task 4；act ref 折算源） */
  const ariaTable = new Map<number, AriaElement[]>();
  /** 会话 → 轨迹（save_case 白名单步骤，按发生序） */
  const trajectories = new Map<number, UitestStep[]>();
  /** 会话 → screencast stop 柄（close/重开时收口） */
  const screencastHandles = new Map<number, ScreencastHandle>();
  /** 会话 → 常驻驱动（PA 批 4c，spec §9）：uitest_open 之后为该会话建一次
   *  驱动，close 或重开时失效——每次调用新建的旧做法每次往页面挂 3 个不再
   *  摘除的网络监听 */
  const sessionDrivers = new Map<number, SessionDriver>();

  /** 会话的常驻驱动条目：缓存里的页面对象与 page 是同一个就复用，否则新建
   *  并写入缓存（重开换了页，驱动跟着换——回喂游标从 0 重新数） */
  function driverFor(
    sessionId: number,
    page: PlaywrightPageLike,
  ): SessionDriver {
    const cached = sessionDrivers.get(sessionId);
    if (cached && cached.page === page) return cached;
    const entry: SessionDriver = {
      page,
      driver: makePlaywrightDriver(page),
      fedSeq: 0,
    };
    sessionDrivers.set(sessionId, entry);
    return entry;
  }

  type SessionResolution =
    | {
        ok: true;
        sessionId: number;
        page: PlaywrightPageLike;
        driver: UitestDriver;
        /** 回喂游标的宿主（dialogNoteSince 就地推进 fedSeq） */
        entry: SessionDriver;
      }
    | { ok: false; result: ReturnType<typeof fail> };

  function resolveSession(ctx: ToolContext): SessionResolution {
    if (ctx.sessionId === null) {
      return { ok: false, result: fail(NO_SESSION_ID) };
    }
    const session = host.forSession(ctx.sessionId);
    if (!session) return { ok: false, result: fail(NO_SESSION) };
    const entry = driverFor(ctx.sessionId, session.page);
    return {
      ok: true,
      sessionId: ctx.sessionId,
      page: session.page,
      driver: entry.driver,
      entry,
    };
  }

  function recordStep(sessionId: number, step: UitestStep): void {
    const list = trajectories.get(sessionId) ?? [];
    list.push(step);
    trajectories.set(sessionId, list);
  }

  /** ref → 定位目标（PA 批 4a；act 的源 ref 与 drag 的 toRef 共用）：查本
   *  会话 aria 表，三段判定依次是未命中 / frame 路径未能确定 / 折不出
   *  定位链 */
  function refTargetOf(sessionId: number, ref: string): RefTarget {
    const el = ariaTable.get(sessionId)?.find((item) => item.ref === ref);
    if (!el) return targetFailure(refMissFailure(ref));
    if (isFramePathUnknown(el)) {
      return targetFailure(framePathUnresolved(ref));
    }
    const locators = ariaToLocatorChain(el);
    // 元素带非空 frames（在 iframe 内）时直供要连 frames 一起给
    if (locators.length === 0) {
      return targetFailure(
        refFoldFailureHint(ref, scopedFrames(el.frames) !== undefined),
      );
    }
    return { ok: true, locators, frames: scopedFrames(el.frames) };
  }

  /** drag 的目标定位链（PA 批 4a）：to 直供原样入步骤（驱动在源的作用域
   *  内解析它）；toRef 经 refTargetOf 折算，且须与源在同一 frame——两边
   *  的 frames 都已归一（undefined = 主 frame），按 JSON 文本比对：源直供
   *  时 frames 的写法须与快照折算出的路径一致，写法不同会被当成不同
   *  frame 而拒绝（dragCrossFrameFailure）。不带 toRef 的调用恒 ok（to
   *  原样，非 drag 动作为缺省） */
  function dragTargetOf(
    sessionId: number,
    args: { ref?: string; to?: LocatorChain; toRef?: string },
    sourceFrames: FramePath | undefined,
  ): DragTarget {
    const { toRef } = args;
    if (toRef === undefined) return { ok: true, to: args.to };
    const target = refTargetOf(sessionId, toRef);
    if (!target.ok) return target;
    const sameFrame =
      JSON.stringify(sourceFrames) === JSON.stringify(target.frames);
    if (!sameFrame) {
      return targetFailure(dragCrossFrameFailure(args.ref, toRef));
    }
    return { ok: true, to: target.locators };
  }

  async function stopScreencast(sessionId: number): Promise<void> {
    const handle = screencastHandles.get(sessionId);
    if (!handle) return;
    screencastHandles.delete(sessionId);
    await handle.stop().catch(() => {});
  }

  /** observe 装配：newCdp 闭包绑定新 page；start 中途失败兜底 detach 已开
   *  CDP 会话（T7 deferred：startScreencast reject 时 session 泄漏） */
  async function launchScreencast(
    sessionId: number,
    page: PlaywrightPageLike,
  ): Promise<string> {
    const { startScreencastFn, newCdp, sendFrame } = deps;
    if (!startScreencastFn || !newCdp || !sendFrame) {
      return "（observe 已请求但 screencast 装配未注入——观察流跳过）";
    }
    let opened: CdpSessionLike | null = null;
    try {
      const handle = await startScreencastFn({
        newCdp: async () => {
          opened = await newCdp(page);
          return opened;
        },
        sessionId,
        send: sendFrame,
      });
      screencastHandles.set(sessionId, handle);
      return "（观察流已启动）";
    } catch (cause) {
      // CFA 看不见闭包内赋值（窄化为 never）——显式还原宽类型再收口
      const leaked = opened as CdpSessionLike | null;
      await leaked?.detach().catch(() => {});
      return `（观察流启动失败: ${describeCause(cause)}）`;
    }
  }

  const open: ToolDefinition<{
    url: string;
    storageState?: string;
    observe?: boolean;
  }> = {
    name: "uitest_open",
    description:
      "打开 UI 测试浏览器会话（独立无头 context，与 webview/browser_use 完全隔离）；" +
      "storageState 按名加载登录态文件（只传文件名，不读内容）；observe:true 启动 CDP 观察帧流",
    parameters: z.object({
      url: z.string().describe("目标地址（http/https，绝对地址）"),
      storageState: z
        .string()
        .optional()
        .describe("登录态文件名（数据根 uitest/storage-states/ 下，仅文件名）"),
      observe: z
        .boolean()
        .optional()
        .describe(
          "启动 CDP screencast 观察流（DetailPanel 测试观察 tab 实时渲染）",
        ),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      if (ctx.sessionId === null) return fail(NO_SESSION_ID);
      const bad = assertUrl(args.url);
      if (bad) return fail(bad);
      let storageStatePath: string | undefined;
      if (args.storageState !== undefined) {
        // 仅文件名：拒绝任何路径形态（防穿越到数据根外任意文件）。
        // 双分隔符判定（2026-12-03 CI Linux 实锤）：path.basename 按平台
        // sep 解析——`..\\sec.json` 在 Linux 是合法文件名恒等原串而放行，
        // 该值流转到 Windows 消费侧即真穿越；`/`/`\` 任一出现即拒，
        // 两平台口径一致（不含分隔符的串 basename 恒等自身，basename
        // 复检保留为冗余防线）
        if (
          args.storageState.includes("/") ||
          args.storageState.includes("\\") ||
          args.storageState !== path.basename(args.storageState)
        ) {
          return fail("storageState 仅接受文件名（不允许路径）");
        }
        storageStatePath = path.join(
          deps.storageStatesDir(),
          args.storageState,
        );
      }
      let page: PlaywrightPageLike;
      const locale = await resolveLocaleQuietly(deps);
      try {
        page = (
          await host.openSession(ctx.sessionId, {
            storageStatePath,
            ...(locale !== undefined ? { locale } : {}),
          })
        ).page;
      } catch (cause) {
        // 宿主受控报错（storageState 预检/浏览器启动），文案不含文件内容
        return fail(`打开测试会话失败: ${describeCause(cause)}`);
      }
      // PA 批 4c：导航之前就建好常驻驱动——驱动的监听要在加载期间就在场
      // （加载期间弹的框、触发的下载才进得来缓冲）
      driverFor(ctx.sessionId, page);
      try {
        // open 即导航（回喂「已打开测试页」的前提；E2E 冒烟发现缺此步时
        // snapshot 停在 about:blank）。失败时会话保持开启，重开即替换
        await page.goto(args.url);
      } catch (cause) {
        return fail(`打开测试页失败: ${describeCause(cause)}`);
      }
      ariaTable.delete(ctx.sessionId); // 新页面旧 ref 全失效
      await stopScreencast(ctx.sessionId); // 旧观察流随重开收口
      const observeNote = args.observe
        ? await launchScreencast(ctx.sessionId, page)
        : "";
      recordStep(ctx.sessionId, { kind: "goto", url: args.url });
      return (
        `已打开测试页 ${args.url}` +
        (args.storageState ? `（登录态 ${args.storageState} 已加载）` : "") +
        `${observeNote}——可调用 uitest_snapshot 读取页面结构`
      );
    },
  };

  const snapshot: ToolDefinition<{
    locators?: LocatorChain;
    frames?: FramePath;
    depth?: number;
  }> = {
    name: "uitest_snapshot",
    description:
      "读取页面 aria 快照（≤16KB 截断）；元素带短 ref 供 uitest_act 即席引用，" +
      "页面变化（导航/刷新）后 ref 失效需重拍" +
      "；带 f 前缀的元素所属的 frame 见返回末尾的 [frame 图例]" +
      "——按 ref 可直接操作，直供时把该路径作为 frames 传入" +
      "；大页面可先传 depth:3 看结构，再用 locators 定向子树下钻（locators 须唯一命中）",
    parameters: z.object({
      locators: locatorChainSchema
        .optional()
        .describe("只取该元素的子树，须唯一命中，缺省整页"),
      frames: framePathToolSchema.describe(
        "只取该 frame（缺省主 frame）；与 locators 同传时 locators 在该 frame 内定位",
      ),
      depth: z
        .number()
        .int()
        .min(1)
        .max(SNAPSHOT_DEPTH_MAX)
        .optional()
        .describe(
          "从目标元素起算的最大深度，缺省不限，大页面先 3 看结构再下钻",
        ),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      const s = resolveSession(ctx);
      if (!s.ok) return s.result;
      const frames = args.frames ?? [];
      const resolution = await resolveSnapshotTarget(
        s.page,
        args.locators,
        frames,
      );
      if (!resolution.ok) return resolution.result;
      let raw: string;
      try {
        raw = await resolution.target.ariaSnapshot({
          mode: "ai",
          timeout: SNAPSHOT_TIMEOUT_MS,
          ...(args.depth !== undefined ? { depth: args.depth } : {}),
        });
      } catch (cause) {
        return fail(
          `读取页面快照失败: ${describeCause(cause)}——可用 depth 调浅或 locators 定向后重试`,
        );
      }
      // PA 批 3 Task 3：标注各元素所在 frame 的路径并生成图例——锚点是
      // 快照目标所在的 frame（frames，缺省主 frame）；主 frame 首个文档
      // （ref 无前缀、页面无 iframe）零探测、零标注、不附图例
      const annotated = await annotateSnapshotFrames(
        s.page,
        parseAriaSnapshot(raw),
        frames,
        SNAPSHOT_TIMEOUT_MS,
      );
      // aria 表更新规则（PA 批 1 Task 4）：整页快照整体替换（旧 ref 全
      // 失效——页面可能已整页变化）；定向快照按 ref 增补（先整页后下
      // 钻时整页拿到的旧 ref 仍可按 ref 操作）。定向与否取 resolution
      // 的 targeted 透传值（不在 execute 重算——两处判定不漂移）
      ariaTable.set(
        s.sessionId,
        resolution.targeted
          ? upsertAriaTable(ariaTable.get(s.sessionId), annotated.elements)
          : annotated.elements,
      );
      // 迟到的对话框（上一步返回之后才弹、被缺省取消的）在回喂末尾另起一行
      // 报一次——不接在 aria 行尾（回喂里的行是给模型按 ref 引用的）
      const feed = buildSnapshotFeed(raw, annotated.legend);
      const late = lateDialogNote(s.entry);
      return late === "" ? feed : `${feed}\n${late}`;
    },
  };

  const act: ToolDefinition<ActToolArgs> = {
    name: "uitest_act",
    description:
      `在测试页执行动作（${ACT_ACTIONS.join("/")}）；ref 来自此前的 ` +
      "uitest_snapshot（即席引用，保存用例时自动折算为语义定位链；整页重拍后旧 ref 失效，定向快照不影响已拿到的 ref），或 locators 直供持久定位链" +
      "；ref 在 iframe 内时自动带上其 frame 路径（保存用例时落为 frames）" +
      "；drag 须给 to 或 toRef（目标与源须在同一 frame）" +
      "；upload 须给 files（文件内容内联给出——文本放 content，二进制放 base64 并置 contentBase64=true；不读本机文件）" +
      "；会弹对话框的动作带 dialog（任何动作都可以带，如 press 回车提交表单触发的确认框）" +
      "；不带 dialog 而被取消的对话框会在回喂里说明；动作返回之后才弹的框在下一次回喂里说明",
    parameters: z.object({
      action: z.enum(ACT_ACTIONS),
      ref: z.string().optional().describe("快照元素 ref（如 e12）"),
      locators: actChainSchema
        .optional()
        .describe("语义定位链（六 by 判别数组）"),
      frames: framePathToolSchema.describe(FRAMES_PARAM_DESCRIPTION),
      value: z
        .string()
        .optional()
        .describe("fill/select 的值、press 的键名、scroll 的像素量"),
      timeoutMs: z.number().optional(),
      to: actChainSchema
        .optional()
        .describe("drag 的目标定位链（与源在同一 frame）"),
      toRef: z
        .string()
        .optional()
        .describe(
          "drag 的目标 ref（快照元素 ref，须与源在同一 frame；源直供 locators + frames 时按文本比对，frames 须与快照折算出的 frame 路径写法一致）",
        ),
      files: uitestUploadFilesSchema
        .optional()
        .describe(FILES_PARAM_DESCRIPTION),
      dialog: z
        .enum(ACT_DIALOGS)
        .optional()
        .describe(
          "本步触发的 alert / confirm / prompt 的处理方式：accept 接受、dismiss 取消；不给则按缺省取消；本步结束后 10 秒内弹出的框同样按它处理；prompt 被接受时输入的是空串（拿不到默认值）",
        ),
    }),
    kind: "write",
    execute: async (ctx, args) => {
      const s = resolveSession(ctx);
      if (!s.ok) return s.result;
      const issue = dragParamIssue(args) ?? uploadParamIssue(args);
      if (issue !== null) return fail(issue);
      let locators: LocatorChain;
      let frames: FramePath | undefined;
      if (args.ref !== undefined) {
        // ref 与 frames 同传即拒（PA 批 3 Task 4）：按 ref 操作时 frame
        // 路径取自快照，静默忽略其一会让动作落到模型没指定的 frame
        if (args.frames !== undefined) {
          return fail(
            "ref 与 frames 不可同传（按 ref 操作时 frame 路径取自快照）",
          );
        }
        const source = refTargetOf(s.sessionId, args.ref);
        if (!source.ok) return source.result;
        locators = source.locators;
        frames = source.frames;
      } else if (args.locators !== undefined) {
        locators = args.locators;
        frames = scopedFrames(args.frames);
      } else {
        return fail("uitest_act 需要 ref 或 locators 之一");
      }
      const target = dragTargetOf(s.sessionId, args, frames);
      if (!target.ok) return target.result;
      const step = buildActStep(args, locators, frames, target.to);
      // 取 mark 的同一同步段（中间不得有 await）：先把上一步返回之后才弹的框
      // 结清成迟到提示——游标推到缓冲末条，此刻的游标即本步的 mark（步后的
      // dialogNoteSince 以它为起点取本步的提示）
      const late = lateDialogNote(s.entry);
      try {
        await s.driver.act(step);
      } catch (cause) {
        // 后缀按「按 ref / 直供」与「元素带非空 frames / 不带」取文案（见
        // actFailureSuffix）；源按 ref 的 drag 而驱动报目标未命中时换成
        // 目标后缀（actFailureSuffixFor）。本步期间被缺省取消的框不提——
        // 游标停在本步之前，下一次回喂以「上一步之后」报出
        return fail(
          `动作 ${args.action} 失败: ${describeCause(cause)}` +
            actFailureSuffixFor(
              args.ref !== undefined,
              frames !== undefined,
              cause,
            ) +
            late,
        );
      }
      recordStep(s.sessionId, step);
      // 本步提示：游标此刻就是本步执行前的缓冲末条（即本步的 mark），取用后
      // 游标再推到缓冲末条
      return (
        actDoneMessage(args.action, args.ref, args.toRef) +
        late +
        dialogNoteSince(s.entry, "", "这一步")
      );
    },
  };

  const extract: ToolDefinition<{
    description: string;
    locators?: LocatorChain;
    frames?: FramePath;
  }> = {
    name: "uitest_extract",
    description:
      "抽取元素子树或整页文本回喂（≤8KB 截断；locators 可选定向，缺省整页 body）",
    parameters: z.object({
      description: z.string().describe("要抽取内容的自然语言描述"),
      locators: locatorChainSchema.optional(),
      frames: framePathToolSchema.describe(FRAMES_PARAM_DESCRIPTION),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      const s = resolveSession(ctx);
      if (!s.ok) return s.result;
      const frames = scopedFrames(args.frames);
      const step: ExtractStep = {
        kind: "extract",
        name: args.description,
        schemaHint: "文本",
        ...(args.locators !== undefined ? { locators: args.locators } : {}),
        ...(frames !== undefined ? { frames } : {}),
      };
      let value: unknown;
      try {
        value = await s.driver.extract(step);
      } catch (cause) {
        return fail(`抽取失败: ${describeCause(cause)}`);
      }
      return typeof value === "string" ? value : JSON.stringify(value);
    },
  };

  const expect: ToolDefinition<{
    matcher: ExpectStep["matcher"];
    args: Record<string, string | number>;
    not?: boolean;
    locators?: LocatorChain;
    frames?: FramePath;
    timeoutMs?: number;
  }> = {
    name: "uitest_expect",
    description:
      "确定性断言（自动等待重试至 timeoutMs）；返回结构化 pass/fail 文本（含 diff），不抛错。" +
      "断元素不存在：count + {expected: 0}，或 matcher:visible + not:true。" +
      "args 必需键：text→{text}、url→{contains}、value→{value}、count→{expected}；visible 无参" +
      "；dialog→{text}（对话框消息包含）、download 可选 {name}（建议文件名的 glob，缺省任意；只认 * 与 **，* 不跨 /，没有 ?，其余字符按字面）" +
      "；两个事件 matcher 的语义是本次会话页存活期内出现过匹配的即恒通过，不区分哪一步触发" +
      '；ai 判定断言仅重放面可用——生成 steps 时直接写 matcher:"ai" 步，保存后经重放执行；会话内即时断言不可用',
    parameters: z.object({
      // R42：枚举显式列举不含 screenshot——会话内无基线语义（会话内存证走
      // uitest_screenshot；视觉断言经 save_case 显式 steps 进入重放面）
      // AJ29（批 4）：枚举同样不含 ai——AI 断言仅重放面可用（会话内即时
      // 断言的拒收与指引文案在 execute 顶部 guard；拒收 guard 用例与
      // 本枚举断言在 tests/uitest/uitest-tools.test）
      matcher: z.enum([
        "text",
        "visible",
        "url",
        "value",
        "count",
        "dialog",
        "download",
      ]),
      args: z.record(z.string(), z.union([z.string(), z.number()])),
      not: z
        .boolean()
        .optional()
        .describe("反转断言语义（visible+not=断不可见；count+not=断数量不等）"),
      locators: locatorChainSchema.optional(),
      frames: framePathToolSchema.describe(FRAMES_PARAM_DESCRIPTION),
      timeoutMs: z
        .number()
        .optional()
        .describe(
          "自动等待的上限毫秒数，缺省 30000；not: true 的断言要等满才判",
        ),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      // AJ29（批 4，spec 2026-12-31-uitest-llm-judgment）：matcher=ai 是
      // 用例步骤专属——会话内即时断言无 judge 端口（模型装配在重放宿主
      // replayCase/save_case 验证重放）。快速指名拒收并给出两条出路
      //（照 eventFaceMissing 先例——进轮询前守）。zod 层枚举不含 ai
      //（天然拒收，下方枚举注释）；本守卫防直调 execute 的形态与防御
      // 纵深（核心 schema 加 "ai" 后 ExpectStep["matcher"] 含 ai——此处
      // guard 类型合法）
      if (args.matcher === "ai") {
        return fail(
          "ai 断言仅支持在用例步骤中使用——生成 steps 时直接写入该步，保存后经重放执行；即席断言请用 text/visible 等确定性 matcher。",
        );
      }
      const s = resolveSession(ctx);
      if (!s.ok) return s.result;
      const frames = scopedFrames(args.frames);
      const step: ExpectStep = {
        kind: "expect",
        matcher: args.matcher,
        args: args.args,
        ...(args.not === true ? { not: true } : {}),
        ...(args.locators !== undefined ? { locators: args.locators } : {}),
        ...(frames !== undefined ? { frames } : {}),
        ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
      };
      let checked: { passed: boolean; diff: string };
      try {
        checked = await s.driver.expect(step);
      } catch (cause) {
        return fail(`断言执行失败: ${describeCause(cause)}`);
      }
      // not 反转在工具层（在线直断不走 runner；diff 仍描述正向匹配）
      const passed = args.not === true ? !checked.passed : checked.passed;
      recordStep(s.sessionId, step);
      // 通过、失败两条回喂的末尾结清上一步返回之后才弹的框（「断言执行失败」
      // 那条受控失败不取用——留给下一次回喂）
      const late = lateDialogNote(s.entry);
      if (passed) {
        return `断言通过${args.not === true ? "（not 反转）" : ""}${late}`;
      }
      return `断言失败${args.not === true ? "（not 反转）" : ""}：${
        checked.diff || "driver 未提供 diff"
      }${late}`;
    },
  };

  const screenshot: ToolDefinition<{ note?: string }> = {
    name: "uitest_screenshot",
    description:
      "测试页全页截图存证（数据根 uitest/session/<sessionId>/ 草稿域），返回相对路径",
    parameters: z.object({
      note: z.string().optional().describe("截图备注（随步骤保存）"),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      const s = resolveSession(ctx);
      if (!s.ok) return s.result;
      let data: Buffer;
      try {
        data = await s.driver.screenshot(args.note);
      } catch (cause) {
        return fail(`截图失败: ${describeCause(cause)}`);
      }
      let relPath: string;
      try {
        relPath = await repo.saveSessionScreenshot(
          s.sessionId,
          data,
          deps.shotsRootDir(),
        );
      } catch (cause) {
        return fail(`截图落盘失败: ${describeCause(cause)}`);
      }
      recordStep(s.sessionId, {
        kind: "screenshot",
        ...(args.note !== undefined ? { note: args.note } : {}),
      });
      return `截图已存：${relPath}${args.note ? `（${args.note}）` : ""}`;
    },
  };

  const har: ToolDefinition<{ caseId: number; fileName?: string }> = {
    name: "uitest_har",
    description:
      "查看 HAR 录制（工程版批 2 录制产物）供提炼网络桩草案：缺 fileName 列该用例的录制清单" +
      "（文件名/大小）；给 fileName 读单文件请求摘要（方法/URL/状态/类型/大小，≤20 条）——" +
      "提炼结果经 uitest_save_case 的 configJson.netMocks 保存；响应体 body 不透出（体积治理）——" +
      "网络桩 respond.body 留空时重放按空体合成响应（非网络放行），需真实响应体须自行补齐 respond.body",
    parameters: z.object({
      caseId: z.number().int().describe("用例 id（HAR 目录按用例分组）"),
      fileName: z.string().optional().describe("录制文件名（缺省列清单）"),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      if (ctx.sessionId === null) return fail(NO_SESSION_ID);
      // P2-1 归属校验（final fix）：不经 getCase(userId) 则同数据根多
      // 账号下可枚举他账号录制摘要——与 save_case/replayCase 同一隔离面
      //（先于任何 fs 操作）；userId 类型可选（会话装配恒透传），缺席按
      // 无归属处置（deny 优先不误放行）
      const caseRow =
        ctx.userId === undefined
          ? null
          : await deps.repo.getCase(args.caseId, ctx.userId);
      if (caseRow === null) {
        return fail(`用例不存在或无权访问: ${args.caseId}`);
      }
      const caseDir = path.join(deps.harDir(), String(args.caseId));
      if (args.fileName === undefined) {
        // 目录不存在与「目录在但没有录制」是两句不同的引导——listHarFiles
        // 对前者也回空数组，先探目录：只有 ENOENT 按目录不在，别的读错误
        //（权限等）原样上抛（终审修复波 F-10——此前任何失败都按目录不在，
        // 权限错会被读成没有录制；与 listHarFiles 同口径）
        const dirExists = await fs.stat(caseDir).then(
          () => true,
          (cause: unknown) => {
            if (isEnoent(cause)) return false;
            throw cause;
          },
        );
        if (!dirExists) {
          return fail(`该用例无 HAR 录制目录: ${caseDir}`);
        }
        // 清单按文件名升序（录制文件名是时间戳，即从旧到新）——listHarFiles
        // 的次序（修改时间从新到旧）是给详情页的，这里排回会话侧一直以来的
        // 次序；列举本身共用那一处（DR 批3 Task 5）
        const files = (await listHarFiles(caseDir)).sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        );
        if (files.length === 0) {
          return fail(
            "该用例无 HAR 录制文件（replayCase 开 harReplay 后重放即录制）",
          );
        }
        const lines = files.map(
          (f) => `- ${f.name}（${Math.max(1, Math.round(f.size / 1024))}KB）`,
        );
        return [`HAR 录制清单（用例 ${args.caseId}）：`, ...lines].join("\n");
      }
      // P2-1 路径穿越守卫（批 3 传导收口）：fileName 经 path.join 拼
      // caseDir——`../`/`..\\` 形态可逃出 <harDir>/<caseId>/ 读数据根外
      // 任意文件。规则单份在 har-files 的 isHarFileName（DR 批3 Task 5）：
      // 两个分隔符任一出现即拒——basename 按平台 sep 解析，`..\\sec.har` 在
      // Linux 是合法文件名恒等原串而放行、流转 Windows 消费侧即真穿越，所以
      // 分隔符判定要在两个平台一致；另拒含 NUL 的，并做 basename 复检（只多
      // 拒 Windows 上带盘符的 `C:x.har`——按平台语义）；顺带要求以 .har 结尾
      // （清单里只有 .har，读别的后缀本就没有出处）。文案点明「.har 文件名」
      //（终审修复波 F-09）：给会话 LLM 读的提示要说清改后缀而不是改路径
      if (!isHarFileName(args.fileName)) {
        return fail(
          "fileName 仅允许该用例 HAR 目录下的 .har 文件名（不含路径分隔符）",
        );
      }
      const filePath = path.join(caseDir, args.fileName);
      let raw: string;
      try {
        raw = await fs.readFile(filePath, "utf8");
      } catch {
        return fail(`HAR 文件不存在: ${args.fileName}`);
      }
      // EN10 摘要（裁定 4/8）：仅请求面元数据回喂，body 不出（体积与噪
      // 声）；超 20 条截断计数——LLM 提炼在会话层完成
      let entries: Array<{
        request: { method: string; url: string };
        response?: {
          status?: number;
          content?: { mimeType?: string; size?: number };
        };
      }> = [];
      try {
        entries =
          (JSON.parse(raw) as { log?: { entries?: typeof entries } }).log
            ?.entries ?? [];
      } catch {
        return fail(`HAR 解析失败（非法 JSON）: ${args.fileName}`);
      }
      if (entries.length === 0) {
        return `HAR 无请求条目: ${args.fileName}`;
      }
      const HEAD = 20;
      const shown = entries.slice(0, HEAD);
      const lines = shown.map((e, i) => {
        const st =
          e.response?.status !== undefined
            ? `→ ${e.response.status}`
            : "→ (未完成)";
        const mime = e.response?.content?.mimeType ?? "?";
        const kb =
          e.response?.content?.size !== undefined
            ? Math.max(1, Math.round(e.response.content.size / 1024))
            : "?";
        return `#${i} ${e.request.method} ${e.request.url} ${st} (${mime}, ${kb}KB)`;
      });
      if (entries.length > HEAD) {
        lines.push(
          `（…其余 ${entries.length - HEAD} 条截断，共 ${entries.length} 条）`,
        );
      }
      return [
        `HAR 请求摘要（${args.fileName}，${entries.length} 条）：`,
        ...lines,
      ].join("\n");
    },
  };

  const saveCase: ToolDefinition<{
    name: string;
    description?: string;
    baseUrl?: string;
    caseId?: number;
    steps?: Array<Record<string, unknown>>;
    credentialName?: string;
    configJson?: string | null;
  }> = {
    name: "uitest_save_case",
    description:
      "保存 UI 测试用例并同步验证重放回喂结果（通过率/首失败，可迭代至绿）；" +
      "steps 省略时汇总本会话轨迹（goto/act/expect/screenshot 进，snapshot/extract 不进）；" +
      "带 caseId 为更新模式（最近 run failed → triggerType=heal 自愈）。显式 steps 六 kind：" +
      "goto/act/extract/expect/wait/screenshot——wait for:timeout 时 timeoutMs 需大于 ms。" +
      "expect matcher:screenshot=与基线像素比对（首跑无基线自动捕获为基线）；" +
      "保存时自动导出会话登录态铸/刷新凭据（credentialName 可自定义凭据名，空登录态跳过）" +
      `；修复 prompt 里被省略的上传内容照抄哨兵 ${UPLOAD_CONTENT_OMITTED}——更新模式按步序号 + 文件序号从既有用例回填（新建模式拒收），不要编造内容，也不要删改这些上传步`,
    parameters: z.object({
      name: z.string().describe("用例名"),
      description: z.string().optional(),
      baseUrl: z
        .string()
        .optional()
        .describe("被测系统入口（goto 相对地址的基准）"),
      caseId: z.number().int().optional().describe("更新模式的既有用例 id"),
      steps: z
        .array(z.record(z.string(), z.unknown()))
        .optional()
        .describe(
          "显式步骤数组（结构经 core zod schema 单份校验）；修复 prompt 里被省略的上传内容照抄哨兵，更新模式保存时从既有用例回填",
        ),
      credentialName: z
        .string()
        .optional()
        .describe("凭据名（缺省「<用例名>-<月日>」；仅会话有登录态时生效）"),
      configJson: z
        .string()
        .nullish()
        .describe(
          "用例级配置 JSON 字符串（netMocks/wait 等工程版配置，结构经 core " +
            "parseCaseConfig 校验后归一落库）；缺省=不动既有配置，null=清除",
        ),
    }),
    kind: "write",
    execute: async (ctx, args) => {
      if (ctx.sessionId === null) return fail(NO_SESSION_ID);
      const sessionId = ctx.sessionId;
      let steps: UitestStep[];
      if (args.steps !== undefined) {
        try {
          steps = parseSteps(JSON.stringify(args.steps));
        } catch (cause) {
          return fail(`步骤校验失败: ${describeCause(cause)}`);
        }
      } else {
        steps = trajectories.get(sessionId) ?? [];
        if (steps.length === 0) {
          return fail(
            "会话轨迹为空——先 uitest_open/uitest_act 后再保存，或显式传 steps",
          );
        }
      }
      // EN10 configJson 产生面（裁定 1 路径 A）：undefined=不动既有
      //（更新模式保留原值/新建不落键）；null=清除；字符串=parseCaseConfig
      // 校验（非法抛带原因 Error）+ serializeCaseConfig 归一落文本
      let configJsonPatch: string | null | undefined;
      if (args.configJson !== undefined && args.configJson !== null) {
        let parsed: UitestCaseConfig | null;
        try {
          parsed = parseCaseConfig(args.configJson);
        } catch (e) {
          // P3 双前缀收口：core parseCaseConfig 抛的 message 本就含
          // 「configJson 解析/校验失败：」前缀——工具面透传不再叠包
          return fail(e instanceof Error ? e.message : String(e));
        }
        if (parsed === null) {
          return fail("configJson 校验失败: 内容为空");
        }
        configJsonPatch = serializeCaseConfig(parsed);
      } else if (args.configJson === null) {
        configJsonPatch = null;
      }
      // PA 批 4b Task 4：修复 prompt 里被省略的上传内容以哨兵形态回到 steps
      // ——新建模式没有可回填的既有用例，拒收并指明位置（更新模式的回填
      // 在判完 triggerType 之后，见下）
      const omittedAt = omittedUploadAt(steps);
      if (args.caseId === undefined && omittedAt !== null) {
        return fail(
          `新建用例的上传内容不能是修复 prompt 的省略哨兵 ${UPLOAD_CONTENT_OMITTED}（${omittedAt}）——新建没有可回填的既有用例，请给出真实内容`,
        );
      }
      let stepsJson = serializeSteps(steps);
      if (ctx.userId === undefined || ctx.workspaceId === undefined) {
        return fail("缺少用户/工作空间上下文——无法保存 uitest 用例");
      }
      // vault 写侧捕获源（R41）：导出活会话登录态（空态/无会话/导出异常
      // → null 跳过铸凭据——vault 是附加面，不拦保存）
      let exportedState: string | null;
      try {
        exportedState = await host.exportSessionStorageState(sessionId);
      } catch {
        exportedState = null;
      }
      // heal 判定（R10）：更新模式且该用例最近一次 run 为 failed。
      // vault 写侧（R34/R41）与用例写同一 try 收口：凭据写入失败同
      // 「保存用例失败」fail——用例不带着半截凭据状态出去。
      let triggerType: "ai" | "heal" = "ai";
      let caseId: number;
      try {
        const credName = args.credentialName ?? `${args.name}-${monthDay()}`;
        if (args.caseId !== undefined) {
          // 更新模式先取行：判定就地刷新（已有 credentialId）vs 新铸（R41）；
          // null 同 updateCase 口径抛错（不泄露存在性）
          const existing = await repo.getCase(args.caseId, ctx.userId);
          if (!existing) {
            throw new Error(`uitest case ${args.caseId} not found`);
          }
          // R69 只读守卫前置（P1 写序修复）：centralId 非空（团队发布/拉取
          // 行）必须在 vault 写之前拦截——旧序凭据写（就地刷新/新铸）先于
          // updateCase 的 repo 层拦截执行，本机会话登录态会覆写团队派生
          // 凭据行（且对齐账本只比 version 永不重拉，陈旧 blob 长期驻留）
          if (existing.centralId) {
            throw new Error("已发布用例请在团队区编辑");
          }
          const last = await repo.lastRunOfCase(args.caseId);
          // failed∧error 裁定（批内裁定 2）：error 非空=基建故障
          //（stopOnFailure=false 先步 failed 后 run error）——LLM 改
          // steps 修不了，不误标 heal；== null 兼 null/undefined 双缺省
          if (last?.status === "failed" && last.error == null) {
            triggerType = "heal";
          }
          // PA 批 4b Task 4：哨兵回填与内容保全——对不上、被改写或既有用例
          // 解析不了就抛，经下方 catch 收作「保存用例失败: …」（此时凭据与
          // 用例都还没写）。落库、run 快照、验证重放三处用的都是回填后的
          // 内容：验证重放吃的是 steps 数组而不是 stepsJson，所以两个都回写
          if (omittedAt !== null || triggerType === "heal") {
            steps = restoredSteps(
              steps,
              parseExistingSteps(existing.stepsJson),
            );
            stepsJson = serializeSteps(steps);
          }
          // vault：就地刷新（id 不变——共享凭据一处重录多用例生效）或
          // 新铸回写 credentialId，两分支落位均清 relPath 残留（终审 I1
          // 清空语义=迁移完成；就地刷新同款并入 null——杂项收尾批核销
          // 5df5bf99 边界说明预留项）；空登录态跳过不铸、既有绑定保留
          let mintedCredentialId: number | undefined;
          if (exportedState !== null) {
            const sealed = await sealSecret(CREDENTIAL_FIELD, exportedState);
            if (sealed === null) {
              throw new Error("凭据密封返回空（exportedState 非空时不可达）");
            }
            if (existing.credentialId !== null) {
              await repo.updateCredentialBlob(
                ctx.userId,
                existing.credentialId,
                sealed,
              );
            } else {
              const created = await repo.createCredential(
                ctx.userId,
                credName,
                sealed,
              );
              mintedCredentialId = created.id;
            }
          }
          // 版本来源（DR 批1 Task 6，DR61）：与 run 的 triggerType 同一个判定
          // ——自愈保存记 heal，其余记 ai
          await repo.updateCase(
            args.caseId,
            ctx.userId,
            {
              name: args.name,
              description: args.description,
              baseUrl: args.baseUrl,
              stepsJson,
              ...(configJsonPatch !== undefined
                ? { configJson: configJsonPatch }
                : {}),
              ...(mintedCredentialId !== undefined
                ? {
                    credentialId: mintedCredentialId,
                    // 终审 I1：新铸落位即清 legacy relPath 残留——vault 引用
                    // 就位后 relPath 无读用途（读侧 credentialId 优先，R33
                    // 回落仅在 credentialId 空时生效），清空=迁移完成，发布
                    // 前置不再被残留 relPath 永久拒发（R85 引导可达）
                    storageStateRelPath: null,
                  }
                : exportedState !== null
                  ? {
                      // 就地刷新分支同款清残留（杂项收尾批核销 5df5bf99 边界
                      // 说明预留的一行改动）：已铸凭据重录落位=迁移完成态，
                      // 与新铸落点同口径；credentialId 不回写（引用不变）
                      storageStateRelPath: null,
                    }
                  : {}),
            },
            { versionSource: triggerType },
          );
          caseId = args.caseId;
        } else {
          // 新建模式：有登录态先铸凭据再落用例引用（R33 写侧单轨 vault，
          // 新铸即显式 relPath null——终审 I1 迁移完成语义）；空登录态跳过
          let credentialId: number | undefined;
          if (exportedState !== null) {
            const sealed = await sealSecret(CREDENTIAL_FIELD, exportedState);
            if (sealed === null) {
              throw new Error("凭据密封返回空（exportedState 非空时不可达）");
            }
            const created = await repo.createCredential(
              ctx.userId,
              credName,
              sealed,
            );
            credentialId = created.id;
          }
          // 版本来源（DR 批1 Task 6，DR61）：AI 新建的用例第 1 版记 ai
          const row = await repo.createCase(
            {
              userId: ctx.userId,
              workspaceId: ctx.workspaceId,
              name: args.name,
              description: args.description,
              baseUrl: args.baseUrl,
              stepsJson,
              // fix r1 P0（裁定 a 最小修）：create 模式显式 null ≡ 缺席——新建
              // 无「既有配置」可清，repo createCase :90 本就 ?? null 归一；
              // 只展开字符串（repo 形参 configJson?: string，null 透传 TS2345）
              ...(typeof configJsonPatch === "string"
                ? { configJson: configJsonPatch }
                : {}),
              ...(credentialId !== undefined
                ? {
                    credentialId,
                    // 终审 I1：新铸落位即显式 relPath null（行级恒 null，
                    // 清空语义=迁移完成——与更新模式清残留同口径）
                    storageStateRelPath: null,
                  }
                : {}),
            },
            { versionSource: "ai" },
          );
          caseId = row.id;
        }
      } catch (cause) {
        return fail(`保存用例失败: ${describeCause(cause)}`);
      }
      const modeLabel =
        args.caseId === undefined
          ? "新建"
          : triggerType === "heal"
            ? "更新（自愈 heal）"
            : "更新";
      // 同步验证重放（裁定 1：openEphemeral 独立 context，不冲会话活
      // context）。读侧登录态（R40）：与 replayCase 同语义（单份
      // resolveStorageState）按保存后用例行解析——后续 replayCase 行为
      // 预演；解析提升出内层 try：storage 的 cleanup 在成功 finally 与
      // openEphemeral 失败 catch 两窗口都触达（rm force 幂等可重叠）。
      // configJson（工程版批 1 Task 11 + 批 3 fix r1）：更新模式保留的
      // 用例级配置同样消费 vars/stopOnFailure/netMocks（同 replayCase
      // executeOnce 模式——datasets/retry 不展开，验证重放是保存后行为
      // 预演的单 run 面；netMocks 透传 runTestSteps 注册桩，mock 依赖
      // 场景保存冒烟不假红）；解析失败随本 try 收口 fail（不回显内容）
      let storage: ResolvedStorageState | null = null;
      let ephemeral: Awaited<ReturnType<UitestHost["openEphemeral"]>>;
      const locale = await resolveLocaleQuietly(deps);
      let caseCfg: UitestCaseConfig | null = null;
      // 批 4（AJ27 同语义）：验证重放的 AI 断言 judge——懒装配（只有含
      // ai 步的 steps 才装，同 replayCase——judge 只被 matcher:"ai" 步
      // 消费）；装配在下方读侧 try 内（savedRow 在场处）。真装配经
      // installUitestTools 的 makeJudge deps 注入，与 replayCase 同一份
      // makeUitestJudge 三态；缺席（非主进程装配面/单测）→ undefined——
      // 显式 steps 的 ai 步按 A2 口径判 failed（宿主未支持）
      let judge: UitestAiJudge | undefined;
      // 捕获模式视觉 ctx（批 4 裁定 9 等价替代：装配在 caseCfg 解析之
      // 后——第四参 viewport 需 caseCfg；仅建闭包无 IO，try 内安全）。
      // loadBaseline 读真基线目录（P2-1）——update 模式基线在走比对
      // （heal 不 bless 漂移），不在走捕获 write-through（repo.updateCase
      // 已清基线=重录重捕获语义顺），create 模式 stash 待保存完成 flush
      // （detail「已捕获基线」保真）
      let visual: VisualContext & { flush(): Promise<void> };
      try {
        const savedRow = await repo.getCase(caseId, ctx.userId);
        storage = savedRow
          ? await resolveStorageState(ctx.userId, savedRow, {
              dataRoot: deps.shotsRootDir(),
              repo,
            })
          : null;
        if (savedRow) {
          // ?? null：mock 替身行可缺 configJson 键（undefined 归一 null=全缺省）
          caseCfg = parseCaseConfig(savedRow.configJson ?? null);
        }
        // EN12 裁定 6：基线文件名 viewport 归属 = 实际生效视口
        //（caseCfg?.viewport ?? CONTEXT_VIEWPORT，与 replayCase 同源同值）
        visual = makeCaptureVisual(
          caseId,
          args.caseId === undefined ? "create" : "update",
          deps.baselinesDir(),
          caseCfg?.viewport ?? CONTEXT_VIEWPORT,
        );
        // 批 4（AJ27 同语义）：judge 装配行取保存后重读的 savedRow
        //（repo 替身行可缺 configJson 键——?? null 归一全缺省模型链）；
        // 谓词单份在 core 的 stepsHaveAiExpect（批 4 顺手项 ③——递归含
        // loop/branch 子步，与 replayCase 同一份；runner 执行嵌套 ai 步
        // 消费同一份 opts.judge，装配条件覆盖到嵌套形态）
        const hasAiStep = stepsHaveAiExpect(steps);
        judge =
          hasAiStep && deps.makeJudge
            ? await deps.makeJudge(ctx.userId, caseId, {
                configJson: savedRow?.configJson ?? null,
              })
            : undefined;
        ephemeral = await host.openEphemeral({
          ...(storage ? { storageStatePath: storage.path } : {}),
          ...(locale !== undefined ? { locale } : {}),
          // EN12 裁定 8（与 replayCase :684 同构）：验证重放消费重读行
          // 的 viewport——不透传则 viewport 配置用例保存冒烟恒 1280×720
          // 跑而 replayCase 按配置视口跑，基线尺寸必然 size_mismatch
          //（EN6 消费缺口收口）
          ...(caseCfg?.viewport !== undefined
            ? { viewport: caseCfg.viewport }
            : {}),
        });
      } catch (cause) {
        await storage?.cleanup();
        // 文案不预判原因（openEphemeral 失败与 resolveStorageState 凭据
        // 不可用——四期 I1 对齐后新增的拒绝面——共用此 catch）
        return fail(
          `用例已保存（id ${caseId}），但验证重放未能执行` +
            `（${describeCause(cause)}）`,
        );
      }
      // runId 提升出 try：落库中断时 catch 侧可收口 run——防悬挂 running
      //（R12 启动清扫只兜应用重启，进程内失败须就地收尾；createRun 未
      // 成功则保持 undefined，catch 不虚构 error 收尾）
      let runId: number | undefined;
      try {
        const driver = makePlaywrightDriver(ephemeral.page);
        const results = await runTestSteps(driver, steps, {
          ...(args.baseUrl !== undefined ? { baseUrl: args.baseUrl } : {}),
          assertUrl,
          visual,
          vars: mergeVars(caseCfg?.vars),
          ...(caseCfg?.stopOnFailure !== undefined
            ? { stopOnFailure: caseCfg.stopOnFailure }
            : {}),
          // EN10 裁定（批 3 fix r1）：验证重放消费重读行的 netMocks——
          // 草案保存冒烟唯一面（录制→提炼→保存→验证冒烟→人审→重放消费
          // 链），不透传则 mock 依赖场景保存验证必假红（真接口不存在），
          // 人审流程断裂；形状与 replayCase 同构（净透传——save_case 验证
          // 重放无 HAR 面，无 harMocks 并入）
          ...(caseCfg?.netMocks?.length ? { netMocks: caseCfg.netMocks } : {}),
          // 批 4（AJ27）：undefined 时键在场值缺席——runTestSteps 的
          // judge 可选键同义（A2 走 AI_ASSERT_UNAVAILABLE）
          judge,
        });
        // create 模式 stash flush（台账裁定）：run 步全落定后一次性落盘
        // ——「已捕获基线」detail 回喂保真；落盘失败不打断保存（附注说明）
        let baselineNote = "";
        if (args.caseId === undefined) {
          try {
            await visual.flush();
          } catch (cause) {
            baselineNote = `（基线落盘失败: ${describeCause(cause)}）`;
          }
        }
        const run = await repo.createRun({
          caseId,
          triggerType,
          stepsSnapshotJson: stepsJson,
          sessionId,
        });
        runId = run.id;
        await persistUitestOutcomes(
          repo,
          run.id,
          results.outcomes,
          driver,
          deps.shotsRootDir(),
        );
        const passedSteps = results.outcomes.filter(
          (o) => o.status === "passed",
        ).length;
        const failedSteps = results.outcomes.filter(
          (o) => o.status === "failed",
        ).length;
        await repo.finishRun(run.id, {
          status: results.status,
          passedSteps,
          failedSteps,
          totalSteps: steps.length,
          // 运行耗时不含块汇总行（终审修复 F-M1，见 run-duration；
          // replayCase 同一处口径）
          durationMs: runDurationMs(results.outcomes),
          ...(results.error !== undefined ? { error: results.error } : {}),
          // DR60：失败归类由调用方算好传入（通过的运行 undefined——不落键）
          failureCategory: failureCategoryOf(
            results.status,
            results.error,
            results.outcomes,
          ),
        });
        // 完成事件广播（P2 终审修 4）：照 replayCase 先例（uitest-ipc）
        // finishRun 落库后、返回前广播 {runId, caseId, status}——status
        // 与落库同源；装配未注入广播面（缺省）跳过零行为变化
        deps.sendFrame?.("uitest:runFinished", {
          runId: run.id,
          caseId,
          status: results.status,
        });
        const pct =
          steps.length > 0
            ? Math.round((passedSteps / steps.length) * 100)
            : 100;
        const firstFail = results.outcomes.find((o) => o.status === "failed");
        const lines = [
          `用例已保存（id ${caseId}，${modeLabel}，triggerType=${triggerType}）。`,
          `同步验证重放：${passedSteps}/${steps.length} 步通过（${pct}%），状态 ${results.status}。`,
        ];
        if (firstFail) {
          lines.push(
            `首失败：步骤 ${firstFail.index + 1}（${firstFail.kind}）——${
              firstFail.detail ?? "未提供 detail"
            }`,
          );
          // EN11 失败步 aria 快照回喂：Task 3 双档语义——捕获失败键在值
          // undefined / 无面驱动键缺席，统一以 !== undefined 判「有内容」
          if (firstFail.ariaSnapshot !== undefined) {
            lines.push(
              `失败步 aria 快照（自愈上下文）：\n${firstFail.ariaSnapshot}`,
            );
          }
          // EN11 网络摘要（裁定 4 全量 ≤20 条）：区分「元素没了」vs
          //「接口挂了」——LLM 自行关联；network 是可选键（替身 page 无
          // on 面=无记录面），判空调用、零条目时摘要段省略
          const allNetEntries =
            driver.network !== undefined ? driver.network() : [];
          const netEntries = allNetEntries.slice(0, 20);
          if (netEntries.length > 0) {
            // P3-6（批 3 final review，Task 5 顺手收）：超限截断须标注
            // 总数——LLM 不把已列条目误判为全集（照 uitest_har「其余 X
            // 条截断」先例：头部计数按总数 + 尾部截断标注）
            const summaryLines = netEntries.map(
              (e, i) => `#${i} ${e.method} ${e.url} → ${e.status ?? "未完成"}`,
            );
            if (allNetEntries.length > netEntries.length) {
              summaryLines.push(
                `（…其余 ${allNetEntries.length - netEntries.length} 条截断，共 ${allNetEntries.length} 条）`,
              );
            }
            lines.push(
              `本次重放网络请求（${allNetEntries.length} 条）：\n` +
                summaryLines.join("\n"),
            );
          }
        }
        if (results.error !== undefined) {
          lines.push(`运行级异常：${results.error}`);
        }
        if (baselineNote) {
          lines.push(baselineNote);
        }
        return lines.join("\n");
      } catch (cause) {
        // createRun 已落行但时序中断（DB 锁/截图盘错）：best-effort 把 run
        // 收口 error——幽灵 running 会无限期挂运行列表，且下次更新模式
        // save 的 heal 判定（lastRun.status==="failed"）被 running 误成 ai
        if (runId !== undefined) {
          await repo
            .finishRun(runId, {
              status: "error",
              passedSteps: 0,
              failedSteps: 0,
              totalSteps: steps.length,
              durationMs: 0,
              error: `落库中断: ${describeCause(cause)}`,
              failureCategory: failureCategoryOf(
                "error",
                describeCause(cause),
                [],
              ),
            })
            .catch(() => {});
          // 中断面同推（P2 终审修 4，先例同款：通知面不分成败路径；
          // createRun 未落行则 runId undefined 不推——无行可指）
          deps.sendFrame?.("uitest:runFinished", {
            runId,
            caseId,
            status: "error",
          });
        }
        return fail(
          `同步验证重放异常: ${describeCause(cause)}（用例已保存 id ${caseId}）`,
        );
      } finally {
        // Review Focus 5：验证 context 无论成败必收口
        await ephemeral.close().catch(() => {});
        // vault 临时文件随验证收口删除（凭据内容不驻盘长存；匿名验证
        // storage 为 null 跳过）
        await storage?.cleanup();
      }
    },
  };

  const close: ToolDefinition<Record<string, never>> = {
    name: "uitest_close",
    description: "关闭测试浏览器会话释放资源（context/观察流）",
    parameters: z.object({}),
    kind: "read",
    execute: async (ctx) => {
      if (ctx.sessionId === null) return fail(NO_SESSION_ID);
      await stopScreencast(ctx.sessionId);
      ariaTable.delete(ctx.sessionId);
      trajectories.delete(ctx.sessionId);
      sessionDrivers.delete(ctx.sessionId); // 常驻驱动随会话作废
      try {
        await host.closeSession(ctx.sessionId);
      } catch (cause) {
        return fail(`关闭测试会话失败: ${describeCause(cause)}`);
      }
      return "测试会话已关闭（context 已释放）";
    },
  };

  return [
    open,
    snapshot,
    act,
    extract,
    expect,
    screenshot,
    har,
    saveCase,
    close,
  ];
}
