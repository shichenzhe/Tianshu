/**
 * 会话记录（transcript）无头端门面（TR 批，spec 2026-12-19 §4.7 裁定 A9）：
 * 以 Nest 提供者包 core 投影器——接线点与桌面一一对应（ChatRunnerService
 * 的落库 / 删尾改写 / 压缩 / 回合起止、SessionRepository.delete）。无开关
 * （恒开）、无导入导出端点。失败不外抛：投影器自吞错，本类只接 warn 日志。
 */
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import path from 'node:path';
import {
  SessionTranscriptProjector,
  TRANSCRIPT_DIR_NAME,
  type CompactRecordTrigger,
  type TranscriptDb,
  type TranscriptTurnHooks,
  type TruncateInput,
} from '@tianshu/core/dist/session-transcript';
import { PrismaService } from 'src/commons/database/prisma.service';

/**
 * 门面装配参数（ChatCoreModule 工厂按 config 装配；jest 直构时显式传入）。
 * dataRoot 须为已解析的绝对路径（工厂经 resolveDataRoot；TIANSHU_DATA_ROOT
 * 环境变量覆盖在该处生效一次，进程生命周期内目录固定）
 */
export interface SessionTranscriptOptions {
  dataRoot: string;
  appVersion: string;
}

export const SESSION_TRANSCRIPT_OPTIONS = Symbol('SESSION_TRANSCRIPT_OPTIONS');

type TranscriptPrisma = Pick<PrismaService, 'sessionRecord' | 'messageRecord'>;

/** 投影面所需消息列（TranscriptMessageRow 八列——不依赖 Prisma 全列超集） */
const MESSAGE_SELECT = {
  id: true,
  role: true,
  blocks: true,
  modelId: true,
  assistantId: true,
  error: true,
  durationMs: true,
  createdAt: true,
} as const;

/** Prisma 委托 → 投影器会话访问面（服务端模型名为 SessionRecord） */
function sessionDelegateOf(db: TranscriptPrisma): TranscriptDb['session'] {
  return {
    findUnique: (args) => db.sessionRecord.findUnique(args),
    findMany: (args) => db.sessionRecord.findMany(args),
  };
}

/** Prisma 委托 → 投影器消息访问面（服务端模型名为 MessageRecord）——显式
 * select 八列：message 表日后加列不读放大，也不会把无关列带进记录面 */
function messageDelegateOf(db: TranscriptPrisma): TranscriptDb['message'] {
  return {
    findMany: (args) =>
      db.messageRecord.findMany({ ...args, select: MESSAGE_SELECT }),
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

async function workspaceDirectoryOf(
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
  return row?.directoryPath ?? null;
}

@Injectable()
export class SessionTranscriptService implements OnModuleInit {
  private readonly logger = new Logger(SessionTranscriptService.name);
  private readonly projector: SessionTranscriptProjector;

  constructor(
    prisma: PrismaService,
    @Inject(SESSION_TRANSCRIPT_OPTIONS) options: SessionTranscriptOptions,
  ) {
    this.projector = new SessionTranscriptProjector({
      db: transcriptDbOf(prisma),
      dir: path.join(options.dataRoot, TRANSCRIPT_DIR_NAME),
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

  /** 启动清扫：删库里已不存在的会话文件（fire-and-forget，投影器自吞错） */
  onModuleInit(): void {
    void this.projector.sweepOrphans();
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
}
