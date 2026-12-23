// @vitest-environment jsdom
// chat 域主机路由化（HD-T3，spec §2.2/2.3）：
// - 本地主机：ChatApi 流式五方法（send/regenerate/editAndResend/stop/
//   usage）invoke 原通道参数逐字；onChatStream 走 chat:stream 动态通道
// - 远程主机：server:* 通道映射（sessionSend/sessionRegenerate/
//   sessionEditResend/sessionAbort/sessionUsage）；流订阅走
//   server:chunk:<connId>:<sessionId>
// mock @/lib/ipc 与 server.api（适配器依赖 requestRemote）
import { describe, expect, it, vi, beforeEach } from "vitest";

const invoke = vi.fn();
const on = vi.fn(() => () => {});
vi.mock("@/lib/ipc", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  on: (...args: unknown[]) => on(...args),
}));

const serverApi = vi.hoisted(() => ({
  sessionSend: vi.fn(),
  sessionRegenerate: vi.fn(),
  sessionEditResend: vi.fn(),
  sessionAbort: vi.fn(),
  sessionUsage: vi.fn(),
  sessionAccessMode: vi.fn(),
  sessionStatus: vi.fn(),
  // resumeTurn 远程化批 Task 3：中断轮恢复直通通道
  sessionResumeTurn: vi.fn(),
  approveSession: vi.fn(),
  filesUploadImage: vi.fn(),
  sessionCompact: vi.fn(),
  sessionPolish: vi.fn(),
}));
vi.mock("../../../src-react/domains/ai/server/api/server.api", () => ({
  default: serverApi,
  requestRemote: vi.fn(),
  LOCAL_CONNECTION_ID: "local",
  newConnectionId: vi.fn(() => "conn-x"),
  on: () => () => {},
  onRemoteChunk: () => () => {},
  onRemoteEvent: () => () => {},
}));

import {
  useHostStore,
  LOCAL_HOST_CAPS,
} from "../../../src-react/domains/ai/host-routing/host.store";
import ChatApi, {
  onChatStream,
} from "../../../src-react/domains/ai/api/chat.api";

beforeEach(() => {
  vi.clearAllMocks();
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: LOCAL_HOST_CAPS,
  });
});

describe("ChatApi 本地主机（零行为变化）", () => {
  it("send/regenerate/editAndResend/stop/usage：invoke 原通道参数逐字", async () => {
    invoke.mockResolvedValue(undefined);
    // send：空 images 归一化掉（载荷与既往一致）
    await ChatApi.send({ sessionId: 1, content: "hi", modelId: 3, images: [] });
    expect(invoke).toHaveBeenCalledWith("chat:send", {
      sessionId: 1,
      content: "hi",
      modelId: 3,
    });
    // send：非空 images 保留
    await ChatApi.send({
      sessionId: 1,
      content: "看图",
      images: [{ absPath: "/a.png" }],
    });
    expect(invoke).toHaveBeenLastCalledWith("chat:send", {
      sessionId: 1,
      content: "看图",
      images: [{ absPath: "/a.png" }],
    });

    await ChatApi.regenerate(7, 12);
    expect(invoke).toHaveBeenCalledWith("chat:regenerate", 7, 12);
    await ChatApi.regenerate(7);
    expect(invoke).toHaveBeenLastCalledWith("chat:regenerate", 7, undefined);
    // regenerate：请求级提示（AI 编排面板让模型重做）作第 3 参上行；空白
    // 提示不占位——没给提示时通道参数与既往逐字一致
    await ChatApi.regenerate(7, 12, "请重新输出完整的变更单");
    expect(invoke).toHaveBeenLastCalledWith(
      "chat:regenerate",
      7,
      12,
      "请重新输出完整的变更单",
    );
    await ChatApi.regenerate(7, 12, "   ");
    expect(invoke).toHaveBeenLastCalledWith("chat:regenerate", 7, 12);

    await ChatApi.editAndResend(7, 3, "改写");
    expect(invoke).toHaveBeenCalledWith("chat:editAndResend", 7, 3, "改写");
    // 编辑重发：请求级上下文作第 4 参上行（重发的那一轮从库里的消息重建
    // 上下文，不带的话指令与快照就丢了）；空白不占位
    await ChatApi.editAndResend(7, 3, "改写", "编排指令");
    expect(invoke).toHaveBeenLastCalledWith(
      "chat:editAndResend",
      7,
      3,
      "改写",
      "编排指令",
    );
    await ChatApi.editAndResend(7, 3, "改写", "  ");
    expect(invoke).toHaveBeenLastCalledWith("chat:editAndResend", 7, 3, "改写");

    await ChatApi.stop(7);
    expect(invoke).toHaveBeenCalledWith("chat:stop", 7);

    const breakdown = { system: 1, total: 1, contextWindow: null };
    invoke.mockResolvedValue(breakdown);
    await expect(ChatApi.usage(7)).resolves.toBe(breakdown);
    expect(invoke).toHaveBeenCalledWith("chat:usage", 7);

    // status/权限：本地 invoke 原通道参数逐字
    const snapshot = {
      streaming: false,
      accessMode: "full",
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
    };
    invoke.mockResolvedValue(snapshot);
    await expect(ChatApi.status(7)).resolves.toBe(snapshot);
    expect(invoke).toHaveBeenCalledWith("chat:status", 7);
    invoke.mockResolvedValue("full");
    await expect(ChatApi.getPermission(7)).resolves.toBe("full");
    expect(invoke).toHaveBeenCalledWith("permission:get", 7);
    await ChatApi.setPermission(7, "full");
    expect(invoke).toHaveBeenLastCalledWith("permission:set", 7, "full");

    // resumeTurn（resumeTurn 远程化批 Task 3）：本地 invoke 原通道参数逐字
    // （零变化锚——routeInvoke 本地分支与既往直 invoke 同形）
    invoke.mockResolvedValue(undefined);
    await ChatApi.resumeTurn(7, "chat-7-turn-t1");
    expect(invoke).toHaveBeenCalledWith("chat:resumeTurn", 7, "chat-7-turn-t1");
    expect(serverApi.sessionResumeTurn).not.toHaveBeenCalled();
    expect(serverApi.sessionSend).not.toHaveBeenCalled();
  });

  it("onChatStream：chat:stream 动态通道，chunk 透传", () => {
    const chunks: unknown[] = [];
    const off = onChatStream(5, (chunk) => chunks.push(chunk));
    expect(on).toHaveBeenCalledWith("chat:stream:5", expect.any(Function));

    // 真实签名 (event, chunk)：listener 第二参才是 chunk
    const listener = on.mock.calls[0][1] as (
      event: unknown,
      ...args: unknown[]
    ) => void;
    listener(undefined, { type: "text-delta", text: "x" });
    expect(chunks).toEqual([{ type: "text-delta", text: "x" }]);
    off();
  });
});

describe("ChatApi 远程主机（适配器映射）", () => {
  it("send：sessionSend 映射（sessionId/content/modelId；无图时 images 缺省不传）", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    serverApi.sessionSend.mockResolvedValue(undefined);

    await ChatApi.send({ sessionId: 9, content: "你好", modelId: 4 });
    expect(serverApi.sessionSend).toHaveBeenCalledWith(
      9,
      "你好",
      "c1",
      4,
      undefined,
      undefined,
      // skill_ref 批：第 7 参 skillRefs / file_ref 批：第 8 参 contentRefs（无引用时缺省）
      undefined,
      undefined,
    );

    await ChatApi.send({ sessionId: 9, content: "再发" });
    expect(serverApi.sessionSend).toHaveBeenLastCalledWith(
      9,
      "再发",
      "c1",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("regenerate/editAndResend/stop：sessionRegenerate/sessionEditResend/sessionAbort 映射", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c2" });

    await ChatApi.regenerate(7, 12);
    expect(serverApi.sessionRegenerate).toHaveBeenCalledWith(7, 12, "c2");
    await ChatApi.regenerate(7);
    expect(serverApi.sessionRegenerate).toHaveBeenLastCalledWith(
      7,
      undefined,
      "c2",
    );
    // 请求级提示不上行远程主机（被控端通道无此参——编辑器 AI 面板只在
    // 本地主机下可用）
    await ChatApi.regenerate(7, 12, "请重新输出完整的变更单");
    expect(serverApi.sessionRegenerate).toHaveBeenLastCalledWith(7, 12, "c2");

    await ChatApi.editAndResend(7, 3, "改写");
    expect(serverApi.sessionEditResend).toHaveBeenCalledWith(
      7,
      3,
      "改写",
      "c2",
    );
    // 请求级上下文不上行远程主机（被控端通道无此参）
    await ChatApi.editAndResend(7, 3, "改写", "编排指令");
    expect(serverApi.sessionEditResend).toHaveBeenLastCalledWith(
      7,
      3,
      "改写",
      "c2",
    );

    await ChatApi.stop(7);
    expect(serverApi.sessionAbort).toHaveBeenCalledWith(7, "c2");
  });

  it("approveToolCall：本地 invoke 原通道（sessionId 不上行）；远程 approveSession 映射", async () => {
    invoke.mockResolvedValue(undefined);
    await ChatApi.approveToolCall(7, "tc1", true);
    expect(invoke).toHaveBeenCalledWith("agent:approve", "tc1", true);

    useHostStore.getState().switchHost({ kind: "remote", connId: "c9" });
    serverApi.approveSession.mockResolvedValue(undefined);
    await ChatApi.approveToolCall(7, "tc2", false);
    expect(serverApi.approveSession).toHaveBeenCalledWith(
      "c9",
      7,
      "tc2",
      false,
    );
  });

  it("usage：sessionUsage 直传（SessionUsageBreakdown 与本地 Breakdown 同构）", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c3" });
    const breakdown = {
      system: 100,
      tools: 200,
      messages: 300,
      mcp: 0,
      skills: 50,
      total: 650,
      contextWindow: 8000,
    };
    serverApi.sessionUsage.mockResolvedValue(breakdown);

    await expect(ChatApi.usage(9)).resolves.toEqual(breakdown);
    expect(serverApi.sessionUsage).toHaveBeenCalledWith(9, "c3");
    // 未配模型 null（UI 灰态语义保持）
    serverApi.sessionUsage.mockResolvedValue(null);
    await expect(ChatApi.usage(10)).resolves.toBeNull();
  });

  it("status：远程接真 sessionStatus——恢复行透出（审批消费批 Task 4，恒空 P1 简化退役）", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c5" });
    serverApi.sessionAccessMode.mockResolvedValue({ mode: "full" });
    serverApi.sessionStatus.mockResolvedValue({
      sessionId: 9,
      pendingApprovals: [
        { toolCallId: "r1", toolName: "write", argSummary: "write → a.txt" },
      ],
      // 新端含可恢复轮标记（resumeTurn 远程化批 Task 2 wire 扩形）
      resumableTurn: { turnKey: "chat-9-turn-t2", interruptedAt: null },
    });

    await expect(ChatApi.status(9)).resolves.toEqual({
      streaming: false,
      accessMode: "full",
      // A1 批 Task 5 wire 契约三字段（toolCallId/toolName/argSummary）原样透传
      pendingApprovals: [
        { toolCallId: "r1", toolName: "write", argSummary: "write → a.txt" },
      ],
      // resumableTurn 远程拉回（resumeTurn 远程化批 Task 3）：wire 值原样回传
      resumableTurn: { turnKey: "chat-9-turn-t2", interruptedAt: null },
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
    });
    expect(serverApi.sessionAccessMode).toHaveBeenCalledWith(
      9,
      undefined,
      "c5",
    );
    expect(serverApi.sessionStatus).toHaveBeenCalledWith(9, "c5");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("status：老被控端无 session/status 端点（sessionStatus 拒绝）→ 空清单降级，accessMode 照常", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c5" });
    serverApi.sessionAccessMode.mockResolvedValue({ mode: "default" });
    serverApi.sessionStatus.mockRejectedValue(
      new Error("被控端响应不符合协议"),
    );

    await expect(ChatApi.status(9)).resolves.toEqual({
      streaming: false,
      accessMode: "default",
      pendingApprovals: [],
      // 老端无端点 → 无恢复标记（null——本地版语义等价）
      resumableTurn: null,
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
    });
  });

  it("status：wire 缺 resumableTurn 字段（老端）→ 回退 null（逐字节等价）", async () => {
    // resumeTurn 远程化批 Task 3 anchor ③：老端 status wire 恰
    // sessionId/pendingApprovals 两字段行，客户端不得透 undefined——
    // null 与本地版「无恢复标记」语义逐字节等价
    useHostStore.getState().switchHost({ kind: "remote", connId: "c8" });
    serverApi.sessionAccessMode.mockResolvedValue({ mode: "default" });
    serverApi.sessionStatus.mockResolvedValue({
      sessionId: 9,
      pendingApprovals: [],
    });

    await expect(ChatApi.status(9)).resolves.toEqual({
      streaming: false,
      accessMode: "default",
      pendingApprovals: [],
      resumableTurn: null,
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
    });
    expect(serverApi.sessionResumeTurn).not.toHaveBeenCalled();
  });

  it("resumeTurn：远程 sessionResumeTurn 映射（sessionId/turnKey 原样回传——resumeTurn 远程化批 Task 3）", async () => {
    // anchor ④：恢复入口按钮路径达——turnKey 来自 status 拉回，控制端
    // 原样回传被控端（server ResumeTurnDto.sessionId/turnKey 同名字段）
    useHostStore.getState().switchHost({ kind: "remote", connId: "c7" });
    serverApi.sessionResumeTurn.mockResolvedValue(undefined);

    await ChatApi.resumeTurn(9, "chat-9-turn-t2");
    expect(serverApi.sessionResumeTurn).toHaveBeenCalledWith(
      9,
      "chat-9-turn-t2",
      "c7",
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("permission get/set：sessionAccessMode get/set 合一端点映射", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c6" });
    serverApi.sessionAccessMode.mockResolvedValue({ mode: "default" });

    await expect(ChatApi.getPermission(9)).resolves.toBe("default");
    expect(serverApi.sessionAccessMode).toHaveBeenCalledWith(
      9,
      undefined,
      "c6",
    );

    await ChatApi.setPermission(9, "full");
    expect(serverApi.sessionAccessMode).toHaveBeenLastCalledWith(
      9,
      "full",
      "c6",
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("compact/polish：invoke 原通道参数逐字（本地主机）", async () => {
    invoke.mockResolvedValue(undefined);
    await ChatApi.compact(7);
    expect(invoke).toHaveBeenCalledWith("chat:compact", 7);

    invoke.mockResolvedValue({ text: "润色后" });
    await expect(
      ChatApi.polish({ workspaceId: 3, text: "草稿", style: "professional" }),
    ).resolves.toEqual({ text: "润色后" });
    expect(invoke).toHaveBeenCalledWith("chat:polish", {
      workspaceId: 3,
      text: "草稿",
      style: "professional",
    });
  });

  it("compact/polish：sessionCompact/sessionPolish 映射（远程主机——修复前恒走本地通道）", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c7" });
    serverApi.sessionCompact.mockResolvedValue(undefined);
    serverApi.sessionPolish.mockResolvedValue({ text: "polished" });

    await ChatApi.compact(9);
    expect(serverApi.sessionCompact).toHaveBeenCalledWith(9, "c7");

    await expect(
      ChatApi.polish({ workspaceId: 5, text: "draft", style: "concise" }),
    ).resolves.toEqual({ text: "polished" });
    expect(serverApi.sessionPolish).toHaveBeenCalledWith(
      { workspaceId: 5, text: "draft", style: "concise" },
      "c7",
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("onChatStream：server:chunk 动态通道，chunk 透传", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c4" });
    const chunks: unknown[] = [];
    onChatStream(5, (chunk) => chunks.push(chunk));
    expect(on).toHaveBeenCalledWith("server:chunk:c4:5", expect.any(Function));

    const listener = on.mock.calls[0][1] as (
      event: unknown,
      ...args: unknown[]
    ) => void;
    listener(undefined, { type: "finish" });
    expect(chunks).toEqual([{ type: "finish" }]);
  });
});
