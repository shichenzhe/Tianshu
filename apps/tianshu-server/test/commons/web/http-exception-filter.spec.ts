import { Logger, UnauthorizedException } from '@nestjs/common';
import { HttpExceptionFilter } from 'src/commons/web/filter/http-exception.filter';

/** FastifyReply 替身：只记 status 与 send */
function fakeReply() {
  return { status: jest.fn().mockReturnThis(), send: jest.fn() };
}

function hostOf(reply: ReturnType<typeof fakeReply>) {
  return { switchToHttp: () => ({ getResponse: () => reply }) } as never;
}

describe('HttpExceptionFilter 的日志（LS 批，台账 P3-282）', () => {
  // 调用入参显式标注：`mock.calls[0][0]` 的成员访问落在元组上而不是 any
  let warn: jest.SpyInstance<void, [unknown, ...unknown[]]>;
  let error: jest.SpyInstance;
  let log: jest.SpyInstance;

  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
    error.mockRestore();
    log.mockRestore();
  });

  it('没预料到的错误 → error 级、带堆栈；响应体照旧（HTTP 200 + success:false）', () => {
    const reply = fakeReply();
    new HttpExceptionFilter().catch(new Error('boom'), hostOf(reply));
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      'boom',
      expect.stringContaining('Error: boom'),
    );
    expect(warn).not.toHaveBeenCalled();
    expect(reply.status).toHaveBeenCalledWith(200);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, data: null, message: 'boom' }),
    );
  });

  it('HttpException（业务异常属预期流）→ warn 级、不进 error；响应体照旧（401）', () => {
    const reply = fakeReply();
    new HttpExceptionFilter().catch(
      new UnauthorizedException('nope'),
      hostOf(reply),
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toEqual(expect.stringContaining('nope'));
    expect(error).not.toHaveBeenCalled();
    expect(reply.status).toHaveBeenCalledWith(401);
  });

  it('生产代码不再直接 console.log', () => {
    const reply = fakeReply();
    new HttpExceptionFilter().catch(new Error('boom'), hostOf(reply));
    new HttpExceptionFilter().catch(
      new UnauthorizedException('nope'),
      hostOf(reply),
    );
    expect(log).not.toHaveBeenCalled();
  });
});
