import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import * as qs from 'qs';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { buildOpenApiDocument } from './commons/swagger-document';

import { ConfigService } from '@nestjs/config';
import { instanceId } from './modules/info/info.controller';
import {
  resolveRelayLaunch,
  startHeadlessRelay,
  stopHeadlessRelay,
} from './relay/relay-client';
import { TianshuConfig } from './commons/config/tianshu-config.entity';
import { AppConfig } from './commons/config/app-config.entity';
import { SwaggerConfig } from './commons/config/swagger-config.entity';
import {
  jwtSecretSource,
  JwtSecretConfigShape,
} from './commons/config/env-secret';
import {
  emitListenSecurityWarnings,
  emitNonLoopbackTlsWarning,
  resolveListenHostname,
} from './commons/web/listen-host';
import { nestedShutdownSignals, shutdownAndExit } from './commons/web/shutdown';
import { HookService } from './core/hooks/hook.service';
import compression from 'compression';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      querystringParser: (str: string) => qs.parse(str),
      // 16MB：files/uploadImage 的 base64 载荷（3MB 图 ≈ 4MB+ JSON）——
      // Fastify 默认 1MB bodyLimit 正好卡死常规图片上传（真机实测
      // 「上传失败」根因；relay 链路另受 4MiB 帧上限约束）
      bodyLimit: 16 * 1024 * 1024,
    }),
  );

  // 启用全局验证管道，开启transform选项以支持class-transformer
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true, // 启用自动转换
      transformOptions: {
        enableImplicitConversion: true, // 启用隐式类型转换
      },
    }),
  );

  //加载应用配置
  const configService = app.get(ConfigService);
  const appConfig = configService.get<AppConfig>('app', AppConfig.getDefault());
  // JWT 密钥缺配/仍为模板默认值时给出告警（spec §13 项 6：密钥外移 .env 的
  // JWT_SECRET）。source 非 env = 未走 .env（fallback 随机垫底或 yml 遗留值
  // 建议迁移）；占位符字面量用拼接构造，避免被 init 的全文替换波及本文件
  // auth 段形状复用 JwtSecretConfigShape['auth']（applyJwtSecretEnv 密钥
  // 挂载点段类型）——ConfigService.get 取段值，泛型对齐段形状
  const authConfig = configService.get<JwtSecretConfigShape['auth']>('auth');
  const jwtSecretPlaceholder = '{{' + 'JWT_SECRET' + '}}';
  const jwtSecret = authConfig?.jwt?.secret;
  if (
    jwtSecretSource.current !== 'env' ||
    jwtSecret === jwtSecretPlaceholder ||
    jwtSecret === '3C4F4BD192D0489FE0632F0C11ACBF35'
  ) {
    console.warn(
      '[安全告警] JWT 密钥未走 .env 的 JWT_SECRET（未配置或 yml 遗留值），请执行 npm run init（或手工写入 .env）后再用于生产环境！未配置时 JWT 登录跨重启不可用；天枢远控面走 TIANSHU_TOKEN 不受影响',
    );
  }
  //设置全局路径前缀
  app.setGlobalPrefix(appConfig.contextPath);
  // 初始化Swagger
  initSwagger(app);
  //优雅关闭应用
  gracefullShutdown(app);
  //允许跨域访问
  app.enableCors();
  //启用gzip压缩
  if (appConfig.compression?.enabled) {
    app.use(
      compression({
        threshold: appConfig.compression.threshold,
        level: appConfig.compression.level,
        memLevel: appConfig.compression.memLevel,
      }),
    );
  }
  //设置监听地址与端口号（终审必修 3：通配绑定/无 token 非 loopback 启动告警）
  // relay 启动解析前置（P2-1 告警需读 relayUrl 的 wss 信号；下方启动复用同值）
  const relayLaunch = resolveRelayLaunch(process.argv.slice(2));
  const listenHostname = resolveListenHostname(appConfig.hostname);
  emitListenSecurityWarnings(
    listenHostname,
    process.env.TIANSHU_TOKEN,
    (message) => console.warn(message),
  );
  // P2-1 部署面 TLS 告警（只告警不拒绝）：非 loopback 明文监听且 relay
  // 非 wss 且无反代终止声明——豁免标识 config app.tlsBehindProxy /
  // env TIANSHU_TLS_PROXY=1（与 TIANSHU_TOKEN 告警同形态）
  emitNonLoopbackTlsWarning(
    {
      hostname: listenHostname,
      relayUrl: relayLaunch?.relayUrl,
      behindTlsProxy:
        appConfig.tlsBehindProxy ||
        ['1', 'true'].includes(
          (process.env.TIANSHU_TLS_PROXY ?? '').toLowerCase(),
        ),
    },
    (message) => console.warn(message),
  );
  await app.listen(appConfig.port, listenHostname);

  //天枢桌面端启动握手：stdout 单行 JSON（tianshu.handshake 配置可关，默认开）
  //桌面端 spawn 本进程后扫 stdout 中 TIANSHU_HANDSHAKE 前缀行获取连接信息
  const tianshuConfig = configService.get<TianshuConfig>(
    'tianshu',
    TianshuConfig.getDefault(),
  );
  if (tianshuConfig.handshake) {
    // 安全批 B3：token 仅在桌面 spawn 场景（env 标记）随握手行下发——
    // 独立部署（docker/pm2/systemd）stdout 进容器日志/journald/日志
    // 聚合平台，主凭证明文落日志 = 任何读日志者直得 TIANSHU_TOKEN；
    // 非 spawn 场景握手行只含端口与 instanceId（连接信息仍有，
    // token 走部署侧自有配置）
    const spawnTokenDownlink = process.env.TIANSHU_HANDSHAKE_TOKEN === '1';
    console.log(
      `TIANSHU_HANDSHAKE ${JSON.stringify({
        port: appConfig.port,
        ...(spawnTokenDownlink
          ? { token: process.env.TIANSHU_TOKEN ?? '' }
          : {}),
        instanceId,
      })}`,
    );
    if (!spawnTokenDownlink && process.env.TIANSHU_TOKEN) {
      console.warn(
        '[安全告警] TIANSHU_TOKEN 已设置但握手行未下发 token（非桌面 spawn 场景）：连接方请自行配置 token，本行不含凭证',
      );
    }
  }

  // 无头端 relay 客户端（鉴权双模，resolveRelayLaunch 解析）：static
  // token（CLI --relay-url/--relay-token 或 TIANSHU_RELAY_URL/
  // TIANSHU_RELAY_TOKEN）或 AK 三要素（TIANSHU_RELAY_ADMIN_URL/
  // TIANSHU_RELAY_AK_ID/TIANSHU_RELAY_AK_SECRET，CLI 同名参优先——启动
  // 先 Basic 换 access + 低频续期，见 relay/relay-client.ts）；static
  // 在场优先；缺任一不启动——relay 接入必须鉴权。register 后 req 帧 →
  // inject 内部派发、EventBus → event 帧
  if (relayLaunch) {
    await startHeadlessRelay({
      app,
      ...relayLaunch,
      // E2E 模式（config tianshu.relay.e2e，缺省 required——安全批 J
      // 收敛：移动端已接 e2e，拒明文业务帧为默认姿态；E2E-T2）
      e2eMode: tianshuConfig.relay?.e2e ?? 'required',
    }).catch((error: unknown) => {
      console.error('[relay-client] 启动失败（HTTP 面不受影响）:', error);
    });
    // 信号收口统一在 gracefullShutdown（main 顶部已注册）：停 relay
    // 前置进关闭流程——先于 app.close()（relay 连接清理完再走 Nest
    // 生命周期与退出）
    beforeAppClose = () => stopHeadlessRelay();
  }
}

function initSwagger(app: NestFastifyApplication) {
  const configService = app.get(ConfigService);
  // 加载Swagger配置
  const swaggerConfig = configService.get<SwaggerConfig>(
    'swagger',
    SwaggerConfig.getDefault(),
  );

  // 根据配置决定是否启用Swagger（文档构建已抽 buildOpenApiDocument 单份，
  // 与 SDK 导出管线共用——SK-1）
  if (swaggerConfig.enabled) {
    const document = buildOpenApiDocument(app);
    // 使用配置的路径设置Swagger访问地址
    SwaggerModule.setup(swaggerConfig.path.replace('/', ''), app, document);
  }
}

/**
 * 优雅关闭应用：Nest 生命周期接线 + 统一信号收口。Nest 销毁链
 * （onModuleDestroy / beforeApplicationShutdown / onApplicationShutdown——
 * 调度器 abort 在途任务、工具桥收敛挂起请求、webhook 中止、Prisma
 * $disconnect）有两个入口：SIGTERM / SIGINT 走统一收口（先结算 SessionEnd
 * 再 app.close()——HK 批 3 R82 / R95），其余 ShutdownSignal 走 Nest 自带
 * 关停钩子（nestedShutdownSignals，保持按信号退出的语义）。无 hooks 时
 * SIGTERM（docker stop）直接杀进程这些全不跑，在途 run 滞留 running 只能靠
 * 下次启动 recoverInterruptedRuns 兜底。relay 分支经 beforeAppClose 注入停
 * relay 前置步骤；收口流程在 commons/web/shutdown.ts（旧版 gracefulShutdown
 * 闭包从未被调用，属死代码；relay 分支原独立信号注册已合并至此）。
 * app.close() 带 3 秒兜底时限——SSE 客户端在线时 fastify 的 close 等不完活跃
 * 连接，到时强收（裁定 R115）。
 */
let beforeAppClose: (() => void) | null = null;

/** HK 批 3（R82）：停机先结算 SessionEnd(app_quit)——须在 app.close() 之前：
 *  PrismaService.onModuleDestroy 断库，而评估要读审阅表与消息；不挂 Nest 销毁
 *  钩子（其调用序取决于模块注册序）。未装配 HookService 或结算异常都不拦退出 */
async function settleSessionEnd(app: NestFastifyApplication): Promise<void> {
  try {
    await app.get(HookService, { strict: false }).endAllOnQuit();
  } catch (error) {
    console.error('[shutdown] SessionEnd 结算异常（继续关闭）:', error);
  }
}

function gracefullShutdown(app: NestFastifyApplication) {
  // HK 批 3（裁定 R95）：Nest 自带关停钩子只挂统一收口不接管的信号——
  // SIGTERM / SIGINT 上两套监听器若并存，Nest 的 cleanup 先派发，跑完销毁链
  // 即以同信号重发终止进程，下面的 SessionEnd 结算拿不到预算
  app.enableShutdownHooks(nestedShutdownSignals());
  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) {
      // 二次信号：优雅关闭耗住时的强退逃生门
      process.exit(1);
    }
    closing = true;
    console.log(`收到 ${signal} 信号，开始优雅关闭...`);
    return shutdownAndExit(app, beforeAppClose ?? undefined, () =>
      settleSessionEnd(app),
    );
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
  // Windows 下的关闭信号
  process.once('SIGBREAK', () => void shutdown('SIGBREAK'));
}
void bootstrap();
