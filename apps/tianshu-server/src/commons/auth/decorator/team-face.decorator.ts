import { SetMetadata } from '@nestjs/common';

export const TEAM_FACE_KEY = 'teamFace';

/**
 * 团队面标记（一线团队鉴权 spec 2026-11-28，R46/R54）：MemberGuard 据此
 * 判定路由是否强制成员身份——无标记路由零回归放行（成员 AK 不放大权限面，
 * 无 AK 连接照旧工作）。无参=任意成员可入；TeamFace('owner')=owner 专属
 * （非 owner 403）。与 @Public() 组合使用：@Public 豁免 JWT 守卫（团队面
 * 凭成员 AK，不用 JWT），StaticTokenGuard 照旧生效（部署闸门不豁免）。
 */
export const TeamFace = (requiredRole?: 'owner') =>
  SetMetadata(TEAM_FACE_KEY, requiredRole ?? true);
