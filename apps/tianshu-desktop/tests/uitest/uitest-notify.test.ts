// @vitest-environment node
/**
 * 主进程 run 终态通知消费回归（uitest 四期五线 T3，spec 2026-11-30 §3）：
 * - handleUitestRunFinished：受众命中过滤（selfMemberId ∈ audienceMemberIds
 *   → notify 调用形状：标题=用例名，正文=状态+步骤统计+触发方式）+ 未命中
 *   零调用 + 同连接 runId LRU 去重（R105）
 * - getSelfMemberId 缓存：命中后复用（零二次 GET）/ 失效后重取 / 无 memberId
 *   （join 提示态）不缓存重探（R104）
 * - ipc 接线（bridge-executor.test stubRegistry 先例）：接收器白名单
 *   uitestRun.finished 通过（广播 server:event:<connId> 渲染层刷新信号 +
 *   主进程通知消费链）+ **未知类型仍丢弃**（Review Focus 5 反断言）+
 *   server.connected/connectionDelete/connectionSave 三挂点清 memberId 缓存
 *   （Review Focus 4）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { webContentsSend, notificationShow } = vi.hoisted(() => ({
  webContentsSend: vi.fn(),
  notificationShow: vi.fn(),
}));

vi.mock("electron", () => {
  /** Notification 假体：构造/show 观测（注入面缺省路径兜底观测） */
  class FakeNotification {
    constructor(_options?: unknown) {}
    show = () => notificationShow();
  }
  return {
    Notification: FakeNotification,
    BrowserWindow: {
      getAllWindows: vi.fn(() => [{ webContents: { send: webContentsSend } }]),
    },
    ipcMain: { handle: vi.fn() },
    app: { isPackaged: false },
  };
});
vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// connections 链入 prisma-client（模块级 app.isPackaged + PrismaClient 建连）
// ——接线测试只需注册表类型面，option 三操作内存替身（bridge-executor.test 同款）
const prismaStub = vi.hoisted(() => ({
  option: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import type { UitestRunFinishedPayload } from "@tianshu/protocol";
import {
  getSelfMemberId,
  handleUitestRunFinished,
  invalidateSelfMemberId,
  resetNotifiedRunIdsForTest,
  resetUitestRunNotifyForTest,
  setUitestRunNotify,
} from "../../electron/domains/ai/uitest/uitest-notify";
import { registerServerIpc } from "../../electron/domains/console/ipc";
import { ipcMain } from "electron";
import type { ConnectionRegistry } from "../../electron/domains/console/connections";
import { ENDPOINTS } from "@tianshu/protocol";

function payload(
  p: Partial<UitestRunFinishedPayload> = {},
): UitestRunFinishedPayload {
  return {
    runId: "run-1",
    centralCaseId: "cc-1",
    caseName: "登录冒烟",
    status: "failed",
    stepTotal: 2,
    stepPassed: 1,
    stepFailed: 1,
    triggerType: "schedule",
    triggeredByMemberId: "m-other",
    scheduleTaskId: 5,
    audienceMemberIds: ["m-self", "m-2"],
    ...p,
  };
}

const notify = vi.fn();

beforeEach(() => {
  resetUitestRunNotifyForTest();
  resetNotifiedRunIdsForTest();
  setUitestRunNotify(notify);
  notify.mockReset();
  invalidateSelfMemberId();
  webContentsSend.mockReset();
});

describe("handleUitestRunFinished（命中过滤 / runId 去重 / 文案）", () => {
  it("命中 audience → notify 一次（标题=用例名，正文=状态+步骤统计+触发方式），返回 true", () => {
    const notified = handleUitestRunFinished("c1", payload(), "m-self");
    expect(notified).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    const [title, body] = notify.mock.calls[0] as [string, string];
    expect(title).toBe("登录冒烟");
    // 正文三段：状态词 + 步骤统计 + 触发方式（triggerType 显示级区分 R110）
    expect(body).toContain("运行失败");
    expect(body).toContain("1/2 步通过");
    expect(body).toContain("调度触发");
  });

  it("passed + manual 同款文案区分（状态/触发两词随载荷变化）", () => {
    handleUitestRunFinished(
      "c1",
      payload({
        status: "passed",
        triggerType: "manual",
        scheduleTaskId: undefined,
        stepPassed: 2,
      }),
      "m-self",
    );
    const [, body] = notify.mock.calls[0] as [string, string];
    expect(body).toContain("运行通过");
    expect(body).toContain("2/2 步通过");
    expect(body).toContain("手动触发");
  });

  it("未命中 audience → 零调用返回 false（selfMemberId=null 同款）", () => {
    expect(handleUitestRunFinished("c1", payload(), "m-not-in")).toBe(false);
    expect(handleUitestRunFinished("c1", payload(), null)).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("runId 重复（同连接）→ 第二次零调用返回 false（R105 去重）", () => {
    expect(handleUitestRunFinished("c1", payload(), "m-self")).toBe(true);
    expect(handleUitestRunFinished("c1", payload(), "m-self")).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe("getSelfMemberId 缓存（R104 身份自识别）", () => {
  const request = vi.fn();
  const teamInfoEnvelope = (memberId: string | null) => ({
    status: 200,
    body: {
      success: true,
      data: memberId === null ? { claimed: true } : { claimed: true, memberId },
    },
  });

  beforeEach(() => {
    request.mockReset();
  });

  it("无缓存 → GET team/info 取 memberId 缓存；命中后复用（零二次请求）", async () => {
    request.mockResolvedValue(teamInfoEnvelope("m-1"));
    await expect(getSelfMemberId("c1", request)).resolves.toBe("m-1");
    await expect(getSelfMemberId("c1", request)).resolves.toBe("m-1");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("c1", "GET", ENDPOINTS.team.info);
  });

  it("invalidate 后重取（连接删除/配置变更/重连失效挂点）", async () => {
    request.mockResolvedValue(teamInfoEnvelope("m-1"));
    await getSelfMemberId("c1", request);
    invalidateSelfMemberId("c1");
    request.mockResolvedValue(teamInfoEnvelope("m-9"));
    await expect(getSelfMemberId("c1", request)).resolves.toBe("m-9");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("join 提示态（无 memberId）不缓存——下次重探；请求异常同款", async () => {
    request.mockResolvedValue(teamInfoEnvelope(null));
    await expect(getSelfMemberId("c1", request)).resolves.toBeNull();
    request.mockResolvedValue(teamInfoEnvelope("m-1"));
    await expect(getSelfMemberId("c1", request)).resolves.toBe("m-1");
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("ipc 接线（接收器白名单 + memberId 失效挂点）", () => {
  /** 注册表替身（bridge-executor.test stubRegistry 先例）：捕获 eventSink
   *  + request 观测消费链 + delete/save 观测失效挂点 */
  function stubRegistry(): {
    registry: ConnectionRegistry;
    setEventSink: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
    deleteConnection: ReturnType<typeof vi.fn>;
    saveConnection: ReturnType<typeof vi.fn>;
  } {
    const setEventSink = vi.fn();
    const request = vi.fn();
    const deleteConnection = vi.fn().mockResolvedValue({
      activeConnId: null,
      connections: [],
    });
    const saveConnection = vi.fn().mockResolvedValue({
      activeConnId: null,
      connections: [],
    });
    return {
      registry: {
        setEventSink,
        request,
        deleteConnection,
        saveConnection,
      } as unknown as ConnectionRegistry,
      setEventSink,
      request,
      deleteConnection,
      saveConnection,
    };
  }

  beforeEach(() => {
    invalidateSelfMemberId();
    resetUitestRunNotifyForTest();
    resetNotifiedRunIdsForTest();
    setUitestRunNotify(notify);
    notify.mockReset();
    webContentsSend.mockReset();
    // 通道挂点按本用例注册表断言——清累积（registerServerIpc 每用例重装）
    (ipcMain.handle as ReturnType<typeof vi.fn>).mockClear();
  });

  it("uitestRun.finished 通过白名单：广播 server:event:<connId>（渲染层刷新信号）+ 主进程消费链（memberId→命中通知）", async () => {
    const { registry, setEventSink, request } = stubRegistry();
    // 主进程消费链：GET team/info 回 memberId=m-self → audience 命中
    request.mockResolvedValue({
      status: 200,
      body: { success: true, data: { claimed: true, memberId: "m-self" } },
    });
    registerServerIpc(registry);
    const sink = setEventSink.mock.calls[0][0] as (
      connId: string,
      event: unknown,
    ) => void;
    const event = { type: "uitestRun.finished", payload: payload() };
    sink("conn-9", event);
    // 白名单广播（graph.changed 同款「刷新非状态镜像」——渲染层运行区失效）
    expect(webContentsSend).toHaveBeenCalledWith("server:event:conn-9", event);
    // 消费链 fire-and-forget：team/info 探身份 → 命中通知
    await vi.waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        "conn-9",
        "GET",
        ENDPOINTS.team.info,
      );
      expect(notify).toHaveBeenCalledTimes(1);
    });
    const [title] = notify.mock.calls[0] as [string, string];
    expect(title).toBe("登录冒烟");
  });

  it("未知类型仍丢弃：零广播零消费（Review Focus 5 反断言）", async () => {
    const { registry, setEventSink, request } = stubRegistry();
    registerServerIpc(registry);
    const sink = setEventSink.mock.calls[0][0] as (
      connId: string,
      event: unknown,
    ) => void;
    sink("conn-9", { type: "totally.unknown", payload: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(webContentsSend).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("server.connected 清 memberId 缓存：重连后身份重探（Review Focus 4）", async () => {
    const { registry, setEventSink, request } = stubRegistry();
    request.mockResolvedValue({
      status: 200,
      body: { success: true, data: { claimed: true, memberId: "m-1" } },
    });
    registerServerIpc(registry);
    const sink = setEventSink.mock.calls[0][0] as (
      connId: string,
      event: unknown,
    ) => void;
    // 先探身份（缓存 m-1）→ 命中缓存零二次请求
    await expect(getSelfMemberId("conn-9", request)).resolves.toBe("m-1");
    expect(request).toHaveBeenCalledTimes(1);
    await expect(getSelfMemberId("conn-9", request)).resolves.toBe("m-1");
    expect(request).toHaveBeenCalledTimes(1);
    // 重连信号 → 缓存清 → 下次消费重探（服务端换新 id 场景）
    sink("conn-9", { type: "server.connected", payload: { instanceId: "i" } });
    request.mockResolvedValue({
      status: 200,
      body: { success: true, data: { claimed: true, memberId: "m-2" } },
    });
    await expect(getSelfMemberId("conn-9", request)).resolves.toBe("m-2");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("连接删除/配置变更（save）清 memberId 缓存（ipc 通道挂点）", async () => {
    const { registry, request, deleteConnection, saveConnection } =
      stubRegistry();
    registerServerIpc(registry);
    const handleMock = ipcMain.handle as ReturnType<typeof vi.fn>;
    const handlerOf = (
      channel: string,
    ): ((event: unknown, raw: unknown) => Promise<unknown>) | undefined => {
      const found = handleMock.mock.calls.find(([c]) => c === channel);
      return found?.[1] as
        ((event: unknown, raw: unknown) => Promise<unknown>) | undefined;
    };

    request.mockResolvedValue({
      status: 200,
      body: { success: true, data: { claimed: true, memberId: "m-1" } },
    });
    await expect(getSelfMemberId("conn-9", request)).resolves.toBe("m-1");

    // 删除挂点：handler 跑通注册表 + 清缓存（下一次探身份重发请求）
    const deleteHandler = handlerOf("server:connectionDelete");
    expect(deleteHandler).toBeTruthy();
    await deleteHandler?.(null, "conn-9");
    expect(deleteConnection).toHaveBeenCalledWith("conn-9");
    await expect(getSelfMemberId("conn-9", request)).resolves.toBe("m-1");
    expect(request).toHaveBeenCalledTimes(2);

    // 保存挂点：配置变更即清（AK 换绑随保存生效场景）
    const saveHandler = handlerOf("server:connectionSave");
    expect(saveHandler).toBeTruthy();
    await saveHandler?.(null, { id: "conn-9", name: "n" });
    expect(saveConnection).toHaveBeenCalled();
    await expect(getSelfMemberId("conn-9", request)).resolves.toBe("m-1");
    expect(request).toHaveBeenCalledTimes(3);
  });
});
