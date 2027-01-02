import { Logger, UnauthorizedException } from '@nestjs/common';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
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
  let error: jest.SpyInstance<void, [unknown, ...unknown[]]>;
  let log: jest.SpyInstance;

  /** error 桩收到的全部参数合串——判的是「日志里能看到什么」 */
  const errorTextOf = () =>
    error.mock.calls.map((call) => call.map(String).join(' ')).join('\n');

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
    expect(errorTextOf()).toMatch(/Error: boom\r?\n\s+at /);
    expect(warn).not.toHaveBeenCalled();
    expect(reply.status).toHaveBeenCalledWith(200);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, data: null, message: 'boom' }),
    );
  });

  it('带 cause 的错误 → error 行里有 cause 的消息（TypeError: fetch failed 的根因不丢）', () => {
    const root = Object.assign(
      new Error('connect ECONNREFUSED 10.0.0.1:5432'),
      {
        code: 'ECONNREFUSED',
      },
    );
    const reply = fakeReply();
    new HttpExceptionFilter().catch(
      new TypeError('fetch failed', { cause: root }),
      hostOf(reply),
    );
    expect(error).toHaveBeenCalledTimes(1);
    expect(errorTextOf()).toContain('fetch failed');
    expect(errorTextOf()).toContain('connect ECONNREFUSED 10.0.0.1:5432');
  });

  it('带可枚举属性的错误 → error 行里有属性（如 code）的值与堆栈', () => {
    const reply = fakeReply();
    new HttpExceptionFilter().catch(
      Object.assign(new Error('boom'), { code: 'E_X' }),
      hostOf(reply),
    );
    expect(errorTextOf()).toContain("code: 'E_X'");
    expect(errorTextOf()).toMatch(/Error: boom\r?\n\s+at /);
  });

  it.each<[string, unknown, string]>([
    ['字符串', 'oops', "'oops'"],
    ['普通对象', { id: 7, reason: 'plain' }, 'id: 7'],
  ])(
    '非 Error 的抛出值（%s）→ 照样记 error、值的内容可见；响应仍是内部错误那一支',
    (_kind, thrown, visible) => {
      const reply = fakeReply();
      new HttpExceptionFilter().catch(thrown, hostOf(reply));
      expect(error).toHaveBeenCalledTimes(1);
      expect(errorTextOf()).toContain(visible);
      expect(warn).not.toHaveBeenCalled();
      expect(reply.status).toHaveBeenCalledWith(200);
      expect(reply.send).toHaveBeenCalledWith({
        code: ErrorCodeEnum.INTERNAL_SERVER_ERROR,
        success: false,
        data: null,
        message: 'Unknown Internal Server Error',
      });
    },
  );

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
