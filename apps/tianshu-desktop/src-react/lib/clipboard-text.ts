/**
 * 写进系统剪贴板的文本（并行汇合批 4，原在 orchestration/lib）：Windows 的换行
 * 是 CRLF——LF 文本粘进只认 CRLF 的编辑器（旧版记事本一类）会挤成一行。界面
 * 显示仍用 LF，只有写剪贴板时转换。调用方是 chat/hooks/use-copy-text——经
 * useCopyText 的调用点写剪贴板都走这里，本 helper 没有第二个调用方；
 * src-react 下另有直接写 navigator.clipboard.writeText 的地方（如
 * MessageItem.tsx、node-run-dialog.tsx），不经它、也不在这个 helper 的
 * 覆盖面内。
 */

/** 按目标平台给换行：Windows 把换行统一成 CRLF，其他平台原样 */
export function toClipboardText(text: string, windows: boolean): string {
  return windows ? text.replace(/\r?\n/g, "\r\n") : text;
}

/** 运行环境是不是 Windows（Electron 渲染进程的 UA 带 Windows） */
export function isWindowsHost(userAgent: string): boolean {
  return /Windows/i.test(userAgent);
}
