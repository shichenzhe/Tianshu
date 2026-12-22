/**
 * 会话记录门面模块（HK 批 3 Task 3，裁定 R74）：SessionTranscriptService 原在
 * ChatCoreModule 内装配；HooksModule 需要同一实例（hook 行留痕 / 载荷
 * transcript_path），而 Nest 的 provider 只能在自身模块上下文解析——抽出独立
 * 模块供两者导入。Nest 按模块类缓存实例：HooksModule 与 ChatCoreModule 导入
 * 的是同一个 TranscriptModule，SessionTranscriptService 全进程单例。
 * dataRoot 经 TIANSHU_DATA_ROOT 环境变量可覆盖（与桌面端测试隔离约定同构）。
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { resolveDataRoot } from 'src/commons/util/path.util';
import { SwaggerConfig } from 'src/commons/config/swagger-config.entity';
import type { TianshuConfig } from 'src/commons/config/tianshu-config.entity';
import {
  TianshuConfig as TianshuConfigEntity,
  TianshuTranscriptConfig,
} from 'src/commons/config/tianshu-config.entity';
import {
  SESSION_TRANSCRIPT_OPTIONS,
  SessionTranscriptService,
  type SessionTranscriptOptions,
} from './session-transcript.service';

/** config 口径的数据根（HooksModule 的工厂在用；本模块工厂走 transcriptOptionsOf） */
export function dataRootOf(configService: ConfigService): string {
  const tianshu = configService.get<TianshuConfig>(
    'tianshu',
    TianshuConfigEntity.getDefault(),
  );
  return resolveDataRoot(tianshu.dataRoot);
}

/** 装配选项（导出供单测直驱）：config.yml 的 tianshu 段未写 transcript 时
 *  retention 回落缺省（RM9）；数据根与 HooksModule 的 dataRootOf 同一解析 */
export function transcriptOptionsOf(
  get: <T>(key: string, defaultValue: T) => T,
): SessionTranscriptOptions {
  const tianshu = get<TianshuConfig>(
    'tianshu',
    TianshuConfigEntity.getDefault(),
  );
  return {
    dataRoot: resolveDataRoot(tianshu.dataRoot),
    appVersion: String(
      get<SwaggerConfig>('swagger', SwaggerConfig.getDefault()).version,
    ),
    retention: tianshu.transcript ?? TianshuTranscriptConfig.getDefault(),
  };
}

@Module({
  imports: [PrismaModule],
  providers: [
    {
      provide: SESSION_TRANSCRIPT_OPTIONS,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): SessionTranscriptOptions =>
        transcriptOptionsOf(<T>(key: string, defaultValue: T): T =>
          configService.get<T>(key, defaultValue),
        ),
    },
    SessionTranscriptService,
  ],
  exports: [SessionTranscriptService],
})
export class TranscriptModule {}
