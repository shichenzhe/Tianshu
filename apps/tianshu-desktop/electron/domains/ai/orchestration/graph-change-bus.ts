/**
 * 图变更广播（工作流列表第 1 批，设计 §5）：图清单或图的最近运行变了，通知
 * 渲染层重取（app 级 registerQueryInvalidation 把它转成 ["orchestration"] 等
 * 前缀失效——开着的列表立刻重取，没开着的不动）。两个发送方：对话里的
 * workflow_write 工具写完图（graph.repo 装配）、运行行的创建与收尾
 * （graph-executor 装配层）；图的 CRUD 响应即回不推（IPC 调用方自失效），
 * 同 automation repo 语义。独立小模块破两个发送方 ↔ 广播的依赖（先例
 * automation-change-bus）。推送尽力而为：拿不到窗口 / 测试环境静默；某个
 * 窗口发送抛错（已销毁）不向调用方抛，也不耽误其余窗口。
 */
import { BrowserWindow } from "electron";
import { GRAPH_CHANGED_EVENT } from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";

/** 图清单变了，或某个图的最近运行变了：向全部窗口发 graphs-changed（不带载荷） */
export function notifyGraphsChanged(): void {
  let windows: BrowserWindow[];
  try {
    windows = BrowserWindow.getAllWindows();
  } catch {
    return; // 测试环境没有 BrowserWindow
  }
  for (const win of windows) {
    try {
      win.webContents.send(GRAPH_CHANGED_EVENT);
    } catch {
      // 窗口已销毁：其余窗口照发
    }
  }
}

/** 运行行创建 / 收尾之后调：子运行（subflow）不是图自己的运行，不发 */
export function notifyGraphRunChanged(triggerType: string): void {
  if (triggerType !== "subflow") {
    notifyGraphsChanged();
  }
}
