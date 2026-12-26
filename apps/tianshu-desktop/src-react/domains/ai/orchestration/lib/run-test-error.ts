/**
 * 试运行失败的三路分流（工作流列表第 2 批，自 GraphTestRunDialog 的 handleRun
 * 原样挪出）：编辑器的试运行弹窗与列表页的运行抽屉共用。原因先经 unwrapIpcError
 * 去掉 Electron invoke 拒绝时包在外面的调用串（`Error invoking remote method
 * '<通道>': Error: …`），再按码分流。
 * 续跑失败三路分流（工作流列表第 3 批）：运行历史弹窗、轨迹视图的审批决议
 * 与运行抽屉共用。
 */
import {
  mapIpcError,
  unwrapIpcError,
} from "@/domains/ai/chat/lib/error-message";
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

/** 续跑失败三路分流：GRAPH_ALREADY_RUNNING / WORKSPACE_NOT_FOUND 有专门的文案
 *  （后者是续跑通道独有的现实路径——失败那次运行的工作空间后来被删），其余
 *  （RUN_NOT_RESUMABLE、RUN_NOT_FOUND、GRAPH_NOT_FOUND 等业务码）带原因——原因取
 *  出错的通用映射（chat:errors），没有文案的码至少带着「断点续跑失败」的上下文，
 *  不把原始码单独摆在提示里 */
export function mapResumeError(e: unknown, t: RunText): string {
  const message = unwrapIpcError(e);
  if (message.includes("GRAPH_ALREADY_RUNNING")) {
    return t("chat:orchestration.testRun.alreadyRunning");
  }
  if (message.includes("WORKSPACE_NOT_FOUND")) {
    return t("chat:orchestration.testRun.workspaceMissing");
  }
  return t("chat:orchestration.resumeRun.failed", {
    message: mapIpcError(e),
  });
}
