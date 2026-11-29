// 四期四线团队凭据 vault（spec 2026-11-29）Task 1：VaultService + 团队主密钥
// 降级链服务级单测——密钥三分支（env hex 32B 命中 / env 坏格式 throw / 缺省
// 生成落 option 行 degraded）/upload 三分支（新建 v1 / 活跃同名追版 +
// lastRefreshedAt 刷新 / 软删同名隐式恢复 restored=true 审计双行）/版本截断
// 只留 5（rollback 被截版 → NotFound，Review Focus 4）/rollback 不解封
// （目标版密文原样拷贝为新版）/get 软删拒 + 解封失败 VaultKeyMismatchError
// （Review Focus 2）/list 含软删行 + stale 14 天判定 + versions 倒序无 blob /
// 权限矩阵（R75：软删/改名=创建者或 owner，其余任意 member）/rename 撞名
// Conflict（含软删同名，R84 唯一含软删行）/审计六 action 活动流白名单
// （TEAM_ACTIVITY_ACTIONS 扩六）+ blob 明文不入审计（R81）。
// 真临时库照 createTestDb 先例；密钥链 describe 首位隔离 env/option 行/缓存。
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { encryptField } from '@tianshu/core';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import {
  CentralCaseForbiddenError,
  type MemberActor,
} from 'src/modules/team/central-case.service';
import {
  TEAM_KEY_ENV,
  TEAM_KEY_OPTION_NAME,
  getTeamMasterKey,
  resetTeamMasterKeyCacheForTest,
} from 'src/modules/team/vault-key';
import {
  VAULT_FIELD,
  VaultKeyMismatchError,
  VaultService,
} from 'src/modules/team/vault.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import { createTestDb, type TestDb } from '../support/test-db';

/** sha256 hex（直插成员行 akHash 造数用，与 service 内部同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** 陈旧判定临界天数（R78：超 14 天 stale——15 天 true / 13 天 false 钉边界） */
const DAY_MS = 24 * 60 * 60 * 1000;

describe('团队凭据 vault（四期四线 spec 2026-11-29）', () => {
  let db: TestDb;
  let teamMembers: TeamMemberService;
  let svc: VaultService;
  let jia: MemberActor; // 普通成员 甲
  let yi: MemberActor; // 普通成员 乙
  let ownerWang: MemberActor; // owner 王

  /** 直插成员行（角色/显示名自定）并回 actor 身份 */
  async function insertMember(
    displayName: string,
    role: 'owner' | 'member',
  ): Promise<MemberActor> {
    const row = await db.prisma.teamMember.create({
      data: {
        displayName,
        role,
        akHash: sha256Hex(randomUUID()),
        status: 'active',
      },
    });
    return { memberId: row.id, role: row.role as 'owner' | 'member' };
  }

  /** 清掉团队主密钥 option 行（密钥链用例间隔离） */
  async function clearKeyOptionRow(): Promise<void> {
    await db.prisma.option.deleteMany({
      where: { type: 'app', name: TEAM_KEY_OPTION_NAME },
    });
  }

  beforeAll(async () => {
    db = await createTestDb();
    teamMembers = new TeamMemberService(db.prisma);
    svc = new VaultService(db.prisma, teamMembers);
    jia = await insertMember('成员甲', 'member');
    yi = await insertMember('成员乙', 'member');
    ownerWang = await insertMember('王owner', 'owner');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  describe('getTeamMasterKey 降级链（R74）', () => {
    const originalEnv = process.env[TEAM_KEY_ENV];

    afterEach(() => {
      // env 还原 + 缓存清场（每例隔离；末态 option 行留给 VaultService describe 复用）
      if (originalEnv === undefined) {
        delete process.env[TEAM_KEY_ENV];
      } else {
        process.env[TEAM_KEY_ENV] = originalEnv;
      }
      resetTeamMasterKeyCacheForTest();
    });

    afterAll(() => {
      resetTeamMasterKeyCacheForTest();
    });

    it('env hex 32B 命中：直接用之 degraded=false，不落 option 行', async () => {
      await clearKeyOptionRow();
      const hex = 'ab'.repeat(32);
      process.env[TEAM_KEY_ENV] = hex;
      const { key, degraded } = await getTeamMasterKey(db.prisma);
      expect(key.toString('hex')).toBe(hex);
      expect(degraded).toBe(false);
      expect(
        await db.prisma.option.count({
          where: { type: 'app', name: TEAM_KEY_OPTION_NAME },
        }),
      ).toBe(0);
    });

    it('env 存在但格式坏（非 hex / 长度不足 32B）：throw 不静默换钥', async () => {
      process.env[TEAM_KEY_ENV] = 'not-hex-at-all';
      await expect(getTeamMasterKey(db.prisma)).rejects.toThrow(/格式非法/);
      process.env[TEAM_KEY_ENV] = 'ab'.repeat(16); // 16B 不足 32B 同拒
      await expect(getTeamMasterKey(db.prisma)).rejects.toThrow();
    });

    it('env 缺省无行：randomBytes 生成 + hex:v1: 落 option 行 + degraded=true', async () => {
      delete process.env[TEAM_KEY_ENV];
      await clearKeyOptionRow();
      const first = await getTeamMasterKey(db.prisma);
      expect(first.degraded).toBe(true);
      expect(first.key.length).toBe(32);
      const row = await db.prisma.option.findUnique({
        where: {
          type_name: { type: 'app', name: TEAM_KEY_OPTION_NAME },
        },
      });
      expect(row!.value).toBe(`hex:v1:${first.key.toString('hex')}`);
      // 二次调用走运行时缓存：同钥不重复生成
      const second = await getTeamMasterKey(db.prisma);
      expect(second.key.toString('hex')).toBe(first.key.toString('hex'));
    });

    it('env 缺省已有行：hex:v1: 加载 degraded=true（落库即降级形态）', async () => {
      delete process.env[TEAM_KEY_ENV];
      await clearKeyOptionRow();
      const seeded = 'cd'.repeat(32);
      await db.prisma.option.create({
        data: {
          type: 'app',
          name: TEAM_KEY_OPTION_NAME,
          value: `hex:v1:${seeded}`,
        },
      });
      const { key, degraded } = await getTeamMasterKey(db.prisma);
      expect(key.toString('hex')).toBe(seeded);
      expect(degraded).toBe(true);
    });
  });

  describe('VaultService', () => {
    const originalEnv = process.env[TEAM_KEY_ENV];

    beforeAll(() => {
      // 防御：并行流/宿主环境若注入 env，服务面用例统一走 option 行密钥
      delete process.env[TEAM_KEY_ENV];
      resetTeamMasterKeyCacheForTest();
    });

    afterAll(() => {
      if (originalEnv === undefined) {
        delete process.env[TEAM_KEY_ENV];
      } else {
        process.env[TEAM_KEY_ENV] = originalEnv;
      }
      resetTeamMasterKeyCacheForTest();
    });

    describe('upload 三分支（按名 upsert，同事务）', () => {
      it('不存在→新建 v1：建行+首版密文+vaultUpload 审计（detail 无 blob 明文，R81）', async () => {
        const plaintext =
          '{"cookies":[{"name":"sid","value":"secret-value-123"}]}';
        const created = await svc.upload({ name: '凭据甲', plaintext }, jia);
        expect(created.version).toBe(1);
        expect(created.restored).toBe(false);
        expect(created.id).toBeTruthy();
        const row = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(row).toMatchObject({
          name: '凭据甲',
          version: 1,
          createdByMemberId: jia.memberId,
          lastModifiedByMemberId: jia.memberId,
          deletedAt: null,
        });
        // blob 密文形态（enc:v1 信封）+ 解封回原明文（seal/open roundtrip）
        const ver1 = await db.prisma.teamCredentialVersion.findFirst({
          where: { credentialId: created.id, version: 1 },
        });
        expect(ver1!.sealedBlob.startsWith('enc:v1:')).toBe(true);
        const got = await svc.get(created.id);
        expect(got.plaintext).toBe(plaintext);
        expect(got.version).toBe(1);
        expect(got.lastRefreshedAt).toBeTruthy();
        // 审计 vaultUpload：detail 只记 id+version，blob 明文不入审计（R81）
        const log = await db.prisma.memberActionLog.findFirst({
          where: { memberId: jia.memberId, action: 'vaultUpload' },
        });
        expect(log!.detail).toBe(`credentialId=${created.id};version=1`);
        expect(log!.detail!).not.toContain('secret-value-123');
      });

      it('活跃同名→追版：version 递增 + lastRefreshedAt 刷新 + 历史追加，createdBy 不变', async () => {
        const created = await svc.upload(
          { name: '凭据乙', plaintext: 'v1-secret' },
          jia,
        );
        // 回拨 lastRefreshedAt 让刷新效果可观测
        await db.prisma.teamCredential.update({
          where: { id: created.id },
          data: { lastRefreshedAt: new Date(Date.now() - 60_000) },
        });
        const updated = await svc.upload(
          { name: '凭据乙', plaintext: 'v2-secret' },
          yi,
        );
        expect(updated).toEqual({
          id: created.id,
          version: 2,
          restored: false,
        });
        const row = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(row!.version).toBe(2);
        expect(row!.createdByMemberId).toBe(jia.memberId);
        expect(row!.lastModifiedByMemberId).toBe(yi.memberId);
        expect(row!.lastRefreshedAt.getTime()).toBeGreaterThan(
          Date.now() - 30_000,
        );
        expect((await svc.get(created.id)).plaintext).toBe('v2-secret');
        const versions = await db.prisma.teamCredentialVersion.findMany({
          where: { credentialId: created.id },
          orderBy: { version: 'asc' },
        });
        expect(versions.map((v) => v.version)).toEqual([1, 2]);
        expect(versions[1].modifiedByMemberId).toBe(yi.memberId);
      });

      it('软删同名→隐式恢复：restored=true + 追版 + deletedAt 清空 + vaultRestore 审计补行（双行）', async () => {
        const created = await svc.upload(
          { name: '凭据丙', plaintext: 'c1' },
          jia,
        );
        await svc.softDelete(created.id, jia); // 创建者软删
        const deleted = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(deleted!.deletedAt).toBeTruthy();
        const reup = await svc.upload({ name: '凭据丙', plaintext: 'c2' }, yi);
        expect(reup).toEqual({ id: created.id, version: 2, restored: true });
        const row = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(row!.deletedAt).toBeNull();
        expect(row!.version).toBe(2);
        expect((await svc.get(created.id)).plaintext).toBe('c2');
        // 审计双行：vaultUpload + vaultRestore 同人同凭据（隐式恢复语义）
        const uploadLog = await db.prisma.memberActionLog.findFirst({
          where: {
            memberId: yi.memberId,
            action: 'vaultUpload',
            detail: { contains: `credentialId=${created.id}` },
          },
        });
        const restoreLog = await db.prisma.memberActionLog.findFirst({
          where: {
            memberId: yi.memberId,
            action: 'vaultRestore',
            detail: { contains: `credentialId=${created.id}` },
          },
        });
        expect(uploadLog).toBeTruthy();
        expect(restoreLog).toBeTruthy();
        expect(uploadLog!.detail).toContain(`version=2`);
        expect(restoreLog!.detail).toContain(`version=2`);
      });
    });

    describe('版本截断（R80 只留 5）与 rollback', () => {
      let dingId: string; // 凭据丁：追 7 版的截断/回滚载体

      beforeAll(async () => {
        const created = await svc.upload(
          { name: '凭据丁', plaintext: 'd1' },
          jia,
        );
        dingId = created.id;
        for (const p of ['d2', 'd3', 'd4', 'd5', 'd6', 'd7']) {
          await svc.upload({ name: '凭据丁', plaintext: p }, jia);
        }
      });

      it('追 7 版只留最新 5（v3–v7）；rollback 被截掉的版 → NotFound（Review Focus 4）', async () => {
        const row = await db.prisma.teamCredential.findUnique({
          where: { id: dingId },
        });
        expect(row!.version).toBe(7);
        const versions = await db.prisma.teamCredentialVersion.findMany({
          where: { credentialId: dingId },
          orderBy: { version: 'asc' },
        });
        expect(versions.map((v) => v.version)).toEqual([3, 4, 5, 6, 7]);
        await expect(svc.rollback(dingId, 1, jia)).rejects.toBeInstanceOf(
          BusinessException,
        );
        await expect(svc.rollback(dingId, 2, jia)).rejects.toBeInstanceOf(
          BusinessException,
        );
      });

      it('rollback 成功：以目标版密文原样为新版（不解封）+ version 递增 + 截断维持 5 + 审计', async () => {
        const target = await db.prisma.teamCredentialVersion.findFirst({
          where: { credentialId: dingId, version: 5 },
        });
        const rolled = await svc.rollback(dingId, 5, yi);
        expect(rolled.version).toBe(8);
        const row = await db.prisma.teamCredential.findUnique({
          where: { id: dingId },
        });
        expect(row!.version).toBe(8);
        expect(row!.lastModifiedByMemberId).toBe(yi.memberId);
        // 解封后内容等于目标版（v5='d5'）
        expect((await svc.get(dingId)).plaintext).toBe('d5');
        // 不解封证据：v8 密文与目标版 v5 密文字节一致（加密带随机 nonce，
        // 密文相同只可能原样拷贝）
        const v8 = await db.prisma.teamCredentialVersion.findFirst({
          where: { credentialId: dingId, version: 8 },
        });
        expect(v8!.sealedBlob).toBe(target!.sealedBlob);
        // 追版后截断维持 5：kept [4,5,6,7,8]
        const kept = await db.prisma.teamCredentialVersion.findMany({
          where: { credentialId: dingId },
          orderBy: { version: 'asc' },
        });
        expect(kept.map((v) => v.version)).toEqual([4, 5, 6, 7, 8]);
        const log = await db.prisma.memberActionLog.findFirst({
          where: { memberId: yi.memberId, action: 'vaultRollback' },
        });
        expect(log!.detail).toContain(`credentialId=${dingId}`);
        expect(log!.detail).toContain('version=8');
      });

      it('目标版本不存在（未知凭据/未知版本）拒 NOT_FOUND', async () => {
        await expect(svc.rollback(randomUUID(), 1, jia)).rejects.toBeInstanceOf(
          BusinessException,
        );
        await expect(svc.rollback(dingId, 99, jia)).rejects.toBeInstanceOf(
          BusinessException,
        );
      });
    });

    describe('get', () => {
      it('软删行拒 NOT_FOUND（R80）；restore 后可读', async () => {
        const created = await svc.upload(
          { name: '凭据戊', plaintext: 'e1' },
          jia,
        );
        await svc.softDelete(created.id, jia);
        await expect(svc.get(created.id)).rejects.toBeInstanceOf(
          BusinessException,
        );
        await svc.restore(created.id, yi); // 任意 member 恢复（R75）
        expect((await svc.get(created.id)).plaintext).toBe('e1');
      });

      it('解封失败（他人钥密封的密文）→ VaultKeyMismatchError（Review Focus 2），行不破坏', async () => {
        const created = await svc.upload(
          { name: '凭据己', plaintext: 'f1' },
          jia,
        );
        const before = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        // 人为塞坏密文：同字段名、异密钥密封（模拟换钥——GCM 认证必败）
        await db.prisma.teamCredentialVersion.updateMany({
          where: { credentialId: created.id },
          data: {
            sealedBlob: encryptField(randomBytes(32), VAULT_FIELD, 'f1'),
          },
        });
        let caught: unknown;
        try {
          await svc.get(created.id);
        } catch (e) {
          caught = e;
        }
        expect(caught).toBeInstanceOf(VaultKeyMismatchError);
        // 读路径不破坏数据：行 version/deletedAt 原样
        const after = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(after!.version).toBe(before!.version);
        expect(after!.deletedAt).toBeNull();
      });

      it('未知凭据拒 NOT_FOUND', async () => {
        await expect(svc.get(randomUUID())).rejects.toBeInstanceOf(
          BusinessException,
        );
      });
    });

    describe('list（含软删 + stale 判定 + versions 倒序）', () => {
      it('软删行在列表（恢复面）/stale 15 天 true 13 天 false/versions 倒序无 blob/byteSize/displayName', async () => {
        // 清场：前面 describe 已落多行凭据，排序断言要求全表恰三行
        await db.prisma.teamCredential.deleteMany({});
        await db.prisma.teamCredentialVersion.deleteMany({});
        const fresh = await svc.upload(
          { name: '新鲜凭据', plaintext: 'n1' },
          jia,
        );
        const staleCred = await svc.upload(
          { name: '陈旧凭据', plaintext: 's1' },
          yi,
        );
        const edge = await svc.upload(
          { name: '临界凭据', plaintext: 'm1' },
          jia,
        );
        // 追版 v2（by 甲，倒序面）——追版刷新 lastRefreshedAt，回拨须在其后
        await svc.upload({ name: '陈旧凭据', plaintext: 's2' }, jia);
        // 陈旧凭据回拨 15 天（超 14 天阈值 → stale）
        await db.prisma.teamCredential.update({
          where: { id: staleCred.id },
          data: { lastRefreshedAt: new Date(Date.now() - 15 * DAY_MS) },
        });
        // 临界凭据回拨 13 天（未超 → 非 stale）
        await db.prisma.teamCredential.update({
          where: { id: edge.id },
          data: { lastRefreshedAt: new Date(Date.now() - 13 * DAY_MS) },
        });
        await svc.softDelete(fresh.id, jia); // 软删行入列表（UI 恢复面）
        const list = await svc.list();
        expect(list.map((c) => c.name)).toEqual([
          '陈旧凭据',
          '临界凭据',
          '新鲜凭据',
        ]);
        const byName = new Map(list.map((c) => [c.name, c]));
        // 软删行在列表（deletedAt 非 null）
        expect(byName.get('新鲜凭据')!.deletedAt).toBeTruthy();
        // stale 判定（R78：lastRefreshedAt 超 14 天）
        expect(byName.get('陈旧凭据')!.stale).toBe(true);
        expect(byName.get('临界凭据')!.stale).toBe(false);
        expect(byName.get('新鲜凭据')!.stale).toBe(false);
        // 版本列表倒序、无 blob、modifiedBy 为 displayName
        const staleEntry = byName.get('陈旧凭据')!;
        expect(staleEntry.version).toBe(2);
        expect(staleEntry.versions.map((v) => v.version)).toEqual([2, 1]);
        expect(staleEntry.createdBy).toBe('成员乙');
        expect(staleEntry.lastModifiedBy).toBe('成员甲');
        expect(staleEntry.versions[0].modifiedBy).toBe('成员甲');
        expect(staleEntry.versions[1].modifiedBy).toBe('成员乙');
        for (const item of list) {
          expect('sealedBlob' in item).toBe(false);
          for (const v of item.versions) {
            expect('sealedBlob' in v).toBe(false);
          }
        }
        // byteSize = 当前版密文 UTF-8 字节数（与库内 blob 一致）
        const currentBlob = await db.prisma.teamCredentialVersion.findFirst({
          where: { credentialId: staleCred.id, version: 2 },
        });
        expect(staleEntry.byteSize).toBe(
          Buffer.byteLength(currentBlob!.sealedBlob, 'utf8'),
        );
        expect(staleEntry.versions[0].byteSize).toBe(
          Buffer.byteLength(currentBlob!.sealedBlob, 'utf8'),
        );
      });
    });

    describe('权限矩阵（R75：软删/改名=创建者或 owner，restore 任意 member）', () => {
      it('member 软删他人的凭据 → Forbidden 行原样；owner 软删他人凭据放行', async () => {
        const created = await svc.upload(
          { name: '凭据庚', plaintext: 'g1' },
          jia,
        );
        await expect(svc.softDelete(created.id, yi)).rejects.toBeInstanceOf(
          CentralCaseForbiddenError,
        );
        const kept = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(kept!.deletedAt).toBeNull();
        await svc.softDelete(created.id, ownerWang); // owner 任意软删
        const removed = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(removed!.deletedAt).toBeTruthy();
        await svc.restore(created.id, yi); // 任意 member 恢复
      });

      it('创建者自己软删/改名放行；软删幂等（重复 softDelete 无二次审计）', async () => {
        const created = await svc.upload(
          { name: '凭据辛', plaintext: 'h1' },
          yi,
        );
        await svc.softDelete(created.id, yi); // 创建者自己
        const before = await db.prisma.memberActionLog.count({
          where: { memberId: yi.memberId, action: 'vaultDelete' },
        });
        expect(before).toBeGreaterThan(0);
        await svc.softDelete(created.id, yi); // 幂等：无操作无重复审计
        const after = await db.prisma.memberActionLog.count({
          where: { memberId: yi.memberId, action: 'vaultDelete' },
        });
        expect(after).toBe(before);
        await svc.restore(created.id, jia); // 任意 member
        await svc.rename(created.id, '凭据辛2', yi); // 创建者改名
        const renamed = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(renamed!.name).toBe('凭据辛2');
      });

      it('rename 权限同 softDelete：member 改他人凭据名 → Forbidden；owner 放行', async () => {
        const created = await svc.upload(
          { name: '凭据壬', plaintext: 'i1' },
          jia,
        );
        await expect(
          svc.rename(created.id, '凭据壬x', yi),
        ).rejects.toBeInstanceOf(CentralCaseForbiddenError);
        await svc.rename(created.id, '凭据壬x', ownerWang); // owner 放行
        const renamed = await db.prisma.teamCredential.findUnique({
          where: { id: created.id },
        });
        expect(renamed!.name).toBe('凭据壬x');
      });
    });

    describe('rename 撞名（R84 唯一含软删行）', () => {
      it('撞活跃同名 → Conflict（4090）', async () => {
        await svc.upload({ name: '凭据A', plaintext: 'a1' }, jia);
        const b = await svc.upload({ name: '凭据B', plaintext: 'b1' }, yi);
        await expect(svc.rename(b.id, '凭据A', yi)).rejects.toMatchObject({
          code: ErrorCodeEnum.CONFLICT,
        });
      });

      it('撞软删同名同样 Conflict（软删不释放名字，R84）', async () => {
        const a = await svc.upload({ name: '凭据A2', plaintext: 'a2' }, jia);
        await svc.softDelete(a.id, jia);
        const c = await svc.upload({ name: '凭据C', plaintext: 'c1' }, yi);
        await expect(svc.rename(c.id, '凭据A2', yi)).rejects.toMatchObject({
          code: ErrorCodeEnum.CONFLICT,
        });
      });

      it('同名自改名无操作不落审计', async () => {
        const a = await svc.upload({ name: '凭据D', plaintext: 'd' }, jia);
        await svc.rename(a.id, '凭据D', jia);
        const count = await db.prisma.memberActionLog.count({
          where: { memberId: jia.memberId, action: 'vaultRename' },
        });
        expect(count).toBe(0);
      });

      it('正常改名落 vaultRename 审计（detail 记旧名→新名）', async () => {
        const a = await svc.upload({ name: '凭据E', plaintext: 'e' }, jia);
        await svc.rename(a.id, '凭据E2', jia);
        const log = await db.prisma.memberActionLog.findFirst({
          where: { memberId: jia.memberId, action: 'vaultRename' },
        });
        expect(log!.detail).toBe(`credentialId=${a.id};name=凭据E->凭据E2`);
      });
    });

    describe('审计六 action 活动流白名单（TEAM_ACTIVITY_ACTIONS 扩六）', () => {
      it('五个 service 动作 + vaultPull（通道层补记同径）均入活动流；blob 明文不入审计（R81）', async () => {
        // 清场审计表：只看本用例落行
        await db.prisma.memberActionLog.deleteMany({});
        const created = await svc.upload(
          { name: '凭据流', plaintext: 'k1-secret' },
          jia,
        ); // vaultUpload
        await svc.rollback(created.id, 1, jia); // vaultRollback
        await svc.softDelete(created.id, jia); // vaultDelete
        await svc.restore(created.id, yi); // vaultRestore（任意 member）
        await svc.rename(created.id, '凭据流2', ownerWang); // vaultRename（owner）
        // vaultPull 为拉取面审计（T2 通道层经 logAction 补记）——同径直写验证白名单
        await teamMembers.logAction(
          yi.memberId,
          'vaultPull',
          `credentialId=${created.id};version=2`,
        );
        const stream = await teamMembers.listActivity(100);
        const actions = new Set(stream.map((a) => a.action));
        for (const action of [
          'vaultUpload',
          'vaultRollback',
          'vaultDelete',
          'vaultRestore',
          'vaultRename',
          'vaultPull',
        ]) {
          expect(actions.has(action)).toBe(true);
        }
        // blob 明文永不入审计 detail（R81）
        for (const entry of stream) {
          expect(entry.detail ?? '').not.toContain('k1-secret');
        }
      });
    });
  });
});
