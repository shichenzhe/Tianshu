// relay 链路成员身份——桌面侧帧构造参数面（团队批 2026-11-28 Task 4，
// R51/R58 前置）：RelayTransport 构造可选 `memberAk`（连接配置携带，T5
// 注册表接线）——request 发的 req 帧携带 `memberAk` 字段；参数缺省帧不带
// 键（旧被控端忽略未知字段无害，两向降级零噪音）。
// relay 桩用 ws WebSocketServer（relay-ak.test.ts 同款，零真 relay 依赖
// ——真 relay 面 relay-transport.test.ts 已覆盖）：对 req 回固定 res 供
// request 落定，帧内容即桩所记 wire 原文断言。
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";

vi.mock("../../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { RelayTransport } from "../../../electron/domains/console/relay-transport";

const RELAY_TOKEN = "relay-token";

interface TrackedConn {
  frames: Array<Record<string, unknown>>;
  waitForFrame(
    predicate: (frame: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
}

async function startFakeRelay() {
  const conns: TrackedConn[] = [];
  const sockets: import("ws").WebSocket[] = [];
  // 监听显式绑 127.0.0.1（= 客户端拨号的地址）：macOS 上缺省的双栈通配监听可以与
  // 别的进程的 127.0.0.1 监听共用同一个端口号而被接管，全量并行时偶发首连失败
  // 即此（2026-12-21 挂账清偿批 4，裁定 R210 / R213）
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  wss.on("connection", (ws) => {
    sockets.push(ws);
    const frames: Array<Record<string, unknown>> = [];
    const pending: {
      predicate: (frame: Record<string, unknown>) => boolean;
      resolve: (frame: Record<string, unknown>) => void;
      timer: ReturnType<typeof setTimeout>;
    }[] = [];
    ws.on("message", (raw) => {
      const frame = JSON.parse(String(raw)) as Record<string, unknown>;
      frames.push(frame);
      // req 帧回固定 res（starter 包装体）供 request 落定
      if (frame.kind === "req") {
        ws.send(
          JSON.stringify({
            kind: "res",
            id: frame.id,
            status: 200,
            body: { code: "2000", success: true, data: null, message: "ok" },
          }),
        );
      }
      const index = pending.findIndex((item) => item.predicate(frame));
      if (index >= 0) {
        const [item] = pending.splice(index, 1);
        clearTimeout(item.timer);
        item.resolve(frame);
      }
    });
    conns.push({
      frames,
      waitForFrame(predicate, timeoutMs = 4000) {
        const hit = frames.find(predicate);
        if (hit) return Promise.resolve(hit);
        return new Promise((resolve, reject) => {
          pending.push({
            predicate,
            resolve,
            timer: setTimeout(
              () =>
                reject(
                  new Error(
                    `waitForFrame 超时，已收帧: ${JSON.stringify(frames)}`,
                  ),
                ),
              timeoutMs,
            ),
          });
        });
      },
    });
  });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const address = wss.address() as { port: number };
  return {
    url: `ws://127.0.0.1:${address.port}/ws`,
    conns,
    async close() {
      // 先硬断服务端 socket：transport 未关时 wss.close() 会挂住
      for (const socket of sockets) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

const transports: RelayTransport[] = [];

function newTransport(
  relayUrl: string,
  options: Record<string, unknown> = {},
): RelayTransport {
  const transport = new RelayTransport({
    relayUrl,
    relayToken: RELAY_TOKEN,
    connectionId: "conn-member",
    // 握手超时注入缩短（桩不应答 hello——auto 降级明文承载即发帧）
    e2eHandshakeTimeoutMs: 50,
    requestTimeoutMs: 2000,
    ...options,
  });
  transports.push(transport);
  return transport;
}

afterEach(() => {
  for (const transport of transports) transport.close();
  transports.length = 0;
});

describe("RelayTransport 帧构造成员身份参数面（memberAk）", () => {
  it("构造带 memberAk → req 帧携带字段；res 按 id 配对照常", async () => {
    const relay = await startFakeRelay();
    try {
      const transport = newTransport(relay.url, { memberAk: "tsm-xyz" });
      await vi.waitFor(() => expect(transport.state).toBe("connected"));
      const res = await transport.request("POST", "session/query", {
        page: 1,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ code: "2000", success: true });

      const req = await relay.conns[0].waitForFrame(
        (f) => f.kind === "req" && f.path === "session/query",
      );
      expect(req).toMatchObject({
        kind: "req",
        method: "POST",
        memberAk: "tsm-xyz",
        body: { page: 1 },
      });
    } finally {
      await relay.close();
    }
  });

  it("构造不带 memberAk（缺省）→ req 帧无该键（旧被控端零噪音）", async () => {
    const relay = await startFakeRelay();
    try {
      const transport = newTransport(relay.url);
      await vi.waitFor(() => expect(transport.state).toBe("connected"));
      await transport.request("GET", "info");
      const req = await relay.conns[0].waitForFrame(
        (f) => f.kind === "req" && f.path === "info",
      );
      expect("memberAk" in req).toBe(false);
    } finally {
      await relay.close();
    }
  });

  it("memberAk 空串归缺省 → req 帧无该键（与未注册连接同形）", async () => {
    const relay = await startFakeRelay();
    try {
      const transport = newTransport(relay.url, { memberAk: "" });
      await vi.waitFor(() => expect(transport.state).toBe("connected"));
      await transport.request("GET", "info");
      const req = await relay.conns[0].waitForFrame(
        (f) => f.kind === "req" && f.path === "info",
      );
      expect("memberAk" in req).toBe(false);
    } finally {
      await relay.close();
    }
  });
});
