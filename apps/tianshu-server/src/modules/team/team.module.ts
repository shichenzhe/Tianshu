import { Module, OnModuleInit } from '@nestjs/common';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { PrismaService } from 'src/commons/database/prisma.service';
import { TeamMemberService } from './team-member.service';
import { TeamController } from './team.controller';
import { CentralCaseService } from './central-case.service';
import { CaseLibraryController } from './case-library.controller';
import { VaultService } from './vault.service';
import { VaultController } from './vault.controller';
import { getTeamMasterKey } from './vault-key';

/**
 * 团队成员域（一线团队鉴权 spec 2026-11-28 + 四期二线中心用例库
 * spec 2026-11-28 + 四期四线团队凭据 vault spec 2026-11-29）：
 * TeamMemberService 数据层与纯逻辑（T1）+ TeamController 通道
 * （claim-owner/join；成员管理面 info/members/invites 等通道 T3 扩展）；
 * CentralCaseService 中心用例库纯逻辑与 CaseLibraryController 通道全集
 * （四期二线 T1/T2——发布/拉取/团队 CRUD 乐观锁/版本回滚/软租约）；
 * VaultService 团队凭据 vault 纯逻辑与 VaultController 通道全集（四期
 * 四线 T1/T2——元数据五直通 + blob 二服务端点，desktop 仅编排直调
 * R77/R82）。exports 供 MemberGuard（app.module 全局注册消费
 * resolveByAk/touchLastSeen/logAction）与后续通道模块消费。
 */
@Module({
  imports: [PrismaModule],
  controllers: [TeamController, CaseLibraryController, VaultController],
  providers: [TeamMemberService, CentralCaseService, VaultService],
  exports: [TeamMemberService],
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
