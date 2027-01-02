import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { PROTOCOL_VERSION } from '@tianshu/protocol';
import { PrismaService } from 'src/commons/database/prisma.service';
import { peekTeamKeyStatus } from 'src/modules/team/vault-key';
import { reportedCapabilities } from './reported-capabilities';
import { version } from '../../../package.json';

/**
 * 进程级实例标识：模块加载时生成一次，
 * /info 端点与 main.ts 的 stdout 握手行共用（同一进程同值）
 */
export const instanceId = randomUUID();

/**
 * 服务信息控制器：天枢桌面端发现与 capability 协商入口。
 * `@Public` 豁免 JWT 守卫；静态 token 守卫（TIANSHU_TOKEN）仍对本路由生效。
 * 身份面：TIANSHU_TOKEN 实例级非用户级；数据固定伴生用户（COMPANION_
 * USER_ID=1）——但伴生语义无对应 user 表行（User.id 为 uuid，多用户
 * JWT 映射推迟裁定），username 恒 null（控制端按未知显示，映射落地
 * 后此处改为真实查询）。
 */
@ApiTags('服务信息')
@Public()
@Controller()
export class InfoController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('/info')
  @ApiOperation({
    summary: '服务信息与 capability 协商',
    description:
      '返回服务名、版本、实例标识、能力列表、协议版本、团队密钥降级态与伴生用户名（starter 统一包装）',
  })
  async getInfo() {
    // AR-T4：密钥降级态透出（探测失败省略字段——老被控端未上报口径）
    const teamVaultKey = await peekTeamKeyStatus(this.prisma);
    return {
      name: 'tianshu-server',
      version,
      instanceId,
      // FG 批（混版本能力门控，台账 P2-9）：静态清单 + 运行时 core 自报项
      capabilities: reportedCapabilities(),
      // 批3B：协议版本协商——控制端低于基线给「建议升级」（缺省=老端不告警）
      protocolVersion: PROTOCOL_VERSION,
      ...(teamVaultKey ? { teamVaultKey } : {}),
      username: null,
    };
  }
}
