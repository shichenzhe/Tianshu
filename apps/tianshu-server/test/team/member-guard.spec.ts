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
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { TeamStatusFilter } from 'src/modules/team/team-status.filter';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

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
    const { inviteCode } = await svc.createInviteCode({});
    return svc.joinByInvite(inviteCode, displayName);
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
    // winston 轮转传输器持临时根内日志文件句柄——清场前统一收口
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  it('非团队面放行（R46 Review Focus 4：无第二头连接零回归）', async () => {
    const res = await request(server).get('/probe/open').expect(200);
    expect(asApiBody(res).success).toBe(true);
    expect(asApiBody<{ ok: boolean }>(res).data).toEqual({ ok: true });
  });

  it('团队面无第二头 → 401 + authFail 审计行（memberId 空串锚，R54 未鉴权面）', async () => {
    const before = await db.prisma.memberActionLog.count();
    const res = await request(server).get('/probe/team').expect(401);
    expect(asApiBody(res).success).toBe(false);
    // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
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
    expect(asApiBody(res).success).toBe(false);
    // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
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
    const body = asApiBody<{ member: Record<string, unknown> }>(res);
    expect(body.success).toBe(true);
    expect(Object.keys(body.data.member).sort()).toEqual(
      ['displayName', 'memberId', 'role'].sort(),
    );
    expect(body.data.member).toEqual({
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
    // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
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
    const body = asApiBody(res);
    expect(body.success).toBe(false);
    expect(body.code).toBe('4030');
    // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('forbidden');
    expect(log!.memberId).toBe(issued.memberId);
    expect(log!.detail).toContain('required=owner');
    expect(log!.detail).toContain('role=member');
  });

  // —— R49 来源标记（评审 Important 修复，TDD 先红）：审计 detail 的来源
  // —— 端记法分腿——直连（无 via 头）记 ip=<实值>；relay inject 恒附
  // —— x-tianshu-via: relay（被控端 inject 视角恒 127.0.0.1，IP 无区分度）
  // —— → 记 via=relay；白名单外值视同无标记（伪造降级直连口径）。

  it('直连腿（无 via 头）authFail 记 ip= 且不含 via=relay（R49 直连半边）', async () => {
    const before = await db.prisma.memberActionLog.count();
    await request(server).get('/probe/team').expect(401);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('authFail');
    expect(log!.detail).toContain('ip=');
    expect(log!.detail).not.toContain('via=relay');
  });

  it('relay 腿（x-tianshu-via: relay）authFail 记 via=relay 不记 ip=（R49 relay 半边）', async () => {
    const before = await db.prisma.memberActionLog.count();
    const res = await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Via', 'relay')
      .expect(401);
    expect(asApiBody(res).success).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('authFail');
    expect(log!.detail).toContain('via=relay');
    expect(log!.detail).not.toContain('ip=');
  });

  it('via 头白名单外值视同直连 → 记 ip=（伪造降级直连口径）', async () => {
    const before = await db.prisma.memberActionLog.count();
    await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Via', 'relay-evil')
      .expect(401);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('authFail');
    expect(log!.detail).toContain('ip=');
    expect(log!.detail).not.toContain('via=relay');
  });

  it('forbidden 直连腿记 ip=（R49 直连半边——越权审计同来源标记语义）', async () => {
    const issued = await joinMember('越权直连者');
    const res = await request(server)
      .get('/probe/owner')
      .set('X-Tianshu-Member', issued.ak)
      .expect(403);
    expect(asApiBody(res).code).toBe('4030');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('forbidden');
    expect(log!.detail).toContain('ip=');
    expect(log!.detail).not.toContain('via=relay');
  });

  it('forbidden relay 腿记 via=relay 不记 ip=（R49 relay 半边）', async () => {
    const issued = await joinMember('越权中继者');
    const res = await request(server)
      .get('/probe/owner')
      .set('X-Tianshu-Member', issued.ak)
      .set('X-Tianshu-Via', 'relay')
      .expect(403);
    expect(asApiBody(res).code).toBe('4030');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('forbidden');
    expect(log!.detail).toContain('via=relay');
    expect(log!.detail).not.toContain('ip=');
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
    expect(asApiBody<{ member: unknown }>(res).data.member).toMatchObject({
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

  // —— I1 评审项：审计写在守卫关键路径上必须 fail-open——审计库瞬断
  //    不得把 401/403 翻成 200 信封、不得外泄内部错误原文。
  describe('审计容错（I1：fail-open）', () => {
    it('authFail 审计失败 → 仍 401 且内部错误不外泄', async () => {
      const spy = jest
        .spyOn(svc, 'logAction')
        .mockRejectedValueOnce(new Error('审计库瞬断'));
      try {
        const res = await request(server).get('/probe/team').expect(401);
        const body = asApiBody(res);
        expect(body.success).toBe(false);
        expect(body.message).not.toContain('审计库瞬断');
      } finally {
        spy.mockRestore();
      }
    });

    it('forbidden 审计失败 → 仍 403 真状态码且内部错误不外泄', async () => {
      const issued = await joinMember('容错越权者');
      const spy = jest
        .spyOn(svc, 'logAction')
        .mockRejectedValueOnce(new Error('审计库瞬断'));
      try {
        const res = await request(server)
          .get('/probe/owner')
          .set('X-Tianshu-Member', issued.ak)
          .expect(403);
        const body = asApiBody(res);
        expect(body.code).toBe('4030');
        expect(body.message).not.toContain('审计库瞬断');
      } finally {
        spy.mockRestore();
      }
    });
  });

  // —— I2 评审项（裁定版②）：同来源（IP）同分钟 authFail 至多 10 条——
  //    预鉴权行无界写放大设防（超量静默丢弃，鉴权裁决不受影响）。独立
  //    装配新 app=新 MemberGuard 实例（节流态干净，不受前组用例同 IP
  //    消耗影响）。
  describe('authFail 节流（I2：同 IP 同分钟 ≤10 条）', () => {
    let throttleApp: INestApplication;
    let throttleServer: http.Server;

    beforeAll(async () => {
      const booted = await createTeamTestApp(db, [ProbeModule]);
      throttleApp = booted.app;
      throttleServer = booted.server;
    }, 120_000);

    afterAll(async () => {
      await throttleApp.close();
      throttleApp.get(LoggerFactory).closeAll();
    });

    it('15 次无头请求全部 401，authFail 仅落 10 条（超量静默丢弃）', async () => {
      const before = await db.prisma.memberActionLog.count({
        where: { action: 'authFail' },
      });
      for (let i = 0; i < 15; i++) {
        // 节流只限审计行数，不改变鉴权裁决——每次都 401
        await request(throttleServer).get('/probe/team').expect(401);
      }
      // 审计是 fire-and-forget（I1 fail-open）——落行可能晚于响应到达，
      // 计数断言前轮询等全部在途写落库（终审修复：--runInBand 下立即
      // 计数曾稳定偏少；轮询到期望值或超时，超时即按实值失败）
      const deadline = Date.now() + 2000;
      let after = before;
      for (;;) {
        after = await db.prisma.memberActionLog.count({
          where: { action: 'authFail' },
        });
        if (after === before + 10 || Date.now() > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(after).toBe(before + 10);
    });
  });
});

// —— C1 评审项（系统级日志面）：真实 RequestLoggerInterceptor 装配下断言
//    按日轮转日志文件无 AK/邀请码明文——MemberActionLog dump 断言之上的
//    端到端不变量（读临时 dataRoot 真日志文件，轮询等 winston 落盘）。
//    独立 fresh 库装配：claim-owner 是 R47 一次性窗口（表空才可），须先于
//    任何 join 发生——主 describe 已有成员行，故此组自建干净库。
describe('请求日志脱敏（C1：真实装配 + 真实日志文件）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let logDir: string;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-member-guard-log';

  /** 轮询读取 logDir 下全部日志文件直至出现 marker（或超时），返回全文
   *  ——winston-daily-rotate-file 文件名带日期后缀（*.log.2026-11-28），
   *  读目录全量（含 error 面）而非按名过滤 */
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
    db = await createTestDb();
    const booted = await createTeamTestApp(db, [ProbeModule]);
    app = booted.app;
    server = booted.server;
    logDir = booted.logDir;
    svc = app.get(TeamMemberService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
  });

  it('claim-owner 成功响应不落 tsm- 明文（owner AK 不入日志）', async () => {
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    try {
      await request(server)
        .post('/team/claim-owner')
        .set('Authorization', `Bearer ${STATIC_TOKEN}`)
        .send({ displayName: '日志站长' })
        .expect(200);
      const logs = await readLogsUntil('claim-owner');
      expect(logs).toContain('claim-owner'); // 轮询确已落盘
      expect(logs).not.toContain('tsm-'); // 响应 data.ak 全文打码
    } finally {
      delete process.env[TOKEN_KEY];
    }
  });

  it('携成员 AK 的团队面请求不落 x-tianshu-member 明文', async () => {
    const { inviteCode } = await svc.createInviteCode({});
    const issued = await svc.joinByInvite(inviteCode, '日志成员');
    await request(server)
      .get('/probe/team')
      .set('X-Tianshu-Member', issued.ak)
      .expect(200);
    const logs = await readLogsUntil('/probe/team');
    expect(logs).toContain('/probe/team'); // 轮询确已落盘
    expect(logs).not.toContain('x-tianshu-member'); // 请求头块名单删除
    expect(logs).not.toContain(issued.ak); // 明文不入盘
  });

  it('join 请求体邀请码与响应 AK 均不落 tsm-/tsi- 明文', async () => {
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    try {
      const { inviteCode } = await svc.createInviteCode({});
      await request(server)
        .post('/team/join')
        .set('Authorization', `Bearer ${STATIC_TOKEN}`)
        .send({ inviteCode, displayName: '日志加入者' })
        .expect(200);
      const logs = await readLogsUntil('/team/join');
      expect(logs).toContain('/team/join'); // 轮询确已落盘
      expect(logs).not.toContain('tsm-'); // 响应 data.ak 打码
      expect(logs).not.toContain('tsi-'); // 请求体 inviteCode 打码
    } finally {
      delete process.env[TOKEN_KEY];
    }
  });
});
