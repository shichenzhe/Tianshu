/**
 * 文本复制 hook（消息操作行/代码块工具条/运行查看器/图运行结果/单节点测试
 * 弹窗共用）：写入剪贴板 + 对勾 1500ms 复位 + 成功/失败 toast（common 命名空间
 * 文案）。写剪贴板前按宿主平台归并换行（Windows → CRLF，见 lib/clipboard-text）
 * ——经 useCopyText 的调用点共用这一处，调用方只管传显示用的 LF 文本；
 * src-react 下另有直接写 navigator.clipboard.writeText 的地方（如
 * MessageItem.tsx、node-run-dialog.tsx），不在这个 helper 的覆盖面内。
 */
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { isWindowsHost, toClipboardText } from "@/lib/clipboard-text";

export function useCopyText(): {
  copied: boolean;
  copyText: (text: string) => Promise<void>;
} {
  const { t } = useTranslation(["common"]);
  const [copied, setCopied] = useState(false);

  const copyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(
          toClipboardText(text, isWindowsHost(navigator.userAgent)),
        );
        setCopied(true);
        toast.success(t("common:copied"));
        window.setTimeout(() => setCopied(false), 1500);
      } catch {
        toast.error(t("common:copyFailed"));
      }
    },
    [t],
  );

  return { copied, copyText };
}
