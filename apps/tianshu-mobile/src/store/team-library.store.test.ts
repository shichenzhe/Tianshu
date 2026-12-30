/** team-library.store 结局分支钉测（2026-12-30 移动端接入批）：pull 的
 *  outcome 分流、单飞守卫、pulled 后重绑清单与图列表刷新。API 层整替。 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => ({
  graphLibraryList: vi.fn(),
  graphLibraryPull: vi.fn(),
}));

vi.mock("../transport/graph-library-api", () => apiMock);

const loadGraphs = vi.fn();

vi.mock("./orchestration.store", () => ({
  useOrchestrationStore: { getState: () => ({ loadGraphs }) },
}));

import { useTeamLibraryStore } from "./team-library.store";

const entry = { id: "u1", name: "中心图", version: 2 };

function resetStore(): void {
  useTeamLibraryStore.setState({
    entries: [],
    loading: false,
    pullingId: null,
    lastRebind: null,
  });
  apiMock.graphLibraryList.mockReset();
  apiMock.graphLibraryPull.mockReset();
  loadGraphs.mockReset();
}

beforeEach(resetStore);

describe("loadList", () => {
  it("成功写 entries；失败保守清 loading 不动旧表", async () => {
    apiMock.graphLibraryList.mockResolvedValue({
      ok: true,
      data: [entry],
    });
    await useTeamLibraryStore.getState().loadList();
    expect(useTeamLibraryStore.getState().entries).toEqual([entry]);
    expect(useTeamLibraryStore.getState().loading).toBe(false);

    apiMock.graphLibraryList.mockResolvedValue({
      ok: false,
      code: "4010",
      message: "成员凭据缺失或无效",
    });
    await useTeamLibraryStore.getState().loadList();
    expect(useTeamLibraryStore.getState().entries).toEqual([entry]);
    expect(useTeamLibraryStore.getState().loading).toBe(false);
  });
});

describe("pull 结局分支", () => {
  it("pulled：记重绑清单（空清单不记）+ 刷新无头端图列表，回新建/更新计数", async () => {
    apiMock.graphLibraryPull.mockResolvedValue({
      ok: true,
      data: {
        outcome: "pulled",
        pulled: [
          { localId: 1, centralId: "u1", created: true, aligned: false },
          { localId: 2, centralId: "u0", created: false, aligned: false },
        ],
        rebind: [
          {
            graphId: 1,
            graphName: "中心图",
            nodeName: "n1",
            nodeKind: "llm",
            kind: "model",
            refId: 9,
            hit: false,
          },
        ],
      },
    });
    const r = await useTeamLibraryStore.getState().pull(entry);
    expect(r).toEqual({ kind: "pulled", created: 1, updated: 1 });
    expect(loadGraphs).toHaveBeenCalledTimes(1);
    expect(useTeamLibraryStore.getState().lastRebind).toEqual({
      centralName: "中心图",
      hits: [
        {
          graphId: 1,
          graphName: "中心图",
          nodeName: "n1",
          nodeKind: "llm",
          kind: "model",
          refId: 9,
          hit: false,
        },
      ],
    });
    expect(useTeamLibraryStore.getState().pullingId).toBeNull();

    // 空重绑清单：不记（免一次无意义弹层）
    apiMock.graphLibraryPull.mockResolvedValue({
      ok: true,
      data: { outcome: "pulled", pulled: [], rebind: [] },
    });
    await useTeamLibraryStore.getState().pull(entry);
    expect(useTeamLibraryStore.getState().lastRebind).toBeNull();
  });

  it("needOverwriteConfirm 原样回臂（screen 弹覆盖确认后带 confirmOverwrite 重调）", async () => {
    apiMock.graphLibraryPull.mockResolvedValue({
      ok: true,
      data: { outcome: "needOverwriteConfirm", names: ["镜像甲"] },
    });
    const r = await useTeamLibraryStore.getState().pull(entry);
    expect(r).toEqual({ kind: "needOverwriteConfirm", names: ["镜像甲"] });
    expect(loadGraphs).not.toHaveBeenCalled();
  });

  it("detached 刷新图列表；blocked/localChanged 原样回臂且不刷新", async () => {
    apiMock.graphLibraryPull.mockResolvedValue({
      ok: true,
      data: { outcome: "detached" },
    });
    expect(await useTeamLibraryStore.getState().pull(entry)).toEqual({
      kind: "detached",
    });
    expect(loadGraphs).toHaveBeenCalledTimes(1);

    apiMock.graphLibraryPull.mockResolvedValue({
      ok: true,
      data: {
        outcome: "blocked",
        code: "GRAPH_LIB_CLOSURE_MISSING",
        names: ["子图"],
      },
    });
    expect(await useTeamLibraryStore.getState().pull(entry)).toEqual({
      kind: "blocked",
      code: "GRAPH_LIB_CLOSURE_MISSING",
      names: ["子图"],
    });
    expect(loadGraphs).toHaveBeenCalledTimes(1);

    apiMock.graphLibraryPull.mockResolvedValue({
      ok: true,
      data: { outcome: "localChanged" },
    });
    expect(await useTeamLibraryStore.getState().pull(entry)).toEqual({
      kind: "localChanged",
    });
    expect(loadGraphs).toHaveBeenCalledTimes(1);
  });

  it("wire 失败回 error 臂（message 透传）；confirmOverwrite 透传载荷", async () => {
    apiMock.graphLibraryPull.mockResolvedValue({
      ok: false,
      code: "",
      message: "网络异常",
    });
    expect(await useTeamLibraryStore.getState().pull(entry)).toEqual({
      kind: "error",
      message: "网络异常",
    });
    await useTeamLibraryStore.getState().pull(entry, true);
    expect(apiMock.graphLibraryPull).toHaveBeenLastCalledWith({
      centralId: "u1",
      confirmOverwrite: true,
    });
  });

  it("单飞守卫：在途时第二笔直接 error 短路（不重复发请求）", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    apiMock.graphLibraryPull.mockImplementation(() =>
      gate.then(() => ({
        ok: true,
        data: { outcome: "detached" },
      })),
    );
    const first = useTeamLibraryStore.getState().pull(entry);
    const second = await useTeamLibraryStore.getState().pull(entry);
    expect(second).toEqual({ kind: "error", message: "" });
    expect(apiMock.graphLibraryPull).toHaveBeenCalledTimes(1);
    release();
    const r = await first;
    expect(r).toEqual({ kind: "detached" });
    expect(useTeamLibraryStore.getState().pullingId).toBeNull();
  });
});
