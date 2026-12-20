// @vitest-environment node
/**
 * 主进程事件桥 hooks.notice 转发（HK 批 3 Task 7，裁定 R81；修复轮 1——批 2
 * R65 的远程同构）：无头端 hook 门面的提示（待审阅计数 / hook 的
 * systemMessage）经 server:event:<connId> 合并通道到达渲染层——本地
 * hooks:pending / hooks:systemMessage 两个 IPC 事件的远程对应；与本地同款
 * 只发主窗（设置 Hook 页与「去审阅」只挂主窗；文件窗收到会重复弹 toast
 * 且按钮无处可去）。注册表替身沿 uitest-notify.test stubRegistry 先例：只
 * 观测事件出口，不起真连接。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 两扇窗口：首项为主窗（主窗先建不变式），其余为文件窗 */
const windows = vi.hoisted(() => {
  const makeWindow = () => ({
    isDestroyed: vi.fn(() => false),
    webContents: { send: vi.fn() },
  });
  return { main: makeWindow(), file: makeWindow() };
});

vi.mock("electron", () => ({
  BrowserWindow: {
    getAllWindows: vi.fn(() => [windows.main, windows.file]),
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
  windows.main.webContents.send.mockReset();
  windows.file.webContents.send.mockReset();
  windows.main.isDestroyed.mockReturnValue(false);
});

describe("registerServerIpc 事件桥：hooks.notice", () => {
  it("pending 帧只发主窗的 server:event:<connId>（载荷原样），不触发请求", () => {
    const { registry, setEventSink, request } = stubRegistry();
    registerServerIpc(registry);
    const event = {
      type: "hooks.notice",
      payload: { kind: "pending", count: 2 },
    };
    sinkOf(setEventSink)("conn-9", event);
    expect(windows.main.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
    expect(windows.file.webContents.send).not.toHaveBeenCalled();
    // 提示面纯渲染层消费——主进程无消费链
    expect(request).not.toHaveBeenCalled();
  });

  it("systemMessage 帧同样只发主窗（带 sessionId 时原样）", () => {
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    const event = {
      type: "hooks.notice",
      payload: { kind: "systemMessage", message: "续跑已达上限", sessionId: 7 },
    };
    sinkOf(setEventSink)("conn-9", event);
    expect(windows.main.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
    expect(windows.file.webContents.send).not.toHaveBeenCalled();
  });

  it("主窗已销毁：降级不抛，也不回退发给文件窗", () => {
    windows.main.isDestroyed.mockReturnValue(true);
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    expect(() =>
      sinkOf(setEventSink)("conn-9", {
        type: "hooks.notice",
        payload: { kind: "pending", count: 1 },
      }),
    ).not.toThrow();
    expect(windows.main.webContents.send).not.toHaveBeenCalled();
    expect(windows.file.webContents.send).not.toHaveBeenCalled();
  });

  it("其余白名单事件仍是全窗口广播（session.updated 两窗都收到）", () => {
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    const event = { type: "session.updated", payload: { id: 1 } };
    sinkOf(setEventSink)("conn-9", event);
    expect(windows.main.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
    expect(windows.file.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
  });
});
