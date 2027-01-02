import { INestApplication } from '@nestjs/common';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { FastifyInstance } from 'fastify';
import * as http from 'node:http';
import request from 'supertest'; // esModuleInterop 开启后 export= 不可命名空间直调
import { AuthModule } from 'src/commons/auth/auth.module';
import { StaticTokenGuard } from 'src/commons/auth/guard/token.guard';
import { ResponseInterceptor } from 'src/commons/web/interceptor/response.interceptor';
import { PrismaService } from 'src/commons/database/prisma.service';
import { InfoModule } from 'src/modules/info/info.module';
import { instanceId } from 'src/modules/info/info.controller';
import { TEAM_KEY_ENV } from 'src/modules/team/vault-key';
import { isolateDefaultDbEnv } from '../support/test-db';
import { PROTOCOL_VERSION, UITEST_FRAMES_CAPABILITY } from '@tianshu/protocol';
import { reportedCapabilities } from 'src/modules/info/reported-capabilities';

/** /info 经 starter 统一包装后的响应体形状 */
interface InfoResponseBody {
  success: boolean;
  data: {
    name: string;
    version: string;
    instanceId: string;
    capabilities: string[];
    protocolVersion?: number;
    /** AR-T4：密钥降级态（探测失败时字段缺席） */
    teamVaultKey?: { source: string; degraded: boolean };
  };
}

/**
 * /info 端点 e2e：capability 协商入口。
 * 组装与 AppModule 同构的最小链路——真实 JWT 守卫链（AuthModule.forRoot）
 * + 静态 token 守卫 + 统一响应包装拦截器，避免拉起 Prisma/日志等重型依赖。
 */
describe('InfoController (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  let originalToken: string | undefined;
  let restoreDbEnv: () => void;

  /** 发起一次 GET /info，返回统一包装后的 data 段 */
  const getInfo = async () => {
    const response = await request(server).get('/info').expect(200);
    return (response.body as InfoResponseBody).data;
  };

  beforeAll(async () => {
    // dev 模式：无 TIANSHU_TOKEN 时静态 token 守卫放行
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY];
    // AR-T4：密钥状态与 env 相关——测试态强制清场（防宿主机 env 渗入）
    delete process.env[TEAM_KEY_ENV];
    // 缺省库隔离（CI 红 2026-12-07 定案）：模块图里 PrismaModule 真实例
    // init 连缺省库——开发机存量老库缺新表时 ensure 链炸 no such table
    restoreDbEnv = isolateDefaultDbEnv();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              // 与 config.yml 同构的最小 auth 段（JwtStrategy 构造需 jwt.secret）
              auth: {
                global: true,
                defaultStrategy: 'jwt',
                jwt: { secret: 'test-jwt-secret', expiresIn: '30m' },
              },
            }),
          ],
        }),
        AuthModule.forRoot({ global: true }),
        InfoModule,
      ],
      providers: [
        // AR-T4：InfoController 注入 PrismaService（仅密钥状态探测用）——
        // 本链路刻意不拉真 Prisma（见类注释），给 option.findUnique stub
        {
          provide: PrismaService,
          useValue: {
            option: { findUnique: () => Promise.resolve(null) },
          },
        },
        { provide: APP_GUARD, useClass: StaticTokenGuard },
        { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
      ],
    }).compile();

    app = moduleRef.createNestApplication(new FastifyAdapter());
    await app.init();
    const fastifyInstance = app
      .getHttpAdapter()
      .getInstance() as FastifyInstance;
    await fastifyInstance.ready();
    server = app.getHttpServer() as http.Server;
  });

  afterAll(async () => {
    await app.close();
    restoreDbEnv();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  describe('GET /info', () => {
    it('无任何凭证可访问（@Public 豁免 JWT 守卫），返回统一包装的 capability 信息', async () => {
      const response = await request(server).get('/info').expect(200);
      const body = response.body as InfoResponseBody;

      expect(body.success).toBe(true);
      expect(body.data.name).toBe('tianshu-server');
      expect(typeof body.data.version).toBe('string');
      expect(body.data.version).not.toBe('');
      expect(body.data.capabilities).toContain('chat');
      // 常量源断言（卫生批 T5，2026-11-29）：只钉「端点实报集合与上报源
      // 一致」这一真实不变量——字面清单形态已被实证两次陈旧转红
      // （team/caseLibrary/teamVault 三次能力域增量），常量源后常量增长零
      // 维护；静态清单自身正确性由 protocol 评审 + 各域 controller.spec 的
      // CAPABILITIES toContain 钉测分守。历史增量：GA-T6 graph、FA-T1
      // files、library、monitor、runSessions、team、caseLibrary、teamVault
      // （spec 2026-10~11 各域）
      // FG 批（2027-01-02，混版本能力门控，台账 P2-9）：静态清单 + 运行时
      // core 自报项——reportedCapabilities() 在真 core dist 下追加
      // uitestFrames（陈旧 dist 剥 frames 即不报：本断言转红，指向
      // npm run sync:core——想要的信号）
      expect(body.data.capabilities).toEqual(reportedCapabilities());
      expect(body.data.capabilities).toContain(UITEST_FRAMES_CAPABILITY);
      // UD-T1：ui-drive 为桌面被控端专属能力（DESKTOP_CAPABILITIES），无头
      // 端不报——防协议包常量扩充后 capability 泄漏回归（ui/* 三端点本端
      // 不实现，控制端据 capability 门控不可达，直连调用返回 404）
      expect(body.data.capabilities).not.toContain('ui-drive');
      // 批3B：协议版本协商——/info 上报协议包单源常量（控制端低于基线
      // 给「建议升级」；老被控端缺省不告警的兼容语义由控制端承载）
      expect(body.data.protocolVersion).toBe(PROTOCOL_VERSION);
      // AR-T4：密钥降级态透出（stub 无行 → unconfigured 预警口径；深层
      // 五形态逻辑由 test/team/vault-key-status.spec 分守）
      expect(body.data.teamVaultKey).toEqual({
        source: 'unconfigured',
        degraded: true,
      });
    });

    it('instanceId 为进程级单例：与导出常量一致、两次请求相同、UUID 格式', async () => {
      const first = await getInfo();
      const second = await getInfo();

      expect(first.instanceId).toBe(instanceId);
      expect(second.instanceId).toBe(first.instanceId);
      expect(first.instanceId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it('TIANSHU_TOKEN 已设置时静态 token 守卫仍拦 /info（@Public 不豁免）', async () => {
      process.env[TOKEN_KEY] = 'secret-token';
      try {
        await request(server).get('/info').expect(401);
        await request(server)
          .get('/info')
          .set('Authorization', 'Bearer secret-token')
          .expect(200);
      } finally {
        delete process.env[TOKEN_KEY];
      }
    });
  });
});
