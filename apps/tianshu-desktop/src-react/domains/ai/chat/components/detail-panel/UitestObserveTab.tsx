/**
 * 会话右栏「测试观察」tab（uitest T13）：订阅 uitest:screencastFrame
 * （主进程全窗广播，uitest-screencast CDP screencast 帧流逐帧转发），
 * payload.sessionId 匹配本 tab 会话才采纳，渲染最新帧 <img>（旧帧直接
 * 替换——screencast 帧自洽完整，无需排队）。tab 无负载字段（帧经事件
 * 来，detail-panel.store 不存帧）；无帧空态文案；卸载退订（FilePreview
 * 事件模式：window.ipcRenderer?.on 返回 off，cleanup 调用）。
 * 二期 T4 守卫（Review Focus 5 二义隔离）：帧目标二选一后，runId 帧
 * （重放观察，payload.sessionId 为 undefined）在此被天然拒绝——重放
 * 实时画面只进 uitest 页 RunDetail 观察区，会话 tab 永不渲染。
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** uitest:screencastFrame 帧载荷（electron uitest-screencast 契约：
 *  sessionId/runId 二者恰一，本 tab 只认 sessionId 帧） */
interface ScreencastFramePayload {
  sessionId?: number;
  runId?: number;
  jpegBase64: string;
}

interface UitestObserveTabProps {
  sessionId: number;
}

export default function UitestObserveTab({ sessionId }: UitestObserveTabProps) {
  const { t } = useTranslation(["chat"]);
  const [jpegBase64, setJpegBase64] = useState<string | null>(null);

  useEffect(() => {
    // listener 签名 (event, ...args)（ipc-channels 白名单通道直发无 token），
    // 帧载荷取 args[0] 收窄（FilePreview fileChanged 同口径）；严格相等守卫
    // 兼拒他会话帧与 runId 帧（payload.sessionId undefined ≠ 数字 sessionId）
    const handler = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as ScreencastFramePayload | undefined;
      if (payload?.sessionId !== sessionId) return;
      setJpegBase64(payload.jpegBase64);
    };
    const off = window.ipcRenderer?.on("uitest:screencastFrame", handler);
    return () => off?.();
  }, [sessionId]);

  if (!jpegBase64) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
        {t("chat:detailPanel.uitestObserveWaiting")}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-hidden">
      <img
        alt={t("chat:detailPanel.uitestObserve")}
        className="max-h-full max-w-full object-contain"
        src={`data:image/jpeg;base64,${jpegBase64}`}
      />
    </div>
  );
}
