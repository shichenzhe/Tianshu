// 四期五线通知关注（spec 2026-11-30）Task 2：FollowController follow 两通道
// HTTP e2e——followToggle member 可（幂等切换经 HTTP：首点 following:true 落
// 行+审计 detail 记 targetType/targetId/动作 follow；再点 following:false 行
// 删+action=unfollow）/followList 本人行白名单读面（他人行不混入、字段恰三
// 键、createdAt 升序）/载荷不合法 400 real status（targetType 白名单外/targetId
// 空串）/无成员头 401（@TeamFace 强制）/activity 流含 followToggle
// （TEAM_ACTIVITY_ACTIONS additive）/ENDPOINTS.uitestRun 两新键全路径串
// （protocol 单源）。真装配照 uitest-run.controller.spec harness 先例
// （createTeamTestApp 真守卫链+真临时库——无 provider 替身）。
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import request from 'supertest';
import { ENDPOINTS } from '@tianshu/protocol';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

describe('FollowController（四期五线通知关注 spec 2026-11-30）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-follow-test';
  let originalToken: string | undefined;
  let ownerAk = '';
  let jiaAk = '';
  let jiaMemberId = '';
  let yiAk = '';
  let yiMemberId = '';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // claim 前置校验逐请求读 env——先删后设
    db = await createTestDb();
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    // owner 认领 + 两名普通成员（甲/乙）——AK 明文夹具供 HTTP 双凭证
    const claimed = await request(server)
      .post('/team/claim-owner')
      .set(bearer())
      .send({ displayName: '站长' })
      .expect(200);
    ownerAk = asApiBody<{ ak: string }>(claimed).data.ak;
    jiaAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        '成员甲',
      )
    ).ak;
    jiaMemberId = (await svc.resolveByAk(jiaAk))!.memberId;
    yiAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        '成员乙',
      )
    ).ak;
    yiMemberId = (await svc.resolveByAk(yiAk))!.memberId;
  }, 120_000);

  afterAll(async () => {
    await app.close();
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  describe('POST /uitest-run/follow-toggle（R106 幂等切换，member 可）', () => {
    const CASE_TARGET = 'follow-case-target';

    it('首点关注：200 {following:true} + 行落库 + followToggle 审计（detail 记 targetType/targetId/动作）', async () => {
      const res = await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(jiaAk))
        .send({ targetType: 'case', targetId: CASE_TARGET })
        .expect(200);
      expect(asApiBody<{ following: boolean }>(res).data).toEqual({
        following: true,
      });
      const row = await db.prisma.teamFollow.findUnique({
        where: {
          memberId_targetType_targetId: {
            memberId: jiaMemberId,
            targetType: 'case',
            targetId: CASE_TARGET,
          },
        },
      });
      expect(row).toBeTruthy();
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'followToggle', memberId: jiaMemberId },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toBe(
        `targetType=case;targetId=${CASE_TARGET};action=follow`,
      );
    });

    it('再点取消（幂等切换）：200 {following:false} + 行删 + 审计 action=unfollow', async () => {
      const res = await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(jiaAk))
        .send({ targetType: 'case', targetId: CASE_TARGET })
        .expect(200);
      expect(asApiBody<{ following: boolean }>(res).data).toEqual({
        following: false,
      });
      expect(
        await db.prisma.teamFollow.findUnique({
          where: {
            memberId_targetType_targetId: {
              memberId: jiaMemberId,
              targetType: 'case',
              targetId: CASE_TARGET,
            },
          },
        }),
      ).toBeNull();
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'followToggle', memberId: jiaMemberId },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.detail).toBe(
        `targetType=case;targetId=${CASE_TARGET};action=unfollow`,
      );
    });

    it('targetType 白名单外 → 400（real status）；targetId 空串 → 400', async () => {
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(jiaAk))
        .send({ targetType: 'user', targetId: CASE_TARGET })
        .expect(400);
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(jiaAk))
        .send({ targetType: 'case', targetId: '' })
        .expect(400);
    });

    it('无成员头 → 401（@TeamFace 强制）', async () => {
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(bearer())
        .send({ targetType: 'case', targetId: CASE_TARGET })
        .expect(401);
    });
  });

  describe('GET /uitest-run/follow-list（本人行白名单读面）', () => {
    it('只回本人行：字段恰 targetType/targetId/createdAt、createdAt 升序；他人行不混入', async () => {
      // 乙先关注（createdAt 序在前），甲关注两条（case+schedule 同 id 互不
      // 干扰——唯一三元组含粒度），乙再关注一条（甲乙各看各的）
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(yiAk))
        .send({ targetType: 'case', targetId: 'shared-case' })
        .expect(200);
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(jiaAk))
        .send({ targetType: 'case', targetId: 'shared-case' })
        .expect(200);
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(jiaAk))
        .send({ targetType: 'schedule', targetId: '42' })
        .expect(200);
      await request(server)
        .post('/uitest-run/follow-toggle')
        .set(asMember(yiAk))
        .send({ targetType: 'schedule', targetId: '43' })
        .expect(200);

      const mine = await request(server)
        .get('/uitest-run/follow-list')
        .set(asMember(jiaAk))
        .expect(200);
      const rows =
        asApiBody<
          Array<{ targetType: string; targetId: string; createdAt: string }>
        >(mine).data;
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(Object.keys(row).sort()).toEqual([
          'createdAt',
          'targetId',
          'targetType',
        ]);
        expect(row.createdAt).toBeTruthy();
      }
      expect(rows.map((r) => `${r.targetType}:${r.targetId}`)).toEqual([
        'case:shared-case',
        'schedule:42',
      ]);
      // 乙视图只回乙自己的行（他人行不混入）
      const theirs = await request(server)
        .get('/uitest-run/follow-list')
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<Array<{ targetType: string; targetId: string }>>(
          theirs,
        ).data.map((r) => `${r.targetType}:${r.targetId}`),
      ).toEqual(['case:shared-case', 'schedule:43']);
      // owner 同读面（member 可——无 owner 门）
      const owners = await request(server)
        .get('/uitest-run/follow-list')
        .set(asMember(ownerAk))
        .expect(200);
      expect(asApiBody<unknown[]>(owners).data).toEqual([]);
    });

    it('无成员头 → 401（@TeamFace 强制）', async () => {
      await request(server)
        .get('/uitest-run/follow-list')
        .set(bearer())
        .expect(401);
    });
  });

  describe('审计白名单与协议单源', () => {
    it('activity 流含 followToggle（TEAM_ACTIVITY_ACTIONS additive）', async () => {
      const feed = await svc.listActivity(100);
      expect(feed.some((a) => a.action === 'followToggle')).toBe(true);
    });

    it('ENDPOINTS.uitestRun 两新键全路径串（protocol additive——键漂移编译期红）', () => {
      expect(ENDPOINTS.uitestRun.followToggle).toBe('uitest-run/follow-toggle');
      expect(ENDPOINTS.uitestRun.followList).toBe('uitest-run/follow-list');
    });
  });
});
