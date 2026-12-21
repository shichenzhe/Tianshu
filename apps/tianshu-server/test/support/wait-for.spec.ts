import { waitFor, waitForAsync } from './wait-for';

describe('support/wait-for', () => {
  it('waitForAsync：异步断言在第 N 次轮询通过后返回', async () => {
    // 断言回调写成「返回 Promise 的非 async 箭头」：与 async 无 await 的写法走
    // 同一条路径（同样的拒绝、同样的轮询），又不触发 require-await
    let ready = false;
    setTimeout(() => {
      ready = true;
    }, 60);
    await waitForAsync(() =>
      Promise.resolve().then(() => {
        expect(ready).toBe(true);
      }),
    );
  });

  it('waitForAsync：到点仍未通过 → 抛最后一次断言错误', async () => {
    await expect(
      waitForAsync(
        () =>
          Promise.resolve().then(() => {
            expect(1).toBe(2);
          }),
        40,
      ),
    ).rejects.toThrow('toBe');
  });

  it('waitForAsync：异步断言的拒绝不会假通过——到点抛出该断言的错误', async () => {
    await expect(
      waitForAsync(() => Promise.reject(new Error('异步拒绝')), 20),
    ).rejects.toThrow('异步拒绝');
  });

  it('两者不能混用：同步 waitFor 遇到异步断言直接拒绝（运行时守卫快失败）', async () => {
    // 回调把闸门的 Promise 返回给 waitFor：同步版不 await 它——运行时守卫对
    // thenable 即抛 TypeError，不再「假通过」、也不空转到超时。闸门恒 resolve——
    // 不制造被丢弃的拒绝（Node 缺省 --unhandled-rejections=throw，逃逸会击穿
    // 进程）。类型上靠显式标注的 void 回调变量 + 下面一行 lint 豁免写明「这是
    // 故意的」——生产代码里 no-misused-promises 本来就拦得住这种混用，这里绕过
    // 它只为钉住运行时守卫真的拦
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = false;
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- 刻意混用，见上
    const asyncAssertion: () => void = () =>
      gate.then(() => {
        reached = true;
      });
    await expect(waitFor(asyncAssertion)).rejects.toThrow(
      'waitFor 只收同步断言——异步断言请用 waitForAsync',
    );
    expect(reached).toBe(false);
    release();
    await gate;
    expect(reached).toBe(true);
  });

  it('断言返回的 thenable 随后拒绝：仍以 TypeError 快失败，且不留被丢弃的拒绝', async () => {
    // 刻意混用（见上）：这个断言的 Promise 会 reject，却没有任何人 await 它
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- 刻意混用，见上
    const rejectingAssertion: () => void = () =>
      Promise.reject(new Error('异步断言的失败无人接'));
    await expect(waitFor(rejectingAssertion)).rejects.toThrow(TypeError);
    // 拒绝要到微任务里才传到：让事件循环转一圈——若守卫没接住它，jest 的
    // unhandledRejection 守卫会把这条用例判红
    await new Promise((resolve) => setImmediate(resolve));
  });
});
