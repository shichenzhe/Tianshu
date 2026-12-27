/**
 * 工作流版本历史的记录（工作流版本历史批，设计 §5.2）：给图记一版——读图当前
 * 这一行，与该图最新一版比较，名称 / 描述 / 图有任一处不同才记；这个图还没有
 * 版本必记第 1 版；每图留最近 50 版。读或写出错不抛、有告警（记版本失败不挡
 * 保存）。替身库（prisma-client / Log 的替身照 graph-run-presets.test.ts）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  graphDefinition: { findFirst: vi.fn() },
  graphDefinitionVersion: {
    findFirst: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: prisma }));
const log = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: log.warn, info: vi.fn(), error: vi.fn() },
}));

import {
  GRAPH_VERSION_KEEP,
  recordGraphVersion,
} from "../../electron/domains/ai/orchestration/graph-versions";

const GRAPH_ID = 5;
const UID = 1;

/** 记进版本的三样（图当前这一行里的） */
const CONTENT = {
  name: "调研成文",
  description: null as string | null,
  graphJson: '{"nodes":[]}',
};

/** 库里的图行 / 版本行：三样 + 覆写 */
const stored = (over: Partial<typeof CONTENT> = {}) => ({
  ...CONTENT,
  ...over,
});

/** 这个图最新的一版（没有版本传 null）；内容缺省与图当前这一行相同 */
const latest = (version: number | null, over: Partial<typeof CONTENT> = {}) =>
  prisma.graphDefinitionVersion.findFirst.mockResolvedValue(
    version === null ? null : { version, ...stored(over) },
  );

/** create 恰好被调一次时它收到的入参 */
const created = () => {
  const calls = prisma.graphDefinitionVersion.create.mock.calls;
  expect(calls).toHaveLength(1);
  return calls[0][0] as { data: Record<string, unknown> };
};

beforeEach(() => {
  vi.resetAllMocks();
  prisma.graphDefinition.findFirst.mockResolvedValue(stored());
  // 与真客户端一致：没有版本时 findFirst 回 null（不是 undefined）
  prisma.graphDefinitionVersion.findFirst.mockResolvedValue(null);
});

describe("recordGraphVersion", () => {
  it("没有版本：记第 1 版——内容取图当前这一行", async () => {
    latest(null);
    await recordGraphVersion(GRAPH_ID, UID, "human");
    // 归属校验就在读图行里：只读本人名下的这一行
    expect(prisma.graphDefinition.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: GRAPH_ID, userId: UID } }),
    );
    // 最新一版 = 这个图编号最大的那一行
    expect(prisma.graphDefinitionVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { graphId: GRAPH_ID },
        orderBy: { version: "desc" },
      }),
    );
    expect(created()).toEqual({
      data: {
        userId: UID,
        graphId: GRAPH_ID,
        version: 1,
        source: "human",
        ...CONTENT,
      },
    });
  });

  it("名称、描述、图三样里任一样变了才记（版本号是最新一版加一）；一样没变不记", async () => {
    // 最新一版与图当前这一行三样全同：不记
    latest(7);
    await recordGraphVersion(GRAPH_ID, UID, "human");
    expect(prisma.graphDefinitionVersion.create).not.toHaveBeenCalled();

    // 三种变化各记一版
    const changes: Array<Partial<typeof CONTENT>> = [
      { name: "改过的名" },
      { description: "补了描述" },
      { graphJson: '{"nodes":[1]}' },
    ];
    for (const change of changes) {
      prisma.graphDefinitionVersion.create.mockClear();
      latest(7);
      prisma.graphDefinition.findFirst.mockResolvedValue(stored(change));
      await recordGraphVersion(GRAPH_ID, UID, "human");
      expect(created()).toEqual({
        data: {
          userId: UID,
          graphId: GRAPH_ID,
          version: 8,
          source: "human",
          ...stored(change),
        },
      });
    }
  });

  it("图不在本人名下（或已删）：不记、不抛、不告警", async () => {
    prisma.graphDefinition.findFirst.mockResolvedValue(null);
    await expect(
      recordGraphVersion(GRAPH_ID, UID, "human"),
    ).resolves.toBeUndefined();
    expect(prisma.graphDefinitionVersion.findFirst).not.toHaveBeenCalled();
    expect(prisma.graphDefinitionVersion.create).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("超过 50 版删最旧的：记第 51 版后删第 1 版；这次记的是第 50 版时不删", async () => {
    latest(GRAPH_VERSION_KEEP, { name: "上一版的名" });
    await recordGraphVersion(GRAPH_ID, UID, "human");
    expect(created().data).toMatchObject({
      version: GRAPH_VERSION_KEEP + 1,
    });
    expect(prisma.graphDefinitionVersion.deleteMany).toHaveBeenCalledWith({
      where: { graphId: GRAPH_ID, version: { lte: 1 } },
    });

    prisma.graphDefinitionVersion.create.mockClear();
    prisma.graphDefinitionVersion.deleteMany.mockClear();
    latest(GRAPH_VERSION_KEEP - 1, { name: "上一版的名" });
    await recordGraphVersion(GRAPH_ID, UID, "human");
    expect(created().data).toMatchObject({ version: GRAPH_VERSION_KEEP });
    expect(prisma.graphDefinitionVersion.deleteMany).not.toHaveBeenCalled();
  });

  it("读或写出错：不抛、有告警（文案带图 id 与来源；记版本失败与清理旧版失败分得清）", async () => {
    const boom = new Error("database is locked");
    // 读图行 / 读最新一版 / 写版本行，各拒一次：每一步的告警都带得上那一句话的原因
    for (const failing of [
      prisma.graphDefinition.findFirst,
      prisma.graphDefinitionVersion.findFirst,
      prisma.graphDefinitionVersion.create,
    ]) {
      failing.mockRejectedValueOnce(boom);
      log.warn.mockClear();
      await expect(
        recordGraphVersion(GRAPH_ID, UID, "ai"),
      ).resolves.toBeUndefined();
      expect(log.warn).toHaveBeenCalledTimes(1);
      const message = String(log.warn.mock.calls[0][0]);
      expect(message).toContain(`图 ${GRAPH_ID}`);
      expect(message).toContain("记版本失败");
      expect(message).toContain("来源 ai");
      expect(message).toContain("database is locked");
    }

    // 清理旧版失败是另一句：这一版已经记上，不说「记版本失败」
    log.warn.mockClear();
    latest(GRAPH_VERSION_KEEP, { name: "上一版的名" });
    prisma.graphDefinitionVersion.create.mockClear();
    prisma.graphDefinitionVersion.deleteMany.mockRejectedValueOnce(boom);
    await expect(
      recordGraphVersion(GRAPH_ID, UID, "human"),
    ).resolves.toBeUndefined();
    expect(prisma.graphDefinitionVersion.create).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const message = String(log.warn.mock.calls[0][0]);
    expect(message).toContain("清理旧版失败");
    expect(message).toContain("来源 human");
    expect(message).toContain("database is locked");
  });
});
