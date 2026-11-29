import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { ErrorCodeFactory } from 'src/commons/exception/error-code.factory';

/**
 * 团队面状态码直出过滤器（一线团队鉴权 spec 2026-11-28，R54 状态码分层；
 * RelayProtocolFilter 同构先例——路由级先于全局 APP_FILTER 生效）：
 *
 * 全局 HttpExceptionFilter 把非 UnauthorizedException 一律落成 HTTP 200
 * 管理面信封，无法承载 R54 分层（403=已鉴权权限不足 / 409=claim 前置
 * 未满足需机器可判）；本过滤器绑团队面控制器类级（TeamController /
 * CaseLibraryController，@UseFilters），捕获 ForbiddenException（403，
 * MemberGuard role 门）与 ConflictException（409，claim 前置校验）直出
 * `{code, success, data, message}` 信封 + **真实 HTTP 状态码**——字段面
 * 与全局信封同构（ResponseDto 四字段），仅状态码语义不同。401 不在此接
 * （UnauthorizedException 落全局过滤器，HTTP 401 直出现状不变）。
 *
 * 载荷型冲突扩展（uitest 四期二线中心用例库 spec 2026-11-28，R63/R71
 * 通道契约）：ConflictException 以 `{version, lastModifiedBy}` 对象构造
 * （CaseLibraryController 乐观锁败者翻译）时，body 恰
 * `{success:false, version, lastModifiedBy}` 三键——机器可判（控制端
 * 据此提示「已被 <lastModifiedBy> 更新为 v<version>」），不带管理面
 * code/data/message 字段；字符串构造的经典冲突（claim 前置等）响应对象
 * 无 version 键，走既有信封分支零回归。
 *
 * 404 直出扩展（同批 preflight 裁定）：NotFound 仅 get/versions 消费面
 * （编排层按 HTTP 404 判「中心已删」）——CaseLibraryController 翻译
 * NotFoundException 在此直出真实 404；其余写面不存在照 team 先例走
 * 统一包装（BusinessException 不在本 @Catch 集，落全局信封 code 4040）。
 * 其余异常类型亦落全局兜底（join 未知码 4040 走统一包装现状）。
 *
 * 400 直出扩展（四期三线 server 执行批 2026-11-29，R94/Review Focus 1）：
 * uitest-run 通道 run-artifact 路径白名单与 schedule-create 调度配置不合法
 * 抛 BadRequestException——机器可判真实 HTTP 400（逃逸/白名单外/坏调度）；
 * envelope 字段面同上（code 走 ErrorCodeFactory 兜底）。
 */
@Catch(
  ForbiddenException,
  ConflictException,
  NotFoundException,
  BadRequestException,
)
export class TeamStatusFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<FastifyReply>();
    // 载荷型冲突分支：Nest 对象构造（createBody 对象原样透传）的响应里
    // 显式携 version 键即乐观锁败者载荷——直出恰三键 body（R63/R71）
    const detail = exception.getResponse();
    if (
      detail &&
      typeof detail === 'object' &&
      !Array.isArray(detail) &&
      'version' in detail
    ) {
      const payload = detail as { version: unknown; lastModifiedBy: unknown };
      response.status(exception.getStatus()).send({
        success: false,
        version: payload.version,
        lastModifiedBy: payload.lastModifiedBy,
      });
      return;
    }
    response.status(exception.getStatus()).send({
      code: ErrorCodeFactory.get(exception),
      success: false,
      data: null,
      message: exception.message,
    });
  }
}
