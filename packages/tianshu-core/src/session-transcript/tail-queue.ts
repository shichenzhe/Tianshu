/**
 * 每键一条 promise 尾链（TR 批）——file-store 与投影器共用的串行件：
 * 前序任务无论成败都接续（then(task, task)），结算后自清（不积攒内存）。
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */

export interface TailQueue {
  enqueue<T>(key: number, task: () => Promise<T>): Promise<T>;
}

export function createTailQueue(): TailQueue {
  const tails = new Map<number, Promise<unknown>>();
  return {
    enqueue: <T>(key: number, task: () => Promise<T>): Promise<T> => {
      const run = (tails.get(key) ?? Promise.resolve()).then(task, task);
      const tail = run.catch(() => undefined);
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) {
          tails.delete(key);
        }
      });
      return run;
    },
  };
}
