// 四期二线中心用例库（spec 2026-11-28）Task 2：case-library 通道 HTTP 端点
// e2e——publish/create 建 v1（审计动作 casePublish/caseCreate 可区分）/
// list/get 形状（get 含 stepsJson、list 不含）+ casePull 审计（detail 携
// caseId）/ update 乐观锁 409 body 恰 {success:false, version,
// lastModifiedBy}（Review Focus 1 通道面）/ rollback 旧 expectedVersion
// 409（Review Focus 2）/ delete 权限矩阵（R65）/ lease 三端点软锁语义
// （R63 occupant displayName）/ 无成员头 401（@TeamFace 强制）/ get·versions
// 未知 id 404 真状态码（编排层判「中心已删」）/ CAPABILITIES 含 caseLibrary
// （protocol 单源三上报点自动生效）。真装配照 team-controller.spec harness
// （真实守卫链 + 拦截器 + 过滤器 + 临时库）。
// 四期四线团队凭据 vault（spec 2026-11-29）Task 2 扩：publish 带
// credentialRef → 中心行 credentialId 落值；get/list 出参 credential 元数据
// 块（R83 对齐链数据源——ref/version/lastRefreshedAt）；悬空引用 credential
// =null 不炸 get；update credentialRef 置 null 解除关联、挂新 ref 随写更新
// （凭据引用是当前行属性不进版本快照）。
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { CAPABILITIES } from '@tianshu/protocol';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { VaultService } from 'src/modules/team/vault.service';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

describe('CaseLibraryController（四期二线中心用例库 spec 2026-11-28）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-case-library-test';
  let originalToken: string | undefined;
  // 身份夹具（claim/join 用例捕获）：owner 任意删、member 甲乙对写冲突面
  let ownerAk = '';
  let jiaAk = '';
  let jiaMemberId = '';
  let yiAk = '';
  const JIA_NAME = '成员甲';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  /** 发布一条中心用例（默认载荷，可覆写 name），回 {id, version} */
  const publishCase = async (
    ak: string,
    name = '登录流程',
    overrides: Record<string, unknown> = {},
  ) => {
    const res = await request(server)
      .post('/case-library/publish')
      .set(asMember(ak))
      .send({
        name,
        baseUrl: 'https://example.com',
        description: '登录全链路冒烟',
        stepsJson: JSON.stringify([{ act: 'goto', url: '/login' }]),
        tagsJson: JSON.stringify(['smoke']),
        ...overrides,
      })
      .expect(200);
    return asApiBody<{ id: string; version: number }>(res).data;
  };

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
        JIA_NAME,
      )
    ).ak;
    jiaMemberId = (await svc.resolveByAk(jiaAk))!.memberId;
    yiAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        '成员乙',
      )
    ).ak;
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

  describe('POST /case-library/publish 与 /case-library/create（建 v1）', () => {
    it('publish → 200 {id, version:1} + casePublish 审计行（detail 携 caseId）', async () => {
      const created = await publishCase(jiaAk);
      expect(created).toMatchObject({ version: 1 });
      expect(created.id).toBeTruthy();
      const row = await db.prisma.centralTestCase.findUnique({
        where: { id: created.id },
      });
      expect(row!.version).toBe(1);
      expect(row!.createdByMemberId).toBeTruthy();
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'casePublish' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`caseId=${created.id}`);
    });

    it('create → 同壳建 v1 且审计走 caseCreate（两通道动作可区分）', async () => {
      const created = await request(server)
        .post('/case-library/create')
        .set(asMember(jiaAk))
        .send({
          name: '团队区草稿',
          baseUrl: 'https://d.example',
          stepsJson: '[]',
        })
        .expect(200);
      const createdBody = asApiBody<{ id: string; version: number }>(created);
      expect(createdBody.data).toMatchObject({ version: 1 });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'caseCreate' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`caseId=${createdBody.data.id}`);
    });
  });

  describe('GET /case-library/list 与 /case-library/get（形状 + casePull）', () => {
    let caseId = '';
    beforeAll(async () => {
      caseId = (await publishCase(jiaAk, '形状检查用例')).id;
    });

    it('member 可读列表且不含 stepsJson（列表面瘦身）', async () => {
      const res = await request(server)
        .get('/case-library/list')
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody(res).success).toBe(true);
      const rows = asApiBody<Array<Record<string, unknown>>>(res).data;
      expect(Array.isArray(rows)).toBe(true);
      const mine = rows.find((r) => r.id === caseId);
      expect(mine).toMatchObject({ name: '形状检查用例', version: 1 });
      expect(rows.some((r) => 'stepsJson' in r)).toBe(false);
    });

    it('get?id= → 含 stepsJson 全量 + casePull 审计（detail 携 caseId）', async () => {
      const res = await request(server)
        .get('/case-library/get')
        .query({ id: caseId })
        .set(asMember(yiAk))
        .expect(200);
      const body = asApiBody<{
        stepsJson: string;
        version: number;
        name: string;
      }>(res);
      expect(body.success).toBe(true);
      expect(body.data).toMatchObject({
        id: caseId,
        name: '形状检查用例',
        version: 1,
      });
      expect(body.data.stepsJson).toBe(
        JSON.stringify([{ act: 'goto', url: '/login' }]),
      );
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'casePull' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`caseId=${caseId}`);
    });

    it('无成员 AK → 守卫层 401（@TeamFace 团队面强制）', async () => {
      await request(server).get('/case-library/list').set(bearer()).expect(401);
      // MemberGuard authFail 审计 fire-and-forget——让出不污染后续断言
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
  });

  describe('configJson（EN1 工程版批 1 Task 12a：DTO 容缺 + CRUD 全链）', () => {
    const CFG_A = JSON.stringify({ vars: { user: 'admin' }, retryCount: 1 });
    const CFG_B = JSON.stringify({ stopOnFailure: false });

    it('publish 带 configJson → 中心行落值；get 出参透出；不带 → null 等值', async () => {
      const created = await publishCase(jiaAk, '配置用例', {
        configJson: CFG_A,
      });
      const row = await db.prisma.centralTestCase.findUnique({
        where: { id: created.id },
      });
      expect(row!.configJson).toBe(CFG_A);
      const got = await request(server)
        .get('/case-library/get')
        .query({ id: created.id })
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<{ configJson: string | null }>(got).data.configJson,
      ).toBe(CFG_A);
      // 旧客户端 publish 不带字段（@IsOptional 容缺）→ null
      const bare = await publishCase(jiaAk, '无配置用例');
      const bareRow = await db.prisma.centralTestCase.findUnique({
        where: { id: bare.id },
      });
      expect(bareRow!.configJson).toBeNull();
    });

    it('update patch 换值/null 清空；rollback 从快照还原（R66 快照含配置）', async () => {
      const caseId = (
        await publishCase(jiaAk, '配置回滚用例', { configJson: CFG_A })
      ).id;
      // patch 换值
      await request(server)
        .post('/case-library/update')
        .set(asMember(jiaAk))
        .send({ id: caseId, expectedVersion: 1, patch: { configJson: CFG_B } })
        .expect(200);
      let row = await db.prisma.centralTestCase.findUnique({
        where: { id: caseId },
      });
      expect(row!.configJson).toBe(CFG_B);
      // patch 显式 null 清空
      await request(server)
        .post('/case-library/update')
        .set(asMember(jiaAk))
        .send({ id: caseId, expectedVersion: 2, patch: { configJson: null } })
        .expect(200);
      row = await db.prisma.centralTestCase.findUnique({
        where: { id: caseId },
      });
      expect(row!.configJson).toBeNull();
      // 回滚到 v1（CFG_A）——快照列还原
      await request(server)
        .post('/case-library/rollback')
        .set(asMember(jiaAk))
        .send({ caseId, targetVersion: 1, expectedVersion: 3 })
        .expect(200);
      row = await db.prisma.centralTestCase.findUnique({
        where: { id: caseId },
      });
      expect(row!.configJson).toBe(CFG_A);
    });
  });

  describe('POST /case-library/update（乐观锁 409——Review Focus 1 通道面）', () => {
    let caseId = '';
    beforeAll(async () => {
      caseId = (await publishCase(jiaAk, '冲突用例')).id;
    });

    it('同 expectedVersion 串行双写恰一胜；败者 409 body 恰 {success:false, version, lastModifiedBy}', async () => {
      const updateBefore = await db.prisma.memberActionLog.count({
        where: { action: 'caseUpdate' },
      });
      // 甲持 v1 先写 → 胜，version 2
      const first = await request(server)
        .post('/case-library/update')
        .set(asMember(jiaAk))
        .send({ id: caseId, expectedVersion: 1, patch: { name: '甲改名' } })
        .expect(200);
      expect(asApiBody<{ version: number }>(first).data).toEqual({
        version: 2,
      });
      // 乙持同 expectedVersion=1 后写 → 败者 409，body 恰三键
      const stale = await request(server)
        .post('/case-library/update')
        .set(asMember(yiAk))
        .send({ id: caseId, expectedVersion: 1, patch: { name: '乙改名' } })
        .expect(409);
      expect(stale.body).toEqual({
        success: false,
        version: 2,
        lastModifiedBy: JIA_NAME,
      });
      expect(Object.keys(stale.body as Record<string, unknown>).sort()).toEqual(
        ['lastModifiedBy', 'success', 'version'],
      );
      // 版本链不虚增（败者不落快照）+ 胜者恰一条 caseUpdate 审计
      const versions = await request(server)
        .get('/case-library/versions')
        .query({ caseId })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<Array<{ version: number }>>(versions).data).toHaveLength(
        2,
      );
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'caseUpdate' },
        }),
      ).toBe(updateBefore + 1);
    });
  });

  describe('POST /case-library/rollback（409 竞态——Review Focus 2）与 GET versions', () => {
    let caseId = '';
    beforeAll(async () => {
      caseId = (await publishCase(jiaAk, '回滚用例')).id;
    });

    it('rollback 旧 expectedVersion → 409（竞态败者不落库）；正确 expectedVersion → 目标版快照落新 version', async () => {
      // 先升到 v2（甲改 name）
      await request(server)
        .post('/case-library/update')
        .set(asMember(jiaAk))
        .send({ id: caseId, expectedVersion: 1, patch: { name: 'v2名' } })
        .expect(200);
      const rollbackBefore = await db.prisma.memberActionLog.count({
        where: { action: 'caseRollback' },
      });
      // 乙持过期 expectedVersion=1 回滚 → 409（回滚碾压并发写被拦）
      const staleRb = await request(server)
        .post('/case-library/rollback')
        .set(asMember(yiAk))
        .send({ caseId, targetVersion: 1, expectedVersion: 1 })
        .expect(409);
      expect(staleRb.body).toMatchObject({ success: false, version: 2 });
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'caseRollback' },
        }),
      ).toBe(rollbackBefore);
      // 甲持正确 expectedVersion=2 回滚到 v1 → 新 version=3、内容=目标版快照
      const okRb = await request(server)
        .post('/case-library/rollback')
        .set(asMember(jiaAk))
        .send({ caseId, targetVersion: 1, expectedVersion: 2 })
        .expect(200);
      expect(asApiBody<{ version: number }>(okRb).data).toEqual({
        version: 3,
      });
      const full = await request(server)
        .get('/case-library/get')
        .query({ id: caseId })
        .set(asMember(yiAk))
        .expect(200);
      const fullBody = asApiBody<{
        version: number;
        name: string;
        stepsJson: string;
      }>(full);
      expect(fullBody.data).toMatchObject({ version: 3, name: '回滚用例' });
      expect(fullBody.data.stepsJson).toBe(
        JSON.stringify([{ act: 'goto', url: '/login' }]),
      );
      // 版本链 v3,v2,v1 倒序 + caseRollback 审计恰一条
      const versions = await request(server)
        .get('/case-library/versions')
        .query({ caseId })
        .set(asMember(yiAk))
        .expect(200);
      const versionRows = asApiBody<Array<{ version: number }>>(versions).data;
      expect(versionRows.map((v) => v.version)).toEqual([3, 2, 1]);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'caseRollback' },
        }),
      ).toBe(rollbackBefore + 1);
    });
  });

  describe('POST /case-library/delete（R65 权限矩阵）', () => {
    it('member 删他人 → 403 且行保留零 caseDelete 审计；本人删 → 成功；owner 任意删', async () => {
      const others = await publishCase(jiaAk, '甲的用例');
      const deleteBefore = await db.prisma.memberActionLog.count({
        where: { action: 'caseDelete' },
      });
      // 乙（member）删甲的 → 403
      await request(server)
        .post('/case-library/delete')
        .set(asMember(yiAk))
        .send({ id: others.id })
        .expect(403);
      expect(
        await db.prisma.centralTestCase.findUnique({
          where: { id: others.id },
        }),
      ).toBeTruthy();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'caseDelete' },
        }),
      ).toBe(deleteBefore);
      // 甲删自己的 → 成功 + caseDelete 审计
      await request(server)
        .post('/case-library/delete')
        .set(asMember(jiaAk))
        .send({ id: others.id })
        .expect(200);
      expect(
        await db.prisma.centralTestCase.findUnique({
          where: { id: others.id },
        }),
      ).toBeNull();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'caseDelete' },
        }),
      ).toBe(deleteBefore + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'caseDelete' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.detail).toContain(`caseId=${others.id}`);
      // owner 任意删（乙的用例也归 owner 删）
      const yiCase = await publishCase(yiAk, '乙的用例');
      await request(server)
        .post('/case-library/delete')
        .set(asMember(ownerAk))
        .send({ id: yiCase.id })
        .expect(200);
      expect(
        await db.prisma.centralTestCase.findUnique({
          where: { id: yiCase.id },
        }),
      ).toBeNull();
    });
  });

  describe('POST /case-library/lease 三端点（R63 软锁）', () => {
    let caseId = '';
    beforeAll(async () => {
      caseId = (await publishCase(jiaAk, '租约用例')).id;
    });

    it('空表取得 occupant null；他人有效租约不抢占返 occupant（displayName）；heartbeat 续期；release 清空', async () => {
      // 甲取得 → 无占有人
      const first = await request(server)
        .post('/case-library/lease')
        .set(asMember(jiaAk))
        .send({ caseId })
        .expect(200);
      expect(asApiBody<{ occupant: null }>(first).data).toEqual({
        occupant: null,
      });
      // 乙不抢占 → occupant 携甲 displayName
      const second = await request(server)
        .post('/case-library/lease')
        .set(asMember(yiAk))
        .send({ caseId })
        .expect(200);
      const secondBody = asApiBody<{
        occupant: null | { since: unknown; displayName: string };
      }>(second);
      expect(secondBody.data.occupant).toMatchObject({
        displayName: JIA_NAME,
      });
      expect(secondBody.data.occupant!.since).toBeTruthy();
      // 甲心跳续期 → 静默 200
      await request(server)
        .post('/case-library/lease/heartbeat')
        .set(asMember(jiaAk))
        .send({ caseId })
        .expect(200);
      // 甲释放 → 乙再取得即无占有人（甲租约已清）
      await request(server)
        .post('/case-library/lease/release')
        .set(asMember(jiaAk))
        .send({ caseId })
        .expect(200);
      const afterRelease = await request(server)
        .post('/case-library/lease')
        .set(asMember(yiAk))
        .send({ caseId })
        .expect(200);
      expect(asApiBody<{ occupant: null }>(afterRelease).data).toEqual({
        occupant: null,
      });
    });
  });

  describe('不存在 caseId（404 分层——编排层判「中心已删」）', () => {
    it('get/versions → 404 真状态码；update 等写面 → 统一包装 code 4040', async () => {
      await request(server)
        .get('/case-library/get')
        .query({ id: '00000000-0000-0000-0000-000000000000' })
        .set(asMember(yiAk))
        .expect(404);
      await request(server)
        .get('/case-library/versions')
        .query({ caseId: '00000000-0000-0000-0000-000000000000' })
        .set(asMember(yiAk))
        .expect(404);
      // preflight 裁定：仅 get/versions 走 404（pull/sync 消费面）；写面照
      // team 先例统一包装（HTTP 200 + code 4040）
      const envelope = await request(server)
        .post('/case-library/update')
        .set(asMember(yiAk))
        .send({
          id: '00000000-0000-0000-0000-000000000000',
          expectedVersion: 1,
          patch: { name: 'x' },
        })
        .expect(200);
      const envelopeBody = asApiBody(envelope);
      expect(envelopeBody.success).toBe(false);
      expect(envelopeBody.code).toBe('4040');
    });
  });

  describe('凭据引用面（四期四线团队凭据 vault——credentialRef 挂接/元数据透出）', () => {
    it('publish 带 credentialRef → 中心行 credentialId 落值（audit 不变走 casePublish）', async () => {
      const vault = app.get(VaultService);
      const cred = await vault.upload(
        { name: '引用面凭据甲', plaintext: 'ref-secret-1' },
        { memberId: jiaMemberId, role: 'member' },
      );
      const created = await publishCase(jiaAk, '携带凭据用例', {
        credentialRef: cred.id,
      });
      const row = await db.prisma.centralTestCase.findUnique({
        where: { id: created.id },
      });
      expect(row!.credentialId).toBe(cred.id);
      // 版本快照不含凭据引用（R79——当前行属性不进快照）
      const snap = await db.prisma.centralTestCaseVersion.findFirst({
        where: { caseId: created.id, version: 1 },
      });
      expect('credentialId' in (snap as object)).toBe(false);
    });

    it('get/list 出参 credential 元数据块（ref/version/lastRefreshedAt——R83 对齐链数据源）', async () => {
      const vault = app.get(VaultService);
      const cred = await vault.upload(
        { name: '引用面凭据乙', plaintext: 'ref-secret-2' },
        { memberId: jiaMemberId, role: 'member' },
      );
      const caseId = (
        await publishCase(jiaAk, '元数据透出用例', { credentialRef: cred.id })
      ).id;
      const got = await request(server)
        .get('/case-library/get')
        .query({ id: caseId })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ credential: unknown }>(got).data.credential).toEqual({
        ref: cred.id,
        version: 1,
        lastRefreshedAt: expect.any(String) as string,
      });
      // 凭据追版后 version 前进（当前版对齐判定面）
      await vault.upload(
        { name: '引用面凭据乙', plaintext: 'ref-secret-3' },
        { memberId: jiaMemberId, role: 'member' },
      );
      const after = await request(server)
        .get('/case-library/get')
        .query({ id: caseId })
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<{ credential: unknown }>(after).data.credential,
      ).toMatchObject({ version: 2 });
      // list 同附元数据块（列表面——R83 同步对齐数据源）
      const list = await request(server)
        .get('/case-library/list')
        .set(asMember(yiAk))
        .expect(200);
      const listed = asApiBody<Array<Record<string, unknown>>>(list).data.find(
        (r) => r.id === caseId,
      );
      expect(listed!.credential).toMatchObject({ ref: cred.id, version: 2 });
    });

    it('悬空引用（凭据行不存在）→ credential=null 不炸 get', async () => {
      const caseId = (await publishCase(jiaAk, '悬空引用用例')).id;
      await db.prisma.centralTestCase.update({
        where: { id: caseId },
        data: { credentialId: randomUUID() },
      });
      const got = await request(server)
        .get('/case-library/get')
        .query({ id: caseId })
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<{ credential: unknown }>(got).data.credential,
      ).toBeNull();
    });

    it('update credentialRef 置 null → 解除关联；挂新 ref → 行内引用随写更新（不进版本快照）', async () => {
      const vault = app.get(VaultService);
      const credA = await vault.upload(
        { name: '引用面凭据丙', plaintext: 'ref-a' },
        { memberId: jiaMemberId, role: 'member' },
      );
      const credB = await vault.upload(
        { name: '引用面凭据丁', plaintext: 'ref-b' },
        { memberId: jiaMemberId, role: 'member' },
      );
      const caseId = (
        await publishCase(jiaAk, '引用切换用例', { credentialRef: credA.id })
      ).id;
      // 挂新 ref（写面直接更新当前行引用）
      const switchRes = await request(server)
        .post('/case-library/update')
        .set(asMember(jiaAk))
        .send({
          id: caseId,
          expectedVersion: 1,
          patch: { credentialRef: credB.id },
        })
        .expect(200);
      expect(asApiBody<{ version: number }>(switchRes).data).toEqual({
        version: 2,
      });
      const rowB = await db.prisma.centralTestCase.findUnique({
        where: { id: caseId },
      });
      expect(rowB!.credentialId).toBe(credB.id);
      // 置 null → 解除关联
      const unlinkRes = await request(server)
        .post('/case-library/update')
        .set(asMember(jiaAk))
        .send({
          id: caseId,
          expectedVersion: 2,
          patch: { credentialRef: null },
        })
        .expect(200);
      expect(asApiBody<{ version: number }>(unlinkRes).data).toEqual({
        version: 3,
      });
      const rowN = await db.prisma.centralTestCase.findUnique({
        where: { id: caseId },
      });
      expect(rowN!.credentialId).toBeNull();
      // 快照链不动凭据引用：versions 三版，每版均无 credentialId 键
      const snapshots = await db.prisma.centralTestCaseVersion.findMany({
        where: { caseId },
      });
      for (const snap of snapshots) {
        expect('credentialId' in (snap as object)).toBe(false);
      }
    });
  });

  describe('CAPABILITIES 含 caseLibrary（protocol 单源）', () => {
    it('CAPABILITIES 数组含 "caseLibrary"——三上报点（info/event/relay）自动生效', () => {
      expect(CAPABILITIES).toContain('caseLibrary');
    });
  });
});
