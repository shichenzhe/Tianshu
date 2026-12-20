/**
 * 用户主动重启助手（HK 批，裁定 R71——修订 R16）：设置「重启应用」/ 备份恢复后
 * 重启 / 改数据根后重启三处入口共用——先结算 SessionEnd 再重启。
 */
import { app } from "electron";

/** 用户主动重启：先结算 SessionEnd 再重启——`app.exit` 不经 `before-quit`，
 *  退出守卫（hook-service 的 installQuitGuard）拦不到，须显式结算；SessionEnd
 *  最常见的用途是归档，重启（改数据根 / 备份恢复）恰恰是最该归档的时刻。
 *  hook 门面动态引入，与 settings:set 的失效钩子同款：不把 hook 模块提前拉进
 *  启动序；结算失败不拦重启 */
export async function relaunchAppAfterSessionEnd(): Promise<void> {
  try {
    const { hooks } = await import("../domains/ai/hooks/hook-service");
    await hooks().endAllOnQuit();
  } catch {
    // hook 门面不可用 / 结算失败：照常重启
  }
  app.relaunch();
  app.exit(0);
}
