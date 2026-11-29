import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication, Type, ValidationPipe } from '@nestjs/common';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ClsModule } from 'nestjs-cls';
import { Test } from '@nestjs/testing';
import { FastifyInstance } from 'fastify';
import * as http from 'node:http';
import { AuthModule } from 'src/commons/auth/auth.module';
import { StaticTokenGuard } from 'src/commons/auth/guard/token.guard';
import { MemberGuard } from 'src/commons/auth/guard/member.guard';
import { LogModule } from 'src/commons/log/log.module';
import { RequestLoggerInterceptor } from 'src/commons/web/interceptor/request-logger.interceptor';
import { ResponseInterceptor } from 'src/commons/web/interceptor/response.interceptor';
import { HttpExceptionFilter } from 'src/commons/web/filter/http-exception.filter';
import { TeamModule } from 'src/modules/team/team.module';
import { PrismaService } from 'src/commons/database/prisma.service';
import { type TestDb } from '../support/test-db';

/**
 * 一线团队鉴权（spec 2026-11-28）Task 2 测试装配：与 AppModule 同构的
 * 最小 e2e 链路——真实 JWT 守卫链（AuthModule.forRoot）+ StaticTokenGuard
 * + MemberGuard（R54 注册序：StaticTokenGuard 先、MemberGuard 后，app.module
 * 同序）+ RequestLogger/Response 拦截器 + 异常过滤器 + main.ts 同款
 * ValidationPipe；ClsModule/LogModule 与生产同源（RequestLoggerInterceptor
 * 依赖链），日志落 <dataRoot>/logs（cleanup 随临时根一并清除）。
 * PrismaService 用临时库实例覆盖（info.spec/test-app.ts 同款装配）。
 * TIANSHU_TOKEN 不在装配面处理——guard spec 缺省无 token（静态守卫 dev
 * 放行）、controller spec 按用例自行 set/delete（StaticTokenGuard 与 claim
 * 前置校验均逐请求读 env，装配后翻转安全）。
 */
export async function createTeamTestApp(
  db: TestDb,
  extraModules: Type<any>[] = [],
  // provider 覆盖（uitest-run.controller.spec：执行器替身——通道面不起真
  // 浏览器供给链；overrideProvider 同 token 替换整个 provider）
  overrideProviders: {
    token: Type<unknown> | string | symbol;
    useValue: unknown;
  }[] = [],
): Promise<{ app: INestApplication; server: http.Server; logDir: string }> {
  // 日志落临时数据根内（真实 RequestLoggerInterceptor 装配——C1 评审项的
  // 断言面：真实拦截器 + 真实轮转日志文件）
  const logDir = join(db.dataRoot, 'logs');
  mkdirSync(logDir, { recursive: true });
  const builder = Test.createTestingModule({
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
            // 日志落临时根：真实 winston 轮转传输器（脱敏断言读真文件）
            log: {
              level: 'info',
              format: 'YYYY-MM-DD HH:mm:ss,SSS',
              dir: logDir,
              maxFileSize: '50MB',
              maxFiles: 10,
              maxDays: 7,
              datePattern: 'YYYY-MM-DD',
            },
          }),
        ],
      }),
      // CLS 上下文（Logger traceId 依赖）——app.module 同款
      ClsModule.forRoot({
        middleware: { mount: true, generateId: true },
      }),
      LogModule,
      AuthModule.forRoot({ global: true }),
      TeamModule,
      ...extraModules,
    ],
    providers: [
      // R54 注册序：StaticTokenGuard 先（部署闸门），MemberGuard 后（团队面叠加）
      { provide: APP_GUARD, useClass: StaticTokenGuard },
      { provide: APP_GUARD, useClass: MemberGuard },
      // app.module 同序：RequestLogger 最外层（先注册先执行）
      { provide: APP_INTERCEPTOR, useClass: RequestLoggerInterceptor },
      { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
      { provide: APP_FILTER, useClass: HttpExceptionFilter },
    ],
  });

  // Prisma 覆盖 + provider 替换（overrideProvider——模块内 provider 亦可
  // 替换；根 providers 数组盖不住 import 模块内部 provider 定义）
  builder.overrideProvider(PrismaService).useValue(db.prisma);
  for (const override of overrideProviders) {
    builder.overrideProvider(override.token).useValue(override.useValue);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication(new FastifyAdapter());
  // 与 main.ts 同款全局管道：transform + 隐式类型转换（test-app.ts 同款）
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  await app.init();
  await (app.getHttpAdapter().getInstance() as FastifyInstance).ready();
  return { app, server: app.getHttpServer() as http.Server, logDir };
}
