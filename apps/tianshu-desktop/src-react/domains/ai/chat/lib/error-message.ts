/**
 * IPC 业务错误码 → i18n 文案
 * 主进程约定：业务错误 throw new Error(CODE)（Electron invoke 拒绝时仅保留 message），
 * 渲染端统一经此映射；不在码表内的消息原样透传（如上游/系统错误）
 * 词表单源 @tianshu/protocol（2026-12-02 收敛，此前本地手抄两组数组；
 * i18n 覆盖由 tests/ai/chat-error-codes.test.ts 双向守护）
 */
import i18n from "@/i18n";
import {
  CHAT_BIZ_ERROR_CODES,
  CHAT_BIZ_PREFIXED_ERROR_CODES,
} from "@tianshu/protocol";

const PREFIX_SEPARATOR = ": ";

/** Electron invoke 拒绝包装：handler 抛错后渲染层拿到的 message 形如
 *  `Error invoking remote method '<通道>': Error: <原消息>`（preload 的 invoke
 *  直通不剥）——不剥壳则码表精确匹配落空，用户看到原始包装串 */
const INVOKE_WRAPPER_RE = /^Error invoking remote method '[^']*': (?:Error: )?/;

/** Electron invoke 拒绝 → 去壳后的原消息（mapIpcError 与 isHookPromptBlocked
 *  同一口径） */
export function unwrapIpcError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(INVOKE_WRAPPER_RE, "");
}

export function mapIpcError(e: unknown): string {
  const message = unwrapIpcError(e);
  if ((CHAT_BIZ_ERROR_CODES as readonly string[]).includes(message)) {
    return i18n.t(`chat:errors.${message}`);
  }
  const prefixed = (CHAT_BIZ_PREFIXED_ERROR_CODES as readonly string[]).find(
    (code) => message.startsWith(`${code}${PREFIX_SEPARATOR}`),
  );
  if (prefixed) {
    // 尾参 detail 作为插值传入：文案含 {{detail}} 才呈现（如坏行行号）；
    // 既有前缀码文案不含该变量，多传无害
    return i18n.t(`chat:errors.${prefixed}`, {
      detail: message.slice(prefixed.length + PREFIX_SEPARATOR.length),
    });
  }
  return message;
}

/** 流式 error chunk 里不走通用 toast 的码：HOOK_PROMPT_BLOCKED 的错误气泡与
 *  草稿回填走 ChatPane handleSend 的 reject 链（mapIpcError 前缀码插值理由）——
 *  本地主机下此处再弹即重复；远程主机的 send 不会因拦截 reject（202 即受理，
 *  拦截只经流内 chunk 到达，裁定 R80），由 use-chat-send 在本谓词之前用
 *  hookPromptBlockedMessage 弹同款文案（草稿不回填） */
export function isStreamErrorToastSuppressed(
  errorCode: string | undefined,
): boolean {
  return errorCode === "HOOK_PROMPT_BLOCKED";
}

/** 流式 error chunk 的 Hook 拦截文案——与本地 send() reject 链同一映射（前缀码
 *  插值理由）。远程主机 send 202 即受理、不因拦截拒绝，拦截只经这条 error
 *  chunk 到达（HK 批 3 远程拦截桥，裁定 R80） */
export function hookPromptBlockedMessage(message: string): string {
  return mapIpcError(new Error(`HOOK_PROMPT_BLOCKED: ${message}`));
}

/** 本地主机的 send 是否因 UserPromptSubmit hook 拦截而拒绝：前缀码
 *  `HOOK_PROMPT_BLOCKED`，detail = 拦截理由。此时用户消息未落库——调用方
 *  据此回填草稿；其它早期失败不在此列（消息可能已落库，回填即重复）。
 *  远程主机的 send 不因拦截拒绝（202 即受理，拦截只经流内 chunk 到达，
 *  裁定 R80），走不到这里 */
export function isHookPromptBlocked(e: unknown): boolean {
  const message = unwrapIpcError(e);
  return (
    message === "HOOK_PROMPT_BLOCKED" ||
    message.startsWith(`HOOK_PROMPT_BLOCKED${PREFIX_SEPARATOR}`)
  );
}
