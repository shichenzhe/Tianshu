/**
 * uitest-screencast 单测（T7）：CDP Page.startScreencast 观察帧流——
 * start 参数逐字（jpeg/1280/70）；帧事件先推业务 send（业务 sessionId +
 * jpegBase64）后回 ack（ack 用帧载荷里的 CDP 帧会话 id，非业务
 * sessionId）；stop=detach 幂等且吞错；stop 后残余帧不再转发。
 * 二期 T4：帧目标扩 runId 维度（重放观察区）——sessionId/runId 二者恰一，
 * 入口校验双缺/双供皆拒（不开 CDP 会话）；runId 帧载荷不含 sessionId 键。
 * CdpSessionLike 全 mock（帧事件经 on 记录的回调同步触发）。
 */
import { describe, expect, it, vi } from "vitest";

import {
  startScreencast,
  type CdpSessionLike,
} from "../../electron/domains/ai/uitest/uitest-screencast";

/** 帧载荷形状（与 CdpSessionLike on 回调参数一致） */
type FramePayload = { data: string; sessionId?: string };

/** mock CDP 会话：send/detach 记调用，on 记帧回调供 emitFrame 触发 */
function makeCdpMock(opts: { detachImpl?: () => Promise<void> } = {}) {
  const frameHandlers: Array<(p: FramePayload) => void> = [];
  const send = vi.fn(async (_method: string, _params?: unknown) => {});
  const detach = vi.fn(opts.detachImpl ?? (async () => {}));
  const cdp: CdpSessionLike = {
    send,
    detach,
    on: vi.fn((ev: string, cb: (p: FramePayload) => void) => {
      if (ev === "Page.screencastFrame") frameHandlers.push(cb);
    }),
  };
  return {
    cdp,
    send,
    detach,
    /** 同步触发全部已注册帧回调（模拟 CDP Page.screencastFrame 事件） */
    emitFrame(frame: FramePayload) {
      for (const handler of frameHandlers) handler(frame);
    },
  };
}

/** deps harness：newCdp 注入 mock 会话 + 业务 send 记调用（帧目标二选一：
 *  会话观察 sessionId=5 / 重放观察 runId） */
function makeDeps(
  mock: ReturnType<typeof makeCdpMock>,
  target: { sessionId: number } | { runId: number },
) {
  const forward = vi.fn(
    (
      _channel: "uitest:screencastFrame",
      _payload: { sessionId?: number; runId?: number; jpegBase64: string },
    ) => {},
  );
  const newCdp = vi.fn(async () => mock.cdp);
  const deps =
    "sessionId" in target
      ? { newCdp, sessionId: target.sessionId, send: forward }
      : { newCdp, runId: target.runId, send: forward };
  return { deps, newCdp, forward };
}

describe("startScreencast 帧流", () => {
  it("start：CDP send 收到 Page.startScreencast 且参数逐字", async () => {
    const mock = makeCdpMock();
    const { deps, newCdp } = makeDeps(mock, { sessionId: 5 });

    await startScreencast(deps);

    expect(newCdp).toHaveBeenCalledTimes(1);
    expect(mock.send).toHaveBeenCalledWith("Page.startScreencast", {
      format: "jpeg",
      maxWidth: 1280,
      quality: 70,
    });
    expect(mock.send).toHaveBeenCalledTimes(1);
  });

  it("帧事件：业务 send 收 {sessionId, jpegBase64}，ack 用帧载荷 sessionId 且在 send 之后", async () => {
    const mock = makeCdpMock();
    const { deps, forward } = makeDeps(mock, { sessionId: 5 });
    const handle = await startScreencast(deps);

    mock.emitFrame({ data: "Zg==", sessionId: "CDP-FRAME-9" });

    expect(forward).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledWith("uitest:screencastFrame", {
      sessionId: 5,
      jpegBase64: "Zg==",
    });
    // ack 用帧载荷里的 CDP 会话 id（字符串），不是业务 sessionId（数字）
    const ackIndex = mock.send.mock.calls.findIndex(
      ([method]) => method === "Page.screencastFrameAck",
    );
    expect(ackIndex).toBeGreaterThanOrEqual(0);
    expect(mock.send.mock.calls[ackIndex]).toEqual([
      "Page.screencastFrameAck",
      { sessionId: "CDP-FRAME-9" },
    ]);
    // 契约顺序：先推渲染层，后 ack
    const ackOrder = mock.send.mock.invocationCallOrder[ackIndex];
    expect(forward.mock.invocationCallOrder[0]).toBeLessThan(ackOrder);
    expect(handle).toHaveProperty("stop");
  });

  it("stop：detach 被调且 stop 幂等（重复 stop 只 detach 一次）", async () => {
    const mock = makeCdpMock();
    const { deps } = makeDeps(mock, { sessionId: 5 });
    const handle = await startScreencast(deps);

    await handle.stop();
    await handle.stop();

    expect(mock.detach).toHaveBeenCalledTimes(1);
  });

  it("stop 后残余帧不再转发（业务 send 与 ack 均不再调用）", async () => {
    const mock = makeCdpMock();
    const { deps, forward } = makeDeps(mock, { sessionId: 5 });
    const handle = await startScreencast(deps);

    mock.emitFrame({ data: "YQ==", sessionId: "CDP-FRAME-1" });
    expect(forward).toHaveBeenCalledTimes(1);
    expect(
      mock.send.mock.calls.filter(([m]) => m === "Page.screencastFrameAck"),
    ).toHaveLength(1);

    await handle.stop();
    mock.emitFrame({ data: "Yg==", sessionId: "CDP-FRAME-2" });

    expect(forward).toHaveBeenCalledTimes(1);
    expect(
      mock.send.mock.calls.filter(([m]) => m === "Page.screencastFrameAck"),
    ).toHaveLength(1);
  });

  it("detach reject → stop 不抛（吞错）", async () => {
    const mock = makeCdpMock({
      detachImpl: async () => {
        throw new Error("Session already detached");
      },
    });
    const { deps } = makeDeps(mock, { sessionId: 5 });
    const handle = await startScreencast(deps);

    await expect(handle.stop()).resolves.toBeUndefined();
    expect(mock.detach).toHaveBeenCalledTimes(1);
  });
});

describe("runId 帧维度与二选一校验（二期 T4 重放观察）", () => {
  it("runId 帧：业务 send 收 {runId, jpegBase64}（无 sessionId 键），ack 照常", async () => {
    const mock = makeCdpMock();
    const { deps, forward } = makeDeps(mock, { runId: 9 });

    await startScreencast(deps);
    mock.emitFrame({ data: "Zg==", sessionId: "CDP-FRAME-1" });

    expect(forward).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledWith("uitest:screencastFrame", {
      runId: 9,
      jpegBase64: "Zg==",
    });
    const ackIndex = mock.send.mock.calls.findIndex(
      ([method]) => method === "Page.screencastFrameAck",
    );
    expect(ackIndex).toBeGreaterThanOrEqual(0);
    expect(mock.send.mock.calls[ackIndex]).toEqual([
      "Page.screencastFrameAck",
      { sessionId: "CDP-FRAME-1" },
    ]);
  });

  it("sessionId 帧载荷不含 runId 键（互斥不变式）", async () => {
    const mock = makeCdpMock();
    const { deps, forward } = makeDeps(mock, { sessionId: 5 });

    await startScreencast(deps);
    mock.emitFrame({ data: "QQ==", sessionId: "CDP-FRAME-2" });

    expect(forward).toHaveBeenCalledWith("uitest:screencastFrame", {
      sessionId: 5,
      jpegBase64: "QQ==",
    });
    const payload = vi.mocked(forward).mock.calls[0][1];
    expect(payload).not.toHaveProperty("runId");
  });

  it("二选一校验：sessionId/runId 双缺 → 抛错且不开 CDP 会话", async () => {
    const mock = makeCdpMock();
    const newCdp = vi.fn(async () => mock.cdp);
    const deps = { newCdp, send: vi.fn() };

    await expect(startScreencast(deps as never)).rejects.toThrow("二选一");
    expect(newCdp).not.toHaveBeenCalled();
  });

  it("二选一校验：sessionId/runId 双供同样拒绝", async () => {
    const mock = makeCdpMock();
    const newCdp = vi.fn(async () => mock.cdp);
    const deps = { newCdp, sessionId: 5, runId: 9, send: vi.fn() };

    await expect(startScreencast(deps as never)).rejects.toThrow("二选一");
    expect(newCdp).not.toHaveBeenCalled();
  });
});
