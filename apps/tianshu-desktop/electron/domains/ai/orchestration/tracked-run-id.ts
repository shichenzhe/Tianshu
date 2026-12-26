/**
 * 试运行的运行 id 通路（工作流列表第 2 批）：桌面单侧的延迟 promise，使用者是
 * graph.repo.ts 的 launchTestRun。自带空 catch——run_workflow 工具的发射口不读
 * 返回值，没人接的拒绝会变成 unhandledRejection。单放一个文件、不并入
 * graph-inflight.ts：那是与服务端零差异的同构对（drift 巡检守护），不放单侧代码。
 */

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
