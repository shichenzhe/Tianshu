/**
 * Hook 渲染层事件监听（HK 批，spec §5.3 / §5.9）：主进程的 hooks:pending
 * （待审阅提示——toast 带「去审阅」直达设置 Hook 页）与 hooks:systemMessage
 * （Stop 续跑上限、continue:false 说明、hook 的 systemMessage）。注册于
 * main.tsx（ui-drive-listener 同款先例：React 外单次注册无生命周期）；事件
 * 只发主窗（修复轮 1，裁定 R65——main.tsx 是所有窗口的共用入口，文件窗注册
 * 的监听收不到事件）。载荷 typeof 复核——主进程未验型的值不透传给 toast。
 */
import { toast } from "sonner";

import i18n from "@/i18n";
import { useSettingsUiStore } from "@/domains/app-settings/store/settings-ui.store";
import { on } from "@/lib/ipc";

/** 待审阅 toast 固定 id：同一时刻只保留一条并更新计数（审阅 Mi-6） */
const PENDING_TOAST_ID = "hooks:pending";
/** systemMessage toast 截断上限：非阻断错误的输出预览可达 2000 字符（O-9 / R66） */
const SYSTEM_MESSAGE_MAX_CHARS = 300;

/** 截断到上限，超出以省略号结尾（上限内原样） */
function clampSystemMessage(message: string): string {
  return message.length > SYSTEM_MESSAGE_MAX_CHARS
    ? `${message.slice(0, SYSTEM_MESSAGE_MAX_CHARS)}…`
    : message;
}

export function initHookEvents(): () => void {
  const offPending = on("hooks:pending", (_event, ...args) => {
    const count = (args[0] as { count?: unknown } | undefined)?.count;
    // Number.isFinite 拦 NaN（NaN <= 0 为假会放过；ui-drive-listener 先例）
    if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) {
      return;
    }
    toast(i18n.t("settings:hooks.pendingToast", { count }), {
      id: PENDING_TOAST_ID,
      action: {
        label: i18n.t("settings:hooks.goReview"),
        onClick: () => useSettingsUiStore.getState().openSettings("hooks"),
      },
    });
  });
  const offSystem = on("hooks:systemMessage", (_event, ...args) => {
    const message = (args[0] as { message?: unknown } | undefined)?.message;
    if (typeof message === "string" && message.trim() !== "") {
      toast(clampSystemMessage(message));
    }
  });
  return () => {
    offPending();
    offSystem();
  };
}
