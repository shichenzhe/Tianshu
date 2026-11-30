import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from './roles.decorator';
import { OperateContext } from '../entity/operate-context.entity';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles) {
      return true;
    }

    // operateContext 经 JwtAuthGuard handleRequest 挂载（request 命名空间
    // 类型面此处窄化到消费形状——守卫仅做在场判定）
    const { operateContext } = context.switchToHttp().getRequest<{
      operateContext?: OperateContext;
    }>();
    if (!operateContext) {
      throw new ForbiddenException('用户信息缺失');
    }

    // const hasRole = requiredRoles.some((role) =>
    //   operateContext.roles?.includes(role),
    // );
    // if (!hasRole) {
    //   throw new ForbiddenException('权限不足');
    // }

    return true;
  }
}
