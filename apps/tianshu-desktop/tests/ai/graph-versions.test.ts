/**
 * 工作流版本历史的记录与读取（工作流版本历史批，设计 §5.2）。
 * 记录：给图记一版——读图当前这一行，与该图最新一版比较，名称 / 描述 / 图有
 * 任一处不同才记；这个图还没有版本必记第 1 版；每图留最近 50 版。读或写出错
 * 不抛、有告警（记版本失败不挡保存）。
 * 读取（任务 4）：三个通道的本体——列表（新的在前，每行带相对前一版的摘要）、
 * 某一版（带相对上一版的完整差异）、恢复到某一版（经仓库的 updateGraph 再保存
 * 一次：带乐观锁版本号、来源 rollback）。
 * 替身库（prisma-client / Log 的替身照 graph-run-presets.test.ts）；对比与校验
 * 用真实现——@tianshu/core/graph-version-diff 子路径与渲染层的 graph.schema。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  graphDefinition: { findFirst: vi.fn() },
  graphDefinitionVersion: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: prisma }));
const log = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: log.warn, info: vi.fn(), error: vi.fn() },
}));
/** 通道处理器登记表替身（照 graph-repo.test.ts 的 channelHandlers）：按通道名取
 *  handleUser 的内层处理器 */
const channelHandlers = vi.hoisted(
  () => new Map<string, (...args: unknown[]) => unknown>(),
);
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: (...args: unknown[]) => unknown) => {
    channelHandlers.set(channel, handler);
  },
}));

import {
  GRAPH_VERSION_KEEP,
  getGraphVersion,
  listGraphVersions,
  recordGraphVersion,
  registerGraphVersionHandlers,
  rollbackGraphVersion,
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

  it("描述的空串与 null 等价：名称与图相同就不记（workflow_write 与恢复存空串、编辑器存 null）", async () => {
    // 最新一版存的是空串、图行是 null（再反过来一次）：按语义相同——不记
    for (const [kept, current] of [
      ["", null],
      [null, ""],
    ] as Array<[string | null, string | null]>) {
      latest(3, { description: kept });
      prisma.graphDefinition.findFirst.mockResolvedValue(
        stored({ description: current }),
      );
      await recordGraphVersion(GRAPH_ID, UID, "human");
    }
    expect(prisma.graphDefinitionVersion.create).not.toHaveBeenCalled();

    // 描述真的变了（空 → 有字）才记：记下的仍是图行上原样的值
    latest(3, { description: "" });
    prisma.graphDefinition.findFirst.mockResolvedValue(
      stored({ description: "补了描述" }),
    );
    await recordGraphVersion(GRAPH_ID, UID, "human");
    expect(created()).toEqual({
      data: {
        userId: UID,
        graphId: GRAPH_ID,
        version: 4,
        source: "human",
        ...stored({ description: "补了描述" }),
      },
    });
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

// ─── 读取：列表 / 某一版 / 恢复（任务 4） ───

/** 通道登记时交进来的仓库写入口（恢复经它落库） */
const updateGraph = vi.fn();

/** 链式合法图：开始 → nodeIds 依次 → END */
function chainGraph(nodeIds: string[]): string {
  const nodes = [
    { id: "start", name: "开始", kind: "start", variables: [] },
    ...nodeIds.map((id) => ({
      id,
      name: id,
      kind: "llm",
      modelId: 3,
      prompt: `提示词 ${id}`,
      tools: false,
      outputMode: "text",
    })),
  ];
  const ids = ["start", ...nodeIds, "END"];
  const edges = ids.slice(1).map((to, i) => ({ from: ids[i], to }));
  return JSON.stringify({ version: 1, inputSchema: {}, nodes, edges });
}

/** 库里的一行版本：内容缺省是 开始 → collect → report 的链（快照里三个节点），记于
 *  2026-12-20 加版本号 */
function versionRow(version: number, over: Record<string, unknown> = {}) {
  return {
    id: 100 + version,
    graphId: GRAPH_ID,
    userId: UID,
    version,
    source: "human",
    name: "调研成文",
    description: null,
    graphJson: chainGraph(["collect", "report"]),
    createdAt: new Date(Date.UTC(2026, 11, 20 + version)),
    ...over,
  };
}

type VersionRowLike = Record<string, unknown>;

/** 版本表替身：列表回这些行（库里按 version 升序），单行查询按 where 在这些行里
 *  找——where 里带几个键就比几个键，别人名下的行按 userId 就筛掉了 */
function stubVersionRows(rows: VersionRowLike[]): void {
  prisma.graphDefinitionVersion.findMany.mockResolvedValue(rows);
  prisma.graphDefinitionVersion.findFirst.mockImplementation(
    async (args: { where: Record<string, unknown> }) =>
      rows.find((row) =>
        Object.entries(args.where).every(([key, value]) => row[key] === value),
      ) ?? null,
  );
}

/** 某个通道的处理器（handleUser 的内层函数：event、userId、位置参数……） */
function handler(channel: string) {
  const found = channelHandlers.get(channel);
  if (!found) {
    throw new Error(`${channel} 没有登记处理器`);
  }
  return found as (
    event: unknown,
    userId: number,
    ...args: unknown[]
  ) => Promise<unknown>;
}

/** 第 2 版相对第 1 版：加了一个节点；连线加两条、删一条（collect → END 换成
 *  collect → report、report → END） */
const SUMMARY_ONE_MORE_NODE = {
  nodesAdded: 1,
  nodesRemoved: 0,
  nodesChanged: 0,
  edgesAdded: 2,
  edgesRemoved: 1,
  edgesChanged: 0,
  graphChanged: false,
};
/** 只改了名称：节点与连线都没条目，图级有变化 */
const SUMMARY_RENAMED = {
  nodesAdded: 0,
  nodesRemoved: 0,
  nodesChanged: 0,
  edgesAdded: 0,
  edgesRemoved: 0,
  edgesChanged: 0,
  graphChanged: true,
};

describe("三个通道：列表 / 某一版 / 恢复", () => {
  beforeEach(() => {
    registerGraphVersionHandlers({ updateGraph });
  });

  describe("版本列表（orchestration:graphVersions）", () => {
    it("列表新的在前、带摘要；第 1 版没有摘要；上一版不是紧邻的前一版（漏记过一版）时摘要为 null", async () => {
      // 库里 1、2、3、5 四行（第 4 版漏记）；第 3 版只改了名称与描述
      stubVersionRows([
        versionRow(1, { graphJson: chainGraph(["collect"]) }),
        versionRow(2),
        versionRow(3, {
          name: "改过的名",
          description: "补了描述",
          source: "ai",
        }),
        versionRow(5, {
          graphJson: chainGraph(["collect", "report", "draft"]),
        }),
      ]);
      const items = await listGraphVersions(GRAPH_ID, UID);
      // 全部版本行按 version 升序取（摘要照次序逐条与上一行比），出参新的在前
      expect(prisma.graphDefinitionVersion.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { graphId: GRAPH_ID, userId: UID },
          orderBy: { version: "asc" },
        }),
      );
      expect(items.map((item) => item.version)).toEqual([5, 3, 2, 1]);
      // 第 1 版没有可对照的上一版；元信息是这一版自己的，节点数取自快照
      // （快照里有几个节点就是几个——开始节点算在内）
      expect(items[3]).toMatchObject({
        id: 101,
        version: 1,
        source: "human",
        name: "调研成文",
        description: null,
        nodeCount: 2,
        summary: null,
      });
      expect(items[3].createdAt).toBe("2026-12-21T00:00:00.000Z");
      // 第 2 版比第 1 版多一个节点
      expect(items[2].summary).toEqual(SUMMARY_ONE_MORE_NODE);
      // 第 3 版只改名：图级有变化；来源、名称、描述都是这一版自己的
      expect(items[1]).toMatchObject({
        name: "改过的名",
        description: "补了描述",
        source: "ai",
        nodeCount: 3,
      });
      expect(items[1].summary).toEqual(SUMMARY_RENAMED);
      // 第 5 版的上一行不是第 4 版：没有可对照的上一版——不报错、不给错误的差异
      expect(items[0].summary).toBeNull();
      expect(items[0].nodeCount).toBe(4);
    });

    it("有一版的图解析不了：那一版的摘要与差异都是 null", async () => {
      stubVersionRows([
        versionRow(1),
        versionRow(2, { graphJson: "{oops" }),
        versionRow(3, { graphJson: '{"nodes":"不是数组","edges":[]}' }),
        versionRow(4),
      ]);
      const items = await listGraphVersions(GRAPH_ID, UID);
      // 解析不出的两版：摘要 null、节点数 0（不把它当空图）；它后面那一版同样
      // 没有可对照的上一版
      expect(
        items.map((item) => [item.version, item.summary, item.nodeCount]),
      ).toEqual([
        [4, null, 3],
        [3, null, 0],
        [2, null, 0],
        [1, null, 3],
      ]);
      // 详情同理：自己解析不出、或上一版解析不出，差异都是 null
      expect(await getGraphVersion(GRAPH_ID, 103, UID)).toMatchObject({
        diff: null,
        nodeCount: 0,
      });
      expect((await getGraphVersion(GRAPH_ID, 104, UID))?.diff).toBeNull();
      expect((await getGraphVersion(GRAPH_ID, 102, UID))?.diff).toBeNull();
    });

    it("有一版过了判形但对比时会抛错（nodes 里有 null）：那一版的摘要与差异都是 null，列表与详情照常返回", async () => {
      // nodes / edges 都是数组，parseSnapshot 放它过；但 core 的 normalizeGraph 读
      // null 的 kind 会抛 TypeError——今天不接住的话整次列表 / 详情调用都报错
      stubVersionRows([
        versionRow(1),
        versionRow(2, {
          graphJson: '{"version":1,"inputSchema":{},"nodes":[null],"edges":[]}',
        }),
        versionRow(3),
      ]);
      const items = await listGraphVersions(GRAPH_ID, UID);
      // 第 2 版自己解析得出（节点数取快照里的 1），但与上一版、下一版都比不了：
      // 三行的摘要都是 null（第 1 版本来就没有上一版）
      expect(
        items.map((item) => [item.version, item.summary, item.nodeCount]),
      ).toEqual([
        [3, null, 3],
        [2, null, 1],
        [1, null, 3],
      ]);
      // 详情同理：第 2 版自己、拿它当上一版的第 3 版，差异都是 null
      expect(await getGraphVersion(GRAPH_ID, 102, UID)).toMatchObject({
        version: 2,
        nodeCount: 1,
        diff: null,
      });
      expect((await getGraphVersion(GRAPH_ID, 103, UID))?.diff).toBeNull();
    });
  });

  describe("某一版（orchestration:graphVersionGet）", () => {
    it("详情带完整差异；第 1 版的 diff 为 null；版本不存在或不是本人的回 null", async () => {
      stubVersionRows([
        versionRow(1, { graphJson: chainGraph(["collect"]) }),
        versionRow(2),
        versionRow(3, { name: "改过的名" }),
        // 别人名下的一行：单行查询必须按 userId 筛
        versionRow(4, { id: 900, userId: 2 }),
      ]);
      const next = JSON.parse(chainGraph(["collect", "report"]));
      const prev = JSON.parse(chainGraph(["collect"]));
      const detail = await getGraphVersion(GRAPH_ID, 102, UID);
      expect(detail).toEqual({
        id: 102,
        version: 2,
        source: "human",
        name: "调研成文",
        description: null,
        createdAt: "2026-12-22T00:00:00.000Z",
        nodeCount: 3,
        diff: {
          graph: [],
          nodes: [{ op: "added", after: next.nodes[2] }],
          // 连线条目带两端的名字：这份快照里节点的名字与 id 同名、开始节点叫「开始」
          edges: [
            {
              op: "added",
              from: "collect",
              to: "report",
              fromName: "collect",
              toName: "report",
              after: next.edges[1],
            },
            {
              op: "added",
              from: "report",
              to: "END",
              fromName: "report",
              toName: "END",
              after: next.edges[2],
            },
            {
              op: "removed",
              from: "collect",
              to: "END",
              fromName: "collect",
              toName: "END",
              before: prev.edges[1],
            },
          ],
        },
      });
      // 版本行按 id + 图 + 本人查；上一版按 version − 1 查
      expect(prisma.graphDefinitionVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 102, graphId: GRAPH_ID, userId: UID },
        }),
      );
      expect(prisma.graphDefinitionVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { graphId: GRAPH_ID, version: 1, userId: UID },
        }),
      );
      // 只改名的一版：图级一条 name 变化，节点与连线没有条目
      expect(await getGraphVersion(GRAPH_ID, 103, UID)).toMatchObject({
        diff: {
          graph: [{ field: "name", before: "调研成文", after: "改过的名" }],
          nodes: [],
          edges: [],
        },
      });
      // 第 1 版没有上一版
      expect(await getGraphVersion(GRAPH_ID, 101, UID)).toMatchObject({
        version: 1,
        diff: null,
      });
      // 版本不存在回 null；不是本人名下的那一行按 userId 筛掉了，同样回 null
      // （与不存在不可区分）
      expect(await getGraphVersion(GRAPH_ID, 404, UID)).toBeNull();
      expect(await getGraphVersion(GRAPH_ID, 900, UID)).toBeNull();
    });
  });

  describe("三个通道的登记与归属校验", () => {
    it("三个通道登记在案：位置参数按次序交给本体（graphId、versionId、expectedVersion）", async () => {
      const record = { id: GRAPH_ID, name: "恢复后的图" };
      updateGraph.mockResolvedValue(record);
      stubVersionRows([
        versionRow(1, { graphJson: chainGraph(["collect"]) }),
        versionRow(2),
      ]);
      expect([...channelHandlers.keys()].sort()).toEqual([
        "orchestration:graphVersionGet",
        "orchestration:graphVersionRollback",
        "orchestration:graphVersions",
      ]);
      await expect(
        handler("orchestration:graphVersions")({}, UID, GRAPH_ID),
      ).resolves.toEqual([
        expect.objectContaining({ version: 2 }),
        expect.objectContaining({ version: 1 }),
      ]);
      await expect(
        handler("orchestration:graphVersionGet")({}, UID, GRAPH_ID, 102),
      ).resolves.toMatchObject({ id: 102 });
      await expect(
        handler("orchestration:graphVersionRollback")(
          {},
          UID,
          GRAPH_ID,
          102,
          7,
        ),
      ).resolves.toBe(record);
      expect(updateGraph).toHaveBeenCalledWith(
        GRAPH_ID,
        expect.objectContaining({ version: 7 }),
        UID,
        "rollback",
      );
    });

    it("三个通道都校验归属——别人的图一律拒绝，同一个 not found，不泄露存在性", async () => {
      // 图 9 在库里、但在别人名下；图 404 不存在——图行查询带 userId，两者都回 null
      prisma.graphDefinition.findFirst.mockImplementation(
        async (args: { where: { id: number; userId: number } }) =>
          args.where.id === 9 && args.where.userId === 2 ? { id: 9 } : null,
      );
      await expect(
        handler("orchestration:graphVersions")({}, UID, 9),
      ).rejects.toThrowError("graph 9 not found");
      await expect(
        handler("orchestration:graphVersionGet")({}, UID, 9, 102),
      ).rejects.toThrowError("graph 9 not found");
      await expect(
        handler("orchestration:graphVersionRollback")({}, UID, 9, 102, 7),
      ).rejects.toThrowError("graph 9 not found");
      await expect(
        handler("orchestration:graphVersions")({}, UID, 404),
      ).rejects.toThrowError("graph 404 not found");
      // 归属在先：归属查询带着 userId，版本表一步都没碰，updateGraph 没调
      expect(prisma.graphDefinition.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 9, userId: UID } }),
      );
      expect(prisma.graphDefinitionVersion.findMany).not.toHaveBeenCalled();
      expect(prisma.graphDefinitionVersion.findFirst).not.toHaveBeenCalled();
      expect(updateGraph).not.toHaveBeenCalled();
    });
  });

  describe("恢复到某一版（orchestration:graphVersionRollback）", () => {
    it("恢复：经 updateGraph 带乐观锁版本号与来源 rollback，返回它给的图记录", async () => {
      // 存下来的快照是带缩进的串：原样交给 updateGraph（校验与规范化是它落库时的事）
      const snapshot = JSON.stringify(
        JSON.parse(chainGraph(["collect"])),
        null,
        2,
      );
      const record = { id: GRAPH_ID, name: "旧名字", version: 8 };
      updateGraph.mockResolvedValue(record);
      stubVersionRows([
        versionRow(3, {
          name: "旧名字",
          description: "旧备注",
          graphJson: snapshot,
        }),
      ]);
      await expect(
        rollbackGraphVersion(GRAPH_ID, 103, 7, UID, updateGraph),
      ).resolves.toBe(record);
      // 名称与描述取那一版的，图是那一版存下来的快照串，乐观锁版本号是入参的
      // expectedVersion，来源固定 rollback
      expect(updateGraph).toHaveBeenCalledWith(
        GRAPH_ID,
        {
          name: "旧名字",
          description: "旧备注",
          graphJson: snapshot,
          version: 7,
        },
        UID,
        "rollback",
      );
      expect(prisma.graphDefinitionVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 103, graphId: GRAPH_ID, userId: UID },
        }),
      );
      // 那一版没有描述：描述跟着清空（不是保留现在的）
      updateGraph.mockClear();
      stubVersionRows([versionRow(1, { graphJson: snapshot })]);
      await rollbackGraphVersion(GRAPH_ID, 101, 7, UID, updateGraph);
      expect(updateGraph.mock.calls[0][1]).toMatchObject({
        name: "调研成文",
        version: 7,
      });
      expect(updateGraph.mock.calls[0][1].description).toBeUndefined();
    });

    it("恢复：版本不在抛 GRAPH_VERSION_NOT_FOUND；快照过不了校验抛 GRAPH_VERSION_INVALID:<码>，且不调 updateGraph", async () => {
      stubVersionRows([]);
      await expect(
        rollbackGraphVersion(GRAPH_ID, 404, 7, UID, updateGraph),
      ).rejects.toThrowError("GRAPH_VERSION_NOT_FOUND");

      // 按现在的规则过不了校验的快照：两个入口 + 一条悬空连线——错误码逐个
      // 给出、逗号连接
      const collect = {
        id: "collect",
        name: "collect",
        kind: "llm",
        modelId: 3,
        prompt: "x",
        tools: false,
        outputMode: "text",
      };
      const invalid = JSON.stringify({
        version: 1,
        inputSchema: {},
        nodes: [collect, { ...collect, id: "report", name: "report" }],
        edges: [{ from: "collect", to: "ghost" }],
      });
      stubVersionRows([versionRow(2, { graphJson: invalid })]);
      await expect(
        rollbackGraphVersion(GRAPH_ID, 102, 7, UID, updateGraph),
      ).rejects.toThrowError("GRAPH_VERSION_INVALID:uniqueEntry,danglingEdge");

      // 旧快照里的节点类型现在已不支持；快照根本解析不出——都是同一句前缀码
      for (const graphJson of [
        JSON.stringify({
          version: 1,
          inputSchema: {},
          nodes: [{ id: "a", name: "a", kind: "legacy-kind" }],
          edges: [],
        }),
        "{oops",
      ]) {
        stubVersionRows([versionRow(2, { graphJson })]);
        await expect(
          rollbackGraphVersion(GRAPH_ID, 102, 7, UID, updateGraph),
        ).rejects.toThrowError(/^GRAPH_VERSION_INVALID:/);
      }
      // 哪一种都没碰图：updateGraph 一次没调
      expect(updateGraph).not.toHaveBeenCalled();
    });

    it("坏入参（0、负数、小数、字符串）抛错，不碰库", async () => {
      const badValues = [0, -1, 1.5, "5", NaN, Infinity, null, undefined];
      /** 每个数字入参位置各调一次 */
      const calls: Array<[string, (bad: unknown) => Promise<unknown>]> = [
        [
          "graphVersions.graphId",
          (bad) => listGraphVersions(bad as number, UID),
        ],
        [
          "graphVersionGet.graphId",
          (bad) => getGraphVersion(bad as number, 102, UID),
        ],
        [
          "graphVersionGet.versionId",
          (bad) => getGraphVersion(GRAPH_ID, bad as number, UID),
        ],
        [
          "graphVersionRollback.graphId",
          (bad) =>
            rollbackGraphVersion(bad as number, 102, 7, UID, updateGraph),
        ],
        [
          "graphVersionRollback.versionId",
          (bad) =>
            rollbackGraphVersion(GRAPH_ID, bad as number, 7, UID, updateGraph),
        ],
        [
          "graphVersionRollback.expectedVersion",
          (bad) =>
            rollbackGraphVersion(
              GRAPH_ID,
              102,
              bad as number,
              UID,
              updateGraph,
            ),
        ],
      ];
      for (const bad of badValues) {
        for (const [where, call] of calls) {
          await expect(
            call(bad),
            `${where} 收到 ${String(bad)}`,
          ).rejects.toThrow();
        }
      }
      // 一步都没碰库：归属查询都没发出去，更没调 updateGraph
      expect(prisma.graphDefinition.findFirst).not.toHaveBeenCalled();
      expect(prisma.graphDefinitionVersion.findMany).not.toHaveBeenCalled();
      expect(prisma.graphDefinitionVersion.findFirst).not.toHaveBeenCalled();
      expect(updateGraph).not.toHaveBeenCalled();
    });
  });
});
