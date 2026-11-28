import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { TeamMemberService } from './team-member.service';
import { TeamController } from './team.controller';
import { CentralCaseService } from './central-case.service';
import { CaseLibraryController } from './case-library.controller';

/**
 * 团队成员域（一线团队鉴权 spec 2026-11-28 + 四期二线中心用例库
 * spec 2026-11-28）：TeamMemberService 数据层与纯逻辑（T1）+
 * TeamController 通道（claim-owner/join；成员管理面 info/members/invites
 * 等通道 T3 扩展）；CentralCaseService 中心用例库纯逻辑与
 * CaseLibraryController 通道全集（四期二线 T1/T2——发布/拉取/团队 CRUD
 * 乐观锁/版本回滚/软租约）。exports 供 MemberGuard（app.module 全局注册
 * 消费 resolveByAk/touchLastSeen/logAction）与后续通道模块消费。
 */
@Module({
  imports: [PrismaModule],
  controllers: [TeamController, CaseLibraryController],
  providers: [TeamMemberService, CentralCaseService],
  exports: [TeamMemberService],
})
export class TeamModule {}
