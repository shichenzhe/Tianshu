/**
 * shutdownAndExit 的 app.close() 兜底时限（HK 批 3 裁定 R115）：fastify 缺省
 * 只收空闲连接（forceCloseConnections: 'idle'），SSE 长连接在线时 app.close()
 * 永不返回——时限内没关完就强收全部 HTTP 连接让 close 跑完，再退出进程。
 * 另钉住 nestedShutdownSignals 的缺省清单非空（返回若为空，Nest 的
 * enableShutdownHooks([]) 会回退为挂全部信号——静默反转 R95 的意图）。
 * 既有用例（调用次序 / close 异常也退出 / 第三参）在
 * test/relay/relay-client.spec.ts。
 */
import { ShutdownSignal } from '@nestjs/common';
import {
  CLOSE_FALLBACK_MS,
  nestedShutdownSignals,
  shutdownAndExit,
} from '../../../src/commons/web/shutdown';
import type { ShutdownApp } from '../../../src/commons/web/shutdown';

/** close() 挂起到「强收连接」或外部放行为止的替身 app——SSE 在线时 Nest
 *  close() 的真实形态（走到 httpAdapter.close() 等活跃连接）。forceable =
 *  原生服务端可强收；no-server = 替身没有 getHttpServer；no-method = 原生
 *  服务端没有 closeAllConnections */
function hangingApp(mode: 'forceable' | 'no-server' | 'no-method'): {
  app: ShutdownApp;
  calls: string[];
  closeStarted: Promise<void>;
  closeAllConnections: jest.Mock;
  release: () => void;
} {
  const calls: string[] = [];
  let markCloseStarted: () => void = () => undefined;
  const closeStarted = new Promise<void>((resolve) => {
    markCloseStarted = resolve;
  });
  let finishClose: () => void = () => undefined;
  const closeAllConnections = jest.fn(() => {
    calls.push('force');
    finishClose();
  });
  const app: ShutdownApp = {
    close: () => {
      calls.push('close');
      markCloseStarted();
      return new Promise<void>((resolve) => {
        finishClose = resolve;
      });
    },
    ...(mode === 'no-server'
      ? {}
      : {
          getHttpServer: () =>
            mode === 'forceable' ? { closeAllConnections } : {},
        }),
  };
  return {
    app,
    calls,
    closeStarted,
    closeAllConnections,
    release: () => finishClose(),
  };
}

describe('shutdownAndExit：app.close() 兜底时限（HK 批 3 R115）', () => {
  const exitCalls: (number | undefined)[] = [];
  let exitSpy: jest.SpyInstance;

  beforeAll(() => {
    // process.exit 钉住不真退（测试进程保活）；退出码断言依赖调用记录
    exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((code?: number) => {
        exitCalls.push(code);
        return undefined as never;
      });
  });

  afterAll(() => {
    exitSpy.mockRestore();
  });

  beforeEach(() => {
    jest.useFakeTimers();
    exitCalls.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('close 在时限内返回：不强收连接，跑完即 exit(0)（兜底计时器已清）', async () => {
    const closeAllConnections = jest.fn();
    await shutdownAndExit({
      close: () => Promise.resolve(),
      getHttpServer: () => ({ closeAllConnections }),
    });
    await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS * 2);
    expect(closeAllConnections).not.toHaveBeenCalled();
    expect(exitCalls).toEqual([0]);
  });

  it('close 挂起（SSE 在线）：时限内不强收不退出；到时强收全部连接 → close 跑完 → exit(0)', async () => {
    const { app, calls, closeStarted, closeAllConnections } =
      hangingApp('forceable');
    const pending = shutdownAndExit(app);
    await closeStarted;
    await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS - 1);
    expect(closeAllConnections).not.toHaveBeenCalled();
    expect(exitCalls).toEqual([]);

    await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS);
    await pending;
    // 强收在 close 发起之后、进程退出之前；close 跑完销毁链才退（不强退）
    expect(calls).toEqual(['close', 'force']);
    expect(closeAllConnections).toHaveBeenCalledTimes(1);
    expect(exitCalls).toEqual([0]);
  });

  it('close 抛错：兜底计时器已清（到点不强收连接）、仍 exit(0)', async () => {
    const closeAllConnections = jest.fn();
    // shutdownAndExit 的 catch 会 console.error——压掉并在 finally 还原
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      await shutdownAndExit({
        close: () => Promise.reject(new Error('close failed')),
        getHttpServer: () => ({ closeAllConnections }),
      });
      await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS * 2);
      expect(closeAllConnections).not.toHaveBeenCalled();
      expect(exitCalls).toEqual([0]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it.each(['no-server', 'no-method'] as const)(
    '拿不到可强收的原生服务端（%s）：到点不抛也不替 close 收尾；close 何时跑完何时退出',
    async (mode) => {
      const { app, calls, closeStarted, release } = hangingApp(mode);
      const pending = shutdownAndExit(app);
      await closeStarted;
      await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS + 1);
      expect(calls).toEqual(['close']);
      expect(exitCalls).toEqual([]);
      release();
      await pending;
      expect(exitCalls).toEqual([0]);
    },
  );

  it('nestedShutdownSignals 缺省清单非空，且不含统一收口接管的 SIGTERM / SIGINT', () => {
    const nested = nestedShutdownSignals();
    expect(nested.length).toBeGreaterThan(0);
    expect(nested).not.toContain(ShutdownSignal.SIGTERM);
    expect(nested).not.toContain(ShutdownSignal.SIGINT);
  });
});
