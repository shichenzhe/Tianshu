/**
 * Hook 渲染层事件监听（HK 批，spec §5.3 / §5.9）：主进程广播的 hooks:pending
 * （待审阅提示——toast 带「去审阅」直达设置 Hook 页）与 hooks:systemMessage
 * （Stop 续跑上限、continue:false 说明、hook 的 systemMessage）。注册于
 * main.tsx（ui-drive-listener 同款先例：React 外单次注册无生命周期；事件仅发
 * 主窗，文件窗共用入口注册也不会收到）。载荷 typeof 复核——主进程未验型的
 * 值不透传给 toast。
 */
import { toast } from "sonner";

import i18n from "@/i18n";
import { useSettingsUiStore } from "@/domains/app-settings/store/settings-ui.store";
import { on } from "@/lib/ipc";

export function initHookEvents(): () => void {
  const offPending = on("hooks:pending", (_event, ...args) => {
    const count = (args[0] as { count?: unknown } | undefined)?.count;
    if (typeof count !== "number" || count <= 0) {
      return;
    }
    toast(i18n.t("settings:hooks.pendingToast", { count }), {
      action: {
        label: i18n.t("settings:hooks.goReview"),
        onClick: () => useSettingsUiStore.getState().openSettings("hooks"),
      },
    });
  });
  const offSystem = on("hooks:systemMessage", (_event, ...args) => {
    const message = (args[0] as { message?: unknown } | undefined)?.message;
    if (typeof message === "string" && message.trim() !== "") {
      toast(message);
    }
  });
  return () => {
    offPending();
    offSystem();
  };
}
