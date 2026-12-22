// src-react/domains/ai/uitest/hooks/use-run-observe.ts
/**
 * 运行结果页的实时订阅（DR 批2 Task 5；规格 DR33，裁定 R-21）：从旧详情页
 * 的 useRunObserve（订阅 + 状态合在一起）里拆出来的两个纯订阅 hook，状态
 * 怎么用由页面决定——
 * - useRunFrames：重放实时帧流。只认 payload.runId 等于当前 runId 的帧
 *   （sessionId 帧归会话观察 tab，二义隔离）；返回最新一帧的裸 jpeg
 *   base64（data URL 前缀由 LiveFrame 拼）；runId 变化时清空（防上一个
 *   run 的末帧串到新 run 名下——换 run 的那一拍返回值就是 null，不等
 *   effect）；卸载退订。
 * - useRunStartedFollow：跟着某个用例的新运行。payload.caseId 等于 caseId
 *   且 runId 是数字才回调；caseId 为 null 时不订阅（没有要跟的用例）；
 *   回调走 ref——调用方每次渲染传新闭包也不重新订阅（订阅只随 caseId
 *   重建）；卸载退订。
 * listener 签名 (event, ...args)，载荷取 args[0]（preload 的 webContents
 * .send(channel, payload) 口径，FilePreview / 旧详情页同款）。
 */
import { useEffect, useRef, useState } from "react";
import type { ScreencastFramePayload } from "../api/uitest.api";

/** 收到的一帧，连同它属于哪个 run */
interface ReceivedFrame {
  runId: number;
  jpeg: string;
}

/** 当前 run 的最新一帧（裸 jpeg base64）；没有帧为 null */
export function useRunFrames(runId: number): string | null {
  const [latest, setLatest] = useState<ReceivedFrame | null>(null);

  useEffect(() => {
    // 换 run：上一 run 的帧丢掉——切回旧 run 时不把它早已过时的末帧再翻出来
    setLatest(null);
    const onFrame = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as ScreencastFramePayload | undefined;
      if (payload?.runId !== runId) {
        return;
      }
      setLatest({ runId, jpeg: payload.jpegBase64 });
    };
    const off = window.ipcRenderer?.on("uitest:screencastFrame", onFrame);
    return () => {
      off?.();
    };
  }, [runId]);

  // 帧连同所属 runId 一起存：不是当前 run 的一概不算——换 run 的那一拍
  // 返回值就是 null，旧帧不会在新 run 名下闪一下
  return latest !== null && latest.runId === runId ? latest.jpeg : null;
}

/** 这个用例的下一个运行开始的时刻；回调收到新 runId */
export function useRunStartedFollow(
  caseId: number | null,
  onStarted: (runId: number) => void,
): void {
  const onStartedRef = useRef(onStarted);

  useEffect(() => {
    onStartedRef.current = onStarted;
  });

  useEffect(() => {
    if (caseId === null) return;
    const onRunStarted = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as
        { runId?: number; caseId?: number } | undefined;
      if (payload?.caseId !== caseId || typeof payload.runId !== "number") {
        return;
      }
      onStartedRef.current(payload.runId);
    };
    const off = window.ipcRenderer?.on("uitest:runStarted", onRunStarted);
    return () => {
      off?.();
    };
  }, [caseId]);
}
