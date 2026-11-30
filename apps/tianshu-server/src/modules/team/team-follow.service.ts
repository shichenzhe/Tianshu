import { Injectable } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/commons/database/prisma.service';

/** 关注目标粒度：case=中心用例（targetId=centralCaseId）；schedule=回归
 *  调度（targetId=automationTask.id 字符串化） */
export type FollowTargetType = 'case' | 'schedule';

/**
 * 关注行读面（listMine 出参）：白名单三字段（memberId 由入参定位不回传）。
 * class 形态承载 @ApiProperty 元数据供 Nest Swagger 反射形状（interface
 * 反射不出——openapi follow-list 出参曾退化为裸 object；字段与原 interface
 * 完全同型，service 仍回 plain object——零运行时语义变化）。
 */
export class FollowView {
  @ApiProperty({
    description: '关注目标粒度（case=中心用例 / schedule=回归调度）',
    enum: ['case', 'schedule'],
  })
  targetType: FollowTargetType;

  @ApiProperty({
    description: '目标 id（centralCaseId 或 automationTask.id 字符串化）',
  })
  targetId: string;

  @ApiProperty({ description: '关注时间', type: 'string', format: 'date-time' })
  createdAt: Date;
}

/** run 终态受众计算入参（executor finishRun 两挂点消费——Task 2 publish 面
 *  经 computeAudience 算好 audienceMemberIds 随载荷下发，R103） */
export interface AudienceInput {
  centralCaseId: string;
  triggerType: 'manual' | 'schedule';
  triggeredByMemberId: string; // 可为空串（legacy 调度任务 createdByMemberId 空）
  scheduleTaskId?: number | null;
  scheduleCreatedByMemberId?: string | null; // 当前生产路径不传（schedule 路径触发者即创建者——三线 enqueue 恒传 createdByMemberId，executor 反查即可达）；预留消费，空值兼容照 legacy 处理
  status: 'passed' | 'failed' | 'error';
}

/**
 * 关注制通知订阅域服务（四期五线通知分发与关注 spec 2026-11-30）：TeamFollow
 * 订阅行 CRUD 与 run 终态受众计算。toggle 幂等切换（R106：无则建/有则删；
 * targetId 存在性不校验——关注行独立于目标行存在，目标删除后关注行留存，
 * 受众查询按具体 targetId 定位不命中幽灵目标）；唯一 (memberId, targetType,
 * targetId) DB 层唯一索引（R104，无软删语义）。computeAudience 纯查询+规则
 * （R101/R102）：触发者 ∪ 调度创建者(if schedule) ∪ 双粒度关注者——跳过
 * legacy 空 id、Set 去重；passed 仅 manual 触发者保留、failed/error 全集
 * 保留；筛后空 → []。R103 server 侧算好随载荷下发（桌面无 AK→memberId 反
 * 解面）。成员吊销（硬删）/目标删除不级联关注行（无外键
 * relationMode=prisma，TeamMember 域同构）——吊销者遗留关注行产出的幽灵
 * memberId 在桌面 self-match 下自然不命中在线成员，最小面不滤（YAGNI）。
 */
@Injectable()
export class TeamFollowService {
  constructor(private readonly prisma: PrismaService) {}

  /** 关注切换（R106 幂等）：无则建（following:true）／有则删（取消关注
   *  following:false）。无行判定走 deleteMany 计数（无 TOCTOU 删面）；建行
   *  撞唯一索引（同成员同目标并发双击——同 memberAk 双桌面共享关注集语义
   *  下可达）败者重查转已有→删行取消关注：两次并发 toggle 可线性化为两次
   *  串行（建→删），净效果与响应序（true→false）一致——「幂等取消/再点
   *  取消」（R106）语义线；删行走 deleteMany 按三元组（重查与删行间隙胜者
   *  行被三方竞态撤走时不炸 P2025，照旧幂等收 false）。重查落空（胜者行
   *  已被反向 toggle 撤走）回抛原错——竞态不可归因面从窄。 */
  async toggle(
    memberId: string,
    targetType: FollowTargetType,
    targetId: string,
  ): Promise<{ following: boolean }> {
    const deleted = await this.prisma.teamFollow.deleteMany({
      where: { memberId, targetType, targetId },
    });
    if (deleted.count > 0) {
      return { following: false }; // 有则删——取消关注
    }
    try {
      await this.prisma.teamFollow.create({
        data: { memberId, targetType, targetId },
      });
      return { following: true }; // 无则建——落关注
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // 并发败者：重查转已有——按「再点取消」语义删并发胜者行
        const winner = await this.prisma.teamFollow.findUnique({
          where: {
            memberId_targetType_targetId: { memberId, targetType, targetId },
          },
        });
        if (winner) {
          await this.prisma.teamFollow.deleteMany({
            where: { memberId, targetType, targetId },
          });
          return { following: false };
        }
      }
      throw error;
    }
  }

  /** 本人关注行列表：白名单三字段，createdAt 升序（关注先后稳定序）。 */
  async listMine(memberId: string): Promise<FollowView[]> {
    const rows = await this.prisma.teamFollow.findMany({
      where: { memberId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      targetType: row.targetType as FollowTargetType,
      targetId: row.targetId,
      createdAt: row.createdAt,
    }));
  }

  /** run 终态受众计算（R101 并集 + R102 打扰规则筛）：四源并集 Set 去重
   *  （跳过 legacy 空 id）——触发者（非空即并，manual/schedule 同面；
   *  schedule 时触发者即创建者 R110，Set 同并）、调度创建者(if schedule)、
   *  case 关注者 ∪ schedule 关注者（单查询 OR 双粒度——防 N+1）；R102 筛：
   *  passed 仅 manual 触发者保留（关注者/调度创建者 passed 静默），failed/
   *  error 全集保留；筛后空 → []（Task 2 不发布判定输入）。 */
  async computeAudience(input: AudienceInput): Promise<string[]> {
    // R102 打扰规则筛（passed 面）：先算后筛的短路等价——passed 仅
    // manual 触发者保留，直接短路省关注者查询
    if (input.status === 'passed') {
      const solo =
        input.triggerType === 'manual' ? input.triggeredByMemberId : '';
      return solo ? [solo] : [];
    }
    // failed/error 全集：触发者（跳过空串 legacy）∪ 创建者(if schedule)
    const candidates = new Set<string>();
    if (input.triggeredByMemberId) {
      candidates.add(input.triggeredByMemberId);
    }
    if (input.triggerType === 'schedule' && input.scheduleCreatedByMemberId) {
      candidates.add(input.scheduleCreatedByMemberId);
    }
    // 关注者：单查询双粒度 OR（targetType+targetId 各自精确定位——防 N+1）
    const followBranches: Array<{
      targetType: string;
      targetId: string;
    }> = [{ targetType: 'case', targetId: input.centralCaseId }];
    if (input.triggerType === 'schedule' && input.scheduleTaskId != null) {
      followBranches.push({
        targetType: 'schedule',
        targetId: String(input.scheduleTaskId),
      });
    }
    const followerRows = await this.prisma.teamFollow.findMany({
      where: { OR: followBranches },
      select: { memberId: true },
    });
    for (const row of followerRows) {
      candidates.add(row.memberId);
    }
    return [...candidates];
  }
}
