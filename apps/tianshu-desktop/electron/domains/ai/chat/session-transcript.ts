/**
 * 会话记录（transcript）桌面门面（TR 批，spec 2026-12-19 §4 / §6）：包 core
 * 投影器为聊天链路各写点提供统一入口，并承载桌面专属面——开关（option
 * transcriptsEnabled）、目录（transcriptsDir）、工作空间 cwd、应用版本、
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
import {
  parseTranscriptImport,
  SessionTranscriptProjector,
  type CompactRecordTrigger,
  type ImportedMessage,
  type SubagentStatus,
  type SyncOptions,
  type TranscriptDb,
  type TranscriptImport,
  type TranscriptImportError,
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
import { emitSessionChanged } from "./session-change-bus";

const SUBAGENT_REPORT_LIMIT = 4000;
const DEFAULT_SESSION_TITLE = "新会话";

/** 导入解析四态 → 错误码（登记于 @tianshu/protocol CHAT_BIZ_ERROR_CODES） */
const IMPORT_ERROR_OF: Record<TranscriptImportError, string> = {
  NOT_TRANSCRIPT: "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
  UNSUPPORTED_SCHEMA: "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA",
  CORRUPT_LINES: "TRANSCRIPT_IMPORT_CORRUPT_LINES",
  EMPTY: "TRANSCRIPT_IMPORT_EMPTY",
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

type SessionRow = NonNullable<
  Awaited<ReturnType<typeof prisma.session.findFirst>>
>;

/** 会话行 → 前端记录形状（SessionRepository.toSession 同款映射） */
function toSessionRecord(row: SessionRow): SessionRecord {
  return {
    ...row,
    assistantId: row.assistantId ?? undefined,
    currentModelId: row.currentModelId ?? undefined,
    automationTaskId: row.automationTaskId ?? null,
    runGraphId: row.runGraphId ?? null,
    appId: row.appId ?? undefined,
    mode: (row.mode as SessionMode | null) ?? "agent",
    lastMessageAt: row.lastMessageAt?.toISOString() ?? undefined,
    pinnedAt: row.pinnedAt?.toISOString() ?? undefined,
    archivedAt: row.archivedAt?.toISOString() ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 导出缺省文件名：<安全化标题>-<sessionId>.jsonl */
export function safeExportName(title: string, sessionId: number): string {
  const safe = title
    // eslint-disable-next-line no-control-regex -- \u0000-\u001f 有意：文件名清控制字符（media-export 同款）
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${safe || "session"}-${sessionId}.jsonl`;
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

let enabledCache: boolean | undefined;
let enabledRead: Promise<boolean> | null = null;
let enabledGeneration = 0;

/** 开关写入后调用（settings:set）：丢弃读值缓存，下次使用重读 */
export function invalidateTranscriptEnabled(): void {
  enabledCache = undefined;
  enabledRead = null;
  enabledGeneration += 1;
}

/** option 行 → 开关值（缺省开）；读值期间世代未变才落缓存（写入竞争防串值） */
function enabledOfMap(generation: number, map: Map<string, string>): boolean {
  const enabled = parseBoolOption(
    map.get(OPTION_NAMES.transcriptsEnabled),
    true,
  );
  if (generation === enabledGeneration) {
    enabledCache = enabled;
  }
  return enabled;
}

/** 发起一次开关读（缺省开）：读失败本次按关闭、不缓存（读后即弃） */
function startEnabledRead(): Promise<boolean> {
  const generation = enabledGeneration;
  const read: Promise<boolean> = getAppOptionMap(prisma.option, [
    OPTION_NAMES.transcriptsEnabled,
  ])
    .then((map) => enabledOfMap(generation, map))
    .catch(() => false)
    .finally(() => {
      if (enabledRead === read) {
        enabledRead = null;
      }
    });
  enabledRead = read;
  return read;
}

/** 读开关（缺省开）：替身库缺委托 = 关闭并缓存；读失败本次按关闭、不缓存 */
async function readTranscriptEnabled(): Promise<boolean> {
  if (enabledCache !== undefined) {
    return enabledCache;
  }
  if (!hasTranscriptDelegates(prisma)) {
    enabledCache = false;
    return false;
  }
  return enabledRead ?? startEnabledRead();
}

/** Prisma 委托 → 投影器库访问面（调用期才解引用委托——替身库缺委托不炸） */
function transcriptDbOf(db: TranscriptPrisma): TranscriptDb {
  return {
    session: {
      findUnique: (args) => db.session.findUnique(args),
      findMany: (args) => db.session.findMany(args),
    },
    message: {
      findMany: (args) => db.message.findMany(args),
      findIds: (args) =>
        db.message.findMany({
          where: args.where,
          select: { id: true },
          orderBy: { id: "asc" },
        }),
    },
  };
}

async function workspaceDirectoryOf(
  workspaceId: number | null,
): Promise<string | null> {
  if (workspaceId === null) {
    return null;
  }
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  return row?.directoryPath ?? null;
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
      warn: (message, error) => Log.warn(message, error),
    });
  }
  return singleton;
}

// ---------- 导入落库 ----------

interface ImportClient {
  session: {
    create(args: {
      data: {
        workspaceId: number;
        userId: number;
        title?: string;
        mode: SessionMode;
        assistantId?: number;
      };
    }): Promise<{ id: number }>;
    update(args: {
      where: { id: number };
      data: { summary: string | null; compactedUpToId: number | null };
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

function messageDataOf(sessionId: number, message: ImportedMessage) {
  const createdAt = new Date(message.createdAt);
  if (Number.isNaN(createdAt.getTime())) {
    throw new Error(IMPORT_ERROR_OF.CORRUPT_LINES);
  }
  return {
    sessionId,
    role: message.role,
    blocks: message.blocks,
    createdAt,
    ...(message.assistantId !== null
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

/** 事务内建会话行（标题 / 模式归一；助手归属已在前置校验） */
async function createImportedSession(
  tx: ImportClient["session"],
  input: {
    userId: number;
    workspaceId: number;
    value: TranscriptImport;
    assistantId: number | null;
  },
): Promise<{ id: number }> {
  const { userId, workspaceId, value, assistantId } = input;
  return tx.create({
    data: {
      workspaceId,
      userId,
      title: importTitle(value.title),
      mode: importMode(value.mode),
      ...(assistantId !== null ? { assistantId } : {}),
    },
  });
}

/** 按原 id 升序写消息并取新 id 升序表（计数不符即失败） */
async function importMessages(
  tx: ImportClient["message"],
  sessionId: number,
  messages: ImportedMessage[],
): Promise<number[]> {
  const data = messages.map((message) => messageDataOf(sessionId, message));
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

/** 压缩点经新 id 映射回填（非活链成员 → 压缩态丢弃） */
function importedCompaction(
  value: TranscriptImport,
  newIds: number[],
): { summary: string | null; compactedUpToId: number | null } {
  const newIdOf = new Map<number, number>(
    value.messages.map((message, i) => [message.originalId, newIds[i]]),
  );
  const compactedUpToId =
    value.compactedUpToOriginalId === null
      ? null
      : (newIdOf.get(value.compactedUpToOriginalId) ?? null);
  return {
    summary: compactedUpToId === null ? null : value.summary,
    compactedUpToId,
  };
}

/** 事务体：建会话 → 按原 id 升序写消息（保留 createdAt）→ 压缩点经新 id 映射回填 */
async function importTransaction(
  tx: ImportClient,
  input: {
    userId: number;
    workspaceId: number;
    value: TranscriptImport;
    assistantId: number | null;
  },
): Promise<SessionRow | null> {
  const session = await createImportedSession(tx.session, input);
  const newIds = await importMessages(
    tx.message,
    session.id,
    input.value.messages,
  );
  await tx.session.update({
    where: { id: session.id },
    data: importedCompaction(input.value, newIds),
  });
  return tx.session.findUnique({ where: { id: session.id } });
}

async function ownedAssistantId(
  userId: number,
  assistantId: number | null,
): Promise<number | null> {
  if (assistantId === null) {
    return null;
  }
  const row = await prisma.assistant.findFirst({
    where: { id: assistantId, userId },
    select: { id: true },
  });
  return row?.id ?? null;
}

/** 助手归属校验 + 事务内活链重建（新会话行回读；事务内失败上抛） */
async function importedSessionRow(
  userId: number,
  workspaceId: number,
  value: TranscriptImport,
): Promise<SessionRow | null> {
  const assistantId = await ownedAssistantId(userId, value.assistantId);
  return prisma.$transaction((tx) =>
    importTransaction(tx as unknown as ImportClient, {
      userId,
      workspaceId,
      value,
      assistantId,
    }),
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

export class SessionTranscriptService {
  private readonly deps: SessionTranscriptDeps;
  private projector: SessionTranscriptProjector | null = null;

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

  /** 统一兜底：开关关或任何异常 → 返回 fallback（记录面永不阻塞主链路） */
  private async guard<T>(
    fallback: T,
    task: (projector: SessionTranscriptProjector) => Promise<T>,
  ): Promise<T> {
    try {
      if (!(await this.deps.isEnabled())) {
        return fallback;
      }
      return await task(this.projectorOf());
    } catch (error) {
      this.deps.warn?.("[transcript] 桌面门面失败", error);
      return fallback;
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

  /** 删会话即删文件：不受开关约束（关闭只停写入，不保留已删会话的记录） */
  async remove(sessionIds: readonly number[]): Promise<void> {
    try {
      await this.projectorOf().remove(sessionIds);
    } catch (error) {
      this.deps.warn?.("[transcript] 记录文件删除失败", error);
    }
  }

  /** 启动清扫：删库里已无的会话文件（开关关闭时不动既有文件） */
  sweepOrphans(): Promise<number> {
    return this.guard(0, (projector) => projector.sweepOrphans());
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

  /** 导出：await 同步后复制到用户选定的路径 */
  async exportToFile(
    sessionId: number,
    userId: number,
    targetPath: string,
  ): Promise<void> {
    const { file } = await this.pathForUser(sessionId, userId);
    await fs.copyFile(file, targetPath).catch(() => {
      throw new Error("TRANSCRIPT_EXPORT_FAILED");
    });
  }

  /** 用户显式动作的共用前置：开关开 + 会话归属 + 同步成功 → 文件路径与标题 */
  private async pathForUser(
    sessionId: number,
    userId: number,
  ): Promise<{ file: string; title: string }> {
    if (!(await this.deps.isEnabled().catch(() => false))) {
      throw new Error("TRANSCRIPT_DISABLED");
    }
    const owned = await prisma.session.findFirst({
      where: { id: sessionId, userId },
      select: { id: true, title: true },
    });
    if (!owned) {
      throw new Error("SESSION_NOT_FOUND");
    }
    const file = await this.projectorOf().sync(sessionId);
    if (!file) {
      throw new Error("TRANSCRIPT_UNAVAILABLE");
    }
    return { file, title: owned.title };
  }

  /** 导入：校验 → 活链重建为当前用户指定空间下的新会话 → 新会话生成自己的记录 */
  async importFromFile(
    userId: number,
    workspaceId: number,
    filePath: string,
  ): Promise<SessionRecord> {
    const text = await fs.readFile(filePath, "utf8").catch(() => {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    });
    const parsed = parseTranscriptImport(text);
    if (!parsed.ok) {
      throw new Error(IMPORT_ERROR_OF[parsed.error]);
    }
    return this.persistImport(userId, workspaceId, parsed.value);
  }

  private async persistImport(
    userId: number,
    workspaceId: number,
    value: TranscriptImport,
  ): Promise<SessionRecord> {
    const owned = await prisma.workspace.findFirst({
      where: { id: workspaceId, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    }
    const row = await importedSessionRow(userId, workspaceId, value);
    if (!row) {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    }
    emitSessionChanged();
    void this.sync(row.id, { origin: "import" });
    return toSessionRecord(row);
  }
}
