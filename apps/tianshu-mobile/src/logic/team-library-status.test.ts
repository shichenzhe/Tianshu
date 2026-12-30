/** team-library-status 接线钉测（2026-12-30 移动端接入批）：无头端图行
 *  → 状态行表 → core 五态判定（core 纯函数本体在 core 包已测，这里钉
 *  mobile 侧的接线与 GraphRecord 镜像三列缺省的容错）。 */
import { describe, expect, it } from "vitest";
import type { GraphRecord } from "@tianshu/protocol";

import {
  entryNeedsConfirm,
  entryStateOf,
  statusIndexOf,
} from "./team-library-status";

function graphRow(over: Partial<GraphRecord> & { id: number }): GraphRecord {
  return {
    name: `图${over.id}`,
    graphJson: "{}",
    version: 1,
    enabled: true,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    nodeCount: 1,
    ...over,
  };
}

describe("statusIndexOf", () => {
  it("只收镜像行（centralId 非空）；三列缺省容错为 null", () => {
    const index = statusIndexOf([
      graphRow({
        id: 1,
        centralId: "u1",
        centralVersion: 2,
        lastSyncedLocalVersion: 1,
      }),
      graphRow({ id: 2 }),
      graphRow({ id: 3, centralId: null }),
    ]);
    expect(Object.keys(index)).toEqual(["1"]);
    expect(index["1"]).toEqual({
      centralId: "u1",
      centralVersion: 2,
      lastSyncedLocalVersion: 1,
      localVersion: 1,
    });
  });
});

describe("entryStateOf（core 判定接线的冒烟——语义本体在 core 包测试）", () => {
  it("无镜像 → null；与中心一致 / 中心有更新 / 本地有改三态接线正确", () => {
    const graphs = [
      graphRow({
        id: 1,
        version: 3,
        centralId: "u1",
        centralVersion: 2,
        lastSyncedLocalVersion: 3,
      }),
      graphRow({
        id: 2,
        version: 1,
        centralId: "u2",
        centralVersion: 1,
        lastSyncedLocalVersion: 1,
      }),
    ];
    // u1：本地 version 3 ≠ 对齐基线 3？——相等即没改；中心 2 < 列表 version 5 → centralAhead
    expect(entryStateOf(graphs, { id: "u1", version: 5 })).toBe("centralAhead");
    // u2：完全对齐
    expect(entryStateOf(graphs, { id: "u2", version: 1 })).toBe("synced");
    // 无镜像
    expect(entryStateOf(graphs, { id: "u9", version: 1 })).toBeNull();
    // 本地有改：lastSyncedLocalVersion ≠ 本地 version
    const changed = [
      graphRow({
        id: 1,
        version: 2,
        centralId: "u1",
        centralVersion: 1,
        lastSyncedLocalVersion: 1,
      }),
    ];
    expect(entryStateOf(changed, { id: "u1", version: 1 })).toBe(
      "localChanged",
    );
  });

  it("entryNeedsConfirm：localChanged / diverged 要确认，其余不", () => {
    expect(entryNeedsConfirm("localChanged")).toBe(true);
    expect(entryNeedsConfirm("diverged")).toBe(true);
    expect(entryNeedsConfirm("centralAhead")).toBe(false);
    expect(entryNeedsConfirm("synced")).toBe(false);
    expect(entryNeedsConfirm("local")).toBe(false);
    expect(entryNeedsConfirm(null)).toBe(false);
  });
});
