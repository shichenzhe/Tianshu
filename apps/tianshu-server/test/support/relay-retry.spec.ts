// test/support/relay-retry 的单测：重试语义（次数上限、原错误透传、成功即止）。
import { startRelayWithRetry } from './relay-retry';

describe('startRelayWithRetry（首连瞬态有界重试）', () => {
  it('首次失败、第二次成功 → 成功，共调用 2 次', async () => {
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error('relay 首连失败'))
        : Promise.resolve();
    };
    await startRelayWithRetry(connect, { backoffMs: 0 });
    expect(calls).toBe(2);
  });

  it('连续失败到上限 → 以最后一次的原错误抛出，恰调用 3 次', async () => {
    const failure = new Error('relay 首连失败');
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return Promise.reject(failure);
    };
    await expect(startRelayWithRetry(connect, { backoffMs: 0 })).rejects.toBe(
      failure,
    );
    expect(calls).toBe(3);
  });

  it('首次成功不重试', async () => {
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return Promise.resolve();
    };
    await startRelayWithRetry(connect, { backoffMs: 0 });
    expect(calls).toBe(1);
  });
});
