import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { decryptField, encryptField } from '@tianshu/core';
import { PrismaService } from 'src/commons/database/prisma.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import {
  CentralCaseForbiddenError,
  type MemberActor,
} from './central-case.service';
import { TeamMemberService } from './team-member.service';
import { getTeamMasterKey } from './vault-key';

/** 陈旧判定阈值（R78）：lastRefreshedAt 超 14 天 → 列表 stale=true */
const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

/** 版本保留上限（R80）：追加后只留最新 5 版，deleteMany 截最旧 */
const KEEP_VERSIONS = 5;

/** displayName 兜底：成员硬删（R55）后用例行仍存 memberId（central-case
 *  同款常量——名字无从取回时列表不破相） */
const REMOVED_MEMBER_NAME = '（已移除成员）';

/**
 * seal/open AAD 字段单点真相（desktop uitest-storage-state CREDENTIAL_FIELD
 * 单源定法同构）：field 参与 crypto-envelope AES-GCM 的 AAD 附加数据——
 * 密封侧（upload）与解封侧（get）必须同源常量，两处漂移即 decryptField
 * 因 AAD 不匹配恒 null → 全部凭据误报 VaultKeyMismatchError。命名照
 * desktop `uitest.credential` 的 namespace.field 形态。
 */
export const VAULT_FIELD = 'teamCredential.sealedBlob';

/** 凭据摘要（vaultList 元数据面，R82 纯元数据不触 blob）：versions 倒序
 *  无 blob；stale=lastRefreshedAt 超 14 天（R78）；byteSize 为当前版密文
 *  UTF-8 字节数 */
export interface VaultSummary {
  id: string;
  name: string;
  version: number;
  createdBy: string;
  lastModifiedBy: string;
  lastModifiedAt: Date;
  lastRefreshedAt: Date;
  deletedAt: Date | null;
  versions: Array<{
    version: number;
    modifiedBy: string;
    modifiedAt: Date;
    byteSize: number;
  }>;
  stale: boolean;
  byteSize: number;
}

/** 换钥/解封失败（GCM 认证败——密钥轮换或密文损坏）：通道层映射明确
 *  错误「团队密钥不匹配，凭据需重录」 */
export class VaultKeyMismatchError extends Error {
  constructor(message = '团队密钥不匹配，凭据需重录') {
    super(message);
    this.name = 'VaultKeyMismatchError';
  }
}

/**
 * 团队凭据 vault 域服务（四期四线 spec 2026-11-29，Task 1 纯逻辑层——
 * 通道/capability teamVault 归 T2）。blob 只以 enc:v1 密文落库（团队钥
 * 经 @tianshu/core crypto-envelope 密封，AAD 绑 VAULT_FIELD）；明文只在
 * upload 入参/get 返回值内存流转（R77/R81——不入日志/审计/错误响应）。
 * name 唯一含软删行（R84 软删不释放名字）：DB 层不建唯一索引，唯一性
 * upload/rename 事务内查改保证（竞态窗口照一线 claim-owner 同级防线接受）。
 * upload 三分支同事务（不存在建 v1 / 活跃同名追版+lastRefreshedAt 刷新 /
 * 软删同名隐式恢复+追版 restored=true，审计补 vaultRestore 双行），追版后
 * 截版只留 KEEP_VERSIONS；rollback 不解封（目标版密文原样拷贝为新版，
 * 不刷新 lastRefreshedAt——新鲜度语义=登录态录制时间，回滚旧内容不虚标
 * 新鲜）。权限（R75）：上传/回滚/Get/列表/恢复=任意 member；软删/
 * 改名=创建者或 owner（复用二线 CentralCaseForbiddenError，通道层映射 403）。
 * 审计经 TeamMemberService.logAction（vaultUpload/vaultRollback/vaultDelete/
 * vaultRestore/vaultRename 五动作本层落行；vaultPull 由 T2 拉取面补记——
 * 六 action 均已入 TEAM_ACTIVITY_ACTIONS 白名单）。displayName 批量取回防
 * N+1（照二线先例）。业务错误一律 BusinessException。
 */
@Injectable()
export class VaultService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 按名 upsert 三分支同事务（照一线 joinByInvite 事务内再查先例——残余
   *  并发同名竞态窗口接受，R84 同级防线）：审计在事务提交后落（照二线
   *  createCase 先例——元数据审计行，丢审计不丢凭据）；隐式恢复补
   *  vaultRestore 行（vaultUpload+vaultRestore 双行）。 */
  async upload(
    input: { name: string; plaintext: string },
    by: MemberActor,
  ): Promise<{ id: string; version: number; restored: boolean }> {
    const { key } = await getTeamMasterKey(this.prisma);
    const sealedBlob = encryptField(key, VAULT_FIELD, input.plaintext);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.teamCredential.findFirst({
        where: { name: input.name },
      });
      if (!existing) {
        // 分支一：不存在 → 建行 v1
        const created = await tx.teamCredential.create({
          data: {
            name: input.name,
            version: 1,
            createdByMemberId: by.memberId,
            lastModifiedByMemberId: by.memberId,
            lastModifiedAt: now,
            lastRefreshedAt: now,
          },
        });
        await tx.teamCredentialVersion.create({
          data: {
            credentialId: created.id,
            version: 1,
            sealedBlob,
            modifiedByMemberId: by.memberId,
            modifiedAt: now,
          },
        });
        return { id: created.id, version: 1, restored: false };
      }
      // 分支二/三共形：活跃同名追版 / 软删同名隐式恢复+追版（deletedAt
      // 清空即恢复；restored 供审计分叉）
      const bumped = existing.version + 1;
      const restored = existing.deletedAt !== null;
      await tx.teamCredential.update({
        where: { id: existing.id },
        data: {
          version: bumped,
          deletedAt: null,
          lastModifiedByMemberId: by.memberId,
          lastModifiedAt: now,
          lastRefreshedAt: now,
        },
      });
      await tx.teamCredentialVersion.create({
        data: {
          credentialId: existing.id,
          version: bumped,
          sealedBlob,
          modifiedByMemberId: by.memberId,
          modifiedAt: now,
        },
      });
      await this.truncateVersions(tx, existing.id, bumped);
      return { id: existing.id, version: bumped, restored };
    });
    await this.teamMembers.logAction(
      by.memberId,
      'vaultUpload',
      `credentialId=${result.id};version=${result.version}`,
    );
    if (result.restored) {
      await this.teamMembers.logAction(
        by.memberId,
        'vaultRestore',
        `credentialId=${result.id};version=${result.version}`,
      );
    }
    return result;
  }

  /** 当前版解封读面（T2 vaultGet/vaultPull 编排消费）：软删行拒（R80）；
   *  解封失败 throw VaultKeyMismatchError（换钥/密文损坏——「凭据需重录」）。 */
  async get(
    id: string,
  ): Promise<{ plaintext: string; version: number; lastRefreshedAt: Date }> {
    const row = await this.prisma.teamCredential.findUnique({ where: { id } });
    if (!row) throw this.notFound();
    if (row.deletedAt) {
      throw BusinessException.of(
        '凭据已删除，恢复后可读取',
        ErrorCodeEnum.NOT_FOUND,
      );
    }
    const current = await this.prisma.teamCredentialVersion.findFirst({
      where: { credentialId: id, version: row.version },
    });
    if (!current) throw this.notFound();
    const { key } = await getTeamMasterKey(this.prisma);
    const plaintext = decryptField(key, VAULT_FIELD, current.sealedBlob);
    if (plaintext === null) {
      throw new VaultKeyMismatchError();
    }
    return {
      plaintext,
      version: row.version,
      lastRefreshedAt: row.lastRefreshedAt,
    };
  }

  /** 凭据列表（R82 vaultList 元数据面）：含软删行（UI 恢复面）；倒序
   *  lastModifiedAt；版本列表合一（倒序无 blob），displayName 批量取回。 */
  async list(): Promise<VaultSummary[]> {
    const creds = await this.prisma.teamCredential.findMany({
      orderBy: { lastModifiedAt: 'desc' },
    });
    if (creds.length === 0) return [];
    const versions = await this.prisma.teamCredentialVersion.findMany({
      where: { credentialId: { in: creds.map((c) => c.id) } },
      orderBy: { version: 'desc' },
    });
    const byCred = new Map<string, typeof versions>();
    for (const v of versions) {
      const bucket = byCred.get(v.credentialId) ?? [];
      bucket.push(v);
      byCred.set(v.credentialId, bucket);
    }
    const names = await this.displayNameMap([
      ...creds.flatMap((c) => [c.createdByMemberId, c.lastModifiedByMemberId]),
      ...versions.map((v) => v.modifiedByMemberId),
    ]);
    const now = Date.now();
    return creds.map((c) => {
      const credVersions = byCred.get(c.id) ?? [];
      const current = credVersions.find((v) => v.version === c.version);
      return {
        id: c.id,
        name: c.name,
        version: c.version,
        createdBy: names.get(c.createdByMemberId) ?? REMOVED_MEMBER_NAME,
        lastModifiedBy:
          names.get(c.lastModifiedByMemberId) ?? REMOVED_MEMBER_NAME,
        lastModifiedAt: c.lastModifiedAt,
        lastRefreshedAt: c.lastRefreshedAt,
        deletedAt: c.deletedAt,
        versions: credVersions.map((v) => ({
          version: v.version,
          modifiedBy: names.get(v.modifiedByMemberId) ?? REMOVED_MEMBER_NAME,
          modifiedAt: v.modifiedAt,
          byteSize: Buffer.byteLength(v.sealedBlob, 'utf8'),
        })),
        stale: now - c.lastRefreshedAt.getTime() > STALE_AFTER_MS,
        byteSize: current ? Buffer.byteLength(current.sealedBlob, 'utf8') : 0,
      };
    });
  }

  /** 版本回滚（R80）：以目标版密文原样为新版追加（不解封——密文拷贝，
   *  换钥后旧版仍可回滚成新版、读时才暴露解封失败）；目标版不存在（含
   *  被截）拒 NOT_FOUND；不动 lastRefreshedAt（新鲜度=登录态录制时间，
   *  回滚旧内容不虚新鲜，R78）；追版后截版维持上限。 */
  async rollback(
    id: string,
    targetVersion: number,
    by: MemberActor,
  ): Promise<{ version: number }> {
    const now = new Date();
    const version = await this.prisma.$transaction(async (tx) => {
      const current = await tx.teamCredential.findUnique({ where: { id } });
      if (!current) throw this.notFound();
      const target = await tx.teamCredentialVersion.findFirst({
        where: { credentialId: id, version: targetVersion },
      });
      if (!target) {
        throw BusinessException.of('目标版本不存在', ErrorCodeEnum.NOT_FOUND);
      }
      const bumped = current.version + 1;
      await tx.teamCredential.update({
        where: { id },
        data: {
          version: bumped,
          lastModifiedByMemberId: by.memberId,
          lastModifiedAt: now,
        },
      });
      await tx.teamCredentialVersion.create({
        data: {
          credentialId: id,
          version: bumped,
          sealedBlob: target.sealedBlob,
          modifiedByMemberId: by.memberId,
          modifiedAt: now,
        },
      });
      await this.truncateVersions(tx, id, bumped);
      return bumped;
    });
    await this.teamMembers.logAction(
      by.memberId,
      'vaultRollback',
      `credentialId=${id};version=${version}`,
    );
    return { version };
  }

  /** 软删（R75 创建者或 owner；软删行 deletedAt 置值；幂等——重复软删
   *  无操作无重复审计）。 */
  async softDelete(id: string, by: MemberActor): Promise<void> {
    const row = await this.prisma.teamCredential.findUnique({
      where: { id },
    });
    if (!row) throw this.notFound();
    this.rejectIfForbidden(row.createdByMemberId, by);
    if (row.deletedAt) return; // 幂等
    await this.prisma.teamCredential.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await this.teamMembers.logAction(
      by.memberId,
      'vaultDelete',
      `credentialId=${id};version=${row.version}`,
    );
  }

  /** 恢复软删（R75 任意 member；undelete 语义；活跃行无操作）。 */
  async restore(id: string, by: MemberActor): Promise<void> {
    const row = await this.prisma.teamCredential.findUnique({
      where: { id },
    });
    if (!row) throw this.notFound();
    if (!row.deletedAt) return; // 活跃行 undelete 无操作
    await this.prisma.teamCredential.update({
      where: { id },
      data: { deletedAt: null },
    });
    await this.teamMembers.logAction(
      by.memberId,
      'vaultRestore',
      `credentialId=${id};version=${row.version}`,
    );
  }

  /** 改名（权限同 softDelete；撞名→Conflict——唯一含软删行，R84）；同名
   *  自改名无操作不落审计；审计 detail 记旧名→新名。 */
  async rename(id: string, name: string, by: MemberActor): Promise<void> {
    const oldName = await this.prisma.$transaction(async (tx) => {
      const row = await tx.teamCredential.findUnique({ where: { id } });
      if (!row) throw this.notFound();
      this.rejectIfForbidden(row.createdByMemberId, by);
      if (row.name === name) return null; // 同名自改名无操作
      const dup = await tx.teamCredential.findFirst({
        where: { name, id: { not: id } },
      });
      if (dup) {
        throw BusinessException.of('凭据名已存在', ErrorCodeEnum.CONFLICT);
      }
      await tx.teamCredential.update({
        where: { id },
        data: {
          name,
          lastModifiedByMemberId: by.memberId,
          lastModifiedAt: new Date(),
        },
      });
      return row.name;
    });
    if (oldName === null) return;
    await this.teamMembers.logAction(
      by.memberId,
      'vaultRename',
      `credentialId=${id};name=${oldName}->${name}`,
    );
  }

  /** 版本截断（R80 只留最新 KEEP_VERSIONS 版）：追版路径统一收口，事务内
   *  deleteMany version < 保留窗最旧（照 brief 口径）。 */
  private async truncateVersions(
    tx: Prisma.TransactionClient,
    id: string,
    currentVersion: number,
  ): Promise<void> {
    await tx.teamCredentialVersion.deleteMany({
      where: {
        credentialId: id,
        version: { lt: currentVersion - KEEP_VERSIONS + 1 },
      },
    });
  }

  /** 软删/改名越权（R75 创建者或 owner，R65 同构）：抛二线同款
   *  CentralCaseForbiddenError（通道层映射 403）。 */
  private rejectIfForbidden(createdByMemberId: string, by: MemberActor): void {
    if (by.role !== 'owner' && createdByMemberId !== by.memberId) {
      throw new CentralCaseForbiddenError(
        '无权操作该凭据（仅创建者本人或 owner）',
      );
    }
  }

  /** displayName 批量取回（一次 where id in 防 N+1）；重复/空 memberId 收敛 */
  private async displayNameMap(
    memberIds: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(memberIds.filter(Boolean))];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.teamMember.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }

  private notFound(): BusinessException {
    return BusinessException.of('凭据不存在', ErrorCodeEnum.NOT_FOUND);
  }
}
