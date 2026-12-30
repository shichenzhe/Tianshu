/**
 * 会话记录（transcript）无头端门面（TR 批，spec 2026-12-19 §4.7 裁定 A9）：
 * 以 Nest 提供者包 core 投影器——接线点与桌面一一对应（ChatRunnerService
 * 的落库 / 删尾改写 / 压缩 / 回合起止、SessionRepository.delete；hook 门面（HK 批 3）：hook 行留痕与 transcript_path）。无开关
 * （恒开）、无导入导出端点。失败不外抛：投影器自吞错，本类只接 warn 日志。
 * 保留期（RM 批，spec 2026-12-22 §4.3）：启动清扫之后、以及此后每天一次，按龄
 * 删最后写入早于保留期的记录文件；配置不可解析按关闭处理并记告警。
 */
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  SessionTranscriptProjector,
  TRANSCRIPT_DIR_NAME,
  TRANSCRIPT_MESSAGE_SELECT,
  parseTranscriptRetention,
  type CompactRecordTrigger,
  type TranscriptDb,
  type TranscriptTurnHooks,
  type TruncateInput,
} from '@tianshu/core/dist/session-transcript';
import type { HookTranscriptInput } from '@tianshu/core/dist/hooks';
import { PrismaService } from 'src/commons/database/prisma.service';

/**
 * 门面装配参数（ChatCoreModule 工厂按 config 装配；jest 直构时显式传入）。
 * dataRoot 须为已解析的绝对路径（工厂经 resolveDataRoot；TIANSHU_DATA_ROOT
 * 环境变量覆盖在该处生效一次，进程生命周期内目录固定）
 */
export interface SessionTranscriptOptions {
  dataRoot: string;
  appVersion: string;
  /** 保留期配置原始值（RM 批；归一单份在 core）。缺省 = 开启 30 天——直构不传即缺省 */
  retention?: unknown;
}

export const SESSION_TRANSCRIPT_OPTIONS = Symbol('SESSION_TRANSCRIPT_OPTIONS');

/** 保留期清扫间隔：每天一次（无头端是常驻进程；文件过期最多晚一天被删） */
export const RETENTION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

type TranscriptPrisma = Pick<PrismaService, 'sessionRecord' | 'messageRecord'>;

/** Prisma 委托 → 投影器会话访问面（服务端模型名为 SessionRecord） */
function sessionDelegateOf(db: TranscriptPrisma): TranscriptDb['session'] {
  return {
    findUnique: (args) => db.sessionRecord.findUnique(args),
    findMany: (args) => db.sessionRecord.findMany(args),
  };
}

/** Prisma 委托 → 投影器消息访问面（服务端模型名为 MessageRecord）——
 *  select 钉 core 单源的八列（message 表日后加列不读放大，无关列不进记录面） */
function messageDelegateOf(db: TranscriptPrisma): TranscriptDb['message'] {
  return {
    findMany: (args) =>
      db.messageRecord.findMany({ ...args, select: TRANSCRIPT_MESSAGE_SELECT }),
    findIds: (args) =>
      db.messageRecord.findMany({
        where: args.where,
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
  };
}

/** Prisma 委托 → 投影器库访问面 */
function transcriptDbOf(db: TranscriptPrisma): TranscriptDb {
  return {
    session: sessionDelegateOf(db),
    message: messageDelegateOf(db),
  };
}

/** 工作空间目录（transcript 面 session_meta.cwd 来源）。导出仅供直测 */
export async function workspaceDirectoryOf(
  db: Pick<PrismaService, 'workspace'>,
  workspaceId: number | null,
): Promise<string | null> {
  if (workspaceId === null) {
    return null;
  }
  const row = await db.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  // 纯空白视同未配置（与 hook 面 / 组装面同口径）；非空白原样返回——不做
  // 规范化，记录值形态不变
  return row?.directoryPath?.trim() ? row.directoryPath : null;
}

@Injectable()
export class SessionTranscriptService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionTranscriptService.name);
  /** 记录目录（绝对路径；启动日志透出——记录面是否生效可观测） */
  private readonly dir: string;
  private readonly projector: SessionTranscriptProjector;
  /** 保留期配置原始值（每次清扫现归一；缺省开启 30 天） */
  private readonly retention: unknown;
  /** 每日保留期清扫定时器（unref；onModuleDestroy 清理） */
  private retentionTimer: NodeJS.Timeout | null = null;

  constructor(
    prisma: PrismaService,
    @Inject(SESSION_TRANSCRIPT_OPTIONS) options: SessionTranscriptOptions,
  ) {
    this.dir = path.join(options.dataRoot, TRANSCRIPT_DIR_NAME);
    this.retention = options.retention;
    this.projector = new SessionTranscriptProjector({
      db: transcriptDbOf(prisma),
      dir: this.dir,
      appVersion: () => options.appVersion,
      // 服务端无开关（恒开）：spec §4.7（require-await 规避：非 async 直返决议）
      isEnabled: () => Promise.resolve(true),
      sessionCwd: (workspaceId) => workspaceDirectoryOf(prisma, workspaceId),
      warn: (message, error) =>
        this.logger.warn(
          `${message}: ${error instanceof Error ? error.message : String(error)}`,
        ),
    });
  }

  /** 启动清扫：孤儿（库里已不存在的会话文件）之后接保留期清扫（RM 批），均
   *  fire-and-forget、各自只记日志不抛（启动不被记录面阻断）；随后挂每日
   *  保留期清扫定时器——unref 不挡事件循环，onModuleDestroy 清理 */
  onModuleInit(): void {
    void this.sweepOnStartup();
    this.retentionTimer = setInterval(() => {
      void this.sweepRetentionAndLog();
    }, RETENTION_SWEEP_INTERVAL_MS);
    this.retentionTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.retentionTimer !== null) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
  }

  private async sweepOnStartup(): Promise<void> {
    try {
      const removed = await this.projector.sweepOrphans();
      this.logger.log(
        `会话记录启动清扫完成：目录 ${this.dir}，删除孤儿文件 ${removed} 个`,
      );
    } catch (error) {
      this.logger.warn(this.failureOf('启动清扫失败', error));
    }
    await this.sweepRetentionAndLog();
  }

  /** 失败日志的统一形态：`会话记录<标签>：目录 <dir>（<原因>）` */
  private failureOf(label: string, error: unknown): string {
    return `会话记录${label}：目录 ${this.dir}（${
      error instanceof Error ? error.message : String(error)
    }）`;
  }

  /** 保留期清扫一次（归一只做一次）：结果带出本次天数与删除数——关闭 /
   *  不可解析删除数为 0；不可解析记告警（宁可不删） */
  private async runRetentionSweep(): Promise<{
    days: number;
    removed: number;
  }> {
    const { retention, malformed } = parseTranscriptRetention(this.retention);
    if (malformed) {
      this.logger.warn(
        `会话记录保留期配置不可解析，按关闭处理（不清扫）：目录 ${this.dir}`,
      );
    }
    const removed =
      !malformed && retention.enabled
        ? await this.projector.sweepExpired(retention.days)
        : 0;
    return { days: retention.days, removed };
  }

  /** 保留期清扫收尾（单份，定时器与启动清扫共用）：跑一次，有删除才记
   *  info（目录、天数、删除数——spec §4.3），失败只记 warn 不抛 */
  private async sweepRetentionAndLog(): Promise<void> {
    try {
      const { days, removed } = await this.runRetentionSweep();
      if (removed > 0) {
        this.logger.log(
          `会话记录保留期清扫：目录 ${this.dir}，保留 ${days} 天，删除过期文件 ${removed} 个`,
        );
      }
    } catch (error) {
      this.logger.warn(this.failureOf('保留期清扫失败', error));
    }
  }

  /** 消息落库触发点（fire-and-forget）：文件已在才追加 */
  touch(sessionId: number): Promise<void> {
    return this.projector.touch(sessionId);
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    return this.projector.recordTruncate(sessionId, input);
  }

  /** 压缩态变更（fire-and-forget）：同步并携显式 trigger */
  recordCompact(
    sessionId: number,
    trigger: CompactRecordTrigger,
  ): Promise<void> {
    return this.projector
      .sync(sessionId, { compactTrigger: trigger })
      .then(() => undefined);
  }

  /** 对账同步（不带显式触发；桌面门面同名同义）：压缩回滚删行之后调一次，
   *  让记录文件与库对齐——既有规则落墓碑。投影器自吞错，失败只记 warn */
  sync(sessionId: number): Promise<void> {
    return this.projector.sync(sessionId).then(() => undefined);
  }

  /** 回合起止钩子（注入 ChatStreamDeps.transcript；投影器自身即满足） */
  turnHooks(): TranscriptTurnHooks {
    return this.projector;
  }

  /** 编排器收尾面之外的异常逃逸：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.projector.turnInterrupted(sessionId, errorMessage);
  }

  /** 删会话即删文件并弃索引（best-effort） */
  remove(sessionIds: readonly number[]): Promise<void> {
    return this.projector.remove(sessionIds);
  }

  /** 删除库里已不存在的会话的记录文件；返回删除数 */
  sweepOrphans(): Promise<number> {
    return this.projector.sweepOrphans();
  }

  /** 保留期清扫（RM 批，spec 2026-12-22 §4.2）：删最后写入早于保留期的记录文件，
   *  返回删除数；保留期关闭返回 0，不可解析按关闭处理并记告警（宁可不删） */
  sweepExpired(): Promise<number> {
    return this.runRetentionSweep().then((outcome) => outcome.removed);
  }

  /** hook 运行留痕（HK 批 spec §4.3）：每次运行一行 hook——门面自吞错 */
  recordHookEvent(
    sessionId: number,
    event: HookTranscriptInput,
  ): Promise<void> {
    return this.projector.appendEvent(sessionId, { type: 'hook', ...event });
  }

  /** 记录文件已在场的绝对路径（hook 载荷 transcript_path）：未建返回 null——
   *  不触发同步、不建文件（服务端恒开，无开关分支） */
  existingFilePath(sessionId: number): Promise<string | null> {
    try {
      const filePath = this.projector.pathOf(sessionId);
      return Promise.resolve(existsSync(filePath) ? filePath : null);
    } catch {
      return Promise.resolve(null);
    }
  }
}
