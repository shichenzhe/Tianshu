/**
 * 试运行失败的三路分流（工作流列表第 2 批，自 GraphTestRunDialog 的 handleRun
 * 原样挪出）：编辑器的试运行弹窗与列表页的运行抽屉共用。原因先经 unwrapIpcError
 * 去掉 Electron invoke 拒绝时包在外面的调用串（`Error invoking remote method
 * '<通道>': Error: …`），再按码分流。
 */
import { unwrapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { RunText } from "./graph-run-input";

/** 在途互斥（主进程抛 GRAPH_ALREADY_RUNNING）：调用方据此禁掉「运行」并提示 */
export function isAlreadyRunningError(e: unknown): boolean {
  return unwrapIpcError(e).includes("GRAPH_ALREADY_RUNNING");
}

/** 试运行失败三路分流：GRAPH_ALREADY_RUNNING / WORKSPACE_NOT_FOUND / 其余带原因 */
export function mapRunTestError(e: unknown, t: RunText): string {
  const message = unwrapIpcError(e);
  if (message.includes("GRAPH_ALREADY_RUNNING")) {
    return t("chat:orchestration.testRun.alreadyRunning");
  }
  if (message.includes("WORKSPACE_NOT_FOUND")) {
    return t("chat:orchestration.testRun.workspaceMissing");
  }
  return t("chat:orchestration.testRun.failed", { message });
}
