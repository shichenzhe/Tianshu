// 四期四线团队凭据 vault（spec 2026-11-29）Task 2：vault 通道 HTTP 端点
// e2e——七端点形状（list 纯元数据面无 blob/get·upload 为 blob 面服务端点
// R77/R82——desktop 仅主进程编排 transport 直调，不注册渲染层通道）/权限
// 矩阵（R75：upload/rollback/restore 任意 member；delete/rename=创建者或
// owner 403）/get 软删 404/rollback 目标不存在 404 + 软删行 rollback 拒
// （引导先 restore——T1 评审裁定③）/upload 隐式恢复响应 restored=true/
// vaultPull 审计（detail id+version，通道层补记）/Review Focus 1 通道面：
// 响应与 request-logger 真实轮转日志无 plaintext 泄漏（打码钉测照一线 AK
// 先例）/VaultKeyMismatchError → 统一信封 code 5000 + message 明示「团队
// 密钥不匹配」/OnModuleInit 预热（R74 启动 throw——T1 评审 F1 兑现点）：
// 坏 env 模块初始化即拒/CAPABILITIES 含 teamVault（protocol 单源三上报点
// 自动生效）。真装配照 case-library.controller.spec harness（真实守卫链 +
// 拦截器 + 过滤器 + 临时库）。
import { INestApplication } from '@nestjs/common';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import * as http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { CAPABILITIES, ENDPOINTS } from '@tianshu/protocol';
import { encryptField } from '@tianshu/core';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { TeamModule } from 'src/modules/team/team.module';
import { VAULT_FIELD } from 'src/modules/team/vault.service';
import {
  TEAM_KEY_ENV,
  resetTeamMasterKeyCacheForTest,
} from 'src/modules/team/vault-key';
import { PrismaService } from 'src/commons/database/prisma.service';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

describe('VaultController（四期四线团队凭据 vault spec 2026-11-29）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  let logDir = '';
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-vault-controller-test';
  let originalToken: string | undefined;
  // 身份夹具（claim/join 用例捕获）：owner 全量可写、甲乙对权限矩阵两腿
  let ownerAk = '';
  let jiaAk = '';
  let yiAk = '';
  const SECRET_MARKER = 'vault-spec-marker-8f2c1e';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  /** 上传一条凭据（默认载荷，可覆写），回 {id, version, restored} */
  const uploadCred = async (
    ak: string,
    name: string,
    plaintext: string,
    overrides: Record<string, unknown> = {},
  ) => {
    const res = await request(server)
      .post('/vault/upload')
      .set(asMember(ak))
      .send({ name, plaintext, ...overrides })
      .expect(200);
    return asApiBody<{ id: string; version: number; restored: boolean }>(res)
      .data;
  };

  /** 轮询读取 logDir 下全部日志文件直至出现 marker（或超时）——winston
   *  按日轮转文件名带日期后缀，读目录全量（team-controller.spec 先例） */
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
    delete process.env[TOKEN_KEY]; // claim 前置校验逐请求读 env——先删后设
    db = await createTestDb();
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    logDir = booted.logDir;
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

  describe('POST /vault/upload（R75 任意 member；R84 按名 upsert）', () => {
    it('member 上传 → 200 {id, version:1, restored:false} + vaultUpload 审计（detail id+version 无明文）', async () => {
      const plaintext = `{"cookies":[{"name":"sid","value":"${SECRET_MARKER}-1"}]}`;
      const created = await uploadCred(jiaAk, '凭据甲', plaintext);
      expect(created).toMatchObject({ version: 1, restored: false });
      expect(created.id).toBeTruthy();
      const row = await db.prisma.teamCredential.findUnique({
        where: { id: created.id },
      });
      expect(row).toMatchObject({ name: '凭据甲', version: 1 });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'vaultUpload' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.detail).toBe(`credentialId=${created.id};version=1`);
      expect(log!.detail).not.toContain(SECRET_MARKER);
    });

    it('upload 隐式恢复（软删同名）→ 响应 restored=true + 追版（R84 语义——通道面钉测）', async () => {
      const first = await uploadCred(jiaAk, '凭据丙', 'c1-secret');
      // 创建者软删（走 HTTP delete——软删行 get 拒读的前提态）
      await request(server)
        .post('/vault/delete')
        .set(asMember(jiaAk))
        .send({ id: first.id })
        .expect(200);
      // 乙同名列再传 → 隐式恢复 + 追版，restored=true
      const reup = await uploadCred(yiAk, '凭据丙', 'c2-secret');
      expect(reup).toEqual({
        id: first.id,
        version: 2,
        restored: true,
      });
      const row = await db.prisma.teamCredential.findUnique({
        where: { id: first.id },
      });
      expect(row!.deletedAt).toBeNull();
      expect(row!.version).toBe(2);
    });
  });

  describe('GET /vault/list（R82 纯元数据面）', () => {
    it('member 可读；含软删行（恢复面）；无 plaintext/sealedBlob 泄漏键；versions 倒序', async () => {
      const fresh = await uploadCred(jiaAk, '列表凭据', 'list-secret');
      const stale = await uploadCred(yiAk, '列表旧凭据', 'stale-secret');
      // 创建者（乙）软删——软删行仍在列表（恢复面）
      await request(server)
        .post('/vault/delete')
        .set(asMember(yiAk))
        .send({ id: stale.id })
        .expect(200);
      const res = await request(server)
        .get('/vault/list')
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody(res).success).toBe(true);
      const rows = asApiBody<Array<Record<string, unknown>>>(res).data;
      expect(rows.some((r) => r.id === fresh.id)).toBe(true);
      // 软删行在列表（deletedAt 非 null——UI 恢复面）
      const staleRow = rows.find((r) => r.id === stale.id);
      expect(staleRow).toBeTruthy();
      expect(staleRow!.deletedAt as string).toBeTruthy();
      // 元数据面：无 blob/plaintext 键，versions 数组 + stale/byteSize 在
      const dump = JSON.stringify(rows);
      expect(dump).not.toContain('plaintext');
      expect(dump).not.toContain('sealedBlob');
      expect(staleRow!.versions).toBeTruthy();
      expect(typeof staleRow!.stale).toBe('boolean');
      expect(typeof staleRow!.byteSize).toBe('number');
    });
  });

  describe('GET /vault/get（blob 面服务端点——desktop 仅编排直调）', () => {
    it('get?id= → {plaintext, version, lastRefreshedAt} + vaultPull 审计（detail id+version）', async () => {
      const plaintext = `g-${SECRET_MARKER}`;
      const created = await uploadCred(jiaAk, '读取凭据', plaintext);
      const res = await request(server)
        .get('/vault/get')
        .query({ id: created.id })
        .set(asMember(yiAk))
        .expect(200);
      const body = asApiBody<{
        plaintext: string;
        version: number;
        lastRefreshedAt: unknown;
      }>(res);
      expect(body.success).toBe(true);
      expect(body.data).toMatchObject({ plaintext, version: 1 });
      expect(body.data.lastRefreshedAt).toBeTruthy();
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'vaultPull' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toBe(`credentialId=${created.id};version=1`);
    });

    it('未知 id → 404 真状态码；软删行 → 404（R80——对齐链跳过保留分支锚点）', async () => {
      await request(server)
        .get('/vault/get')
        .query({ id: '00000000-0000-0000-0000-000000000000' })
        .set(asMember(yiAk))
        .expect(404);
      const created = await uploadCred(jiaAk, '软删读取凭据', 'del-secret');
      await request(server)
        .post('/vault/delete')
        .set(asMember(jiaAk))
        .send({ id: created.id })
        .expect(200);
      await request(server)
        .get('/vault/get')
        .query({ id: created.id })
        .set(asMember(yiAk))
        .expect(404);
    });
  });

  describe('POST /vault/rollback（R75 任意 member；目标不存在/软删行 404）', () => {
    it('member 回滚活跃行 → 新版追加 {version}；目标不存在 → 404；软删行 → 404（引导先 restore——T1 评审裁定③）', async () => {
      const created = await uploadCred(jiaAk, '回滚凭据', 'r1');
      await uploadCred(jiaAk, '回滚凭据', 'r2'); // v2
      // 乙（任意 member）回滚到 v1 → 新版 v3
      const rolled = await request(server)
        .post('/vault/rollback')
        .set(asMember(yiAk))
        .send({ id: created.id, targetVersion: 1 })
        .expect(200);
      expect(asApiBody<{ version: number }>(rolled).data).toEqual({
        version: 3,
      });
      const got = await request(server)
        .get('/vault/get')
        .query({ id: created.id })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ plaintext: string }>(got).data.plaintext).toBe('r1');
      // 目标版本不存在（未知版/被截）→ 404
      await request(server)
        .post('/vault/rollback')
        .set(asMember(yiAk))
        .send({ id: created.id, targetVersion: 99 })
        .expect(404);
      await request(server)
        .post('/vault/rollback')
        .set(asMember(jiaAk))
        .send({
          id: '00000000-0000-0000-0000-000000000000',
          targetVersion: 1,
        })
        .expect(404);
      // 软删行不设回滚入口：软删后 rollback → 404（引导先 restore）
      await request(server)
        .post('/vault/delete')
        .set(asMember(jiaAk))
        .send({ id: created.id })
        .expect(200);
      await request(server)
        .post('/vault/rollback')
        .set(asMember(yiAk))
        .send({ id: created.id, targetVersion: 1 })
        .expect(404);
      // restore 后回滚恢复可用（行态恢复即入口恢复）
      await request(server)
        .post('/vault/restore')
        .set(asMember(yiAk))
        .send({ id: created.id })
        .expect(200);
      await request(server)
        .post('/vault/rollback')
        .set(asMember(yiAk))
        .send({ id: created.id, targetVersion: 2 })
        .expect(200);
    });
  });

  describe('POST /vault/restore（R75 任意 member——undelete 语义）', () => {
    it('乙恢复甲软删的凭据 → 200 且 get 复读可用', async () => {
      const created = await uploadCred(jiaAk, '恢复凭据', 'res-secret');
      await request(server)
        .post('/vault/delete')
        .set(asMember(jiaAk))
        .send({ id: created.id })
        .expect(200);
      await request(server)
        .get('/vault/get')
        .query({ id: created.id })
        .set(asMember(yiAk))
        .expect(404);
      await request(server)
        .post('/vault/restore')
        .set(asMember(yiAk))
        .send({ id: created.id })
        .expect(200);
      const got = await request(server)
        .get('/vault/get')
        .query({ id: created.id })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ plaintext: string }>(got).data.plaintext).toBe(
        'res-secret',
      );
    });
  });

  describe('POST /vault/delete 与 /vault/rename（R75 创建者或 owner——403 面）', () => {
    it('member 删他人 → 403 行保留零 vaultDelete 审计；创建者删自己 → 200 + 审计', async () => {
      const jiaCred = await uploadCred(jiaAk, '甲的凭据', 'jia-secret');
      const deleteBefore = await db.prisma.memberActionLog.count({
        where: { action: 'vaultDelete' },
      });
      // 乙（member）删甲的 → 403（真状态码，body code 4030）
      const denied = await request(server)
        .post('/vault/delete')
        .set(asMember(yiAk))
        .send({ id: jiaCred.id })
        .expect(403);
      expect(denied.body).toMatchObject({ success: false, code: '4030' });
      expect(
        await db.prisma.teamCredential.findUnique({
          where: { id: jiaCred.id },
        }),
      ).toBeTruthy();
      // 越权拒绝面零动作审计（照二线 case-library delete 先例）
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'vaultDelete' },
        }),
      ).toBe(deleteBefore);
      // 甲删自己的 → 200 + vaultDelete 审计
      await request(server)
        .post('/vault/delete')
        .set(asMember(jiaAk))
        .send({ id: jiaCred.id })
        .expect(200);
      const row = await db.prisma.teamCredential.findUnique({
        where: { id: jiaCred.id },
      });
      expect(row!.deletedAt).toBeTruthy();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'vaultDelete' },
        }),
      ).toBe(deleteBefore + 1);
    });

    it('owner 删他人凭据放行；member 改名他人 → 403；创建者改名 → 200 + vaultRename 审计；撞名 → 409', async () => {
      const yiCred = await uploadCred(yiAk, '乙的凭据', 'yi-secret');
      await request(server)
        .post('/vault/delete')
        .set(asMember(ownerAk))
        .send({ id: yiCred.id })
        .expect(200);
      await request(server)
        .post('/vault/restore')
        .set(asMember(ownerAk))
        .send({ id: yiCred.id })
        .expect(200);
      // member 改他人凭据名 → 403
      const jiaCred = await uploadCred(jiaAk, '改名凭据', 'n1');
      await request(server)
        .post('/vault/rename')
        .set(asMember(yiAk))
        .send({ id: jiaCred.id, name: '篡改名' })
        .expect(403);
      expect(
        (await db.prisma.teamCredential.findUnique({
          where: { id: jiaCred.id },
        }))!.name,
      ).toBe('改名凭据');
      // 创建者改名 → 200 + vaultRename 审计（detail 旧→新）
      await request(server)
        .post('/vault/rename')
        .set(asMember(jiaAk))
        .send({ id: jiaCred.id, name: '改名凭据2' })
        .expect(200);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'vaultRename' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log!.detail).toContain('改名凭据->改名凭据2');
      // 撞名（唯一含软删行）→ 409 真状态码
      await uploadCred(yiAk, '占用名', 'occ');
      await request(server)
        .post('/vault/rename')
        .set(asMember(jiaAk))
        .send({ id: jiaCred.id, name: '占用名' })
        .expect(409);
    });
  });

  describe('Review Focus 1 通道面（R81——响应与请求日志无 plaintext 泄漏）', () => {
    it('upload 请求体与 get 响应的 plaintext 不落 request-logger 真实轮转日志（照一线 AK 打码先例）', async () => {
      const plaintext = `leak-${SECRET_MARKER}`;
      await uploadCred(jiaAk, '打码钉测凭据', plaintext);
      await request(server)
        .get('/vault/get')
        .query({ id: '00000000-0000-0000-0000-000000000000' })
        .set(asMember(jiaAk))
        .expect(404);
      // 真实轮转日志钉测：upload 请求已落盘（拦截器确经 vault 路由）
      const logs = await readLogsUntil('/vault/upload');
      expect(logs).toContain('/vault/upload');
      expect(logs).toContain('/vault/get');
      // plaintext 明文任何形态不入盘（请求体打码 + 响应打码双面）
      expect(logs).not.toContain(plaintext);
      expect(logs).not.toContain(SECRET_MARKER);
    });

    it('解封失败（VaultKeyMismatchError）→ 统一信封 code 5000 + message 明示「团队密钥不匹配」，无明文回显', async () => {
      const plaintext = `mismatch-${SECRET_MARKER}`;
      const created = await uploadCred(jiaAk, '换钥凭据', plaintext);
      // 人为塞异钥密封密文（模拟换钥——GCM 认证必败）
      await db.prisma.teamCredentialVersion.updateMany({
        where: { credentialId: created.id },
        data: {
          sealedBlob: encryptField(randomBytes(32), VAULT_FIELD, plaintext),
        },
      });
      const res = await request(server)
        .get('/vault/get')
        .query({ id: created.id })
        .set(asMember(jiaAk))
        .expect(200);
      expect(res.body).toMatchObject({
        success: false,
        code: '5000',
      });
      expect(asApiBody(res).message).toContain('团队密钥不匹配');
      expect(JSON.stringify(res.body)).not.toContain(plaintext);
    });
  });

  describe('ENDPOINTS.vault 与 CAPABILITIES 含 teamVault（protocol 单源）', () => {
    it('CAPABILITIES 数组含 "teamVault"——三上报点（info/event/relay）自动生效', () => {
      expect(CAPABILITIES).toContain('teamVault');
    });

    it('ENDPOINTS.vault 七键全路径串 vault/<action>（T3 wire 消费锚点）', () => {
      expect(ENDPOINTS.vault).toEqual({
        list: 'vault/list',
        upload: 'vault/upload',
        get: 'vault/get',
        rollback: 'vault/rollback',
        restore: 'vault/restore',
        delete: 'vault/delete',
        rename: 'vault/rename',
      });
    });

    it('通道路由与 ENDPOINTS.vault 值一致（HTTP 实际可达）', async () => {
      for (const path of [
        ENDPOINTS.vault.list,
        ENDPOINTS.vault.get,
        ENDPOINTS.vault.rollback,
        ENDPOINTS.vault.restore,
        ENDPOINTS.vault.delete,
        ENDPOINTS.vault.rename,
        ENDPOINTS.vault.upload,
      ]) {
        // 无成员头 → 401（@TeamFace 强制）——证路由已注册（非 404）
        const res = await request(server).get(`/${path}`).set(bearer());
        expect(res.status).not.toBe(404);
      }
    });
  });
});

// —— OnModuleInit 预热（R74「env 坏格式→启动 throw」——T1 评审 F1 兑现点）：
// 主 describe 装配已占缓存，独立小节自建模块验证坏 env 在装配期即拒（惰性
// throw 会把配置错掩盖到首个 vault 操作）。
describe('TeamModule OnModuleInit 预热（R74 启动 throw——T1 评审 F1）', () => {
  // 显式超时 45s：自建测试库 + 裸 TeamModule 双装配（compile + init）在
  // 慢环境（CI 免费 runner/Windows 本机）超默认 5s——2026-12-03 CI server
  // job 红的第一处实锤（60s 限制下绿、5s 挂）
  it('TIANSHU_TEAM_KEY 格式非法 → 模块初始化即拒（不静默换钥）', async () => {
    const db = await createTestDb();
    const originalEnv = process.env[TEAM_KEY_ENV];
    process.env[TEAM_KEY_ENV] = 'not-hex-at-all';
    resetTeamMasterKeyCacheForTest();
    try {
      // HK 批 3 起 TeamModule 导入 HooksModule（→ TranscriptModule），其数据根
      // 工厂注入 ConfigService——不带 ConfigModule 的裸图在 compile 期即抛
      // 「can't resolve dependencies of SESSION_TRANSCRIPT_OPTIONS」。图里补
      // ConfigModule 不改变断言面（OnModuleInit 主密钥预热）；不把两工厂的
      // ConfigService 改成可选注入 + 缺省回落——生产口径保持缺配置即编译期
      // 失败（裁定 R108）。
      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }),
          TeamModule,
        ],
      })
        .overrideProvider(PrismaService)
        .useValue(db.prisma)
        .compile();
      // Fastify 适配器（server 不装 platform-express——team-test-app 同款）
      const app = moduleRef.createNestApplication(new FastifyAdapter());
      await expect(app.init()).rejects.toThrow(/格式非法/);
      // init 半途失败也要收口（close 幂等容错）——防 worker 打开句柄泄漏
      await app.close().catch(() => undefined);
    } finally {
      if (originalEnv === undefined) {
        delete process.env[TEAM_KEY_ENV];
      } else {
        process.env[TEAM_KEY_ENV] = originalEnv;
      }
      resetTeamMasterKeyCacheForTest();
      await db.cleanup();
    }
  }, 45_000);
});
