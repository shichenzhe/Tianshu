/**
 * ServerApi 会话写面 wire 形状锁定（2026-11-09 远程删除报「会话不存在」
 * 修复随批）：sessionDelete 此前发 {sessionId}，而两端被控端（桌面 face
 * handleDelete 读 body.id、无头端 SessionIdDto.id）都期待 {id}——asInt
 * (undefined)=null 直接 4040「会话不存在」，请求到端但载荷解不出 id。
 * 本测试 mock @/lib/ipc 的 invoke，把各 session 写端点的 wire 形状逐字
 * 锁死（跨段终验清单「载荷字段接线」项——层间 mock（session-route.test）
 * 断言不到 wire 层，错位即由此漏网）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: invokeMock,
  on: vi.fn(() => () => {}),
}));

import { IPC_INVOKE_ALLOWLIST } from "../../../electron/commons/ipc-channels";
import ServerApi from "../../../src-react/domains/ai/server/api/server.api";
import CaseLibraryApi, {
  CaseVersionConflictError,
} from "../../../src-react/domains/ai/uitest/api/case-library.api";
import VaultApi from "../../../src-react/domains/ai/uitest/api/vault.api";
import UitestRunApi from "../../../src-react/domains/ai/uitest/api/uitest-run.api";
import { RemoteRequestError } from "../../../src-react/domains/ai/server/api/server.api";
import {
  HOOKS_FORBIDDEN_CODE,
  HooksApi,
  isHooksForbidden,
} from "../../../src-react/domains/ai/hooks/api/hooks.api";
import { useHostStore } from "../../../src-react/domains/ai/host-routing/host.store";

const OK_ENVELOPE = {
  status: 200,
  body: { code: "2000", success: true, data: null, message: "success" },
};

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(OK_ENVELOPE);
});

describe("session 写面 wire 形状（两端被控端契约锁定）", () => {
  it("delete 发 {id}——face handleDelete 与无头端 SessionIdDto 均读 id", async () => {
    await ServerApi.sessionDelete(9, "c1");
    expect(invokeMock).toHaveBeenCalledWith(
      "server:sessionDelete",
      { id: 9 },
      "c1",
    );
  });

  it("abort/update/read/create 维持 {sessionId} 契约（两端同名字段）", async () => {
    await ServerApi.sessionAbort(9, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:sessionAbort",
      { sessionId: 9 },
      "c1",
    );

    await ServerApi.sessionUpdate(9, { title: "改名" }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:sessionUpdate",
      { sessionId: 9, title: "改名" },
      "c1",
    );

    await ServerApi.sessionCreate({ title: "新会话" }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:sessionCreate",
      { title: "新会话" },
      "c1",
    );
  });

  it("status 发 {sessionId}——session/status 透传（审批消费批 Task 4），data 段 SessionStatusResult 解包；通道在 invoke 白名单", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: {
          sessionId: 9,
          pendingApprovals: [
            { toolCallId: "r1", toolName: "write", argSummary: "write → a" },
          ],
        },
        message: "success",
      },
    });
    await expect(ServerApi.sessionStatus(9, "c1")).resolves.toEqual({
      sessionId: 9,
      pendingApprovals: [
        { toolCallId: "r1", toolName: "write", argSummary: "write → a" },
      ],
    });
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:sessionStatus",
      { sessionId: 9 },
      "c1",
    );
    expect(IPC_INVOKE_ALLOWLIST).toContain("server:sessionStatus");
  });

  it("resumeTurn 发 {sessionId, turnKey}——session/resumeTurn 透传（resumeTurn 远程化批 Task 3），202 受理即回；通道在 invoke 白名单", async () => {
    // wire 形状对齐无头端 ResumeTurnDto（sessionId/turnKey 同名字段——
    // turnKey 来自 session/status 扩形 resumableTurn 拉回，控制端原样回传）
    invokeMock.mockResolvedValue({
      status: 202,
      body: {
        code: "2000",
        success: true,
        data: { accepted: true },
        message: "accepted",
      },
    });
    await expect(
      ServerApi.sessionResumeTurn(9, "chat-9-turn-t2", "c1"),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:sessionResumeTurn",
      { sessionId: 9, turnKey: "chat-9-turn-t2" },
      "c1",
    );
    expect(IPC_INVOKE_ALLOWLIST).toContain("server:sessionResumeTurn");
  });

  it("resumeTurn 错误事件面：RESUME_THREAD_LOST 经既有 session.error 事件帧消费（合并通道透传——code 原样保留+可读文案，不静默吞）", async () => {
    // resumeTurn 远程化批 Task 3 anchor ④ 错误面：远程 resumeTurn 早期
    // 失败（checkpoint 缺失/幽灵）不换新通道——对齐 server:event 合并
    // 通道既有 session.error 消费链（onRemoteEvent 透传 {sessionId, code,
    // message}），消费端按 code 分流（desktop i18n chat:errors.* 同码面）
    const { on } = await import("@/lib/ipc");
    const { onRemoteEvent } =
      await import("../../../src-react/domains/ai/server/api/server.api");
    const received: unknown[] = [];
    const off = onRemoteEvent("c1", (event) => received.push(event));

    const frame = {
      type: "session.error",
      payload: {
        sessionId: 9,
        code: "RESUME_THREAD_LOST",
        message: "恢复点已丢失，原轮次无法继续",
      },
    };
    // 主进程事件桥原样广播（electron/domains/console/ipc.ts event sink——
    // session.error 白名单成员）；on 二参载荷形状 {type, payload}
    const onListener = (on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([channel]) => channel === "server:event:c1",
    )?.[1] as (event: unknown, frame: unknown) => void;
    expect(onListener).toBeDefined();
    onListener(undefined, frame);

    expect(received).toEqual([frame]);
    off();
  });

  it("workspace 写面：create/update 载荷直传、delete 发 {id}（对齐 face parseWorkspaceSavePayload）", async () => {
    const brief = {
      id: 3,
      name: "空间",
      directoryPath: null,
      defaultModelId: null,
    };
    invokeMock.mockResolvedValue({
      status: 200,
      body: { code: "2000", success: true, data: brief, message: "success" },
    });

    await ServerApi.workspaceCreate({ name: "空间" }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:workspaceCreate",
      { name: "空间" },
      "c1",
    );

    await ServerApi.workspaceUpdate({ id: 3, name: "改名" }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:workspaceUpdate",
      { id: 3, name: "改名" },
      "c1",
    );

    await ServerApi.workspaceDelete(3, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:workspaceDelete",
      { id: 3 },
      "c1",
    );
  });
});

/** 中心用例库通道 wire 形状（uitest 四期二线 T4，spec 2026-11-28 §4）：
 *  CaseLibraryApi 十方法 → server:caseLibrary* 十通道（connId 末位），
 *  通道名与被控端 case-library.controller 路由一一对应（publish 无直通
 *  ——发布走 uitest:casePublishToTeam 编排通道）。409 乐观锁败者载荷
 *  信封（恰三键，无 code/message）由本 api 层消费成 CaseVersionConflictError
 *  （R63/R71——Task 5 UI 据此提示「已被 <lastModifiedBy> 更新为
 *  v<version>」），其余错误信封 → RemoteRequestError。 */
describe("CaseLibraryApi wire 形状（server:caseLibrary* 十通道）", () => {
  it("读面 GET 三通道：query 载荷 + connId 末位", async () => {
    await CaseLibraryApi.list("c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryList",
      {},
      "c1",
    );

    await CaseLibraryApi.get("ct-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryGet",
      { id: "ct-1" },
      "c1",
    );

    await CaseLibraryApi.versions("ct-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryVersions",
      { caseId: "ct-1" },
      "c1",
    );
  });

  it("写面 POST 七通道：载荷直传 + connId 末位（update 携 expectedVersion 乐观锁）", async () => {
    await CaseLibraryApi.create(
      {
        name: "冒烟",
        baseUrl: "http://x",
        description: null,
        stepsJson: "[]",
        tagsJson: null,
      },
      "c1",
    );
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryCreate",
      {
        name: "冒烟",
        baseUrl: "http://x",
        description: null,
        stepsJson: "[]",
        tagsJson: null,
      },
      "c1",
    );

    await CaseLibraryApi.update(
      { id: "ct-1", expectedVersion: 2, patch: { name: "改名" } },
      "c1",
    );
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryUpdate",
      { id: "ct-1", expectedVersion: 2, patch: { name: "改名" } },
      "c1",
    );

    await CaseLibraryApi.delete("ct-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryDelete",
      { id: "ct-1" },
      "c1",
    );

    await CaseLibraryApi.rollback(
      { caseId: "ct-1", targetVersion: 1, expectedVersion: 3 },
      "c1",
    );
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryRollback",
      { caseId: "ct-1", targetVersion: 1, expectedVersion: 3 },
      "c1",
    );

    await CaseLibraryApi.lease("ct-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryLease",
      { caseId: "ct-1" },
      "c1",
    );

    await CaseLibraryApi.leaseHeartbeat("ct-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryLeaseHeartbeat",
      { caseId: "ct-1" },
      "c1",
    );

    await CaseLibraryApi.leaseRelease("ct-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:caseLibraryLeaseRelease",
      { caseId: "ct-1" },
      "c1",
    );
  });

  it("409 乐观锁败者载荷信封（恰三键）→ CaseVersionConflictError 携 version/lastModifiedBy（update/rollback 同款）", async () => {
    invokeMock.mockResolvedValue({
      status: 409,
      body: { success: false, version: 3, lastModifiedBy: "张三" },
    });

    const updateErr = await CaseLibraryApi.update(
      { id: "ct-1", expectedVersion: 2, patch: { name: "x" } },
      "c1",
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(updateErr).toBeInstanceOf(CaseVersionConflictError);
    expect(updateErr).toMatchObject({ version: 3, lastModifiedBy: "张三" });

    const rollbackErr = await CaseLibraryApi.rollback(
      { caseId: "ct-1", targetVersion: 1, expectedVersion: 2 },
      "c1",
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(rollbackErr).toBeInstanceOf(CaseVersionConflictError);
    expect(rollbackErr).toMatchObject({ version: 3, lastModifiedBy: "张三" });
  });

  it("普通业务错信封 → RemoteRequestError（code/message 原文）", async () => {
    invokeMock.mockResolvedValue({
      status: 403,
      body: {
        code: "4030",
        success: false,
        data: null,
        message: "仅创建者可删",
      },
    });
    await expect(CaseLibraryApi.delete("ct-1", "c1")).rejects.toThrow(
      "仅创建者可删",
    );
    const err = await CaseLibraryApi.delete("ct-1", "c1").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RemoteRequestError);
    expect(err).toMatchObject({ code: "4030" });
  });

  it("13 新通道全在 invoke 白名单（preload 放行面——缺登记渲染层 invoke 即拒）", () => {
    const caseLibraryChannels = [
      "server:caseLibraryList",
      "server:caseLibraryGet",
      "server:caseLibraryVersions",
      "server:caseLibraryCreate",
      "server:caseLibraryUpdate",
      "server:caseLibraryDelete",
      "server:caseLibraryRollback",
      "server:caseLibraryLease",
      "server:caseLibraryLeaseHeartbeat",
      "server:caseLibraryLeaseRelease",
      "uitest:casePublishToTeam",
      "uitest:casePullFromTeam",
      "uitest:caseSyncFromTeam",
    ];
    for (const channel of caseLibraryChannels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
  });
});

/** 团队凭据 vault 元数据五直通 wire 形状（uitest 四期四线 T3，spec
 *  2026-11-29 §4）：VaultApi 五方法 → server:vault* 五通道（connId 末位
 *  参，照 CaseLibraryApi 形状）。**upload/get 为 blob 面服务端点不注册
 *  渲染层通道**（R77/R82——仅主进程编排 transport 直调，反断言钉注册
 *  面；明文只在主进程内存）；业务错信封 → RemoteRequestError（403 越权/
 *  409 撞名在被控端直出真状态码，控制端原样透传不二次判权）。 */
describe("VaultApi wire 形状（server:vault* 五直通，upload/get 反断言）", () => {
  it("list GET {} + connId 末位", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: [
          {
            id: "tv-1",
            name: "团队登录态",
            version: 2,
            createdBy: "张三",
            lastModifiedBy: "李四",
            lastModifiedAt: "2026-11-29T08:00:00.000Z",
            lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            deletedAt: null,
            versions: [],
            stale: false,
            byteSize: 16,
          },
        ],
        message: "success",
      },
    });
    const rows = await VaultApi.list("c1");
    expect(invokeMock).toHaveBeenLastCalledWith("server:vaultList", {}, "c1");
    expect(rows[0]).toMatchObject({ id: "tv-1", version: 2 });
  });

  it("写面四通道：载荷直传 + connId 末位（rollback 携 targetVersion）", async () => {
    await VaultApi.rollback({ id: "tv-1", targetVersion: 1 }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:vaultRollback",
      { id: "tv-1", targetVersion: 1 },
      "c1",
    );

    await VaultApi.restore("tv-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:vaultRestore",
      { id: "tv-1" },
      "c1",
    );

    await VaultApi.delete("tv-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:vaultDelete",
      { id: "tv-1" },
      "c1",
    );

    await VaultApi.rename({ id: "tv-1", name: "改名" }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:vaultRename",
      { id: "tv-1", name: "改名" },
      "c1",
    );
  });

  it("rollback 出参 {version}；业务错信封 → RemoteRequestError（code/message 原文）", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { version: 1 },
        message: "success",
      },
    });
    await expect(
      VaultApi.rollback({ id: "tv-1", targetVersion: 1 }, "c1"),
    ).resolves.toEqual({ version: 1 });

    invokeMock.mockResolvedValue({
      status: 403,
      body: {
        code: "4030",
        success: false,
        data: null,
        message: "仅创建者或 owner",
      },
    });
    const err = await VaultApi.delete("tv-1", "c1").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RemoteRequestError);
    expect(err).toMatchObject({ code: "4030", message: "仅创建者或 owner" });
  });

  it("五直通在 invoke 白名单；upload/get 反断言不在注册面（blob 面仅主进程编排）", () => {
    for (const channel of [
      "server:vaultList",
      "server:vaultRollback",
      "server:vaultRestore",
      "server:vaultDelete",
      "server:vaultRename",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    // R77/R82：blob 面服务端点不设渲染层通道——注册面出现即泄漏明文面
    expect(IPC_INVOKE_ALLOWLIST).not.toContain("server:vaultUpload");
    expect(IPC_INVOKE_ALLOWLIST).not.toContain("server:vaultGet");
  });
});

/** 团队 uitest-run 九直通 wire 形状（uitest 四期三线 T5，spec 2026-11-29
 *  §4）：UitestRunApi 九方法 → server:uitestRun* 九通道（connId 末位参，
 *  照 CaseLibraryApi/VaultApi 形状）。读面 GET 四通道（scheduleList/
 *  runList/runGet/runArtifact——主进程 remoteGetHandler query 串化）+
 *  写面 POST 五通道（scheduleCreate/scheduleDelete/scheduleToggle/
 *  scheduleRunNow/caseRun）。scheduleCreate/caseRun=member、三写面
 *  创建者或 owner（越权 403+审计）与 runArtifact 路径白名单（R94 逃逸
 *  400）在被控端直出真状态码，控制端原样透传不二次判权；caseRun/
 *  scheduleRunNow 出参 {accepted:true} 受理（202 语义）。 */
describe("UitestRunApi wire 形状（server:uitestRun* 九直通）", () => {
  it("读面 GET 四通道：query 载荷 + connId 末位（runList 可选 centralCaseId/limit）", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: [
          {
            taskId: 5,
            name: "夜间回归",
            scheduleJson: "{}",
            scheduleText: "每天 09:00",
            centralCaseIds: ["cc-1"],
            enabled: true,
            status: "active",
            statusNote: null,
            lastRunAt: null,
            nextRunAt: "2026-11-30T01:00:00.000Z",
            createdBy: "张三",
          },
        ],
        message: "success",
      },
    });
    await UitestRunApi.scheduleList("c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunScheduleList",
      {},
      "c1",
    );

    await UitestRunApi.runList("c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunRunList",
      {},
      "c1",
    );
    await UitestRunApi.runList("c1", "cc-1", 20);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunRunList",
      { centralCaseId: "cc-1", limit: 20 },
      "c1",
    );

    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { id: "run-1", steps: [], stepsSnapshotJson: "[]" },
        message: "success",
      },
    });
    await UitestRunApi.runGet("run-1", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunRunGet",
      { runId: "run-1" },
      "c1",
    );

    await UitestRunApi.runArtifact("uitest/runs/run-1/step-0.png", "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunRunArtifact",
      { relPath: "uitest/runs/run-1/step-0.png" },
      "c1",
    );
  });

  it("写面 POST 五通道：载荷直传 + connId 末位（scheduleCreate/caseRun 出参拆封）", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { taskId: 7 },
        message: "success",
      },
    });
    await expect(
      UitestRunApi.scheduleCreate(
        {
          name: "夜间回归",
          scheduleJson: '{"mode":"periodic","kind":"daily","time":"09:00"}',
          centralCaseIds: ["cc-1"],
        },
        "c1",
      ),
    ).resolves.toEqual({ taskId: 7 });
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunScheduleCreate",
      {
        name: "夜间回归",
        scheduleJson: '{"mode":"periodic","kind":"daily","time":"09:00"}',
        centralCaseIds: ["cc-1"],
      },
      "c1",
    );

    await UitestRunApi.scheduleDelete(5, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunScheduleDelete",
      { taskId: 5 },
      "c1",
    );

    await UitestRunApi.scheduleToggle({ taskId: 5, enabled: false }, "c1");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunScheduleToggle",
      { taskId: 5, enabled: false },
      "c1",
    );

    invokeMock.mockResolvedValue({
      status: 202,
      body: {
        code: "2000",
        success: true,
        data: { accepted: true },
        message: "success",
      },
    });
    await expect(UitestRunApi.scheduleRunNow(5, "c1")).resolves.toEqual({
      accepted: true,
    });
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunScheduleRunNow",
      { taskId: 5 },
      "c1",
    );

    await expect(UitestRunApi.caseRun("cc-1", "c1")).resolves.toEqual({
      accepted: true,
    });
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunCaseRun",
      { centralCaseId: "cc-1" },
      "c1",
    );
  });

  it("业务错信封 → RemoteRequestError（越权 403 code/message 原文）", async () => {
    invokeMock.mockResolvedValue({
      status: 403,
      body: {
        code: "4030",
        success: false,
        data: null,
        message: "仅创建者本人或 owner 可操作",
      },
    });
    const err = await UitestRunApi.scheduleDelete(5, "c1").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RemoteRequestError);
    expect(err).toMatchObject({
      code: "4030",
      message: "仅创建者本人或 owner 可操作",
    });
  });

  it("九直通全在 invoke 白名单（preload 放行面——缺登记渲染层 invoke 即拒；批 5 +runTraceRead）", () => {
    for (const channel of [
      "server:uitestRunScheduleCreate",
      "server:uitestRunScheduleList",
      "server:uitestRunScheduleDelete",
      "server:uitestRunScheduleToggle",
      "server:uitestRunScheduleRunNow",
      "server:uitestRunCaseRun",
      "server:uitestRunRunList",
      "server:uitestRunRunGet",
      "server:uitestRunRunArtifact",
      // trace 读（工程版批 5 EN13）：run 终态 trace.json 归属读直通
      "server:uitestRunRunTraceRead",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
  });
});

/** follow 两直通 wire 形状（uitest 四期五线 T3，spec 2026-11-30 §3）：
 *  UitestRunApi.followToggle/followList → server:uitestRunFollowToggle/
 *  FollowList 两通道（connId 末位参，照九直通形状；ENDPOINTS.uitestRun
 *  followToggle/followList 两键——capability 沿 uitestRun 不新开 R105）。
 *  followToggle 出参 {following}（R106 幂等切换）；followList 出参关注行[]
 *  （白名单三字段——UI following 态合并判定数据源）。 */
describe("follow 两直通 wire 形状（server:uitestRunFollow*）", () => {
  it("followToggle：POST {targetType, targetId} + connId 末位，出参 {following} 拆封", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { following: true },
        message: "success",
      },
    });
    await expect(
      UitestRunApi.followToggle(
        { targetType: "schedule", targetId: "5" },
        "c1",
      ),
    ).resolves.toEqual({ following: true });
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunFollowToggle",
      { targetType: "schedule", targetId: "5" },
      "c1",
    );

    await UitestRunApi.followToggle(
      { targetType: "case", targetId: "cc-1" },
      "c1",
    );
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunFollowToggle",
      { targetType: "case", targetId: "cc-1" },
      "c1",
    );
  });

  it("followList：GET {} + connId 末位，关注行[] 拆封", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: [
          {
            targetType: "case",
            targetId: "cc-1",
            createdAt: "2026-11-30T00:00:00.000Z",
          },
        ],
        message: "success",
      },
    });
    await expect(UitestRunApi.followList("c1")).resolves.toEqual([
      {
        targetType: "case",
        targetId: "cc-1",
        createdAt: "2026-11-30T00:00:00.000Z",
      },
    ]);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:uitestRunFollowList",
      {},
      "c1",
    );
  });

  it("两通道在 invoke 白名单（preload 放行面）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("server:uitestRunFollowToggle");
    expect(IPC_INVOKE_ALLOWLIST).toContain("server:uitestRunFollowList");
  });
});

/** Hook 审阅四直通的主机路由 wire 形状（HK 批 3 Task 7，裁定 R86）：HooksApi
 *  四方法——本地走原 IPC 通道（参数逐字不变），远程走 server:hooks* 四通道
 *  （connId 末位参，VaultApi 同形）；业务错信封 → RemoteRequestError（成员
 *  403 / 未知指纹与未绑定空间 404 在被控端直出真状态码，控制端不二次判权）。 */
describe("HooksApi 主机路由 wire 形状（server:hooks* 四直通）", () => {
  const switchRemote = (): void => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
  };

  afterEach(() => {
    useHostStore.getState().switchHost({ kind: "local" });
  });

  it("本地主机：原 IPC 通道，参数逐字不变", async () => {
    await HooksApi.list(null);
    await HooksApi.approve("fp1", 3);
    await HooksApi.reject("fp1", null);
    await HooksApi.recentRuns();
    expect(invokeMock.mock.calls).toEqual([
      ["hooks:list", null],
      ["hooks:approve", "fp1", 3],
      ["hooks:reject", "fp1", null],
      ["hooks:recentRuns"],
    ]);
  });

  it("远程主机：GET 读面 query 串化（未选工作空间发 {}）+ POST 写面载荷 + connId 末位", async () => {
    switchRemote();
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { enabled: true, files: [], hooks: [], pendingCount: 0 },
        message: "success",
      },
    });
    const view = await HooksApi.list(null);
    expect(invokeMock).toHaveBeenLastCalledWith("server:hooksList", {}, "c1");
    expect(view.pendingCount).toBe(0);
    await HooksApi.list(3);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksList",
      { workspaceId: 3 },
      "c1",
    );

    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { fingerprint: "fp1", approval: "approved" },
        message: "success",
      },
    });
    await HooksApi.approve("fp1", 3);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksApprove",
      { fingerprint: "fp1", workspaceId: 3 },
      "c1",
    );
    await HooksApi.reject("fp1", null);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksReject",
      { fingerprint: "fp1" },
      "c1",
    );
    await HooksApi.recentRuns();
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksRecentRuns",
      {},
      "c1",
    );
  });

  it("远程业务错信封 → RemoteRequestError；成员 403 由 isHooksForbidden 判定（信封 message 为错误码原样保留）", async () => {
    switchRemote();
    invokeMock.mockResolvedValue({
      status: 404,
      body: {
        code: "4040",
        success: false,
        data: null,
        message: "HOOK_NOT_FOUND",
      },
    });
    const missing = await HooksApi.approve("gone", null).then(
      () => null,
      (e: unknown) => e,
    );
    expect(missing).toMatchObject({
      code: "4040",
      message: "HOOK_NOT_FOUND",
    });
    expect(isHooksForbidden(missing)).toBe(false);

    invokeMock.mockResolvedValue({
      status: 403,
      body: {
        code: "4030",
        success: false,
        data: null,
        message: "Forbidden resource",
      },
    });
    const forbidden = await HooksApi.list(null).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isHooksForbidden(forbidden)).toBe(true);
    expect(HOOKS_FORBIDDEN_CODE).toBe("4030");
  });

  it("四直通在 invoke 白名单；openConfig 无远程通道", () => {
    for (const channel of [
      "server:hooksList",
      "server:hooksApprove",
      "server:hooksReject",
      "server:hooksRecentRuns",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    expect(IPC_INVOKE_ALLOWLIST).not.toContain("server:hooksOpenConfig");
  });
});
