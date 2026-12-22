/**
 * goto 稳定窗压缩：回放类单测（uitest-ipc / uitest-tools）用。
 *
 * 执行核（@tianshu/core 的 uitest/runner）在每个 goto 步之后真实等
 * GOTO_SETTLE_MS 再放行后续步——「goto 返回 ≠ 页面可交互」。那是对真页面有意义
 * 的一段等待，稳定窗本身的语义由 core 的 runner.test.ts 用假时钟钉着；这两个
 * 文件里 driver 是替身、页面是假的，每个带 goto 的用例却要为它真等半秒——
 * 两个文件合计 63 秒里有 60 秒在等它。
 *
 * 做法：beforeEach 里把 globalThis.setTimeout 换成一层「时长等于稳定窗的改成立即
 * 到期、其它时长原样下传」的包装，afterEach 里换回。只动时长，不动顺序——被压的
 * 定时器仍然是异步的一拍。不借助 vi.useFakeTimers：那会把所有定时器都拨进假时钟，
 * 而这两个文件里的回放夹着真实的文件与数据库读写。
 *
 * 用法：
 *   beforeEach(() => { compressGotoSettle(); });
 *   afterEach(() => { vi.useRealTimers(); restoreGotoSettle(); });   // 先卸伪造计时器
 */
import { GOTO_SETTLE_MS } from "@tianshu/core";

type SetTimeout = typeof globalThis.setTimeout;

/** 当前压在 globalThis.setTimeout 上的那一层；null = 没开着 */
let patched: SetTimeout | null = null;
/** 开压缩时 globalThis.setTimeout 上原来的那个——关的时候换回它 */
let underlying: SetTimeout = globalThis.setTimeout;

/** 开始压缩。重复调用不叠层 */
export function compressGotoSettle(): void {
  if (patched !== null) return;
  underlying = globalThis.setTimeout;
  patched = ((
    handler: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) =>
    underlying(
      handler,
      patched !== null && delay === GOTO_SETTLE_MS ? 0 : delay,
      ...args,
    )) as SetTimeout;
  globalThis.setTimeout = patched;
}

/** 停止压缩。调用方装过的伪造计时器要先卸掉（vi.useRealTimers），这一层才会露出来；
 *  卸伪造计时器时它若被原样放回，因 patched 已清空而只是一层原样转发 */
export function restoreGotoSettle(): void {
  if (patched !== null && globalThis.setTimeout === patched) {
    globalThis.setTimeout = underlying;
  }
  patched = null;
}
