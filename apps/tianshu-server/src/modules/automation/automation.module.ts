/**
 * 自动化模块（GA-T6 装配，T5 待收口面 2）：
 * - AutomationScheduler：deps 事件钩子接 EventBus（automation.changed）；
 *   config 未注入走 ConfigService tianshu 段 > 实体缺省三级回退；
 *   onApplicationBootstrap 即自动启 tick（随模块生命周期）
 * - AutomationRepository：runNow 收尾事件 + 无人值守 safety 值面
 *   （config tianshu.chat 段，与 scheduler 同源）经 deps 注入
 * - import GraphModule：GA-T4 executor 运行时先于此模块的消费面
 *   （runner 经 graphExecutorRuntime() 取库）就位——模块依赖序保证
 * - publishAutomationEvent（链式事件总线）已接线（EB 批 2026-10-27）：
 *   createAutomationEventBus 单实例注入 scheduler/repo 两 deps——
 *   appStarted（scheduler.start）+ launch/runNow 收官三发布点生效
 * - disabledTools 未注入（SP6 裁定 2 缺省不滤；安全配置面后续按需）
 * - uitest 批运行时（四期三线 T3，spec 2026-11-29）：import TeamModule，
 *   工厂装配 installUitestBatchRuntime（loadCase=中心用例/replay=执行器
 *   runOnce/audit=成员审计）——scheduler uitest 分支（executeUitestTask）
 *   消费
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { join } from 'node:path';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import type { AutomationChangedPayload } from '@tianshu/protocol';
import { resolveDataRoot } from 'src/core/chat-runner.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import {
  TianshuConfig as TianshuConfigEntity,
  type TianshuConfig,
} from 'src/commons/config/tianshu-config.entity';
import { GraphModule } from 'src/modules/graph/graph.module';
import { SessionModule } from 'src/modules/session/session.module';
import { TeamModule } from 'src/modules/team/team.module';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { CentralCaseService } from 'src/modules/team/central-case.service';
import { UitestExecutorService } from 'src/modules/team/uitest-executor.service';
import {
  installUitestBatchRuntime,
  type UitestBatchRuntime,
} from './uitest-batch';
import { AutomationScheduler } from './automation-scheduler';
import {
  AutomationRepository,
  AUTOMATION_REPO_DEPS,
} from './automation.repository';
import { AUTOMATION_SCHEDULER_DEPS } from './automation-scheduler';
import { AutomationService } from './automation.service';
import { AutomationController } from './automation.controller';
import { RunSessionService } from './run-session.service';
import {
  AUTOMATION_EVENT_BUS,
  createAutomationEventBus,
  type AutomationEventBus,
} from './automation-event-bus';

/** 无人值守安全装配（config tianshu.chat 段，spec §6；scheduler/repo
 * deps 与事件总线同源同款——三触发路径安全口径一致） */
function automationSafety(configService: ConfigService) {
  const tianshu = configService.get<TianshuConfig>(
    'tianshu',
    TianshuConfigEntity.getDefault(),
  );
  return {
    allowDangerousTools: tianshu.chat?.allowDangerousTools ?? false,
    deleteProtection: tianshu.chat?.deleteProtection ?? true,
    trashRoot: join(resolveDataRoot(tianshu.dataRoot), 'trash'),
  };
}

/** uitest 批运行时安装 provider token（无消费面——Nest 启动期实例化工厂
 * 即安装，GRAPH_EXECUTOR_RUNTIME 同款先例） */
export const UITEST_BATCH_RUNTIME = Symbol('UITEST_BATCH_RUNTIME');

@Module({
  // TeamModule（四期三线 T3）：CentralCaseService/UitestExecutorService
  // 批运行时装配面（scheduler uitest 分支经 uitestBatchRuntime 消费）
  imports: [PrismaModule, GraphModule, SessionModule, TeamModule],
  controllers: [AutomationController],
  providers: [
    {
      // uitest 批运行时安装（GA-T4 graphExecutorRuntime 工厂安装同款——
      // Nest 启动期实例化即安装；token 无消费面）：loadCase=中心用例 404
      // 归 null（批 case_missing 判定面）、replay=执行器 runOnce schedule
      // 语义挂 automationRunId（R97/spec §4）、audit=成员审计落行
      provide: UITEST_BATCH_RUNTIME,
      inject: [CentralCaseService, UitestExecutorService, TeamMemberService],
      useFactory: (
        centralCases: CentralCaseService,
        executor: UitestExecutorService,
        teamMembers: TeamMemberService,
      ): boolean => {
        const runtime: UitestBatchRuntime = {
          loadCase: async (centralCaseId) => {
            try {
              const kase = await centralCases.getCase(centralCaseId);
              return { id: kase.id, name: kase.name };
            } catch (e) {
              if (
                e instanceof BusinessException &&
                e.getCode() === (ErrorCodeEnum.NOT_FOUND as string)
              ) {
                return null;
              }
              throw e;
            }
          },
          replay: (memberId, centralCaseId, opts) =>
            executor.runOnce({
              centralCaseId,
              triggeredByMemberId: memberId,
              triggerType: 'schedule',
              ...(opts.automationRunId !== undefined
                ? { automationRunId: opts.automationRunId }
                : {}),
              // EN2 调度触发面变量覆盖层（工程版批 1）——条件展开缺席不带键
              ...(opts.varsOverride !== undefined
                ? { varsOverride: opts.varsOverride }
                : {}),
            }),
          audit: (memberId, action, detail) =>
            teamMembers.logAction(memberId, action, detail),
        };
        installUitestBatchRuntime(runtime);
        return true;
      },
    },
    {
      // 链式事件总线单实例（EB 批）：appStarted（scheduler.start）+
      // launch/runNow 收官三发布点同源；automation.changed 广播自补
      provide: AUTOMATION_EVENT_BUS,
      inject: [EventBusService, PrismaService, ConfigService],
      useFactory: (
        bus: EventBusService,
        prisma: PrismaService,
        configService: ConfigService,
      ) =>
        createAutomationEventBus({
          prisma,
          publishAutomationChanged: (payload: AutomationChangedPayload) =>
            bus.publish({ type: 'automation.changed', payload }),
          safety: () => automationSafety(configService),
        }),
    },
    {
      provide: AUTOMATION_SCHEDULER_DEPS,
      inject: [EventBusService, AUTOMATION_EVENT_BUS],
      useFactory: (
        bus: EventBusService,
        publishAutomationEvent: AutomationEventBus,
      ) => ({
        // 任务级刷新信号（GA-T6 协议收口；scheduler 调度/执行路径只带 taskId）
        publishAutomationChanged: (payload: AutomationChangedPayload) =>
          bus.publish({ type: 'automation.changed', payload }),
        // 链式事件发布（改造点 7）：EB 批接真身（此前缺省 no-op）
        publishAutomationEvent,
      }),
    },
    {
      provide: AUTOMATION_REPO_DEPS,
      inject: [EventBusService, ConfigService, AUTOMATION_EVENT_BUS],
      useFactory: (
        bus: EventBusService,
        configService: ConfigService,
        publishAutomationEvent: AutomationEventBus,
      ) => ({
        publishAutomationChanged: (payload: AutomationChangedPayload) =>
          bus.publish({ type: 'automation.changed', payload }),
        // runNow 无人值守安全值面（spec §6 联动 config tianshu.chat 段，
        // scheduler.safety() 同源同款）
        safety: () => automationSafety(configService),
        // runNow 收官链式事件（repository:342 缝，此前缺省 no-op）
        publishAutomationEvent,
      }),
    },
    AutomationRepository,
    AutomationScheduler,
    AutomationService,
    RunSessionService,
  ],
})
export class AutomationModule {}
