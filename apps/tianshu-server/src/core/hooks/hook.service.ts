/**
 * 生命周期 hook 门面——无头服务端适配层（HK 批 3 Task 3，spec 2026-12-19 §5.11；
 * 裁定 R74）：门面本体是 @tianshu/core/hooks 的宿主无关类 HookHost，本类只做
 * 依赖注入。审阅 = 团队面 owner 专属端点（modules/team/hooks.controller），批准 /
 * 拒绝之外没有任何写入面。
 * 停机结算（R82）不在本类挂 Nest 销毁钩子：PrismaService 在 onModuleDestroy
 * 断库，而 Nest 按模块注册逆序调用；结算由 main.ts 的信号收口在 app.close()
 * 之前显式进行（shutdownAndExit 第三参 → endAllOnQuit）。
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { HookHost, type HookHostDeps } from '@tianshu/core/dist/hooks';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
// Nest 注入参数——须用值 import：`import type` 会让 design:paramtypes 落成全局
// Function（图里找不到的 provider），@Optional() 下静默注入 undefined（会话记录
// 门面接不上，hook 行不落盘且 transcript_path 恒空）
import { SessionTranscriptService } from '../session-transcript.service';
import { HookAuditRecorder } from './hook-audit.recorder';
import { serverHookDeps } from './hook-deps';

/** hook 数据根（Nest 工厂经 resolveDataRoot 解析的绝对路径） */
export const HOOKS_DATA_ROOT = Symbol('HOOKS_DATA_ROOT');
/** 依赖覆盖项（Partial<HookHostDeps>）——测试经 overrideProvider 注入假执行器 /
 *  假 loader；生产为 null（全量生产依赖） */
export const HOOKS_DEPS = Symbol('HOOKS_DEPS');

// 字符串字面量而非 HookService.name：本行在类声明之前，取类名会落 TDZ
const logger = new Logger('HookService');

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class HookService extends HookHost {
  /** 会话记录门面（Nest 图内恒在：HooksModule 导入 TranscriptModule；直构可缺省）。
   *  可选属性而非 `T | undefined` 必选——裸 HookHost（core 宿主无关本体）方可
   *  结构性赋给 HookService 参数（测试直驱 deletion 面即此形态），读取面类型不变 */
  readonly transcripts?: SessionTranscriptService | undefined;

  constructor(
    prisma: PrismaService,
    @Inject(HOOKS_DATA_ROOT) dataRoot: string,
    @Optional() transcripts?: SessionTranscriptService,
    @Optional() bus?: EventBusService,
    @Optional() audit?: HookAuditRecorder,
    @Optional()
    @Inject(HOOKS_DEPS)
    overrides?: Partial<HookHostDeps> | null,
  ) {
    super(
      serverHookDeps({
        prisma,
        dataRoot,
        transcripts,
        bus,
        audit: (event) => {
          void audit?.record(event);
        },
        warn: (message, error) =>
          logger.warn(error ? `${message}: ${messageOf(error)}` : message),
        overrides,
      }),
    );
    this.transcripts = transcripts;
  }
}
