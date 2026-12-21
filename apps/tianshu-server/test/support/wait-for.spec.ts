import { waitFor, waitForAsync } from './wait-for';

describe('support/wait-for', () => {
  it('waitForAsync：异步断言在第 N 次轮询通过后返回', async () => {
    let ready = false;
    setTimeout(() => {
      ready = true;
    }, 60);
    await waitForAsync(async () => {
      expect(ready).toBe(true);
    });
  });

  it('waitForAsync：到点仍未通过 → 抛最后一次断言错误', async () => {
    await expect(
      waitForAsync(
        async () => {
          expect(1).toBe(2);
        },
        40,
      ),
    ).rejects.toThrow('toBe');
  });

  it('waitForAsync：异步断言的拒绝不会假通过——到点抛出该断言的错误', async () => {
    await expect(
      waitForAsync(
        async () => {
          throw new Error('异步拒绝');
        },
        20,
      ),
    ).rejects.toThrow('异步拒绝');
  });

  it('两者不能混用：异步断言传给同步 waitFor 会被假通过（不等它结束就返回）', async () => {
    // 同步 waitFor 只看断言是否同步抛错——异步断言返回的 Promise 它不 await，
    // 放行之前它就已返回。本用例不制造被丢弃的拒绝：Node 缺省
    // --unhandled-rejections=throw，逃逸会击穿进程
    let finishAssertion: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      finishAssertion = resolve;
    });
    let assertionFinished = false;
    await waitFor(() => {
      void gate.then(() => {
        assertionFinished = true;
      });
    });
    expect(assertionFinished).toBe(false);
    finishAssertion();
    await gate;
    expect(assertionFinished).toBe(true);
  });
});
