import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { MemberContext } from '../guard/member.guard';

/**
 * 团队成员身份参数装饰器（R57 下游契约消费口）：取 MemberGuard 挂载的
 * `request.memberContext`——仅 @TeamFace 标记路由上保证在场（守卫已过
 * 鉴权）；非团队面路由恒 undefined。战线 2（中心用例库）只消费本装饰器
 * 与 MemberContext 类型，不再自定义契约。
 *
 * 用法：`team(@MemberAuth() member?: MemberContext)`
 */
export const MemberAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): MemberContext | undefined => {
    const request = ctx.switchToHttp().getRequest<{
      memberContext?: MemberContext;
    }>();
    return request.memberContext;
  },
);
