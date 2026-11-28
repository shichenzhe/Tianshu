// 一线团队鉴权（spec 2026-11-28）Task 2：team 通道 HTTP 端点 e2e——
// claim-owner 三态（R47：TIANSHU_TOKEN 未设→409 真状态码防抢注 / 表空
// +已设→发 AK 一次 / 表非空→409 窗口永久关闭；静态 token 无效→守卫层
// 401）；join 自助激活（R59：静态 token + 有效邀请码即可，无需成员 AK；
// 码错→4040；格式非法→DTO 钳制拒绝）。审计经 T1 service 落行（claim/join）。
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';

/** sha256 hex 摘要（库存形态锚点断言用，与 service 内部实现同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

describe('TeamController（一线团队鉴权 spec 2026-11-28）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-team-controller-test';
  let originalToken: string | undefined;

  /** 已设静态 token 的 claim 请求头 */
  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // 首用例（token 未设→409）从干净态开始
    db = await createTestDb();
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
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
      expect(res.body.success).toBe(false);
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
      expect(res.body.success).toBe(true);
      const { memberId, ak } = res.body.data;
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
      expect(res.body.success).toBe(false);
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
      const { code } = await svc.createInviteCode({});
      const membersBefore = await db.prisma.teamMember.count();
      const res = await request(server)
        .post('/team/join')
        .set(bearer()) // 仅静态 token——R59 无需成员 AK
        .send({ inviteCode: code, displayName: '乙' })
        .expect(200);
      expect(res.body.success).toBe(true);
      const { memberId, ak } = res.body.data;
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
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('4040');
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
    });

    it('邀请码格式非法 / displayName 空串 → DTO 钳制拒绝', async () => {
      const membersBefore = await db.prisma.teamMember.count();
      const badFormat = await request(server)
        .post('/team/join')
        .set(bearer())
        .send({ inviteCode: 'not-an-invite', displayName: '甲' });
      expect(badFormat.body.success).toBe(false);
      const emptyName = await request(server)
        .post('/team/join')
        .set(bearer())
        .send({ inviteCode: `tsi-${'a'.repeat(64)}`, displayName: '' });
      expect(emptyName.body.success).toBe(false);
      expect(await db.prisma.teamMember.count()).toBe(membersBefore);
    });
  });
});
