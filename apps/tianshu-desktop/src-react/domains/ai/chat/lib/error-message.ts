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

export function mapIpcError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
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
