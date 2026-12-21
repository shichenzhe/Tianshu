/** 测试侧的首连瞬态有界重试（挂账清偿批 4 probe-e1 定因）：满负载下本机
 *  loopback 首连的 TCP/HTTP 升级偶发传输层瞬断（探针实证 ECONNRESET 即致
 *  「relay 首连失败」），生产语义是「重连自愈 + main.ts catch 记日志」，测试把
 *  setup 前置对齐为有界重试。
 *
 *  只用于 static token 模式的裸首连（首连成功之后才观察帧 / 断言零 AK 请求的
 *  用例）。AK 模式不要套：整段重试会重跑 ensureAccess()，打破 fetch 调用
 *  计数一类断言；「启动失败 → reject」本身就是被测行为的用例也不要套。
 *
 *  退避须 < 重连基数 1000ms：失败那次排下的重连定时器总被下一次 start 内的
 *  stopHeadlessRelay 清掉，不会先触发产生僵尸连接；未完成升级的失败尝试不进
 *  桩的 connections（connection 事件只在升级完成后发）。
 *
 *  任何启动失败都重试：除非法 options 的确定性 throw（startHeadlessRelay 开头
 *  的参数校验）外，static token 模式下的 reject 只有首连失败一种来源；确定性
 *  错误到上限仍以原错误抛出，不掩盖 */
export interface RelayRetryOptions {
  /** 最多尝试次数（含首次） */
  attempts?: number;
  /** 两次尝试之间的退避 */
  backoffMs?: number;
}

export async function startRelayWithRetry(
  connect: () => Promise<void>,
  { attempts = 3, backoffMs = 200 }: RelayRetryOptions = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await connect();
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
}
