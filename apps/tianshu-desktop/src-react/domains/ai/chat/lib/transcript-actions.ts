/**
 * 会话记录动作的本地主机守卫（TR 批，审阅 H2 去重）：显示 / 导出 / 导入
 * 仅本地主机可用——远程态点击 toast 提示（TRANSCRIPT_LOCAL_ONLY）并短路；
 * 本地态执行动作，失败经 mapIpcError 映射提示。任务行菜单两项与空间组
 * 「导入会话记录」入口共用（导入入口远程态不渲染，守卫为防御性短路）。
 */
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { mapIpcError } from "./error-message";
import { useHostStore } from "../../host-routing/host.store";

/** 远程态 toast 提示并短路；本地态执行动作、失败映射错误码提示 */
export function useTranscriptGuard() {
  const { t } = useTranslation(["chat"]);
  const remote = useHostStore((s) => s.activeHost.kind !== "local");
  return useCallback(
    (action: () => Promise<unknown>) => {
      if (remote) {
        toast.info(t("chat:errors.TRANSCRIPT_LOCAL_ONLY"));
        return;
      }
      action().catch((e) => toast.error(mapIpcError(e)));
    },
    [remote, t],
  );
}
