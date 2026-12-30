/**
 * 会话记录（transcript）桌面门面（TR 批，spec 2026-12-19 §4 / §6）：包 core
 * 投影器为聊天链路各写点提供统一入口，并承载桌面专属面——开关与保留期（option
 * `transcriptsEnabled` / `transcriptsRetention`）、目录（transcriptsDir）、工作空间 cwd、应用版本、
 * 导入落库与导出。
 * - 惰性：sessionTranscripts() 构造不触碰 electron / 磁盘；目录在开关
 *   确认开启后的首次写入才解析
 * - 不外抛：除用户显式动作（显示 / 导出 / 导入，以错误码拒绝——渲染层经
 *   mapIpcError 映射文案）外，全部公有方法自吞错，fire-and-forget 调用点
 *   零未处理拒绝
 * - 替身库兼容：prisma 缺记录面所需委托 = 视为关闭并缓存（既有单测的
 *   prisma 桩不被记录面污染）
 */
import { app, shell } from "electron";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import type { HookTranscriptInput } from "@tianshu/core/hooks";
import {
  DEFAULT_TRANSCRIPT_RETENTION,
  parseTranscriptImport,
  parseTranscriptRetention,
  SessionTranscriptProjector,
  TRANSCRIPT_IMPORT_MAX_BYTES,
  TRANSCRIPT_MESSAGE_SELECT,
  type CompactRecordTrigger,
  type ImportedMessage,
  type SubagentStatus,
  type SyncOptions,
  type TranscriptDb,
  type TranscriptImport,
  type TranscriptImportError,
  type TranscriptImportResult,
  type TranscriptRetentionParse,
  type TranscriptTurnHooks,
  type TruncateInput,
} from "@tianshu/core/session-transcript";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { transcriptsDir } from "../../../commons/paths";
import {
  getAppOptionMap,
  OPTION_NAMES,
  parseBoolOption,
} from "../../app-settings/option-store";
import type {
  SessionMode,
  SessionRecord,
} from "../../../../src-react/domains/ai/api/session.api";
import {
  DEFAULT_SESSION_TITLE,
  inheritedModelId,
  ownedAssistantId,
  ownedWorkspaceId,
  toSessionRecord,
  type SessionRow,
} from "./session-record";
import { emitSessionChanged } from "./session-change-bus";

const SUBAGENT_REPORT_LIMIT = 4000;

/** 导入事务超时（交互式事务缺省 5 秒——大 blocks 的长会话可能被取消） */
const IMPORT_TX_TIMEOUT_MS = 30_000;

/** 导入解析错误 → 错误码（登记于 @tianshu/protocol：坏行码与体积码在前缀式
 *  码表、消息带行号 / 体积尾参；其余三码精确匹配） */
const IMPORT_ERROR_OF: Record<TranscriptImportError, string> = {
  NOT_TRANSCRIPT: "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
  UNSUPPORTED_SCHEMA: "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA",
  CORRUPT_LINES: "TRANSCRIPT_IMPORT_CORRUPT_LINES",
  EMPTY: "TRANSCRIPT_IMPORT_EMPTY",
  TOO_LARGE: "TRANSCRIPT_IMPORT_TOO_LARGE",
};

/** 成员派发收敛事件（dispatch-member-tool 的 DispatchMemberDoneEvent 同形） */
export interface SubagentEventInput {
  memberId: string;
  memberName: string;
  task: string;
  round: number;
  status: SubagentStatus;
  report?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs: number;
}

/** hook 运行行的门面入参（信封由投影器补）——单源在 @tianshu/core/hooks（纯
 *  类型导入，运行时零依赖边）；此处 re-export 保既有导入方 */
export type { HookTranscriptInput };

export interface SessionTranscriptDeps {
  /** 记录目录（惰性——首次真正要写才解析；生产 = transcriptsDir()） */
  dir: () => string;
  db: TranscriptDb;
  isEnabled: () => Promise<boolean>;
  sessionCwd: (workspaceId: number | null) => Promise<string | null>;
  appVersion: () => string;
  warn?: (message: string, error: unknown) => void;
  now?: () => Date;
}

// ---------- 单例装配 ----------

type TranscriptPrisma = Pick<
  typeof prisma,
  "option" | "session" | "message" | "workspace" | "assistant"
>;

/** prisma 是否具备记录面所需委托（替身库 / 窄桩缺席 = 记录面关闭） */
export function hasTranscriptDelegates(db: unknown): boolean {
  if (typeof db !== "object" || db === null) {
    return false;
  }
  const record = db as Record<string, Record<string, unknown> | undefined>;
  const has = (delegate: string, method: string): boolean =>
    typeof record[delegate]?.[method] === "function";
  return [
    has("option", "findMany"),
    has("session", "findUnique"),
    has("session", "findMany"),
    has("session", "findFirst"),
    has("message", "findMany"),
  ].every(Boolean);
}

/** 记录面两项设置的单次读值（RM 批：开关之外并读保留期——一次库读两项） */
interface TranscriptSettings {
  enabled: boolean;
  /** malformed：保留期行在场但不可解析（已按关闭处理，调用方告警） */
  retention: TranscriptRetentionParse;
}

/** 读失败 / 替身库缺委托时的取值：全关（malformed=false——不是配置坏了） */
const CLOSED_SETTINGS: TranscriptSettings = {
  enabled: false,
  retention: {
    retention: { enabled: false, days: DEFAULT_TRANSCRIPT_RETENTION.days },
    malformed: false,
  },
};

let settingsCache: TranscriptSettings | undefined;
let settingsRead: Promise<TranscriptSettings> | null = null;
let settingsGeneration = 0;
/** 保留期配置不可解析只告警一次（读值有缓存；设置重写后允许再告警一次） */
let retentionMalformedWarned = false;

/** 记录面设置（开关 / 保留期）写入后调用（settings:set）：丢弃读值缓存，下次使用重读 */
export function invalidateTranscriptSettings(): void {
  settingsCache = undefined;
  settingsRead = null;
  settingsGeneration += 1;
  retentionMalformedWarned = false;
}

/** option 行 → 两项设置（开关缺省开；保留期行缺席 = 缺省）；读值期间世代未变才落缓存
 *  （写入竞争防串值） */
function settingsOfMap(
  generation: number,
  map: Map<string, string>,
): TranscriptSettings {
  const settings: TranscriptSettings = {
    enabled: parseBoolOption(map.get(OPTION_NAMES.transcriptsEnabled), true),
    retention: parseTranscriptRetention(
      map.get(OPTION_NAMES.transcriptsRetention),
    ),
  };
  if (generation === settingsGeneration) {
    settingsCache = settings;
  }
  return settings;
}

/** 发起一次设置读：读失败本次按全关、不缓存（读后即弃） */
function startSettingsRead(): Promise<TranscriptSettings> {
  const generation = settingsGeneration;
  const read: Promise<TranscriptSettings> = getAppOptionMap(prisma.option, [
    OPTION_NAMES.transcriptsEnabled,
    OPTION_NAMES.transcriptsRetention,
  ])
    .then((map) => settingsOfMap(generation, map))
    .catch(() => CLOSED_SETTINGS)
    .finally(() => {
      if (settingsRead === read) {
        settingsRead = null;
      }
    });
  settingsRead = read;
  return read;
}

/** 读记录面设置：替身库缺委托 = 全关并缓存；读失败本次按全关、不缓存 */
async function readTranscriptSettings(): Promise<TranscriptSettings> {
  if (settingsCache) {
    return settingsCache;
  }
  if (!hasTranscriptDelegates(prisma)) {
    settingsCache = CLOSED_SETTINGS;
    return settingsCache;
  }
  return settingsRead ?? startSettingsRead();
}

/** 读记录开关（缺省开）：两项设置同一次读值 */
async function readTranscriptEnabled(): Promise<boolean> {
  return (await readTranscriptSettings()).enabled;
}

/** Prisma 委托 → 投影器库访问面（调用期才解引用委托——替身库缺委托不炸） */
function transcriptDbOf(db: TranscriptPrisma): TranscriptDb {
  return {
    session: {
      findUnique: (args) => db.session.findUnique(args),
      findMany: (args) => db.session.findMany(args),
    },
    message: {
      // select 钉 core 单源的八列（message 表日后加列不读放大）
      findMany: (args) =>
        db.message.findMany({ ...args, select: TRANSCRIPT_MESSAGE_SELECT }),
      findIds: (args) =>
        db.message.findMany({
          where: args.where,
          select: { id: true },
          orderBy: { id: "asc" },
        }),
    },
  };
}

export async function workspaceDirectoryOf(
  workspaceId: number | null,
): Promise<string | null> {
  if (workspaceId === null) {
    return null;
  }
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  // 纯空白视同未配置（与 hook 面 / 组装面同口径）；非空白原样返回——不做
  // 规范化，记录值形态不变
  // 桌面 hook 面（hook-service 的 hookCwdOf）经同一函数取目录：纯空白此前
  // 得到规范化后的空白路径，现为 null
  return row?.directoryPath?.trim() ? row.directoryPath : null;
}

let singleton: SessionTranscriptService | null = null;

/** 桌面门面单例（惰性：构造不触碰 electron / 磁盘） */
export function sessionTranscripts(): SessionTranscriptService {
  if (!singleton) {
    singleton = new SessionTranscriptService({
      dir: transcriptsDir,
      db: transcriptDbOf(prisma),
      isEnabled: readTranscriptEnabled,
      sessionCwd: workspaceDirectoryOf,
      appVersion: () => app.getVersion(),
      warn: (message, error) => {
        try {
          Log.warn(message, error);
        } catch {
          // 宿主 logger 抛错不得外溢（core 投影器同款纪律）
        }
      },
    });
  }
  return singleton;
}

// ---------- 导入落库 ----------

/** 导入回填的压缩态（会话 update 的压缩四列；保留窗口两列见 CH11） */
type ImportedCompaction = {
  summary: string | null;
  compactedUpToId: number | null;
  compactedKeptFromId: number | null;
  compactedKeptToId: number | null;
};

interface ImportClient {
  session: {
    create(args: {
      data: {
        workspaceId: number;
        userId: number;
        title?: string;
        mode: SessionMode;
        assistantId?: number;
        currentModelId?: number;
        lastMessageAt?: Date;
      };
    }): Promise<{ id: number }>;
    update(args: {
      where: { id: number };
      data: ImportedCompaction;
    }): Promise<unknown>;
    findUnique(args: { where: { id: number } }): Promise<SessionRow | null>;
  };
  message: {
    createMany(args: {
      data: Array<Record<string, unknown>>;
    }): Promise<{ count: number }>;
    findMany(args: {
      where: { sessionId: number };
      orderBy: { id: "asc" };
      select: { id: true };
    }): Promise<Array<{ id: number }>>;
  };
}

/** 坏行拒绝：码带行号尾参（spec §4.6「坏行超过 0 即拒绝并报行号」；码在
 *  前缀式码表，渲染层把行号作为插值呈现） */
function corruptLinesError(detail: string): Error {
  return new Error(`${IMPORT_ERROR_OF.CORRUPT_LINES}: ${detail}`);
}

/** 导入体积上限的用户可见标签（由真源 TRANSCRIPT_IMPORT_MAX_BYTES 派生） */
const IMPORT_MAX_LABEL = `${TRANSCRIPT_IMPORT_MAX_BYTES / 1024 / 1024} MiB`;

/** 超限拒绝：码带上限尾参（前缀式码表，渲染层把上限作为插值呈现） */
function tooLargeError(): Error {
  return new Error(`${IMPORT_ERROR_OF.TOO_LARGE}: ${IMPORT_MAX_LABEL}`);
}

/** 导入解析拒绝 → 错误（坏行码带行号、体积码带上限尾参；其余裸码精确匹配） */
function importRejectOf(
  rejected: Extract<TranscriptImportResult, { ok: false }>,
): Error {
  if (rejected.error === "CORRUPT_LINES") {
    return corruptLinesError(rejected.detail ?? "");
  }
  if (rejected.error === "TOO_LARGE") {
    return tooLargeError();
  }
  return new Error(IMPORT_ERROR_OF[rejected.error]);
}

/** 消息 createdAt → Date：坏值即坏行，报其所在记录文件行号 */
function createdAtOf(message: ImportedMessage): Date {
  const createdAt = new Date(message.createdAt);
  if (Number.isNaN(createdAt.getTime())) {
    throw corruptLinesError(String(message.line));
  }
  return createdAt;
}

/** 消息级 assistantId 只对允许集内的 id 带入，其余置空（不写入该键） */
function messageDataOf(
  sessionId: number,
  message: ImportedMessage,
  allowedAssistants: ReadonlySet<number>,
) {
  return {
    sessionId,
    role: message.role,
    blocks: message.blocks,
    createdAt: createdAtOf(message),
    ...(message.assistantId !== null &&
    allowedAssistants.has(message.assistantId)
      ? { assistantId: message.assistantId }
      : {}),
    ...(message.error !== null ? { error: message.error } : {}),
    ...(message.durationMs !== null ? { durationMs: message.durationMs } : {}),
  };
}

function importMode(mode: string | null): SessionMode {
  return mode === "ask" || mode === "plan" ? mode : "agent";
}

function importTitle(title: string): string | undefined {
  const trimmed = title.trim();
  return trimmed === "" || trimmed === DEFAULT_SESSION_TITLE
    ? undefined
    : trimmed;
}

/** 导入消息最晚 createdAt（侧栏排序回填；坏值即坏行，空会话 undefined） */
function latestCreatedAtOf(messages: ImportedMessage[]): Date | undefined {
  let latest: Date | undefined;
  for (const message of messages) {
    const createdAt = createdAtOf(message);
    if (!latest || createdAt > latest) {
      latest = createdAt;
    }
  }
  return latest;
}

/** 事务前算定、随入参下发事务体的三项（事务内不再触达全局 prisma） */
interface ImportPrerequisites {
  /** 会话级助手（文件声明且归属通过）；未声明或不通过为 null */
  assistantId: number | null;
  /** 消息级允许带入的助手 id 集 */
  allowedAssistants: ReadonlySet<number>;
  /** 新会话继承的模型（同空间最近一次选择） */
  currentModelId: number | undefined;
}

interface ImportTransactionInput extends ImportPrerequisites {
  userId: number;
  workspaceId: number;
  value: TranscriptImport;
}

/** 事务内建会话行（标题 / 模式归一；模型继承在事务前算定） */
async function createImportedSession(
  tx: ImportClient["session"],
  input: ImportTransactionInput,
  lastMessageAt: Date | undefined,
): Promise<{ id: number }> {
  const { userId, workspaceId, value, assistantId } = input;
  return tx.create({
    data: {
      workspaceId,
      userId,
      title: importTitle(value.title),
      mode: importMode(value.mode),
      currentModelId: input.currentModelId,
      ...(lastMessageAt ? { lastMessageAt } : {}),
      ...(assistantId !== null ? { assistantId } : {}),
    },
  });
}

/** 按原 id 升序写消息并取新 id 升序表（计数不符即失败） */
async function importMessages(
  tx: ImportClient["message"],
  sessionId: number,
  messages: ImportedMessage[],
  allowedAssistants: ReadonlySet<number>,
): Promise<number[]> {
  const data = messages.map((message) =>
    messageDataOf(sessionId, message, allowedAssistants),
  );
  const created = await tx.createMany({ data });
  const rows = await tx.findMany({
    where: { sessionId },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (created.count !== data.length || rows.length !== data.length) {
    throw new Error("TRANSCRIPT_IMPORT_FAILED");
  }
  return rows.map((row) => row.id);
}

/** 原 id → 新 id（映射不到回 null） */
function mappedIdOf(
  newIdOf: ReadonlyMap<number, number>,
  originalId: number | null,
): number | null {
  return originalId === null ? null : (newIdOf.get(originalId) ?? null);
}

/** 压缩点经新 id 映射回填（非活链成员 → 压缩态丢弃）；保留窗口两端同样
 *  经新 id 映射，任一端映射不到即两端都置 null（不写半截窗口） */
function importedCompaction(
  value: TranscriptImport,
  newIds: number[],
): ImportedCompaction {
  const newIdOf = new Map<number, number>(
    value.messages.map((message, i) => [message.originalId, newIds[i]]),
  );
  const compactedUpToId = mappedIdOf(newIdOf, value.compactedUpToOriginalId);
  const keptFromId = mappedIdOf(newIdOf, value.compactedKeptFromOriginalId);
  const keptToId = mappedIdOf(newIdOf, value.compactedKeptToOriginalId);
  const windowIntact = keptFromId !== null && keptToId !== null;
  return {
    summary: compactedUpToId === null ? null : value.summary,
    compactedUpToId,
    compactedKeptFromId: windowIntact ? keptFromId : null,
    compactedKeptToId: windowIntact ? keptToId : null,
  };
}

/** 事务体：建会话 → 按原 id 升序写消息（保留 createdAt）→ 压缩态（压缩点与
 *  保留窗口两端）经新 id 映射回填 */
async function importTransaction(
  tx: ImportClient,
  input: ImportTransactionInput,
): Promise<SessionRow | null> {
  const lastMessageAt = latestCreatedAtOf(input.value.messages);
  const session = await createImportedSession(tx.session, input, lastMessageAt);
  const newIds = await importMessages(
    tx.message,
    session.id,
    input.value.messages,
    input.allowedAssistants,
  );
  await tx.session.update({
    where: { id: session.id },
    data: importedCompaction(input.value, newIds),
  });
  return tx.session.findUnique({ where: { id: session.id } });
}

/** 消息级助手允许集：会话级声明了助手但归属不过 → 消息级一并置空（TR-T6
 *  修复轮 F6 裁定）；否则消息级非空 id 去重后逐个过归属查询——
 *  message.assistantId 无外键，不校验会让指向他人助手的 id 入库 */
async function allowedMessageAssistants(
  userId: number,
  value: TranscriptImport,
  sessionAssistantId: number | null,
): Promise<Set<number>> {
  if (value.assistantId !== null && sessionAssistantId === null) {
    return new Set<number>();
  }
  const candidates = value.messages
    .map((message) => message.assistantId)
    .filter((id): id is number => id !== null);
  const allowed = new Set<number>();
  for (const id of new Set(candidates)) {
    const owned = await ownedAssistantId(prisma, id, userId);
    if (owned !== null) {
      allowed.add(owned);
    }
  }
  return allowed;
}

/** 事务前的归属校验与模型继承（均走全局 prisma、在事务外完成） */
async function importPrerequisites(
  userId: number,
  workspaceId: number,
  value: TranscriptImport,
): Promise<ImportPrerequisites> {
  const assistantId = await ownedAssistantId(prisma, value.assistantId, userId);
  const allowedAssistants = await allowedMessageAssistants(
    userId,
    value,
    assistantId,
  );
  const currentModelId = await inheritedModelId(prisma, workspaceId, userId);
  return { assistantId, allowedAssistants, currentModelId };
}

/** 归属校验（事务前）→ 事务内活链重建（新会话行回读；事务内失败上抛）。
 *  事务超时显式放宽：Prisma 交互式事务缺省 5 秒，大 blocks 的长会话可能被取消 */
async function importedSessionRow(
  userId: number,
  workspaceId: number,
  value: TranscriptImport,
): Promise<SessionRow | null> {
  const prerequisites = await importPrerequisites(userId, workspaceId, value);
  return prisma.$transaction(
    (tx) =>
      importTransaction(tx as unknown as ImportClient, {
        userId,
        workspaceId,
        value,
        ...prerequisites,
      }),
    { timeout: IMPORT_TX_TIMEOUT_MS },
  );
}

// ---------- 门面 ----------

/** 门面入参 → 记录事件（报告截 4000 字符；可选字段缺省不落） */
function subagentEventRecord(event: SubagentEventInput) {
  return {
    type: "subagent" as const,
    memberId: event.memberId,
    memberName: event.memberName,
    task: event.task,
    round: event.round,
    status: event.status,
    ...(event.report !== undefined
      ? { report: event.report.slice(0, SUBAGENT_REPORT_LIMIT) }
      : {}),
    ...(event.inputTokens !== undefined
      ? { inputTokens: event.inputTokens }
      : {}),
    ...(event.outputTokens !== undefined
      ? { outputTokens: event.outputTokens }
      : {}),
    durationMs: event.durationMs,
  };
}

/** 导出缺省文件名：<安全化标题>-<sessionId>.jsonl（按码点截断防切断代理对）。
 *  先删不可见的双向控制符与零宽字符（U+061C、U+200B–200F、U+2028–202E、
 *  U+2060–206F）——文件名里看不见，却能改写显示顺序 / 伪装扩展名。
 *  与 media-export 的 sanitizeSaveName 同属文件名清洗但面向不同：那边防目录
 *  注入（取 basename + 剔除跨平台非法字符 + 改写为 mime 扩展名），这边面向
 *  人读的标题——把 Windows 非法字符（\ / : * ? " < > |）与 U+0000–U+001F
 *  控制字符统一改写为 _（而非剔除，保留词界）并折叠空白 */
export function safeExportName(title: string, sessionId: number): string {
  const safe = Array.from(
    title
      // 先删不可见的双向控制符与零宽字符（U+061C、U+200B–200F、U+2028–
      // 202E、U+2060–206F）——文件名里看不见，却能改写显示顺序 / 伪装扩展名
      .replace(/[\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, "")
      // eslint-disable-next-line no-control-regex -- \u0000-\u001f 有意：文件名清控制字符
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, 60)
    .join("");
  return `${safe || "session"}-${sessionId}.jsonl`;
}

export class SessionTranscriptService {
  private readonly deps: SessionTranscriptDeps;
  private projector: SessionTranscriptProjector | null = null;
  /** 关态期间记下的改写待办（会话 → 消息 id 集）：纯内存、不解析目录；
   *  任一入口通过 guard 时冲刷进投影器的 dirty 表并清空 */
  private readonly pendingRewritten = new Map<number, Set<number>>();

  constructor(deps: SessionTranscriptDeps) {
    this.deps = deps;
  }

  /** 投影器惰性构造：首次真正要写才解析目录（生产 = transcriptsDir()） */
  private projectorOf(): SessionTranscriptProjector {
    if (!this.projector) {
      const { db, appVersion, isEnabled, sessionCwd, warn, now } = this.deps;
      this.projector = new SessionTranscriptProjector({
        dir: this.deps.dir(),
        db,
        appVersion,
        isEnabled,
        sessionCwd,
        ...(warn ? { warn } : {}),
        ...(now ? { now } : {}),
      });
    }
    return this.projector;
  }

  /** 告警兜底：宿主 logger 自身抛错不得外溢（core 投影器同款） */
  private safeWarn(message: string, error: unknown): void {
    try {
      this.deps.warn?.(message, error);
    } catch {
      // logger 抛错不影响「永不拒绝」
    }
  }

  /** 统一兜底：开关关或任何异常 → 返回 fallback（记录面永不阻塞主链路）。
   *  开关开启后、执行动作之前，把关态期间记下的改写待办补登记进投影器 */
  private async guard<T>(
    fallback: T,
    task: (projector: SessionTranscriptProjector) => Promise<T>,
  ): Promise<T> {
    try {
      if (!(await this.deps.isEnabled())) {
        return fallback;
      }
      const projector = this.projectorOf();
      await this.flushPendingRewritten(projector);
      return await task(projector);
    } catch (error) {
      this.safeWarn("[transcript] 桌面门面失败", error);
      return fallback;
    }
  }

  /** 改写待办登记（无论开关状态）：重开后同步才能把这条消息以 rev+1 重录 */
  private noteRewritten(sessionId: number, messageId: number): void {
    this.mergePendingRewritten(sessionId, new Set([messageId]));
  }

  /** 待办并入当前会话的集合（无则建） */
  private mergePendingRewritten(sessionId: number, batch: Set<number>): void {
    const pending = this.pendingRewritten.get(sessionId) ?? new Set<number>();
    for (const messageId of batch) {
      pending.add(messageId);
    }
    this.pendingRewritten.set(sessionId, pending);
  }

  /** 待办冲刷进投影器（逐会话）：先把集合从表里摘下再 await——冲刷在途的
   *  新登记落进新集合，不被结算后的删除误清；登记失败把这批并回当前待办后
   *  上抛（落 guard 兜底、待办保留） */
  private async flushPendingRewritten(
    projector: SessionTranscriptProjector,
  ): Promise<void> {
    for (const sessionId of [...this.pendingRewritten.keys()]) {
      const batch = this.pendingRewritten.get(sessionId);
      if (!batch) {
        continue;
      }
      this.pendingRewritten.delete(sessionId);
      try {
        await projector.markDirty(sessionId, [...batch]);
      } catch (error) {
        this.mergePendingRewritten(sessionId, batch);
        throw error;
      }
    }
  }

  /** await 同步后返回记录文件绝对路径（显示 / 导出 / hook 取 transcript_path） */
  sync(sessionId: number, opts?: SyncOptions): Promise<string | null> {
    return this.guard(null, (projector) => projector.sync(sessionId, opts));
  }

  /** 消息落库触发点（fire-and-forget）：文件已在才追加 */
  touch(sessionId: number): Promise<void> {
    return this.guard(undefined, (projector) => projector.touch(sessionId));
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    if (input.rewrittenMessageId !== undefined) {
      this.noteRewritten(sessionId, input.rewrittenMessageId);
    }
    return this.guard(undefined, (projector) =>
      projector.recordTruncate(sessionId, input),
    );
  }

  /** 压缩态变更（fire-and-forget）：同步并携显式 trigger */
  recordCompact(
    sessionId: number,
    trigger: CompactRecordTrigger,
  ): Promise<void> {
    return this.guard(undefined, async (projector) => {
      await projector.sync(sessionId, { compactTrigger: trigger });
    });
  }

  /** 回合起止钩子（注入编排器 StreamDeps.transcript） */
  turnHooks(): TranscriptTurnHooks {
    return {
      turnStart: (sessionId, input) =>
        this.guard(undefined, (projector) =>
          projector.turnStart(sessionId, input),
        ),
      turnEnd: (sessionId, input) =>
        this.guard(undefined, (projector) =>
          projector.turnEnd(sessionId, input),
        ),
    };
  }

  /** 编排器收尾面之外的异常逃逸：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.turnInterrupted(sessionId, errorMessage),
    );
  }

  /** 成员派发收敛 → subagent 行（报告截 4000 字符） */
  recordSubagentEvent(
    sessionId: number,
    event: SubagentEventInput,
  ): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.appendEvent(sessionId, subagentEventRecord(event)),
    );
  }

  /** hook 运行留痕（HK 批 spec §4.3）：每次运行一行 hook——门面自吞错；
   *  开关关 / 替身库缺委托即缺席 */
  recordHookEvent(
    sessionId: number,
    event: HookTranscriptInput,
  ): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.appendEvent(sessionId, { type: "hook", ...event }),
    );
  }

  /** 记录文件已在场的绝对路径（hook 载荷 transcript_path）：关闭 / 未建 /
   *  不可用返回 null——不触发同步、不建文件 */
  async existingFilePath(sessionId: number): Promise<string | null> {
    try {
      if (!(await this.deps.isEnabled())) {
        return null;
      }
      const filePath = this.projectorOf().pathOf(sessionId);
      return existsSync(filePath) ? filePath : null;
    } catch {
      return null;
    }
  }

  /** 删会话即删文件：清理非写入，不受开关约束（替身库缺委托即缺席短路）；
   *  该会话关态期间的改写待办同时作废 */
  async remove(sessionIds: readonly number[]): Promise<void> {
    for (const sessionId of sessionIds) {
      this.pendingRewritten.delete(sessionId);
    }
    if (!hasTranscriptDelegates(prisma)) {
      return;
    }
    try {
      await this.projectorOf().remove(sessionIds);
    } catch (error) {
      this.safeWarn("[transcript] 记录文件删除失败", error);
    }
  }

  /** 启动清扫：删库里已无的会话文件——清理非写入，不受开关约束（同 remove） */
  async sweepOrphans(): Promise<number> {
    if (!hasTranscriptDelegates(prisma)) {
      return 0;
    }
    try {
      return await this.projectorOf().sweepOrphans();
    } catch (error) {
      this.safeWarn("[transcript] 孤儿清扫失败", error);
      return 0;
    }
  }

  /** 保留期清扫（RM 批，spec 2026-12-22 §4.2）：删最后写入早于保留期的记录文件——
   *  清理非写入，不受开关约束（同 sweepOrphans）；保留期关闭或不可解析返回 0 */
  async sweepExpired(): Promise<number> {
    return (await this.sweepExpiredWithInfo()).removed;
  }

  /** 上一方法的带信息形态（定时器与设置通道经 runRetentionSweep 消费）：一并
   *  带出生效天数（关闭 / 不可解析为 null）——归一只做一次，不为记日志再读一遍 */
  async sweepExpiredWithInfo(): Promise<{
    removed: number;
    days: number | null;
  }> {
    if (!hasTranscriptDelegates(prisma)) {
      return { removed: 0, days: null };
    }
    try {
      const days = await this.retentionDays();
      return days === null
        ? { removed: 0, days: null }
        : { removed: await this.projectorOf().sweepExpired(days), days };
    } catch (error) {
      this.safeWarn("[transcript] 保留期清扫失败", error);
      return { removed: 0, days: null };
    }
  }

  /** 记录目录（清扫日志用；与投影器构造同源——deps.dir()） */
  directory(): string {
    return this.deps.dir();
  }

  /** 生效的保留天数：关闭 / 不可解析返回 null（不可解析只告警一次） */
  private async retentionDays(): Promise<number | null> {
    const { retention, malformed } = (await readTranscriptSettings()).retention;
    if (malformed && !retentionMalformedWarned) {
      retentionMalformedWarned = true;
      this.safeWarn(
        "[transcript] 记录文件保留期配置不可解析，按关闭处理（不清扫）",
        new Error(`bad option row: ${OPTION_NAMES.transcriptsRetention}`),
      );
    }
    return retention.enabled ? retention.days : null;
  }

  /** 导出缺省文件名：<安全化标题>-<sessionId>.jsonl（await 同步——与库一致） */
  async exportFileName(sessionId: number, userId: number): Promise<string> {
    const { title } = await this.pathForUser(sessionId, userId);
    return safeExportName(title, sessionId);
  }

  /** 在系统文件管理器中显示会话记录文件 */
  async reveal(sessionId: number, userId: number): Promise<void> {
    const { file } = await this.pathForUser(sessionId, userId);
    try {
      shell.showItemInFolder(file);
    } catch {
      throw new Error("TRANSCRIPT_UNAVAILABLE");
    }
  }

  /** 导出：await 同步后原子复制到用户选定的路径（临时文件 + rename） */
  async exportToFile(
    sessionId: number,
    userId: number,
    targetPath: string,
  ): Promise<void> {
    const { file } = await this.pathForUser(sessionId, userId);
    await this.copyAtomically(file, targetPath);
  }

  /** 原子导出：同目录临时文件 + rename；失败清理临时文件并抛错误码 */
  private async copyAtomically(
    file: string,
    targetPath: string,
  ): Promise<void> {
    const temp = `${targetPath}.${process.pid}.tmp`;
    try {
      await fs.copyFile(file, temp);
      await fs.rename(temp, targetPath);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => undefined);
      throw this.exportFailed(error);
    }
  }

  /** 用户显式动作的共用前置：开关开 + 会话归属 + 同步成功 → 文件路径与标题 */
  private async pathForUser(
    sessionId: number,
    userId: number,
  ): Promise<{ file: string; title: string }> {
    if (!(await this.deps.isEnabled().catch(() => false))) {
      throw new Error("TRANSCRIPT_DISABLED");
    }
    const title = await this.ownedSessionTitle(sessionId, userId);
    return { file: await this.syncedPathOf(sessionId), title };
  }

  /** 会话归属查询：不在 / 他人会话 → SESSION_NOT_FOUND；库异常 → 映射错误码 */
  private async ownedSessionTitle(
    sessionId: number,
    userId: number,
  ): Promise<string> {
    let owned: { title: string } | null;
    try {
      owned = await prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, title: true },
      });
    } catch (error) {
      throw this.unavailable(error);
    }
    if (!owned) {
      throw new Error("SESSION_NOT_FOUND");
    }
    return owned.title;
  }

  /** 同步并取路径：先把关态期间的改写待办补登记（导出 / 显示的文件须与库
   *  一致——显式动作不经 guard）；目录解析 / 同步异常 → 映射错误码；同步
   *  不可用同报错 */
  private async syncedPathOf(sessionId: number): Promise<string> {
    let file: string | null;
    try {
      const projector = this.projectorOf();
      await this.flushPendingRewritten(projector);
      file = await projector.sync(sessionId);
    } catch (error) {
      throw this.unavailable(error);
    }
    if (!file) {
      throw new Error("TRANSCRIPT_UNAVAILABLE");
    }
    return file;
  }

  /** 显示 / 导出路径的统一错误码：先告警原始错误再抛（排障留痕） */
  private unavailable(error: unknown): Error {
    this.safeWarn("[transcript] 显示/导出前置失败", error);
    return new Error("TRANSCRIPT_UNAVAILABLE");
  }

  /** 导出失败的统一错误码：先告警原始错误再抛（排障留痕） */
  private exportFailed(error: unknown): Error {
    this.safeWarn("[transcript] 记录文件导出失败", error);
    return new Error("TRANSCRIPT_EXPORT_FAILED");
  }

  /** 导入路径统一错误码：已是 TRANSCRIPT_IMPORT_* 码原样上抛；其余先告警再映射 */
  private importFailed(error: unknown): Error {
    if (
      error instanceof Error &&
      error.message.startsWith("TRANSCRIPT_IMPORT_")
    ) {
      return error;
    }
    this.safeWarn("[transcript] 会话记录导入失败", error);
    return new Error("TRANSCRIPT_IMPORT_FAILED");
  }

  /** 导入：校验 → 活链重建为当前用户指定空间下的新会话 → 新会话生成自己的记录 */
  async importFromFile(
    userId: number,
    workspaceId: number,
    filePath: string,
  ): Promise<SessionRecord> {
    // 体积前置闸（按文件字节）：超限不读入不解析（纯函数入口另有按字符数的
    // 兜底——两端同码 TOO_LARGE，尾参同源 IMPORT_MAX_LABEL）
    const { size } = await fs.stat(filePath).catch((error: unknown) => {
      throw this.importFailed(error);
    });
    if (size > TRANSCRIPT_IMPORT_MAX_BYTES) {
      throw tooLargeError();
    }
    const text = await fs.readFile(filePath, "utf8").catch((error: unknown) => {
      throw this.importFailed(error);
    });
    const parsed = parseTranscriptImport(text);
    if (!parsed.ok) {
      throw importRejectOf(parsed);
    }
    return this.persistImport(userId, workspaceId, parsed.value);
  }

  /** 导入目标工作空间归属：校验不过（不存在/非本人）→ 先告警原始错误再
   *  映射 TRANSCRIPT_IMPORT_FAILED（WORKSPACE_NOT_FOUND 不在词表，渲染
   *  层无法映射——控制器裁定 2026-12-20）；查询异常同映射 */
  private async ownedImportWorkspace(
    userId: number,
    workspaceId: number,
  ): Promise<void> {
    let owned: number | null;
    try {
      owned = await ownedWorkspaceId(prisma, workspaceId, userId);
    } catch (error) {
      throw this.importFailed(error);
    }
    if (owned === null) {
      throw this.importFailed(new Error("WORKSPACE_NOT_FOUND"));
    }
  }

  private async persistImport(
    userId: number,
    workspaceId: number,
    value: TranscriptImport,
  ): Promise<SessionRecord> {
    await this.ownedImportWorkspace(userId, workspaceId);
    let row: SessionRow | null;
    try {
      row = await importedSessionRow(userId, workspaceId, value);
    } catch (error) {
      throw this.importFailed(error);
    }
    if (!row) {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    }
    emitSessionChanged();
    void this.sync(row.id, { origin: "import" });
    return toSessionRecord(row);
  }
}

// ---------- 保留期清扫调度（RM5） ----------

/** 保留期清扫间隔：每天一次（桌面是常驻进程；文件过期最多晚一天被删） */
export const RETENTION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** info 日志兜底：宿主 logger 抛错不得外溢（同门面 safeWarn 纪律） */
function logInfo(message: string): void {
  try {
    Log.info(message);
  } catch {
    // logger 抛错不影响调用方
  }
}

/** 跑一次保留期清扫；有删除才记日志（写后立即清扫亦经此——spec §4.3）。
 *  days 为 null（关闭 / 不可解析）时清扫不会删文件，不会走到日志行 */
export async function runRetentionSweep(): Promise<void> {
  const facade = sessionTranscripts();
  const { removed, days } = await facade.sweepExpiredWithInfo();
  if (removed > 0) {
    logInfo(
      `transcripts 保留期清扫：目录 ${facade.directory()}，保留 ${days} 天，删除过期文件 ${removed} 个`,
    );
  }
}

/** 启动保留期清扫：立即一次，此后每天一次；定时器 unref（不挡退出）。
 *  返回取消函数（单测与停机清理用） */
export function startTranscriptRetentionSweeps(): () => void {
  void runRetentionSweep().catch(() => undefined);
  const timer = setInterval(() => {
    void runRetentionSweep().catch(() => undefined);
  }, RETENTION_SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
