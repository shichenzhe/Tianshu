function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/** jest 版轮询等待（审批挂起/SSE 异步时点断言共用）。
 * 默认上限 10s：CI 重负载 runner 真实链路（DB/HTTP/ws 帧）可超 5s，
 * 且依赖用例已配 10–20s 显式超时——轮询预算须在其内（2026-11-19 flaky
 * 治理批次上调，原 5s 与 jest 默认 testTimeout 同量级竞速）。
 * 只收同步断言：断言返回 thenable 即抛 TypeError 快失败（与 type-aware
 * lint 的 no-misused-promises 互补的运行时守卫）——异步断言请用
 * waitForAsync：同步版的 try/catch 接不住异步拒绝，混用会假通过 */
export async function waitFor(
  assertion: () => void,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    let result: unknown;
    try {
      result = assertion();
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      continue;
    }
    // thenable 检查放在 try 之外：放进去的话 TypeError 会被当成断言失败
    // 重试到超时才红
    if (isThenable(result)) {
      // 那个 thenable 已无人 await：挂个空拒绝处理，免得它随后的 reject 成为
      // 被丢弃的拒绝（Node 缺省 --unhandled-rejections=throw，会盖住这里的
      // TypeError 快失败）
      void Promise.resolve(result).catch(() => undefined);
      throw new TypeError('waitFor 只收同步断言——异步断言请用 waitForAsync');
    }
    return;
  }
}

/** 异步断言轮询：断言返回 Promise（库态——fire-and-forget 落库之后才查
 *  得到的行等）。同步版 waitFor 的 try/catch 接不住异步回调的拒绝——异步
 *  断言传给它会假通过，故另立；同步检查亦可收（await 同步返回值无副作用）。
 *  默认上限同 waitFor（10s）——用例显式超时须大于它 */
export async function waitForAsync(
  assertion: () => void | Promise<void>,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await assertion();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
