// @vitest-environment jsdom
/**
 * GraphApi 的保存来源与版本历史通道（工作流版本历史批）：
 * - 本机主机：update 原样把 saveSource 交给主进程（主进程按它给这一版标来源）；
 *   三个版本通道放行、走 invoke 原通道
 * - 远程主机：update 与 create 的请求体逐字段组、不带 saveSource（无头端没有这个
 *   字段——计划期裁定 7）；三个版本通道显式拒绝（无头端没有对应端点），不落本地通道
 * 替身：@/lib/ipc 的 invoke、host-routing/remote-catalog 的 remoteGraphSave；
 * 主机用 useHostStore.getState().switchHost 切（同 orchestration-route.test.ts）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@/lib/ipc", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  on: () => () => {},
}));

const remoteCatalog = vi.hoisted(() => ({ remoteGraphSave: vi.fn() }));
vi.mock("@/domains/ai/host-routing/remote-catalog", () => ({
  remoteGraphSave: (...args: unknown[]) =>
    remoteCatalog.remoteGraphSave(...args),
}));

import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { GraphApi } from "../../src-react/domains/ai/orchestration/api/orchestration.api";

/** 远程主机的连接 id */
const CONN_ID = "conn-x";

/** AI 编排面板应用后的保存：带 saveSource（渲染层只会带 "ai"） */
const AI_SAVED = {
  name: "调研成文",
  graphJson: '{"nodes":[]}',
  version: 2,
  saveSource: "ai",
} as const;

/** 新建的入参：AI 编排面板新建工作流时同样带 saveSource */
const AI_CREATED = {
  name: "调研成文",
  description: "备注",
  graphJson: '{"nodes":[]}',
  saveSource: "ai",
} as const;

/** 保存后主进程回的图记录 */
const RECORD = {
  id: 5,
  name: "调研成文",
  graphJson: '{"nodes":[]}',
  version: 3,
  enabled: true,
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-21T00:00:00.000Z",
  nodeCount: 0,
};

function switchRemote(): void {
  useHostStore.getState().switchHost({ kind: "remote", connId: CONN_ID });
}

beforeEach(() => {
  invoke.mockReset();
  remoteCatalog.remoteGraphSave.mockReset();
  useHostStore.getState().switchHost({ kind: "local" });
});

describe("GraphApi.update / create 的保存来源", () => {
  it("本机：update 原样把 saveSource 交给主进程", async () => {
    invoke.mockResolvedValue(RECORD);
    await expect(GraphApi.update(5, AI_SAVED)).resolves.toBe(RECORD);
    expect(invoke).toHaveBeenCalledWith("orchestration:update", 5, AI_SAVED);
    expect(remoteCatalog.remoteGraphSave).not.toHaveBeenCalled();
  });

  it("远程：请求体不带 saveSource", async () => {
    switchRemote();
    remoteCatalog.remoteGraphSave.mockResolvedValue(RECORD);
    await expect(GraphApi.update(5, AI_SAVED)).resolves.toBe(RECORD);
    // 与加 saveSource 之前逐字段相同：名称、描述、图、乐观锁版本号、id
    expect(remoteCatalog.remoteGraphSave).toHaveBeenCalledWith(
      { name: AI_SAVED.name, graphJson: AI_SAVED.graphJson, version: 2, id: 5 },
      CONN_ID,
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("远程：create 的请求体同样逐字段组、不带 saveSource", async () => {
    switchRemote();
    remoteCatalog.remoteGraphSave.mockResolvedValue(RECORD);
    await expect(GraphApi.create(AI_CREATED)).resolves.toBe(RECORD);
    // 新建只有名称、描述、图三样——没有 id 与乐观锁版本号，也没有 saveSource
    expect(remoteCatalog.remoteGraphSave).toHaveBeenCalledWith(
      {
        name: AI_CREATED.name,
        description: AI_CREATED.description,
        graphJson: AI_CREATED.graphJson,
      },
      CONN_ID,
    );
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("版本历史的三个通道", () => {
  it("三个版本通道在本机放行、在远程主机下拒绝", async () => {
    // 本机：走 invoke 原通道，位置参数原样，回包原样交回
    const items = [{ id: 101, version: 1 }];
    const detail = { id: 101, version: 1, diff: null };
    invoke
      .mockResolvedValueOnce(items)
      .mockResolvedValueOnce(detail)
      .mockResolvedValueOnce(RECORD);
    await expect(GraphApi.graphVersions(5)).resolves.toBe(items);
    await expect(GraphApi.graphVersionGet(5, 101)).resolves.toBe(detail);
    await expect(GraphApi.graphVersionRollback(5, 101, 3)).resolves.toBe(
      RECORD,
    );
    expect(invoke.mock.calls).toEqual([
      ["orchestration:graphVersions", 5],
      ["orchestration:graphVersionGet", 5, 101],
      ["orchestration:graphVersionRollback", 5, 101, 3],
    ]);

    // 远程主机：没有版本历史的端点——三个方法都拒绝，不落本地通道
    switchRemote();
    invoke.mockClear();
    for (const call of [
      () => GraphApi.graphVersions(5),
      () => GraphApi.graphVersionGet(5, 101),
      () => GraphApi.graphVersionRollback(5, 101, 3),
    ]) {
      await expect(call()).rejects.toThrowError("远程主机暂不支持版本历史");
    }
    expect(invoke).not.toHaveBeenCalled();
    expect(remoteCatalog.remoteGraphSave).not.toHaveBeenCalled();
  });
});
