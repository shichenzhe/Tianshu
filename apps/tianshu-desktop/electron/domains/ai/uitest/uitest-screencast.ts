/**
 * UI 测试（uitest）CDP screencast 观察帧流（T7）：经注入的 CDP 会话
 * 开启 Page.startScreencast（jpeg/1280/70），把 Page.screencastFrame
 * 帧逐帧转发给渲染层并回 ack。零 electron——newCdp 由调用方（T8/T9
 * 薄壳）注入 page.context().newCDPSession(page)。行为契约：
 * - 帧事件先推业务 send（uitest:screencastFrame，业务 sessionId +
 *   jpegBase64），后回 Page.screencastFrameAck——ack 用帧载荷里的
 *   CDP 帧会话 id（非业务 sessionId，注意区分）；ack 失败吞掉防
 *   未处理拒绝；
 * - stop = CDP session detach：先置停止标记再 detach（关掉 detach
 *   期间残余帧的转发窗口），detach 失败吞错、stop 幂等。
 */

/** CDP 会话最小消费面（playwright CDPSession 裁剪） */
export interface CdpSessionLike {
  send(method: string, params?: unknown): Promise<void>;
  on(ev: string, cb: (p: { data: string; sessionId?: string }) => void): void;
  detach(): Promise<void>;
}

/** screencast 启动依赖：newCdp 薄壳注入 + 业务帧转发通道 */
export interface ScreencastDeps {
  newCdp: () => Promise<CdpSessionLike>;
  sessionId: number;
  send: (
    channel: "uitest:screencastFrame",
    payload: { sessionId: number; jpegBase64: string },
  ) => void;
}

/** 帧流停止柄（幂等） */
export interface ScreencastHandle {
  stop: () => Promise<void>;
}

/** Page.startScreencast 固定参数（brief 精确值） */
const SCREENCAST_OPTS = {
  format: "jpeg",
  maxWidth: 1280,
  quality: 70,
} as const;

/** Page.screencastFrame 帧载荷（data 为 base64 jpeg） */
interface ScreencastFrame {
  data: string;
  sessionId?: string;
}

/** 单帧转发：先推渲染层（业务 sessionId + jpegBase64），后以帧载荷
 * 里的 CDP 会话 id 回 ack（fire-and-forget，失败吞掉防未处理拒绝） */
function makeFrameForwarder(
  cdp: CdpSessionLike,
  deps: Pick<ScreencastDeps, "sessionId" | "send">,
): (frame: ScreencastFrame) => void {
  return (frame) => {
    deps.send("uitest:screencastFrame", {
      sessionId: deps.sessionId,
      jpegBase64: frame.data,
    });
    void cdp
      .send("Page.screencastFrameAck", { sessionId: frame.sessionId })
      .catch(() => {});
  };
}

/** 开启 screencast 帧流：注册帧监听 → Page.startScreencast；返回
 * stop 柄（detach 收口，幂等吞错） */
export async function startScreencast(
  deps: ScreencastDeps,
): Promise<ScreencastHandle> {
  const cdp = await deps.newCdp();
  let stopped = false;
  const forwardFrame = makeFrameForwarder(cdp, deps);
  cdp.on("Page.screencastFrame", (frame) => {
    if (!stopped) forwardFrame(frame);
  });
  await cdp.send("Page.startScreencast", SCREENCAST_OPTS);
  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await cdp.detach().catch(() => {});
    },
  };
}
