// 一线团队鉴权（spec 2026-11-28）Task 2：MemberGuard 双凭证鉴权链 e2e——
// 无第二头团队面 401 且非团队面放行（R46/R54 Review Focus 4 零回归）；
// AK 无效/revoked→401+审计行（Review Focus 3：吊销后下一请求即拒）；
// memberContext 在场 role 不足→403+审计（R54 状态码分层，403 真状态码
// 直出）；@MemberAuth 契约三字段（R57）；touchLastSeen fire-and-forget
// （R50）；guard 审计不记 AK 明文（R45）。团队面路由用 spec 内探针控制器
// 装配（生产面团队路由随 T3 扩展，守卫语义与路由宿主无关）。
import { Controller, Get, Module, UseFilters } from '@nestjs/common';
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { TeamStatusFilter } from 'src/modules/team/team-status.filter';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';

/** sha256 hex 摘要（guard 审计 hash 前缀锚点断言用，与实现同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** 团队面探针控制器（仅测试装配）：无标记（非团队面）/ @TeamFace() /
 *  @TeamFace('owner') 三路由，@MemberAuth 回显 memberContext 供契约断言；
 *  绑 TeamStatusFilter 与生产团队路由同构（403 真状态码直出面） */
@Controller('probe')
@Public()
@UseFilters(TeamStatusFilter)
class ProbeController {
  @Get('open')
  open(): { ok: boolean } {
    return { ok: true };
  }

  @Get('team')
  @TeamFace()
  team(@MemberAuth() member?: MemberContext): {
    ok: boolean;
    member: MemberContext | null;
  } {
    return { ok: true, member: member ?? null };
  }

  @Get('owner')
  @TeamFace('owner')
  owner(@MemberAuth() member?: MemberContext): {
    ok: boolean;
    member: MemberContext | null;
  } {
    return { ok: true, member: member ?? null };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('MemberGuard（一线团队鉴权 spec 2026-11-28）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  let originalToken: string | undefined;

  /** 发一个成员 AK（直造：邀请码 → join）并回其身份 */
  const joinMember = async (displayName: string) => {
    const { code } = await svc.createInviteCode({});
    return svc.joinByInvite(code, displayName);
  };

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // dev 放行：本 spec 不测静态 token 语义
    db = await createTestDb();
    const booted = await createTeamTestApp(db, [ProbeModule]);
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  it('非团队面放行（R46 Review Focus 4：无第二头连接零回归）', async () => {
    const res = await request(server).get('/probe/open').expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({ ok: true });
  });

  it('团队面无第二头 → 401 + authFail 审计行（memberId 空串锚，R54 未鉴权面）', async () => {
    const before = await db.prisma.memberActionLog.count();
    const res = await request(server).get('/probe/team').expect(401);
    expect(res.body.success).toBe(false);
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('authFail');
    expect(log!.memberId).toBe('');
  });

  it('AK 无效 → 401 + authFail（detail 仅 sha256 前缀，无明文）', async () => {
    const badAk = `tsm-${'e'.repeat(64)}`;
    const before = await db.prisma.memberActionLog.count();
    const res = await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', badAk)
      .expect(401);
    expect(res.body.success).toBe(false);
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('authFail');
    expect(log!.memberId).toBe('');
    expect(log!.detail).toContain(sha256Hex(badAk).slice(0, 16));
    expect(log!.detail).not.toContain(badAk);
  });

  it('团队面有效 AK → 200 + memberContext 契约三字段（R57）', async () => {
    const issued = await joinMember('契约者');
    const res = await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', issued.ak)
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(Object.keys(res.body.data.member).sort()).toEqual(
      ['displayName', 'memberId', 'role'].sort(),
    );
    expect(res.body.data.member).toEqual({
      memberId: issued.memberId,
      role: 'member',
      displayName: '契约者',
    });
  });

  it('touchLastSeen fire-and-forget：团队面成功请求后 lastSeenAt 落值（R50）', async () => {
    const issued = await joinMember('心动者');
    await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', issued.ak)
      .expect(200);
    // fire-and-forget：让出事件循环后心动行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
    const row = await db.prisma.teamMember.findUnique({
      where: { id: issued.memberId },
    });
    expect(row!.lastSeenAt).toBeTruthy();
  });

  it('吊销后下一请求即拒（Review Focus 3）：revoke 硬删后同 AK 401 + authFail', async () => {
    const issued = await joinMember('待吊销者');
    await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', issued.ak)
      .expect(200);
    await svc.revoke(issued.memberId); // 硬删（R55）
    const before = await db.prisma.memberActionLog.count();
    await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', issued.ak)
      .expect(401);
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
  });

  it('直插 revoked 状态行同拒（resolveByAk 旁路防御面）', async () => {
    const plain = `tsm-${'f'.repeat(64)}`;
    await db.prisma.teamMember.create({
      data: {
        displayName: '僵尸',
        role: 'member',
        akHash: sha256Hex(plain),
        status: 'revoked',
      },
    });
    await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', plain)
      .expect(401);
  });

  it('member 角色打 owner 路由 → 403 真状态码 + forbidden 审计行（R54）', async () => {
    const issued = await joinMember('越权者');
    const before = await db.prisma.memberActionLog.count();
    const res = await request(server)
      .get('/probe/owner')
      .set('X-Tianshu-Member', issued.ak)
      .expect(403);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('4030');
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('forbidden');
    expect(log!.memberId).toBe(issued.memberId);
    expect(log!.detail).toContain('required=owner');
    expect(log!.detail).toContain('role=member');
  });

  it('owner 角色打 owner 路由 → 200（memberContext role=owner）', async () => {
    // 直插 owner 行（claimOwner 一次性窗口已被此前 join 用例关闭——表非空）
    const plain = `tsm-${'a'.repeat(64)}`;
    const owner = await db.prisma.teamMember.create({
      data: {
        displayName: '站长',
        role: 'owner',
        akHash: sha256Hex(plain),
        status: 'active',
      },
    });
    const res = await request(server)
      .get('/probe/owner')
      .set('X-Tianshu-Member', plain)
      .expect(200);
    expect(res.body.data.member).toMatchObject({
      memberId: owner.id,
      role: 'owner',
      displayName: '站长',
    });
  });

  it('guard 顺序：StaticTokenGuard 先（R54）——静态 token 拦下时 MemberGuard 未运行', async () => {
    process.env[TOKEN_KEY] = 'st-order-probe';
    try {
      const before = await db.prisma.memberActionLog.count();
      await request(server)
        .get('/probe/team')
        .set('Authorization', 'Bearer wrong')
        .expect(401);
      // MemberGuard 未运行 → 无 authFail 落行（部署闸门先于团队面）
      expect(await db.prisma.memberActionLog.count()).toBe(before);
    } finally {
      delete process.env[TOKEN_KEY];
    }
  });

  it('审计无 AK 明文（R45）：全量 MemberActionLog dump 无 tsm-', async () => {
    const dump = JSON.stringify(await db.prisma.memberActionLog.findMany());
    expect(dump).not.toContain('tsm-');
  });
});
