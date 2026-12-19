/**
 * 无头 chat 核心模块：注册 ChatRunnerService（T7 send 端点消费）。
 * config.yml tianshu 段 → ChatRunnerDeps.config 工厂装配（dataRoot 经
 * TIANSHU_DATA_ROOT 环境变量可覆盖，与桌面端测试隔离约定同构）。
 * 安全门装配（2026-11-01 审查批 P0）：installCommandGate/installFileGate
 * 此前全仓无调用方——命令/文件黑名单（已自 mirror 逐字移植）运行时全部
 * fail-open；本模块 onModuleInit 以 config tianshu.security 段装配两门
 * （缺省 sandboxEnabled=true，内置敏感路径保护即生效），闭包实时读配置。
 * HTTP 节点守卫策略（逃生口 2026-11-04）同宿主装配：tianshu.graph 段
 * → installGraphHttpUrlPolicy（缺省严拦，见 graph-executor seam 注释）。
 */
import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ensureTokenCounting } from '@tianshu/core';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import type { TianshuConfig } from 'src/commons/config/tianshu-config.entity';
import { TianshuConfig as TianshuConfigEntity } from 'src/commons/config/tianshu-config.entity';
import { installGraphHttpUrlPolicy } from 'src/core/graph/graph-executor';
import {
  ChatRunnerService,
  CHAT_RUNNER_DEPS,
  resolveDataRoot,
  type ChatRunnerDeps,
} from './chat-runner.service';
import { SwaggerConfig } from 'src/commons/config/swagger-config.entity';
import {
  installCommandGate,
  makeCommandDecider,
} from 'src/core/security/command-gate';
import { installFileGate, makeFileDecider } from 'src/core/security/file-gate';
import {
  SESSION_TRANSCRIPT_OPTIONS,
  SessionTranscriptService,
  type SessionTranscriptOptions,
} from './session-transcript.service';

/** 两门装配器（OnModuleInit 宿主；导出装配函数供单测直调） */
export function installSecurityGates(configService: ConfigService): void {
  const tianshuOf = () =>
    configService.get<TianshuConfig>(
      'tianshu',
      TianshuConfigEntity.getDefault(),
    );
  installCommandGate(
    makeCommandDecider(() => {
      const security = tianshuOf().security ?? TianshuSecurityDefault;
      return {
        sandboxEnabled: security.sandboxEnabled,
        programBlacklist: security.programBlacklist,
        cmdAsk: security.cmdAsk,
        cmdAllow: security.cmdAllow,
      };
    }),
  );
  installFileGate(
    makeFileDecider(
      () => {
        const security = tianshuOf().security ?? TianshuSecurityDefault;
        return {
          sandboxEnabled: security.sandboxEnabled,
          fileBlocklist: security.fileBlocklist,
          fileAllowlist: security.fileAllowlist,
        };
      },
      // extraBuiltin：数据根自我保护（启动读一次；mirror 同款语义）
      [resolveDataRoot(tianshuOf().dataRoot)],
    ),
  );
}

const TianshuSecurityDefault = TianshuConfigEntity.getDefault().security!;

/**
 * 图编排 HTTP 节点守卫策略装配（逃生口 2026-11-04）：config.yml
 * tianshu.graph 段闭包实时读——缺省严拦（allowPrivateNetwork=false +
 * 空 allowlist），部署方显式登记才放行（协议/metadata/链路本地硬边界
 * 不随策略，见 core graph-http-guard 头注释）
 */
export function installGraphHttpGuardPolicy(
  configService: ConfigService,
): void {
  const graphDefault = TianshuConfigEntity.getDefault().graph!;
  installGraphHttpUrlPolicy(() => {
    const graph =
      configService.get<TianshuConfig>(
        'tianshu',
        TianshuConfigEntity.getDefault(),
      ).graph ?? graphDefault;
    return {
      allowPrivateNetwork: graph.allowPrivateNetwork,
      allowlist: graph.allowlist,
    };
  });
}

@Injectable()
class SecurityGateInstaller implements OnModuleInit {
  constructor(private readonly configService: ConfigService) {}
  onModuleInit(): void {
    installSecurityGates(this.configService);
    installGraphHttpGuardPolicy(this.configService);
    // B4 批 Task 2 init 三点之一（server chat-core module）：校准 token
    // 计数懒加载预热——fire-and-forget 不阻塞装配；编码就绪前计数面经
    // token-count 单出口回退 len/2 口径（幂等不抛）
    void ensureTokenCounting().catch((e) =>
      console.error('token counting init failed:', e),
    );
  }
}

@Module({
  imports: [PrismaModule],
  providers: [
    {
      provide: CHAT_RUNNER_DEPS,
      inject: [ConfigService, EventBusService],
      // 显式返回 ChatRunnerDeps：provide 为 symbol token，工厂返回面无
      // 上下文类型——不标注则 onContinuationChunk 回调参数隐式 any（unsafe
      // 命中源），标注后整面经契约类型传导 typed
      useFactory: (
        configService: ConfigService,
        bus: EventBusService,
      ): ChatRunnerDeps => ({
        config: () => {
          const tianshu = configService.get<TianshuConfig>(
            'tianshu',
            TianshuConfigEntity.getDefault(),
          );
          return {
            dataRoot: resolveDataRoot(tianshu.dataRoot),
            allowDangerousTools: tianshu.chat?.allowDangerousTools ?? false,
            // T6 复审 M3 / T7 审批裁定：删除保护与审批模式自 config 注入
            deleteProtection: tianshu.chat?.deleteProtection ?? true,
            accessMode: tianshu.chat?.accessMode ?? 'default',
            // manual 模式审批挂起上限（缺省 5 分钟，agent 装配处兜底同值）
            approvalTimeoutMs: tianshu.chat?.approvalTimeoutMs ?? 300_000,
          };
        },
        // A1 批 Task 5：恢复审批决议续跑的 chunk 出口——决议续跑的新流对
        // 在线控制端（SSE/relay）可见
        onContinuationChunk: (sessionId, chunk) =>
          bus.publish({
            type: 'message.chunk',
            payload: { sessionId, chunk },
          }),
      }),
    },
    {
      provide: SESSION_TRANSCRIPT_OPTIONS,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): SessionTranscriptOptions => ({
        dataRoot: resolveDataRoot(
          configService.get<TianshuConfig>(
            'tianshu',
            TianshuConfigEntity.getDefault(),
          ).dataRoot,
        ),
        appVersion: String(
          configService.get<SwaggerConfig>(
            'swagger',
            SwaggerConfig.getDefault(),
          ).version,
        ),
      }),
    },
    SessionTranscriptService,
    SecurityGateInstaller,
    ChatRunnerService,
  ],
  exports: [ChatRunnerService, SessionTranscriptService],
})
export class ChatCoreModule {}
