/** jest 版轮询等待（审批挂起/SSE 异步时点断言共用）。
 * 默认上限 10s：CI 重负载 runner 真实链路（DB/HTTP/ws 帧）可超 5s，
 * 且依赖用例已配 10–20s 显式超时——轮询预算须在其内（2026-11-19 flaky
 * 治理批次上调，原 5s 与 jest 默认 testTimeout 同量级竞速） */
export async function waitFor(
  assertion: () => void,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      assertion();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
