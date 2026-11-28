import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { TeamMemberService } from './team-member.service';

/**
 * 团队成员域（一线团队鉴权 spec 2026-11-28）：Task 1 交付数据层与
 * TeamMemberService 纯逻辑；server:* 遥控通道与 MemberGuard 装配在后续
 * 任务接线本模块（exports 供通道模块消费）。
 */
@Module({
  imports: [PrismaModule],
  providers: [TeamMemberService],
  exports: [TeamMemberService],
})
export class TeamModule {}
