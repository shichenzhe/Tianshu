import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { ResponseDto } from '../entity/response.dto';
import { FastifyReply } from 'fastify'; // 引入 FastifyReply
import { ErrorCodeFactory } from 'src/commons/exception/error-code.factory';
import { inspect } from 'node:util';

/**
 * 异常响应过滤器
 * @description 统一返回格式
 * @export
 * @class HttpExceptionFilter
 * @implements {ExceptionFilter}
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  /** 日志器不注入：relay-admin 的模块图同样注册本过滤器，不保证有 LoggerFactory */
  private readonly logger = new Logger(HttpExceptionFilter.name);

  /** 预期内的 HTTP 异常（含业务异常）记 warn；其余是没预料到的，记 error——
   *  整个异常经 inspect 输出：堆栈、[cause] 链、可枚举属性（code 等）、
   *  AggregateError.errors 都在（TypeError: fetch failed 的根因在 cause 里，
   *  只打 message + stack 会丢）；非 Error 的抛出值也看得到内容。
   *  单参数：Nest Logger 的第二个字符串参数会被当 context / stack 分流 */
  private logException(exception: unknown): void {
    if (exception instanceof HttpException) {
      this.logger.warn(exception.message);
      return;
    }
    this.logger.error(inspect(exception));
  }

  catch(exception: any, host: ArgumentsHost) {
    this.logException(exception);
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<FastifyReply>(); // 使用 FastifyReply
    if (exception instanceof UnauthorizedException) {
      // return 收口：无 return 会继续走到下方 status(200).send 二次发送
      // （Fastify 对已发送响应的二次 send 侥幸仅告警忽略，Nest/Fastify
      // 升级即可能变成 200 覆盖 401）
      response.status(401).send({
        code: ErrorCodeFactory.get(exception),
        success: false,
        data: null,
        message: exception.message,
      });
      return;
    }
    const status = ErrorCodeFactory.get(exception);
    const errorResponse: ResponseDto<any> = {
      code: status,
      success: false,
      data: null,
      message: '',
    };

    if (exception instanceof HttpException) {
      if (exception.getResponse() instanceof Object) {
        errorResponse.message = exception.getResponse()['message'] as string;
      } else {
        errorResponse.message = exception.getResponse() as string;
      }
    } else if (exception instanceof Error) {
      errorResponse.message = exception['message'];
    } else {
      errorResponse.message = 'Unknown Internal Server Error';
    }
    if (Array.isArray(errorResponse.message)) {
      errorResponse.message = errorResponse.message.join(',');
    }
    // 使用 Fastify 的响应方式
    response.status(200).send(errorResponse);
  }
}
