/**
 * 会话记录 IPC 通道（TR 批，spec 2026-12-19 §4.6）：显示 / 导出 / 导入三项
 * 仅本地主机可用——远程态由渲染层入口提示（TRANSCRIPT_LOCAL_ONLY），不走
 * 本通道。对话框交互只在本文件；业务在 session-transcript.ts；门面以错误
 * 码拒绝，渲染层经 mapIpcError 映射文案。取消对话框一律返回 null（静默）。
 */
import { dialog } from "electron";
import { handleUser } from "../../../commons/ipc-user";
import { sessionTranscripts } from "./session-transcript";
import type { SessionRecord } from "../../../../src-react/domains/ai/api/session.api";

const JSONL_FILTER = [{ name: "JSONL", extensions: ["jsonl"] }];

/** 显示：在系统文件管理器中定位会话记录文件 */
async function revealTranscript(
  _event: unknown,
  userId: number,
  sessionId: number,
): Promise<void> {
  await sessionTranscripts().reveal(sessionId, userId);
}

/** 导出：先取缺省文件名（同时完成归属校验与 await 同步），确认后落盘并回传路径 */
async function exportTranscript(
  _event: unknown,
  userId: number,
  sessionId: number,
): Promise<string | null> {
  const service = sessionTranscripts();
  const fileName = await service.exportFileName(sessionId, userId);
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: fileName,
    filters: JSONL_FILTER,
  });
  if (canceled || !filePath) {
    return null;
  }
  await service.exportToFile(sessionId, userId, filePath);
  return filePath;
}

/** 导入：选文件后按工作空间重建活链为新会话 */
async function importTranscript(
  _event: unknown,
  userId: number,
  workspaceId: number,
): Promise<SessionRecord | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: JSONL_FILTER,
  });
  if (canceled || filePaths.length === 0) {
    return null;
  }
  return sessionTranscripts().importFromFile(userId, workspaceId, filePaths[0]);
}

let registered = false;

/** 进程内幂等注册（SessionRepository.registerIpcHandlers 调用） */
export function registerSessionTranscriptIpc(): void {
  if (registered) {
    return;
  }
  registered = true;
  handleUser("session:transcriptReveal", revealTranscript);
  handleUser("session:transcriptExport", exportTranscript);
  handleUser("session:transcriptImport", importTranscript);
}
