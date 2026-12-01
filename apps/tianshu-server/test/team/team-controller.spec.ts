// 一线团队鉴权（spec 2026-11-28）Task 2/3：team 通道 HTTP 端点 e2e——
// claim-owner 三态（R47：TIANSHU_TOKEN 未设→409 真状态码防抢注 / 表空
// +已设→发 AK 一次 / 表非空→409 窗口永久关闭；静态 token 无效→守卫层
// 401）；join 自助激活（R59：静态 token + 有效邀请码即可，无需成员 AK；
// 码错→4040；格式非法→DTO 钳制拒绝）；T3 扩成员管理面通道全集——info
// 两态（tab 状态机驱动）/members（R52 member 可读）/activity（R60 倒序
// 限长钳制）/invites（owner-only，code 明文恰一次）/members revoke（R53
// 自吊销 409）/rename——写径 owner-only 403+审计；CAPABILITIES 含 "team"
// （protocol 单源三上报点自动生效）。审计经 T1 service 落行（claim/join/
// revoke/rename）与通道层 logAction 补记（inviteCreate/inviteRevoke）。
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { CAPABILITIES } from '@tianshu/protocol';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

/** sha256 hex 摘要（库存形态锚点断言用，与 service 内部实现同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

describe('TeamController（一线团队鉴权 spec 2026-11-28）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  let logDir = '';
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-team-controller-test';
  let originalToken: string | undefined;
  // owner 身份夹具（claim 用例捕获）：owner-only 通道与审计锚定断言用
  let ownerAk = '';
  let ownerMemberId = '';

  /** 已设静态 token 的 claim 请求头 */
  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 直造成员（service 直调：邀请码 → join），回 { memberId, ak } */
  const makeMember = async (displayName: string) => {
    const { inviteCode } = await svc.createInviteCode({});
    return svc.joinByInvite(inviteCode, displayName);
  };

  /** fire-and-forget 审计让出（I1）：100ms 让出事件循环照 403 用例先例 */
  const yieldForAudit = () =>
    new Promise((resolve) => setTimeout(resolve, 100));

  /** 轮询读取 logDir 下全部日志文件直至出现 marker（或超时）——winston
   *  按日轮转文件名带日期后缀，读目录全量（member-guard.spec C1 先例） */
  const readLogsUntil = async (
    marker: string,
    timeoutMs = 8000,
  ): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    let content = '';
    for (;;) {
      content = '';
      try {
        for (const file of readdirSync(logDir)) {
          if (file.endsWith('.json')) continue; // winston 内部 audit 哈希
          content += readFileSync(join(logDir, file), 'utf8');
        }
      } catch {
        // logDir 尚未落文件
      }
      if (content.includes(marker) || Date.now() > deadline) {
        return content;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // 首用例（token 未设→409）从干净态开始
    db = await createTestDb();
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    logDir = booted.logDir;
    svc = app.get(TeamMemberService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
    // winston 轮转传输器持临时根内日志文件句柄——清场前统一收口
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  describe('POST /team/claim-owner（R47 一次性窗口三态）', () => {
    it('TIANSHU_TOKEN 未设 → 409 真状态码（防抢注）且零落行', async () => {
      const membersBefore = await db.prisma.teamMember.count();
      const logsBefore = await db.prisma.memberActionLog.count();
      const res = await request(server)
        .post('/team/claim-owner')
        .send({ displayName: '站长' })
        .expect(409);
      expect(asApiBody(res).success).toBe(false);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
      expect(await db.prisma.memberActionLog.count()).toBe(logsBefore);
    });

    it('表空 + token 已设 → 200 发 AK 一次（tsm- 明文仅响应、库存 sha256、claim 审计）', async () => {
      process.env[TOKEN_KEY] = STATIC_TOKEN;
      const res = await request(server)
        .post('/team/claim-owner')
        .set(bearer())
        .send({ displayName: '站长' })
        .expect(200);
      const body = asApiBody<{ memberId: string; ak: string }>(res);
      expect(body.success).toBe(true);
      const { memberId, ak } = body.data;
      ownerAk = ak;
      ownerMemberId = memberId;
      expect(ak).toMatch(/^tsm-[0-9a-f]{64}$/);
      const row = await db.prisma.teamMember.findUnique({
        where: { id: memberId },
      });
      expect(row!.role).toBe('owner');
      expect(row!.akHash).toBe(sha256Hex(ak));
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId, action: 'claimOwner' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain('站长');
    });

    it('表非空 → 409 真状态码（claim 窗口永久关闭）且不产生新行', async () => {
      const membersBefore = await db.prisma.teamMember.count();
      const res = await request(server)
        .post('/team/claim-owner')
        .set(bearer())
        .send({ displayName: '第二人' })
        .expect(409);
      expect(asApiBody(res).success).toBe(false);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
    });

    it('静态 token 无效 → 守卫层 401（先于 controller，R54 部署闸门）', async () => {
      const membersBefore = await db.prisma.teamMember.count();
      const logsBefore = await db.prisma.memberActionLog.count({
        where: { action: 'claimOwner' },
      });
      await request(server)
        .post('/team/claim-owner')
        .set({ Authorization: 'Bearer wrong' })
        .send({ displayName: '路人' })
        .expect(401);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'claimOwner' },
        }),
      ).toBe(logsBefore);
    });
  });

  describe('POST /team/join（R59 自助激活）', () => {
    it('有效邀请码 → 200 发 member AK（无需成员 AK 头）且扣 uses、落 join 审计', async () => {
      const { inviteCode } = await svc.createInviteCode({});
      const membersBefore = await db.prisma.teamMember.count();
      const res = await request(server)
        .post('/team/join')
        .set(bearer()) // 仅静态 token——R59 无需成员 AK
        .send({ inviteCode, displayName: '乙' })
        .expect(200);
      const body = asApiBody<{ memberId: string; ak: string }>(res);
      expect(body.success).toBe(true);
      const { memberId, ak } = body.data;
      expect(ak).toMatch(/^tsm-[0-9a-f]{64}$/);
      const row = await db.prisma.teamMember.findUnique({
        where: { id: memberId },
      });
      expect(row!.role).toBe('member');
      expect(row!.akHash).toBe(sha256Hex(ak));
      expect(await svc.resolveByAk(ak)).toMatchObject({
        memberId,
        role: 'member',
      });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { memberId, action: 'join' },
      });
      expect(log).toBeTruthy();
      expect(await db.prisma.teamMember.count()).toBe(membersBefore + 1);
    });

    it('码错（格式合法但未知）→ 统一包装 code 4040 且不建行', async () => {
      const membersBefore = await db.prisma.teamMember.count();
      const res = await request(server)
        .post('/team/join')
        .set(bearer())
        .send({ inviteCode: `tsi-${'9'.repeat(64)}`, displayName: '路人' })
        .expect(200); // 业务错走 starter 统一包装（HTTP 200 + code）
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4040');
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
    });

    it('邀请码格式非法 / displayName 空串 → DTO 钳制拒绝', async () => {
      const membersBefore = await db.prisma.teamMember.count();
      const badFormat = await request(server)
        .post('/team/join')
        .set(bearer())
        .send({ inviteCode: 'not-an-invite', displayName: '甲' });
      expect(asApiBody(badFormat).success).toBe(false);
      const emptyName = await request(server)
        .post('/team/join')
        .set(bearer())
        .send({ inviteCode: `tsi-${'a'.repeat(64)}`, displayName: '' });
      expect(asApiBody(emptyName).success).toBe(false);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
    });
  });

  // —— T3 扩展：成员管理面通道（写径 owner-only，R52/R53/R59/R60）——
  describe('POST /team/invites（R59 owner-only 邀请码签发）', () => {
    let memberAk: string;
    let memberMemberId: string;

    beforeAll(async () => {
      // 直造成员（service 直调）——非 owner 403 面需要 member AK
      const issued = await makeMember('丙');
      memberAk = issued.ak;
      memberMemberId = issued.memberId;
    });

    it('member 角色签发 → 403 真状态码 + forbidden 审计（fire-and-forget 让出后落行）', async () => {
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'forbidden' },
      });
      const invitesBefore = await db.prisma.teamInvite.count();
      const res = await request(server)
        .post('/team/invites')
        .set(bearer())
        .set('X-Tianshu-Member', memberAk)
        .send({})
        .expect(403);
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4030');
      // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
      // （照 member-guard.spec 403 用例先例）
      await yieldForAudit();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'forbidden' },
        }),
      ).toBe(before + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'forbidden' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.memberId).toBe(memberMemberId);
      expect(log!.detail).toContain('required=owner');
      // 403 面零签发
      expect(await db.prisma.teamInvite.count()).toBe(invitesBefore);
    });

    it('owner 缺省签发 → 200；code 明文恰一次（响应唯一回显、库存 sha256、缺省 1 次/24h、inviteCreate 审计）', async () => {
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'inviteCreate' },
      });
      const res = await request(server)
        .post('/team/invites')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({})
        .expect(200);
      const body = asApiBody<{ inviteId: string; inviteCode: string }>(res);
      expect(body.success).toBe(true);
      const { inviteId, inviteCode } = body.data;
      expect(inviteId).toBeTruthy();
      expect(inviteCode).toMatch(/^tsi-[0-9a-f]{64}$/);
      const row = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(row!.codeHash).toBe(sha256Hex(inviteCode)); // 库存只存 hash（R59）
      expect(row!.maxUses).toBe(1); // 缺省 1 次
      // 限时缺省 24h（±1h 容差——计时抖动）
      expect(row!.expiresAt.getTime()).toBeGreaterThan(
        Date.now() + 23 * 3_600_000,
      );
      expect(row!.revokedAt).toBeNull();
      // 通道层 logAction 补记（await 落行——确定性断言）
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'inviteCreate' },
        }),
      ).toBe(before + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'inviteCreate' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.memberId).toBe(ownerMemberId);
      expect(log!.detail).toContain(inviteId);
      // 明文恰一次面：库存/审计全量 dump 无 tsi- 明文
      const dump =
        JSON.stringify(await db.prisma.teamInvite.findMany()) +
        JSON.stringify(await db.prisma.memberActionLog.findMany());
      expect(dump).not.toContain(inviteCode);
    });

    it('响应邀请码明文不落请求日志（R59 日志面不变量——真实拦截器 + 按日轮转日志文件）', async () => {
      const res = await request(server)
        .post('/team/invites')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({})
        .expect(200);
      const { inviteCode } = asApiBody<{ inviteCode: string }>(res).data;
      expect(inviteCode).toMatch(/^tsi-[0-9a-f]{64}$/); // 响应键即 inviteCode（wire 形状钉）
      const logs = await readLogsUntil('/team/invites');
      expect(logs).toContain('/team/invites'); // 轮询确已落盘
      // 键名对齐 SENSITIVE_VALUE_KEYS（小写 invitecode）——响应值打码
      expect(logs).not.toContain(inviteCode);
      expect(logs).not.toContain('tsi-'); // 明文任何形态不入盘
    });

    it('owner 自定义 maxUses/ttlHours → 落库自定义值', async () => {
      const res = await request(server)
        .post('/team/invites')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ maxUses: 3, ttlHours: 2 })
        .expect(200);
      const { inviteId } = asApiBody<{ inviteId: string }>(res).data;
      const row = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(row!.maxUses).toBe(3);
      // 限时 2h（±1h 容差）
      expect(row!.expiresAt.getTime()).toBeGreaterThan(
        Date.now() + 1 * 3_600_000,
      );
      expect(row!.expiresAt.getTime()).toBeLessThan(Date.now() + 3 * 3_600_000);
    });

    it('边界值钳制：maxUses 0 / ttlHours -1 → DTO 拒绝零落行', async () => {
      const invitesBefore = await db.prisma.teamInvite.count();
      const zeroUses = await request(server)
        .post('/team/invites')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ maxUses: 0 });
      expect(asApiBody(zeroUses).success).toBe(false);
      const negativeTtl = await request(server)
        .post('/team/invites')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ ttlHours: -1 });
      expect(asApiBody(negativeTtl).success).toBe(false);
      expect(await db.prisma.teamInvite.count()).toBe(invitesBefore);
    });
  });

  describe('POST /team/invites/revoke（R59 owner-only 吊销）', () => {
    it('owner 吊销 → revokedAt 落值 + inviteRevoke 审计；重复吊销幂等仍 200', async () => {
      const { inviteId } = await svc.createInviteCode({});
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'inviteRevoke' },
      });
      const res = await request(server)
        .post('/team/invites/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ inviteId })
        .expect(200);
      expect(asApiBody(res).success).toBe(true);
      const row = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(row!.revokedAt).toBeTruthy();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'inviteRevoke' },
        }),
      ).toBe(before + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'inviteRevoke' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.memberId).toBe(ownerMemberId);
      expect(log!.detail).toContain(inviteId);
      // 幂等二吊 → 仍 200（service 幂等；通道层照常补审计）
      await request(server)
        .post('/team/invites/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ inviteId })
        .expect(200);
    });

    it('未知 inviteId → 统一包装 code 4040', async () => {
      const res = await request(server)
        .post('/team/invites/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ inviteId: '00000000-0000-0000-0000-000000000000' })
        .expect(200); // 业务错走统一包装（HTTP 200 + code）
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4040');
    });

    it('member 吊销 → 403 + forbidden 审计（fire-and-forget 让出）且未吊销', async () => {
      const { inviteId } = await svc.createInviteCode({});
      const issued = await makeMember('丁');
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'forbidden' },
      });
      const res = await request(server)
        .post('/team/invites/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', issued.ak)
        .send({ inviteId })
        .expect(403);
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4030');
      await yieldForAudit();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'forbidden' },
        }),
      ).toBe(before + 1);
      const row = await db.prisma.teamInvite.findUnique({
        where: { id: inviteId },
      });
      expect(row!.revokedAt).toBeNull(); // 403 面吊销未发生
    });
  });

  describe('GET /team/members（R52 roster 只读基本面——member 可读）', () => {
    it('member AK → 200 白名单字段（无 akHash）且 owner 在列', async () => {
      const issued = await makeMember('丁'); // 与 invites describe 的丁同名无碍——独立成员
      const res = await request(server)
        .get('/team/members')
        .set(bearer())
        .set('X-Tianshu-Member', issued.ak)
        .expect(200);
      expect(asApiBody(res).success).toBe(true);
      const rows =
        asApiBody<Array<{ id: string; displayName: string; role: string }>>(
          res,
        ).data;
      expect(Array.isArray(rows)).toBe(true);
      const me = rows.find((r) => r.id === issued.memberId);
      expect(me).toMatchObject({ displayName: '丁', role: 'member' });
      expect(rows.some((r) => r.id === ownerMemberId)).toBe(true);
      // R45 字段白名单：全量 dump 无 akHash 透出
      expect(JSON.stringify(rows)).not.toContain('akHash');
    });

    it('无成员 AK → 401（@TeamFace 团队面强制）', async () => {
      await request(server).get('/team/members').set(bearer()).expect(401);
      // fire-and-forget authFail 让出收口——不污染后续用例计数断言
      await yieldForAudit();
    });
  });

  describe('POST /team/members/revoke（R55 硬删 + R53 自吊销 409）', () => {
    it('owner 自吊销 → 409 真状态码（唯一 owner 锁定防线）且行保留零 revoke 审计', async () => {
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'revoke' },
      });
      const membersBefore = await db.prisma.teamMember.count();
      const res = await request(server)
        .post('/team/members/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ memberId: ownerMemberId })
        .expect(409);
      expect(asApiBody(res).success).toBe(false);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
      expect(
        await db.prisma.memberActionLog.count({ where: { action: 'revoke' } }),
      ).toBe(before); // 拒绝面零审计
    });

    it('owner 吊销成员 → 硬删行 + revoke 审计（detail displayName）', async () => {
      const issued = await makeMember('戊');
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'revoke' },
      });
      const res = await request(server)
        .post('/team/members/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ memberId: issued.memberId })
        .expect(200);
      expect(asApiBody(res).success).toBe(true);
      expect(
        await db.prisma.teamMember.findUnique({
          where: { id: issued.memberId },
        }),
      ).toBeNull(); // R55 硬删
      expect(
        await db.prisma.memberActionLog.count({ where: { action: 'revoke' } }),
      ).toBe(before + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'revoke' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.detail).toContain('戊');
    });

    it('member 吊销他人 → 403 + forbidden 审计（fire-and-forget 让出）且行保留', async () => {
      const actor = await makeMember('己');
      const target = await makeMember('庚');
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'forbidden' },
      });
      const res = await request(server)
        .post('/team/members/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', actor.ak)
        .send({ memberId: target.memberId })
        .expect(403);
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4030');
      await yieldForAudit();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'forbidden' },
        }),
      ).toBe(before + 1);
      expect(
        await db.prisma.teamMember.findUnique({
          where: { id: target.memberId },
        }),
      ).toBeTruthy();
    });

    it('未知 memberId → 统一包装 code 4040', async () => {
      const res = await request(server)
        .post('/team/members/revoke')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ memberId: '00000000-0000-0000-0000-000000000000' })
        .expect(200);
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4040');
    });
  });

  describe('POST /team/members/rename（owner-only）', () => {
    it('owner 重命名 → displayName 更新 + rename 审计（detail 旧→新）', async () => {
      const issued = await makeMember('辛');
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'rename' },
      });
      const res = await request(server)
        .post('/team/members/rename')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ memberId: issued.memberId, displayName: '辛二' })
        .expect(200);
      expect(asApiBody(res).success).toBe(true);
      const row = await db.prisma.teamMember.findUnique({
        where: { id: issued.memberId },
      });
      expect(row!.displayName).toBe('辛二');
      expect(
        await db.prisma.memberActionLog.count({ where: { action: 'rename' } }),
      ).toBe(before + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'rename' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.detail).toContain('辛');
      expect(log!.detail).toContain('辛二');
    });

    it('member 重命名 → 403 + forbidden 审计（fire-and-forget 让出）且行未变', async () => {
      const actor = await makeMember('壬');
      const target = await makeMember('癸');
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'forbidden' },
      });
      const res = await request(server)
        .post('/team/members/rename')
        .set(bearer())
        .set('X-Tianshu-Member', actor.ak)
        .send({ memberId: target.memberId, displayName: '篡改' })
        .expect(403);
      const body = asApiBody(res);
      expect(body.success).toBe(false);
      expect(body.code).toBe('4030');
      await yieldForAudit();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'forbidden' },
        }),
      ).toBe(before + 1);
      const row = await db.prisma.teamMember.findUnique({
        where: { id: target.memberId },
      });
      expect(row!.displayName).toBe('癸'); // 403 面写未发生
    });

    it('displayName 空 / 超长 → DTO 拒绝零写', async () => {
      const issued = await makeMember('子');
      const empty = await request(server)
        .post('/team/members/rename')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ memberId: issued.memberId, displayName: '' });
      expect(asApiBody(empty).success).toBe(false);
      const tooLong = await request(server)
        .post('/team/members/rename')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .send({ memberId: issued.memberId, displayName: 'x'.repeat(65) });
      expect(asApiBody(tooLong).success).toBe(false);
      expect(
        (await db.prisma.teamMember.findUnique({
          where: { id: issued.memberId },
        }))!.displayName,
      ).toBe('子');
    });
  });

  describe('GET /team/activity（R60 全员可读——倒序限长钳制）', () => {
    // 造 120 条动态流白名单行（错秒时间戳保证倒序断言确定）——放在本文件
    // 最后一个通道 describe，前序计数断言均为 delta 面不受污染
    beforeAll(async () => {
      const base = Date.now();
      await db.prisma.memberActionLog.createMany({
        data: Array.from({ length: 120 }, (_, i) => ({
          memberId: ownerMemberId,
          action: 'rename',
          detail: `seed-${i}`,
          createdAt: new Date(base + i * 1000),
        })),
      });
    });

    it('缺省 20 行且 createdAt 倒序', async () => {
      const res = await request(server)
        .get('/team/activity')
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .expect(200);
      const body = asApiBody<Array<{ createdAt: string }>>(res);
      expect(body.success).toBe(true);
      const rows = body.data;
      expect(rows).toHaveLength(20);
      for (let i = 1; i < rows.length; i++) {
        expect(
          rows[i - 1].createdAt.localeCompare(rows[i].createdAt),
        ).toBeGreaterThanOrEqual(0);
      }
    });

    it('limit=150 → 恰 100 行（上限钳制）', async () => {
      const res = await request(server)
        .get('/team/activity')
        .query({ limit: 150 })
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .expect(200);
      const body = asApiBody<Array<{ createdAt: string }>>(res);
      expect(body.data).toHaveLength(100);
    });

    it('limit=-5 → 缺省 20 行（负 limit 钳制）', async () => {
      const res = await request(server)
        .get('/team/activity')
        .query({ limit: -5 })
        .set(bearer())
        .set('X-Tianshu-Member', ownerAk)
        .expect(200);
      const body = asApiBody<Array<{ createdAt: string }>>(res);
      expect(body.data).toHaveLength(20);
    });

    it('member AK 可读（R60 全员可读）', async () => {
      const issued = await makeMember('丑');
      const res = await request(server)
        .get('/team/activity')
        .set(bearer())
        .set('X-Tianshu-Member', issued.ak)
        .expect(200);
      const body = asApiBody<Array<{ createdAt: string }>>(res);
      expect(body.success).toBe(true);
      expect(body.data.length).toBeGreaterThan(0);
    });
  });

  describe('CAPABILITIES 含 team（protocol 单源）', () => {
    it('CAPABILITIES 数组含 "team"——三上报点（info/event/relay）自动生效', () => {
      expect(CAPABILITIES).toContain('team');
    });
  });
});

// —— T3：GET /team/info 两态（tab 状态机驱动面）——claim 窗口一次性（表
// 空才可），主 describe 装配已有成员行不可回退空表，照 member-guard.spec
// C1 先例自建干净库装配验证未认领态。info 不标 @TeamFace（未认领部署无
// 成员无 AK，标了会把状态机探活 401——MemberGuard 对无标记路由放行且不
// 挂 memberContext，AK 可选解析在端点内自做）。四期五线（spec 2026-11-30
// R104）additive：memberId 随 role 同面携带——AK 有效成员身份在场才回
// （桌面自识别），未认领/AK 缺失或无效面不携带。

/** /team/info data 面（两态：claimed 恒在；role/memberId 随身份可选携带） */
type InfoData = { claimed: boolean; role?: string; memberId?: string };

describe('GET /team/info 两态（fresh 装配——claim 一次性窗口需空表起点）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-team-info-test';
  let originalToken: string | undefined;

  /** 静态 token 请求头 */
  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY];
    db = await createTestDb();
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
    process.env[TOKEN_KEY] = STATIC_TOKEN;
  }, 120_000);

  afterAll(async () => {
    await app.close();
    // winston 轮转传输器持临时根内日志文件句柄——清场前统一收口
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  it('未认领（空表）→ 200 claimed:false 且无 role/memberId 键（R104 未认领面不携带）', async () => {
    const res = await request(server)
      .get('/team/info')
      .set(bearer())
      .expect(200);
    const body = asApiBody<InfoData>(res);
    expect(body.success).toBe(true);
    expect(body.data).toEqual({ claimed: false });
    expect('role' in body.data).toBe(false);
    expect('memberId' in body.data).toBe(false);
  });

  it('已认领 + owner 本 AK → claimed:true + role owner + memberId（R104 自识别）', async () => {
    const res = await request(server)
      .post('/team/claim-owner')
      .set(bearer())
      .send({ displayName: '信息站长' })
      .expect(200);
    const { memberId, ak } = asApiBody<{ memberId: string; ak: string }>(
      res,
    ).data;
    const info = await request(server)
      .get('/team/info')
      .set(bearer())
      .set('X-Tianshu-Member', ak)
      .expect(200);
    expect(asApiBody<InfoData>(info).data).toEqual({
      claimed: true,
      role: 'owner',
      memberId,
    });
  });

  it('已认领 + member AK → claimed:true + role member + memberId（R52/R104）', async () => {
    const { inviteCode } = await svc.createInviteCode({});
    const issued = await svc.joinByInvite(inviteCode, '信息成员');
    const info = await request(server)
      .get('/team/info')
      .set(bearer())
      .set('X-Tianshu-Member', issued.ak)
      .expect(200);
    expect(asApiBody<InfoData>(info).data).toEqual({
      claimed: true,
      role: 'member',
      memberId: issued.memberId,
    });
  });

  it('已认领 + AK 缺失/无效 → claimed:true 无 role 无 memberId（join 提示态，R104 无身份面不携带）', async () => {
    const missing = await request(server)
      .get('/team/info')
      .set(bearer())
      .expect(200);
    expect(asApiBody<InfoData>(missing).data).toEqual({ claimed: true });
    expect('role' in asApiBody<InfoData>(missing).data).toBe(false);
    expect('memberId' in asApiBody<InfoData>(missing).data).toBe(false);
    const invalid = await request(server)
      .get('/team/info')
      .set(bearer())
      .set('X-Tianshu-Member', `tsm-${'f'.repeat(64)}`)
      .expect(200);
    expect(asApiBody<InfoData>(invalid).data).toEqual({ claimed: true });
    expect('memberId' in asApiBody<InfoData>(invalid).data).toBe(false);
  });
});
