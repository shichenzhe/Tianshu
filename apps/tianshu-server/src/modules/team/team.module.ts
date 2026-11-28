import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { TeamMemberService } from './team-member.service';
import { TeamController } from './team.controller';

/**
 * 团队成员域（一线团队鉴权 spec 2026-11-28）：TeamMemberService 数据层
 * 与纯逻辑（T1）+ TeamController 通道（T2 claim-owner/join；成员管理面
 * info/members/invites 等通道 T3 扩展）。exports 供 MemberGuard（app.module
 * 全局注册消费 resolveByAk/touchLastSeen/logAction）与后续通道模块消费。
 */
@Module({
  imports: [PrismaModule],
  controllers: [TeamController],
  providers: [TeamMemberService],
  exports: [TeamMemberService],
})
export class TeamModule {}
