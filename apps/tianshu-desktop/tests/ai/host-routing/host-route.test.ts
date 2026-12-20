// @vitest-environment jsdom
// 主机数据源骨架（HD-T1，spec 2026-10-19 §2.1/2.2）：
// - hostStore：activeHost 默认本地；switchHost 切换+同主机幂等+onSwitched 钩子
// - capsOfCapabilities：远程上报 capabilities → HostCaps 推导（files 恒 false）
// - routeInvoke：本地走 invoke 原通道（参数逐字透传）；远程走适配器闭包
// - onChatStream：本地 chat:stream:<sid> / 远程 server:chunk:<connId>:<sid>
// mock @/lib/ipc（invoke/on 双面）
import { describe, expect, it, vi, beforeEach } from "vitest";

const invoke = vi.fn();
// listener 签名对齐真实 lib/ipc.on：Electron (event, ...args)——主进程
// send(channel, chunk) 到达时回调收 (event, chunk)，chunk 在第二参
const listeners = new Map<
  string,
  Array<(event: unknown, ...args: unknown[]) => void>
>();
vi.mock("@/lib/ipc", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  on: (
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => void,
  ) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(listener);
    listeners.set(channel, arr);
    return () => {
      const cur = listeners.get(channel) ?? [];
      const i = cur.indexOf(listener);
      if (i >= 0) cur.splice(i, 1);
    };
  },
}));

import {
  useHostStore,
  LOCAL_HOST_CAPS,
  capsOfCapabilities,
} from "../../../src-react/domains/ai/host-routing/host.store";
import {
  routeInvoke,
  remoteConnId,
} from "../../../src-react/domains/ai/host-routing/host-route";
import { onChatStream } from "../../../src-react/domains/ai/host-routing/chat-stream";
import type { ChatStreamChunk } from "@tianshu/protocol";

beforeEach(() => {
  vi.clearAllMocks();
  listeners.clear();
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: LOCAL_HOST_CAPS,
  });
});

describe("host.store", () => {
  it("默认本地主机；caps 全集（files=true）", () => {
    const s = useHostStore.getState();
    expect(s.activeHost.kind).toBe("local");
    expect(s.caps.files).toBe(true);
    expect(remoteConnId()).toBeNull();
  });

  it("switchHost 切远程：activeHost/caps 更新+onSwitched 钩子触发；同主机幂等", () => {
    const onSwitched = vi.fn();
    useHostStore
      .getState()
      .switchHost({ kind: "remote", connId: "c1" }, { onSwitched });
    expect(useHostStore.getState().activeHost).toEqual({
      kind: "remote",
      connId: "c1",
    });
    expect(useHostStore.getState().caps.files).toBe(false);
    expect(onSwitched).toHaveBeenCalledTimes(1);
    expect(remoteConnId()).toBe("c1");

    // 同 connId 幂等（钩子不再触发）
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    expect(onSwitched).toHaveBeenCalledTimes(1);

    // 切回本地
    useHostStore.getState().switchHost({ kind: "local" });
    expect(useHostStore.getState().caps.files).toBe(true);
    expect(remoteConnId()).toBeNull();
  });

  it("capsOfCapabilities：chat+provider+graph 上报 → 对应面开/files 恒关", () => {
    const caps = capsOfCapabilities(["chat", "provider", "graph"]);
    expect(caps.chat).toBe(true);
    expect(caps.provider).toBe(true);
    expect(caps.graph).toBe(true);
    expect(caps.files).toBe(false);
    expect(capsOfCapabilities([]).chat).toBe(false);
    // HK 批 3：hooks 仅无头主机上报 capability 才开（被控桌面端不报）
    expect(capsOfCapabilities(["chat"]).hooks).toBe(false);
    expect(capsOfCapabilities(["chat", "hooks"]).hooks).toBe(true);
  });
});

describe("routeInvoke", () => {
  it("本地主机：invoke 原通道透传（参数逐字）", async () => {
    invoke.mockResolvedValue([{ id: 1 }]);
    const result = await routeInvoke({ ch: "session:listAll", args: [7] }, () =>
      Promise.reject(new Error("不应走远程")),
    );
    expect(result).toEqual([{ id: 1 }]);
    expect(invoke).toHaveBeenCalledWith("session:listAll", 7);
  });

  it("远程主机：走适配器闭包（connId 透传），不触 invoke", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c2" });
    const adapter = vi.fn(async (connId: string) => `remote-${connId}`);
    const result = await routeInvoke(
      { ch: "session:listAll", args: [] },
      adapter,
    );
    expect(result).toBe("remote-c2");
    expect(adapter).toHaveBeenCalledWith("c2");
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("onChatStream", () => {
  it("本地主机订阅 chat:stream:<sid>；取消即退订", () => {
    const off = onChatStream(9, (chunk) => {
      expect(chunk).toEqual({ type: "finish" });
    });
    const arr = listeners.get("chat:stream:9");
    expect(arr).toHaveLength(1);
    arr?.[0](undefined, { type: "finish" });
    off();
    expect(listeners.get("chat:stream:9")).toHaveLength(0);
  });

  it("远程主机订阅 server:chunk:<connId>:<sid>", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c3" });
    const seen: unknown[] = [];
    const off = onChatStream(9, (chunk) => seen.push(chunk));
    const arr = listeners.get("server:chunk:c3:9");
    expect(arr).toHaveLength(1);
    arr?.[0](undefined, { type: "text-delta", text: "hi" });
    expect(seen).toEqual([{ type: "text-delta", text: "hi" }]);
    off();
  });

  // resumeTurn 远程化批 Task 4（T3 review Ruling 消费端接线）：远程分支
  // 兼订 server:event:<connId>，session.error 事件帧（202 受理后早期失败
  // 必达面——RESUME_THREAD_LOST/NO_MODEL 等）按 sessionId 过滤后合成
  // ChatStreamChunk error 帧转发——use-chat-send 既有 error chunk 消费端
  // （endStream 清流态 + invalidate + 恢复标记重拉 + 码映射 toast）零改动
  // 收口，远程 send/regenerate/editResend/resumeTurn 早期失败同缝一并修复
  it("远程 session.error 帧按 sessionId 过滤合成 error chunk；off 双通道齐退订", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c4" });
    const seen: ChatStreamChunk[] = [];
    const off = onChatStream(9, (chunk) => seen.push(chunk));
    // 双通道在座：chunk 通道 + 合并事件通道
    expect(listeners.get("server:chunk:c4:9")).toHaveLength(1);
    expect(listeners.get("server:event:c4")).toHaveLength(1);
    const emitEvent = (frame: unknown) =>
      listeners.get("server:event:c4")?.[0]?.(undefined, frame);

    // 本会话 session.error 帧 → 合成 error chunk（code→errorCode 原样）
    emitEvent({
      type: "session.error",
      payload: {
        sessionId: 9,
        code: "RESUME_THREAD_LOST",
        message: "恢复点已丢失，原轮次无法继续",
      },
    });
    expect(seen).toEqual([
      {
        type: "error",
        errorCode: "RESUME_THREAD_LOST",
        message: "恢复点已丢失，原轮次无法继续",
      },
    ]);

    // 他会话的 session.error 帧不透（sessionId 过滤）
    seen.length = 0;
    emitEvent({
      type: "session.error",
      payload: { sessionId: 8, code: "NO_MODEL", message: "x" },
    });
    expect(seen).toEqual([]);

    // 非 session.error 帧型（session.updated/server.connected）不透
    emitEvent({
      type: "session.updated",
      payload: {
        id: 9,
        title: null,
        updatedAt: "",
        unreadCount: 0,
        lastMessage: null,
      },
    });
    emitEvent({
      type: "server.connected",
      payload: { instanceId: "i", capabilities: [] },
    });
    expect(seen).toEqual([]);

    // 卸载双通道齐退订
    off();
    expect(listeners.get("server:event:c4")).toHaveLength(0);
    expect(listeners.get("server:chunk:c4:9")).toHaveLength(0);
  });
});
