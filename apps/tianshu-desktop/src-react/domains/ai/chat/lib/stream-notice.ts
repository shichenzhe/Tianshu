/**
 * 流式 notice chunk → 渲染层提示（会话压缩加固批 1，CH5）：主进程在自动
 * 压缩失败 / 被停止 / 压缩无效 / 手动压缩失败时下发 `{ type: "notice" }`
 * chunk（经既有流式通道原样透传——本地 IPC、远程主机、中继同一条路），
 * 此处按 code 出 toast：标题 chat:notices.<code>；详情行 = 失败类的原因
 * chat:notices.reasons.<reason> 与原始错误 detail（依次换行），或出路提示
 * chat:notices.hints.*；色调取 chunk 的 level。不在 CHAT_NOTICE_CODES 里的
 * 码（对端版本更新）不弹。notice 不改变流状态（流态收尾归 error / finish
 * 分支）。文案键与词表的覆盖由 tests/ai/chat-error-codes.test.ts 双向守护。
 */
import type { TFunction } from "i18next";
import { toast } from "sonner";
import {
  CHAT_NOTICE_CODES,
  COMPACTION_FAILURE_REASONS,
  type ChatNoticeCode,
  type ChatStreamChunk,
} from "@tianshu/protocol";

export type NoticeChunk = Extract<ChatStreamChunk, { type: "notice" }>;

/** 某个提示码的详情行来源（调用方过滤空白后依次换行拼接） */
type DetailLines = (
  chunk: NoticeChunk,
  t: TFunction,
) => Array<string | undefined>;

/** 失败原因行：reason 在场且是已知原因才有——未知原因（对端版本更新）
 *  不出现裸码 */
function reasonLine(chunk: NoticeChunk, t: TFunction): string | undefined {
  const known = (COMPACTION_FAILURE_REASONS as readonly string[]).includes(
    chunk.reason ?? "",
  );
  return known ? t(`chat:notices.reasons.${chunk.reason}`) : undefined;
}

/** 失败类（自动 / 手动）：原因行在前、原始错误行在后 */
const failureLines: DetailLines = (chunk, t) => [
  reasonLine(chunk, t),
  chunk.detail,
];

/** 各提示码的详情行来源：失败类 = 原因 + 原始错误；被停止 / 压缩无效 =
 *  出路提示（Record 按 ChatNoticeCode 取全——新增提示码不给出路即编译期报错） */
const DETAIL_LINES: Record<ChatNoticeCode, DetailLines> = {
  AUTO_COMPACT_FAILED: failureLines,
  COMPACT_FAILED: failureLines,
  AUTO_COMPACT_STOPPED: (_chunk, t) => [t("chat:notices.hints.resume")],
  AUTO_COMPACT_INEFFECTIVE: (_chunk, t) => [
    t("chat:notices.hints.ineffective"),
  ],
};

/** 详情 = 详情行的非空白项依次换行；一行都没有返回 undefined（toast 不带详情） */
function descriptionOf(chunk: NoticeChunk, t: TFunction): string | undefined {
  const lines = DETAIL_LINES[chunk.code](chunk, t).filter(
    (line): line is string => line !== undefined && line.trim() !== "",
  );
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/** notice → toast 素材；不在 CHAT_NOTICE_CODES 里的码（对端版本更新）返回 null */
export function noticeToastParts(
  chunk: NoticeChunk,
  t: TFunction,
): {
  tone: "info" | "warning" | "error";
  title: string;
  description?: string;
} | null {
  if (!(CHAT_NOTICE_CODES as readonly string[]).includes(chunk.code)) {
    return null;
  }
  return {
    tone: chunk.level,
    title: t(`chat:notices.${chunk.code}`),
    description: descriptionOf(chunk, t),
  };
}

/** 按 notice 出 toast：色调取 level；详情在场才带第二参 */
export function showStreamNotice(chunk: NoticeChunk, t: TFunction): void {
  const parts = noticeToastParts(chunk, t);
  if (!parts) {
    return;
  }
  if (parts.description === undefined) {
    toast[parts.tone](parts.title);
  } else {
    toast[parts.tone](parts.title, { description: parts.description });
  }
}
