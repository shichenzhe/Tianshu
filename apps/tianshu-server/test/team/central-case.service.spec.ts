// 四期二线中心用例库（spec 2026-11-28）Task 1：CentralCaseService 服务级单测——
// createCase 首版快照与审计 / updateCase 乐观锁（同 expectedVersion 串行双写
// 恰一胜、败者 409 归因携 currentVersion+displayName、版本链不虚增）/
// rollback 旧 expectedVersion 被拒与目标版快照落新 version（R66/R71）/
// deleteCase 权限矩阵（R65：本人可删/member 拒他人/owner 任意删+级联）/
// 软锁租约 90s 惰性过期（R63：空表取得/他人有效不抢占/过期夺取/心跳续期/
// 释放清空）/versionList 倒序。真临时库照 createTestDb 先例；成员行直插
// （displayName 取回面与 TeamMember 表联动锚点）。
import { createHash, randomUUID } from 'node:crypto';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import {
  CentralCaseService,
  CentralCaseForbiddenError,
  VersionConflictError,
  type MemberActor,
} from 'src/modules/team/central-case.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { createTestDb, type TestDb } from '../support/test-db';

/** sha256 hex（直插成员行 akHash 造数用，与 service 内部同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

describe('CentralCaseService（四期二线中心用例库 spec 2026-11-28）', () => {
  let db: TestDb;
  let teamMembers: TeamMemberService;
  let svc: CentralCaseService;
  let jia: MemberActor; // 普通成员 甲
  let yi: MemberActor; // 普通成员 乙
  let ownerWang: MemberActor; // owner 王

  const CASE_BASE = {
    name: '登录流程',
    baseUrl: 'https://example.com',
    description: '登录全链路冒烟',
    stepsJson: JSON.stringify([{ act: 'goto', url: '/login' }]),
    tagsJson: JSON.stringify(['smoke']),
  };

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

  beforeAll(async () => {
    db = await createTestDb();
    teamMembers = new TeamMemberService(db.prisma);
    svc = new CentralCaseService(db.prisma, teamMembers);
    jia = await insertMember('成员甲', 'member');
    yi = await insertMember('成员乙', 'member');
    ownerWang = await insertMember('王owner', 'owner');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  describe('createCase（casePublish/caseCreate 同用）', () => {
    it('建行 version=1 + 首版快照 + casePublish 审计行', async () => {
      const created = await svc.createCase({ ...CASE_BASE }, jia);
      expect(created.version).toBe(1);
      expect(created.id).toBeTruthy();
      const row = await db.prisma.centralTestCase.findUnique({
        where: { id: created.id },
      });
      expect(row).toMatchObject({
        name: CASE_BASE.name,
        baseUrl: CASE_BASE.baseUrl,
        description: CASE_BASE.description,
        tagsJson: CASE_BASE.tagsJson,
        version: 1,
        createdByMemberId: jia.memberId,
        lastModifiedByMemberId: jia.memberId,
      });
      expect(row!.stepsJson).toBe(CASE_BASE.stepsJson);
      expect(row!.editingMemberId).toBeNull();
      expect(row!.editingSince).toBeNull();
      // 首版快照：caseId/version/name/baseUrl/stepsJson 与主行一致
      const snapshot = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: created.id },
      });
      expect(snapshot).toMatchObject({
        caseId: created.id,
        version: 1,
        name: CASE_BASE.name,
        baseUrl: CASE_BASE.baseUrl,
        modifiedByMemberId: jia.memberId,
      });
      expect(snapshot!.stepsJson).toBe(CASE_BASE.stepsJson);
      // 审计行：casePublish，detail 记 caseId+version
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: jia.memberId, action: 'casePublish' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`caseId=${created.id}`);
      expect(log!.detail).toContain('version=1');
    });

    it('auditAction=caseCreate：团队区新建草稿通道审计走 caseCreate', async () => {
      const created = await svc.createCase(
        { name: '草稿', baseUrl: 'https://d.example', stepsJson: '[]' },
        jia,
        'caseCreate',
      );
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: jia.memberId, action: 'caseCreate' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`caseId=${created.id}`);
    });
  });

  describe('updateCase（乐观锁）', () => {
    it('version 递增 + 快照追加 + 审计；未改字段不连带', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      const before = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      const updated = await svc.updateCase(
        id,
        1,
        { name: '登录流程二', stepsJson: '[{"act":"click"}]' },
        yi,
      );
      expect(updated.version).toBe(2);
      const row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.version).toBe(2);
      expect(row!.name).toBe('登录流程二');
      expect(row!.lastModifiedByMemberId).toBe(yi.memberId);
      expect(row!.lastModifiedAt.getTime()).toBeGreaterThanOrEqual(
        before!.lastModifiedAt.getTime(),
      );
      // 未出现在 patch 的字段原样
      expect(row!.baseUrl).toBe(CASE_BASE.baseUrl);
      expect(row!.description).toBe(CASE_BASE.description);
      expect(row!.tagsJson).toBe(CASE_BASE.tagsJson);
      // 快照链：v1 原样保留，v2 为合并后内容
      const versions = await db.prisma.centralTestCaseVersion.findMany({
        where: { caseId: id },
        orderBy: { version: 'asc' },
      });
      expect(versions.map((v) => v.version)).toEqual([1, 2]);
      expect(versions[0].name).toBe(CASE_BASE.name);
      expect(versions[1]).toMatchObject({
        name: '登录流程二',
        baseUrl: CASE_BASE.baseUrl,
        modifiedByMemberId: yi.memberId,
      });
      expect(versions[1].stepsJson).toBe('[{"act":"click"}]');
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: yi.memberId, action: 'caseUpdate' },
      });
      expect(log!.detail).toContain(`caseId=${id}`);
      expect(log!.detail).toContain('version=2');
    });

    it('Review Focus 1/2：同 expectedVersion 串行双 update 恰一胜——败者 VersionConflictError 携 currentVersion+displayName，版本链不虚增', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      // 先手：expectedVersion=1 命中 → v2
      const winner = await svc.updateCase(id, 1, { name: '先手改' }, jia);
      expect(winner.version).toBe(2);
      // 后手：同 expectedVersion=1 → 恰不命中，按现值归因
      let caught: unknown;
      try {
        await svc.updateCase(id, 1, { name: '后手改' }, yi);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(VersionConflictError);
      const conflict = caught as VersionConflictError;
      expect(conflict.currentVersion).toBe(2);
      expect(conflict.lastModifiedBy).toBe('成员甲'); // displayName（非 memberId）
      // 版本链不虚增：行 version=2、快照恰 [1,2]，败者内容不入库
      const row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.version).toBe(2);
      expect(row!.name).toBe('先手改');
      const versions = await db.prisma.centralTestCaseVersion.findMany({
        where: { caseId: id },
      });
      expect(versions.map((v) => v.version).sort()).toEqual([1, 2]);
      const logCount = await db.prisma.memberActionLog.count({
        where: { action: 'caseUpdate', detail: { contains: `caseId=${id}` } },
      });
      expect(logCount).toBe(1); // 败者不落审计
    });

    it('description/tagsJson 显式 null 清空、缺省不动', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.updateCase(id, 1, { description: null, tagsJson: null }, jia);
      const cleared = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(cleared!.description).toBeNull();
      expect(cleared!.tagsJson).toBeNull();
      await svc.updateCase(id, 2, { name: '再改名' }, jia);
      const untouched = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(untouched!.description).toBeNull(); // 缺省不连带回填
      expect(untouched!.name).toBe('再改名');
    });

    it('未知用例拒 NOT_FOUND', async () => {
      await expect(
        svc.updateCase(randomUUID(), 1, { name: 'x' }, jia),
      ).rejects.toBeInstanceOf(BusinessException);
    });
  });

  describe('rollbackCase（R66/R71）', () => {
    it('旧 expectedVersion 被拒（与 update 同 409 语义）', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.updateCase(id, 1, { name: 'v2 内容' }, yi);
      let caught: unknown;
      try {
        await svc.rollbackCase(id, 1, 1, jia); // expectedVersion=1 已过期
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(VersionConflictError);
      expect((caught as VersionConflictError).currentVersion).toBe(2);
      expect((caught as VersionConflictError).lastModifiedBy).toBe('成员乙');
    });

    it('成功回滚：内容=目标版快照、version 为新值、历史只增不改', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia); // v1
      await svc.updateCase(
        id,
        1,
        { name: '二版名', stepsJson: '[{"act":"v2"}]' },
        yi,
      ); // v2
      const rolled = await svc.rollbackCase(id, 1, 2, jia);
      expect(rolled.version).toBe(3);
      const row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.version).toBe(3);
      expect(row!.name).toBe(CASE_BASE.name); // 内容回到目标版（v1）快照
      expect(row!.stepsJson).toBe(CASE_BASE.stepsJson);
      expect(row!.baseUrl).toBe(CASE_BASE.baseUrl);
      expect(row!.lastModifiedByMemberId).toBe(jia.memberId);
      const versions = await db.prisma.centralTestCaseVersion.findMany({
        where: { caseId: id },
        orderBy: { version: 'asc' },
      });
      expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
      // v3 快照 = 目标版内容（历史追加，v1/v2 原样）
      expect(versions[2].stepsJson).toBe(CASE_BASE.stepsJson);
      expect(versions[2].modifiedByMemberId).toBe(jia.memberId);
      expect(versions[1].stepsJson).toBe('[{"act":"v2"}]');
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: jia.memberId, action: 'caseRollback' },
      });
      expect(log!.detail).toContain(`caseId=${id}`);
      expect(log!.detail).toContain('version=3');
    });

    it('目标版本不存在拒 NOT_FOUND；未知用例拒 NOT_FOUND', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await expect(svc.rollbackCase(id, 99, 1, jia)).rejects.toBeInstanceOf(
        BusinessException,
      );
      await expect(
        svc.rollbackCase(randomUUID(), 1, 1, jia),
      ).rejects.toBeInstanceOf(BusinessException);
    });
  });

  describe('deleteCase 权限矩阵（R65）', () => {
    it('member 删自己创建的：硬删 + 版本级联 + 审计', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.updateCase(id, 1, { name: 'x' }, yi); // 造第二版，验证级联
      await svc.deleteCase(id, jia);
      expect(
        await db.prisma.centralTestCase.findUnique({ where: { id } }),
      ).toBeNull();
      expect(
        await db.prisma.centralTestCaseVersion.findMany({
          where: { caseId: id },
        }),
      ).toEqual([]);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: jia.memberId, action: 'caseDelete' },
      });
      expect(log!.detail).toContain(`caseId=${id}`);
    });

    it('member 删他人的拒 forbidden：行与版本原样保留', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await expect(svc.deleteCase(id, yi)).rejects.toBeInstanceOf(
        CentralCaseForbiddenError,
      );
      expect(
        await db.prisma.centralTestCase.findUnique({ where: { id } }),
      ).toBeTruthy();
      expect(
        await db.prisma.centralTestCaseVersion.count({
          where: { caseId: id },
        }),
      ).toBe(1);
    });

    it('owner 任意删 + 级联清版本', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.deleteCase(id, ownerWang);
      expect(
        await db.prisma.centralTestCase.findUnique({ where: { id } }),
      ).toBeNull();
      expect(
        await db.prisma.centralTestCaseVersion.count({
          where: { caseId: id },
        }),
      ).toBe(0);
      await expect(
        svc.deleteCase(randomUUID(), ownerWang),
      ).rejects.toBeInstanceOf(BusinessException);
    });
  });

  describe('软锁租约（R63：90s TTL 惰性过期，非排他）', () => {
    it('空租约取得：editingMemberId/editingSince 落行、occupant=null', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      const acquired = await svc.acquireLease(id, jia);
      expect(acquired.occupant).toBeNull();
      const row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.editingMemberId).toBe(jia.memberId);
      expect(row!.editingSince).toBeTruthy();
    });

    it('他人有效租约不抢占：仅返回 occupant（displayName+since），行不动', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.acquireLease(id, jia);
      const before = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      const acquired = await svc.acquireLease(id, yi);
      expect(acquired.occupant).toMatchObject({ displayName: '成员甲' });
      expect(acquired.occupant!.since.getTime()).toBe(
        before!.editingSince!.getTime(),
      );
      const after = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(after!.editingMemberId).toBe(jia.memberId);
    });

    it('过期租约（editingSince 超 90s）可夺取', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.acquireLease(id, jia);
      await db.prisma.centralTestCase.update({
        where: { id },
        data: { editingSince: new Date(Date.now() - 91_000) },
      });
      const acquired = await svc.acquireLease(id, yi);
      expect(acquired.occupant).toBeNull();
      const row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.editingMemberId).toBe(yi.memberId);
    });

    it('heartbeat 仅本人有效租约在场时续期；非持有人/过期不续', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.acquireLease(id, jia);
      // 回拨 30s 让续期效果可观测
      await db.prisma.centralTestCase.update({
        where: { id },
        data: { editingSince: new Date(Date.now() - 30_000) },
      });
      await svc.heartbeatLease(id, yi); // 非持有人：无操作
      const untouched = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(untouched!.editingSince!.getTime()).toBeLessThan(
        Date.now() - 25_000,
      );
      await svc.heartbeatLease(id, jia); // 持有人：续期到 now
      const renewed = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(Date.now() - renewed!.editingSince!.getTime()).toBeLessThan(5_000);
      // 过期后心跳不复活（惰性过期语义——重取须走 acquire）
      await db.prisma.centralTestCase.update({
        where: { id },
        data: { editingSince: new Date(Date.now() - 91_000) },
      });
      await svc.heartbeatLease(id, jia);
      const stale = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(stale!.editingSince!.getTime()).toBeLessThan(Date.now() - 90_000);
    });

    it('release 仅清本人租约：他人/非在场不动', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.acquireLease(id, jia);
      await svc.releaseLease(id, yi); // 他人释放：无操作
      const kept = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(kept!.editingMemberId).toBe(jia.memberId);
      await svc.releaseLease(id, jia);
      const cleared = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(cleared!.editingMemberId).toBeNull();
      expect(cleared!.editingSince).toBeNull();
    });

    it('未知用例：acquire 拒 NOT_FOUND；heartbeat/release 静默无操作', async () => {
      const missing = randomUUID();
      await expect(svc.acquireLease(missing, jia)).rejects.toBeInstanceOf(
        BusinessException,
      );
      await expect(svc.heartbeatLease(missing, jia)).resolves.toBeUndefined();
      await expect(svc.releaseLease(missing, jia)).resolves.toBeUndefined();
    });
  });

  describe('getCase / listCases（displayName 取回 + editing 惰性判定）', () => {
    it('getCase：含 stepsJson、createdBy/lastModifiedBy 为 displayName、租约有效时 editing 非 null', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      await svc.updateCase(id, 1, { name: '二版' }, yi);
      await svc.acquireLease(id, jia);
      const got = await svc.getCase(id);
      expect(got.stepsJson).toBe(CASE_BASE.stepsJson);
      expect(got.createdBy).toBe('成员甲');
      expect(got.lastModifiedBy).toBe('成员乙');
      expect(got.version).toBe(2);
      expect(got.editing).toMatchObject({ displayName: '成员甲' });
      expect(got.editing!.since).toBeTruthy();
    });

    it('getCase：无租约/租约过期 → editing null；未知用例拒 NOT_FOUND', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia);
      expect((await svc.getCase(id)).editing).toBeNull();
      await svc.acquireLease(id, jia);
      await db.prisma.centralTestCase.update({
        where: { id },
        data: { editingSince: new Date(Date.now() - 91_000) },
      });
      expect((await svc.getCase(id)).editing).toBeNull();
      await expect(svc.getCase(randomUUID())).rejects.toBeInstanceOf(
        BusinessException,
      );
    });

    it('listCases：按 lastModifiedAt 倒序、不含 stepsJson、displayName 齐', async () => {
      // 清场重造：前面 describe 已落多行同名用例，倒序断言要求全表恰两行
      await db.prisma.centralTestCase.deleteMany({});
      await db.prisma.centralTestCaseVersion.deleteMany({});
      const first = await svc.createCase({ ...CASE_BASE }, jia);
      const second = await svc.createCase(
        { name: '下单流程', baseUrl: 'https://shop.example', stepsJson: '[]' },
        yi,
      );
      // 显式拉开 lastModifiedAt（同毫秒创建时间戳并列会搅乱排序断言）
      await db.prisma.centralTestCase.update({
        where: { id: first.id },
        data: { lastModifiedAt: new Date(Date.now() - 60_000) },
      });
      const list = await svc.listCases();
      expect(list.map((c) => c.id)).toEqual([second.id, first.id]);
      for (const item of list) {
        expect('stepsJson' in item).toBe(false);
        expect('editingMemberId' in item).toBe(false);
      }
      const byName = new Map(list.map((c) => [c.name, c]));
      expect(byName.get('登录流程')).toMatchObject({
        createdBy: '成员甲',
        lastModifiedBy: '成员甲',
        version: 1,
        editing: null,
      });
      expect(byName.get('下单流程')).toMatchObject({
        createdBy: '成员乙',
        lastModifiedBy: '成员乙',
      });
    });
  });

  describe('configJson（EN1 工程版批 1 Task 12a：vars/datasets/viewport 等执行配置）', () => {
    const CFG_A = JSON.stringify({ vars: { user: 'admin' }, retryCount: 1 });
    const CFG_B = JSON.stringify({ stopOnFailure: false, datasets: [] });

    it('createCase：主行与首版快照均落 configJson；缺省 null 全链路等值', async () => {
      const { id } = await svc.createCase(
        { ...CASE_BASE, configJson: CFG_A },
        jia,
      );
      const row = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(row!.configJson).toBe(CFG_A);
      const snapshot = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: id, version: 1 },
      });
      expect(snapshot!.configJson).toBe(CFG_A);
      // 缺省（旧客户端 publish 不带字段）→ null（严格向后兼容）
      const bare = await svc.createCase({ ...CASE_BASE }, jia);
      const bareRow = await db.prisma.centralTestCase.findUnique({
        where: { id: bare.id },
      });
      expect(bareRow!.configJson).toBeNull();
    });

    it('updateCase：patch 换值主行+快照同步；显式 null 清空且快照不回填旧值；缺省不动', async () => {
      const { id } = await svc.createCase(
        { ...CASE_BASE, configJson: CFG_A },
        jia,
      );
      // 换值
      await svc.updateCase(id, 1, { configJson: CFG_B }, yi);
      let row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.configJson).toBe(CFG_B);
      const v2 = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: id, version: 2 },
      });
      expect(v2!.configJson).toBe(CFG_B);
      // 显式 null 清空：主行 null、快照也 null（合并后状态——?? 回填旧值即错）
      await svc.updateCase(id, 2, { configJson: null }, yi);
      row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.configJson).toBeNull();
      const v3 = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: id, version: 3 },
      });
      expect(v3!.configJson).toBeNull();
      // 缺省不动
      await svc.updateCase(id, 3, { name: '只改名' }, yi);
      row = await db.prisma.centralTestCase.findUnique({ where: { id } });
      expect(row!.configJson).toBeNull();
      const v4 = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: id, version: 4 },
      });
      expect(v4!.configJson).toBeNull();
    });

    it('rollbackCase：从版本快照还原 configJson（R66 快照列缺则回滚丢配置）', async () => {
      const { id } = await svc.createCase(
        { ...CASE_BASE, configJson: CFG_A },
        jia,
      ); // v1: CFG_A
      await svc.updateCase(id, 1, { configJson: CFG_B, name: '二版' }, yi); // v2: CFG_B
      await svc.updateCase(id, 2, { name: '三版' }, jia); // v3: 未动 configJson（CFG_B）
      // 回滚到 v1：主行 configJson 回 CFG_A，新 v4 快照也携 CFG_A
      const rolled = await svc.rollbackCase(id, 1, 3, jia);
      expect(rolled.version).toBe(4);
      const row = await db.prisma.centralTestCase.findUnique({
        where: { id },
      });
      expect(row!.configJson).toBe(CFG_A);
      const v4 = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: id, version: 4 },
      });
      expect(v4!.configJson).toBe(CFG_A);
    });

    it('getCase：configJson 随详情全量透出（缺省 null）', async () => {
      const withCfg = await svc.createCase(
        { ...CASE_BASE, configJson: CFG_A },
        jia,
      );
      expect((await svc.getCase(withCfg.id)).configJson).toBe(CFG_A);
      const bare = await svc.createCase({ ...CASE_BASE }, jia);
      expect((await svc.getCase(bare.id)).configJson).toBeNull();
    });
  });

  describe('versionList（倒序、不含 stepsJson）', () => {
    it('版本链倒序返回、modifiedBy 为 displayName', async () => {
      const { id } = await svc.createCase({ ...CASE_BASE }, jia); // v1 甲
      await svc.updateCase(id, 1, { name: '二' }, yi); // v2 乙
      await svc.updateCase(id, 2, { name: '三' }, jia); // v3 甲
      const list = await svc.versionList(id);
      expect(list.map((v) => v.version)).toEqual([3, 2, 1]);
      expect(list.map((v) => v.modifiedBy)).toEqual([
        '成员甲',
        '成员乙',
        '成员甲',
      ]);
      expect(list[2].name).toBe(CASE_BASE.name);
      for (const item of list) {
        expect('stepsJson' in item).toBe(false);
      }
      await expect(svc.versionList(randomUUID())).rejects.toBeInstanceOf(
        BusinessException,
      );
    });
  });
});
