/**
 * 统一优雅关闭收口（main.ts 信号入口消费）：可选前置钩子（relay 分支
 * 注入停 relay 客户端）→ 可选的关闭前异步步骤（SessionEnd 结算——须早于
 * Nest 销毁钩子断库）→ app.close()（跑完整的 Nest 销毁链：调度器 abort
 * 在途任务 / 工具桥收敛 / webhook 中止 / Prisma $disconnect）→ 退出进程。
 * 只跑钩子不关 app 的话 fastify 仍监听，首个 Ctrl-C 后进程不退出（T15/T16
 * minor F2 原症状）；close 异常也保证退出。
 */
import { ShutdownSignal } from '@nestjs/common';

export interface ShutdownApp {
  close(): Promise<void>;
}

/** 统一收口自己接管的信号（main.ts gracefullShutdown 的 process.once 清单中
 * 属于 Nest ShutdownSignal 的那部分——SIGBREAK 不在其列） */
const OWNED_SHUTDOWN_SIGNALS: readonly ShutdownSignal[] = [
  ShutdownSignal.SIGTERM,
  ShutdownSignal.SIGINT,
];

/** 交给 Nest 自带关停钩子的信号 = 全部 ShutdownSignal 去掉统一收口接管的
 *  （HK 批 3 裁定 R95）。同一信号上两套监听器不能并存：Nest 的 cleanup 先注册
 *  先派发，跑完销毁链即自行摘监听并以同信号重发终止进程——后注册的统一收口
 *  里的 SessionEnd 结算拿不到预算（R82 不成立，且 fail-open 下静默失败）。
 *  这两个信号由统一收口处理：shutdownAndExit 的 app.close() 跑的就是同一条
 *  销毁链，环节不缺 */
export function nestedShutdownSignals(
  owned: readonly ShutdownSignal[] = OWNED_SHUTDOWN_SIGNALS,
): ShutdownSignal[] {
  return Object.values(ShutdownSignal).filter(
    (signal) => !owned.includes(signal),
  );
}

export async function shutdownAndExit(
  app: ShutdownApp,
  beforeClose?: () => void,
  /** 关闭应用之前的异步步骤（HK 批 3 R82：SessionEnd 结算——须早于 Nest
   *  销毁钩子里的 PrismaService 断库）；抛错不拦关闭 */
  beforeShutdown?: () => Promise<void>,
): Promise<void> {
  beforeClose?.();
  try {
    await beforeShutdown?.();
  } catch (error) {
    console.error('[shutdown] 关闭前异步步骤异常:', error);
  }
  try {
    await app.close();
  } catch (error) {
    console.error('[shutdown] 应用关闭异常:', error);
  }
  process.exit(0);
}
