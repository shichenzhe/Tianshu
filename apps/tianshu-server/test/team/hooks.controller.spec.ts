// 生命周期 hook 审阅端点（HK 批 3 Task 6；裁定 R76 / R77）HTTP e2e：四端点
// owner 专属（member 403；无成员头 401）；hooks/list 未选工作空间只看用户级
// 配置（数据根 settings.json）；approve 落 option 表 hookApproval 行、写带
// 操作者的审计并进活动流；HOOK_NOT_FOUND / HOOK_WORKSPACE_UNBOUND 直出 404
// 信封（message 恰为错误码——控制端按码映射文案）；recent-runs 读进程内
// 缓冲；ENDPOINTS.hooks 四键全路径串 + capability hooks 在册（协议单源）。
// 真装配照 follow.controller.spec harness（createTeamTestApp 真守卫链 + 真临时
// 库——HooksModule 随 TeamModule 进图，不替换任何 provider；本 spec 不评估
// 任何 hook，生产执行器在图内但绝不触达）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import request from 'supertest';
import { CAPABILITIES, ENDPOINTS } from '@tianshu/protocol';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { ChatCoreModule } from 'src/core/chat-core.module';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { HookService } from 'src/core/hooks/hook.service';
import { HooksController } from 'src/modules/team/hooks.controller';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

/** hooks/list 出参的断言面（HookListItem 全字段的一个子集） */
interface HookRow {
  fingerprint: string;
  event: string;
  type: string;
  target: string;
  scope: string;
  configPath: string;
  approval: string;
}

interface ListView {
  enabled: boolean;
  pendingCount: number;
  files: Array<{ scope: string; path: string; state: string }>;
  hooks: HookRow[];
}

describe('HooksController（HK 批 3 Task 6——owner 审阅端点）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-hooks-test';
  let originalToken: string | undefined;
  let ownerAk = '';
  let ownerMemberId = '';
  let jiaAk = '';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  /** 用户级配置：一条 Stop 的 command hook（无变量——展开后 target 即原文） */
  const writeUserConfig = (): string => {
    const dataRoot = db.dataRoot;
    const filePath = join(dataRoot, 'settings.json');
    writeFileSync(
      filePath,
      JSON.stringify({
        hooks: {
          Stop: [
            {
              description: '回合结束播报',
              hooks: [{ type: 'command', command: 'echo stop' }],
            },
          ],
        },
      }),
    );
    return filePath;
  };

  /** owner 视角的待审阅清单（断言前置：取唯一一条的指纹） */
  const listAsOwner = async (
    workspaceId?: number,
  ): Promise<{ body: ListView; res: request.Response }> => {
    const res = await request(server)
      .get('/hooks/list')
      .query(workspaceId === undefined ? {} : { workspaceId })
      .set(asMember(ownerAk))
      .expect(200);
    return { body: asApiBody<ListView>(res).data, res };
  };

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // claim 前置校验逐请求读 env——先删后设
    db = await createTestDb();
    mkdirSync(db.dataRoot, { recursive: true });
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    // owner 认领 + 一名普通成员（甲）——AK 明文夹具供 HTTP 双凭证
    const claimed = await request(server)
      .post('/team/claim-owner')
      .set(bearer())
      .send({ displayName: '站长' })
      .expect(200);
    ownerAk = asApiBody<{ ak: string }>(claimed).data.ak;
    ownerMemberId = (await svc.resolveByAk(ownerAk))!.memberId;
    jiaAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        '成员甲',
      )
    ).ak;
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

  describe('GET /hooks/list', () => {
    it('owner：未选工作空间只看用户级配置——数据根 settings.json 一条待审阅', async () => {
      const filePath = writeUserConfig();
      const { body } = await listAsOwner();
      expect(body.enabled).toBe(true);
      expect(body.pendingCount).toBe(1);
      expect(body.files.map((file) => file.scope)).toEqual(['user']);
      expect(body.hooks).toHaveLength(1);
      expect(body.hooks[0]).toMatchObject({
        event: 'Stop',
        type: 'command',
        target: 'echo stop',
        scope: 'user',
        configPath: filePath,
        approval: 'pending',
      });
    });

    it('owner：未知工作空间 404 信封，message 恰为 HOOK_WORKSPACE_UNBOUND', async () => {
      const res = await request(server)
        .get('/hooks/list')
        .query({ workspaceId: 999_999 })
        .set(asMember(ownerAk))
        .expect(404);
      expect(asApiBody<null>(res)).toMatchObject({
        success: false,
        data: null,
        message: 'HOOK_WORKSPACE_UNBOUND',
      });
    });

    it('member → 403（owner 门）；无成员头 → 401（@TeamFace 强制）', async () => {
      await request(server).get('/hooks/list').set(asMember(jiaAk)).expect(403);
      await request(server).get('/hooks/list').set(bearer()).expect(401);
    });

    it('workspaceId 非整数 → 400 真实状态码（ValidationPipe → TeamStatusFilter）', async () => {
      await request(server)
        .get('/hooks/list')
        .query({ workspaceId: 'abc' })
        .set(asMember(ownerAk))
        .expect(400);
    });
  });

  describe('POST /hooks/approve 与 /hooks/reject', () => {
    it('批准：200 {fingerprint, approval:approved} + option 表 hookApproval 行 + 带操作者审计 + 进活动流', async () => {
      writeUserConfig();
      const { body } = await listAsOwner();
      const fingerprint = body.hooks[0].fingerprint;

      const approved = await request(server)
        .post('/hooks/approve')
        .set(asMember(ownerAk))
        .send({ fingerprint })
        .expect(200);
      expect(
        asApiBody<{ fingerprint: string; approval: string }>(approved).data,
      ).toEqual({ fingerprint, approval: 'approved' });

      const row = await db.prisma.option.findFirst({
        where: { type: 'hookApproval', name: fingerprint },
      });
      expect(row).toBeTruthy();

      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'hookApprove', memberId: ownerMemberId },
      });
      expect(log?.detail).toBe(
        'fingerprint=' + fingerprint + ';event=Stop;target=echo stop',
      );
      const feed = await svc.listActivity(100);
      expect(
        feed.some(
          (entry) =>
            entry.action === 'hookApprove' && entry.memberId === ownerMemberId,
        ),
      ).toBe(true);

      // 批准后同口径回读：不再是待审阅
      const after = await listAsOwner();
      expect(after.body.pendingCount).toBe(0);
      expect(after.body.hooks[0].approval).toBe('approved');
    });

    it('拒绝：200 {approval:rejected} + hookReject 审计', async () => {
      writeUserConfig();
      const { body } = await listAsOwner();
      const fingerprint = body.hooks[0].fingerprint;
      const rejected = await request(server)
        .post('/hooks/reject')
        .set(asMember(ownerAk))
        .send({ fingerprint })
        .expect(200);
      expect(
        asApiBody<{ fingerprint: string; approval: string }>(rejected).data,
      ).toEqual({ fingerprint, approval: 'rejected' });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'hookReject', memberId: ownerMemberId },
      });
      expect(log).toBeTruthy();
    });

    it('未知指纹 → 404 信封，message 恰为 HOOK_NOT_FOUND；不落审计', async () => {
      const before = await db.prisma.memberActionLog.count({
        where: { memberId: ownerMemberId, action: { startsWith: 'hook' } },
      });
      const res = await request(server)
        .post('/hooks/approve')
        .set(asMember(ownerAk))
        .send({ fingerprint: 'not-a-fingerprint' })
        .expect(404);
      expect(asApiBody<null>(res).message).toBe('HOOK_NOT_FOUND');
      const after = await db.prisma.memberActionLog.count({
        where: { memberId: ownerMemberId, action: { startsWith: 'hook' } },
      });
      expect(after).toBe(before);
    });

    it('未知工作空间口径 → 404 HOOK_WORKSPACE_UNBOUND', async () => {
      const res = await request(server)
        .post('/hooks/reject')
        .set(asMember(ownerAk))
        .send({ fingerprint: 'any', workspaceId: 999_999 })
        .expect(404);
      expect(asApiBody<null>(res).message).toBe('HOOK_WORKSPACE_UNBOUND');
    });

    it('member → 403（owner 门）', async () => {
      await request(server)
        .post('/hooks/approve')
        .set(asMember(jiaAk))
        .send({ fingerprint: 'any' })
        .expect(403);
    });

    it('缺 fingerprint → 400 真实状态码', async () => {
      await request(server)
        .post('/hooks/approve')
        .set(asMember(ownerAk))
        .send({})
        .expect(400);
    });
  });

  describe('GET /hooks/recent-runs', () => {
    it('owner：200 空数组（进程内缓冲，尚无运行）', async () => {
      const res = await request(server)
        .get('/hooks/recent-runs')
        .set(asMember(ownerAk))
        .expect(200);
      expect(asApiBody<unknown[]>(res).data).toEqual([]);
    });

    it('member → 403（owner 门）', async () => {
      await request(server)
        .get('/hooks/recent-runs')
        .set(asMember(jiaAk))
        .expect(403);
    });
  });

  describe('协议单源', () => {
    it('ENDPOINTS.hooks 四键全路径串（键漂移编译期红）', () => {
      expect(ENDPOINTS.hooks).toEqual({
        list: 'hooks/list',
        approve: 'hooks/approve',
        reject: 'hooks/reject',
        recentRuns: 'hooks/recent-runs',
      });
    });

    it('CAPABILITIES 含 hooks（无头端专属——被控桌面端不报）', () => {
      expect(CAPABILITIES).toContain('hooks');
    });
  });

  describe('Nest 装配图（裁定 R74：HooksModule 单例）', () => {
    it('HooksController 与 ChatRunnerService 持有同一个 HookService——审阅面与评估面是同一实例', async () => {
      // 生产图里 TeamModule 与 ChatCoreModule 各导入一次 HooksModule：Nest 模块单例
      // ——审阅端点经门面读写的进程内状态（近期运行缓冲 / 会话常驻上下文 / 待审阅
      // 计数）必须就是聊天链路评估时用的那个门面。另起一个图核对（团队模块 +
      // 聊天核心模块）；生产执行器在图内但本用例不评估任何 hook
      const second = await createTeamTestApp(db, [ChatCoreModule]);
      try {
        // 断言拆离泛型调用（no-unnecessary-type-assertion）——hooks 为私有
        // 字段，须经 unknown 桥接读取
        const controllerInstance = second.app.get(HooksController);
        const viaController: HookService = (
          controllerInstance as unknown as { hooks: HookService }
        ).hooks;
        const runnerInstance = second.app.get(ChatRunnerService);
        const viaRunner: HookService | undefined = (
          runnerInstance as unknown as {
            hooks?: HookService;
          }
        ).hooks;
        expect(viaRunner).toBeDefined();
        expect(viaRunner).toBe(viaController);
        expect(second.app.get(HookService)).toBe(viaController);
      } finally {
        await second.app.close();
      }
    });
  });
});
