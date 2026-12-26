/**
 * 图在途互斥注册表（先例 automation-inflight）。
 * - graphTestInflight：试运行在途（graphId → 本次试运行的 AbortController）。
 *   repo runTest 手动试运行共用，同一图任意时刻至多一个在途试运行（防
 *   重复会话/full 模式重复写盘）；执行收口（.finally）删除条目，悬挂 run
 *   由 scheduler 启动回收置 failed。
 * - trackedRunId：试运行的运行 id 通路（工作流列表第 2 批）——发射口把
 *   resolve 交给执行核的 onRunId，返回的 promise 在运行行创建后兑现 runId、
 *   创建之前失败则拒绝；自带空 catch（有发射口不读返回值）。
 * - graphWebhookInflight：webhook 触发在途（改进项 4，批1C）——runForWebhook
 *   入口 check→set 相邻占位，同图并发 POST 第二个拒 graph_inflight（试运行/
 *   任务级互斥之外的 webhook 面补齐）；收口（.finally）删除条目，中止仍走
 *   webhook-server activeRuns（runId 键）。
 */
export const graphTestInflight = new Map<number, AbortController>();

export const graphWebhookInflight = new Map<number, AbortController>();

/** 试运行的运行 id 通路：发射口把 resolve 交给执行核的 onRunId；promise 在运行行创建后
 *  兑现、创建之前失败时拒绝。promise 上挂了一个空的 catch——有不读返回值的调用方
 *  （run_workflow 工具的发射口），没人接的拒绝会变成 unhandledRejection；接了它的
 *  调用方照常拿到拒绝。 */
export function trackedRunId(): {
  promise: Promise<number>;
  resolve: (runId: number) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (runId: number) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<number>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  void promise.catch(() => undefined);
  return { promise, resolve, reject };
}
