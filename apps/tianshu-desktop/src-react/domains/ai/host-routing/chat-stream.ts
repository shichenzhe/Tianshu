/**
 * 聊天流事件路由（HD 批，spec §2.3）：本地 chat:stream:<sessionId> 与
 * 远程 server:chunk:<connId>:<sessionId> 的统一订阅面（api 内路由）。
 */
import { on } from "@/lib/ipc";
import { routeSubscribe } from "./host-route";
import type { ChatStreamChunk } from "@tianshu/protocol";

/**
 * 订阅会话流式 chunk（ChatApi.on 内部用）——本地主机走 chat:stream 动态
 * 通道；远程主机走 server:chunk 通道（载荷同为 ChatStreamChunk）。
 * on 回调为 Electron 签名 (event, chunk)——两分支统一跳过 event 取 chunk。
 *
 * 远程分支兼订 server:event:<connId> 合并事件通道（resumeTurn 远程化批
 * Task 4 消费端接线，T3 review Ruling）：远程流 202 受理后早期失败不经
 * invoke 拒绝（send/regenerate/editResend/resumeTurn 同形），runner 抛错
 * 以 session.error 事件帧必达（{sessionId, code, message}）——此前无渲染
 * 消费端，toast 不弹、流态悬挂至切会话。此处按 sessionId 过滤后合成
 * ChatStreamChunk error 帧经同一监听转发——use-chat-send 既有 error chunk
 * 消费端零改动收口（endStream 清流态 + invalidate messages + 恢复标记重拉
 * + code 映射 i18n toast）。本会话帧过滤/他帧型丢弃在订阅闭包内收口；
 * 卸载双通道齐退订。
 */
export function onChatStream(
  sessionId: number,
  cb: (chunk: ChatStreamChunk) => void,
): () => void {
  const wrapped = (payload: unknown) => cb(payload as ChatStreamChunk);
  return routeSubscribe(
    (listener) =>
      on(
        `chat:stream:${sessionId}` as never,
        ((_event: unknown, chunk: unknown) => listener(chunk)) as never,
      ),
    (connId, listener) => {
      const offChunk = on(
        `server:chunk:${connId}:${sessionId}` as never,
        ((_event: unknown, chunk: unknown) => listener(chunk)) as never,
      );
      const offEvent = on(
        `server:event:${connId}` as never,
        ((_event: unknown, frame: unknown) => {
          const e = frame as {
            type?: string;
            payload?: { sessionId?: number; code?: string; message?: string };
          } | null;
          if (
            e?.type !== "session.error" ||
            e.payload?.sessionId !== sessionId
          ) {
            return;
          }
          listener({
            type: "error",
            errorCode: e.payload.code ?? "UNKNOWN",
            message: e.payload.message ?? "",
          });
        }) as never,
      );
      return () => {
        offChunk();
        offEvent();
      };
    },
  )(wrapped);
}
