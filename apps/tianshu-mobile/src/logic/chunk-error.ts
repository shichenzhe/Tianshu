/**
 * 聊天流 error chunk 错码 → i18n 文案（A2 批 Task 6，A1 deferred 清偿：
 * desktop mapIpcError / chat:errors.<code> 映射同族——mobile 流承载为
 * error chunk errorCode，白名单 Record 映射）。码表外错码/缺码回退
 * chunk.message 原文（上游细节原样透传；desktop toast 主文案走映射、
 * description 原文，mobile 单行横幅取映射优先）。i18n t 由调用方注入
 * （纯逻辑不依赖 i18n 单例，memory-error 先例同法）
 */
import type { ChatStreamChunk } from "@tianshu/protocol";

/** 流 error chunk 错码白名单（desktop chat:errors.* 码表的流面交集；
 *  APPROVAL_RESUME_FAILED = 审批决议续跑失败——A2 批 Task 4 起
 *  desktop 恢复行决议 resume 原流失败时的 error chunk 码） */
const CHUNK_ERROR_KEYS: Record<string, string> = {
  APPROVAL_RESUME_FAILED: "chat:approvalResumeFailed",
};

/** error chunk 展示文案：白名单错码映射 i18n，其余原文透传 */
export function describeChunkError(
  chunk: Extract<ChatStreamChunk, { type: "error" }>,
  t: (key: string) => string,
): string {
  const key =
    chunk.errorCode != null ? CHUNK_ERROR_KEYS[chunk.errorCode] : undefined;
  return key != null ? t(key) : chunk.message;
}
