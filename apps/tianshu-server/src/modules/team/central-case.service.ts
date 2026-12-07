import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/commons/database/prisma.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import { REMOVED_MEMBER_NAME, fetchDisplayNameMap } from './member-display';
import { TeamMemberService } from './team-member.service';

/** 软锁租约 TTL（R63）：90s 心跳续期、惰性过期——无定时器，读写路径按
 *  editingSince 与 now 比对判定（heartbeatLease 以条件更新兜同语义） */
const LEASE_TTL_MS = 90_000;

/** 团队凭据元数据块（四期四线 R83 对齐链 wire 数据源——T3 拉取/同步编排
 *  据此做版本比对与 vaultGet 决策；ref=TeamCredential.id） */
export interface CaseCredentialMeta {
  ref: string;
  version: number;
  lastRefreshedAt: Date;
}

/** 用例摘要（列表/详情公共形状）：createdBy/lastModifiedBy 为 displayName
 *  （经 TeamMember 表批量取回）；editing 仅租约有效（90s 惰性判定）时非 null；
 *  credential 无关联/引用悬空（凭据行不存在）恒 null（不炸读面）——软删
 *  凭据行照常透出（对齐链 vaultGet 404 分支据此走「跳过保留」路径，R83） */
export interface CentralCaseSummary {
  id: string;
  name: string;
  baseUrl: string;
  description?: string | null;
  tagsJson?: string | null;
  version: number;
  createdBy: string;
  lastModifiedBy: string;
  lastModifiedAt: Date;
  editing: { displayName: string; since: Date } | null;
  credential: CaseCredentialMeta | null;
}

/** 乐观锁冲突（通道层 T2 映射 409 body {version, lastModifiedBy}）：携现值
 *  版本与最近修改人 displayName（编辑面提示刷新重试） */
export class VersionConflictError extends Error {
  constructor(
    public currentVersion: number,
    public lastModifiedBy: string,
  ) {
    super(`版本冲突：当前 v${currentVersion}（${lastModifiedBy} 已修改）`);
    this.name = 'VersionConflictError';
  }
}

/** 删除越权（R65：member 仅删自己创建的，owner 任意删；通道层映射 403） */
export class CentralCaseForbiddenError extends Error {
  constructor(message = '无权删除该用例（仅创建者本人或 owner）') {
    super(message);
    this.name = 'CentralCaseForbiddenError';
  }
}

/** 操作者身份（member 面已鉴权，role 供 deleteCase 权限判定） */
export interface MemberActor {
  memberId: string;
  role: 'owner' | 'member';
}

/** createCase 审计动作：casePublish（本地发布流 R61）/caseCreate（团队区
 *  新建草稿）同用本方法，通道层按上游通道指定（缺省 casePublish） */
export type CreateCaseAuditAction = 'casePublish' | 'caseCreate';

/**
 * 中心共享用例库域服务（四期二线 spec 2026-11-28，Task 1 纯逻辑层——通道/
 * capability 归 T2；四期四线团队凭据 vault 扩：createCase/updateCase 挂
 * credentialRef 当前引用 + getCase/listCases 透出 credential 元数据块 R79/
 * R83——引用是当前行属性不进版本快照）。乐观锁=version 条件更新恰一行
 * （updateMany where 带卫
 * 条件，joinByInvite 原子扣减先例），count=0 查现值抛 VersionConflictError
 * 按 displayName 归因；主写径（建行/升版+快照、删行+版本级联）事务一体；
 * 审计经 TeamMemberService.logAction（通道层同源白名单入活动流 R60）；
 * 软锁租约三操作走裸 UPDATE 条件语句（R50 touchLastSeen 先例——防 @updatedAt
 * 连带，guard 全部编码在 WHERE 里竞态安全）。displayName 经 TeamMember 表
 * 批量取回（一次 where id in，防 N+1，member-display 单源）。业务错误一律
 * BusinessException。
 */
@Injectable()
export class CentralCaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 建中心用例（casePublish 发布流/caseCreate 团队区新建同用）：主行
   *  version=1 + 首版快照同事务；credentialRef 为团队凭据引用挂当前行
   *  （R79——凭据引用是当前行属性**不进版本快照**）；审计按通道指定动作
   *  落行（detail 记 caseId+version）。 */
  async createCase(
    input: {
      name: string;
      baseUrl: string;
      description?: string | null;
      stepsJson: string;
      tagsJson?: string | null;
      configJson?: string | null;
      credentialRef?: string | null;
    },
    by: MemberActor,
    auditAction: CreateCaseAuditAction = 'casePublish',
  ): Promise<{ id: string; version: 1 }> {
    const now = new Date();
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.centralTestCase.create({
        data: {
          name: input.name,
          baseUrl: input.baseUrl,
          description: input.description ?? null,
          stepsJson: input.stepsJson,
          tagsJson: input.tagsJson ?? null,
          configJson: input.configJson ?? null,
          credentialId: input.credentialRef ?? null,
          version: 1,
          createdByMemberId: by.memberId,
          lastModifiedByMemberId: by.memberId,
          lastModifiedAt: now,
        },
      });
      await tx.centralTestCaseVersion.create({
        data: {
          caseId: row.id,
          version: 1,
          name: input.name,
          baseUrl: input.baseUrl,
          stepsJson: input.stepsJson,
          configJson: input.configJson ?? null,
          modifiedByMemberId: by.memberId,
          modifiedAt: now,
        },
      });
      return row;
    });
    await this.teamMembers.logAction(
      by.memberId,
      auditAction,
      `caseId=${created.id};version=1`,
    );
    return { id: created.id, version: 1 };
  }

  /** 更新（乐观锁）：version 条件更新恰一行——count=0 查现值抛
   *  VersionConflictError（currentVersion+displayName 归因，版本链不虚增、
   *  败者不落快照不落审计）；成功=version+1+合并后内容新快照+审计。patch
   *  缺省字段不连带；description/tagsJson/configJson 显式 null 即清空
   *  （Prisma undefined 语义=不动；configJson 清空=回全缺省——EN1）；快照
   *  取合并后状态（显式 null 不回填旧值）；credentialRef 显式 null 解除
   *  凭据关联、字符串挂新引用（R79——快照逻辑不动 credentialId，回滚/历史
   *  版本不携带凭据引用）。 */
  async updateCase(
    id: string,
    expectedVersion: number,
    patch: {
      name?: string;
      baseUrl?: string;
      description?: string | null;
      stepsJson?: string;
      tagsJson?: string | null;
      configJson?: string | null;
      credentialRef?: string | null;
    },
    by: MemberActor,
  ): Promise<{ version: number }> {
    const now = new Date();
    const version = await this.prisma.$transaction(async (tx) => {
      const current = await tx.centralTestCase.findUnique({ where: { id } });
      if (!current) throw this.notFound();
      const bumped = expectedVersion + 1;
      const claimed = await tx.centralTestCase.updateMany({
        where: { id, version: expectedVersion },
        data: {
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.baseUrl !== undefined && { baseUrl: patch.baseUrl }),
          ...(patch.description !== undefined && {
            description: patch.description,
          }),
          ...(patch.stepsJson !== undefined && { stepsJson: patch.stepsJson }),
          ...(patch.tagsJson !== undefined && { tagsJson: patch.tagsJson }),
          ...(patch.configJson !== undefined && {
            configJson: patch.configJson,
          }),
          ...(patch.credentialRef !== undefined && {
            credentialId: patch.credentialRef,
          }),
          version: bumped,
          lastModifiedByMemberId: by.memberId,
          lastModifiedAt: now,
        },
      });
      if (claimed.count === 0) {
        await this.rejectConflict(tx, id);
      }
      await tx.centralTestCaseVersion.create({
        data: {
          caseId: id,
          version: bumped,
          name: patch.name ?? current.name,
          baseUrl: patch.baseUrl ?? current.baseUrl,
          stepsJson: patch.stepsJson ?? current.stepsJson,
          configJson:
            patch.configJson !== undefined
              ? patch.configJson
              : current.configJson,
          modifiedByMemberId: by.memberId,
          modifiedAt: now,
        },
      });
      return bumped;
    });
    await this.teamMembers.logAction(
      by.memberId,
      'caseUpdate',
      `caseId=${id};version=${version}`,
    );
    return { version };
  }

  /** 详情全量（casePull 拉取/caseGet 的 server 面）：摘要 + stepsJson +
   *  configJson（EN1 执行配置透出——旧端拉取字段缺席即 null 全缺省）+
   *  credential 元数据块（R83 对齐链数据源）。 */
  async getCase(
    id: string,
  ): Promise<
    CentralCaseSummary & { stepsJson: string; configJson: string | null }
  > {
    const row = await this.prisma.centralTestCase.findUnique({ where: { id } });
    if (!row) throw this.notFound();
    const names = await fetchDisplayNameMap(this.prisma, [
      row.createdByMemberId,
      row.lastModifiedByMemberId,
      ...(row.editingMemberId ? [row.editingMemberId] : []),
    ]);
    const credMeta = await this.credentialMetaMap([row.credentialId]);
    return {
      id: row.id,
      name: row.name,
      baseUrl: row.baseUrl,
      description: row.description,
      tagsJson: row.tagsJson,
      version: row.version,
      stepsJson: row.stepsJson,
      configJson: row.configJson,
      createdBy: names.get(row.createdByMemberId) ?? REMOVED_MEMBER_NAME,
      lastModifiedBy:
        names.get(row.lastModifiedByMemberId) ?? REMOVED_MEMBER_NAME,
      lastModifiedAt: row.lastModifiedAt,
      editing: this.leaseView(row, names),
      credential: row.credentialId
        ? (credMeta.get(row.credentialId) ?? null)
        : null,
    };
  }

  /** 列表（lastModifiedAt 倒序，索引即序）：不含 stepsJson（列表面瘦身），
   *  editing 惰性判定同 getCase；credential 元数据批量取回（R83 同步对齐
   *  数据源）。 */
  async listCases(): Promise<CentralCaseSummary[]> {
    const rows = await this.prisma.centralTestCase.findMany({
      orderBy: { lastModifiedAt: 'desc' },
    });
    const names = await fetchDisplayNameMap(
      this.prisma,
      rows.flatMap((row) => [
        row.createdByMemberId,
        row.lastModifiedByMemberId,
        ...(row.editingMemberId ? [row.editingMemberId] : []),
      ]),
    );
    const credMeta = await this.credentialMetaMap(
      rows.map((row) => row.credentialId),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      baseUrl: row.baseUrl,
      description: row.description,
      tagsJson: row.tagsJson,
      version: row.version,
      createdBy: names.get(row.createdByMemberId) ?? REMOVED_MEMBER_NAME,
      lastModifiedBy:
        names.get(row.lastModifiedByMemberId) ?? REMOVED_MEMBER_NAME,
      lastModifiedAt: row.lastModifiedAt,
      editing: this.leaseView(row, names),
      credential: row.credentialId
        ? (credMeta.get(row.credentialId) ?? null)
        : null,
    }));
  }

  /** 删除（R65：member 仅删自己创建的，owner 任意）：未知拒 NOT_FOUND、
   *  越权抛 CentralCaseForbiddenError（通道层映射 403）；硬删主行+版本快照
   *  事务级联（无外键，手动清）；审计 caseDelete。 */
  async deleteCase(id: string, by: MemberActor): Promise<void> {
    const row = await this.prisma.centralTestCase.findUnique({
      where: { id },
    });
    if (!row) throw this.notFound();
    if (by.role !== 'owner' && row.createdByMemberId !== by.memberId) {
      throw new CentralCaseForbiddenError();
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.centralTestCase.delete({ where: { id } });
      await tx.centralTestCaseVersion.deleteMany({ where: { caseId: id } });
    });
    await this.teamMembers.logAction(
      by.memberId,
      'caseDelete',
      `caseId=${id};version=${row.version}`,
    );
  }

  /** 版本历史（倒序）：append-only 快照链只读面，不含 stepsJson。 */
  async versionList(id: string): Promise<
    Array<{
      version: number;
      name: string;
      baseUrl: string;
      modifiedBy: string;
      modifiedAt: Date;
    }>
  > {
    const row = await this.prisma.centralTestCase.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!row) throw this.notFound();
    const versions = await this.prisma.centralTestCaseVersion.findMany({
      where: { caseId: id },
      orderBy: { version: 'desc' },
    });
    const names = await fetchDisplayNameMap(
      this.prisma,
      versions.map((v) => v.modifiedByMemberId),
    );
    return versions.map((v) => ({
      version: v.version,
      name: v.name,
      baseUrl: v.baseUrl,
      modifiedBy: names.get(v.modifiedByMemberId) ?? REMOVED_MEMBER_NAME,
      modifiedAt: v.modifiedAt,
    }));
  }

  /** 回滚（R66/R71）：以目标版快照内容为 新 version 追加（历史只增不改），
   *  乐观锁与 update 同语义（expectedVersion 条件更新恰一行，竞态败者 409
   *  归因）；目标版不存在拒 NOT_FOUND。快照含 name/baseUrl/stepsJson/
   *  configJson 四字段（描述/标签不在版本化面；configJson 入快照列——
   *  EN1 工程版批 1，缺则回滚丢配置），故还原这四字段。 */
  async rollbackCase(
    id: string,
    targetVersion: number,
    expectedVersion: number,
    by: MemberActor,
  ): Promise<{ version: number }> {
    const now = new Date();
    const version = await this.prisma.$transaction(async (tx) => {
      const current = await tx.centralTestCase.findUnique({ where: { id } });
      if (!current) throw this.notFound();
      const target = await tx.centralTestCaseVersion.findFirst({
        where: { caseId: id, version: targetVersion },
      });
      if (!target) {
        throw BusinessException.of('目标版本不存在', ErrorCodeEnum.NOT_FOUND);
      }
      const bumped = expectedVersion + 1;
      const claimed = await tx.centralTestCase.updateMany({
        where: { id, version: expectedVersion },
        data: {
          name: target.name,
          baseUrl: target.baseUrl,
          stepsJson: target.stepsJson,
          configJson: target.configJson,
          version: bumped,
          lastModifiedByMemberId: by.memberId,
          lastModifiedAt: now,
        },
      });
      if (claimed.count === 0) {
        await this.rejectConflict(tx, id);
      }
      await tx.centralTestCaseVersion.create({
        data: {
          caseId: id,
          version: bumped,
          name: target.name,
          baseUrl: target.baseUrl,
          stepsJson: target.stepsJson,
          configJson: target.configJson,
          modifiedByMemberId: by.memberId,
          modifiedAt: now,
        },
      });
      return bumped;
    });
    await this.teamMembers.logAction(
      by.memberId,
      'caseRollback',
      `caseId=${id};version=${version}`,
    );
    return { version };
  }

  /** 取软锁（R63 非排他）：他人有效租约在场→不抢占仅返回 occupant；
   *  空/过期/本人→条件更新取得并续 editingSince=now。guard 全编码在 WHERE
   *  （竞态安全，joinByInvite 原子扣减先例）；0 行=有效租约被他人持有。 */
  async acquireLease(
    id: string,
    by: MemberActor,
  ): Promise<{ occupant: { displayName: string; since: Date } | null }> {
    const exists = await this.prisma.centralTestCase.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) throw this.notFound();
    const cutoff = new Date(Date.now() - LEASE_TTL_MS);
    const claimed = await this.prisma.$executeRaw`
      UPDATE "CentralTestCase"
      SET "editingMemberId" = ${by.memberId}, "editingSince" = ${new Date()}
      WHERE "id" = ${id}
        AND ("editingMemberId" IS NULL
          OR "editingMemberId" = ${by.memberId}
          OR "editingSince" IS NULL
          OR "editingSince" < ${cutoff})`;
    if (claimed === 0) {
      const fresh = await this.prisma.centralTestCase.findUnique({
        where: { id },
      });
      if (fresh?.editingMemberId && fresh.editingSince) {
        return {
          occupant: {
            displayName: await this.displayNameOf(fresh.editingMemberId),
            since: fresh.editingSince,
          },
        };
      }
      // 防御面：0 行但现值无在场租约（极端竞态窗口）——软锁非排他，乐观锁
      // 才是一致性防线，按未占用返回即可（heartbeat 不续、写入照走乐观锁）
    }
    return { occupant: null };
  }

  /** 心跳续租：仅本人有效租约在场时续期——空/他人/过期/用例不存在一律
   *  条件更新 0 行静默无操作（软锁仅提示不阻断，过期重取走 acquireLease）。 */
  async heartbeatLease(id: string, by: MemberActor): Promise<void> {
    const cutoff = new Date(Date.now() - LEASE_TTL_MS);
    await this.prisma.$executeRaw`
      UPDATE "CentralTestCase" SET "editingSince" = ${new Date()}
      WHERE "id" = ${id}
        AND "editingMemberId" = ${by.memberId}
        AND "editingSince" > ${cutoff}`;
  }

  /** 释放租约：仅清本人租约（WHERE 限 editingMemberId=self），他人/不在场
   *  静默无操作。裸 UPDATE 不连带 updatedAt（R50 先例）。 */
  async releaseLease(id: string, by: MemberActor): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "CentralTestCase"
      SET "editingMemberId" = NULL, "editingSince" = NULL
      WHERE "id" = ${id} AND "editingMemberId" = ${by.memberId}`;
  }

  /** 租约有效性（90s 惰性判定）：editingSince 在 TTL 内才有效 */
  private leaseFresh(editingSince: Date | null): boolean {
    return (
      editingSince !== null &&
      Date.now() - editingSince.getTime() < LEASE_TTL_MS
    );
  }

  /** 读面租约视图：无效/不在场 → null；有效 → 持有人 displayName+since */
  private leaseView(
    row: { editingMemberId: string | null; editingSince: Date | null },
    names: Map<string, string>,
  ): { displayName: string; since: Date } | null {
    if (!row.editingMemberId || !row.editingSince) return null;
    if (!this.leaseFresh(row.editingSince)) return null;
    return {
      displayName: names.get(row.editingMemberId) ?? REMOVED_MEMBER_NAME,
      since: row.editingSince,
    };
  }

  /** 团队凭据元数据批量取回（四期四线 R83）：一次 where id in 防引用行
   *  N+1；行存在即透出当前版（**软删行照常透出**——对齐链 vaultGet 404
   *  分支据此走「跳过保留」路径，R83/R80）；悬空/无引用 → map 无键 →
   *  读面 credential=null（引用悬空不炸 get）。 */
  private async credentialMetaMap(
    ids: Array<string | null>,
  ): Promise<Map<string, CaseCredentialMeta>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.teamCredential.findMany({
      where: { id: { in: unique } },
      select: { id: true, version: true, lastRefreshedAt: true },
    });
    return new Map(
      rows.map((r) => [
        r.id,
        { ref: r.id, version: r.version, lastRefreshedAt: r.lastRefreshedAt },
      ]),
    );
  }

  /** 单成员 displayName（409 归因面） */
  private async displayNameOf(memberId: string): Promise<string> {
    const row = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
      select: { displayName: true },
    });
    return row?.displayName ?? REMOVED_MEMBER_NAME;
  }

  /** 乐观锁败者归因：按现值抛 VersionConflictError（displayName 非 memberId）；
   *  行在竞态窗口内被删则按 NOT_FOUND 归因 */
  private async rejectConflict(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<never> {
    const fresh = await tx.centralTestCase.findUnique({ where: { id } });
    if (!fresh) throw this.notFound();
    throw new VersionConflictError(
      fresh.version,
      await this.displayNameOf(fresh.lastModifiedByMemberId),
    );
  }

  private notFound(): BusinessException {
    return BusinessException.of('用例不存在', ErrorCodeEnum.NOT_FOUND);
  }
}
