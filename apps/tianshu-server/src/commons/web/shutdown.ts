/**
 * 统一优雅关闭收口（main.ts 信号入口消费）：可选前置钩子（relay 分支
 * 注入停 relay 客户端）→ 可选的关闭前异步步骤（SessionEnd 结算——须早于
 * Nest 销毁钩子断库）→ app.close()（跑完整的 Nest 销毁链：调度器 abort
 * 在途任务 / 工具桥收敛 / webhook 中止 / Prisma $disconnect；带兜底时限，
 * 见 CLOSE_FALLBACK_MS）→ 退出进程。
 * 只跑钩子不关 app 的话 fastify 仍监听，首个 Ctrl-C 后进程不退出（T15/T16
 * minor F2 原症状）；close 异常也保证退出。
 */
import { ShutdownSignal } from '@nestjs/common';

export interface ShutdownApp {
  close(): Promise<void>;
  /** Nest 的 getHttpServer()——返回原生 http.Server；测试替身可缺省 */
  getHttpServer?(): unknown;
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
 *  销毁链，环节不缺
 *  返回值必须非空：Nest 的 enableShutdownHooks([]) 回退为挂全部信号——
 *  OWNED_SHUTDOWN_SIGNALS 若日后扩到全量会静默反转这里的意图（缺省清单由
 *  test/relay/relay-client.spec.ts 钉住） */
export function nestedShutdownSignals(
  owned: readonly ShutdownSignal[] = OWNED_SHUTDOWN_SIGNALS,
): ShutdownSignal[] {
  return Object.values(ShutdownSignal).filter(
    (signal) => !owned.includes(signal),
  );
}

/** app.close() 的兜底时限（HK 批 3 裁定 R115）：fastify 缺省只收空闲连接
 *  （forceCloseConnections: 'idle'），桌面控制端的 /event SSE 长连接与在途
 *  请求它都等——Nest 的 close() 走到 httpAdapter.close() 就卡住，其后段的
 *  销毁钩子与进程退出都到不了（有客户端在线时 SIGTERM 后进程不退出）。
 *  时限内没关完就强收全部 HTTP 连接让 close 走完；在途请求有此时限跑完。
 *  SessionEnd 结算预算 5 秒 + 本时限 3 秒 < docker stop 缺省宽限 10 秒 */
export const CLOSE_FALLBACK_MS = 3_000;

/** app.close() 加兜底时限：到时强收全部 HTTP 连接（不强退——close 跑完
 *  销毁链再退出）；原生服务端缺席 / 不支持 closeAllConnections 时无事发生 */
async function closeWithFallback(app: ShutdownApp): Promise<void> {
  const forceTimer = setTimeout(() => {
    try {
      const server = app.getHttpServer?.() as
        { closeAllConnections?: () => void } | undefined;
      server?.closeAllConnections?.();
    } catch (error) {
      console.error('[shutdown] 强收 HTTP 连接异常（继续等待 close）:', error);
    }
  }, CLOSE_FALLBACK_MS);
  try {
    await app.close();
  } finally {
    clearTimeout(forceTimer);
  }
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
    await closeWithFallback(app);
  } catch (error) {
    console.error('[shutdown] 应用关闭异常:', error);
  }
  process.exit(0);
}
