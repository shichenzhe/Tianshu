/**
 * 在主窗打开一条应用内路由：聊天消息里的设置类入口用（输出截断提示的
 * 「调整 / 设置输出上限」）。主窗与文件窗同一出口——经主进程聚焦主窗并推
 * fileWindow:navigate，主窗侧由 main-window-navigate 执行跳转（文件窗的
 * ChatPane 设置入口同款；主窗内调用等价于原地导航，多经主进程转发一跳）。
 * 失败静默（与 FileChatPanel 同口径）
 */
import { invoke } from "@/lib/ipc";

export function openRouteInMainWindow(hash: string): void {
  void invoke("fileWindow:openRoute", { hash }).catch(() => undefined);
}

/** 服务商设置页的地址；带 ?model= 时设置页直达该模型的编辑弹窗（消费后自清） */
export function providersRouteOf(modelId: number): string {
  return `/module/ai/providers?model=${modelId}`;
}
