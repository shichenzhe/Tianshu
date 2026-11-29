/**
 * 成员 displayName 显示面单源（T1 评审 F3 收编——二线 central-case 与
 * 四线 vault 原各持一份私有 displayNameMap + REMOVED_MEMBER_NAME，触
 * 「重复 2 次即抽取」线）：批量取回防 N+1 与硬删兜底文案两处同构合并。
 */
import type { PrismaService } from '../../commons/database/prisma.service';

/** displayName 兜底：成员硬删（R55）后用例行仍存 memberId——名字无从取回
 *  时的显示面（审计链 detail 里另有旧名可溯，此处仅为列表不破相） */
export const REMOVED_MEMBER_NAME = '（已移除成员）';

/** displayName 批量取回（一次 where id in 防 N+1）；重复/空 memberId 收敛。
 *  prisma 参数取最小结构面（仅消费 teamMember 委托），调用方各自持有的
 *  PrismaService 实例即可。 */
export async function fetchDisplayNameMap(
  prisma: Pick<PrismaService, 'teamMember'>,
  memberIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(memberIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.teamMember.findMany({
    where: { id: { in: unique } },
    select: { id: true, displayName: true },
  });
  return new Map(rows.map((r) => [r.id, r.displayName]));
}
