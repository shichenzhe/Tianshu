// 一线团队鉴权（spec 2026-11-28）Task 1：TeamMemberService 服务级单测——
// claim 一次性窗口（R47）/邀请码限次限时吊销（R59）/并发原子语义（不双 owner、
// 不超发）/revoke 硬删日志保留（R55）/AK 三态解析（R45）/touch 单列写（R50）/
// 库存与日志无明文 ak/code（R45/R59）。真临时库照 createTestDb 先例；
// status=revoked 与 note 等服务层不产出的状态经直插库构造（旁路防御面）。
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { createTestDb, type TestDb } from '../support/test-db';

/** sha256 hex 摘要（库存形态锚点断言用，与 service 内部实现同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** 事务撞上时限的两种报错：交互事务过期（P2028）、SQLite 等锁超时
 * （P1008）。本机复现的失败形态是环境把事务卡住 5 秒以上；这两个错误码
 * 也可能出自别的事由，所以只用来判定「这一轮作废重跑」，扣减语义靠
 * 每一轮的不变量兜底 */
function hasTxTimeLimitError(reason: unknown): boolean {
  const code = (reason as { code?: string } | null | undefined)?.code;
  return code === 'P2028' || code === 'P1008';
}

/** 并发 join 至多跑几轮（含第一轮）：遇到事务撞时限的那一轮作废 */
const JOIN_ROUNDS_MAX = 3;

describe('TeamMemberService（一线团队鉴权 spec 2026-11-28）', () => {
  let db: TestDb;
  let svc: TeamMemberService;
  // 并发 claim 胜者（5 并发谁胜出非确定，后续断言以实际胜者为准）
  let claimWinnerName = '';

  beforeAll(async () => {
    db = await createTestDb();
    svc = new TeamMemberService(db.prisma);
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  describe('claimOwner（R47 首连一次性窗口）', () => {
    it('空表成功：签发 owner AK，ak 明文 tsm- 前缀、库存 sha256', async () => {
      const issued = await svc.claimOwner('站长');
      expect(issued.memberId).toBeTruthy();
      expect(issued.ak).toMatch(/^tsm-[0-9a-f]{64}$/);
      const row = await db.prisma.teamMember.findUnique({
        where: { id: issued.memberId },
      });
      expect(row).toBeTruthy();
      expect(row!.role).toBe('owner');
      expect(row!.status).toBe('active');
      expect(row!.displayName).toBe('站长');
      expect(row!.akHash).toBe(sha256Hex(issued.ak));
      expect(row!.lastSeenAt).toBeNull();
      // R49：claim 落审计
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: issued.memberId, action: 'claimOwner' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain('站长');
    });

    it('非空拒：claim 窗口永久关闭且不产生新行', async () => {
      await expect(svc.claimOwner('第二人')).rejects.toBeInstanceOf(
        BusinessException,
      );
      expect(await db.prisma.teamMember.count()).toBe(1);
    });

    it('并发 claim 只一个 owner（事务内再验空竞态防线）', async () => {
      // 归零重建空表竞态场景（前置用例的 owner 行清掉）
      await db.prisma.memberActionLog.deleteMany({});
      await db.prisma.teamMember.deleteMany({});
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) => svc.claimOwner(`抢注${i}`)),
      );
      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<{ memberId: string; ak: string }> =>
          r.status === 'fulfilled',
      );
      expect(fulfilled).toHaveLength(1);
      // allSettled 保序——fulfilled 下标即胜者名号
      const winnerIndex = results.findIndex((r) => r.status === 'fulfilled');
      claimWinnerName = `抢注${winnerIndex}`;
      const owners = await db.prisma.teamMember.findMany({
        where: { role: 'owner' },
      });
      expect(owners).toHaveLength(1);
      expect(await db.prisma.teamMember.count()).toBe(1);
    });

    it('list 无 akHash 透出（Review Focus：返回结构白名单）', async () => {
      const list = await svc.list();
      expect(list).toHaveLength(1);
      const item = list[0];
      expect(item.displayName).toBe(claimWinnerName);
      expect(item.role).toBe('owner');
      expect(item.status).toBe('active');
      expect('akHash' in item).toBe(false);
      expect('note' in item ? item.note : undefined).toBeUndefined();
      const row = await db.prisma.teamMember.findFirst();
      expect(JSON.stringify(list)).not.toContain(row!.akHash.slice(0, 16));
    });

    it('resolveByAk：命中回身份 / 未知 ak → null', async () => {
      // akHash 不可逆——owner 行明文已丢（只回显一次），命中面经直插已知明文行验证
      expect(await svc.resolveByAk(`tsm-${'0'.repeat(64)}`)).toBeNull(); // 未知
      const plain = `tsm-${'b'.repeat(64)}`;
      await db.prisma.teamMember.create({
        data: {
          displayName: '直插者',
          role: 'member',
          akHash: sha256Hex(plain),
          status: 'active',
        },
      });
      const hit2 = await svc.resolveByAk(plain);
      expect(hit2?.memberId).toBeTruthy();
      expect(hit2?.role).toBe('member');
      expect(hit2?.displayName).toBe('直插者');
    });

    it('resolveByAk：status=revoked 行不命中（R54 防御面）', async () => {
      const plain = `tsm-${'c'.repeat(64)}`;
      await db.prisma.teamMember.create({
        data: {
          displayName: '僵尸',
          role: 'member',
          akHash: sha256Hex(plain),
          status: 'revoked',
        },
      });
      expect(await svc.resolveByAk(plain)).toBeNull();
    });

    it('touchLastSeen 只写 lastSeenAt（R50 裸 UPDATE 单列语义）', async () => {
      const before = await db.prisma.teamMember.findFirst({
        where: { displayName: '直插者' },
      });
      expect(before!.lastSeenAt).toBeNull();
      await svc.touchLastSeen(before!.id);
      const after = await db.prisma.teamMember.findUnique({
        where: { id: before!.id },
      });
      expect(after!.lastSeenAt).toBeTruthy();
      // 其余列原样（createdAt 不连带、akHash/status/displayName 不动）
      expect(after!.createdAt.getTime()).toBe(before!.createdAt.getTime());
      expect(after!.akHash).toBe(before!.akHash);
      expect(after!.status).toBe(before!.status);
      expect(after!.displayName).toBe(before!.displayName);
    });

    it('rename 改名并落日志；未知成员拒', async () => {
      const target = await db.prisma.teamMember.findFirst({
        where: { displayName: '直插者' },
      });
      await svc.rename(target!.id, '改名者');
      const after = await db.prisma.teamMember.findUnique({
        where: { id: target!.id },
      });
      expect(after!.displayName).toBe('改名者');
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: target!.id, action: 'rename' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain('改名者');
      await expect(svc.rename(randomUUID(), '无人')).rejects.toBeInstanceOf(
        BusinessException,
      );
    });
  });

  describe('邀请码（R59 hash 库存/限次/限时/吊销）', () => {
    it('createInviteCode 缺省：maxUses=1、限时 24h、code 明文 tsi- 前缀只回显一次', async () => {
      const { inviteId, inviteCode } = await svc.createInviteCode({});
      expect(inviteCode).toMatch(/^tsi-[0-9a-f]{64}$/);
      const row = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(row!.codeHash).toBe(sha256Hex(inviteCode));
      expect(row!.maxUses).toBe(1);
      expect(row!.uses).toBe(0);
      expect(row!.revokedAt).toBeNull();
      // 限时缺省 24h（容差 1h 防 CI 抖动）
      const ttlHours =
        (row!.expiresAt.getTime() - Date.now()) / (60 * 60 * 1000);
      expect(ttlHours).toBeGreaterThan(23);
      expect(ttlHours).toBeLessThanOrEqual(24.01);
    });

    it('join 有效码：发 member AK（角色恒 member）并扣 uses', async () => {
      const { inviteId, inviteCode } = await svc.createInviteCode({});
      const issued = await svc.joinByInvite(inviteCode, '甲');
      expect(issued.ak).toMatch(/^tsm-[0-9a-f]{64}$/);
      const member = await db.prisma.teamMember.findUnique({
        where: { id: issued.memberId },
      });
      expect(member!.role).toBe('member');
      expect(member!.status).toBe('active');
      expect(member!.akHash).toBe(sha256Hex(issued.ak));
      expect(member!.createdBy).toBe(`invite:${inviteId}`);
      const invite = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(invite!.uses).toBe(1);
      // AK 即刻可用 + join 落审计
      expect(await svc.resolveByAk(issued.ak)).toMatchObject({
        memberId: issued.memberId,
        role: 'member',
      });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId: issued.memberId, action: 'join' },
      });
      expect(log).toBeTruthy();
    });

    it('join 超次拒：maxUses=1 第二人拒绝且 uses 不再增', async () => {
      const { inviteCode } = await svc.createInviteCode({});
      await svc.joinByInvite(inviteCode, '首用者');
      const countBefore = await db.prisma.teamMember.count();
      await expect(
        svc.joinByInvite(inviteCode, '第二人'),
      ).rejects.toBeInstanceOf(BusinessException);
      const row = await db.prisma.teamInvite.findFirst({
        where: { codeHash: sha256Hex(inviteCode) },
      });
      expect(row!.uses).toBe(1);
      expect(await db.prisma.teamMember.count()).toBe(countBefore);
    });

    it('join 多次码：maxUses=3 前三人放行、第四人拒', async () => {
      const { inviteCode } = await svc.createInviteCode({ maxUses: 3 });
      await svc.joinByInvite(inviteCode, '一');
      await svc.joinByInvite(inviteCode, '二');
      await svc.joinByInvite(inviteCode, '三');
      await expect(svc.joinByInvite(inviteCode, '四')).rejects.toBeInstanceOf(
        BusinessException,
      );
      const row = await db.prisma.teamInvite.findFirst({
        where: { codeHash: sha256Hex(inviteCode) },
      });
      expect(row!.uses).toBe(3);
    });

    it('join 过期拒', async () => {
      const { inviteId, inviteCode } = await svc.createInviteCode({});
      await db.prisma.teamInvite.update({
        where: { id: inviteId },
        data: { expiresAt: new Date(Date.now() - 1) },
      });
      await expect(
        svc.joinByInvite(inviteCode, '迟到的'),
      ).rejects.toBeInstanceOf(BusinessException);
      const row = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(row!.uses).toBe(0);
    });

    it('join 吊销拒；revokeInvite 幂等、未知 invite 拒', async () => {
      const { inviteId, inviteCode } = await svc.createInviteCode({});
      await svc.revokeInvite(inviteId);
      await svc.revokeInvite(inviteId); // 幂等：重复吊销不抛
      await expect(
        svc.joinByInvite(inviteCode, '被吊销的'),
      ).rejects.toBeInstanceOf(BusinessException);
      await expect(svc.revokeInvite(randomUUID())).rejects.toBeInstanceOf(
        BusinessException,
      );
    });

    it('并发 join 原子扣减不超发（maxUses=2，6 并发恰好放行 2）', async () => {
      // 一轮：建码 → 6 并发 join → 清点。每一轮都核对两条与快慢无关的
      // 不变量：库内扣减数 = 放行数（不空扣）、放行数不超过 maxUses（不超发）
      const runRound = async (
        round: number,
      ): Promise<{
        inviteId: string;
        fulfilled: unknown[];
        rejections: unknown[];
      }> => {
        const { inviteCode } = await svc.createInviteCode({ maxUses: 2 });
        const results = await Promise.allSettled(
          Array.from({ length: 6 }, (_, i) =>
            svc.joinByInvite(inviteCode, `并发${round}-${i}`),
          ),
        );
        const fulfilled = results.filter((r) => r.status === 'fulfilled');
        const rejections = results.flatMap((r) =>
          r.status === 'rejected' ? [r.reason as unknown] : [],
        );
        const row = await db.prisma.teamInvite.findFirst({
          where: { codeHash: sha256Hex(inviteCode) },
        });
        expect(row!.uses).toBe(fulfilled.length);
        expect(fulfilled.length).toBeLessThanOrEqual(2);
        return { inviteId: row!.id, fulfilled, rejections };
      };
      // CI 上这条红过一次（2026-12-23，run 51216433335，注解只留下用例名）。
      // 本机能复现的失败形态是环境把事务卡住 5 秒以上：持锁者自己过期
      // （P2028），接着拿到锁的也过期，等锁的超时（P1008）——每个事务都卡
      // 5.5 秒时一个都放行不了（常态 5000 轮零异常；只卡第一个时其余人
      // 顶上，仍是 2）。有事务撞时限的轮次作废重跑，连续几轮都有才判
      // 失败；一轮约 5–10 秒，所以给这条 60 秒
      let settled: Awaited<ReturnType<typeof runRound>> | undefined;
      for (let round = 1; round <= JOIN_ROUNDS_MAX && !settled; round += 1) {
        const result = await runRound(round);
        if (!result.rejections.some(hasTxTimeLimitError)) settled = result;
      }
      if (!settled) {
        throw new Error(
          `连续 ${JOIN_ROUNDS_MAX} 轮并发 join 都有事务撞上时限（P2028 / P1008），没有一轮干净`,
        );
      }
      // 没有事务撞时限的那一轮：恰好放行 2 人，其余全是业务拒绝（次数已达上限）
      expect(settled.fulfilled).toHaveLength(2);
      expect(settled.rejections).toHaveLength(4);
      for (const reason of settled.rejections) {
        expect(reason).toBeInstanceOf(BusinessException);
      }
      const joined = await db.prisma.teamMember.findMany({
        where: { createdBy: `invite:${settled.inviteId}` },
      });
      expect(joined).toHaveLength(2);
    }, 60_000);

    it('join 未知码拒（不泄露存在性差异之外的信息面）', async () => {
      await expect(
        svc.joinByInvite(`tsi-${'9'.repeat(64)}`, '路人'),
      ).rejects.toBeInstanceOf(BusinessException);
    });

    it('join 建行失败整体回滚：uses 不烧号、无孤儿行（事务边界钉住）', async () => {
      const { inviteCode } = await svc.createInviteCode({ maxUses: 3 });
      const inviteBefore = await db.prisma.teamInvite.findFirst({
        where: { codeHash: sha256Hex(inviteCode) },
      });
      const membersBefore = await db.prisma.teamMember.count();
      const logsBefore = await db.prisma.memberActionLog.count();
      // 注入 member.create 失败：PrismaService 构造期 Proxy 的 get-trap 对
      // 自有属性直通 engineClient——spy db.prisma.$transaction 拦不到调用，
      // 须 spy engineClient 本尊；tx 客户端经 Proxy 换掉 teamMember.create
      const engine = (
        db.prisma as unknown as {
          engineClient: {
            $transaction: (
              cb: (tx: Prisma.TransactionClient) => Promise<unknown>,
            ) => Promise<unknown>;
          };
        }
      ).engineClient;
      // bind 在 strictBindCallApply 关闭态返回 any（eslint no-unsafe-call 源），
      // 断言钉回结构面
      const originalTx = engine.$transaction.bind(
        engine,
      ) as typeof engine.$transaction;
      const spy = jest
        .spyOn(engine, '$transaction')
        .mockImplementationOnce((cb) => {
          const rejectedCreate = () =>
            Promise.reject(new Error('模拟 member.create 失败'));
          return originalTx(async (tx) => {
            const brokenTeamMember = new Proxy(tx.teamMember, {
              get(target, prop, receiver) {
                if (prop === 'create') {
                  return rejectedCreate;
                }
                return Reflect.get(target, prop, receiver) as unknown;
              },
            });
            const tampered = new Proxy(tx, {
              get(target, prop, receiver) {
                return prop === 'teamMember'
                  ? brokenTeamMember
                  : (Reflect.get(target, prop, receiver) as unknown);
              },
            });
            return cb(tampered);
          });
        });
      try {
        await expect(svc.joinByInvite(inviteCode, '回滚者')).rejects.toThrow(
          '模拟 member.create 失败',
        );
      } finally {
        spy.mockRestore();
      }
      // 事务回滚钉住：扣减随建行失败一并撤销（烧号清零）
      const inviteAfter = await db.prisma.teamInvite.findFirst({
        where: { codeHash: sha256Hex(inviteCode) },
      });
      expect(inviteAfter!.uses).toBe(inviteBefore!.uses);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
      expect(await db.prisma.memberActionLog.count()).toBe(logsBefore);
      // 回滚后额度完好——重试 join 成功
      const retry = await svc.joinByInvite(inviteCode, '重试者');
      expect(retry.memberId).toBeTruthy();
    });
  });

  describe('revoke 硬删（R55）', () => {
    it('硬删成员行、AK 即刻失效、MemberActionLog 保留审计链', async () => {
      const { inviteCode } = await svc.createInviteCode({});
      const issued = await svc.joinByInvite(inviteCode, '待吊销者');
      await svc.revoke(issued.memberId);
      expect(
        await db.prisma.teamMember.findUnique({
          where: { id: issued.memberId },
        }),
      ).toBeNull();
      expect(await svc.resolveByAk(issued.ak)).toBeNull();
      // 日志不删保审计链（revoke 硬删后本表为唯一留痕，detail 带displayName）
      const logs = await db.prisma.memberActionLog.findMany({
        where: { memberId: issued.memberId },
      });
      const actions = logs.map((l) => l.action).sort();
      expect(actions).toEqual(['join', 'revoke']);
      expect(logs.find((l) => l.action === 'revoke')!.detail).toContain(
        '待吊销者',
      );
      await expect(svc.revoke(randomUUID())).rejects.toBeInstanceOf(
        BusinessException,
      );
    });
  });

  describe('listActivity（R60 倒序）', () => {
    it('按 createdAt 倒序返回且尊重 limit', async () => {
      // 未来偏移造数——确保插队为全表最新三行（此前用例已落真实时间戳行）
      const base = Date.now();
      await db.prisma.memberActionLog.createMany({
        data: [
          {
            memberId: 'm1',
            action: 'join',
            createdAt: new Date(base + 1000),
          },
          {
            memberId: 'm2',
            action: 'rename',
            detail: 'newer',
            createdAt: new Date(base + 3000),
          },
          {
            memberId: 'm3',
            action: 'claimOwner',
            createdAt: new Date(base + 2000),
          },
        ],
      });
      const activity = await svc.listActivity(2);
      expect(activity).toHaveLength(2);
      expect(activity[0]).toMatchObject({ memberId: 'm2', action: 'rename' });
      expect(activity[1]).toMatchObject({
        memberId: 'm3',
        action: 'claimOwner',
      });
      // 返回结构白名单：id/memberId/action/detail?/createdAt
      expect(Object.keys(activity[0]).sort()).toEqual(
        ['action', 'createdAt', 'detail', 'id', 'memberId'].sort(),
      );
    });
  });

  describe('listActivity 动态流过滤（I2 裁定版①：鉴权失败留审计表不进动态流）', () => {
    it('authFail/forbidden 行不进 activity；管理/成员动态六类齐全', async () => {
      const base = Date.now();
      await db.prisma.memberActionLog.createMany({
        data: [
          {
            memberId: 'x-a',
            action: 'authFail',
            detail: 'reason=missing',
            createdAt: new Date(base + 9000),
          },
          {
            memberId: 'x-b',
            action: 'forbidden',
            detail: 'required=owner',
            createdAt: new Date(base + 8000),
          },
          {
            memberId: 'x-c',
            action: 'inviteCreate',
            createdAt: new Date(base + 7000),
          },
          {
            memberId: 'x-d',
            action: 'inviteRevoke',
            createdAt: new Date(base + 6000),
          },
        ],
      });
      const activity = await svc.listActivity(100);
      const actions = activity.map((a) => a.action);
      expect(actions).not.toContain('authFail');
      expect(actions).not.toContain('forbidden');
      // 管理/成员动态六类：claimOwner/join/inviteCreate/inviteRevoke/revoke/rename
      for (const required of [
        'claimOwner',
        'join',
        'inviteCreate',
        'inviteRevoke',
        'revoke',
        'rename',
      ]) {
        expect(actions).toContain(required);
      }
    });
  });

  describe('审计无明文（R45/R59 Review Focus）', () => {
    it('三表全量行无 tsm-/tsi- 明文（库存只存 hash）', async () => {
      const dump = JSON.stringify({
        members: await db.prisma.teamMember.findMany(),
        invites: await db.prisma.teamInvite.findMany(),
        logs: await db.prisma.memberActionLog.findMany(),
      });
      // 'tsm-'/'tsi-' 含非 hex 字符（s/m/i/-），hash 库存不可能误命中
      expect(dump).not.toContain('tsm-');
      expect(dump).not.toContain('tsi-');
    });
  });
});
