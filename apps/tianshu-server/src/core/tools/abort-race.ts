/**
 * 流中止竞速助手（HK 批 3 Task 4：桌面 electron/domains/ai/agent/abort-race.ts
 * 的服务端 twin——函数体逐字同源，drift 册 agent-abort-race 在案）。SDK 流迭代
 * 会等待 execute settle，用户中止时必须主动了结（审批挂起 / 长执行 / hook
 * 等待场景），否则整条流永久悬挂。tool-gate.ts（判定核）与 tool-hooks.ts
 * （hook 包装层）共用——运行时依赖保持单向：tool-gate → tool-hooks → 本文件。
 * 已中止早退路径吞没迟到的 reject（结算值与桌面等价）。
 */
import type { ToolRunOutcome } from '@tianshu/core';
import type { ToolCallBlock } from '@tianshu/protocol';

/** 工具执行被中止时的回喂文案 */
export const TOOL_ABORTED_OUTPUT = '已中断';

/**
 * promise 与中止信号竞速：信号先到则 resolve onAbort() 的结果（底层 promise
 * 此后的结算一律忽略）；无信号则原样透传
 */
export function raceWithAbort<T>(
  promise: Promise<T>,
  abortSignal: AbortSignal | undefined,
  onAbort: () => T,
): Promise<T> {
  if (!abortSignal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const detach = () => abortSignal.removeEventListener('abort', onAbortEvent);
    const onAbortEvent = () => {
      detach();
      resolve(onAbort());
    };
    if (abortSignal.aborted) {
      // 早退路径不再挂 then——底层 promise 迟到的 reject 没有消费者，会外泄成
      // unhandledRejection；挂 no-op 护栏（修复轮测试钉死「结算一律忽略」）
      promise.then(
        () => undefined,
        () => undefined,
      );
      onAbortEvent();
      return;
    }
    abortSignal.addEventListener('abort', onAbortEvent, { once: true });
    promise.then(
      (value) => {
        detach();
        resolve(value);
      },
      (error) => {
        detach();
        // twin 逐字同源（桌面无此规则）：原样转发拒绝，非 Error 不包——与桌面
        // 结算值等价；本仓 eslint 的 allowThrowingAny 缺省 false 故行内豁免
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- twin 逐字同源：拒绝值原样转发、非 Error 不包——与桌面结算值等价
        reject(error);
      },
    );
  });
}

/** 工具调用被流中止收割的终态：finalStates 落 error、回喂「已中断」——
 *  审批挂起中止与 hook 等待中止共用（与执行中止早退同口径：非成功终态 error: true） */
export function abortedToolOutcome(
  toolCallId: string,
  finalStates: Map<string, ToolCallBlock['state']> | undefined,
): ToolRunOutcome {
  finalStates?.set(toolCallId, 'error');
  return { text: TOOL_ABORTED_OUTPUT, error: true };
}
