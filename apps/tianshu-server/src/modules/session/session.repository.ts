import { Injectable, Optional } from '@nestjs/common';
import {
  Prisma,
  MessageRecord,
  SessionRecord,
  Workspace,
} from '@prisma/client';
import { summarizeLastMessage } from '@tianshu/core/dist/last-message';
import type { SessionLastMessage } from '@tianshu/protocol';
import { PrismaService } from 'src/commons/database/prisma.service';
import { QueryResult } from 'src/commons/query/query-result';
import { SessionQueryDto } from './dto/session-query.dto';
import { SessionQueryDecoder } from './session.querydecoder';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { HookService } from 'src/core/hooks/hook.service';

/** 默认工作空间名（伴生单用户模式，无项目体系） */
const DEFAULT_WORKSPACE_NAME = 'default';

export type SessionWireRecord = SessionRecord & {
  automationRunId: number | null;
};

/** P1 未读角标批：会话行 + 查询期动态计算的未读角标/末条摘要（不落盘，
 *  非 Prisma 行——经 query/getSessionSummary 产出） */
export type SessionSummaryRecord = SessionWireRecord & {
  unreadCount: number;
  lastMessage: SessionLastMessage | null;
};

/** 建会话入参（userId 由 service 侧伴生常量写入，不收外部值） */
export interface SessionCreateParams {
  workspaceId: number;
  userId: number;
  title: string;
  projectId?: number | null;
  assistantId?: number | null;
  currentModelId?: number | null;
  automationTaskId?: number | null;
  runGraphId?: number | null;
}

/**
 * 会话仓库（relationMode=prisma 无外键，userId 归属过滤在查询条件维护）
 */
@Injectable()
export class SessionRepository {
  constructor(
    private readonly prisma: PrismaService,
    // TR：会话记录门面（ChatCoreModule 导出；测试直构可缺省）
    @Optional()
    private readonly transcripts?: SessionTranscriptService,
    // HK：hook 门面（ChatCoreModule 导出；测试直构可缺省）——删会话前结算 SessionEnd
    @Optional()
    private readonly hooks?: HookService,
  ) {}

  /**
   * 默认工作空间：取用户最近一个空间（id desc，与 create 缺省挂靠
   * resolveWorkspaceId 同键位——终审备案项 B：原存在性检查 id asc 与
   * 挂靠 id desc 不对称，单一建点下无行为差，统一键位消除分叉），
   * 无则建（伴生单用户模式）。
   * T6/T7 裁定：缺省空间绑定数据根下 workspace/ 沙箱目录（自建），已有空间
   * 未绑定目录时回填（用户显式配置过的目录不覆盖）。
   * spec §13 项 5 并发安全：存在性检查→create 有空窗——并发请求同时过
   * 检查都进 create 时，由 workspace_userId_name 唯一索引兜底败者
   * （catch P2002 重查取胜者行，幂等收敛到单空间）
   */
  async getOrCreateDefaultWorkspace(
    userId: number,
    directoryPath: string,
  ): Promise<Workspace> {
    const existing = await this.findLatestWorkspace(userId);
    if (existing) {
      return this.backfillDirectoryPath(existing, directoryPath);
    }
    try {
      return await this.prisma.workspace.create({
        data: { name: DEFAULT_WORKSPACE_NAME, directoryPath, userId },
      });
    } catch (error) {
      const winner = await this.retryAfterUniqueViolation(
        error,
        userId,
        directoryPath,
      );
      if (!winner) throw error;
      return winner;
    }
  }

  /** 用户最近一个空间（id desc——mirror server-face ipc.ts
   *  resolveDefaultWorkspaceId 同款口径）：create 缺省 workspaceId 的
   *  挂靠目标 + getOrCreateDefaultWorkspace 存在性检查（同键位防分叉） */
  async findLatestWorkspace(userId: number): Promise<Workspace | null> {
    return await this.prisma.workspace.findFirst({
      where: { userId },
      orderBy: { id: 'desc' },
    });
  }

  /** 已有空间未绑定目录时回填（显式配置过的目录不覆盖） */
  private async backfillDirectoryPath(
    workspace: Workspace,
    directoryPath: string,
  ): Promise<Workspace> {
    if (!workspace.directoryPath?.trim()) {
      return await this.prisma.workspace.update({
        where: { id: workspace.id },
        data: { directoryPath },
      });
    }
    return workspace;
  }

  /** 并发竞态败者收敛：P2002（同用户同名唯一）→ 重查取胜者并同样回填目录；
   * 非 P2002 或重查仍空（异常态）返回 null 由调用方抛回原错误 */
  private async retryAfterUniqueViolation(
    error: unknown,
    userId: number,
    directoryPath: string,
  ): Promise<Workspace | null> {
    if (!(
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )) {
      return null;
    }
    const winner = await this.findLatestWorkspace(userId);
    return winner ? this.backfillDirectoryPath(winner, directoryPath) : null;
  }

  /**
   * 按归属查工作空间
   */
  async getWorkspaceById(
    id: number,
    userId: number,
  ): Promise<Workspace | null> {
    return await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
  }

  /**
   * 创建会话
   */
  async create(
    params: SessionCreateParams,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<SessionWireRecord> {
    const row = await db.sessionRecord.create({ data: params });
    return { ...row, automationRunId: null };
  }

  /**
   * 按归属查会话
   */
  async findById(
    id: number,
    userId: number,
  ): Promise<SessionWireRecord | null> {
    const row = await this.prisma.sessionRecord.findFirst({
      where: { id, userId },
    });
    if (!row) return null;
    const [enriched] = await this.withAutomationRunIds([row]);
    return enriched ?? null;
  }

  /** 会话字段更新（重命名/模式切换/归档共用；归属先行校验） */
  async updateFields(
    id: number,
    data: {
      title?: string;
      mode?: 'agent' | 'ask' | 'plan';
      archivedAt?: Date | null;
      pinnedAt?: Date | null;
      assistantId?: number | null;
      currentModelId?: number | null;
    },
    userId: number,
  ): Promise<void> {
    const existing = await this.findById(id, userId);
    if (!existing) {
      throw new BusinessException('会话不存在', ErrorCodeEnum.NOT_FOUND);
    }
    await this.prisma.sessionRecord.update({ where: { id }, data });
  }

  /**
   * 分页查询会话（userId 伴生固定值由 service 侧合并进 where）。
   * RC-T6 keyword 对齐 mirror（server-face routes.ts 内存
   * title.includes，大小写敏感）：SQLite LIKE 对 ASCII 不敏感、Prisma
   * SQLite 无 mode 参数，命中 keyword 时取全量行内存过滤后分页——伴生
   * 单用户百级会话量级，mirror 同款全量路径。title 列声明 NOT NULL，
   * 但外部写入/旧库残留可能为 null——?? 空串防御不抛 TypeError
   *
   * P1 未读角标批：返回 enriched 行（unreadCount + lastMessage 查询期
   * 动态算），分页切片完成后恒定两条聚合批量补算（禁 N+1）
   */
  async query(
    params: SessionQueryDto,
    userId: number,
  ): Promise<QueryResult<SessionSummaryRecord>> {
    const { keyword, ...rest } = params;
    // page<=0 收敛 1（skip 恒非负——graph.repository 同款防御，客户端
    // 错参直发时 Prisma 拒负 skip 即 500）
    const page = params.page <= 0 ? 1 : params.page;
    const where = {
      ...SessionQueryDecoder.getInstance().condition(rest),
      userId,
    };
    const orderBy = SessionQueryDecoder.getInstance().sort(params);

    if (!keyword) {
      const [records, total] = await Promise.all([
        this.prisma.sessionRecord.findMany({
          where,
          skip: (page - 1) * params.pageSize,
          take: params.pageSize,
          orderBy,
        }),
        this.prisma.sessionRecord.count({ where }),
      ]);
      return QueryResult.of<SessionSummaryRecord>(
        await this.enrichRecords(records),
        page,
        params.pageSize,
        total,
      );
    }

    const filtered = (
      await this.prisma.sessionRecord.findMany({ where, orderBy })
    ).filter((row) => (row.title ?? '').includes(keyword));
    const start = (page - 1) * params.pageSize;
    return QueryResult.of<SessionSummaryRecord>(
      await this.enrichRecords(filtered.slice(start, start + params.pageSize)),
      page,
      params.pageSize,
      filtered.length,
    );
  }

  /** P1 未读角标批：单行 enriched 摘要（session.updated 事件/读毕刷新） */
  async getSessionSummary(
    id: number,
    userId: number,
  ): Promise<SessionSummaryRecord | null> {
    const row = await this.prisma.sessionRecord.findFirst({
      where: { id, userId },
    });
    if (!row) {
      return null;
    }
    const [enriched] = await this.enrichRecords([row]);
    return enriched ?? null;
  }

  /** P1 未读角标批：已读游标单调推进——updateMany 条件写（cursor 为
   *  NULL 或小于目标 id 才推进）天然并发安全；回退请求幂等不回退由
   *  条件写本身保证（更小 id 匹配零行） */
  async advanceReadCursor(
    sessionId: number,
    messageId: number,
    userId: number,
  ): Promise<void> {
    await this.prisma.sessionRecord.updateMany({
      where: {
        id: sessionId,
        userId,
        OR: [
          { lastReadMessageId: null },
          { lastReadMessageId: { lt: messageId } },
        ],
      },
      data: { lastReadMessageId: messageId },
    });
  }

  /** P1 未读角标批：单会话 cursor 后未读数（read 响应现算；cursor 0=全计） */
  async countUnreadAfter(sessionId: number, cursor: number): Promise<number> {
    return await this.prisma.messageRecord.count({
      where: {
        sessionId,
        role: 'assistant',
        ...(cursor !== 0 ? { id: { gt: cursor } } : {}),
      },
    });
  }

  /** 会话行批量 enrich：恒定三条聚合——运行 id 映射、末条消息与未读数，
   *  禁逐行反查。末条/未读沿用 groupBy 批量补算（OR 各游标分支）。 */
  private async enrichRecords(
    rows: SessionRecord[],
  ): Promise<SessionSummaryRecord[]> {
    if (rows.length === 0) {
      return [];
    }
    const [withRunIds, lastById, unreadById] = await Promise.all([
      this.withAutomationRunIds(rows),
      this.fetchLastMessages(rows.map((row) => row.id)),
      this.countUnreadBySessions(rows),
    ]);
    return withRunIds.map((row) => ({
      ...row,
      unreadCount: unreadById.get(row.id) ?? 0,
      lastMessage: lastById.get(row.id) ?? null,
    }));
  }

  /** 批量补派生 run id；唯一 sessionId 使每个会话至多一条映射。 */
  private async withAutomationRunIds(
    rows: SessionRecord[],
  ): Promise<SessionWireRecord[]> {
    if (rows.length === 0) return [];
    const runs = await this.prisma.automationRun.findMany({
      where: { sessionId: { in: rows.map((row) => row.id) } },
      select: { id: true, sessionId: true },
    });
    const runIds = new Map(
      runs.flatMap((run) =>
        run.sessionId === null ? [] : [[run.sessionId, run.id] as const],
      ),
    );
    return rows.map((row) => ({
      ...row,
      automationRunId: runIds.get(row.id) ?? null,
    }));
  }

  /** 各会话末条 message（groupBy _max id → 一次 findMany 批量取行 →
   *  逐行 summarizeLastMessage 纯函数出 wire 摘要） */
  private async fetchLastMessages(
    sessionIds: number[],
  ): Promise<Map<number, SessionLastMessage>> {
    const grouped = await this.prisma.messageRecord.groupBy({
      by: ['sessionId'],
      where: { sessionId: { in: sessionIds } },
      _max: { id: true },
    });
    const lastIds = grouped
      .map((g) => g._max.id)
      .filter((id): id is number => id != null);
    if (lastIds.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.messageRecord.findMany({
      where: { id: { in: lastIds } },
    });
    return new Map(
      rows.map((row) => [
        row.sessionId,
        summarizeLastMessage({
          id: row.id,
          role: row.role,
          blocks: row.blocks,
          createdAt: row.createdAt,
        }),
      ]),
    );
  }

  /** 批量未读计数（单条 groupBy 按会话分组，禁 N+1） */
  private async countUnreadBySessions(
    rows: Array<{ id: number; lastReadMessageId: number | null }>,
  ): Promise<Map<number, number>> {
    const or = rows.flatMap((row) =>
      row.lastReadMessageId == null
        ? [{ sessionId: row.id }]
        : [{ sessionId: row.id, id: { gt: row.lastReadMessageId } }],
    );
    if (or.length === 0) {
      return new Map();
    }
    const grouped = await this.prisma.messageRecord.groupBy({
      by: ['sessionId'],
      where: { role: 'assistant', OR: or },
      _count: { _all: true },
    });
    return new Map(grouped.map((g) => [g.sessionId, g._count._all] as const));
  }

  /**
   * 会话消息（按 id 升序 = 发生顺序）
   */
  async findMessages(sessionId: number): Promise<MessageRecord[]> {
    return await this.prisma.messageRecord.findMany({
      where: { sessionId },
      orderBy: { id: 'asc' },
    });
  }

  /**
   * 删除会话并级联清理消息（无外键，事务内双删）；审批挂起行随会话清理
   * （A1 批 Task 5 清理联动，mirror deleteSession 同款）
   */
  async delete(id: number): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.automationRun.updateMany({
        where: { sessionId: id },
        data: { sessionId: null },
      }),
      this.prisma.approvalPending.deleteMany({ where: { sessionId: id } }),
      this.prisma.messageRecord.deleteMany({ where: { sessionId: id } }),
      this.prisma.sessionRecord.delete({ where: { id } }),
    ]);
    // HK + TR：SessionEnd(session_deleted) 先结算、记录文件随后删（裁定
    // R13）——清理链不阻塞删除返回（R96：桌面 deleteSession 同形，批删时
    // 请求不被最慢的 SessionEnd hook 拖住）；两者均自吞错。链头对 hooks
    // 缺席兜底（直构可缺省）：可选链会短路整条链，记录文件就删不掉了
    void (this.hooks?.sessionDeleted([id]) ?? Promise.resolve()).finally(
      () => void this.transcripts?.remove([id]),
    );
  }
}
