import * as winston from 'winston';
import { ClsService } from 'nestjs-cls';

/**
 * 日志服务类
 * 提供统一的日志记录接口
 */
export class Logger {
  private readonly loggerName: string;

  constructor(
    private readonly logger: winston.Logger,
    private readonly clsService: ClsService,
    loggerName: string = 'Logger',
  ) {
    this.loggerName = loggerName;
  }

  /**
   * 获取当前Logger名称
   */
  getLoggerName(): string {
    return this.loggerName;
  }

  /**
   * 记录信息级别日志
   * 支持变量替换，如: info('User {username} logged in at {time}', { username: 'John', time: new Date().toISOString() })
   */
  info(message: string, meta?: Record<string, any>): void {
    this.logger.info(message, {
      ...meta,
      traceId: this.clsService.getId(),
    });
  }

  /**
   * 记录错误级别日志
   * 支持变量替换，如: error('Database error: {errorMessage}', { errorMessage: 'Connection failed' }, error)
   * 第二参收 unknown（unsafe 类型化批 T1）：调用面传 catch 捕获值（运行时
   * unknown），Error 实例照原样取 message/stack/name；非 Error 真值从
   * 原行为「取 undefined 三属性落 {message:undefined,...} 空壳」收敛为
   * 不落 error 元——实际调用面（metrics 族 catch 透传）恒为 Error 实例，
   * 运行时无差
   */
  error(message: string, error?: unknown): void {
    this.logger.error(message, {
      traceId: this.clsService.getId(),
      error:
        error instanceof Error
          ? {
              message: error.message,
              stack: error.stack,
              name: error.name,
            }
          : undefined,
    });
  }

  /**
   * 记录警告级别日志
   * 支持变量替换，如: warn('Memory usage is high: {memoryUsage}%', { memoryUsage: 85 })
   */
  warn(message: string, meta?: Record<string, any>): void {
    this.logger.warn(message, {
      ...meta,
      traceId: this.clsService.getId(),
    });
  }

  /**
   * 记录调试级别日志
   * 支持变量替换，如: debug('Processing {count} items', { count: 10 })
   */
  debug(message: string, meta?: Record<string, any>): void {
    this.logger.debug(message, {
      ...meta,
      traceId: this.clsService.getId(),
    });
  }
}
