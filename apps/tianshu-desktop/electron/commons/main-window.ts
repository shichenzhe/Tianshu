import { BrowserWindow } from "electron";

/** 主窗定向发送（HK 批 2 裁定 R65；HK 批 3 修复轮 1 抽到 commons——hook 门面
 *  与控制端事件桥共用）：设置 Hook 页与「去审阅」只挂主窗的事件不走全窗口
 *  广播——main.tsx 是所有窗口的共用入口，文件窗注册的监听收到会重复弹
 *  toast 且按钮无处可去。主窗 = getAllWindows 首个（主窗先建不变式，与
 *  被控面 ui:* 的 findMainWindow 同款取法）；主窗缺失 / 已销毁为降级态，
 *  不抛（待审阅状态仍可在 Hook 页看到） */
export function sendToMainWindow(channel: string, payload: unknown): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}
