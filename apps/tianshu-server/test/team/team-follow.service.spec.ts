// 四期五线通知分发与关注（spec 2026-11-30）Task 1：TeamFollowService 服务级
// 单测——toggle 建/删幂等（R106）与唯一冲突重查收敛/listMine 本人行白名单/
// computeAudience 六向量（R101 并集 + R102 打扰规则：manual passed 仅触发者、
// schedule passed 静默、legacy 空 id 跳过、双粒度关注去重）。真临时库照
// createTestDb 先例；成员 id 直造（relationMode=prisma 无外键，受众计算纯
// id 域不 join 成员表——服务层亦不校验 targetId/memberId 存在性，R106 同
// 思想最小面）。
import { Prisma } from '@prisma/client';
import { TeamFollowService } from 'src/modules/team/team-follow.service';
import { PrismaService } from 'src/commons/database/prisma.service';
import { createTestDb, type TestDb } from '../support/test-db';

describe('TeamFollowService（四期五线通知关注 spec 2026-11-30）', () => {
  let db: TestDb;
  let svc: TeamFollowService;
  // 成员 id 直造（无外键无成员行——受众计算产出的就是这些 id 本身）
  const T = 'member-trigger';
  const CR = 'member-creator';
  const F1 = 'member-f1';
  const F2 = 'member-f2';
  const BOTH = 'member-both';

  beforeAll(async () => {
    db = await createTestDb();
    svc = new TeamFollowService(db.prisma);
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  describe('toggle（R106 幂等切换，targetId 存在性不校验）', () => {
    let seq = 0;
    /** 每用例独立 targetId（互不污染） */
    const nextTarget = (prefix: string) => `${prefix}-${++seq}`;

    afterEach(async () => {
      await db.prisma.teamFollow.deleteMany({});
    });

    it('无则建：首 toggle → following:true 且落行', async () => {
      const target = nextTarget('case');
      const res = await svc.toggle(T, 'case', target);
      expect(res).toEqual({ following: true });
      const row = await db.prisma.teamFollow.findUnique({
        where: {
          memberId_targetType_targetId: {
            memberId: T,
            targetType: 'case',
            targetId: target,
          },
        },
      });
      expect(row).toBeTruthy();
    });

    it('有则删：再点取消 → following:false 行删（建删翻转循环）', async () => {
      const target = nextTarget('case');
      await svc.toggle(T, 'case', target);
      expect(await svc.toggle(T, 'case', target)).toEqual({
        following: false,
      });
      expect(await db.prisma.teamFollow.count()).toBe(0);
      // 第三次再建——翻转循环钉住（幂等切换语义完整面）
      expect(await svc.toggle(T, 'case', target)).toEqual({
        following: true,
      });
    });

    it('targetId 不存在不校验（R106）：未知 id 静默落关注', async () => {
      const res = await svc.toggle(T, 'schedule', 'no-such-task-999999');
      expect(res).toEqual({ following: true });
      expect(
        await db.prisma.teamFollow.count({
          where: { memberId: T, targetType: 'schedule' },
        }),
      ).toBe(1);
    });

    it('同目标异粒度互不影响（唯一三元组含 targetType 粒度隔离）', async () => {
      const target = nextTarget('shared');
      await svc.toggle(T, 'case', target);
      await svc.toggle(T, 'schedule', target);
      expect(await db.prisma.teamFollow.count()).toBe(2);
      expect(await svc.toggle(T, 'case', target)).toEqual({
        following: false,
      });
      expect(await db.prisma.teamFollow.count()).toBe(1);
      const left = await db.prisma.teamFollow.findFirst();
      expect(left!.targetType).toBe('schedule');
    });

    it('唯一冲突重查：并发败者转取消关注（重查命中删胜者行，following:false）', async () => {
      const target = nextTarget('case-race');
      // 两次并发 toggle 可线性化为两次串行（建→删，净效果未关注；「幂等
      // 取消/再点取消」R106 语义线）：并发胜者行已落库（真实 DB），败者
      // stub 首删空（模拟并发前态）→ 走建行 → create 撞唯一键抛 P2002 →
      // 重查命中胜者行 → 删行取消关注回 following:false（与串行第二次
      // toggle 响应一致，线性化序成立）。
      await db.prisma.teamFollow.create({
        data: { memberId: T, targetType: 'case', targetId: target },
      });
      let deleteCalls = 0;
      const raceSvc = new TeamFollowService({
        teamFollow: {
          // 首删空（并发前态——走建行）；冲突删放行真库（删掉胜者行）
          deleteMany: (args: unknown) => {
            deleteCalls += 1;
            if (deleteCalls === 1) return Promise.resolve({ count: 0 });
            return db.prisma.teamFollow.deleteMany(args as never);
          },
          findUnique: (args: unknown) =>
            db.prisma.teamFollow.findUnique(args as never), // 重查直通真库命中胜者行
          create: () => {
            throw new Prisma.PrismaClientKnownRequestError(
              'Unique constraint failed',
              { code: 'P2002', clientVersion: 'test' },
            );
          },
        },
      } as unknown as PrismaService);
      const res = await raceSvc.toggle(T, 'case', target);
      expect(res).toEqual({ following: false }); // 与串行第二次 toggle 等价
      // 胜者行已被败者的取消删除净掉——净效果未关注（两次串行等价）
      expect(await db.prisma.teamFollow.count()).toBe(0);
    });
  });

  describe('listMine（本人行白名单读面）', () => {
    beforeEach(async () => {
      await db.prisma.teamFollow.deleteMany({});
    });

    it('只回本人行（他人行不混入）且字段恰 targetType/targetId/createdAt', async () => {
      await svc.toggle(T, 'case', 'mine-case');
      await svc.toggle(T, 'schedule', '42');
      await svc.toggle(F1, 'case', 'mine-case'); // 他人行
      const mine = await svc.listMine(T);
      expect(mine).toHaveLength(2);
      for (const row of mine) {
        expect(Object.keys(row).sort()).toEqual([
          'createdAt',
          'targetId',
          'targetType',
        ]);
        expect(row.createdAt).toBeInstanceOf(Date);
      }
      const keys = mine
        .map((row) => `${row.targetType}:${row.targetId}`)
        .sort();
      expect(keys).toEqual(['case:mine-case', 'schedule:42']);
      // 他人关注行只在 F1 自己的名下（本人行白名单）
      expect(await svc.listMine(F1)).toHaveLength(1);
    });
  });

  describe('computeAudience（R101 并集 + R102 打扰规则六向量）', () => {
    const CASE = 'case-aud';
    const TASK = 77;

    beforeEach(async () => {
      await db.prisma.teamFollow.deleteMany({});
    });

    /** 直插关注行（绕过 toggle——受众面只关心订阅集本身） */
    const seedFollows = async (
      pairs: Array<
        [memberId: string, targetType: 'case' | 'schedule', targetId: string]
      >,
    ) => {
      await db.prisma.teamFollow.createMany({
        data: pairs.map(([memberId, targetType, targetId]) => ({
          memberId,
          targetType,
          targetId,
        })),
      });
    };

    it('向量1 manual passed → 仅触发者（case 关注者不收 passed）', async () => {
      await seedFollows([[F1, 'case', CASE]]);
      const audience = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'manual',
        triggeredByMemberId: T,
        status: 'passed',
      });
      expect(audience).toEqual([T]);
    });

    it('向量2 manual failed → 触发者 ∪ case 关注者（failed/error 全集保留）', async () => {
      await seedFollows([
        [F1, 'case', CASE],
        [BOTH, 'case', CASE],
      ]);
      const failed = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'manual',
        triggeredByMemberId: T,
        status: 'failed',
      });
      expect([...failed].sort()).toEqual([BOTH, F1, T].sort());
      // R102 error 同 failed——全集保留
      const error = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'manual',
        triggeredByMemberId: T,
        status: 'error',
      });
      expect([...error].sort()).toEqual([BOTH, F1, T].sort());
    });

    it('向量3 schedule passed → 空（创建者/关注者 passed 静默——筛后空不发布）', async () => {
      await seedFollows([
        [F1, 'case', CASE],
        [F2, 'schedule', String(TASK)],
      ]);
      const audience = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'schedule',
        triggeredByMemberId: CR,
        scheduleTaskId: TASK,
        scheduleCreatedByMemberId: CR,
        status: 'passed',
      });
      expect(audience).toEqual([]);
    });

    it('向量4 schedule failed → 创建者 ∪ 双粒度关注者（R110 触发者即创建者同并）', async () => {
      await seedFollows([
        [F1, 'case', CASE],
        [F2, 'schedule', String(TASK)],
        [BOTH, 'case', CASE],
        [BOTH, 'schedule', String(TASK)],
      ]);
      const audience = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'schedule',
        triggeredByMemberId: CR,
        scheduleTaskId: TASK,
        scheduleCreatedByMemberId: CR,
        status: 'failed',
      });
      // 每人恰一次（去重面）；触发者==创建者并集收敛为一份
      expect([...audience].sort()).toEqual([CR, F1, F2, BOTH].sort());
      expect(new Set(audience).size).toBe(audience.length);
    });

    it('向量5 legacy 空创建者/空触发者跳过：受众只剩关注者', async () => {
      await seedFollows([
        [F1, 'case', CASE],
        [F2, 'schedule', String(TASK)],
      ]);
      const audience = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'schedule',
        triggeredByMemberId: '',
        scheduleTaskId: TASK,
        scheduleCreatedByMemberId: '',
        status: 'failed',
      });
      expect([...audience].sort()).toEqual([F1, F2].sort());
    });

    it('向量6 重复成员去重：同一成员双粒度关注只出现一次', async () => {
      await seedFollows([
        [BOTH, 'case', CASE],
        [BOTH, 'schedule', String(TASK)],
      ]);
      const audience = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'schedule',
        triggeredByMemberId: '',
        scheduleTaskId: TASK,
        scheduleCreatedByMemberId: '',
        status: 'failed',
      });
      expect(audience).toEqual([BOTH]);
    });

    it('无关注者且空身份面 → 空受众（failed 亦空——Task 2 不发布判定输入）', async () => {
      const manual = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'manual',
        triggeredByMemberId: '',
        status: 'failed',
      });
      expect(manual).toEqual([]);
      const schedule = await svc.computeAudience({
        centralCaseId: CASE,
        triggerType: 'schedule',
        triggeredByMemberId: '',
        scheduleTaskId: TASK,
        scheduleCreatedByMemberId: '',
        status: 'failed',
      });
      expect(schedule).toEqual([]);
    });
  });
});
