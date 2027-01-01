/**
 * UI 测试（uitest）域仓储（v2 三表，spec §3）：用例 CRUD、运行时序
 * （createRun→recordStepResult→finishRun）、运行查询与启动清扫。
 * 三期扩（视觉回归+凭据 vault，spec 2026-11-27 §3.2/§4.1）：凭据
 * CRUD（sealedBlob 经 security 域 sealSecret 信封，repo 只存不解）、
 * updateCase stepsJson 变更清基线目录单点（save_case 与 caseUpdate
 * 两写径共用）、recordStepResult diffImageRelPath 透传。
 * 四期扩（中心用例库，spec 2026-11-28 §2/§3）：updateCase/deleteCase
 * R69 只读强制（centralId 非空行拦截，先于任何写与基线清理——AI
 * save_case/自愈/录制覆盖等绕 UI 写径同拦）+ upsertCentralCache 拉取
 * 缓存行直写（不经 updateCase，否则自拦）+ detachCentral 恢复私有。
 * DR 批1 Task 2（DR59/DR60）：用例三个「最近」字段（lastRunAt/lastRunId/
 * lastRunStatus）只经裸 SQL 写（不刷新 updatedAt）——finishRun 单 run 写、
 * recomputeLastRun 按已收口（非 running）的运行重算；createRun 落
 * datasetIndex/attempt，
 * finishRun 落调用方算好的 failureCategory（启动清扫的遗留运行归 unknown）。
 * DR 批1 Task 4（DR10–DR12/DR59/DR70）：目录一组方法（testFolder 的查/建/
 * 改名/删除——归属、同层重名、深度上限）与本地字段两个方法（folderId /
 * priority 一条裸 SQL 批量写，不刷新 updatedAt）。
 * DR 批1 Task 5（DR26/DR66/DR67）：createCase 多收 folderId / priority 两个
 * 可选键；duplicateCase 复制出私有行（指定的目标目录过 requireFolderInWorkspace
 * ——带目录 id 建用例的两条写径共用的归属校验）。
 * DR 批1 Task 6（DR61/DR62/DR64/DR65）：版本记录在仓储层——写入点是
 * createCase、updateCase、upsertCentralCache（rollbackCase 自 DR 批3 Task 5
 * 起出现，来源类型当时已备）。内容字段变了才产生版本（启停、凭据、团队
 * 挂接、目录、优先级、内容没变的写入都不产生）；产生时用例行 version
 * 自增，版本行存落库后的完整快照；每个用例最多留 CASE_VERSION_KEEP 版。
 * 版本写入失败只记日志，不让保存失败；deleteCase 连带删版本行与 HAR 录制
 * 目录（清欠批 2026-12-28）。
 * DR 批1 Task 7（DR28/DR72）：caseRunStats 取代工程版批 6 的 flakeSummaries
 * ——恒两条原生查询（从 testCase 左连接的每用例近 10 次终态窗口 + 正在
 * 运行的用例），查询次数不随用例数增长；归属在 SQL 里按 userId +
 * workspaceId 过滤。
 * DR 批2 Task 1（DR35/DR36/DR66）：listAllRuns——跨用例的运行查询（运行记录
 * 页的数据源），恒三条原生查询（一页行 / 总数 / 分状态计数，次数不随运行
 * 数增长）；归属经用例行按 userId + workspaceId 过滤；筛选片段与绑定参数
 * 由 runListWhere 一处拼装，计数不受状态格影响（R-1），搜索词里 LIKE 的
 * 通配符一律转义（R-3）。
 * DR 批2 Task 2（DR37）：pruneRuns——清理旧记录（运行记录页「清理旧记录」
 * 对话框的数据面）：候选由带归属两键的一条原生查询选出（本人、本空间、
 * 非 running、早于截止时刻），预览零写入；真删在一个事务里按批删步骤
 * 结果与运行行，事务后对受影响用例重算三个「最近」字段，再删候选与孤儿
 * 目录（单个目录删不掉只记 warn）。文件系统操作全部经 run-artifacts 的
 * RunArtifacts 接口（可注入，测试换成假的），本文件不直接遍历与删目录。
 * DR 批2 终审修复：两处 DELETE 自带归属谓词（事务里先按 userId +
 * workspaceId 选回本人用例，候选实参里混进别人的运行也删不到——重算与删
 * 目录同样只针对真正删掉的）、事务超时放宽到 30 秒、目录读取失败包成
 * 「运行目录读取失败: …」。
 * DR 批3 Task 5（DR61/DR63/DR64）：版本历史读取与回滚——listCaseVersions
 * （先验用例归属、按 version 升序的全列行）、getCaseVersion（归属在 where
 * 里）、rollbackCase（把某一版的六个内容字段经 updateCase 写回，来源
 * rollback——只读强制、乐观锁、落新版都在 updateCase 里）。
 * DR 批4 Task 2（DR48–DR51）：overviewRunsSince / caseHealthRows——概览通道
 * （uitest:overview）的前两条取数：恒一条原生查询（当前周期与上一周期的
 * 运行一次取全，只取分桶要的五列，进行中的不取，归属经用例行按 userId +
 * workspaceId 过滤、起点只绑 Date）与一次 findMany（全部用例的六列、按 id
 * 升序）；整数结果归一 number，健康类怎么算在纯计算模块 overview.ts。
 * DR 批4 Task 4（DR54）：listCredentials 的返回行多一个 usedBy——引用这条
 * 凭据的用例（id 与名称，按用例 id 升序），仍是一次引用查询取全、按
 * credentialId 归并。DR 批4 Task 10：refCount 退役（旧凭据面板是它唯一的读者，随面板删除）。
 * 纯 repo 无 IPC（通道在 T9 注册，automation.repo 先例的分壳位）；
 * prisma 单例直引，测试经 vi.mock commons/prisma-client stub。
 * 截图证据落数据根 uitest/ 子树（R9：不复用 artifact 表）——落盘根经
 * rootDir 参数注入（skill-installer skillsRoot 先例），缺省走
 * commons/paths appDataHome()；返回的相对路径恒正斜杠形状（落库与
 * 预览 IPC 的跨平台稳定口径）。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  FLAKE_WINDOW,
  flakeSummaryOf,
  isEncryptedField,
  type UitestFailureHint,
} from "@tianshu/core";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import {
  appDataHome,
  uitestBaselinesDir,
  uitestRunsDir,
} from "../../../commons/paths";
import { openSecret } from "../../security/secret-field";
import { CREDENTIAL_FIELD } from "./uitest-storage-state";
import { harCaseDir } from "./har-files";
import {
  describeCause,
  type RunListStatus,
  type RunListTriggerType,
} from "./ipc-args";
import type { OverviewCaseRow, OverviewRunRow } from "./overview";
import { nodeRunArtifacts, type RunArtifacts } from "./run-artifacts";

export type TestCaseRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testCase.findFirst>>
>;
export type TestRunRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testRun.findFirst>>
>;
export type TestStepResultRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testStepResult.findFirst>>
>;
/** 目录行（testFolder，DR 批1 v20）：parentId=0 为根；只存在于桌面端，
 *  不随团队同步 */
export type TestFolderRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testFolder.findFirst>>
>;
/** 版本历史表的一行（testCaseVersion，DR 批1 v20；DR61/DR64 完整快照——
 *  六个内容字段 + 来源与时间） */
export type TestCaseVersionRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testCaseVersion.findFirst>>
>;
/** 运行状态值集（testRun.status 列）——与运行记录页筛选的 RunListStatus
 *  （ipc-args 的 RUN_LIST_STATUSES）是同一组值，改引不手抄第二份；渲染层
 *  uitest.api.ts 的同名类型与之同值 */
export type UitestRunStatus = RunListStatus;
/** 用例近窗统计（DR 批1 Task 7，DR28——列表每行「最近 10 次」小格子与
 *  「不稳定」徽标的数据源）：statuses 新到旧、只含跑完的运行、最多
 *  FLAKE_WINDOW 个（core 的常量，现值 10——窗口大小只有这一个来源，与
 *  flakeSummaryOf 的抖动窗口同一个）；lastDurationMs 是最近一次跑完的
 *  运行耗时（没有跑完的运行为 null）；flaky 取 core 的 flakeSummaryOf——
 *  近窗 passed 与 failed 并存才算抖动（全 failed=稳定失败；error 占窗位
 *  但不进分子分母） */
export interface CaseRunStat {
  caseId: number;
  statuses: UitestRunStatus[];
  lastDurationMs: number | null;
  flaky: boolean;
}
/** 跨用例运行查询的筛选（DR 批2 Task 1，DR36）：可选键给了才进 WHERE；分页
 *  两个键必给（offset 从 0 起、limit 是页大小） */
export interface RunListFilter {
  caseId?: number;
  status?: RunListStatus;
  triggerType?: RunListTriggerType;
  failureCategory?: UitestFailureHint;
  /** 开始时间下界（含） */
  from?: Date;
  /** 开始时间上界（不含） */
  to?: Date;
  /** 用例名的字面包含，不分大小写 */
  search?: string;
  offset: number;
  limit: number;
}
/** 运行列表的一行（R-2）：不带 stepsSnapshotJson 与 sessionId（整份步骤快照
 *  在列表里没有消费方，详情走 getRunWithSteps），带用例名与目录 */
export type RunListRow = Omit<TestRunRow, "sessionId" | "stepsSnapshotJson"> & {
  caseName: string;
  folderId: number | null;
};
/** 当前筛选下各状态的运行条数（R-1：按「除状态之外的同一组筛选」算） */
export interface RunListCounts {
  passed: number;
  failed: number;
  error: number;
  running: number;
}
export interface RunListPage {
  rows: RunListRow[];
  total: number;
  counts: RunListCounts;
}
/** 清理旧记录的可注入依赖（DR 批2 Task 2，DR37）：目录助手与运行目录缺省走
 *  真实现与数据根，测试换成假的；now 缺省取当前时间（截止时刻由它往前推） */
export interface RunPruneDeps {
  /** 缺省 nodeRunArtifacts */
  artifacts?: RunArtifacts;
  /** 缺省 uitestRunsDir() */
  runsDir?: string;
  /** 缺省 new Date() */
  now?: Date;
}
/** 清理旧记录的结果（通道 uitest:runPrune 的出参） */
export interface RunPruneResult {
  /** 删掉（预览时：将删掉）的运行记录条数 */
  count: number;
  /** 对应目录与孤儿目录的字节数 */
  bytes: number;
}
/** 目录深度上限（DR10）：根下的目录是第 1 层，最多 4 层 */
export const FOLDER_MAX_DEPTH = 4;
/** 目录名长度上限（DR11），按字符串的 length 计 */
export const FOLDER_NAME_MAX_LENGTH = 50;
/** 中心用例载荷（四期 T4 casePull/caseSync 下行全量六字段；凭据引用不在此
 *  列）。configJson（EN1 工程版批 1）：旧 server 载荷缺席——upsert 侧
 *  归一 null（全缺省，Task 0 兼容定案「字段缺席容 null」） */
export interface CentralCacheInput {
  centralId: string;
  name: string;
  baseUrl: string;
  description?: string | null;
  stepsJson: string;
  tagsJson?: string | null;
  configJson?: string | null;
}

/** 版本来源（DR61）：这次内容变化是谁写的——human（UI 新建 / 编辑 / 复制，
 *  缺省）、ai（save_case 新建与非自愈更新）、heal（save_case 自愈）、team
 *  （拉取与同步）、rollback（详情页回滚——写入点 rollbackCase，DR 批3） */
export type CaseVersionSource = "human" | "ai" | "heal" | "team" | "rollback";
/** 每个用例最多留的版本数（DR65）：超出时删最旧的。30 是 2026-12-28 用户
 *  裁定（原 100——版本行是整份内容快照，留太久没有回看价值；存量超出的
 *  不必迁移，下一次写入时按新值自然收敛） */
export const CASE_VERSION_KEEP = 30;

/** 产生版本的内容字段（DR62）：这六个变了才记一版——启停、凭据、团队挂接、
 *  目录、优先级不在其列，内容没变的写入也不算 */
const CASE_CONTENT_FIELDS = [
  "name",
  "baseUrl",
  "description",
  "stepsJson",
  "configJson",
  "tagsJson",
] as const;
type CaseContentField = (typeof CASE_CONTENT_FIELDS)[number];
/** 版本快照的数据源（TestCaseRow 的子集）：upsertCentralCache 建行分支手里
 *  只有新行 id 与六字段载荷，拼一个同形对象即可，不必回查 */
type CaseVersionRow = Pick<
  TestCaseRow,
  "id" | "userId" | "version" | CaseContentField
>;
/** testCase.update 的 data 入参（内容写径的透传形状——writeCaseContent） */
type TestCaseWriteData = Parameters<typeof prisma.testCase.update>[0]["data"];
/** testCaseVersion.create 的 data 入参（版本快照的落库形状——versionSnapshot） */
type CaseVersionSnapshot = Parameters<
  typeof prisma.testCaseVersion.create
>[0]["data"];

/** 目录写入错误转译：testFolder 的唯一索引只有「同层不重名」一条
 *  ((userId, workspaceId, parentId, name))，P2002 必是同层重名——并发
 *  双建/双改名窗口里预查拦不住的后写一方靠它兜底；其余错误原样上抛 */
function folderWriteError(cause: unknown): unknown {
  return (cause as { code?: string } | null)?.code === "P2002"
    ? new Error("同一目录下已有同名目录", { cause })
    : cause;
}

/** 子目录上移撞名的可读文案（删目录，DR11「重名报错、不自动改名」）：
 *  names 是撞名的子目录名（预检命中时拿得到），兜底路径拿不到名字——
 *  两种形态后半句相同 */
function folderMoveClashError(names: readonly string[], cause?: unknown) {
  const quoted = names.map((name) => `「${name}」`).join("");
  return new Error(`子目录${quoted}上移后与上级目录下的目录重名，请先重命名`, {
    cause,
  });
}

/** 近窗查询（caseRunStats 的第一条语句，DR28/DR72）：从 testCase 出发左连接
 *  跑完的运行——规格是「每个用例」近 FLAKE_WINDOW 次的状态，没有运行的
 *  用例也要占一行（LEFT JOIN 未命中时 status 为 null，折叠成零值行）；反
 *  过来从 testRun 出发再按用例过滤，只会产出有运行的用例。窗按运行 id 倒序
 *  编号（自增 id 即时间序），每用例取前 FLAKE_WINDOW 行，
 *  输出同用例内新到旧。归属按 userId + workspaceId 过滤，值全走绑定参数。
 *  窗口大小只有一个来源——core 的 FLAKE_WINDOW（与 flakeSummaryOf 的抖动
 *  窗口是同一个常量，SQL 里不另写数字）；它是编译期常量，插进 SQL 文本
 *  不算把运行时的值拼进语句（参数化约束针对的是数据） */
const RUN_WINDOW_SQL =
  "WITH ranked AS (" +
  "SELECT c.id AS caseId, r.status AS status, r.durationMs AS durationMs, " +
  "ROW_NUMBER() OVER (PARTITION BY c.id ORDER BY r.id DESC) AS rn " +
  "FROM testCase c " +
  "LEFT JOIN testRun r ON r.caseId = c.id AND r.status <> 'running' " +
  "WHERE c.userId = ? AND c.workspaceId = ?" +
  `) SELECT caseId, status, durationMs FROM ranked WHERE rn <= ${FLAKE_WINDOW} ORDER BY caseId ASC, rn ASC`;

/** 运行中的用例（caseRunStats 的第二条语句）：testRun 无 userId 列，归属
 *  经用例行；DISTINCT——同一用例可能有多条运行中的运行（定时批与手动
 *  重放并发），只报一次 */
const RUNNING_CASES_SQL =
  "SELECT DISTINCT r.caseId FROM testRun r JOIN testCase c ON c.id = r.caseId " +
  "WHERE c.userId = ? AND c.workspaceId = ? AND r.status = 'running'";

/** 近窗查询的原始行：整数列放宽到 bigint——$queryRawUnsafe 对没有声明类型
 *  的整数结果回 bigint（COUNT(*)、PRAGMA 列之类），出参前统一归一 number */
interface RunWindowRow {
  caseId: number | bigint;
  status: UitestRunStatus | null;
  durationMs: number | bigint | null;
}

/** 近窗行按用例分组，保持查询顺序（caseId 升序、同用例内新到旧）。
 *  caseId 先归一 number 再当键——bigint 与 number 的同名键在 Map 里是两个 */
function groupRunWindow(
  rows: readonly RunWindowRow[],
): Map<number, RunWindowRow[]> {
  const byCase = new Map<number, RunWindowRow[]>();
  for (const row of rows) {
    const caseId = Number(row.caseId);
    byCase.set(caseId, [...(byCase.get(caseId) ?? []), row]);
  }
  return byCase;
}

/** 一个用例的近窗 → 统计（见 caseRunStats）：只收跑完的运行；首条即最近
 *  一次，它的耗时就是 lastDurationMs；零 run 用例两样都是空值。整数结果
 *  一律归一 number（渲染层按 number 比对） */
function runStatOf(
  caseId: number,
  recentRows: readonly RunWindowRow[],
): CaseRunStat {
  const finished = recentRows.filter(
    (row): row is RunWindowRow & { status: UitestRunStatus } =>
      row.status !== null,
  );
  const latest = finished[0];
  const statuses = finished.map((row) => row.status);
  return {
    caseId,
    statuses,
    lastDurationMs:
      latest === undefined || latest.durationMs === null
        ? null
        : Number(latest.durationMs),
    flaky: flakeSummaryOf(statuses).flaky,
  };
}

/** 三条运行列表查询共用的 FROM 与归属子句（DR66）：testRun 没有 userId 列，
 *  归属经用例行按 userId + workspaceId 过滤——他人与他空间的运行不出现；
 *  两个键恒是每条语句的前两个绑定参数 */
const RUN_LIST_FROM =
  "FROM testRun r JOIN testCase c ON c.id = r.caseId WHERE c.userId = ? AND c.workspaceId = ?";

/** 概览活动面（DR 批4 Task 2，DR48–DR50）：当前周期与上一周期一次取全——
 *  调用方传上一周期的起点；只取分桶要的五列，进行中的运行不取；归属经
 *  用例行（RUN_LIST_FROM 同款），起点只绑 Date 对象（见本节头注） */
const OVERVIEW_RUNS_SQL =
  "SELECT r.caseId AS caseId, r.status AS status, r.triggerType AS triggerType, " +
  "r.startedAt AS startedAt, r.failureCategory AS failureCategory " +
  `${RUN_LIST_FROM} AND r.status <> 'running' AND r.startedAt >= ? ORDER BY r.id`;

/** 概览活动面的原始行：caseId 放宽到 bigint（RunWindowRow 同款——没有声明
 *  类型的整数结果回 bigint），出参前归一 number；其余四列即出参的形状 */
interface OverviewRunRawRow extends Omit<OverviewRunRow, "caseId"> {
  caseId: number | bigint;
}

/** 用例名的字面包含（R-3）：LIKE 的通配符与转义符一律转义（SQLite 的
 *  ESCAPE '\'）——搜 % 不会把所有运行都列出来 */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** 一组 WHERE 片段与它对应的绑定参数（片段按出现顺序、参数一一对应） */
interface RunListWhere {
  sql: string;
  params: unknown[];
}

/** 三条查询共用的过滤片段（DR36）：键按固定顺序出现，没给的键不落片段也
 *  不落参数。日期只绑 Date 对象（Prisma 序列化成与列相同的存储格式——绑
 *  字符串会在同一天的边界上比错）；search 去首尾空格后为空视为没给 */
function runListWhere(filter: RunListFilter): RunListWhere {
  const parts: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    parts.push(sql);
    params.push(value);
  };
  if (filter.caseId !== undefined) add("AND r.caseId = ?", filter.caseId);
  if (filter.status !== undefined) add("AND r.status = ?", filter.status);
  if (filter.triggerType !== undefined)
    add("AND r.triggerType = ?", filter.triggerType);
  if (filter.failureCategory !== undefined)
    add("AND r.failureCategory = ?", filter.failureCategory);
  if (filter.from !== undefined) add("AND r.startedAt >= ?", filter.from);
  if (filter.to !== undefined) add("AND r.startedAt < ?", filter.to);
  const search = filter.search?.trim();
  if (search) add("AND c.name LIKE ? ESCAPE '\\'", `%${escapeLike(search)}%`);
  return { sql: parts.join(" "), params };
}

/** 分状态计数的原始行（GROUP BY r.status）：整数结果回 bigint，出参前归一 */
interface RunStatusCountRow {
  status: string;
  n: number | bigint;
}

/** 运行列表的一页行（listAllRuns 的第一条语句，DR35/R-2）：自增 id 即时间序，
 *  最新在前；不取 stepsSnapshotJson 与 sessionId，带用例名与目录；LIMIT /
 *  OFFSET 走绑定参数 */
async function queryRunListRows(
  userId: number,
  workspaceId: number,
  filter: RunListFilter,
  where: RunListWhere,
): Promise<RunListRow[]> {
  return prisma.$queryRawUnsafe<RunListRow[]>(
    "SELECT r.id, r.caseId, r.triggerType, r.status, r.passedSteps, r.failedSteps, r.totalSteps, r.durationMs, r.error, r.startedAt, r.finishedAt, r.failureCategory, r.datasetIndex, r.attempt, c.name AS caseName, c.folderId AS folderId " +
      `${RUN_LIST_FROM} ${where.sql} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    userId,
    workspaceId,
    ...where.params,
    filter.limit,
    filter.offset,
  );
}

/** 符合筛选的运行总数（listAllRuns 的第二条语句）：COUNT(*) 恒回一行，
 *  整数结果归一 number */
async function queryRunListTotal(
  userId: number,
  workspaceId: number,
  where: RunListWhere,
): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ total: number | bigint }>>(
    `SELECT COUNT(*) AS total ${RUN_LIST_FROM} ${where.sql}`,
    userId,
    workspaceId,
    ...where.params,
  );
  return Number(rows[0]?.total ?? 0);
}

/** 分状态计数（listAllRuns 的第三条语句，R-1）：一条都没有的状态补 0，
 *  整数结果归一 number；出参恒带四个状态键——库里的 status 不在值集内的
 *  行不占键 */
async function queryRunListCounts(
  userId: number,
  workspaceId: number,
  countWhere: RunListWhere,
): Promise<RunListCounts> {
  const grouped = await prisma.$queryRawUnsafe<RunStatusCountRow[]>(
    `SELECT r.status AS status, COUNT(*) AS n ${RUN_LIST_FROM} ${countWhere.sql} GROUP BY r.status`,
    userId,
    workspaceId,
    ...countWhere.params,
  );
  const nOf = (status: RunListStatus) =>
    Number(grouped.find((row) => row.status === status)?.n ?? 0);
  return {
    passed: nOf("passed"),
    failed: nOf("failed"),
    error: nOf("error"),
    running: nOf("running"),
  };
}

// —— 清理旧记录（DR 批2 Task 2，DR37；裁定 R-6 至 R-8）——————————————————
// 候选由一条带归属两键的原生查询选出，预览零写入；真删按「事务里删行 →
// 重算最近结果 → 删目录」的顺序。文件系统操作只经 RunArtifacts。

/** 清理路径上 IN 列表一批的个数上限：判孤儿的 findMany、事务里的两个
 *  deleteMany 与重算最近结果的调用都按它分批（SQLite 绑定参数上限的安全
 *  范围内——批 1 的 CASE_IDS_MAX 同一口径） */
const PRUNE_CHUNK_SIZE = 500;

/** 按 500 个一批切（IN 列表的绑定参数上限，批 1 的 CASE_IDS_MAX 同一口径） */
function chunked<T>(items: readonly T[], size = PRUNE_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** 清理候选（DR37/R-6）：本人、本工作空间、已收口（非 running——运行中的
 *  不删）、结束或开始时间早于截止时刻的运行。归属经用例行按 userId +
 *  workspaceId 过滤（testRun 无 userId 列，RUN_LIST_FROM 同款）——别人的
 *  运行不进候选，也就不会被删；'running' 是 SQL 里的固定字面量（状态值集
 *  不入参），截止时刻只绑 Date 对象（Prisma 序列化成与列相同的存储格式） */
const PRUNE_CANDIDATES_SQL =
  "SELECT r.id AS id, r.caseId AS caseId FROM testRun r " +
  "JOIN testCase c ON c.id = r.caseId " +
  "WHERE c.userId = ? AND c.workspaceId = ? AND r.status <> 'running' " +
  "AND COALESCE(r.finishedAt, r.startedAt) < ? ORDER BY r.id";

/** 候选查询的原始行：整数列放宽到 bigint，出参前归一 number */
interface PruneCandidateRow {
  id: number | bigint;
  caseId: number | bigint;
}

/** 候选（归一后的行）：id 用来删行与定位目录，caseId 用来重算最近结果 */
interface PruneCandidate {
  id: number;
  caseId: number;
}

/** 截止时刻：now 往前推 beforeDays 天（滚动窗口，一天按固定毫秒数） */
function pruneCutoff(now: Date, beforeDays: number): Date {
  return new Date(now.getTime() - beforeDays * 86_400_000);
}

/** 候选查询（PRUNE_CANDIDATES_SQL）：三个绑定参数恒是 userId、workspaceId、
 *  截止时刻；整数结果归一 number——bigint 的 id 与 number 的同名值不相等，
 *  留成 bigint 会让后面的 IN 列表与 Set 判定对不上 */
async function queryPruneCandidates(
  userId: number,
  workspaceId: number,
  cutoff: Date,
): Promise<PruneCandidate[]> {
  const rows = await prisma.$queryRawUnsafe<PruneCandidateRow[]>(
    PRUNE_CANDIDATES_SQL,
    userId,
    workspaceId,
    cutoff,
  );
  return rows.map((row) => ({
    id: Number(row.id),
    caseId: Number(row.caseId),
  }));
}

/** runsDir 下有目录、库里却没有对应运行行的 id（孤儿目录——DR37 顺带清）。
 *  目录是全机一份（不分用户与工作空间），所以这里不带归属过滤：只要有
 *  运行行——别人的也好、运行中的也好——就不是孤儿 */
async function findOrphanDirIds(
  artifacts: RunArtifacts,
  runsDir: string,
): Promise<number[]> {
  const orphans: number[] = [];
  const dirIds = readRunDirs(() => artifacts.listRunDirIds(runsDir));
  for (const batch of chunked(dirIds)) {
    const alive = await prisma.testRun.findMany({
      where: { id: { in: batch } },
      select: { id: true },
    });
    const aliveIds = new Set(alive.map((row) => row.id));
    orphans.push(...batch.filter((id) => !aliveIds.has(id)));
  }
  return orphans;
}

/** 读运行目录（列举 / 算字节）失败时包一层可读文案再抛（终审修复 F-M7）：
 *  ENOENT 已在 run-artifacts 归空，到这里的都是「目录读不了」——裸抛出去
 *  渲染层 toast 的是 EACCES: permission denied, scandir 'C:\…'；只包目录
 *  读取这一段，候选查询与删行的错误原样上抛（uitest-ipc「截图读取失败:
 *  …」同款先例） */
function readRunDirs<T>(read: () => T): T {
  try {
    return read();
  } catch (cause) {
    throw new Error(`运行目录读取失败: ${describeCause(cause)}`, { cause });
  }
}

/** 一条运行的产物目录路径：runsDir/<runId>（目录名即运行 id） */
function runDirOf(runsDir: string, runId: number): string {
  return path.join(runsDir, String(runId));
}

/** 一组运行目录的字节数之和：没有目录的（dirBytes 回 0）自然计 0 */
function sumDirBytes(
  artifacts: RunArtifacts,
  runsDir: string,
  ids: readonly number[],
): number {
  return ids.reduce(
    (sum, id) => sum + artifacts.dirBytes(runDirOf(runsDir, id)),
    0,
  );
}

/** 交互式事务的超时（终审修复 F-M4）：Prisma 缺省 5 秒——SQLite 删行在冷
 *  缓存 / 杀毒介入时可能越线，重用户第一次大清理会被锁在门外、同一范围再点
 *  还是超时。失败是安全的：整体回滚、目录未动 */
const PRUNE_TX_TIMEOUT_MS = 30_000;

/** 事务客户端在本路径用到的三个模型（归属选回 + 两处删行）：交互式事务
 *  回传的 tx 满足它；单测里 tx 即 prisma 桩本体 */
type PruneTx = Pick<typeof prisma, "testCase" | "testRun" | "testStepResult">;

/** 本批候选涉及的用例里归本次调用方的那些（id）：按 userId + workspaceId
 *  选回——他人的与他空间的不在（RUN_LIST_FROM 同一对键） */
async function ownedCaseIds(
  tx: PruneTx,
  userId: number,
  workspaceId: number,
  batch: readonly PruneCandidate[],
): Promise<number[]> {
  const caseIds = [...new Set(batch.map((row) => row.caseId))];
  const rows = await tx.testCase.findMany({
    where: { userId, workspaceId, id: { in: caseIds } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** 删一批候选，归属谓词在 DELETE 自身（终审修复 F-M2）：两处 deleteMany 的
 *  where 只放行「所属用例是本次调用方的」运行——先在同一事务里选回本人用例
 *  （ownedCaseIds；testRun / testStepResult 与 testCase 之间没有关系，Prisma
 *  的关系过滤用不上），再只删 caseId 在选回结果里的候选，候选实参里即便混进
 *  别人的运行也删不到。每批先删步骤结果再删运行行（deleteCase 同序）；一批
 *  里没有本人的运行就跳过（in 空数组本也无害，省一次往返——deleteCase 同
 *  口径）。回这一批真正删了行的候选，重算最近结果与删目录只用它们 */
async function deleteOwnedBatch(
  tx: PruneTx,
  userId: number,
  workspaceId: number,
  batch: readonly PruneCandidate[],
): Promise<PruneCandidate[]> {
  const owned = new Set(await ownedCaseIds(tx, userId, workspaceId, batch));
  const mine = batch.filter((row) => owned.has(row.caseId));
  if (mine.length === 0) return [];
  const runIds = mine.map((row) => row.id);
  await tx.testStepResult.deleteMany({ where: { runId: { in: runIds } } });
  await tx.testRun.deleteMany({
    where: { id: { in: runIds }, caseId: { in: [...owned] } },
  });
  return mine;
}

/** 一个事务里按批删候选（每批见 deleteOwnedBatch）；回真正删了行的候选
 *  （跨批合并）。超时见 PRUNE_TX_TIMEOUT_MS */
async function deleteCandidateRows(
  userId: number,
  workspaceId: number,
  candidates: readonly PruneCandidate[],
): Promise<PruneCandidate[]> {
  const deleted: PruneCandidate[] = [];
  await prisma.$transaction(
    async (tx) => {
      for (const batch of chunked(candidates)) {
        deleted.push(
          ...(await deleteOwnedBatch(tx, userId, workspaceId, batch)),
        );
      }
    },
    { timeout: PRUNE_TX_TIMEOUT_MS },
  );
  return deleted;
}

/** 逐个删盘上确有的运行目录（调用方给的是清单里该删的那些）。单个删不掉
 *  只记 warn、继续下一个（R-8）：行已删，目录留着成孤儿，下次清理顺带
 *  回收；向上抛只会造成「清理失败」假象（deleteCase 清基线失败同口径）。
 *  本函数不列举目录——列举在动库之前做（applyPrune），行删掉之后只剩
 *  removeDir 这一个可能失败的点，而它的失败不致命 */
function removeRunDirs(
  artifacts: RunArtifacts,
  runsDir: string,
  dirIds: readonly number[],
): void {
  for (const id of dirIds) {
    try {
      artifacts.removeDir(runDirOf(runsDir, id));
    } catch (cause) {
      Log.warn("运行目录删除失败（忽略）", {
        runId: id,
        cause: describeCause(cause),
      });
    }
  }
}

/** 引用一条凭据的用例（DR54）：listCredentials 返回行 usedBy 的元素——凭据页
 *  「被这些用例使用」列的数据。与渲染层 uitest.api.ts 的 UitestCredentialUse
 *  同形，两边各自声明（渲染层不从主进程 import 类型） */
interface UitestCredentialUse {
  caseId: number;
  name: string;
}

export default class UitestRepo {
  /** 用例列表：按用户+工作空间过滤，最近编辑在前 */
  static async listCases(
    userId: number,
    workspaceId: number,
  ): Promise<TestCaseRow[]> {
    return prisma.testCase.findMany({
      where: { userId, workspaceId },
      orderBy: { updatedAt: "desc" },
    });
  }

  /** 建用例：可选字段缺省归一 null（enabled/storageState 等走列默认）。
   *  credentialId 三期（R33 写侧单轨 vault）：save_case 铸凭据后落引用，
   *  并显式落 storageStateRelPath null（终审 I1：铸凭据落位即清残留，
   *  行级恒 null——credentialId 与 relPath 不双非空）；读侧 credentialId
   *  ?? relPath 回落。storageStateRelPath 的类型放宽到 string | null（DR
   *  批1 Task 5 评审修复轮 1）：会传非空值的只有 duplicateCase，值照抄自
   *  源行——vault 之前的老用例只带文件路径，不照抄副本就静默丢失登录态；
   *  这不是新的写入面，uitest:caseCreate 通道不透传该键。folderId /
   *  priority（DR 批1 Task 5，DR67）：可选键，给了才落——判的是给没给而不是
   *  真值（priority=0 是 P0）；目录归属不在这里查，由带目录的写径自己先过
   *  requireFolderInWorkspace（uitest:caseCreate 通道与 duplicateCase）。
   *  版本（DR 批1 Task 6，DR61）：建行即第 1 版，来源取 opts.versionSource
   *  （缺省 human；save_case 新建传 ai——duplicateCase 走缺省） */
  static async createCase(
    input: {
      userId: number;
      workspaceId: number;
      name: string;
      description?: string;
      baseUrl?: string;
      stepsJson: string;
      configJson?: string;
      tagsJson?: string;
      credentialId?: number;
      storageStateRelPath?: string | null;
      folderId?: number;
      priority?: number;
    },
    opts: { versionSource?: CaseVersionSource } = {},
  ): Promise<TestCaseRow> {
    const row = await prisma.testCase.create({
      data: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        name: input.name,
        description: input.description ?? null,
        baseUrl: input.baseUrl ?? null,
        stepsJson: input.stepsJson,
        configJson: input.configJson ?? null,
        tagsJson: input.tagsJson ?? null,
        ...(input.credentialId !== undefined
          ? { credentialId: input.credentialId }
          : {}),
        ...(input.storageStateRelPath !== undefined
          ? { storageStateRelPath: input.storageStateRelPath }
          : {}),
        ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
      },
    });
    await UitestRepo.recordVersion(row, opts.versionSource ?? "human");
    return row;
  }

  /** 改用例：归属校验后 patch 原样转发（未给出的键 Prisma 不更新）。
   *  R69 只读强制（四期）：centralId 非空行（已发布/已拉取）直接拒绝
   *  「已发布用例请在团队区编辑」——先于任何写与基线清理（AI save_case
   *  更新/自愈/录制覆盖等绕 UI 写径全经此径被拦，UI 入口移除只是表象）。
   *  清基线单点（三期 R29）：stepsJson 值变更时先清该用例基线目录再落
   *  库——save_case（uitest-tools）与 uitest:caseUpdate（uitest-ipc）两
   *  写径共用本方法，步骤结构变则 stepIndex 对位失义，不清则视觉比对
   *  幻影失败；未变更/未提供不清（改名等编辑不触发重捕获）。
   *  configJson（EN1 工程版批 1）透传同规则：基线绑定步骤结构，
   *  vars 类配置变更不清基线（null=清配置回全缺省，credentialId 解绑
   *  同款键语义）。
   *  credentialId（三期→编辑器一批 R9）：save_case 更新模式新铸凭据后回
   *  写引用；编辑器第一批起 IPC caseUpdate 白名单含此键（详情页凭据下
   *  拉绑定/解绑），R9 值校验防悬空——须为本人 credentialRecord 行，
   *  null=解绑不校验；凭据引用变更只经本面 + save_case。
   *  expectedUpdatedAt（R8 乐观锁，编辑器一批）：仅人工编辑写径携带
   *  （AI save_case 不传——最后写入胜）；提供时归属查询附 updatedAt 等
   *  值条件，未命中先无锁复查存在性——存在抛 UITEST_CASE_STALE、不存
   *  在仍报 not found（同口径不泄露存在性）。
   *  storageStateRelPath（终审 I1）：仅 save_case 新铸凭据时落 null 清
   *  legacy 残留（清空=迁移完成，R85 拒发引导可达；patch 类型只放行
   *  null——写侧不可能经此径写入非空 relPath；IPC caseUpdate 白名单
   *  同样不含此键）。
   *  版本（DR 批1 Task 6，DR61/DR62）：patch 里的内容字段真变了才让 version
   *  自增并落一版，来源取 opts.versionSource（缺省 human；save_case 传
   *  ai / heal）——启停、凭据引用、登录态文件路径、内容没变的写入不产生
   *  版本。归属查询因此多取五个内容字段（旧值比对），落库与记版见
   *  writeCaseContent。
   *  可空内容字段（baseUrl / description / tagsJson / configJson）的 null
   *  是「清空」——UI 写径（uitest:caseUpdate）只收字符串与 configJson 的
   *  null；其余三个的 null 只有 rollbackCase 会写（DR 批3 Task 5：把版本行
   *  逐字写回，版本里存的 null 就是 null） */
  static async updateCase(
    id: number,
    userId: number,
    patch: {
      name?: string;
      description?: string | null;
      baseUrl?: string | null;
      stepsJson?: string;
      configJson?: string | null;
      tagsJson?: string | null;
      enabled?: boolean;
      credentialId?: number | null;
      storageStateRelPath?: null;
    },
    opts: {
      expectedUpdatedAt?: string;
      versionSource?: CaseVersionSource;
    } = {},
  ): Promise<TestCaseRow> {
    const owned = await prisma.testCase.findFirst({
      where: {
        id,
        userId,
        ...(opts.expectedUpdatedAt !== undefined
          ? { updatedAt: new Date(opts.expectedUpdatedAt) }
          : {}),
      },
      select: {
        id: true,
        stepsJson: true,
        centralId: true,
        name: true,
        baseUrl: true,
        description: true,
        tagsJson: true,
        configJson: true,
      },
    });
    if (!owned) {
      // 乐观锁未命中与不存在区分：先无锁复查存在性（同口径不泄露）
      if (opts.expectedUpdatedAt !== undefined) {
        const exists = await prisma.testCase.findFirst({
          where: { id, userId },
          select: { id: true },
        });
        if (exists) {
          throw new Error(
            "UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试",
          );
        }
      }
      throw new Error(`uitest case ${id} not found`);
    }
    if (owned.centralId) {
      throw new Error("已发布用例请在团队区编辑");
    }
    if (patch.credentialId !== undefined && patch.credentialId !== null) {
      const cred = await prisma.credentialRecord.findFirst({
        where: { id: patch.credentialId, userId },
        select: { id: true },
      });
      if (!cred) throw new Error("凭据不存在或无权访问");
    }
    // 清基线仅看 stepsJson（基线绑定步骤结构，vars 类配置变更不清——EN1）
    if (patch.stepsJson !== undefined && owned.stepsJson !== patch.stepsJson) {
      await UitestRepo.clearBaselines(id);
    }
    return UitestRepo.writeCaseContent(
      id,
      patch,
      UitestRepo.contentChanged(owned, patch),
      opts.versionSource ?? "human",
    );
  }

  /** 可空内容字段的「空即 null」归一（DR 批 3 终审修复波 F-08）：baseUrl /
   *  description / configJson 的空串、tagsJson 的 "[]"（空标签集）与 null
   *  同义——createCase 不给的键落 null，渲染层保存却恒发 ""（回滚把 null 写回
   *  库里后同样如此），不归一则新建的空壳用例点一次「保存」就多出一版。
   *  只在比较时归一：patch 仍原样落库（库里存 ""），不做写入库时的归一 */
  private static readonly EMPTY_AS_NULL: Partial<
    Record<CaseContentField, (value: string) => boolean>
  > = {
    baseUrl: (value) => value === "",
    description: (value) => value === "",
    configJson: (value) => value === "",
    tagsJson: (value) => value === "[]",
  };

  /** 内容字段变没变（DR62）：只看 patch 里给出的内容字段（undefined=不动该
   *  列，不参与比较），两边都归一 null 再比（可空的四个字段再按
   *  EMPTY_AS_NULL 把空值也归成 null——F-08）——configJson 显式传 null 是清
   *  配置、算变化；没配过配置的行再传 null 不算 */
  private static contentChanged(
    before: Pick<TestCaseRow, CaseContentField>,
    patch: Partial<Record<CaseContentField, string | null | undefined>>,
  ): boolean {
    return CASE_CONTENT_FIELDS.some((field) => {
      const next = patch[field];
      return (
        next !== undefined &&
        UitestRepo.normalizeContent(field, next) !==
          UitestRepo.normalizeContent(field, before[field])
      );
    });
  }

  /** 比较用的归一值：null 与「空值写法」（按字段）都算 null */
  private static normalizeContent(
    field: CaseContentField,
    value: string | null,
  ): string | null {
    if (value === null) return null;
    return UitestRepo.EMPTY_AS_NULL[field]?.(value) === true ? null : value;
  }

  /** 内容写径的落库与记版（updateCase 与 upsertCentralCache 刷新径共用）：
   *  patch 原样转发，内容变了才带 version 自增——没变就是一次普通更新，不
   *  产生版本（DR62）；变了才把落库后的整行交给 recordVersion（版本行的
   *  version 取加一后的值，快照是库里现在的内容） */
  private static async writeCaseContent(
    id: number,
    data: TestCaseWriteData,
    changed: boolean,
    source: CaseVersionSource,
  ): Promise<TestCaseRow> {
    const next = await prisma.testCase.update({
      where: { id },
      data: { ...data, ...(changed ? { version: { increment: 1 } } : {}) },
    });
    if (changed) await UitestRepo.recordVersion(next, source);
    return next;
  }

  /** 落一版（DR61 的写入点都走这里；调用方已判定内容变了）：先写版本行
   *  （DR64 完整快照），再按 CASE_VERSION_KEEP 裁掉最旧的（DR65）。任一步
   *  失败只记 warn、不让保存失败——用例行此时已落库，向上抛只会造成「保存
   *  失败」假象（deleteCase 清基线失败同口径）；warn 文案带步骤标签，写
   *  版本行失败与裁剪失败分得清（DR 批1 终审修复） */
  private static async recordVersion(
    row: CaseVersionRow,
    source: CaseVersionSource,
  ): Promise<void> {
    const { id: caseId, version } = row;
    // 两步共用一个 catch（行为不变：写行失败就不裁剪），靠标签区分是哪一步
    let step = "版本行写入";
    try {
      await prisma.testCaseVersion.create({
        data: UitestRepo.versionSnapshot(row, source),
      });
      step = "旧版本裁剪";
      await UitestRepo.pruneVersions(caseId, version);
    } catch (cause) {
      Log.warn(
        `uitest 用例 ${caseId} 第 ${version} 版${step}失败（用例已保存，不影响保存结果）: ` +
          `${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  /** 版本行（DR64：完整快照，不存增量）——六个内容字段取自落库后的用例行 */
  private static versionSnapshot(
    row: CaseVersionRow,
    source: CaseVersionSource,
  ): CaseVersionSnapshot {
    return {
      userId: row.userId,
      caseId: row.id,
      version: row.version,
      source,
      name: row.name,
      baseUrl: row.baseUrl,
      description: row.description,
      tagsJson: row.tagsJson,
      stepsJson: row.stepsJson,
      configJson: row.configJson,
    };
  }

  /** 每个用例最多留 CASE_VERSION_KEEP 版（DR65）：第 N 版落下后只剩
   *  (N − KEEP, N]，即删掉 version ≤ N − KEEP 的；没超就不发语句 */
  private static async pruneVersions(
    caseId: number,
    version: number,
  ): Promise<void> {
    if (version <= CASE_VERSION_KEEP) return;
    await prisma.testCaseVersion.deleteMany({
      where: { caseId, version: { lte: version - CASE_VERSION_KEEP } },
    });
  }

  /** 这个用例的全部版本行（DR 批3 Task 5，DR64 完整快照——全列，含
   *  stepsJson），按 version 升序（最旧在前：通道算「相对上一版」的变化
   *  摘要要这个次序，出参再倒成最新在前）。先验用例归属：不是本人的用例
   *  回 null、不查版本表（版本行是别人的数据）；本人的用例正常至少有第 1
   *  版（v20 回填 + createCase 落版），空数组只在版本写入失败（只记 warn，
   *  见 recordVersion）之后出现 */
  static async listCaseVersions(
    caseId: number,
    userId: number,
  ): Promise<TestCaseVersionRow[] | null> {
    if ((await UitestRepo.getCaseOwnership(caseId, userId)) === null) {
      return null;
    }
    return prisma.testCaseVersion.findMany({
      where: { caseId, userId },
      orderBy: { version: "asc" },
    });
  }

  /** 某一版的版本行（全列）；归属在 where 里（userId 是版本行的列，建版本
   *  行时取自用例行）——不是本人的与版本不存在同回 null，不泄露存在性 */
  static async getCaseVersion(
    caseId: number,
    version: number,
    userId: number,
  ): Promise<TestCaseVersionRow | null> {
    return prisma.testCaseVersion.findFirst({
      where: { caseId, version, userId },
    });
  }

  /** 回滚（DR 批3 Task 5，DR61）：把某一版的六个内容字段经 updateCase 写回
   *  （versionSource: "rollback"）——于是带乐观锁、团队只读行被拒（R69）、
   *  产生一个来源为 rollback 的新版本，这些都沿用 updateCase 的口径（回滚
   *  到的内容与当前完全相同时照 DR62 不产生新版本）。可空列照版本行逐字
   *  写回——版本里存的 null 写回 null。次序：先验用例归属（不是本人的抛
   *  「用例不存在或无权访问」，不查版本表——先报版本不在会让版本号成为别人
   *  用例的存在性探针），再取版本行（不在抛「版本不存在或已被清理」——每个
   *  用例只留 CASE_VERSION_KEEP 版），再转调；updateCase 自己的归属查询与
   *  只读判定照走（带 expectedUpdatedAt 时乐观锁在那一步） */
  static async rollbackCase(
    caseId: number,
    version: number,
    userId: number,
    opts: { expectedUpdatedAt?: string } = {},
  ): Promise<TestCaseRow> {
    if ((await UitestRepo.getCaseOwnership(caseId, userId)) === null) {
      throw new Error("用例不存在或无权访问");
    }
    const row = await UitestRepo.getCaseVersion(caseId, version, userId);
    if (!row) throw new Error("版本不存在或已被清理");
    return UitestRepo.updateCase(
      caseId,
      userId,
      {
        name: row.name,
        baseUrl: row.baseUrl,
        description: row.description,
        tagsJson: row.tagsJson,
        stepsJson: row.stepsJson,
        configJson: row.configJson,
      },
      {
        versionSource: "rollback",
        ...(opts.expectedUpdatedAt !== undefined
          ? { expectedUpdatedAt: opts.expectedUpdatedAt }
          : {}),
      },
    );
  }

  static async getCase(
    id: number,
    userId: number,
  ): Promise<TestCaseRow | null> {
    return prisma.testCase.findFirst({ where: { id, userId } });
  }

  /** 删用例：应用层级联清运行、步骤结果与版本行（automation.repo
   * deleteTasks 先例，SQLite 无外键；版本行同事务——DR 批1 Task 6）；非本人/
   * 不存在返回 0 不动库。R69 只读强制
   * （四期）：centralId 非空行（已发布/已拉取）拒绝删除——归属校验后
   * 即拦（先于级联删除与基线清理），删中心用例走团队区（R67 撤回后
   * detachCentral 恢复私有再删）。三期 Task 6（台账 T3 minor③）：基线
   * 目录随用例一并清除（事务成功后——删库失败基线保留，不产生半删状
   * 态）。清基线失败（Windows 文件锁 EBUSY/EPERM 等）不改删除结果——
   * 事务已提交用例已删，向上抛错只会造成「删除失败」假象，且重试走
   * findFirst null 早退永不再清、目录成永久孤儿（评审 Important
   * 2026-11-27）：warn 留观（孤儿清扫可挂既有启动清扫批） */
  static async deleteCase(id: number, userId: number): Promise<number> {
    const owned = await prisma.testCase.findFirst({
      where: { id, userId },
      select: { id: true, centralId: true },
    });
    if (!owned) return 0;
    if (owned.centralId) {
      throw new Error("已发布用例请在团队区编辑");
    }
    const runs = await prisma.testRun.findMany({
      where: { caseId: id },
      select: { id: true },
    });
    const runIds = runs.map((run) => run.id);
    await prisma.$transaction(async (tx) => {
      // 无 run 时跳过步骤结果删除（in 空数组本也无害，省一次往返）
      if (runIds.length > 0) {
        await tx.testStepResult.deleteMany({
          where: { runId: { in: runIds } },
        });
      }
      await tx.testRun.deleteMany({ where: { caseId: id } });
      // 版本行随用例在同一事务里删（DR 批1 Task 6——不留没有用例的版本历史）
      await tx.testCaseVersion.deleteMany({ where: { caseId: id } });
      await tx.testCase.deleteMany({ where: { id, userId } });
    });
    try {
      await UitestRepo.clearBaselines(id);
      // HAR 录制目录一并清（清欠批 2026-12-28；基线同款容错——失败只留观，
      // 不阻断已完成的删除）
      rmSync(harCaseDir(id), { recursive: true, force: true });
    } catch (cause) {
      Log.warn(
        `uitest 用例 ${id} 删除后清基线/HAR 目录失败（用例已删，孤儿目录留观）: ` +
          `${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    return 1;
  }

  /** 复制用例（DR26）：产物是私有行。照抄源行的步骤、配置、标签、描述、入口
   *  地址、优先级，以及凭据的两列——credentialId 与登录态文件路径
   *  storageStateRelPath（vault 之前的老用例只有后者；读侧按 credentialId
   *  ?? relPath 取，两列原样带过去副本才带登录态）；名称用 input.name（默认
   *  「原名 (副本)」由对话框拼好传进来）。目录看 input.folderId 的三态：不传
   *  照抄源目录；null=副本放到未分组；数字=指定目录。不照抄的列走新行默认：
   *  centralId（团队只读行复制出一份可本地修改的副本，所以这里不设 R69 只读
   *  拦截）、enabled、会话溯源（createdBySessionId）、最近结果三个字段
   *  （lastRunAt / lastRunId / lastRunStatus）、版本。
   *  源用例按 userId 归属查（他人的与不存在同报 not found，不泄露存在性）。
   *  指定的目录才校验归属（DR66）：须为本人、且与源用例同一工作空间——副本
   *  落在源用例的工作空间；照抄的源目录不再查（写入时已过校验） */
  static async duplicateCase(
    id: number,
    userId: number,
    input: { name: string; folderId?: number | null },
  ): Promise<TestCaseRow> {
    const row = await UitestRepo.getCase(id, userId);
    if (!row) {
      throw new Error(`uitest case ${id} not found`);
    }
    // 目录三态：undefined 照抄源目录；null 放到未分组；数字才校验归属
    if (typeof input.folderId === "number") {
      await UitestRepo.requireFolderInWorkspace(
        input.folderId,
        userId,
        row.workspaceId,
      );
    }
    const folderId =
      input.folderId === undefined ? row.folderId : input.folderId;
    return UitestRepo.createCase({
      userId,
      workspaceId: row.workspaceId,
      name: input.name,
      description: row.description ?? undefined,
      baseUrl: row.baseUrl ?? undefined,
      stepsJson: row.stepsJson,
      configJson: row.configJson ?? undefined,
      tagsJson: row.tagsJson ?? undefined,
      credentialId: row.credentialId ?? undefined,
      storageStateRelPath: row.storageStateRelPath ?? undefined,
      // null → 不落键（列默认 NULL=未分组）
      folderId: folderId ?? undefined,
      priority: row.priority ?? undefined,
    });
  }

  /** 开跑：初态 running，步骤快照随 run 落库（自愈/审计依据）；sessionId
   * 可选（T8 裁定增补）——ai/heal 触发的会话溯源，replay 无会话缺省 null。
   * datasetIndex / attempt（DR60）：数据集第几组（从 1 起；无数据集不传
   * 不落键）与第几次尝试（从 1 起，失败重试每轮加一）——有值才落键 */
  static async createRun(input: {
    caseId: number;
    /** schedule 为二期定时回归（automation 挂接）新增触发来源（列本身
     *  String，无 DB 枚举约束）；值集与类型同运行列表的筛选（ipc-args） */
    triggerType: RunListTriggerType;
    stepsSnapshotJson: string;
    sessionId?: number;
    datasetIndex?: number;
    attempt?: number;
  }): Promise<{ id: number }> {
    return prisma.testRun.create({
      data: {
        caseId: input.caseId,
        triggerType: input.triggerType,
        stepsSnapshotJson: input.stepsSnapshotJson,
        ...(input.sessionId !== undefined
          ? { sessionId: input.sessionId }
          : {}),
        ...(input.datasetIndex !== undefined
          ? { datasetIndex: input.datasetIndex }
          : {}),
        ...(input.attempt !== undefined ? { attempt: input.attempt } : {}),
        status: "running",
      },
      select: { id: true },
    });
  }

  /** 记步骤结果：可选字段缺省归一 null（列可空语义集中在此）。
   *  diffImageRelPath 三期 R27：视觉失败步 diff 图相对路径（步行持久化
   *  面透传，replayCase 视觉 ctx saveDiff 落盘后回写，T6 接线） */
  static async recordStepResult(
    runId: number,
    o: {
      stepIndex: number;
      stepKind: string;
      action?: string;
      status: string;
      detail?: string;
      durationMs: number;
      screenshotPath?: string;
      diffImageRelPath?: string;
    },
  ): Promise<void> {
    await prisma.testStepResult.create({
      data: {
        runId,
        stepIndex: o.stepIndex,
        stepKind: o.stepKind,
        action: o.action ?? null,
        status: o.status,
        detail: o.detail ?? null,
        durationMs: o.durationMs,
        screenshotPath: o.screenshotPath ?? null,
        diffImageRelPath: o.diffImageRelPath ?? null,
      },
    });
  }

  /** AJ13（批 2，spec 2026-12-31-uitest-llm-judgment）：复核结论落列
   *  ——advisory 不翻 pass/fail（A1：只写 reviewStatus/reviewText 两列，
   *  这是复核编排唯一允许的写路径，不碰任何 run/outcome/failureCategory
   *  写路径）；updateMany 0 行匹配不抛错即天然幂等（run 已被清理时写
   *  不进、不报错）。 */
  static async updateStepReview(
    runId: number,
    stepIndex: number,
    status: string,
    text: string,
  ): Promise<void> {
    await prisma.testStepResult.updateMany({
      where: { runId, stepIndex },
      data: { reviewStatus: status, reviewText: text },
    });
  }

  /** AJ21（批 3，spec 2026-12-31-uitest-llm-judgment §5.3）：诊断结论
   *  落列——重复生成覆盖（诊断属于那次 run，不建新行），归属校验在
   *  handler 侧（getRunWithSteps 已验存在与归属）；testRun.update 单行
   *  where id 命中 0 行抛 P2025——handler 先行校验，此层不兜，编排收口
   *  为 { ok:false }。A1 变体：data 恰 diagnosisText 一列——不碰
   *  status/outcome/failureCategory 任何写路径（单测钉键集合） */
  static async updateRunDiagnosis(runId: number, text: string): Promise<void> {
    await prisma.testRun.update({
      where: { id: runId },
      data: { diagnosisText: text },
    });
  }

  /** 收口：终态字段+finishedAt 落库（error 缺省归一 null），并同步用例
   * 三个「最近」字段（lastRunAt / lastRunId / lastRunStatus，DR59）。
   * failureCategory（DR60）由调用方算好传入（failureCategoryOf）——未传
   * 不落键，passed 运行恒无此键；最近结果的写入见 writeLastRun（heal
   * 判定走 lastRunOfCase 不依赖这些列） */
  static async finishRun(
    runId: number,
    o: {
      status: "passed" | "failed" | "error";
      passedSteps: number;
      failedSteps: number;
      totalSteps: number;
      durationMs: number;
      error?: string;
      failureCategory?: UitestFailureHint;
    },
  ): Promise<void> {
    // finishedAt 与 lastRunAt 取同一时刻——各取一次 new Date() 会让
    // lastRunAt 晚于 finishedAt 一个库往返的毫秒数
    const finishedAt = new Date();
    await prisma.testRun.update({
      where: { id: runId },
      data: {
        status: o.status,
        passedSteps: o.passedSteps,
        failedSteps: o.failedSteps,
        totalSteps: o.totalSteps,
        durationMs: o.durationMs,
        error: o.error ?? null,
        ...(o.failureCategory !== undefined
          ? { failureCategory: o.failureCategory }
          : {}),
        finishedAt,
      },
      select: { caseId: true },
    });
    await UitestRepo.writeLastRun(runId, o.status, finishedAt);
  }

  /** 用例「最近结果」三字段的单 run 写入（finishRun 收口后调，DR59）：
   *  lastRunAt 语义不变——最近一次完成运行（spec §3 展示列），取该运行
   *  的 finishedAt（与 recomputeLastRun 的「完成时间」同源）。走裸 UPDATE
   *  （$executeRawUnsafe 全参数化，touchCredentialUsed 先例；Date 参数经
   *  adapter 序列化即 Prisma 原生 DateTime 存储形态）而非
   *  prisma.testCase.update——后者连带 @updatedAt 翻新 updatedAt：列表
   *  「最近编辑」序会被跑完的用例打乱，打开中的编辑器乐观锁误判 stale。
   *  WHERE 带「lastRunId 为空或更小」——只在新运行 id 更大时写（按创建
   *  序，与 lastRunOfCase 同口径），迟到的旧运行收口不覆盖更新的结果；
   *  用例 id 经 testRun 行子查询解析（与终态 update 同一 runId） */
  private static async writeLastRun(
    runId: number,
    status: "passed" | "failed" | "error",
    finishedAt: Date,
  ): Promise<void> {
    await prisma.$executeRawUnsafe(
      "UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ? " +
        "WHERE id = (SELECT caseId FROM testRun WHERE id = ?) AND (lastRunId IS NULL OR lastRunId < ?)",
      finishedAt,
      runId,
      status,
      runId,
      runId,
    );
  }

  /** 运行详情：归属校验经 case（run 无 userId 列），非本人与不存在同报
   * null（不泄露存在性）；步骤按执行顺序回放 */
  static async getRunWithSteps(
    runId: number,
    userId: number,
  ): Promise<{ run: TestRunRow; steps: TestStepResultRow[] } | null> {
    const run = await prisma.testRun.findUnique({ where: { id: runId } });
    if (!run) return null;
    const owned = await prisma.testCase.findFirst({
      where: { id: run.caseId, userId },
      select: { id: true },
    });
    if (!owned) return null;
    const steps = await prisma.testStepResult.findMany({
      where: { runId },
      orderBy: [{ stepIndex: "asc" }, { id: "asc" }],
    });
    return { run, steps };
  }

  /** 用例最近一次 run（R10 heal 判定：更新保存时最近 run failed → heal） */
  static async lastRunOfCase(caseId: number): Promise<TestRunRow | null> {
    return prisma.testRun.findFirst({
      where: { caseId },
      orderBy: { id: "desc" },
    });
  }

  /** 启动清扫（R12）：应用中断遗留的 running run 批量标 error（T9 装配
   * 时调用）；返回受影响行数。DR59/DR60：中断原因无从得知，遗留运行归
   *  unknown；清扫改写了终态——随后对受影响用例（去重）重算三个「最近」
   *  字段（遗留运行此前不占位——v20 回填一与 writeLastRun 都不写 running，
   *  重算是把刚改成 error 的那条算进来）。先查后标：
   *  受影响用例取自标记前的查询（updateMany 不回行）；没有遗留运行时
   *  不标不重算 */
  static async markOrphanRunsError(): Promise<number> {
    const orphans = await prisma.testRun.findMany({
      where: { status: "running" },
      select: { caseId: true },
    });
    if (orphans.length === 0) return 0;
    const result = await prisma.testRun.updateMany({
      where: { status: "running" },
      data: { status: "error", error: "应用中断", failureCategory: "unknown" },
    });
    await UitestRepo.recomputeLastRun([
      ...new Set(orphans.map((o) => o.caseId)),
    ]);
    return result.count;
  }

  /** 重算用例三个「最近」字段（DR59）：本批由启动清扫调，批 2「清理旧
   *  记录」复用——运行行被改写/删除后，按剩余的已收口运行里 id 最大的一
   *  条重算（与 lastRunOfCase 同序）。只看非 running 的运行：在跑的那条
   *  id 更大，若让它占位，lastRunStatus 会写成 running，而它随后收口时
   *  writeLastRun 的守卫是严格「lastRunId < runId」——lastRunId 已等于自
   *  己、不写，用例就卡在 running（评审修复轮 1 发现 2）；'running' 是
   *  SQL 里的固定字面量（状态值集不入参），caseIds 仍全走绑定参数。
   *  lastRunAt 取该运行的完成时间，没有（清扫出来的遗留运行没有
   *  finishedAt）退到开始时间；没有已收口的运行时三个子查询都是 NULL，
   *  字段被清空（最近运行不指向已删掉的运行）。裸 UPDATE 不走
   *  prisma.testCase.update（@updatedAt 同 writeLastRun 口径）；占位符按
   *  id 个数生成，不拼值进 SQL；空数组不发语句 */
  static async recomputeLastRun(caseIds: number[]): Promise<void> {
    if (caseIds.length === 0) return;
    await prisma.$executeRawUnsafe(
      "UPDATE testCase SET " +
        "lastRunId = (SELECT r.id FROM testRun r WHERE r.caseId = testCase.id AND r.status != 'running' ORDER BY r.id DESC LIMIT 1), " +
        "lastRunStatus = (SELECT r.status FROM testRun r WHERE r.caseId = testCase.id AND r.status != 'running' ORDER BY r.id DESC LIMIT 1), " +
        "lastRunAt = (SELECT COALESCE(r.finishedAt, r.startedAt) FROM testRun r WHERE r.caseId = testCase.id AND r.status != 'running' ORDER BY r.id DESC LIMIT 1) " +
        `WHERE id IN (${caseIds.map(() => "?").join(", ")})`,
      ...caseIds,
    );
  }

  /** 用例运行统计（DR 批1 Task 7，DR28/DR72——取代工程版批 6 的
   *  flakeSummaries）：列表每行「最近 10 次」小格子与「不稳定」徽标、以及
   *  「运行中」计数的数据源。恒两条原生查询、不随用例数增长（旧路径按用例
   *  数逐个取数——300 个用例就是 300 次）；归属在 SQL 里按 userId +
   *  workspaceId 过滤，他人与他空间的用例不出现。两条语句依次执行：窗口
   *  语句见 RUN_WINDOW_SQL，运行中语句见 RUNNING_CASES_SQL */
  static async caseRunStats(
    userId: number,
    workspaceId: number,
  ): Promise<{ stats: CaseRunStat[]; runningCaseIds: number[] }> {
    const recent = await prisma.$queryRawUnsafe<RunWindowRow[]>(
      RUN_WINDOW_SQL,
      userId,
      workspaceId,
    );
    const running = await prisma.$queryRawUnsafe<
      Array<{ caseId: number | bigint }>
    >(RUNNING_CASES_SQL, userId, workspaceId);
    const byCase = groupRunWindow(recent);
    return {
      stats: [...byCase].map(([caseId, rows]) => runStatOf(caseId, rows)),
      runningCaseIds: running.map((row) => Number(row.caseId)),
    };
  }

  /** 概览活动面的原始行（DR 批4 Task 2，DR48–DR50——通道 uitest:overview 的
   *  第一条语句）：恒一条原生查询（OVERVIEW_RUNS_SQL），当前周期与上一周期
   *  的运行一次取全——调用方传上一周期的起点 since（只绑 Date 对象，Prisma
   *  序列化成与列相同的存储格式；绑字符串会在同一天的边界上比错）。归属
   *  在 SQL 里按 userId + workspaceId 过滤（RUN_LIST_FROM 同款）：别人的
   *  运行不出现。只取分桶要的五列；进行中的运行不取（B4-3）。整数结果归一
   *  number（caseId），其余三列由查询的泛型断言回各自的联合（列本身是
   *  String，不在值集里的失败类别由纯计算归 unknown） */
  static async overviewRunsSince(
    userId: number,
    workspaceId: number,
    since: Date,
  ): Promise<OverviewRunRow[]> {
    const rows = await prisma.$queryRawUnsafe<OverviewRunRawRow[]>(
      OVERVIEW_RUNS_SQL,
      userId,
      workspaceId,
      since,
    );
    return rows.map((row) => ({
      caseId: Number(row.caseId),
      status: row.status,
      triggerType: row.triggerType,
      startedAt: row.startedAt,
      failureCategory: row.failureCategory,
    }));
  }

  /** 概览健康面的用例属性（DR 批4 Task 2，DR49/DR51——通道 uitest:overview 的
   *  第二条语句）：本工作空间全部用例的六列、按 id 升序——含已停用、含团队
   *  只读行（启用与否、稳定与否都是纯计算 overview.ts 的事）。一次
   *  findMany，查询次数不随用例数增长（归属两键在 where 里，与 caseRunStats
   *  同一对键） */
  static async caseHealthRows(
    userId: number,
    workspaceId: number,
  ): Promise<OverviewCaseRow[]> {
    return prisma.testCase.findMany({
      where: { userId, workspaceId },
      select: {
        id: true,
        name: true,
        enabled: true,
        priority: true,
        lastRunId: true,
        lastRunAt: true,
      },
      orderBy: { id: "asc" },
    });
  }

  /** 跨用例的运行查询（DR 批2 Task 1，DR35/DR36/DR66——运行记录页的数据
   *  面）：恒三条原生查询、不随运行数增长，顺序固定——一页行、总数、分状
   *  态计数（queryRunListRows / queryRunListTotal / queryRunListCounts）。
   *  归属在 SQL 里按 userId + workspaceId 过滤：别人的用例 id 当 caseId
   *  传进来回空页（{ rows: [], total: 0, counts 全 0 }），不报错、不泄露
   *  存在性（R-5）。计数不受状态格影响（R-1）——统计条的四个数字按「除
   *  状态之外的同一组筛选」算，切换状态格时保持不变 */
  static async listAllRuns(
    userId: number,
    workspaceId: number,
    filter: RunListFilter,
  ): Promise<RunListPage> {
    const where = runListWhere(filter);
    const rows = await queryRunListRows(userId, workspaceId, filter, where);
    const total = await queryRunListTotal(userId, workspaceId, where);
    const countWhere = runListWhere({ ...filter, status: undefined });
    const counts = await queryRunListCounts(userId, workspaceId, countWhere);
    return { rows, total, counts };
  }

  /** 清理旧记录（DR 批2 Task 2，DR37/DR66——运行记录页「清理旧记录」对话框
   *  的数据面，通道 uitest:runPrune）：候选 = 本人、本工作空间、已收口
   *  （status <> 'running'——运行中的不删）且结束或开始时间早于「now 往前
   *  beforeDays 天」的运行（PRUNE_CANDIDATES_SQL）。
   *  - 预览（dryRun）：只算数，零写入——count 是候选条数，bytes 是候选
   *    目录与孤儿目录（R-7：uitest/runs/ 下有目录、库里没有对应运行行的
   *    ——删用例后留下的那种）的字节数之和；count 只数库里的运行行。
   *  - 真删：一个事务里按批先删步骤结果再删运行行（DELETE 自带归属谓词，
   *    见 deleteOwnedBatch）→ 事务后对真正删掉运行的用例重算三个「最近」
   *    字段（recomputeLastRun，DR59——否则「最近运行」指向已删掉的运行）→
   *    删候选与孤儿的目录；单个目录删不掉只记 warn，不让清理失败（R-8）。
   *    没有候选时不开事务、不重算，但孤儿目录照删——预览把它的体积报给了
   *    用户，确认后得真能释放。
   *  - 目录列举 / 算字节失败抛「运行目录读取失败: …」（readRunDirs），预览
   *    与真删都在动库之前；库的错误原样上抛 */
  static async pruneRuns(
    userId: number,
    workspaceId: number,
    beforeDays: number,
    dryRun: boolean,
    deps: RunPruneDeps = {},
  ): Promise<RunPruneResult> {
    const artifacts = deps.artifacts ?? nodeRunArtifacts;
    const runsDir = deps.runsDir ?? uitestRunsDir();
    const now = deps.now ?? new Date();
    const candidates = await queryPruneCandidates(
      userId,
      workspaceId,
      pruneCutoff(now, beforeDays),
    );
    const orphanIds = await findOrphanDirIds(artifacts, runsDir);
    const bytes = readRunDirs(() =>
      sumDirBytes(artifacts, runsDir, [
        ...candidates.map((row) => row.id),
        ...orphanIds,
      ]),
    );
    if (!dryRun) {
      await UitestRepo.applyPrune(
        userId,
        workspaceId,
        artifacts,
        runsDir,
        candidates,
        orphanIds,
      );
    }
    return { count: candidates.length, bytes };
  }

  /** 真删的两段：候选非空才做「事务删行 → 重算最近结果」；删目录独立——
   *  只要有该删的目录（真正删掉行的候选的、或孤儿的）就做。顺序有讲究：
   *  - 盘上目录清单在动库之前取（findOrphanDirIds 之后第二次列举）：列举
   *    失败时整次清理在这里抛出，库未动；行删掉之后不再碰目录列举。
   *  - 目录在事务提交之后才删——删库失败时目录原样保留。
   *  - 只删清单里确有的目录（候选的运行未必有目录）；重算与删目录都只用
   *    deleteCandidateRows 回的「真正删掉行的候选」（归属谓词拦下的一并不
   *    碰）；重算按批调（caseIds 的 IN 列表同样受绑定参数上限约束） */
  private static async applyPrune(
    userId: number,
    workspaceId: number,
    artifacts: RunArtifacts,
    runsDir: string,
    candidates: readonly PruneCandidate[],
    orphanIds: readonly number[],
  ): Promise<void> {
    const doomed = new Set([...candidates.map((row) => row.id), ...orphanIds]);
    const dirIds =
      doomed.size === 0
        ? []
        : readRunDirs(() => artifacts.listRunDirIds(runsDir));
    const deleted =
      candidates.length === 0
        ? []
        : await deleteCandidateRows(userId, workspaceId, candidates);
    const caseIds = [...new Set(deleted.map((row) => row.caseId))];
    for (const batch of chunked(caseIds)) {
      await UitestRepo.recomputeLastRun(batch);
    }
    const goneDirs = new Set([...orphanIds, ...deleted.map((row) => row.id)]);
    removeRunDirs(
      artifacts,
      runsDir,
      dirIds.filter((id) => goneDirs.has(id)),
    );
  }

  // —— 目录与本地字段（DR 批1 Task 4，spec 2026-12-19 §5.2 DR10–DR12、
  // §7 DR66/DR70）———————————————————————————————————————
  // 归属一律按 userId + workspaceId（DR66）：目录的上级/目标目录须为本人
  // 同一工作空间的目录，用例的批量写 WHERE 两键都带——他人与不存在同报
  // （getCase 口径，不泄露存在性）。folderId / priority 是用例的本地
  // 字段：不经 updateCase（R69 对团队只读行拦编辑——本地字段团队只读行
  // 也可改，DR70），只走裸 UPDATE（DR59：Prisma update 族会连带翻新
  // @updatedAt，列表「最近编辑」序被打乱、打开中的编辑器乐观锁误判
  // stale——writeLastRun 同款）。

  /** 目录列表（目录树数据源，DR10）：按用户+工作空间过滤，父目录 id 在
   *  前、同级按名称升序；树由渲染层按 parentId 组装 */
  static async listFolders(
    userId: number,
    workspaceId: number,
  ): Promise<TestFolderRow[]> {
    return prisma.testFolder.findMany({
      where: { userId, workspaceId },
      orderBy: [{ parentId: "asc" }, { name: "asc" }],
    });
  }

  /** 单个目录：非本人/不存在同报 null（getCase 口径，不泄露存在性） */
  static async getFolder(
    id: number,
    userId: number,
  ): Promise<TestFolderRow | null> {
    return prisma.testFolder.findFirst({ where: { id, userId } });
  }

  /** 目标目录归属校验（DR66「目录 id 必须属于本人同一工作空间」）：带目录
   *  id 建用例的两条写径共用——uitest:caseCreate 通道与 duplicateCase。按
   *  {id, userId} 查无（他人的与不存在同报，不泄露存在性）、或目录在别的
   *  工作空间，都抛「目录不存在或无权访问」 */
  static async requireFolderInWorkspace(
    folderId: number,
    userId: number,
    workspaceId: number,
  ): Promise<void> {
    const folder = await UitestRepo.getFolder(folderId, userId);
    if (!folder || folder.workspaceId !== workspaceId) {
      throw new Error("目录不存在或无权访问");
    }
  }

  /** 建目录（DR11）：parentId=0 建在根下，否则先过上级校验（见
   *  requireParentFolder）。同层重名不预查——唯一索引就是判据，并发双建
   *  时后到的一方撞 P2002 转成可读文案 */
  static async createFolder(input: {
    userId: number;
    workspaceId: number;
    parentId: number;
    name: string;
  }): Promise<TestFolderRow> {
    await UitestRepo.requireParentFolder(input);
    try {
      return await prisma.testFolder.create({
        data: {
          userId: input.userId,
          workspaceId: input.workspaceId,
          parentId: input.parentId,
          name: input.name,
        },
      });
    } catch (cause) {
      throw folderWriteError(cause);
    }
  }

  /** 改名（DR11：同层不重名，重名报错不自动改名）：归属校验（他人/不存在
   *  同报「目录不存在或无权访问」）→ 同层重名预查（同用户/工作空间/父目录
   *  下同名但 id 不同的行——改回原名不算重名）→ update。预查与写入之间
   *  并发双改名的窗口由唯一索引兜底 */
  static async renameFolder(
    id: number,
    userId: number,
    name: string,
  ): Promise<TestFolderRow> {
    const owned = await UitestRepo.getFolder(id, userId);
    if (!owned) throw new Error("目录不存在或无权访问");
    const sibling = await prisma.testFolder.findFirst({
      where: {
        userId,
        workspaceId: owned.workspaceId,
        parentId: owned.parentId,
        name,
        id: { not: id },
      },
      select: { id: true },
    });
    if (sibling) throw new Error("同一目录下已有同名目录");
    try {
      return await prisma.testFolder.update({ where: { id }, data: { name } });
    } catch (cause) {
      throw folderWriteError(cause);
    }
  }

  /** 删目录（DR12）：归属校验 → 上移撞名预检（见 requireMovableChildren）→
   *  一个事务里：目录下的用例移到未分组（裸 UPDATE 只写 folderId，见本节
   *  头注）、删目录行、子目录上移一级；返回两个计数供确认框与结果提示。
   *  非本人/不存在返回两个 0 不动库（deleteCase 口径） */
  static async deleteFolder(
    id: number,
    userId: number,
  ): Promise<{ movedCases: number; movedFolders: number }> {
    const owned = await UitestRepo.getFolder(id, userId);
    if (!owned) return { movedCases: 0, movedFolders: 0 };
    await UitestRepo.requireMovableChildren(owned);
    try {
      return await UitestRepo.deleteFolderRow(id, owned.parentId);
    } catch (cause) {
      // 预检与事务之间的并发窄窗：事务里会撞唯一索引的只有子目录上移
      // 一句（用例的 UPDATE 不动索引列、删除不撞）——兜成同一条可读文案
      if ((cause as { code?: string } | null)?.code === "P2002") {
        throw folderMoveClashError([], cause);
      }
      throw cause;
    }
  }

  /** 删目录的事务体（见 deleteFolder）：用例移未分组 → 删目录行 → 子目录
   *  上移。目录行先删再上移——唯一索引 (userId, workspaceId, parentId,
   *  name) 按语句执行当时的行判定，被删目录自己的那行还在时，与它同名
   *  的子目录上移就撞它（同名不算撞名：删掉后那个名字就空出来了） */
  private static deleteFolderRow(
    id: number,
    parentId: number,
  ): Promise<{ movedCases: number; movedFolders: number }> {
    return prisma.$transaction(async (tx) => {
      const movedCases = await tx.$executeRawUnsafe(
        "UPDATE testCase SET folderId = NULL WHERE folderId = ?",
        id,
      );
      await tx.testFolder.deleteMany({ where: { id } });
      const moved = await tx.testFolder.updateMany({
        where: { parentId: id },
        data: { parentId },
      });
      return { movedCases, movedFolders: moved.count };
    });
  }

  /** 上移撞名预检（DR11：同层不重名，重名报错、不自动改名）：删目录后
   *  子目录上移一级，与上级目录下已有的目录同名就报可读错误（带撞名的
   *  子目录名）、不进事务——放任进事务会撞唯一索引、整句 updateMany 失败、
   *  事务回滚，deleteFolder 的兜底只报得出不带名字的那句文案，而确认框
   *  已承诺「子目录将上移一级」；预检留着撞名，兜底只管预检之后并发窄窗
   *  里的那次（事务回滚这条路在真引擎上没有回归钉，只有单测的 mock 证
   *  ——复杂度台账 P3-53）。被删目录自己不算（删掉后那个名字就空出来了）；
   *  名字按目录列表同序（name 升序）排，撞名的子目录逐个列出 */
  private static async requireMovableChildren(
    folder: TestFolderRow,
  ): Promise<void> {
    const scope = { userId: folder.userId, workspaceId: folder.workspaceId };
    const [children, siblings] = await Promise.all([
      prisma.testFolder.findMany({
        where: { ...scope, parentId: folder.id },
        select: { name: true },
      }),
      prisma.testFolder.findMany({
        where: { ...scope, parentId: folder.parentId, id: { not: folder.id } },
        select: { name: true },
      }),
    ]);
    const siblingNames = new Set(siblings.map((row) => row.name));
    const clashing = children
      .map((row) => row.name)
      .filter((name) => siblingNames.has(name))
      .sort();
    if (clashing.length > 0) throw folderMoveClashError(clashing);
  }

  /** 批量移动到目录（DR70 本地字段）：folderId 非空时目标目录须为本人
   *  同一工作空间的目录（他人/不存在同报「目录不存在或无权访问」）；
   *  null=移到未分组，不查目录。返回实际更新行数——WHERE 按 userId +
   *  workspaceId 过滤，他人/他空间/不存在的 id 不命中，调用方据去重后
   *  个数算 skipped */
  static async setCasesFolder(
    userId: number,
    workspaceId: number,
    caseIds: number[],
    folderId: number | null,
  ): Promise<number> {
    if (folderId !== null) {
      const target = await prisma.testFolder.findFirst({
        where: { id: folderId, userId, workspaceId },
        select: { id: true },
      });
      if (!target) throw new Error("目录不存在或无权访问");
    }
    return UitestRepo.updateCaseLocalField(
      userId,
      workspaceId,
      caseIds,
      "folderId",
      folderId,
    );
  }

  /** 批量改优先级（DR70 本地字段；0–3 对应 P0–P3，null=清除）：取值域在
   *  IPC 层校验；返回实际更新行数（同 setCasesFolder，含 workspaceId
   *  归属过滤——本方法是它的对称面） */
  static async setCasesPriority(
    userId: number,
    workspaceId: number,
    caseIds: number[],
    priority: number | null,
  ): Promise<number> {
    return UitestRepo.updateCaseLocalField(
      userId,
      workspaceId,
      caseIds,
      "priority",
      priority,
    );
  }

  /** 用例归属与只读标记（caseSetEnabled 批量启停的逐个预检，DR70/R69）：
   *  非本人/不存在 → null；否则回 { id, centralId }（centralId 非空=团队
   *  只读行，内容字段本地不可改）。只取两列——getCase 的全行（含步骤
   *  快照）在批量路径上过重；形状照 deleteCase 的归属查询 */
  static async getCaseOwnership(
    id: number,
    userId: number,
  ): Promise<{ id: number; centralId: string | null } | null> {
    return prisma.testCase.findFirst({
      where: { id, userId },
      select: { id: true, centralId: true },
    });
  }

  /** 建目录的上级校验（parentId=0 建在根下，无需校验）：上级须为本人同一
   *  工作空间的目录——他人的上级与不存在同报（不泄露存在性）；且上级的
   *  下一层不得深于 FOLDER_MAX_DEPTH（DR10） */
  private static async requireParentFolder(input: {
    userId: number;
    workspaceId: number;
    parentId: number;
  }): Promise<void> {
    if (input.parentId === 0) return;
    const parent = await UitestRepo.getFolder(input.parentId, input.userId);
    if (!parent) throw new Error("上级目录不存在");
    if (parent.workspaceId !== input.workspaceId) {
      throw new Error("上级目录不属于当前工作空间");
    }
    const depth = await UitestRepo.folderDepth(parent, input.userId);
    if (depth + 1 > FOLDER_MAX_DEPTH) {
      throw new Error(`目录层级不能超过 ${FOLDER_MAX_DEPTH} 层`);
    }
  }

  /** 目录深度（根下的目录为第 1 层）：自 folder 沿 parentId 逐级上溯到根。
   *  上溯步数封顶 FOLDER_MAX_DEPTH——合法树必在步数内到根；走满仍未到根
   *  说明链比上限还深（或成环——parentId 只在建目录与删目录上移两处写入、
   *  都指向上级，正常路径成不了环），直接回「超限」不再上溯，防止死循环。
   *  中途祖先行缺失（孤儿链，数据异常）就数到哪儿算哪儿 */
  private static async folderDepth(
    folder: TestFolderRow,
    userId: number,
  ): Promise<number> {
    let depth = 1;
    let parentId = folder.parentId;
    while (parentId !== 0 && depth <= FOLDER_MAX_DEPTH) {
      const ancestor = await UitestRepo.getFolder(parentId, userId);
      if (!ancestor) return depth;
      depth += 1;
      parentId = ancestor.parentId;
    }
    return parentId === 0 ? depth : FOLDER_MAX_DEPTH + 1;
  }

  /** 本地字段批量写的单点：一条裸 UPDATE（DR59，见本节头注），全参数化
   *  ——列名是代码内的固定字面量（只可能是 folderId / priority），值、
   *  userId、workspaceId 与 id 全走绑定参数，占位符按 id 个数生成
   *  （recomputeLastRun 同款）。空 ids 不发语句（空 IN 列表是 SQL 语法
   *  错），返回 0 */
  private static async updateCaseLocalField(
    userId: number,
    workspaceId: number,
    caseIds: number[],
    column: "folderId" | "priority",
    value: number | null,
  ): Promise<number> {
    if (caseIds.length === 0) return 0;
    const placeholders = caseIds.map(() => "?").join(", ");
    return prisma.$executeRawUnsafe(
      `UPDATE testCase SET ${column} = ? WHERE userId = ? AND workspaceId = ? AND id IN (${placeholders})`,
      value,
      userId,
      workspaceId,
      ...caseIds,
    );
  }

  // —— 凭据 vault（三期 §4.1，均带 userId 隔离）——————————————————
  // sealedBlob 只存不读：密封/解封在 security 域 sealSecret/openSecret
  // （T4 写侧/读侧接线），repo 无密钥依赖；不回显内容，列表只给字节数
  // 与加密标记（isEncryptedField 前缀判定，R35/R36「未加密」徽标数据源）

  /** 铸凭据：kind 走列默认 storageState（spec 仅此一种，列宽留扩展） */
  static async createCredential(
    userId: number,
    name: string,
    sealed: string,
  ): Promise<{ id: number }> {
    return prisma.credentialRecord.create({
      data: { userId, name, sealedBlob: sealed },
      select: { id: true },
    });
  }

  /** 单条凭据取密封 blob + 名字（三期 R40 重放读侧 / 四期四线上传编排
   *  缺省团队名）：非本人/不存在返回 null（同 getCase 口径不泄露存在性）；
   *  解封在 security 域 openSecret（repo 只存不解，getCredentialPlaintext
   *  单独封装解封面） */
  static async getCredential(
    userId: number,
    id: number,
  ): Promise<{ name: string; sealedBlob: string } | null> {
    return prisma.credentialRecord.findFirst({
      where: { id, userId },
      select: { name: true, sealedBlob: true },
    });
  }

  /** 就地刷新密封 blob（R41 共享凭据一处重录多用例生效——id 不变，
   *  引用该凭据的用例下次重放即生效）；他人/不存在同 updateCase 口径 */
  static async updateCredentialBlob(
    userId: number,
    id: number,
    sealed: string,
  ): Promise<void> {
    await UitestRepo.requireCredential(userId, id);
    await prisma.credentialRecord.update({
      where: { id },
      data: { sealedBlob: sealed },
    });
  }

  /** 面板重命名（R35）；他人/不存在同 updateCase 口径 */
  static async renameCredential(
    userId: number,
    id: number,
    name: string,
  ): Promise<void> {
    await UitestRepo.requireCredential(userId, id);
    await prisma.credentialRecord.update({ where: { id }, data: { name } });
  }

  /** 删除带引用拦截（R35）：被用例引用时返回 { ok:false, caseNames }
   *  不删行（提示引用用例名由面板呈现）；先归属校验再查引用（不泄露
   *  他人凭据存在性与引用面） */
  static async deleteCredential(
    userId: number,
    id: number,
  ): Promise<{ ok: false; caseNames: string[] } | { ok: true }> {
    await UitestRepo.requireCredential(userId, id);
    const referencing = await prisma.testCase.findMany({
      where: { userId, credentialId: id },
      select: { name: true },
    });
    if (referencing.length > 0) {
      return { ok: false, caseNames: referencing.map((row) => row.name) };
    }
    await prisma.credentialRecord.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  /** 凭据列表（R35 面板数据源）：updatedAt 倒序（listCases 先例）；
   *  usedBy 按 credentialId 归并引用它的用例、按用例 id 升序（DR54）；
   *  encrypted 按 sealedBlob 信封前缀判定（safeStorage 不可用的明文兜底行
   *  false），byteSize 为 UTF-8 字节长（内容不回显）；teamCredentialId 非空=
   *  团队派生行（四期四线——面板展示/上传对话框按名回传的出处） */
  static async listCredentials(userId: number): Promise<
    Array<{
      id: number;
      name: string;
      kind: string;
      encrypted: boolean;
      byteSize: number;
      updatedAt: Date;
      lastUsedAt: Date | null;
      teamCredentialId: string | null;
      usedBy: UitestCredentialUse[];
    }>
  > {
    const rows = await prisma.credentialRecord.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
    });
    const refRows = await prisma.testCase.findMany({
      where: { userId, credentialId: { not: null } },
      select: { credentialId: true, id: true, name: true },
      // DR54 的次序契约：usedBy 按用例 id 升序——不排的话靠的是 SQLite 的
      // 返回序，查询计划一旦走 (userId, workspaceId) 索引就按工作空间分组
      orderBy: { id: "asc" },
    });
    const usedByOf = new Map<number, UitestCredentialUse[]>();
    for (const row of refRows) {
      if (row.credentialId === null) continue;
      const usedBy = usedByOf.get(row.credentialId) ?? [];
      usedBy.push({ caseId: row.id, name: row.name });
      usedByOf.set(row.credentialId, usedBy);
    }
    return rows.map((row) => {
      const usedBy = usedByOf.get(row.id) ?? [];
      return {
        id: row.id,
        name: row.name,
        kind: row.kind,
        encrypted: isEncryptedField(row.sealedBlob),
        byteSize: Buffer.byteLength(row.sealedBlob, "utf8"),
        updatedAt: row.updatedAt,
        lastUsedAt: row.lastUsedAt,
        usedBy,
        teamCredentialId: row.teamCredentialId,
      };
    });
  }

  /** 重放读侧命中时更新 lastUsedAt（T4 replayCase 接线）：裸 UPDATE 只写
   *  lastUsedAt（$executeRawUnsafe 全参数化，prisma-client.ts 先例）——
   *  Prisma update 族连带 @updatedAt 会翻新 updatedAt，R35 面板
   *  「更新时间/最后使用」两列语义塌缩为使用序（评审 Important 修复
   *  2026-11-27；Date 参数经 adapter 序列化即 Prisma 原生 DateTime 存储
   *  形态，读侧反序列化已实证）；WHERE 带 id+userId 归属 */
  static async touchCredentialUsed(userId: number, id: number): Promise<void> {
    await prisma.$executeRawUnsafe(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      new Date(),
      id,
      userId,
    );
  }

  /** 凭据归属校验（updateCredentialBlob/renameCredential/deleteCredential
   *  共用）：非本人/不存在同 updateCase 口径 throw（不泄露存在性） */
  private static async requireCredential(
    userId: number,
    id: number,
  ): Promise<void> {
    const owned = await prisma.credentialRecord.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error(`uitest credential ${id} not found`);
    }
  }

  // —— 团队凭据对齐（四期四线 spec 2026-11-29 §3，编排通道消费）——————
  // teamCredentialId 非空行=团队派生（v6 列）；对齐版本对照值不落库
  // （计划裁定——避免 v6 之外再加列）：拉取/同步编排即时比对（进程内存
  // 记账），repo 只管行的建/刷/查

  /** 团队凭据 upsert（R83 对齐链落库，R41 id 不变语义）：按
   *  userId+teamCredentialId 查——无则新建团队派生行；有则就地刷新
   *  sealedBlob/name（id 不变，引用该行的用例下次重放即生效）。version
   *  仅作调用契约（编排对齐判定即时比对），不落库。并发兜底（评审 F-2）：
   *  v6 唯一索引 (userId, teamCredentialId) 下并发 pull 双 upsert 的
   *  findFirst-then-create 竞态由 P2002 唯一冲突捕获转重查——恰一行，
   *  后到方转就地刷新 */
  static async upsertCredentialFromTeam(
    userId: number,
    input: {
      teamCredentialId: string;
      name: string;
      sealedBlob: string;
      version: number;
    },
  ): Promise<{ credentialId: number; created: boolean }> {
    const findExisting = () =>
      prisma.credentialRecord.findFirst({
        where: { userId, teamCredentialId: input.teamCredentialId },
      });
    let existing = await findExisting();
    if (!existing) {
      try {
        const row = await prisma.credentialRecord.create({
          data: {
            userId,
            name: input.name,
            sealedBlob: input.sealedBlob,
            teamCredentialId: input.teamCredentialId,
          },
          select: { id: true },
        });
        return { credentialId: row.id, created: true };
      } catch (cause) {
        if ((cause as { code?: string } | null)?.code !== "P2002") {
          throw cause;
        }
        existing = await findExisting();
        if (!existing) throw cause;
      }
    }
    await prisma.credentialRecord.update({
      where: { id: existing.id },
      data: { sealedBlob: input.sealedBlob, name: input.name },
    });
    return { credentialId: existing.id, created: false };
  }

  /** 按团队凭据 id 查本地持有行（R83 对齐链判定/挂接数据源）：
   *  未持有返回 null */
  static async getCredentialByTeamId(
    userId: number,
    teamCredentialId: string,
  ): Promise<{ id: number } | null> {
    return prisma.credentialRecord.findFirst({
      where: { userId, teamCredentialId },
      select: { id: true },
    });
  }

  /** 解封取明文（R77 上传编排用——vaultUploadFromLocal/发布携带共用）：
   *  归属内含（id+userId），非本人/不存在/解封失败一律 null（openSecret
   *  解密封面；明文只在主进程内存流转，不落日志不入渲染层返回值） */
  static async getCredentialPlaintext(
    credentialId: number,
    userId: number,
  ): Promise<string | null> {
    const row = await prisma.credentialRecord.findFirst({
      where: { id: credentialId, userId },
      select: { sealedBlob: true },
    });
    if (!row) return null;
    return openSecret(CREDENTIAL_FIELD, row.sealedBlob);
  }

  /** 用例行凭据引用挂接（upsertCentralCache 之后补挂——upsertCentralCache
   *  不动 credentialId（本地字段语义），拉取/同步对齐链在建/刷本地凭据行
   *  后经本方法把本地用例行指向对齐产物；attachCentral 同构薄方法：归属
   *  校验后直写（不经 updateCase——R69 对已发布行拦编辑方向相反）；幂等
   *  同值写无害，中心引用换绑（credentialRef 变更）时覆写即跟随） */
  static async attachCaseCredential(
    caseId: number,
    userId: number,
    credentialId: number,
  ): Promise<void> {
    const owned = await prisma.testCase.findFirst({
      where: { id: caseId, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error(`uitest case ${caseId} not found`);
    }
    await prisma.testCase.update({
      where: { id: caseId },
      data: { credentialId },
    });
  }

  // —— 中心用例库缓存行（四期 spec 2026-11-28 §3，T4 发布/拉取/同步消费）
  // ————————————————————————————————————————————————
  // 本地行以 centralId 标记归属（非空=已发布/已拉取，R69 只读强制在
  // updateCase/deleteCase）；拉取/同步的落库不经 updateCase（否则被
  // R69 自拦）——upsertCentralCache 直写。凭据引用永不出桌面：拉取
  // 建行 credentialId/storageStateRelPath 恒 null（凭据不在中心载荷）

  /** 拉取/同步落库（R68 幂等双用途，T4 编排调用）：按
   *  userId+workspaceId+centralId 三键查（workspace 收窄，评审 Important
   *  I1 轮 2026-11-29：两键查径会跨工作空间命中不可见行静默刷新）——
   *  无则新建本地只读缓存行（enabled=true、credentialId=null、
   *  storageStateRelPath=null、centralId 挂接、挂当前 workspace）；有则
   *  仅刷新中心权威六字段 name/baseUrl/description/stepsJson/tagsJson/
   *  configJson（EN1 工程版批 1 入权威集——载荷缺席归一 null=全缺省，
   *  Task 0 兼容定案）——id（引用稳定）、enabled/credentialId/
   *  storageStateRelPath/centralId 等本地字段不动。直写不经 updateCase
   *  （R69 会自拦）；清基线照 updateCase R29 同一单点惯例（同轮评审
   *  Important I1）：刷新 stepsJson 值变更时先清该用例基线目录再落库——
   *  中心同步步骤重排/增删后旧基线 stepIndex 对位失义，不清则视觉比对
   *  幻影失败/假通过；configJson 变更不清（基线绑定步骤结构，vars 类
   *  配置变更不清——EN1）。
   *  并发兜底（P2-2，v18 唯一索引 (userId, workspaceId, centralId)）：
   *  同键并发拉取双 create 的竞态由 P2002 唯一冲突捕获转重查（同键
   *  findExisting 必命中冲突行——冲突三列全等非空）——后到方转就地刷新，
   *  恰一行（upsertCredentialFromTeam 评审 F-2 同构防线）；索引含
   *  workspaceId：同 userId 跨 workspace 各持副本合法（评审 I2），两键
   *  索引会误伤该语义且重查三键查不中冲突行。
   *  版本（DR 批1 Task 6，DR61/DR62）：建行即第 1 版、刷新内容变了才再加
   *  一版，来源都是 team（拉取与同步都是中心权威写进来）；内容没变的同步
   *  不产生版本——与随后的挂接凭据（attachCaseCredential）两次写只留一版。
   *  建行的 create 只 select id，第 1 版的快照用六字段载荷拼（与落库内容
   *  同源） */
  static async upsertCentralCache(
    userId: number,
    workspaceId: number,
    input: CentralCacheInput,
  ): Promise<{ caseId: number; created: boolean }> {
    const findExisting = () =>
      prisma.testCase.findFirst({
        where: { userId, workspaceId, centralId: input.centralId },
      });
    let existing = await findExisting();
    const sixFields = {
      name: input.name,
      baseUrl: input.baseUrl,
      description: input.description ?? null,
      stepsJson: input.stepsJson,
      tagsJson: input.tagsJson ?? null,
      configJson: input.configJson ?? null,
    };
    if (!existing) {
      try {
        const row = await prisma.testCase.create({
          data: {
            userId,
            workspaceId,
            ...sixFields,
            enabled: true,
            credentialId: null,
            storageStateRelPath: null,
            centralId: input.centralId,
          },
          select: { id: true },
        });
        await UitestRepo.recordVersion(
          { id: row.id, userId, version: 1, ...sixFields },
          "team",
        );
        return { caseId: row.id, created: true };
      } catch (cause) {
        if ((cause as { code?: string } | null)?.code !== "P2002") {
          throw cause;
        }
        existing = await findExisting();
        if (!existing) throw cause;
      }
    }
    // 清基线仅看 stepsJson（基线绑定步骤结构，vars 类配置变更不清——EN1）
    if (existing.stepsJson !== input.stepsJson) {
      await UitestRepo.clearBaselines(existing.id);
    }
    await UitestRepo.writeCaseContent(
      existing.id,
      sixFields,
      UitestRepo.contentChanged(existing, sixFields),
      "team",
    );
    return { caseId: existing.id, created: false };
  }

  /** 解除只读（R67 中心已删/撤回，T4 sync 404 与本地撤回消费）：
   *  centralId 置 null，行内容保留——恢复私有可编辑；他人/不存在同
   *  updateCase 口径 throw（不泄露存在性） */
  static async detachCentral(caseId: number, userId: number): Promise<void> {
    const owned = await prisma.testCase.findFirst({
      where: { id: caseId, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error(`uitest case ${caseId} not found`);
    }
    await prisma.testCase.update({
      where: { id: caseId },
      data: { centralId: null },
    });
  }

  /** 发布成功回填 centralId（R61，T4 编排通道消费）：归属校验后直写——
   *  不经 updateCase（其 patch 白名单无 centralId 键，且 R69 对已发布行
   *  拦编辑方向相反）；仅空→非空单方向（发布前置拦登录态/空 baseUrl）。
   *  重复挂接防线在本 repo（终审 M1）：已挂接行（centralId 非空且 ≠ 新值）
   *  再 attach → throw「已发布用例请勿重复发布」（覆写会孤儿化旧中心
   *  行——同一本地行重复发布/并发双通道竞态；本守卫前注释曾称「无重复
   *  挂接窗口」，实际无拦截） */
  static async attachCentral(
    caseId: number,
    userId: number,
    centralId: string,
  ): Promise<void> {
    const owned = await prisma.testCase.findFirst({
      where: { id: caseId, userId },
      select: { id: true, centralId: true },
    });
    if (!owned) {
      throw new Error(`uitest case ${caseId} not found`);
    }
    if (owned.centralId !== null && owned.centralId !== centralId) {
      throw new Error("已发布用例请勿重复发布");
    }
    await prisma.testCase.update({
      where: { id: caseId },
      data: { centralId },
    });
  }

  /** 失败步/screenshot 步产物：写 <root>/uitest/runs/<runId>/step-<n>.png，
   * 返回相对路径（正斜杠）供 testStepResult.screenshotPath 落库。
   * occurrence（EN3 平铺落表，Task 6）：同 index 第几次出现（0 基）——
   * loop/branch 子步 outcome 与父步同 index，重复 index 的截图按
   * step-<n>-<k>.png 加后缀防同名覆盖；缺省 0 文件名与既有
   * step-<n>.png 逐字节一致（无重复 index 的历史行为零变化） */
  static async saveStepScreenshot(
    runId: number,
    stepIndex: number,
    data: Buffer,
    rootDir?: string,
    occurrence = 0,
  ): Promise<string> {
    const fileName = `step-${stepIndex}${
      occurrence > 0 ? `-${occurrence}` : ""
    }.png`;
    UitestRepo.writeShot(
      path.join(rootDir ?? appDataHome(), "uitest", "runs", String(runId)),
      fileName,
      data,
    );
    return `uitest/runs/${runId}/${fileName}`;
  }

  /** 清该用例视觉基线目录（三期 R25/R29：uitest/baselines/<caseId>/，
   *  paths.uitestBaselinesDir 单点解析）：目录不存在静默（rmSync force，
   *  首跑前 updateCase 也会走到） */
  static async clearBaselines(caseId: number): Promise<void> {
    rmSync(path.join(uitestBaselinesDir(), String(caseId)), {
      recursive: true,
      force: true,
    });
  }

  /** 会话草稿域截图（T8 截图工具，preflight 裁定：run 尚不存在时落
   * session 子树）：写 <root>/uitest/session/<sessionId>/shot-<ts>.png */
  static async saveSessionScreenshot(
    sessionId: number,
    data: Buffer,
    rootDir?: string,
  ): Promise<string> {
    const fileName = `shot-${Date.now()}.png`;
    UitestRepo.writeShot(
      path.join(
        rootDir ?? appDataHome(),
        "uitest",
        "session",
        String(sessionId),
      ),
      fileName,
      data,
    );
    return `uitest/session/${sessionId}/${fileName}`;
  }

  /** 落盘共享：目录递归建（首截图自动造 runs/session 子树）+ 写 buffer */
  private static writeShot(dir: string, fileName: string, data: Buffer): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, fileName), data);
  }
}
