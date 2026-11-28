import {
  ArgumentsHost,
  Catch,
  ConflictException,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { ErrorCodeFactory } from 'src/commons/exception/error-code.factory';

/**
 * 团队面状态码直出过滤器（一线团队鉴权 spec 2026-11-28，R54 状态码分层；
 * RelayProtocolFilter 同构先例——路由级先于全局 APP_FILTER 生效）：
 *
 * 全局 HttpExceptionFilter 把非 UnauthorizedException 一律落成 HTTP 200
 * 管理面信封，无法承载 R54 分层（403=已鉴权权限不足 / 409=claim 前置
 * 未满足需机器可判）；本过滤器绑 TeamController 类级，捕获
 * ForbiddenException（403，MemberGuard role 门）与 ConflictException
 * （409，claim 前置校验）直出 `{code, success, data, message}` 信封 +
 * **真实 HTTP 状态码**——字段面与全局信封同构（ResponseDto 四字段），仅
 * 状态码语义不同。401 不在此接（UnauthorizedException 落全局过滤器，
 * HTTP 401 直出现状不变）。其余异常类型亦落全局兜底（join 未知码 4040
 * 走统一包装现状）。
 */
@Catch(ForbiddenException, ConflictException)
export class TeamStatusFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<FastifyReply>();
    response.status(exception.getStatus()).send({
      code: ErrorCodeFactory.get(exception),
      success: false,
      data: null,
      message: exception.message,
    });
  }
}
