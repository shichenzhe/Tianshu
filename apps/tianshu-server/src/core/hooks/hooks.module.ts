/**
 * 生命周期 hook 模块（HK 批 3 Task 3，裁定 R74）：HookService + 留痕落库。
 * 导入 TranscriptModule 取会话记录门面（hook 行留痕 / 载荷 transcript_path）；
 * EventBusModule 显式 import——生产 app.module 挂载为 @Global，单模块测试
 * app 不经 app.module（WorkspaceModule 同款先例）。ChatCoreModule 与
 * TeamModule（审阅端点）各导入一次本模块，HookService 全进程单例。
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { TranscriptModule, dataRootOf } from '../transcript.module';
import { HookAuditRecorder } from './hook-audit.recorder';
import { HOOKS_DATA_ROOT, HOOKS_DEPS, HookService } from './hook.service';

@Module({
  imports: [PrismaModule, EventBusModule, TranscriptModule],
  providers: [
    {
      provide: HOOKS_DATA_ROOT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): string =>
        dataRootOf(configService),
    },
    HookAuditRecorder,
    {
      // 依赖覆盖项：生产为 null（全量生产依赖）。Nest 的 override 只替换已注册的
      // provider——令牌须在图内，测试的 overrideProvider(HOOKS_DEPS) 才生效
      provide: HOOKS_DEPS,
      useValue: null,
    },
    HookService,
  ],
  exports: [HookService],
})
export class HooksModule {}
