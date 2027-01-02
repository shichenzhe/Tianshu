import { Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { tianshuDataRoot } from 'src/commons/config/tianshu-data-root';
import { resolveDataRoot } from 'src/commons/util/path.util';
import { TeamMemberService } from './team-member.service';
import { TeamController } from './team.controller';
import { CentralCaseService } from './central-case.service';
import { CaseLibraryController } from './case-library.controller';
import { GraphLibraryService } from './graph-library.service';
import { GraphLibraryController } from './graph-library.controller';
import { TeamFollowService } from './team-follow.service';
import { FollowController } from './follow.controller';
import { VaultService } from './vault.service';
import { VaultController } from './vault.controller';
import { getTeamMasterKey } from './vault-key';
import { UitestRunRepository } from './uitest-run.repository';
import { UitestExecutorService } from './uitest-executor.service';
import { UitestRunController } from './uitest-run.controller';
import { HooksModule } from 'src/core/hooks/hooks.module';
import { HooksController } from './hooks.controller';
import { GraphLibraryPullService } from './graph-library-pull.service';
import { GraphModule } from 'src/modules/graph/graph.module';

/**
 * 团队成员域（一线团队鉴权 spec 2026-11-28 + 四期二线中心用例库
 * spec 2026-11-28 + 四期四线团队凭据 vault spec 2026-11-29 + 四期三线
 * server 执行 spec 2026-11-29 + 四期五线通知关注 spec 2026-11-30）：
 * TeamMemberService 数据层与纯逻辑（T1）+ TeamController 通道
 * （claim-owner/join；成员管理面 info/members/invites 等通道 T3 扩展）；
 * CentralCaseService 中心用例库纯逻辑与 CaseLibraryController 通道全集
 * （四期二线 T1/T2——发布/拉取/团队 CRUD 乐观锁/版本回滚/软租约）；
 * VaultService 团队凭据 vault 纯逻辑与 VaultController 通道全集（四期
 * 四线 T1/T2——元数据五直通 + blob 二服务端点，desktop 仅编排直调
 * R77/R82）；UitestRunRepository run 台账（含 automationRun.taskId 反查
 * ——五线通知受众 scheduleTaskId 面）+ UitestExecutorService 执行器
 * （四期三线 T1/T2——FIFO 单浏览器重放 + 五线终态通知两挂点发布
 * uitestRun.finished，dataRoot 经 config 派生工厂装配）与
 * UitestRunController 九通道（四期三线 T3——调度五段/运行四段）；
 * TeamFollowService 关注订阅与受众计算 + FollowController follow 两通道
 * （四期五线 T1/T2——followToggle 幂等切换+审计/followList 本人行读面，
 * R106）。imports EventBusModule（@Global 仍需树内注册——裸 TeamModule
 * 测试装配 team-test-app 不经 AppModule，执行器工厂注入 EventBusService
 * 依赖本 import 就位）。exports 供 MemberGuard（app.module 全局注册消费
 * resolveByAk/touchLastSeen/logAction）与 automation 模块消费
 * （CentralCaseService/UitestExecutorService——uitest 批运行时装配）。
 * HK 批 3（2026-12-20）增 HooksController——hooks/* 审阅四段（全 owner 专属，
 * 审计 hookApprove / hookReject 进活动流，裁定 R76 / R77）；import HooksModule
 * 取 HookService（core 门面的无头端装配）。
 * 工作流团队共享批（spec 2026-12-28）增 GraphLibraryService 中心工作流库
 * 纯逻辑与 GraphLibraryController 通道全集（graph-library/* 九段——2026-12-30
 * 移动端接入批加 pull；级联发布整批一个事务 / 乐观锁同步 / 创建者或 owner
 * 删除 / 被引用拒删 / 版本链与回滚；发布必经桌面主进程编排口，无 publish
 * 直通）。2026-12-30 移动端接入批增 GraphLibraryPullService 无头端拉取编排
 * （graph-library/pull——闭包 DFS 读自家 CentralGraph 表、坏边体检、镜像预检
 * 与落地、重绑扫描，纯函数单份 @tianshu/core/dist/graph-team-library），
 * imports GraphModule 取 GraphRepository（WebhookModule 只依赖 PrismaModule，
 * 无环）。
 */
@Module({
  imports: [PrismaModule, EventBusModule, HooksModule, GraphModule],
  controllers: [
    TeamController,
    CaseLibraryController,
    GraphLibraryController,
    VaultController,
    UitestRunController,
    FollowController,
    HooksController,
  ],
  providers: [
    TeamMemberService,
    CentralCaseService,
    GraphLibraryService,
    GraphLibraryPullService,
    TeamFollowService,
    VaultService,
    UitestRunRepository,
    {
      // 执行器工厂（dataRoot 非注入类型——config 派生，graph.module 同款）；
      // deps 缺省（真实供给链 + playwright launch——测试经 overrideProvider
      // 替换整 provider 或注入 deps 假浏览器）。ConfigService 可选注入
      // （原为四线 vault OnModuleInit 预热 spec 的裸 TeamModule 装配而设——
      // 缺席时 dataRoot 走 env > ~/.tianshu-server 缺省链，chat-runner 同源；
      // HK 批 3 起 TeamModule 导入 HooksModule，该 spec 改带 ConfigModule，
      // 本处回落保留不扩散，裁定 R108）；
      // EventBusService 经本模块 imports EventBusModule 就位（五线通知
      // 发布面）
      provide: UitestExecutorService,
      inject: [
        UitestRunRepository,
        CentralCaseService,
        VaultService,
        TeamFollowService,
        EventBusService,
        { token: ConfigService, optional: true },
      ],
      useFactory: (
        repo: UitestRunRepository,
        centralCases: CentralCaseService,
        vault: VaultService,
        follows: TeamFollowService,
        bus: EventBusService,
        configService?: ConfigService,
      ) =>
        new UitestExecutorService(
          repo,
          centralCases,
          vault,
          follows,
          bus,
          configService
            ? tianshuDataRoot(configService)
            : resolveDataRoot('~/.tianshu-server'),
        ),
    },
  ],
  exports: [TeamMemberService, CentralCaseService, UitestExecutorService],
})
export class TeamModule implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 团队主密钥启动预热（R74「env 坏格式→启动 throw」——T1 评审 F1 兑现
   * 点）：getTeamMasterKey 的 env 坏格式/option 行损坏原为惰性 throw（首
   * 个 vault 操作才暴露，配置错可被掩盖数日）；装配期显式预热使配置错在
   * 启动期即拒，顺带把 degraded warn（未配 env 自动生成落库）提前到启动
   * 期。密钥运行时缓存单源在 vault-key，预热即缓存——后续 upload/get 零
   * 重复解析。
   */
  async onModuleInit(): Promise<void> {
    await getTeamMasterKey(this.prisma);
  }
}
