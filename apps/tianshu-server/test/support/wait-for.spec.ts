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

  it('两者不能混用：同步 waitFor 不等断言返回的 Promise——异步断言会被假通过', async () => {
    // 回调把闸门的 Promise 返回给 waitFor：同步版不 await 它，返回时回调尚未
    // 结束（若哪天改成 await 断言，这里会等过闸门而红）。闸门恒 resolve——不
    // 制造被丢弃的拒绝（Node 缺省 --unhandled-rejections=throw，逃逸会击穿进程）。
    // 刻意混用：把返回 Promise 的断言交给只收同步断言的 waitFor。类型上靠显式
    // 标注的 void 回调变量 + 下面一行 lint 豁免写明「这是故意的」——生产代码里
    // no-misused-promises 本来就拦得住这种混用，这里绕过它只为钉住「万一绕过，
    // waitFor 不会等它」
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
    await waitFor(asyncAssertion);
    expect(reached).toBe(false);
    release();
    await gate;
    expect(reached).toBe(true);
  });
});
