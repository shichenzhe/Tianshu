import { FastifyRequest } from 'fastify';
import { consumeRateLimit } from 'src/commons/security/rate-limit';
import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthService } from '../../commons/auth/jwt-auth.service';
import { IJwtPayload } from '../../commons/auth/interface/auth.interface';
import { TokenRefreshDto } from './dto/token-refresh.dto';
import { TokenDto } from '../../commons/auth/token.dto';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { RolesGuard } from 'src/commons/auth/roles.guard';
import { JwtAuthGuard } from 'src/commons/auth/guard/jwt-auth.guard';
import { UserType } from '@prisma/client';
import { Roles } from 'src/commons/auth/roles.decorator';
import { UserChangePasswordDto } from './dto/user-change-password.dto';
import { OperateContext } from 'src/commons/entity/operate-context.entity';
import { AccessContext } from 'src/commons/auth/decorator/access-context.decorator';
import { UserService } from '../user/user.service';
import { LoginDto, LoginResponseDto } from './dto/login.dto';
import { UserDto } from '../user/dto/user.dto';
import { UserUpdateDto } from '../user/dto/user-update.dto';
import { UserEntity } from '../user/entity/user.entity';
import { UserProfileUpdateDto } from './dto/user-profile-update.dto';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly jwtAuthService: JwtAuthService,
    private readonly userService: UserService,
  ) {}
  /**
   * 用户登录
   */
  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: FastifyRequest,
  ): Promise<LoginResponseDto> {
    // 安全批 F2：按 IP 退避——15 分钟窗口 10 次尝试后 429（bcrypt cost10
    // 缓解在线爆破，弱口令仍可慢速爆破，限流收口）
    const ip = (req.ip ?? 'unknown').toString();
    const verdict = consumeRateLimit(`login:${ip}`, 10, 15 * 60_000);
    if (!verdict.allowed) {
      throw new HttpException('尝试过于频繁，请稍后再试', 429);
    }
    return this.userService.login(loginDto);
  }
  /**
   * 刷新访问令牌
   *
   * 幻影用户防护（2026-11-02）：端点 @Public，此前仅验签即原样续签
   * ——用户删除后 refresh 令牌可无限续命。发新凭证的标准对齐 login
   * （用户存在 + isActive），无效即 401；存量 accessToken 到期自然
   * 出局，续签断供。
   */
  @Post('refresh')
  @Public()
  async refreshToken(
    @Body() refreshTokenDto: TokenRefreshDto,
  ): Promise<TokenDto> {
    let payload: IJwtPayload;
    try {
      // 验证刷新令牌
      payload = this.jwtAuthService.verifyToken(refreshTokenDto.refreshToken);
    } catch {
      throw new UnauthorizedException('登录会话已过期：令牌无效或已过期');
    }

    // 回查用户存在且启用（发新凭证对齐 login 标准）
    const user = await this.userService.getById(payload.sub);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('登录会话已过期：用户不存在或已禁用');
    }

    // 生成新的访问令牌和刷新令牌
    return this.jwtAuthService.generateTokens(payload);
  }

  /**
   * 修改密码
   */
  @Post('changePassword')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserType.admin, UserType.user)
  async changePassword(
    @Body() changePasswordDto: UserChangePasswordDto,
    @AccessContext() operateContext: OperateContext,
  ): Promise<{ message: string }> {
    await this.userService.changePassword(
      operateContext.operator.id,
      changePasswordDto,
      operateContext,
    );
    return { message: '密码修改成功，请重新登录' };
  }

  /**
   * 获取用户详情
   */
  @Post('profile/get')
  @UseGuards(JwtAuthGuard)
  async getProfile(
    @AccessContext() operateContext: OperateContext,
  ): Promise<UserDto | null> {
    const userEntity = await this.userService.getById(
      operateContext.operator.id,
    );
    if (!userEntity) {
      return null;
    }
    return UserDto.create(userEntity);
  }

  /**
   * 更新用户信息
   */
  @Post('profile/update')
  @UseGuards(JwtAuthGuard)
  async update(
    @Body() updateUserDto: UserProfileUpdateDto,
    @AccessContext() operateContext: OperateContext,
  ): Promise<UserDto> {
    const entity: UserUpdateDto = new UserUpdateDto(updateUserDto);
    entity.id = operateContext.operator.id;
    entity.isActive = true;
    entity.email = updateUserDto.email;
    entity.name = updateUserDto.name;
    entity.phone = updateUserDto.phone;
    entity.note = updateUserDto.note;

    const userEntity: UserEntity = await this.userService.update(
      entity,
      operateContext,
    );
    return UserDto.create(userEntity);
  }
}
