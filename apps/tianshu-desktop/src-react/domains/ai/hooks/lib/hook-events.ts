/**
 * Hook 渲染层事件监听（HK 批，spec §5.3 / §5.9）：主进程的 hooks:pending
 * （待审阅提示——toast 带「去审阅」直达设置 Hook 页）与 hooks:systemMessage
 * （Stop 续跑上限、continue:false 说明、hook 的 systemMessage）。注册于
 * main.tsx（ui-drive-listener 先例：React 外单次注册无生命周期）；事件
 * 只发主窗（修复轮 1，裁定 R65——main.tsx 是所有窗口的共用入口，文件窗注册
 * 的监听收不到事件）。载荷 typeof 复核——主进程未验型的值不透传给 toast。
 * 远程主机（HK 批 3，裁定 R81）：无头端提示经 server:event:<connId> 合并
 * 通道的 hooks.notice 帧到达——订阅绑定当前激活主机的 connId，主机切换经
 * zustand subscribe 感知（旧订阅退订），非激活主机的帧不进本监听；主进程
 * 对该帧同样只发主窗（批 2 R65 的远程同构），文件窗的监听收不到。
 */
import { toast } from "sonner";

import i18n from "@/i18n";
import { useSettingsUiStore } from "@/domains/app-settings/store/settings-ui.store";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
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

/** hooks:pending（本地 IPC 事件与远程帧共用）——计数非正数 / 非数字不弹 */
function showPending(payload: unknown): void {
  const count = (payload as { count?: unknown } | undefined)?.count;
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
}

/** hooks:systemMessage（本地 IPC 事件与远程帧共用）——空白 / 非字符串不弹 */
function showSystemMessage(payload: unknown): void {
  const message = (payload as { message?: unknown } | undefined)?.message;
  if (typeof message === "string" && message.trim() !== "") {
    toast(clampSystemMessage(message));
  }
}

/** 合并通道帧 → 本地两事件的载荷；非 hooks.notice 帧或 kind 未知返回 null */
function noticePayload(frame: unknown): "pending" | "systemMessage" | null {
  const record =
    typeof frame === "object" && frame !== null
      ? (frame as { type?: unknown; payload?: { kind?: unknown } })
      : null;
  if (record?.type !== "hooks.notice") {
    return null;
  }
  const kind = record.payload?.kind;
  return kind === "pending" || kind === "systemMessage" ? kind : null;
}

export function initHookEvents(): () => void {
  const offPending = on("hooks:pending", (_event, ...args) =>
    showPending(args[0]),
  );
  const offSystem = on("hooks:systemMessage", (_event, ...args) =>
    showSystemMessage(args[0]),
  );
  // —— 远程主机（裁定 R81）：订阅当前激活主机的合并通道，主机切换重绑 ——
  let unsubscribeRemote: (() => void) | null = null;
  const bindRemote = (connId: string): void => {
    unsubscribeRemote?.();
    unsubscribeRemote = on(`server:event:${connId}`, (_event, frame) => {
      const payload = (frame as { payload?: unknown } | null)?.payload;
      const kind = noticePayload(frame);
      if (kind === "pending") {
        showPending(payload);
      } else if (kind === "systemMessage") {
        showSystemMessage(payload);
      }
    });
  };
  const syncRemoteBinding = (): void => {
    const host = useHostStore.getState().activeHost;
    if (host.kind === "remote") {
      bindRemote(host.connId);
    } else if (unsubscribeRemote) {
      unsubscribeRemote();
      unsubscribeRemote = null;
    }
  };
  syncRemoteBinding();
  const unsubscribeHost = useHostStore.subscribe(syncRemoteBinding);
  return () => {
    offPending();
    offSystem();
    unsubscribeRemote?.();
    unsubscribeHost();
  };
}
