/**
 * 远程试运行适配器（host-routing/adapters/orchestration.ts 的 remoteGraphRunTest）：
 * 图行取自全量列表（remoteGraphList 续页到取完）——目标图排在远端图列表第二页时
 * 续页找到、不报 GRAPH_NOT_FOUND；全量列表里都没有才报。graph.api.ts / server.api.ts
 * 整体替身（先例 tests/ai/orchestration-route.test.ts）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const remoteGraphApi = vi.hoisted(() => ({
  graphList: vi.fn(),
  graphSave: vi.fn(),
  graphRun: vi.fn(),
}));
vi.mock("../../../src-react/domains/ai/server/api/graph.api", () => ({
  default: remoteGraphApi,
}));
vi.mock("../../../src-react/domains/ai/server/api/server.api", () => ({
  default: { listConnections: vi.fn() },
  requestRemote: vi.fn(),
  LOCAL_CONNECTION_ID: "local",
  newConnectionId: vi.fn(() => "conn-x"),
  on: () => () => {},
  onRemoteChunk: () => () => {},
  onRemoteEvent: () => () => {},
}));

import { remoteGraphRunTest } from "../../../src-react/domains/ai/host-routing/adapters/orchestration";

/** 适配器续页用的页大小（与适配器的 ORCH_LIST_PAGE_SIZE 同值） */
const PAGE_SIZE = 200;

/** 远端图列表的 count 行：id 自 from 起连号 */
function rows(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: from + i,
    name: `图 ${from + i}`,
    description: null,
    graphJson: '{"nodes":[]}',
    version: 1,
    enabled: true,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    nodeCount: 0,
  }));
}

describe("remoteGraphRunTest（远程试运行适配器）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    remoteGraphApi.graphRun.mockResolvedValue({ runId: 99 });
  });

  it("目标图排在远端图列表第二页：续页找到、试运行不报 GRAPH_NOT_FOUND", async () => {
    // 第一页 200 条（id 1..200）不含目标 201；第二页才是它
    remoteGraphApi.graphList
      .mockResolvedValueOnce({ total: 201, records: rows(1, PAGE_SIZE) })
      .mockResolvedValueOnce({ total: 201, records: rows(201, 1) });

    await expect(
      remoteGraphRunTest(201, { a: 1 }, 4, undefined, "conn-x"),
    ).resolves.toEqual({ runId: 99 });

    expect(remoteGraphApi.graphList).toHaveBeenCalledTimes(2);
    expect(remoteGraphApi.graphList).toHaveBeenNthCalledWith(
      1,
      { page: 1, pageSize: PAGE_SIZE },
      "conn-x",
    );
    expect(remoteGraphApi.graphList).toHaveBeenNthCalledWith(
      2,
      { page: 2, pageSize: PAGE_SIZE },
      "conn-x",
    );
    // 没带草稿：不先保存，直接以目标图的 id 发起运行
    expect(remoteGraphApi.graphSave).not.toHaveBeenCalled();
    expect(remoteGraphApi.graphRun).toHaveBeenCalledWith(
      201,
      "conn-x",
      { a: 1 },
      4,
    );
  });

  it("全量列表里没有这个图：仍报 GRAPH_NOT_FOUND，不发运行", async () => {
    remoteGraphApi.graphList.mockResolvedValueOnce({
      total: PAGE_SIZE,
      records: rows(1, PAGE_SIZE),
    });

    await expect(
      remoteGraphRunTest(999, {}, 4, undefined, "conn-x"),
    ).rejects.toThrow("GRAPH_NOT_FOUND");
    expect(remoteGraphApi.graphRun).not.toHaveBeenCalled();
  });
});
