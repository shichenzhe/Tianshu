import {
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  NotFoundException,
  MethodNotAllowedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ErrorCodeEnum } from './error-code.enum';
import { BusinessException } from './bussiness-exception';

export class ErrorCodeFactory {
  private static SimpleExceptionErrorCodeMap = new Map<
    new (...args: any[]) => Error,
    ErrorCodeEnum
  >([
    [UnauthorizedException, ErrorCodeEnum.UNAUTHORIZED],
    [ForbiddenException, ErrorCodeEnum.FORBIDDEN],
    [NotFoundException, ErrorCodeEnum.NOT_FOUND],
    [ConflictException, ErrorCodeEnum.CONFLICT],
    [MethodNotAllowedException, ErrorCodeEnum.METHOD_NOT_ALLOWED],
    [UnsupportedMediaTypeException, ErrorCodeEnum.UNSUPPORTED_MEDIA_TYPE],
  ]);

  // 入参 unknown（unsafe 类型化批 T1）：异常过滤器的抛出值本质是运行时
  // unknown（catch 面无类型保证），本方法全 instanceof 判定——非对象入参
  // instanceof 恒 false 落默认码，与原 Error 约束下 any 旁路传入的运行时
  // 行为逐位一致（参数放宽，调用面零变化）
  static get(exception: unknown): ErrorCodeEnum {
    // 查找精确匹配的异常类型
    for (const [ExceptionType, errorCode] of this.SimpleExceptionErrorCodeMap) {
      if (exception instanceof ExceptionType) {
        return errorCode;
      }
    }

    if (exception instanceof BusinessException) {
      return exception.getCode() as ErrorCodeEnum;
    }

    // 默认返回内部服务器错误
    return ErrorCodeEnum.INTERNAL_SERVER_ERROR;
  }
}
