/**
 * ServerApi 会话写面 wire 形状锁定（2026-11-09 远程删除报「会话不存在」
 * 修复随批）：sessionDelete 此前发 {sessionId}，而两端被控端（桌面 face
 * handleDelete 读 body.id、无头端 SessionIdDto.id）都期待 {id}——asInt
 * (undefined)=null 直接 4040「会话不存在」，请求到端但载荷解不出 id。
 * 本测试 mock @/lib/ipc 的 invoke，把各 session 写端点的 wire 形状逐字
 * 锁死（跨段终验清单「载荷字段接线」项——层间 mock（session-route.test）
 * 断言不到 wire 层，错位即由此漏网）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: invokeMock,
  on: vi.fn(),
}));

import { IPC_INVOKE_ALLOWLIST } from "../../../electron/commons/ipc-channels";
import ServerApi from "../../../src-react/domains/ai/server/api/server.api";
import CaseLibraryApi, {
  CaseVersionConflictError,
} from "../../../src-react/domains/ai/uitest/api/case-library.api";
import { RemoteRequestError } from "../../../src-react/domains/ai/server/api/server.api";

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
