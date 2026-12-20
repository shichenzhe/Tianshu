// @vitest-environment node
/**
 * 主进程事件桥 hooks.notice 转发（HK 批 3 Task 7，裁定 R81）：无头端 hook 门面
 * 的提示（待审阅计数 / hook 的 systemMessage）经 server:event:<connId> 合并
 * 通道到达渲染层——本地 hooks:pending / hooks:systemMessage 两个 IPC 事件的
 * 远程对应。注册表替身沿 uitest-notify.test stubRegistry 先例：只观测事件
 * 出口，不起真连接。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const webContentsSend = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({
  BrowserWindow: {
    getAllWindows: vi.fn(() => [{ webContents: { send: webContentsSend } }]),
  },
  ipcMain: { handle: vi.fn() },
  app: { isPackaged: false },
}));
vi.mock("../../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// connections 链入 prisma-client（模块级 app.isPackaged + PrismaClient 建连）
// ——接线测试只需注册表类型面，option 三操作内存替身（同款先例）
const prismaStub = vi.hoisted(() => ({
  option: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
}));
vi.mock("../../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import type { ConnectionRegistry } from "../../../electron/domains/console/connections";
import { registerServerIpc } from "../../../electron/domains/console/ipc";

/** 注册表替身：捕获 eventSink + request 观测「只转发不请求」 */
function stubRegistry(): {
  registry: ConnectionRegistry;
  setEventSink: ReturnType<typeof vi.fn>;
  request: ReturnType<typeof vi.fn>;
} {
  const setEventSink = vi.fn();
  const request = vi.fn();
  return {
    registry: { setEventSink, request } as unknown as ConnectionRegistry,
    setEventSink,
    request,
  };
}

function sinkOf(setEventSink: ReturnType<typeof vi.fn>) {
  return setEventSink.mock.calls[0][0] as (
    connId: string,
    event: unknown,
  ) => void;
}

beforeEach(() => {
  webContentsSend.mockReset();
});

describe("registerServerIpc 事件桥：hooks.notice", () => {
  it("pending 帧广播到 server:event:<connId>（载荷原样），不触发请求", () => {
    const { registry, setEventSink, request } = stubRegistry();
    registerServerIpc(registry);
    const event = {
      type: "hooks.notice",
      payload: { kind: "pending", count: 2 },
    };
    sinkOf(setEventSink)("conn-9", event);
    expect(webContentsSend).toHaveBeenCalledWith("server:event:conn-9", event);
    // 提示面纯渲染层消费——主进程无消费链
    expect(request).not.toHaveBeenCalled();
  });

  it("systemMessage 帧同样转发（带 sessionId 时原样）", () => {
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    const event = {
      type: "hooks.notice",
      payload: { kind: "systemMessage", message: "续跑已达上限", sessionId: 7 },
    };
    sinkOf(setEventSink)("conn-9", event);
    expect(webContentsSend).toHaveBeenCalledWith("server:event:conn-9", event);
  });
});
