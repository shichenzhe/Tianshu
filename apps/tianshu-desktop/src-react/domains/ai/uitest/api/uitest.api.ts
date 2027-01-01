// src-react/domains/ai/uitest/api/uitest.api.ts
/**
 * UI 测试（uitest）域 API（IPC 封装；T10 骨架期起，通道随各批递增——这里不写
 * 个数，数以 tests/commons/ipc-channels.test.ts 的清单为准）：invoke 直通主进程
 * （automation.api 的 invoke 封装先例）。本地数据面——不做主机路由化：
 * 重放/截图预览依赖本地浏览器宿主与本地数据根 uitest/ 子树，远程态语义待
 * 后续专项（host-route 接线时再评估）。概览的接口（uitest:overview 的封装）
 * 不在这个文件，在 api/uitest-overview.api.ts。
 *
 * Row 字段对齐 electron/domains/ai/uitest/uitest.repo.ts 返回行
 * （prisma testCase/testRun/testStepResult）；日期字段主进程原样透传
 * prisma Date（结构化克隆到渲染层仍是 Date 实例），api 边界统一归一
 * ISO 字符串（automation/orchestration 域同口径，视图层直接 dayjs/格式化；
 * WireDate 与归一函数 iso 在 api/wire-date.ts，概览封装共用）。
 */
import { invoke } from "@/lib/ipc";
import type { UitestTrace } from "@tianshu/core/uitest/runner";
import type { UitestUploadPickResult } from "@tianshu/core/uitest/upload";
import type { UitestFailureHint } from "@tianshu/core/uitest/failure-classify";
import type { CaseVersionSummary } from "@tianshu/core/uitest/version-diff";
import { iso, type WireDate } from "./wire-date";

// screencast 帧载荷单份透出（单源 electron uitest-screencast.ts；照
// automation.api UitestTarget re-export 先例——electron 相对路径直引源码，
// export type 编译期擦除，不把主进程模块拉进渲染层）
export type { ScreencastFramePayload } from "../../../../../electron/domains/ai/uitest/uitest-screencast";

// 录制拾取/状态类型单份透出（单源 electron recorder-host.ts，第二批
// Task 4 契约；同上 re-export 先例）。PickKind 另行 import 供本文件
// pickStart 签名与 AssertPickKind 派生使用（re-export 不引入局部名）
import type { PickKind } from "../../../../../electron/domains/ai/uitest/recorder/recorder-host";
export type {
  PickKind,
  PickResult,
  RecorderStatus,
} from "../../../../../electron/domains/ai/uitest/recorder/recorder-host";

/** 断言拾取三分支（「添加断言」下拉值面——PickKind 去 locator） */
export type AssertPickKind = Exclude<PickKind, "locator">;

/** 运行终态（schema testRun.status 注释口径；running 为执行中初态） */
export type UitestRunStatus = "running" | "passed" | "failed" | "error";
/** 运行触发来源（schema testRun.triggerType 注释口径；schedule 为定时
 *  回归批写入——automation uitest-batch replayCase 触发参数化） */
export type UitestTriggerType = "replay" | "ai" | "heal" | "schedule";
/**
 * 步骤结果状态（schema testStepResult.status 注释口径 + error）：
 * error 为异常中断步（core runner StepOutcome.status 同口径——基础设施
 * 类中断，非断言失败；persistUitestOutcomes 原样落库，wire 必须携带）
 */
export type UitestStepStatus = "passed" | "failed" | "skipped" | "error";

/** 用例优先级（testCase.priority 列）：0–3 对应 P0–P3；未设置在行上是 null */
export type UitestPriority = 0 | 1 | 2 | 3;

/** 批量通道出参（caseSetFolder / caseSetPriority / caseSetEnabled）：skipped =
 *  去重后 id 个数 − 实际更新数——无权 / 不存在的用例与团队只读行都在这里，
 *  主进程不逐个回报（不泄露存在性） */
export type UitestUpdateCount = { updated: number; skipped: number };

/** 用例行（testCase 表全列；stepsJson 为 @tianshu/core 步骤序列） */
export interface UitestCaseRow {
  id: number;
  userId: number;
  workspaceId: number;
  name: string;
  description: string | null;
  /** 被测系统入口，goto 步骤相对地址的基准 */
  baseUrl: string | null;
  stepsJson: string;
  /** 用例级配置 JSON（EN1 工程版批 1：@tianshu/core parseCaseConfig 域
   *  vars/datasets/netMocks/viewport/locale/timezone/stopOnFailure/
   *  retryCount/harReplay/stepScreenshots（DR73）；null=全缺省） */
  configJson: string | null;
  tagsJson: string | null;
  enabled: boolean;
  /** 登录态文件相对路径（数据根 uitest/ 下，内容不落库） */
  storageStateRelPath: string | null;
  /** 登录态凭据引用（三期 vault，credentialRecord 行 id；null=未挂凭据）。
   *  发布拒发前置 R62/R73 的 UI 预检判定源 */
  credentialId: number | null;
  /** 中心共享用例库关联 id（四期：非空=已发布/已拉取的只读缓存行，编辑/
   *  删除入口移除、须走团队区；null=私有可编辑）。发布面 casePublishToTeam
   *  成功后由主进程回填 */
  centralId: string | null;
  createdBySessionId: number | null;
  createdAt: string;
  updatedAt: string;
  /** 最近一次完成运行时间（finishRun 同步；null=没有已收口的运行——从未运行，
   *  或运行被「清理旧记录」删光：主进程 recomputeLastRun 会把三个「最近」字段
   *  一起清空，两种情形在数据上不可区分） */
  lastRunAt: string | null;
  /** 所在目录（testFolder 行 id；DR 批1 Task 4，DR10）：null=未分组。本地
   *  字段，不随团队同步（DR58） */
  folderId: number | null;
  /** 0–3 对应 P0–P3（DR67）；null=未设置。本地字段，不随团队同步 */
  priority: number | null;
  /** 最近一次跑完的运行 id（DR59 冗余列，主进程裸 SQL 写、不刷新
   *  updatedAt；null=没有已收口的运行——从未运行，或运行被清理光） */
  lastRunId: number | null;
  /** 最近一次跑完的运行状态（DR59 冗余列；null=没有已收口的运行——从未运行，
   *  或运行被清理光） */
  lastRunStatus: UitestRunStatus | null;
  /** 当前版本号（DR61：testCaseVersion 里最大的 version；建行即第 1 版） */
  version: number;
}

/** 用例创建参数（主进程 caseCreate 校验：name 非空；stepsJson 可选缺省
 *  "[]"——空壳用例合法，编辑器一批 R10 建后进编辑器补步骤）。folderId /
 *  priority（DR67）是可选键：不传就不落（列默认 null=未分组/未设置；
 *  priority=0 是 P0，所以判的是给没给）；传 null 会被主进程拒绝 */
export interface UitestCaseCreateParams {
  workspaceId: number;
  name: string;
  description?: string;
  baseUrl?: string;
  stepsJson?: string;
  tagsJson?: string;
  folderId?: number;
  priority?: number;
}

/** 用例 patch（未给出的键主进程不更新）；credentialId（编辑器一批 R9
 *  凭据绑定/解绑——null=解绑，主进程值校验防悬空）；expectedUpdatedAt
 *  （R8 本地乐观锁——携带时主进程条件更新，冲突转抛
 *  CaseStaleConflictError；仅人工编辑写径使用） */
export interface UitestCasePatch {
  name?: string;
  description?: string;
  baseUrl?: string;
  stepsJson?: string;
  tagsJson?: string;
  /** 用例配置 JSON 文本（DR67）：字符串由主进程过 core 的 parseCaseConfig
   *  校验、不合法原样报错；null = 清掉配置（回全缺省）——清配置传 null、别传
   *  ""：空串此前会被判成内容变了、多出一版；终审修复波 F-08 起仓储比较时把
   *  "" 与 null 归一（不多出版本），但库里会落下空串而不是 null——仍传 null */
  configJson?: string | null;
  enabled?: boolean;
  credentialId?: number | null;
  expectedUpdatedAt?: string;
}

/** 本地乐观锁冲突（编辑器第一批 R8）：caseUpdate 携带 expectedUpdatedAt
 *  未命中（行已被其他窗口/AI 改写）——UI 据此提示刷新，不自动合并 */
export class CaseStaleConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaseStaleConflictError";
  }
}

/** 运行行（testRun 表全列；自增 id 即时间序） */
export interface UitestRunRow {
  id: number;
  caseId: number;
  triggerType: UitestTriggerType;
  status: UitestRunStatus;
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  durationMs: number | null;
  /** ai/heal 触发时的会话；replay 为 null */
  sessionId: number | null;
  /** 执行时步骤快照（自愈/审计依据，用例后续改动不覆盖） */
  stepsSnapshotJson: string;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** 失败分类（DR60，主进程 failureCategoryOf 算好落库）：assertion /
   *  timeout / network / navigation / selector / credential / unknown；
   *  通过的运行恒为 null（既有的失败与异常运行已由迁移 v20 回填） */
  failureCategory: UitestFailureHint | null;
  /** 数据集第几组（DR60；从 1 起）：没配数据集的运行为 null */
  datasetIndex: number | null;
  /** 第几次尝试（DR60；从 1 起，失败重试每轮加一）：这一列之前的旧运行
   *  为 null */
  attempt: number | null;
  /** v24（AJ7/AJ21，批 3）：手动「AI 解释」诊断结论（重复生成覆盖——诊断
   *  属于那次 run，不建新行）；null=没有结论（失败不落列，空态由展示面
   *  解释） */
  diagnosisText?: string | null;
}

/** 目录行（testFolder 表全列，DR 批1 Task 4，DR10）：parentId=0 为根。只存在
 *  于桌面端，不随团队同步（DR58） */
export interface UitestFolderRow {
  id: number;
  userId: number;
  workspaceId: number;
  parentId: number;
  name: string;
  createdAt: string;
  updatedAt: string;
}

/** 某用例的近窗运行统计（uitest:caseRunStats，DR 批1 Task 7，DR28——
 *  「最近 10 次」小格子、不稳定徽标的数据源）。statuses 新到旧、只含跑完的
 *  运行、最多 10 个；flaky 取 core 的 flakeSummaryOf（近窗里通过和失败并存） */
export interface UitestCaseRunStat {
  caseId: number;
  statuses: UitestRunStatus[];
  /** 最近一次跑完的运行耗时；没有跑完过的运行为 null */
  lastDurationMs: number | null;
  flaky: boolean;
}

/** 用例运行统计（uitest:caseRunStats 出参）：stats 按工作空间内每个用例一行
 *  （零 run 用例也在，statuses 为空）；runningCaseIds 是此刻有运行在跑的
 *  用例 id（去重） */
export interface UitestCaseRunStats {
  stats: UitestCaseRunStat[];
  runningCaseIds: number[];
}

/** 一个用例在批量运行里的结局（uitest:runMany 出参的行）。skipped 只来自
 *  停止：轮到它之前整批已被停 */
export interface UitestBatchRunItem {
  caseId: number;
  status: "passed" | "failed" | "error" | "skipped";
  /** failed / error 的原因；通过的不带这个键 */
  error?: string;
}

/** 事件 uitest:batchProgress 的载荷（DR69）。started / finished 的 index 是
 *  这个用例在全量里的序号（从 1 起）；done 的 index 等于 total */
export interface UitestBatchProgress {
  phase: "started" | "finished" | "done";
  index: number;
  total: number;
  caseId?: number;
  runId?: number;
  status?: UitestBatchRunItem["status"];
  cancelled?: boolean;
}

/** 步骤结果行（testStepResult 表全列，按 stepIndex 回放序） */
export interface UitestStepRow {
  id: number;
  runId: number;
  stepIndex: number;
  /** goto | act | extract | expect | wait | screenshot | loop | branch（块类型
   *  的行是循环 / 分支的汇总行——判据单份在 lib/run-viewer 的 isBlockStepKind） */
  stepKind: string;
  /** act 动作（枚举单份 `ACT_ACTIONS`） */
  action: string | null;
  status: UitestStepStatus;
  /** 断言 diff 摘要 / 错误分类与消息 / extract 抽取 JSON */
  detail: string | null;
  durationMs: number | null;
  /** 相对数据根 uitest/runs/<runId>/step-<n>.png，预览走 readScreenshot */
  screenshotPath: string | null;
  /** 视觉 diff 图相对路径（uitest/runs/<runId>/step-<n>-diff.png，三期
   *  R27；null=无 diff 图——通过/捕获/尺寸过期步不落 diff） */
  diffImageRelPath: string | null;
  /** 视觉复核三态（AI 判定批 2，v24 两列：agrees / disagrees /
   *  undetermined——VLM advisory，不翻 pass/fail；null=未复核。主进程
   *  findMany 行直传，字段名同列名，toStepRow 展开透传） */
  reviewStatus?: string | null;
  /** 复核 reason 原文（advisory 结论摘要；null=未复核） */
  reviewText?: string | null;
  startedAt: string;
}

/** 运行详情（runGet 通道：run + 步骤结果回放序） */
export interface UitestRunDetail {
  run: UitestRunRow;
  steps: UitestStepRow[];
}

/** 引用一条凭据的用例（DR54）：凭据页「被这些用例使用」列；本用户全部工作空间 */
export interface UitestCredentialUse {
  caseId: number;
  name: string;
}

/** 凭据行（credentialRecord 面板面，三期 Task 5 R35/R36）：内容不回显——
 *  只给 sealedBlob 的字节长与加密标记（encrypted=false 即「未加密」徽标） */
export interface UitestCredentialRow {
  id: number;
  name: string;
  /** 列默认 storageState（spec 仅此一种，列宽留扩展） */
  kind: string;
  /** sealedBlob 信封前缀判定（false=明文兜底行，「未加密」徽标） */
  encrypted: boolean;
  /** sealedBlob UTF-8 字节长（内容不回显） */
  byteSize: number;
  updatedAt: string;
  /** 重放读侧命中时更新（touchCredentialUsed），null=从未用于重放 */
  lastUsedAt: string | null;
  /** 引用这条凭据的用例（DR54），查询序；空数组 = 没有被引用 */
  usedBy: UitestCredentialUse[];
}

/** 凭据删除结果（R35 引用拦截：被用例引用时 {ok:false, caseNames} 不删行） */
export type UitestCredentialDeleteResult =
  { ok: false; caseNames: string[] } | { ok: true };

/** 重放摘要（runCase 通道返回；error null=无错误信息） */
export interface UitestRunSummary {
  id: number;
  status: UitestRunStatus;
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  error: string | null;
}

/** 设为新基线结果（三期 R29①）：业务拒绝走 ok:false + error 文案（UI
 *  toast 直显），不抛 IPC 异常 */
export type UitestSetBaselineResult =
  { ok: true } | { ok: false; error: string };

/** 跨用例运行查询入参（uitest:runListAll，DR 批2 Task 4 / DR36）：workspaceId
 *  与分页两键必给；其余筛选键可选——等于缺省的不落键（主进程的约定是
 *  「没给就不落键」，对象里不写值为 undefined 的键）。offset 从 0 起、limit
 *  取 1–200；from 是开始时间下界（含）、to 是上界（不含），都是 ISO 字符串
 *  （主进程只收 YYYY-MM-DDTHH:mm:ss 起头的 ISO 形状，非法即拒——这里发的是
 *  toISOString()）；search 是用例名的字面包含 */
export interface UitestRunListInput {
  workspaceId: number;
  caseId?: number;
  status?: UitestRunStatus;
  triggerType?: UitestTriggerType;
  failureCategory?: UitestFailureHint;
  /** 开始时间下界（含），ISO */
  from?: string;
  /** 开始时间上界（不含），ISO */
  to?: string;
  search?: string;
  offset: number;
  limit: number;
}

/** 运行列表的一行（DR 批2，R-2）：运行行去掉 sessionId 与 stepsSnapshotJson
 *  （一页 50 条、每条整份步骤快照没有消费方，详情走 runGet），带用例名与
 *  所在目录 */
export type UitestRunListRow = Omit<
  UitestRunRow,
  "sessionId" | "stepsSnapshotJson"
> & {
  caseName: string;
  folderId: number | null;
};

/** 当前筛选下各状态的运行条数（R-1：按「除状态之外的同一组筛选」算——
 *  切换状态格时各格计数不变） */
export interface UitestRunListCounts {
  passed: number;
  failed: number;
  error: number;
  running: number;
}

/** 运行列表的一页（uitest:runListAll 出参） */
export interface UitestRunListPage {
  rows: UitestRunListRow[];
  total: number;
  counts: UitestRunListCounts;
}

/** 清理旧记录的结果（uitest:runPrune 出参，DR 批2 / DR37）：count 是删掉
 *  （预览时：将删掉）的运行记录条数，bytes 是对应目录的字节数 */
export interface UitestRunPruneResult {
  count: number;
  bytes: number;
}

/** 版本的来源（testCaseVersion.source 列）：human 人工保存 / ai 会话 save_case
 *  / heal 自愈 / team 拉取与同步 / rollback 回滚（DR 批3 Task 7，DR61） */
export type UitestCaseVersionSource =
  "human" | "ai" | "heal" | "team" | "rollback";

/** 版本历史的一行（uitest:caseVersions 出参，DR64 的瘦身行）：最新在前、不带
 *  stepsJson——单版的整行走 caseVersionGet */
export interface UitestCaseVersionRow {
  version: number;
  source: UitestCaseVersionSource;
  /** 主进程回 Date 实例，这里归一成 ISO */
  createdAt: string;
  /** 相对上一版的变化摘要（core 的 version-diff 现算，字段单份在 core）；
   *  null = 第 1 版，或上一版已被裁剪（无从对照） */
  summary: CaseVersionSummary | null;
}

/** 某一版的整行（uitest:caseVersionGet 出参，DR64 完整快照）：版本对照与
 *  「看这一版」的数据源 */
export interface UitestCaseVersionDetail {
  version: number;
  source: UitestCaseVersionSource;
  createdAt: string;
  name: string;
  baseUrl: string | null;
  description: string | null;
  /** 标签 JSON 文本；库里是可空列，null 归一成 "[]"（空标签集） */
  tagsJson: string;
  stepsJson: string;
  configJson: string | null;
}

/** 该用例已录的一个 HAR 文件（uitest:harList 出参，DR46）：「运行 ▾」菜单挑
 *  一份录制回放的数据源 */
export interface UitestHarFile {
  name: string;
  /** 字节数 */
  size: number;
  /** 文件修改时间——录制落盘的时刻；主进程回 Date 实例，这里归一成 ISO */
  recordedAt: string;
}

interface CaseWireRow extends Omit<
  UitestCaseRow,
  "createdAt" | "updatedAt" | "lastRunAt"
> {
  createdAt: WireDate;
  updatedAt: WireDate;
  lastRunAt: WireDate | null;
}

interface RunWireRow extends Omit<UitestRunRow, "startedAt" | "finishedAt"> {
  startedAt: WireDate;
  finishedAt: WireDate | null;
}

/** 运行列表行的线上形状（uitest:runListAll）：日期列与运行行同形，只差
 *  sessionId / stepsSnapshotJson 两个非日期列 */
interface RunListWireRow extends Omit<
  UitestRunListRow,
  "startedAt" | "finishedAt"
> {
  startedAt: WireDate;
  finishedAt: WireDate | null;
}

/** 运行列表一页的线上形状（rows 的两个日期待归一） */
interface RunListWirePage {
  rows: RunListWireRow[];
  total: number;
  counts: UitestRunListCounts;
}

interface StepWireRow extends Omit<UitestStepRow, "startedAt"> {
  startedAt: WireDate;
}

interface CredentialWireRow extends Omit<
  UitestCredentialRow,
  "updatedAt" | "lastUsedAt"
> {
  updatedAt: WireDate;
  lastUsedAt: WireDate | null;
}

interface FolderWireRow extends Omit<
  UitestFolderRow,
  "createdAt" | "updatedAt"
> {
  createdAt: WireDate;
  updatedAt: WireDate;
}

interface CaseVersionWireRow extends Omit<UitestCaseVersionRow, "createdAt"> {
  createdAt: WireDate;
}

/** 某一版整行的线上形状：testCaseVersion 表全列——比 UitestCaseVersionDetail
 *  多出 id / userId / caseId 三个库列（渲染层没有消费方，归一时不带出）；
 *  tagsJson 是可空列，建用例的写径会落 null */
interface CaseVersionWireDetail {
  version: number;
  source: UitestCaseVersionSource;
  createdAt: WireDate;
  name: string;
  baseUrl: string | null;
  description: string | null;
  tagsJson: string | null;
  stepsJson: string;
  configJson: string | null;
}

interface HarWireFile extends Omit<UitestHarFile, "recordedAt"> {
  recordedAt: WireDate;
}

function toCaseRow(row: CaseWireRow): UitestCaseRow {
  return {
    ...row,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    lastRunAt: row.lastRunAt === null ? null : iso(row.lastRunAt),
  };
}

function toFolderRow(row: FolderWireRow): UitestFolderRow {
  return {
    ...row,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/** 运行行的两个日期归一：startedAt 必有、finishedAt 运行中为 null（运行行与
 *  运行列表行共用——两者只差 sessionId / stepsSnapshotJson 两个非日期列） */
function toRunDates<
  T extends { startedAt: WireDate; finishedAt: WireDate | null },
>(
  row: T,
): Omit<T, "startedAt" | "finishedAt"> & {
  startedAt: string;
  finishedAt: string | null;
} {
  return {
    ...row,
    startedAt: iso(row.startedAt),
    finishedAt: row.finishedAt === null ? null : iso(row.finishedAt),
  };
}

function toRunRow(row: RunWireRow): UitestRunRow {
  return toRunDates(row);
}

function toRunListRow(row: RunListWireRow): UitestRunListRow {
  return toRunDates(row);
}

function toStepRow(row: StepWireRow): UitestStepRow {
  return { ...row, startedAt: iso(row.startedAt) };
}

function toCredentialRow(row: CredentialWireRow): UitestCredentialRow {
  return {
    ...row,
    updatedAt: iso(row.updatedAt),
    lastUsedAt: row.lastUsedAt === null ? null : iso(row.lastUsedAt),
  };
}

function toCaseVersionRow(row: CaseVersionWireRow): UitestCaseVersionRow {
  return { ...row, createdAt: iso(row.createdAt) };
}

/** 逐字段写出（不展开整行）：出参恰是声明的九个键——三个库列不带出，
 *  tagsJson 的 null 兜成 "[]"（core 的 CaseVersionContent 要 string） */
function toCaseVersionDetail(
  row: CaseVersionWireDetail,
): UitestCaseVersionDetail {
  return {
    version: row.version,
    source: row.source,
    createdAt: iso(row.createdAt),
    name: row.name,
    baseUrl: row.baseUrl,
    description: row.description,
    tagsJson: row.tagsJson ?? "[]",
    stepsJson: row.stepsJson,
    configJson: row.configJson,
  };
}

function toHarFile(file: HarWireFile): UitestHarFile {
  return { ...file, recordedAt: iso(file.recordedAt) };
}

/** 乐观锁冲突在主进程错误文案里的标记（uitest.repo 的 updateCase：`UITEST_CASE_STALE: <文案>`） */
const STALE_MARK = "UITEST_CASE_STALE: ";

/** 用例人工编辑写径（caseUpdate / caseRollback——回滚经主进程的 updateCase
 *  走同一把乐观锁，DR61）的冲突识别（R8）：错误消息里带 `UITEST_CASE_STALE: `
 *  时取其后半段转抛 CaseStaleConflictError，其余错误原样上抛。按子串定位、不按
 *  前缀（DR 批 3 终审修复波 R-01）：真实运行时 Electron 的 ipcRenderer.invoke 对
 *  处理器抛出的错误一律重新包装成 `Error invoking remote method '<通道>': Error:
 *  <原文>`——主进程的前缀落在 message 中间，startsWith 永远命中不了（应用里
 *  CaseStaleConflictError 抛不出来，保存 / 回滚冲突的两条 UX 走不到） */
function rethrowStaleConflict(e: unknown): never {
  if (e instanceof Error) {
    const at = e.message.indexOf(STALE_MARK);
    if (at !== -1) {
      throw new CaseStaleConflictError(e.message.slice(at + STALE_MARK.length));
    }
  }
  throw e;
}

export class UitestApi {
  /** 用例列表（当前工作空间，最近编辑在前） */
  static async caseList(workspaceId: number): Promise<UitestCaseRow[]> {
    const rows = await invoke<CaseWireRow[]>("uitest:caseList", workspaceId);
    return rows.map(toCaseRow);
  }

  static async caseCreate(
    params: UitestCaseCreateParams,
  ): Promise<UitestCaseRow> {
    return toCaseRow(await invoke<CaseWireRow>("uitest:caseCreate", params));
  }

  static async caseUpdate(
    id: number,
    patch: UitestCasePatch,
  ): Promise<UitestCaseRow> {
    try {
      return toCaseRow(
        await invoke<CaseWireRow>("uitest:caseUpdate", id, patch),
      );
    } catch (e) {
      rethrowStaleConflict(e);
    }
  }

  /** 删用例（应用层级联清运行与步骤结果）；返回 1 已删 / 0 不存在或非本人 */
  static async caseDelete(id: number): Promise<number> {
    return invoke<number>("uitest:caseDelete", id);
  }

  /** 单查用例；null = 不存在或非本人（主进程同报 null 不泄露存在性） */
  static async caseGet(id: number): Promise<UitestCaseRow | null> {
    const row = await invoke<CaseWireRow | null>("uitest:caseGet", id);
    return row === null ? null : toCaseRow(row);
  }

  /** 重放一次（无会话场景，主进程同步跑完收口）并返回 run 摘要；
   *  opts.observe（R21，缺省 true）：runId 维度 screencast 帧推运行结果页
   *  的实时画面区（RunView 经 useRunFrames 订阅；runStarted 事件自 DR 批1
   *  起恒发，不受 observe 门控）——用户在场按按钮即观察；显式 false 关帧流
   *  省带宽。opts.harName（DR 批3 Task 3，DR46 / DR67）：挑一份该用例已录的
   *  HAR 回放（harList 给的文件名）——通道的后三个位置参数是 varsOverride /
   *  harReplayPath / harName，这里只用首尾两个，中间两个补 undefined；不给
   *  harName 时入参形状不变（只有 caseId 与 observe） */
  static async runCase(
    caseId: number,
    opts?: { observe?: boolean; harName?: string },
  ): Promise<UitestRunSummary> {
    if (opts?.harName === undefined) {
      return invoke<UitestRunSummary>("uitest:runCase", caseId, opts?.observe);
    }
    return invoke<UitestRunSummary>(
      "uitest:runCase",
      caseId,
      opts?.observe,
      undefined,
      undefined,
      opts.harName,
    );
  }

  /** 运行详情（run + 步骤结果）；null = 不存在或非本人 */
  static async runGet(runId: number): Promise<UitestRunDetail | null> {
    const detail = await invoke<{
      run: RunWireRow;
      steps: StepWireRow[];
    } | null>("uitest:runGet", runId);
    if (detail === null) return null;
    return {
      run: toRunRow(detail.run),
      steps: detail.steps.map(toStepRow),
    };
  }

  /** 跨用例的运行查询（DR 批2，DR35 / DR36）：运行记录页的数据源——行 / 总数 /
   *  分状态计数一条通道取回；行上的两个日期过 iso() 归一（结构化克隆到达为
   *  Date 实例，运行中的 finishedAt 为 null）。入参校验、归属与错误文案都在
   *  主进程（offset / limit 必给，可选键缺省不落），这里薄封装、失败原样上抛 */
  static async runListAll(
    input: UitestRunListInput,
  ): Promise<UitestRunListPage> {
    const page = await invoke<RunListWirePage>("uitest:runListAll", input);
    return {
      total: page.total,
      counts: page.counts,
      rows: page.rows.map(toRunListRow),
    };
  }

  /** 清理旧记录（DR 批2，DR37）：beforeDays 取 30 / 90 / 180（主进程校验），
   *  dryRun=true 只预算将删的条数与字节数、零写入；返回删掉（预览时：将删
   *  掉）的条数与字节数 */
  static async runPrune(input: {
    workspaceId: number;
    beforeDays: number;
    dryRun: boolean;
  }): Promise<UitestRunPruneResult> {
    return invoke<UitestRunPruneResult>("uitest:runPrune", input);
  }

  /** 失败步截图预览（主进程限定数据根 uitest/runs/ 子树防穿越）；
   *  返回 png base64（page.screenshot 默认 PNG），可直接拼 data URL 进 <img> */
  static async readScreenshot(runId: number, relPath: string): Promise<string> {
    return invoke<string>("uitest:screenshotRead", runId, relPath);
  }

  /** run 终态 trace 读（工程版批 5 EN13）：归属内含（非本人与不存在同报
   *  {trace:null} 不泄露存在性）；旧 run 无 trace.json/档损坏宽容 null
   *  ——前端选中步段隐藏不报错 */
  static async readTrace(
    runId: number,
  ): Promise<{ trace: UitestTrace | null }> {
    return invoke<{ trace: UitestTrace | null }>("uitest:traceRead", runId);
  }

  /** 设为新基线（三期 R29①）：复制该步实际视口截图覆盖基线；业务拒绝
   *  返回 {ok:false, error}（主进程校验 run 归属 + 视觉步判定，双层
   *  gating 的 IPC 侧） */
  static async setBaseline(
    runId: number,
    stepIndex: number,
  ): Promise<UitestSetBaselineResult> {
    return invoke<UitestSetBaselineResult>(
      "uitest:setBaseline",
      runId,
      stepIndex,
    );
  }

  /** 凭据列表（R35 面板数据源，updatedAt 倒序；只给字节数/加密标记与
   *  引用它的用例 usedBy（DR54），内容不回显） */
  static async credentialList(): Promise<UitestCredentialRow[]> {
    const rows = await invoke<CredentialWireRow[]>("uitest:credentialList");
    return rows.map(toCredentialRow);
  }

  /** 凭据重命名（R35 面板面；他人/不存在主进程同 updateCase 口径抛错） */
  static async credentialRename(id: number, name: string): Promise<void> {
    return invoke<void>("uitest:credentialRename", id, name);
  }

  /** 凭据删除（R35 引用拦截）：被用例引用返回 {ok:false, caseNames} 不删行，
   *  面板提示引用用例名；{ok:true} 已删（调用方失效列表） */
  static async credentialDelete(
    id: number,
  ): Promise<UitestCredentialDeleteResult> {
    return invoke<UitestCredentialDeleteResult>("uitest:credentialDelete", id);
  }

  /** spec 导出保存（三期 Task 8，R39 逃生舱）：内容渲染层生成（纯模板
   *  零依赖，lib/spec-export），主进程保存对话框 + 写盘；取消返回 null，
   *  成功返回落盘路径 */
  static async exportSpec(
    defaultName: string,
    content: string,
  ): Promise<string | null> {
    return invoke<string | null>("uitest:exportSpec", defaultName, content);
  }

  /** 选取本机文件（PA 批 4b Task 7）：主进程开文件对话框并读文件，渲染层
   *  只拿到读好的内容、传不了路径；取消返回两个空数组；超限（96,000 字节）
   *  与读不了的文件进 rejected，不拖累其余文件 */
  static async pickUploadFiles(): Promise<UitestUploadPickResult> {
    return invoke<UitestUploadPickResult>("uitest:pickUploadFiles");
  }

  // —— 中心用例库编排三通道（四期二线 T5 前端消费，spec §3/§6）：拒发
  //    前置/载荷收窄/centralId 回填全在主进程（R62/R73），UI 只做预检
  //    双层与 toast 分流 ——

  /** 发布到团队（R61；四期四线 R85 三态扩参）：成功返回 centralId+首版
   *  version（本地行已回填 centralId——UI 失效列表即得只读行）；登录态/
   *  空 baseUrl 由主进程再拦（UI 预检先行分流）。opts.carryCredential
   *  （缺省 true）：登录态用例携带凭据开关——false 主进程拒发（R62 维持
   *  不携带不发）；opts.teamCredentialName：团队 vault 侧凭据名（缺省
   *  本地凭据名，按名 upsert 追版不 fork）。无凭据用例不传 opts 行为
   *  二线零 diff */
  static async casePublishToTeam(
    caseId: number,
    connId: string,
    opts?: { carryCredential?: boolean; teamCredentialName?: string },
  ): Promise<{ centralId: string; version: number }> {
    return invoke("uitest:casePublishToTeam", {
      caseId,
      connId,
      ...(opts?.carryCredential !== undefined
        ? { carryCredential: opts.carryCredential }
        : {}),
      ...(opts?.teamCredentialName !== undefined
        ? { teamCredentialName: opts.teamCredentialName }
        : {}),
    });
  }

  /** 拉取到本地（R68 幂等双用途 + R83 凭据对齐）：TeamLibraryPanel 列表
   *  行「拉取到本地」按钮消费（终审 I1 接线）；新建/刷新分支由主进程
   *  upsertCentralCache 收口，created 分流两成功文案；credentialSkipped
   *  （R83）=中心凭据软删 404 跳过对齐——用例照常落库不挂接 */
  static async casePullFromTeam(input: {
    centralCaseId: string;
    connId: string;
    workspaceId: number;
  }): Promise<{
    caseId: number;
    created: boolean;
    credentialSkipped?: boolean;
  }> {
    return invoke("uitest:casePullFromTeam", input);
  }

  /** 从团队同步（R67/R68 + R83 对齐同径）：detached=true=中心已删（本地
   *  行已恢复私有可编辑，UI toast 后失效列表即得）；成功为五字段权威刷新；
   *  credentialSkipped 语义同 pull（凭据软删跳过，本地保留副本） */
  static async caseSyncFromTeam(
    caseId: number,
    connId: string,
  ): Promise<{
    synced: boolean;
    detached: boolean;
    credentialSkipped?: boolean;
  }> {
    return invoke("uitest:caseSyncFromTeam", { caseId, connId });
  }

  /** 团队凭据上传编排（四期四线 R77/R82）：本地凭据解封 → transport 直调
   *  vault/upload 按名 upsert（name 缺省本地凭据名，主进程兜底）；返回
   *  {id, version, restored} 无 plaintext——blob 明文只在主进程内存，
   *  渲染层无 vault/upload 直通通道（R77 wire 反断言钉注册面） */
  static async vaultUploadFromLocal(input: {
    localCredentialId: number;
    name?: string;
    connId: string;
  }): Promise<{ id: string; version: number; restored: boolean }> {
    return invoke("uitest:vaultUploadFromLocal", input);
  }

  // —— 录制四通道（第二批 Task 4 主进程契约，Task 5 前端消费；spec
  //    R15-R22）———————————————————————————————————————————

  /** 开始录制（独立有头实例）：startUrl 仅绝对 http(s) 才传（渲染层判定，
   *  相对地址 about:blank 起步——主进程 assertUrl 拒相对）；credentialId
   *  恒不传 null——无凭据不传键（主进程解封失败拒录，受控错误透传）；
   *  caseId 编辑面录制传本例 id（第三批 spec §3-5——广播 recordStep/
   *  recordStatus 载荷附带，消费端按本例过滤；空白拾取会话不传） */
  static async recordStart(input: {
    startUrl?: string;
    credentialId?: number;
    caseId?: number;
  }): Promise<void> {
    return invoke<void>("uitest:recordStart", input);
  }

  /** 停止录制（幂等；stopped 广播由主进程 host onStatus 回调承担——通道
   *  自身不广播，UI 态经 uitest:recordStatus 事件复位） */
  /** 停录（清欠批 2026-12-28 起带出参）：出参是本会话登录态经主进程密封的
   *  密文（保存用例时可铸新凭据 / 刷新既有凭据）；null = 无会话 / 空登录态 /
   *  导出或密封失败（本会话没有登录态可保存） */
  static async recordStop(): Promise<string | null> {
    return invoke<string | null>("uitest:recordStop");
  }

  /** 进入拾取模式（四 kind）；无录制会话主进程抛错（调用方先确保会话） */
  static async pickStart(kind: PickKind): Promise<void> {
    return invoke<void>("uitest:pickStart", kind);
  }

  /** 取消拾取模式 */
  static async pickCancel(): Promise<void> {
    return invoke<void>("uitest:pickCancel");
  }

  // —— 目录与本地字段、复制用例、运行统计（DR 批1 Task 4/5/7，spec
  //    2026-12-19 DR10–DR12 / DR26 / DR28）与批量运行（Task 8，DR23/DR69）：
  //    入参校验、归属与错误文案全在主进程，这里只做薄封装，失败原样上抛
  //    （文案是中文，调用方直接 toast）——

  /** 目录列表（目录树数据源，DR10）：父目录 id 在前、同级按名称升序；
   *  树由渲染层组装（lib/case-table 的 buildFolderTree） */
  static async folderList(workspaceId: number): Promise<UitestFolderRow[]> {
    const rows = await invoke<FolderWireRow[]>(
      "uitest:folderList",
      workspaceId,
    );
    return rows.map(toFolderRow);
  }

  /** 建目录（DR11）：parentId 不传 = 建在根下（传 null 会被主进程拒绝）。
   *  同层重名、超过深度、上级不存在由主进程报错 */
  static async folderCreate(input: {
    workspaceId: number;
    name: string;
    parentId?: number;
  }): Promise<UitestFolderRow> {
    return toFolderRow(
      await invoke<FolderWireRow>("uitest:folderCreate", input),
    );
  }

  /** 目录改名（DR11：同层不重名，重名报错不自动改名） */
  static async folderRename(
    id: number,
    name: string,
  ): Promise<UitestFolderRow> {
    return toFolderRow(
      await invoke<FolderWireRow>("uitest:folderRename", id, name),
    );
  }

  /** 删目录（DR12）：目录下的用例移到未分组、子目录上移一级；返回两个计数
   *  供确认框与结果提示。非本人 / 不存在的目录返回两个 0 */
  static async folderDelete(
    id: number,
  ): Promise<{ movedCases: number; movedFolders: number }> {
    return invoke("uitest:folderDelete", id);
  }

  /** 批量移到目录（DR70 本地字段：团队只读行同样可改）：folderId 传 null =
   *  移到未分组。一次最多 500 个（去重后），超过主进程报错 */
  static async caseSetFolder(input: {
    workspaceId: number;
    caseIds: number[];
    folderId: number | null;
  }): Promise<UitestUpdateCount> {
    return invoke("uitest:caseSetFolder", input);
  }

  /** 批量改优先级（DR70）：priority 传 null = 清除（未设置） */
  static async caseSetPriority(input: {
    workspaceId: number;
    caseIds: number[];
    priority: UitestPriority | null;
  }): Promise<UitestUpdateCount> {
    return invoke("uitest:caseSetPriority", input);
  }

  /** 批量启停：团队只读行计入 skipped（R69），不逐个回报 */
  static async caseSetEnabled(input: {
    caseIds: number[];
    enabled: boolean;
  }): Promise<UitestUpdateCount> {
    return invoke("uitest:caseSetEnabled", input);
  }

  /** 复制用例（DR26）：产物是私有行，返回新行。folderId 三态——不传照抄
   *  源目录、null 放到未分组、数字指定目录 */
  static async caseDuplicate(
    id: number,
    input: { name: string; folderId?: number | null },
  ): Promise<UitestCaseRow> {
    return toCaseRow(
      await invoke<CaseWireRow>("uitest:caseDuplicate", id, input),
    );
  }

  /** 用例运行统计（DR28/DR72，取代工程版批 6 的 flakeSummary）：恒两条查询、
   *  次数不随用例数增长；零 run 用例也占一行（statuses 为空）。查询失败
   *  原样上抛、不吞成空集——空集会被读成「没有运行」，降级由调用方决定 */
  static async caseRunStats(workspaceId: number): Promise<UitestCaseRunStats> {
    return invoke<UitestCaseRunStats>("uitest:caseRunStats", workspaceId);
  }

  /** 批量运行（DR23/DR69）：主进程里按入参顺序逐个重放，进度经事件
   *  uitest:batchProgress 推送；本方法在整批结束后返回每个用例的结局（与
   *  去重后的入参同序）。同一时间只允许一个手动批量——已有在跑时主进程报错 */
  static async runMany(caseIds: number[]): Promise<UitestBatchRunItem[]> {
    return invoke<UitestBatchRunItem[]>("uitest:runMany", { caseIds });
  }

  /** 停止当前批量（跑完手里这个再停）：没有批量在跑时返回 cancelled:false */
  static async runManyCancel(): Promise<{ cancelled: boolean }> {
    return invoke<{ cancelled: boolean }>("uitest:runManyCancel");
  }

  // —— 用例详情页的四个通道（DR 批3 Task 7；主进程契约在 DR 批3 Task 3 /
  //    Task 5，规格 DR46、DR61–DR67）：通道是位置参数；入参校验、归属与错误
  //    文案全在主进程，这里只做薄封装——日期归一 ISO，失败原样上抛（回滚
  //    的乐观锁冲突例外，见 caseRollback）——

  /** 版本历史（最新在前；瘦身行不带 stepsJson，单版走 caseVersionGet）。
   *  别人的用例主进程抛「用例不存在或无权访问」 */
  static async caseVersions(caseId: number): Promise<UitestCaseVersionRow[]> {
    const rows = await invoke<CaseVersionWireRow[]>(
      "uitest:caseVersions",
      caseId,
    );
    return rows.map(toCaseVersionRow);
  }

  /** 某一版的整行（含 stepsJson / configJson）；null = 版本不存在或不是本人 */
  static async caseVersionGet(
    caseId: number,
    version: number,
  ): Promise<UitestCaseVersionDetail | null> {
    const row = await invoke<CaseVersionWireDetail | null>(
      "uitest:caseVersionGet",
      caseId,
      version,
    );
    return row === null ? null : toCaseVersionDetail(row);
  }

  /** 回滚到某一版（DR61）：主进程把那一版的六个内容字段经 updateCase 写回，
   *  产生来源为 rollback 的新版本，返回更新后的用例行。expectedUpdatedAt
   *  必给（ISO——回滚覆盖当前内容，先确认看到的就是库里的）：过期时与
   *  caseUpdate 同一映射，转抛 CaseStaleConflictError；版本不在、团队只读行
   *  等其余拒绝原样上抛（文案是中文，调用方直接 toast） */
  static async caseRollback(
    caseId: number,
    version: number,
    expectedUpdatedAt: string,
  ): Promise<UitestCaseRow> {
    try {
      return toCaseRow(
        await invoke<CaseWireRow>(
          "uitest:caseRollback",
          caseId,
          version,
          expectedUpdatedAt,
        ),
      );
    } catch (e) {
      rethrowStaleConflict(e);
    }
  }

  /** 该用例已录的 HAR 文件（按录制时间从新到旧；没录过是空数组） */
  static async harList(caseId: number): Promise<UitestHarFile[]> {
    const files = await invoke<HarWireFile[]>("uitest:harList", caseId);
    return files.map(toHarFile);
  }

  /** 删该用例的 HAR 录制（清欠批 2026-12-28）：fileName 缺省清空该用例全部；
   *  rm force 幂等（文件已不在同样成功） */
  static async harDelete(caseId: number, fileName?: string): Promise<void> {
    return invoke<void>("uitest:harDelete", caseId, fileName);
  }

  /** 失败 run 一键「AI 解释」（uitest AI 判定批 3，AJ18）：出参判别联合
   *  ——业务拒绝 {ok:false, error}（渲染层 toast 直显文案，免 try/catch，
   *  setBaseline 先例）；成功 {ok:true, diagnosis}（诊断文本 = 模型三段式
   *  原文，重复生成覆盖）。失败不落列：重试即重新生成 */
  static async aiDiagnose(
    runId: number,
    caseId: number,
  ): Promise<{ ok: true; diagnosis: string } | { ok: false; error: string }> {
    return invoke("uitest:aiDiagnose", runId, caseId);
  }
}
