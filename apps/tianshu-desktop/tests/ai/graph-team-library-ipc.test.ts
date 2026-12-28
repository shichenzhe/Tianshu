/**
 * 工作流团队共享的主进程编排口（设计 2026-12-28-graph-team-library-design.md
 * §6–§7；计划任务 6）。五个通道的本体——
 * - 发布 / 确认发布：闭包解析 → 密钥闸（未确认即回 needSecretConfirm，带图
 *   分组）→ 一次 list 对齐（已映射未改原样引用 / 已映射改过先 sync / 中心已删
 *   detach 后按未发布 / 未映射同名比指纹复用或阻断）→ publish → 三镜像列落库；
 * - 拉取：get 依赖闭包（缺 / 环中止带名）→ 引用重写 → 后序落地（先依赖）
 *   → 三镜像列 → 重绑清单；
 * - 同步：未发布的子图阻断 / 冲突回执 / 404 detach；
 * - 状态：批量回镜像三列 + 本地 version。
 * 驱动真 handler 代码；只替换边界：连接注册表 request（按路径 / 方法可编程）、
 * prisma（内存行，含三镜像列）、仓库的两个写入口（记录型替身，回 {id, version}）。
 * 替身形态照 uitest-ipc-central.test.ts（connections 模块 mock——编排只消费
 * registry.request 单一入口）与 graph-versions.test.ts（handleUser 捕获）。
 * 夹具是最小合法图（构造即过 validateGraph，不合法直接抛——照 Task 5 测试）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateGraph } from "@tianshu/core/graph-schema";
import type {
  GraphLibraryDetail,
  GraphLibraryEntry,
  GraphLibraryStoredRef,
} from "@tianshu/protocol";

const prismaStub = vi.hoisted(() => ({
  graphDefinition: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
  },
  provider: { findMany: vi.fn() },
  model: { findMany: vi.fn() },
  dataSourceConfig: { findMany: vi.fn() },
  $executeRawUnsafe: vi.fn(),
}));

const handleUserMock = vi.hoisted(() => vi.fn());

/** 连接注册表替身：编排只消费 registry.request → {status, body} 信封 */
const remoteRequest = vi.hoisted(() => vi.fn());

/** BrowserWindow 替身：一个假窗，webContents.send 捕获 graphs-changed 广播 */
const windows = vi.hoisted(() => [{ webContents: { send: vi.fn() } }]);

vi.mock("../../electron/domains/console/connections", () => ({
  serverConnections: { request: remoteRequest },
}));
vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => windows },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (ch: string, fn: (...args: unknown[]) => unknown) =>
    handleUserMock(ch, fn),
}));

import {
  registerGraphTeamLibraryHandlers,
  type GraphTeamBlockCode,
  type GraphTeamPullResult,
} from "../../electron/domains/ai/orchestration/graph-team-library-ipc";
import { scanEmbeddedSecrets } from "../../electron/domains/ai/orchestration/graph-team-library";
import type {
  GraphCreateParams,
  GraphUpdateParams,
} from "../../electron/domains/ai/orchestration/graph.repo";

// ─── 常量：通道 / 端点 / 用户 ───

const UID = 3;
const CONN = "c1";
const LIST = "graph-library/list";
const PUBLISH = "graph-library/publish";
const SYNC = "graph-library/sync";
const getPath = (id: string) =>
  `graph-library/get?id=${encodeURIComponent(id)}`;
const GRAPHS_CHANGED = "orchestration:graphs-changed";

/** 镜像列唯一写法的 SQL（三列、五参数、WHERE 带归属） */
const MIRROR_SQL =
  "UPDATE graphDefinition SET centralId = ?, centralVersion = ?, lastSyncedLocalVersion = ? WHERE id = ? AND userId = ?";

// ─── 夹具：节点与图（照 graph-team-library.test.ts 的形态）───

type Raw = Record<string, unknown>;

const subflow = (id: string, graphId: number, name = id): Raw => ({
  id,
  name,
  onError: "abort",
  kind: "subflow",
  graphId,
  inputs: [],
  async: false,
});

const llm = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "llm",
  modelId: 1,
  prompt: "p",
  outputMode: "text",
  tools: false,
  timeoutMs: 180_000,
  retries: 0,
  ...extra,
});

const http = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "http",
  method: "POST",
  url: "https://example.test/api",
  headers: [],
  query: [],
  auth: { type: "none" },
  bodyType: "none",
  retries: 0,
  timeoutMs: 120_000,
  ...extra,
});

const database = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "database",
  engine: "postgres",
  sqlitePath: "",
  host: "",
  port: 5432,
  database: "",
  username: "",
  password: "",
  sql: "select 1",
  params: [],
  maxRows: 1000,
  batchSource: "",
  retries: 0,
  ...extra,
});

function chainEdges(nodes: Raw[]): Raw[] {
  const ids = nodes.map((node) => node.id);
  const hops = ids.slice(0, -1).map((from, i) => ({ from, to: ids[i + 1] }));
  return [...hops, { from: ids[ids.length - 1], to: "END" }];
}

/** 最小合法图：节点串成一条链、末节点连 END；构造即过 validateGraph */
function graphJson(nodes: Raw[], edges?: Raw[]): string {
  const graph = {
    version: 1,
    inputSchema: {},
    nodes,
    edges: edges ?? chainEdges(nodes),
  };
  const result = validateGraph(graph);
  if (!result.ok) {
    throw new Error(`夹具不是合法图: ${JSON.stringify(result.issues)}`);
  }
  return JSON.stringify(graph);
}

const SIMPLE_GRAPH = graphJson([llm("l1")]);
/** 不带任何本地引用的图（重绑清单为空；也没有密钥字段） */
const NO_REF_GRAPH = graphJson([http("h1")]);
const nodesOf = (json: string): Array<Raw & { id?: string }> =>
  (JSON.parse(json) as { nodes: Array<Raw & { id?: string }> }).nodes;

// ─── 替身：内存库 / 注册表 / 仓库写入口 ───

interface Row {
  id: number;
  userId: number;
  name: string;
  description: string | null;
  graphJson: string;
  version: number;
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
}

const rows = new Map<number, Row>();
let nextId = 1;

/** 裸 SQL 记录：[语句, 参数] */
const rawSql: Array<{ sql: string; params: unknown[] }> = [];

/** 注册表收到的请求（按次序） */
const requests: Array<{
  connId: string | null;
  method: string;
  path: string;
  body: unknown;
}> = [];

type Responder = (body: unknown) => unknown;

/** 可编程路由：方法 + 路径 → 回包（同路径先后不同回包由用例闭包自管） */
let routes: Array<{ method: string; path: string; respond: Responder }> = [];

function onRequest(method: string, path: string, respond: Responder): void {
  routes.push({ method, path, respond });
}

async function routeRequest(
  connId: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  requests.push({ connId, method, path, body });
  const route = routes.find((r) => r.method === method && r.path === path);
  if (!route) {
    throw new Error(`测试未编排的请求：${method} ${path}`);
  }
  return route.respond(body);
}

const requestsTo = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === path);

const pathsOf = () => requests.map((r) => `${r.method} ${r.path}`);

const clone = <T>(value: T): T =>
  value === null ? value : ({ ...value } as T);

/** 本地图行读写的替身（归属在 where 里：id + userId） */
function installPrisma(): void {
  prismaStub.graphDefinition.findFirst.mockImplementation(
    async (args: { where: { id: number; userId: number } }) => {
      const row = rows.get(args.where.id);
      return row && row.userId === args.where.userId ? clone(row) : null;
    },
  );
  prismaStub.graphDefinition.findMany.mockImplementation(
    async (args: { where: { id: { in: number[] }; userId: number } }) =>
      [...rows.values()]
        .filter(
          (row) =>
            args.where.id.in.includes(row.id) &&
            row.userId === args.where.userId,
        )
        .map(clone),
  );
  prismaStub.graphDefinition.findUnique.mockImplementation(
    async (args: {
      where: { userId_centralId: { userId: number; centralId: string } };
    }) => {
      const { userId, centralId } = args.where.userId_centralId;
      return clone(
        [...rows.values()].find(
          (row) => row.userId === userId && row.centralId === centralId,
        ) ?? null,
      );
    },
  );
  prismaStub.$executeRawUnsafe.mockImplementation(
    async (sql: string, ...params: unknown[]) => {
      rawSql.push({ sql, params });
      const [centralId, centralVersion, lastSyncedLocalVersion, id, userId] =
        params;
      const row = rows.get(id as number);
      if (!row || row.userId !== userId) {
        return 0;
      }
      Object.assign(row, { centralId, centralVersion, lastSyncedLocalVersion });
      return 1;
    },
  );
  prismaStub.provider.findMany.mockResolvedValue([]);
  prismaStub.model.findMany.mockResolvedValue([]);
  prismaStub.dataSourceConfig.findMany.mockResolvedValue([]);
}

const createGraph = vi.fn();
const updateGraph = vi.fn();

/** 仓库写入口替身：真仓库回 GraphRecord，编排只消费 {id, version} */
function installRepoWrites(): void {
  createGraph.mockImplementation(
    async (p: GraphCreateParams, userId: number) => {
      const id = nextId++;
      rows.set(id, {
        id,
        userId,
        name: p.name,
        description: p.description ?? null,
        graphJson: p.graphJson,
        version: 1,
        centralId: null,
        centralVersion: null,
        lastSyncedLocalVersion: null,
      });
      return { id, version: 1 };
    },
  );
  updateGraph.mockImplementation(
    async (id: number, p: GraphUpdateParams, userId: number) => {
      const row = rows.get(id);
      if (!row || row.userId !== userId) {
        throw new Error(`graph ${id} not found`);
      }
      if (row.version !== p.version) {
        throw new Error("VERSION_CONFLICT");
      }
      Object.assign(row, {
        name: p.name,
        description: p.description ?? null,
        graphJson: p.graphJson,
        version: row.version + 1,
      });
      return { id, version: row.version };
    },
  );
}

/** 种一行本人的图；over 里给了 id 就用那个 id */
function seed(
  name: string,
  json: string,
  over: Partial<Omit<Row, "name" | "graphJson">> = {},
): Row {
  const id = over.id ?? nextId++;
  const row: Row = {
    id,
    userId: UID,
    name,
    description: null,
    graphJson: json,
    version: 1,
    centralId: null,
    centralVersion: null,
    lastSyncedLocalVersion: null,
    ...over,
  };
  rows.set(id, row);
  return row;
}

const rowOf = (id: number) => rows.get(id) as Row;

/** 镜像列落库的记录：[图 id, 三列值]（SQL 恒 MIRROR_SQL 另有专测） */
function mirrorWrites(): Array<{ id: number; values: unknown[] }> {
  return rawSql.map(({ sql, params }) => {
    expect(sql).toBe(MIRROR_SQL);
    expect(params).toHaveLength(5);
    expect(params[4]).toBe(UID);
    return { id: params[3] as number, values: params.slice(0, 3) };
  });
}

// ─── 信封 / 中心条目 ───

const OK = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});

const FAIL = (status: number, message: string) => ({
  status,
  body: {
    code: status === 404 ? "4040" : "4090",
    success: false,
    data: null,
    message,
  },
});

const NOT_FOUND = () => FAIL(404, "GRAPH_LIB_NOT_FOUND");

/** 乐观锁败者：body 恰三键（无 code / data / message——P-3 ②） */
const CONFLICT = (version: number, lastModifiedBy: string) => ({
  status: 409,
  body: { success: false, version, lastModifiedBy },
});

function central(id: string, name: string, version = 1): GraphLibraryEntry {
  return {
    id,
    name,
    description: null,
    tagsJson: null,
    refsJson: "[]",
    version,
    createdBy: "张三",
    lastModifiedBy: "李四",
    lastModifiedAt: "2026-12-28T10:00:00.000Z",
  };
}

function centralDetail(
  entry: GraphLibraryEntry,
  json: string,
  refs: GraphLibraryStoredRef[] = [],
): GraphLibraryDetail {
  return { ...entry, graphJson: json, refsJson: JSON.stringify(refs) };
}

const blocked = (code: GraphTeamBlockCode, names: string[]) => ({
  blocked: { code, names },
});

/** 拉取结果的落地部分（阻断 / detach 即测试失败）——取字段前先把联合收窄 */
function landedOf(result: GraphTeamPullResult) {
  if ("blocked" in result) {
    throw new Error(`拉取被阻断：${result.blocked.code}`);
  }
  if ("detached" in result) {
    throw new Error("拉取走了 detach");
  }
  return result;
}

// ─── 通道调用 ───

function handler(channel: string) {
  const call = vi
    .mocked(handleUserMock)
    .mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`handler ${channel} 未注册`);
  return call[1] as (
    event: unknown,
    userId: number,
    ...args: unknown[]
  ) => Promise<unknown>;
}

const publish = (graphId: number) =>
  handler("orchestration:graphLibraryPublish")(undefined, UID, {
    graphId,
    connId: CONN,
  });

const confirmPublish = (graphId: number, confirmSecrets: unknown = true) =>
  handler("orchestration:graphLibraryConfirmPublish")(undefined, UID, {
    graphId,
    connId: CONN,
    confirmSecrets,
  });

/** mirrorGraphId 缺省不带键（与渲染层「列表里拉取」的调用一致）；给了就原样带上 */
const pull = (centralId: string, mirrorGraphId?: unknown) =>
  handler("orchestration:graphLibraryPull")(
    undefined,
    UID,
    mirrorGraphId === undefined
      ? { centralId, connId: CONN }
      : { centralId, connId: CONN, mirrorGraphId },
  ) as Promise<GraphTeamPullResult>;

const sync = (graphId: number, force?: boolean) =>
  handler("orchestration:graphLibrarySync")(undefined, UID, {
    graphId,
    connId: CONN,
    ...(force === undefined ? {} : { force }),
  });

const status = (graphIds: unknown) =>
  handler("orchestration:graphLibraryStatus")(undefined, UID, { graphIds });

const notified = () => windows[0].webContents.send.mock.calls;

beforeEach(() => {
  vi.resetAllMocks();
  rows.clear();
  nextId = 1;
  rawSql.length = 0;
  requests.length = 0;
  routes = [];
  installPrisma();
  installRepoWrites();
  remoteRequest.mockImplementation(routeRequest);
  registerGraphTeamLibraryHandlers({ createGraph, updateGraph });
});

// ─── 通道登记 ───

describe("registerGraphTeamLibraryHandlers 通道登记", () => {
  it("五通道全登记（handleUser 捕获）", () => {
    for (const channel of [
      "orchestration:graphLibraryPublish",
      "orchestration:graphLibraryConfirmPublish",
      "orchestration:graphLibraryPull",
      "orchestration:graphLibrarySync",
      "orchestration:graphLibraryStatus",
    ]) {
      expect(() => handler(channel)).not.toThrow();
    }
  });

  it("入参校验：graphId / connId / centralId 不合规即抛，不碰库不碰网络", async () => {
    await expect(publish(0)).rejects.toThrow("graphId");
    await expect(publish(1.5)).rejects.toThrow("graphId");
    await expect(
      handler("orchestration:graphLibraryPublish")(undefined, UID, {
        graphId: 1,
        connId: "",
      }),
    ).rejects.toThrow("connId");
    await expect(pull("")).rejects.toThrow("centralId");
    await expect(
      handler("orchestration:graphLibraryPull")(undefined, UID, {
        centralId: "c1",
        connId: 7,
      }),
    ).rejects.toThrow("connId");
    expect(remoteRequest).not.toHaveBeenCalled();
    expect(prismaStub.graphDefinition.findFirst).not.toHaveBeenCalled();
  });
});

// ─── 发布：密钥闸 ───

/** 主流程：调子流程 → 调接口（bearer token）；子流程：发邮件（SMTP 密码） */
function secretClosure() {
  const root = seed(
    "主流程",
    graphJson([
      subflow("s1", 2, "调子流程"),
      http("h1", { name: "调接口", auth: { type: "bearer", token: "sk-123" } }),
    ]),
    { id: 1 },
  );
  const sub = seed(
    "子流程",
    graphJson([
      http("h2", {
        name: "调外网",
        auth: { type: "basic", user: "u", password: "pw" },
      }),
    ]),
    { id: 2 },
  );
  return { root, sub };
}

describe("orchestration:graphLibraryPublish 密钥闸（P-10）", () => {
  it("闭包里有内嵌密钥且未确认：回 needSecretConfirm——每条命中带 graphId / graphName（按图分组），不碰网络、不写库、不广播", async () => {
    const { root, sub } = secretClosure();

    const result = (await publish(root.id)) as {
      needSecretConfirm: unknown[];
    };

    // 命中项原样透传（Task 5 的 SecretHit 有什么字段就带什么字段）+ 图标签
    expect(result).toEqual({
      needSecretConfirm: [
        {
          graphId: root.id,
          graphName: "主流程",
          ...scanEmbeddedSecrets(root.graphJson)[0],
        },
        {
          graphId: sub.id,
          graphName: "子流程",
          ...scanEmbeddedSecrets(sub.graphJson)[0],
        },
      ],
    });
    expect(result.needSecretConfirm[0]).toMatchObject({
      nodeName: "调接口",
      nodeKind: "http",
      fieldPath: "auth.token",
    });
    expect(result.needSecretConfirm[1]).toMatchObject({
      nodeName: "调外网",
      fieldPath: "auth.password",
    });
    expect(remoteRequest).not.toHaveBeenCalled();
    expect(rawSql).toEqual([]);
    expect(notified()).toHaveLength(0);
  });

  it("图里没有检测项：不设闸，直接走到发布", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({
        items: [{ clientKey: String(root.id), centralId: "c-1", version: 1 }],
      }),
    );

    await expect(publish(root.id)).resolves.toEqual({
      published: [{ localId: root.id, centralId: "c-1" }],
      reused: [],
    });
  });

  it("确认发布跳过密钥闸：有密钥也照发，载荷里就是落库的图原文", async () => {
    const { root } = secretClosure();
    seed("子流程-无密钥", SIMPLE_GRAPH, { id: 2 });
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({
        items: [
          { clientKey: "1", centralId: "c-1", version: 1 },
          { clientKey: "2", centralId: "c-2", version: 1 },
        ],
      }),
    );

    const result = await confirmPublish(root.id);

    expect(requestsTo("POST", PUBLISH)[0].body).toEqual({
      entries: [
        expect.objectContaining({ clientKey: "1", graphJson: root.graphJson }),
        {
          clientKey: "2",
          name: "子流程-无密钥",
          description: null,
          graphJson: SIMPLE_GRAPH,
          refs: [],
        },
      ],
    });
    expect(result).toEqual({
      published: [
        { localId: 1, centralId: "c-1" },
        { localId: 2, centralId: "c-2" },
      ],
      reused: [],
    });
  });

  it("confirmSecrets 不是 true：抛，不碰网络", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    const confirm = (params: Record<string, unknown>) =>
      handler("orchestration:graphLibraryConfirmPublish")(
        undefined,
        UID,
        params,
      );

    await expect(
      confirm({ graphId: root.id, connId: CONN, confirmSecrets: false }),
    ).rejects.toThrow("confirmSecrets 必须为 true");
    await expect(confirm({ graphId: root.id, connId: CONN })).rejects.toThrow(
      "confirmSecrets 必须为 true",
    );
    await expect(
      confirm({ graphId: root.id, connId: CONN, confirmSecrets: "true" }),
    ).rejects.toThrow("confirmSecrets 必须为 true");
    expect(remoteRequest).not.toHaveBeenCalled();
  });
});

// ─── 发布：载荷与三列 ───

describe("orchestration:graphLibraryConfirmPublish 载荷与镜像列", () => {
  it("首发布：list 恰一次 → publish 载荷按值（clientKey / 名 / 描述 / 图原文 / 批内引用用 clientKey）→ published 按值 → 三列落库 → 广播", async () => {
    const root = seed(
      "主流程",
      graphJson([subflow("s1", 2, "调子流程"), llm("l1")]),
      { id: 1, description: "根描述" },
    );
    seed("子流程", SIMPLE_GRAPH, { id: 2, description: "子描述" });
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({
        items: [
          { clientKey: "1", centralId: "c-root", version: 1 },
          { clientKey: "2", centralId: "c-sub", version: 1 },
        ],
      }),
    );

    const result = await confirmPublish(root.id);

    expect(pathsOf()).toEqual([`GET ${LIST}`, `POST ${PUBLISH}`]);
    expect(requestsTo("POST", PUBLISH)[0]).toMatchObject({ connId: CONN });
    expect(requestsTo("POST", PUBLISH)[0].body).toEqual({
      entries: [
        {
          clientKey: "1",
          name: "主流程",
          description: "根描述",
          graphJson: root.graphJson,
          refs: [{ nodeId: "s1", refName: "子流程", clientKey: "2" }],
        },
        {
          clientKey: "2",
          name: "子流程",
          description: "子描述",
          graphJson: SIMPLE_GRAPH,
          refs: [],
        },
      ],
    });
    expect(result).toEqual({
      published: [
        { localId: 1, centralId: "c-root" },
        { localId: 2, centralId: "c-sub" },
      ],
      reused: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: 1, values: ["c-root", 1, 1] },
      { id: 2, values: ["c-sub", 1, 1] },
    ]);
    expect(rowOf(1)).toMatchObject({
      centralId: "c-root",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
      // 发布不改图内容：version / 描述原样
      version: 1,
      description: "根描述",
    });
    expect(createGraph).not.toHaveBeenCalled();
    expect(updateGraph).not.toHaveBeenCalled();
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("镜像列只经裸 SQL 写三列：语句恒一句、参数五元（三值 + id + userId），不出现 version / updatedAt 赋值", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({ items: [{ clientKey: "1", centralId: "c-1", version: 7 }] }),
    );

    await confirmPublish(root.id);

    expect(rawSql).toEqual([
      {
        sql: MIRROR_SQL,
        params: ["c-1", 7, 1, root.id, UID],
      },
    ]);
    // 模型面一个写调用都没有（update / updateMany 会翻新 updatedAt）
    expect(prismaStub.graphDefinition.findMany).not.toHaveBeenCalled();
    expect(prismaStub.graphDefinition.findUnique).not.toHaveBeenCalled();
    // 语句里除 lastSyncedLocalVersion 外没有别的 version 列被赋值，updatedAt 不出现
    expect(MIRROR_SQL).not.toMatch(/updatedAt/);
    expect(MIRROR_SQL).not.toMatch(/(^|[^a-zA-Z])version\s*=/);
  });

  it("密钥确认后再发布（两段式）：首调回闸、确认调用同一份图发出", async () => {
    const root = seed(
      "带密钥",
      graphJson([http("h1", { auth: { type: "bearer", token: "t" } })]),
    );
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({ items: [{ clientKey: "1", centralId: "c-1", version: 1 }] }),
    );

    const gate = (await publish(root.id)) as { needSecretConfirm: unknown[] };
    expect(gate.needSecretConfirm).toHaveLength(1);
    expect(pathsOf()).toEqual([]);

    await expect(confirmPublish(root.id)).resolves.toEqual({
      published: [{ localId: 1, centralId: "c-1" }],
      reused: [],
    });
  });
});

// ─── 发布：阻断 ───

describe("orchestration:graphLibraryPublish 阻断", () => {
  it("闭包缺失（引用的本地图已不在）：CLOSURE_MISSING，names = 闭包解析给的 missing（「引用方图名」 › 「节点名」，Task 5 fc8729a9 起的格式）；不到网络", async () => {
    // 图 2 不存在：引用它的图名与节点名进 missing
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]));

    await expect(publish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["「主流程」 › 「调子流程」"]),
    );
    expect(pathsOf()).toEqual([]);
    expect(rawSql).toEqual([]);
  });

  it("闭包成环：CLOSURE_CYCLE，names = 闭包成员名；不到网络", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", graphJson([subflow("back", 1, "调回去")]), { id: 2 });

    await expect(publish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_CYCLE", ["主流程", "子流程"]),
    );
    expect(pathsOf()).toEqual([]);
  });

  it("闭包里两张本地图同名（批内重名）：NAME_TAKEN 带那个名字；不发 publish", async () => {
    const root = seed(
      "主流程",
      graphJson([subflow("s1", 2, "调甲"), subflow("s2", 3, "调乙")]),
    );
    seed("工具", SIMPLE_GRAPH, { id: 2 });
    seed("工具", graphJson([llm("other")]), { id: 3 });
    onRequest("GET", LIST, () => OK([]));

    await expect(confirmPublish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_NAME_TAKEN", ["工具"]),
    );
    expect(requestsTo("POST", PUBLISH)).toHaveLength(0);
    expect(rawSql).toEqual([]);
  });

  it("根图已关联：抛「已关联团队工作流，请使用同步」；不到网络", async () => {
    const root = seed("主流程", SIMPLE_GRAPH, {
      centralId: "c-1",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });

    await expect(publish(root.id)).rejects.toThrow(
      "已关联团队工作流，请使用同步",
    );
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("根图不在本人名下：抛「工作流不存在或无权访问」；不到网络", async () => {
    const root = seed("他人的", SIMPLE_GRAPH, { userId: UID + 1 });

    await expect(publish(root.id)).rejects.toThrow("工作流不存在或无权访问");
    await expect(publish(999)).rejects.toThrow("工作流不存在或无权访问");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("server 回 409 NAME_TAKEN（竞态兜底）：再 list 一次，回 NAME_TAKEN 带撞名的载荷条目名；三列不写", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    let lists = 0;
    onRequest("GET", LIST, () =>
      OK(lists++ === 0 ? [] : [central("c-9", "主流程", 2)]),
    );
    onRequest("POST", PUBLISH, () => FAIL(409, "GRAPH_LIB_NAME_TAKEN"));

    await expect(confirmPublish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_NAME_TAKEN", ["主流程"]),
    );
    expect(requestsTo("GET", LIST)).toHaveLength(2);
    expect(rawSql).toEqual([]);
    expect(notified()).toHaveLength(0);
  });

  it("server 回 NAME_TAKEN 但新 list 里找不到撞名：当意外失败抛——中文说明在前、错误码在尾", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () => FAIL(409, "GRAPH_LIB_NAME_TAKEN"));

    await expect(confirmPublish(root.id)).rejects.toThrow(
      "团队工作流库发布失败：名称已被占用（GRAPH_LIB_NAME_TAKEN）",
    );
    expect(rawSql).toEqual([]);
  });

  it("发布回包的 items 不是数组（远端回包形状不合）：按远端失败抛中文说明，不落任何列、不广播", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () => OK({ items: null }));

    await expect(confirmPublish(root.id)).rejects.toThrow(
      "团队工作流库发布回包不是条目清单",
    );
    expect(rawSql).toEqual([]);
    expect(notified()).toHaveLength(0);
  });

  it("意外失败才抛：5xx 带 server 消息；信封不是对象用中文兜底；网络错误原样", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    onRequest("GET", LIST, () => ({
      status: 500,
      body: { success: false, message: "数据库炸了" },
    }));
    await expect(confirmPublish(root.id)).rejects.toThrow("数据库炸了");

    routes = [];
    onRequest("GET", LIST, () => ({ status: 502, body: "bad gateway" }));
    await expect(confirmPublish(root.id)).rejects.toThrow("团队工作流库");

    routes = [];
    const boom = new Error("ECONNRESET");
    remoteRequest.mockRejectedValue(boom);
    await expect(confirmPublish(root.id)).rejects.toBe(boom);
    expect(rawSql).toEqual([]);
  });
});

// ─── 发布：与中心条目的对齐（§6.1.4 / §6.3，P-9）───

describe("orchestration:graphLibraryConfirmPublish 对齐（P-9）", () => {
  it("未映射 + 中心有同名：内容不同 → NAME_TAKEN 带中心条目名；不发 publish、不写库", async () => {
    const root = seed("主流程", SIMPLE_GRAPH);
    onRequest("GET", LIST, () => OK([central("c-9", "主流程", 2)]));
    onRequest("GET", getPath("c-9"), () =>
      OK(centralDetail(central("c-9", "主流程", 2), graphJson([llm("other")]))),
    );

    await expect(confirmPublish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_NAME_TAKEN", ["主流程"]),
    );
    expect(pathsOf()).toEqual([`GET ${LIST}`, `GET ${getPath("c-9")}`]);
    expect(rawSql).toEqual([]);
  });

  it("未映射 + 中心有同名：graphJson 的 sha256 相同 → 复用中心 id（不进载荷、进 reused），三列 = 中心 id / 中心版本 / 本地版本", async () => {
    const root = seed("主流程", SIMPLE_GRAPH, { version: 4 });
    const entry = central("c-9", "主流程", 6);
    onRequest("GET", LIST, () => OK([entry]));
    onRequest("GET", getPath("c-9"), () =>
      OK(centralDetail(entry, SIMPLE_GRAPH)),
    );

    const result = await confirmPublish(root.id);

    expect(result).toEqual({
      published: [],
      reused: [{ localId: root.id, centralId: "c-9" }],
    });
    expect(requestsTo("POST", PUBLISH)).toHaveLength(0);
    expect(mirrorWrites()).toEqual([{ id: root.id, values: ["c-9", 6, 4] }]);
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("复用的判定是图内容的指纹：同名、描述不同但图相同照样复用；图差一个字节就是 NAME_TAKEN", async () => {
    const root = seed("主流程", SIMPLE_GRAPH, { description: "本地描述" });
    const entry = { ...central("c-9", "主流程", 2), description: "中心描述" };
    onRequest("GET", LIST, () => OK([entry]));
    onRequest("GET", getPath("c-9"), () =>
      OK(centralDetail(entry, SIMPLE_GRAPH)),
    );

    await expect(confirmPublish(root.id)).resolves.toEqual({
      published: [],
      reused: [{ localId: root.id, centralId: "c-9" }],
    });

    // 指纹不同（只差提示词）→ 不自动对齐
    const edited = seed("改过", graphJson([llm("l1", { prompt: "p2" })]));
    const sameName = central("c-10", "改过", 1);
    routes = [];
    onRequest("GET", LIST, () => OK([sameName]));
    onRequest("GET", getPath("c-10"), () =>
      OK(centralDetail(sameName, SIMPLE_GRAPH)),
    );
    await expect(confirmPublish(edited.id)).resolves.toEqual(
      blocked("GRAPH_LIB_NAME_TAKEN", ["改过"]),
    );
  });

  it("已映射且本地没改的子图：原样引用——不进载荷、根的 refs 用 refCentralId、子图三列不动", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", SIMPLE_GRAPH, {
      id: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 3)]));
    onRequest("POST", PUBLISH, () =>
      OK({ items: [{ clientKey: "1", centralId: "c-root", version: 1 }] }),
    );

    const result = await confirmPublish(root.id);

    expect(requestsTo("POST", PUBLISH)[0].body).toEqual({
      entries: [
        {
          clientKey: "1",
          name: "主流程",
          description: null,
          graphJson: root.graphJson,
          refs: [{ nodeId: "s1", refName: "子流程", refCentralId: "c-sub" }],
        },
      ],
    });
    expect(result).toEqual({
      published: [{ localId: 1, centralId: "c-root" }],
      reused: [],
    });
    expect(mirrorWrites()).toEqual([{ id: 1, values: ["c-root", 1, 1] }]);
    expect(requestsTo("POST", SYNC)).toHaveLength(0);
  });

  it("已映射且本地改过的子图：先替它 sync（baseVersion = 镜像列 centralVersion）再发 publish；子图三列刷到对齐点", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    const sub = seed("子流程", graphJson([llm("edited", { name: "改过的" })]), {
      id: 2,
      version: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 3)]));
    onRequest("POST", SYNC, () => OK({ version: 4 }));
    onRequest("POST", PUBLISH, () =>
      OK({ items: [{ clientKey: "1", centralId: "c-root", version: 1 }] }),
    );

    const result = await confirmPublish(root.id);

    expect(pathsOf()).toEqual([
      `GET ${LIST}`,
      `POST ${SYNC}`,
      `POST ${PUBLISH}`,
    ]);
    expect(requestsTo("POST", SYNC)[0].body).toEqual({
      centralId: "c-sub",
      baseVersion: 3,
      name: "子流程",
      description: null,
      graphJson: sub.graphJson,
      refs: [],
    });
    expect(result).toEqual({
      published: [{ localId: 1, centralId: "c-root" }],
      reused: [],
    });
    // 根的引用仍是子图的中心 id（子图不进载荷）
    expect(requestsTo("POST", PUBLISH)[0].body).toMatchObject({
      entries: [{ refs: [{ refCentralId: "c-sub" }] }],
    });
    expect(mirrorWrites()).toEqual([
      { id: 2, values: ["c-sub", 4, 2] },
      { id: 1, values: ["c-root", 1, 1] },
    ]);
  });

  it("已映射、本地改过、中心版本已前进：不调 sync 就阻断 SUBGRAPH_CONFLICT 带子图名（镜像列 centralVersion ≠ list 的 version 即必冲突）", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", graphJson([llm("edited", { name: "改过的" })]), {
      id: 2,
      version: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 5)]));

    await expect(confirmPublish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_SUBGRAPH_CONFLICT", ["子流程"]),
    );
    expect(requestsTo("POST", SYNC)).toHaveLength(0);
    expect(requestsTo("POST", PUBLISH)).toHaveLength(0);
    expect(rawSql).toEqual([]);
  });

  it("子图 sync 撞冲突（409 三键 body）：整次发布阻断 SUBGRAPH_CONFLICT 带子图名；不发 publish、不动任何列", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", graphJson([llm("edited", { name: "改过的" })]), {
      id: 2,
      version: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 3)]));
    onRequest("POST", SYNC, () => CONFLICT(5, "王五"));

    await expect(confirmPublish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_SUBGRAPH_CONFLICT", ["子流程"]),
    );
    expect(requestsTo("POST", PUBLISH)).toHaveLength(0);
    expect(rawSql).toEqual([]);
    expect(notified()).toHaveLength(0);
  });

  it("已映射但中心已删（list 里没有）的子图：清三列 detach，按未发布处理——进载荷、根的 refs 改用 clientKey；detach 与落地都广播", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", SIMPLE_GRAPH, {
      id: 2,
      centralId: "c-gone",
      centralVersion: 2,
      lastSyncedLocalVersion: 1,
    });
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({
        items: [
          { clientKey: "1", centralId: "c-root", version: 1 },
          { clientKey: "2", centralId: "c-sub-new", version: 1 },
        ],
      }),
    );

    const result = await confirmPublish(root.id);

    expect(requestsTo("POST", PUBLISH)[0].body).toMatchObject({
      entries: [
        {
          clientKey: "1",
          refs: [{ nodeId: "s1", refName: "子流程", clientKey: "2" }],
        },
        { clientKey: "2", name: "子流程" },
      ],
    });
    expect(result).toEqual({
      published: [
        { localId: 1, centralId: "c-root" },
        { localId: 2, centralId: "c-sub-new" },
      ],
      reused: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: 2, values: [null, null, null] },
      { id: 1, values: ["c-root", 1, 1] },
      { id: 2, values: ["c-sub-new", 1, 1] },
    ]);
    expect(rowOf(2)).toMatchObject({
      centralId: "c-sub-new",
      version: 1,
    });
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("根图自己被 detach 过（三列全空）就是未映射：照首发布走", async () => {
    const root = seed("主流程", SIMPLE_GRAPH, {
      centralId: null,
      centralVersion: null,
      lastSyncedLocalVersion: null,
    });
    onRequest("GET", LIST, () => OK([]));
    onRequest("POST", PUBLISH, () =>
      OK({ items: [{ clientKey: "1", centralId: "c-1", version: 1 }] }),
    );

    await expect(confirmPublish(root.id)).resolves.toEqual({
      published: [{ localId: 1, centralId: "c-1" }],
      reused: [],
    });
  });

  it("改过的已映射子图又引用一张未发布的图：先 publish（子图不在载荷里）再 sync 子图——sync 的 refs 用新发布条目的中心 id", async () => {
    // R（未发布）→ S（已映射、本地改过）→ U（未发布）
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    const sub = seed("子流程", graphJson([subflow("u1", 3, "调新工具")]), {
      id: 2,
      version: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("新工具", SIMPLE_GRAPH, { id: 3 });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 3)]));
    const publishItems: unknown[] = [];
    onRequest("POST", PUBLISH, (body) => {
      const entries = (body as { entries: Array<{ clientKey: string }> })
        .entries;
      publishItems.push(
        ...entries.map((entry) => ({
          clientKey: entry.clientKey,
          centralId: `c-${entry.clientKey}`,
          version: 1,
        })),
      );
      return OK({ items: publishItems });
    });
    onRequest("POST", SYNC, () => OK({ version: 4 }));

    const result = await confirmPublish(root.id);

    expect(pathsOf()).toEqual([
      `GET ${LIST}`,
      `POST ${PUBLISH}`,
      `POST ${SYNC}`,
    ]);
    expect(requestsTo("POST", PUBLISH)[0].body).toMatchObject({
      entries: [
        {
          clientKey: "1",
          refs: [{ nodeId: "s1", refName: "子流程", refCentralId: "c-sub" }],
        },
        { clientKey: "3", name: "新工具", refs: [] },
      ],
    });
    expect(requestsTo("POST", SYNC)[0].body).toEqual({
      centralId: "c-sub",
      baseVersion: 3,
      name: "子流程",
      description: null,
      graphJson: sub.graphJson,
      refs: [{ nodeId: "u1", refName: "新工具", refCentralId: "c-3" }],
    });
    expect(result).toEqual({
      published: [
        { localId: 1, centralId: "c-1" },
        { localId: 3, centralId: "c-3" },
      ],
      reused: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: 1, values: ["c-1", 1, 1] },
      { id: 3, values: ["c-3", 1, 1] },
      { id: 2, values: ["c-sub", 4, 2] },
    ]);
  });

  it("两拨分开排：不依赖同批的改过子图先 sync（撞冲突时整次零写入），只有引用了同批待发布条目的才排到 publish 之后", async () => {
    // R（未发布）→ T（已映射、改过、无引用）、S（已映射、改过）→ U（未发布）
    const root = seed(
      "主流程",
      graphJson([subflow("t1", 2, "调独立"), subflow("s1", 3, "调依赖")]),
      { id: 1 },
    );
    seed("独立子流程", NO_REF_GRAPH, {
      id: 2,
      version: 2,
      centralId: "c-t",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("依赖新工具的子流程", graphJson([subflow("u1", 4, "调新工具")]), {
      id: 3,
      version: 2,
      centralId: "c-s",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("新工具", NO_REF_GRAPH, { id: 4 });
    onRequest("GET", LIST, () =>
      OK([
        central("c-t", "独立子流程", 3),
        central("c-s", "依赖新工具的子流程", 3),
      ]),
    );
    const publishItems: unknown[] = [];
    onRequest("POST", PUBLISH, (body) => {
      const entries = (body as { entries: Array<{ clientKey: string }> })
        .entries;
      publishItems.push(
        ...entries.map((entry) => ({
          clientKey: entry.clientKey,
          centralId: `c-${entry.clientKey}`,
          version: 1,
        })),
      );
      return OK({ items: publishItems });
    });
    onRequest("POST", SYNC, (body) =>
      OK({
        version: (body as { centralId: string }).centralId === "c-t" ? 4 : 5,
      }),
    );

    const result = await confirmPublish(root.id);

    expect(pathsOf()).toEqual([
      `GET ${LIST}`,
      `POST ${SYNC}`,
      `POST ${PUBLISH}`,
      `POST ${SYNC}`,
    ]);
    expect(requestsTo("POST", SYNC).map((r) => r.body)).toMatchObject([
      { centralId: "c-t", baseVersion: 3 },
      { centralId: "c-s", baseVersion: 3, refs: [{ refCentralId: "c-4" }] },
    ]);
    expect(result).toEqual({
      published: [
        { localId: 1, centralId: "c-1" },
        { localId: 4, centralId: "c-4" },
      ],
      reused: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: 2, values: ["c-t", 4, 2] },
      { id: 1, values: ["c-1", 1, 1] },
      { id: 4, values: ["c-4", 1, 1] },
      { id: 3, values: ["c-s", 5, 2] },
    ]);
  });

  it("两拨分开排的零写入保证：publish 之前那一拨撞冲突——整次阻断、不发 publish、不动任何列（哪怕另一拨要排到 publish 之后）", async () => {
    const root = seed(
      "主流程",
      graphJson([subflow("t1", 2, "调独立"), subflow("s1", 3, "调依赖")]),
      { id: 1 },
    );
    seed("独立子流程", NO_REF_GRAPH, {
      id: 2,
      version: 2,
      centralId: "c-t",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("依赖新工具的子流程", graphJson([subflow("u1", 4, "调新工具")]), {
      id: 3,
      version: 2,
      centralId: "c-s",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("新工具", NO_REF_GRAPH, { id: 4 });
    onRequest("GET", LIST, () =>
      OK([
        central("c-t", "独立子流程", 3),
        central("c-s", "依赖新工具的子流程", 3),
      ]),
    );
    onRequest("POST", SYNC, () => CONFLICT(7, "同事"));

    await expect(confirmPublish(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_SUBGRAPH_CONFLICT", ["独立子流程"]),
    );
    expect(pathsOf()).toEqual([`GET ${LIST}`, `POST ${SYNC}`]);
    expect(rawSql).toEqual([]);
    expect(notified()).toEqual([]);
  });

  it("发布后再 sync 的子图撞冲突（竞态）：图已发布——落好 published 的三列后抛带子图名的错，不吞", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", graphJson([subflow("u1", 3, "调新工具")]), {
      id: 2,
      version: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("新工具", SIMPLE_GRAPH, { id: 3 });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 3)]));
    onRequest("POST", PUBLISH, () =>
      OK({
        items: [
          { clientKey: "1", centralId: "c-1", version: 1 },
          { clientKey: "3", centralId: "c-3", version: 1 },
        ],
      }),
    );
    onRequest("POST", SYNC, () => CONFLICT(9, "赵六"));

    await expect(confirmPublish(root.id)).rejects.toThrow("子流程");

    expect(mirrorWrites()).toEqual([
      { id: 1, values: ["c-1", 1, 1] },
      { id: 3, values: ["c-3", 1, 1] },
    ]);
    expect(rowOf(2).centralVersion).toBe(3);
  });

  it("子图 sync 回 404（中心条目刚被删）：该子图清三列 detach，转按未发布进同一批载荷", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
    });
    seed("子流程", graphJson([llm("edited", { name: "改过的" })]), {
      id: 2,
      version: 2,
      centralId: "c-sub",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    onRequest("GET", LIST, () => OK([central("c-sub", "子流程", 3)]));
    onRequest("POST", SYNC, () => NOT_FOUND());
    onRequest("POST", PUBLISH, () =>
      OK({
        items: [
          { clientKey: "1", centralId: "c-root", version: 1 },
          { clientKey: "2", centralId: "c-sub-again", version: 1 },
        ],
      }),
    );

    const result = await confirmPublish(root.id);

    expect(requestsTo("POST", PUBLISH)[0].body).toMatchObject({
      entries: [
        { clientKey: "1", refs: [{ clientKey: "2" }] },
        { clientKey: "2", name: "子流程" },
      ],
    });
    expect(result).toEqual({
      published: [
        { localId: 1, centralId: "c-root" },
        { localId: 2, centralId: "c-sub-again" },
      ],
      reused: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: 2, values: [null, null, null] },
      { id: 1, values: ["c-root", 1, 1] },
      { id: 2, values: ["c-sub-again", 1, 2] },
    ]);
  });
});

// ─── 拉取 ───

/** 中心两条：A 引用 B（refsJson 一条边）；A 的图里 subflow 节点的 graphId 是发布方的本地 id */
function centralClosure(extra: Partial<GraphLibraryEntry> = {}) {
  const refB: GraphLibraryStoredRef = {
    nodeId: "s1",
    refCentralId: "c-B",
    refName: "子B",
  };
  const b = central("c-B", "子B", 2);
  const a = { ...central("c-A", "主A", 3), ...extra };
  return {
    a: centralDetail(a, graphJson([subflow("s1", 777, "调B")]), [refB]),
    b: centralDetail(b, NO_REF_GRAPH),
    entryA: a,
    entryB: b,
  };
}

function onCentralClosure(closure: ReturnType<typeof centralClosure>) {
  onRequest("GET", getPath("c-A"), () => OK(closure.a));
  onRequest("GET", getPath("c-B"), () => OK(closure.b));
}

describe("orchestration:graphLibraryPull 拉取落地", () => {
  it("后序落地：依赖先建（createGraph 来源 import）、被引用方落地前按 nodeId 把 graphId 改写成依赖的本地 id；pulled 带 created；三列落库；广播", async () => {
    const closure = centralClosure();
    onCentralClosure(closure);

    const result = await pull("c-A");

    expect(pathsOf()).toEqual([
      `GET ${getPath("c-A")}`,
      `GET ${getPath("c-B")}`,
    ]);
    expect(createGraph).toHaveBeenCalledTimes(2);
    expect(updateGraph).not.toHaveBeenCalled();
    const [[firstP, firstUser, firstSource], [secondP]] =
      createGraph.mock.calls;
    expect(firstSource).toBe("import");
    expect(firstUser).toBe(UID);
    expect(firstP).toEqual({
      name: "子B",
      description: undefined,
      graphJson: NO_REF_GRAPH,
    });
    expect(secondP).toMatchObject({
      name: "主A",
      graphJson: expect.any(String),
    });
    // 引用重写：A 的 subflow 节点 graphId 从发布方的 777 变成 B 在本地的 id
    const bLocalId = (await createGraph.mock.results[0].value).id as number;
    expect(nodesOf(secondP.graphJson)[0]).toMatchObject({
      id: "s1",
      kind: "subflow",
      graphId: bLocalId,
    });
    // 改写后仍过校验（坏包不落地——写入口的校验在这里由图本身合法保证）
    expect(validateGraph(JSON.parse(secondP.graphJson)).ok).toBe(true);

    expect(result).toEqual({
      pulled: [
        { localId: bLocalId, centralId: "c-B", created: true },
        {
          localId: (await createGraph.mock.results[1].value).id,
          centralId: "c-A",
          created: true,
        },
      ],
      rebind: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: bLocalId, values: ["c-B", 2, 1] },
      { id: bLocalId + 1, values: ["c-A", 3, 1] },
    ]);
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("描述随条目落地：中心的 description 进 createGraph 的参数", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          { ...central("c-A", "主A"), description: "团队描述" },
          SIMPLE_GRAPH,
        ),
      ),
    );

    await pull("c-A");

    expect(createGraph.mock.calls[0][0]).toEqual({
      name: "主A",
      description: "团队描述",
      graphJson: SIMPLE_GRAPH,
    });
  });

  it("菱形（A→B、A→C、B→C）：C 只取一次只建一次；B 与 A 的引用都改写成 C 的本地 id", async () => {
    const cRef: GraphLibraryStoredRef = {
      nodeId: "c1",
      refCentralId: "c-C",
      refName: "子C",
    };
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A"),
          graphJson(
            [subflow("b", 1, "调B"), subflow("c", 2, "调C")],
            [
              { from: "b", to: "c" },
              { from: "c", to: "END" },
            ],
          ),
          [
            { nodeId: "b", refCentralId: "c-B", refName: "子B" },
            { nodeId: "c", refCentralId: "c-C", refName: "子C" },
          ],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () =>
      OK(
        centralDetail(
          central("c-B", "子B"),
          graphJson([subflow("c1", 9, "调C")]),
          [cRef],
        ),
      ),
    );
    onRequest("GET", getPath("c-C"), () =>
      OK(centralDetail(central("c-C", "子C"), NO_REF_GRAPH)),
    );

    const result = (await pull("c-A")) as { pulled: unknown[] };

    expect(requestsTo("GET", getPath("c-C"))).toHaveLength(1);
    expect(createGraph).toHaveBeenCalledTimes(3);
    expect(
      (result.pulled as Array<{ centralId: string }>).map((p) => p.centralId),
    ).toEqual(["c-C", "c-B", "c-A"]);
    const bJson = createGraph.mock.calls[1][0].graphJson as string;
    const aJson = createGraph.mock.calls[2][0].graphJson as string;
    expect(nodesOf(bJson)[0]).toMatchObject({ id: "c1", graphId: 1 });
    expect(nodesOf(aJson)[1]).toMatchObject({ id: "c", graphId: 1 });
    expect(nodesOf(aJson)[0]).toMatchObject({ id: "b", graphId: 2 });
  });

  it("本地已有镜像：走 updateGraph（本地 id 不变、带乐观锁 version、来源 import）；created=false；三列的 lastSyncedLocalVersion = 更新后的本地 version", async () => {
    const closure = centralClosure();
    onCentralClosure(closure);
    const mirror = seed("旧名字", graphJson([subflow("s1", 55, "调别的")]), {
      id: 40,
      version: 3,
      centralId: "c-A",
      centralVersion: 1,
      lastSyncedLocalVersion: 2,
    });
    seed("子B", SIMPLE_GRAPH, {
      id: 41,
      version: 5,
      centralId: "c-B",
      // 中心已到 v2、镜像还记着 v1：没对齐 → 也要更新（对齐的不重写见下一条）
      centralVersion: 1,
      lastSyncedLocalVersion: 5,
    });

    const result = await pull("c-A");

    // 两张都是没对齐的已有镜像：各走一次 updateGraph（先依赖 B、后根 A），都不新建
    expect(createGraph).not.toHaveBeenCalled();
    expect(updateGraph).toHaveBeenCalledTimes(2);
    const [[idB], [id, p, userId, source]] = updateGraph.mock.calls;
    expect(idB).toBe(41);
    expect(id).toBe(40);
    expect(userId).toBe(UID);
    expect(source).toBe("import");
    expect(p).toEqual({
      name: "主A",
      description: undefined,
      graphJson: expect.any(String),
      version: 3,
    });
    expect(nodesOf(p.graphJson)[0]).toMatchObject({ graphId: 41 });
    expect(result).toEqual({
      pulled: [
        { localId: 41, centralId: "c-B", created: false },
        { localId: 40, centralId: "c-A", created: false },
      ],
      rebind: [],
    });
    expect(mirrorWrites()).toEqual([
      { id: 41, values: ["c-B", 2, 6] },
      { id: 40, values: ["c-A", 3, 4] },
    ]);
    expect(rowOf(40)).toMatchObject({ name: "主A", version: 4 });
    expect(mirror.centralId).toBe("c-A");
  });

  it("镜像本就对齐（P-40：中心版本 = 镜像记的 centralVersion、本地自那次同步后没改）：这一行不重写——createGraph / updateGraph 都不调、不出镜像列的裸 SQL；pulled 仍带它（created=false）、重绑清单照扫", async () => {
    const refB: GraphLibraryStoredRef = {
      nodeId: "s1",
      refCentralId: "c-B",
      refName: "子B",
    };
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A", 3),
          graphJson([subflow("s1", 777, "调B")]),
          [refB],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () =>
      OK(
        centralDetail(
          central("c-B", "子B", 2),
          graphJson([llm("a", { modelId: 1 })]),
        ),
      ),
    );
    // B 的镜像已对齐：中心 v2 = centralVersion、本地 version 5 = lastSyncedLocalVersion
    seed("子B", SIMPLE_GRAPH, {
      id: 41,
      version: 5,
      centralId: "c-B",
      centralVersion: 2,
      lastSyncedLocalVersion: 5,
    });
    // A 没有镜像 → 照常新建
    prismaStub.provider.findMany.mockResolvedValue([{ id: 10 }]);
    prismaStub.model.findMany.mockResolvedValue([{ id: 1 }]);

    const result = landedOf(await pull("c-A"));

    expect(updateGraph).not.toHaveBeenCalled();
    expect(createGraph).toHaveBeenCalledTimes(1);
    expect(createGraph.mock.calls[0][0]).toMatchObject({ name: "主A" });
    // 镜像列只写给新建的 A；B 的一行一字不动
    expect(mirrorWrites()).toEqual([{ id: 1, values: ["c-A", 3, 1] }]);
    expect(rowOf(41)).toMatchObject({
      version: 5,
      centralVersion: 2,
      lastSyncedLocalVersion: 5,
    });
    expect(result).toEqual({
      pulled: [
        { localId: 41, centralId: "c-B", created: false },
        { localId: 1, centralId: "c-A", created: true },
      ],
      rebind: [
        {
          graphId: 41,
          graphName: "子B",
          nodeName: "a",
          nodeKind: "llm",
          kind: "model",
          refId: 1,
          hit: true,
        },
      ],
    });
  });

  it("并发双拉撞 (userId, centralId) 唯一索引（P-22）：重读本地行，改走 updateGraph 路径", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(centralDetail(central("c-A", "主A", 2), NO_REF_GRAPH)),
    );
    // 先读没有 → 建行撞唯一索引（另一路刚建了同一行——按它当时看到的中心版本 v1
    // 落的列，没对齐 v2）→ 重读有了 → 就地更新
    createGraph.mockImplementationOnce(async () => {
      rows.set(70, {
        id: 70,
        userId: UID,
        name: "主A",
        description: null,
        graphJson: NO_REF_GRAPH,
        version: 1,
        centralId: "c-A",
        centralVersion: 1,
        lastSyncedLocalVersion: 1,
      });
      throw Object.assign(
        new Error(
          "Unique constraint failed on the fields: (`userId`,`centralId`)",
        ),
        { code: "P2002" },
      );
    });

    const result = await pull("c-A");

    expect(createGraph).toHaveBeenCalledTimes(1);
    expect(updateGraph).toHaveBeenCalledWith(
      70,
      {
        name: "主A",
        description: undefined,
        graphJson: NO_REF_GRAPH,
        version: 1,
      },
      UID,
      "import",
    );
    expect(result).toEqual({
      pulled: [{ localId: 70, centralId: "c-A", created: false }],
      rebind: [],
    });
    expect(mirrorWrites()).toEqual([{ id: 70, values: ["c-A", 2, 2] }]);
  });

  it("撞唯一索引后重读到的行已对齐（另一路按同一中心版本落的列，P-40）：同样不重写、不写镜像列、不广播，只进 pulled", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(centralDetail(central("c-A", "主A", 2), NO_REF_GRAPH)),
    );
    createGraph.mockImplementationOnce(async () => {
      rows.set(70, {
        id: 70,
        userId: UID,
        name: "主A",
        description: null,
        graphJson: NO_REF_GRAPH,
        version: 1,
        centralId: "c-A",
        centralVersion: 2,
        lastSyncedLocalVersion: 1,
      });
      throw Object.assign(
        new Error(
          "Unique constraint failed on the fields: (`userId`,`centralId`)",
        ),
        { code: "P2002" },
      );
    });

    const result = await pull("c-A");

    expect(updateGraph).not.toHaveBeenCalled();
    expect(mirrorWrites()).toEqual([]);
    expect(result).toEqual({
      pulled: [{ localId: 70, centralId: "c-A", created: false }],
      rebind: [],
    });
    expect(notified()).toEqual([]);
  });

  it("建图失败（不是唯一索引冲突）原样上抛，不改走更新", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(centralDetail(central("c-A", "主A"), NO_REF_GRAPH)),
    );
    const boom = new Error("graphJson 不是合法 JSON");
    createGraph.mockRejectedValueOnce(boom);

    await expect(pull("c-A")).rejects.toBe(boom);
    expect(updateGraph).not.toHaveBeenCalled();
    expect(rawSql).toEqual([]);
  });

  it("本地镜像行在更新前被改了（乐观锁不符）：VERSION_CONFLICT 原样上抛", async () => {
    // 中心 v2、镜像记 v1：没对齐，要更新
    onRequest("GET", getPath("c-A"), () =>
      OK(centralDetail(central("c-A", "主A", 2), SIMPLE_GRAPH)),
    );
    seed("镜像", SIMPLE_GRAPH, {
      id: 80,
      version: 1,
      centralId: "c-A",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });
    rows.get(80)!.version = 2; // 读完 findUnique 之后、update 之前被改

    // 让 findUnique 回放旧行（version 1），update 落库时已是 version 2 → 冲突
    prismaStub.graphDefinition.findUnique.mockImplementationOnce(async () => ({
      ...rows.get(80)!,
      version: 1,
    }));

    await expect(pull("c-A")).rejects.toThrow("VERSION_CONFLICT");
    expect(rawSql).toEqual([]);
  });
});

describe("orchestration:graphLibraryPull 根条目已删时 detach（mirrorGraphId，P-48 / 设计 §7.4）", () => {
  /** 本地名下 c-A 的镜像行（已对齐） */
  function seedMirror(over: Partial<Row> = {}) {
    return seed("主A", SIMPLE_GRAPH, {
      id: 40,
      version: 3,
      centralId: "c-A",
      centralVersion: 2,
      lastSyncedLocalVersion: 3,
      ...over,
    });
  }

  it("镜像行 + 根条目 NOT_FOUND + mirrorGraphId 对得上：清三列（裸 SQL）、广播、回 { detached: true }；不建不更、图行原样", async () => {
    seedMirror();
    onRequest("GET", getPath("c-A"), () => NOT_FOUND());

    await expect(pull("c-A", 40)).resolves.toEqual({ detached: true });

    expect(pathsOf()).toEqual([`GET ${getPath("c-A")}`]);
    expect(mirrorWrites()).toEqual([{ id: 40, values: [null, null, null] }]);
    expect(rowOf(40)).toMatchObject({
      name: "主A",
      version: 3,
      centralId: null,
      centralVersion: null,
      lastSyncedLocalVersion: null,
    });
    expect(createGraph).not.toHaveBeenCalled();
    expect(updateGraph).not.toHaveBeenCalled();
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("mirrorGraphId 指的行关联的是别的中心条目：原样回 NOT_FOUND，什么都不写、不广播", async () => {
    seedMirror({ centralId: "c-Z" });
    onRequest("GET", getPath("c-A"), () => NOT_FOUND());

    await expect(pull("c-A", 40)).resolves.toEqual(
      blocked("GRAPH_LIB_NOT_FOUND", ["c-A"]),
    );
    expect(rawSql).toEqual([]);
    expect(notified()).toEqual([]);
    expect(rowOf(40).centralId).toBe("c-Z");
  });

  it("mirrorGraphId 指的行不是本人的 / 根本不存在：原样回 NOT_FOUND，什么都不写", async () => {
    const theirs = seedMirror({ userId: 99 });
    onRequest("GET", getPath("c-A"), () => NOT_FOUND());

    await expect(pull("c-A", 40)).resolves.toEqual(
      blocked("GRAPH_LIB_NOT_FOUND", ["c-A"]),
    );
    await expect(pull("c-A", 777)).resolves.toEqual(
      blocked("GRAPH_LIB_NOT_FOUND", ["c-A"]),
    );
    expect(rawSql).toEqual([]);
    expect(theirs.centralId).toBe("c-A");
  });

  it("没带 mirrorGraphId（列表里的普通拉取）：原样回 NOT_FOUND，镜像行与三列都不动", async () => {
    seedMirror();
    onRequest("GET", getPath("c-A"), () => NOT_FOUND());

    await expect(pull("c-A")).resolves.toEqual(
      blocked("GRAPH_LIB_NOT_FOUND", ["c-A"]),
    );
    expect(rawSql).toEqual([]);
    expect(rowOf(40)).toMatchObject({
      centralId: "c-A",
      centralVersion: 2,
      lastSyncedLocalVersion: 3,
    });
  });

  it("依赖 404（不是根）带了 mirrorGraphId 也不 detach：CLOSURE_MISSING 带边的名字，什么都不写", async () => {
    const mirror = seedMirror();
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A"),
          graphJson([subflow("s1", 9, "调B")]),
          [{ nodeId: "s1", refCentralId: "c-B", refName: "子B" }],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () => NOT_FOUND());

    await expect(pull("c-A", 40)).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["子B"]),
    );
    expect(rawSql).toEqual([]);
    expect(mirror.centralId).toBe("c-A");
    expect(notified()).toEqual([]);
  });

  it("路由级 404 带了 mirrorGraphId 仍按意外失败抛，不清列", async () => {
    seedMirror();
    onRequest("GET", getPath("c-A"), () => ({
      status: 404,
      body: {
        statusCode: 404,
        message: "Cannot GET /graph-library/get",
        error: "Not Found",
      },
    }));

    await expect(pull("c-A", 40)).rejects.toThrow(
      "Cannot GET /graph-library/get",
    );
    expect(rawSql).toEqual([]);
  });

  it('mirrorGraphId 不合规（0 / "7" / 1.5 / null）：抛「mirrorGraphId 必须为正整数」——不到网络、不碰库', async () => {
    for (const bad of [0, "7", 1.5, null]) {
      await expect(pull("c-A", bad)).rejects.toThrow(
        "mirrorGraphId 必须为正整数",
      );
    }
    expect(pathsOf()).toEqual([]);
    expect(prismaStub.graphDefinition.findFirst).not.toHaveBeenCalled();
    expect(rawSql).toEqual([]);
  });
});

describe("orchestration:graphLibraryPull 阻断", () => {
  it("根条目 404：NOT_FOUND，names = [centralId]；不落地", async () => {
    onRequest("GET", getPath("c-X"), () => NOT_FOUND());

    await expect(pull("c-X")).resolves.toEqual(
      blocked("GRAPH_LIB_NOT_FOUND", ["c-X"]),
    );
    expect(createGraph).not.toHaveBeenCalled();
    expect(rawSql).toEqual([]);
    expect(notified()).toHaveLength(0);
  });

  it("依赖 404：CLOSURE_MISSING，names = 指向它的那条引用边的 refName（设计 §6.4.1「带中心条目名」——server 不给名，用引用方起的名字）；整组不落地", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A"),
          graphJson([subflow("s1", 9, "调B")]),
          [{ nodeId: "s1", refCentralId: "c-B", refName: "子B" }],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () => NOT_FOUND());

    await expect(pull("c-A")).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["子B"]),
    );
    expect(createGraph).not.toHaveBeenCalled();
    expect(rawSql).toEqual([]);
  });

  it("依赖 404 而引用边没有 refName：退回报中心 id；根条目 404 仍报中心 id", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A"),
          graphJson([subflow("s1", 9, "调B")]),
          [{ nodeId: "s1", refCentralId: "c-B", refName: "" }],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () => NOT_FOUND());
    onRequest("GET", getPath("c-X"), () => NOT_FOUND());

    await expect(pull("c-A")).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["c-B"]),
    );
    await expect(pull("c-X")).resolves.toEqual(
      blocked("GRAPH_LIB_NOT_FOUND", ["c-X"]),
    );
  });

  it("环（A→B→A）：CLOSURE_CYCLE，names = 已取到的条目名；不落地", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A"),
          graphJson([subflow("s1", 1, "调B")]),
          [{ nodeId: "s1", refCentralId: "c-B", refName: "子B" }],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () =>
      OK(
        centralDetail(
          central("c-B", "子B"),
          graphJson([subflow("back", 1, "调A")]),
          [{ nodeId: "back", refCentralId: "c-A", refName: "主A" }],
        ),
      ),
    );

    await expect(pull("c-A")).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_CYCLE", ["主A", "子B"]),
    );
    expect(createGraph).not.toHaveBeenCalled();
  });

  it("引用边对不上图里的节点（坏边）：引用重写留 unresolved → CLOSURE_MISSING 带指认；整组不落地（坏包不落地）", async () => {
    const good = centralDetail(central("c-B", "子B"), SIMPLE_GRAPH);
    const bad = centralDetail(central("c-A", "主A"), graphJson([llm("l1")]), [
      { nodeId: "ghost", refCentralId: "c-B", refName: "子B" },
    ]);
    onRequest("GET", getPath("c-A"), () => OK(bad));
    onRequest("GET", getPath("c-B"), () => OK(good));

    await expect(pull("c-A")).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["子B (ghost)"]),
    );
    expect(createGraph).not.toHaveBeenCalled();
    expect(rawSql).toEqual([]);
  });

  it("refsJson 不是合法 JSON：当意外失败抛（不落地——引用改写不了，落了会跑错图）", async () => {
    onRequest("GET", getPath("c-A"), () =>
      OK({
        ...central("c-A", "主A"),
        graphJson: SIMPLE_GRAPH,
        refsJson: "{oops",
      }),
    );

    await expect(pull("c-A")).rejects.toThrow("c-A");
    expect(createGraph).not.toHaveBeenCalled();
  });

  it("get 回 5xx：抛 server 消息", async () => {
    onRequest("GET", getPath("c-A"), () => ({
      status: 500,
      body: { success: false, message: "中心库不可用" },
    }));

    await expect(pull("c-A")).rejects.toThrow("中心库不可用");
  });

  it("路由级 404（无头端没有这一族端点，body 不是 GRAPH_LIB_NOT_FOUND 信封）：按意外失败抛 server 消息，不当成条目不存在", async () => {
    onRequest("GET", getPath("c-A"), () => ({
      status: 404,
      body: {
        statusCode: 404,
        message: "Cannot GET /graph-library/get?id=c-A",
        error: "Not Found",
      },
    }));

    await expect(pull("c-A")).rejects.toThrow(
      "Cannot GET /graph-library/get?id=c-A",
    );
    expect(prismaStub.graphDefinition.findUnique).not.toHaveBeenCalled();
  });
});

describe("orchestration:graphLibraryPull 重绑清单（§6.7）", () => {
  it("落地图里的 modelId / dataSourceId 对照本人名下的行：命中 / 未命中各一条，每条带 graphId / graphName；模型经 provider.userId 过滤", async () => {
    const graph = graphJson([
      llm("a", { modelId: 1 }),
      llm("b", { modelId: 2 }),
      database("d", { dataSourceId: 5 }),
    ]);
    onRequest("GET", getPath("c-A"), () =>
      OK(centralDetail(central("c-A", "主A"), graph)),
    );
    prismaStub.provider.findMany.mockResolvedValue([{ id: 10 }, { id: 11 }]);
    prismaStub.model.findMany.mockResolvedValue([{ id: 1 }]);
    prismaStub.dataSourceConfig.findMany.mockResolvedValue([{ id: 5 }]);

    const result = landedOf(await pull("c-A"));

    expect(prismaStub.provider.findMany).toHaveBeenCalledWith({
      where: { userId: UID },
      select: { id: true },
    });
    expect(prismaStub.model.findMany).toHaveBeenCalledWith({
      where: { id: { in: [1, 2] }, providerId: { in: [10, 11] } },
      select: { id: true },
    });
    expect(prismaStub.dataSourceConfig.findMany).toHaveBeenCalledWith({
      where: { id: { in: [5] }, userId: UID },
      select: { id: true },
    });
    const localId = result.pulled[0].localId;
    expect(result.rebind).toEqual([
      {
        graphId: localId,
        graphName: "主A",
        nodeName: "a",
        nodeKind: "llm",
        kind: "model",
        refId: 1,
        hit: true,
      },
      {
        graphId: localId,
        graphName: "主A",
        nodeName: "b",
        nodeKind: "llm",
        kind: "model",
        refId: 2,
        hit: false,
      },
      {
        graphId: localId,
        graphName: "主A",
        nodeName: "d",
        nodeKind: "database",
        kind: "dataSource",
        refId: 5,
        hit: true,
      },
    ]);
  });

  it("多张落地图各扫各的：命中的图名 / 图 id 对得上；没有数据源引用时不查 dataSourceConfig", async () => {
    const withModel = graphJson([llm("a", { modelId: 1 })]);
    onRequest("GET", getPath("c-A"), () =>
      OK(
        centralDetail(
          central("c-A", "主A"),
          graphJson([subflow("s1", 1, "调B")]),
          [{ nodeId: "s1", refCentralId: "c-B", refName: "子B" }],
        ),
      ),
    );
    onRequest("GET", getPath("c-B"), () =>
      OK(centralDetail(central("c-B", "子B"), withModel)),
    );
    prismaStub.provider.findMany.mockResolvedValue([{ id: 10 }]);
    prismaStub.model.findMany.mockResolvedValue([{ id: 1 }]);

    const result = landedOf(await pull("c-A"));

    const sub = result.pulled.find((p) => p.centralId === "c-B");
    if (!sub) throw new Error("子B 没落地");
    expect(result.rebind).toEqual([
      {
        graphId: sub.localId,
        graphName: "子B",
        nodeName: "a",
        nodeKind: "llm",
        kind: "model",
        refId: 1,
        hit: true,
      },
    ]);
    expect(prismaStub.dataSourceConfig.findMany).not.toHaveBeenCalled();
  });
});

// ─── 同步 ───

/** 镜像根图（已关联 c-R、本地有改）引用已发布的子图（c-S） */
function syncedRoot(over: Partial<Row> = {}) {
  const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
    id: 1,
    version: 2,
    centralId: "c-R",
    centralVersion: 3,
    lastSyncedLocalVersion: 1,
    ...over,
  });
  seed("子流程", SIMPLE_GRAPH, {
    id: 2,
    centralId: "c-S",
    centralVersion: 1,
    lastSyncedLocalVersion: 1,
  });
  return root;
}

describe("orchestration:graphLibrarySync 同步", () => {
  it("成功：载荷按值（centralId / baseVersion / 名 / 描述 / 图原文 / refs 恒 {nodeId, refCentralId, refName}），回 {centralVersion, lastSyncedLocalVersion}，三列落库，广播", async () => {
    const root = syncedRoot({ description: "描述" });
    onRequest("POST", SYNC, () => OK({ version: 4 }));

    const result = await sync(root.id);

    expect(pathsOf()).toEqual([`POST ${SYNC}`]);
    expect(requestsTo("POST", SYNC)[0]).toMatchObject({ connId: CONN });
    expect(requestsTo("POST", SYNC)[0].body).toEqual({
      centralId: "c-R",
      baseVersion: 3,
      name: "主流程",
      description: "描述",
      graphJson: root.graphJson,
      refs: [{ nodeId: "s1", refCentralId: "c-S", refName: "子流程" }],
    });
    expect(result).toEqual({ centralVersion: 4, lastSyncedLocalVersion: 2 });
    expect(mirrorWrites()).toEqual([{ id: 1, values: ["c-R", 4, 2] }]);
    expect(createGraph).not.toHaveBeenCalled();
    expect(updateGraph).not.toHaveBeenCalled();
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("P-20：lastSyncedLocalVersion 取同步开始时读到的那一版——同步期间图被改也不跟着走", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => {
      rows.get(root.id)!.version = 9; // 同步在途时用户又保存了一次
      return OK({ version: 4 });
    });

    await expect(sync(root.id)).resolves.toEqual({
      centralVersion: 4,
      lastSyncedLocalVersion: 2,
    });
    expect(mirrorWrites()).toEqual([{ id: 1, values: ["c-R", 4, 2] }]);
    // 第 9 版仍在「本地有改」状态：lastSyncedLocalVersion(2) ≠ version(9)
    expect(rowOf(root.id)).toMatchObject({
      version: 9,
      lastSyncedLocalVersion: 2,
    });
  });

  it("force=true 随载荷带上；不带 force 时载荷里没有这个键", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => OK({ version: 4 }));

    await sync(root.id, true);
    expect(requestsTo("POST", SYNC)[0].body).toMatchObject({ force: true });

    await sync(root.id);
    expect(requestsTo("POST", SYNC)[1].body).not.toHaveProperty("force");

    await sync(root.id, false);
    expect(requestsTo("POST", SYNC)[2].body).not.toHaveProperty("force");
  });

  it("force 不是布尔：抛", async () => {
    const root = syncedRoot();

    await expect(
      handler("orchestration:graphLibrarySync")(undefined, UID, {
        graphId: root.id,
        connId: CONN,
        force: "yes",
      }),
    ).rejects.toThrow("force");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("409 三键 body：回 {conflict:{code, version, lastModifiedBy}}；三列不动、不广播", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => CONFLICT(7, "王五"));

    await expect(sync(root.id)).resolves.toEqual({
      conflict: {
        code: "GRAPH_LIB_VERSION_CONFLICT",
        version: 7,
        lastModifiedBy: "王五",
      },
    });
    expect(rawSql).toEqual([]);
    expect(notified()).toHaveLength(0);
  });

  it("404（中心条目已删）：清三列 detach、广播、回 {detached:true}；图行原样保留", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => NOT_FOUND());
    onRequest("GET", LIST, () => OK([]));

    await expect(sync(root.id)).resolves.toEqual({ detached: true });
    expect(mirrorWrites()).toEqual([{ id: 1, values: [null, null, null] }]);
    expect(rowOf(root.id)).toMatchObject({
      centralId: null,
      centralVersion: null,
      lastSyncedLocalVersion: null,
      name: "主流程",
      version: 2,
    });
    expect(notified()).toEqual([[GRAPHS_CHANGED]]);
  });

  it("404 但自己的中心条目还在（是被引用的子图在中心没了）：不 detach——CLOSURE_MISSING 带那些子图名，三列不动", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => NOT_FOUND());
    onRequest("GET", LIST, () => OK([central("c-R", "主流程", 3)]));

    await expect(sync(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["子流程"]),
    );
    expect(rawSql).toEqual([]);
  });

  it("404 但自己与被引用的子图都还在 list 里（解释不通的 404）：当意外失败抛——中文说明在前、错误码在尾；三列不动、不广播", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => NOT_FOUND());
    onRequest("GET", LIST, () =>
      OK([central("c-R", "主流程", 3), central("c-S", "子流程", 1)]),
    );

    await expect(sync(root.id)).rejects.toThrow(
      "团队工作流库条目不存在（GRAPH_LIB_NOT_FOUND）",
    );
    expect(rawSql).toEqual([]);
    expect(notified()).toEqual([]);
  });

  it("路由级 404（无头端没有这一族端点，body 不是 GRAPH_LIB_NOT_FOUND 信封）：按意外失败抛 server 消息——不 detach、不写三列、不广播", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => ({
      status: 404,
      body: {
        statusCode: 404,
        message: "Cannot POST /graph-library/sync",
        error: "Not Found",
      },
    }));

    await expect(sync(root.id)).rejects.toThrow(
      "Cannot POST /graph-library/sync",
    );
    expect(requestsTo("GET", LIST)).toEqual([]);
    expect(rawSql).toEqual([]);
    expect(notified()).toEqual([]);
  });

  it("409 NAME_TAKEN（改名撞了中心别的条目）：blocked NAME_TAKEN 带本图名；三列不动", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => FAIL(409, "GRAPH_LIB_NAME_TAKEN"));

    await expect(sync(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_NAME_TAKEN", ["主流程"]),
    );
    expect(rawSql).toEqual([]);
  });

  it("子图引用了未发布的本地图（P-11：sync 不级联发布）：blocked SUBGRAPH_UNPUBLISHED 带子图名；不发 sync", async () => {
    const root = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
      centralId: "c-R",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    seed("没发布的子图", SIMPLE_GRAPH, { id: 2 });

    await expect(sync(root.id)).resolves.toEqual(
      blocked("GRAPH_LIB_SUBGRAPH_UNPUBLISHED", ["没发布的子图"]),
    );
    expect(pathsOf()).toEqual([]);
  });

  it("闭包缺失 / 成环：各自阻断；不发 sync", async () => {
    const dangling = seed("主流程", graphJson([subflow("s1", 2, "调子流程")]), {
      id: 1,
      centralId: "c-R",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });
    await expect(sync(dangling.id)).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_MISSING", ["「主流程」 › 「调子流程」"]),
    );

    const cyc = seed("环", graphJson([subflow("me", 5, "调自己")]), {
      id: 4,
      centralId: "c-cyc",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });
    // 自引用：id 5 不存在时是缺失；换成真环
    seed("环内", graphJson([subflow("back", 4, "调回去")]), { id: 5 });
    await expect(sync(cyc.id)).resolves.toEqual(
      blocked("GRAPH_LIB_CLOSURE_CYCLE", ["环", "环内"]),
    );
    expect(pathsOf()).toEqual([]);
  });

  it("未关联的图：抛「未关联团队工作流，无法同步」；不到网络", async () => {
    const root = seed("纯本地", SIMPLE_GRAPH);

    await expect(sync(root.id)).rejects.toThrow("未关联团队工作流，无法同步");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("图不在本人名下：抛「工作流不存在或无权访问」", async () => {
    const root = seed("他人的", SIMPLE_GRAPH, {
      userId: UID + 1,
      centralId: "c-1",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });

    await expect(sync(root.id)).rejects.toThrow("工作流不存在或无权访问");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("成功信封里 version 不是数字：抛；不动列", async () => {
    const root = syncedRoot();
    onRequest("POST", SYNC, () => OK({ version: "四" }));

    await expect(sync(root.id)).rejects.toThrow();
    expect(rawSql).toEqual([]);
  });
});

// ─── 状态 ───

describe("orchestration:graphLibraryStatus 状态判定数据源", () => {
  it("一次查询回全部请求的图：纯本地（三列 null）/ 已对齐 / 本地有改 / 中心有更新 各自的四元组", async () => {
    const pure = seed("纯本地", SIMPLE_GRAPH);
    const synced = seed("已对齐", SIMPLE_GRAPH, {
      version: 3,
      centralId: "c-2",
      centralVersion: 5,
      lastSyncedLocalVersion: 3,
    });
    const localChanged = seed("本地有改", SIMPLE_GRAPH, {
      version: 4,
      centralId: "c-3",
      centralVersion: 5,
      lastSyncedLocalVersion: 2,
    });
    const centerAhead = seed("中心有更新", SIMPLE_GRAPH, {
      version: 2,
      centralId: "c-4",
      centralVersion: 2,
      lastSyncedLocalVersion: 2,
    });

    const result = await status([
      pure.id,
      synced.id,
      localChanged.id,
      centerAhead.id,
    ]);

    expect(prismaStub.graphDefinition.findMany).toHaveBeenCalledTimes(1);
    expect(prismaStub.graphDefinition.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: [pure.id, synced.id, localChanged.id, centerAhead.id] },
        userId: UID,
      },
      select: {
        id: true,
        centralId: true,
        centralVersion: true,
        lastSyncedLocalVersion: true,
        version: true,
      },
    });
    expect(result).toEqual({
      [String(pure.id)]: {
        centralId: null,
        centralVersion: null,
        lastSyncedLocalVersion: null,
        localVersion: 1,
      },
      [String(synced.id)]: {
        centralId: "c-2",
        centralVersion: 5,
        lastSyncedLocalVersion: 3,
        localVersion: 3,
      },
      [String(localChanged.id)]: {
        centralId: "c-3",
        centralVersion: 5,
        lastSyncedLocalVersion: 2,
        localVersion: 4,
      },
      [String(centerAhead.id)]: {
        centralId: "c-4",
        centralVersion: 2,
        lastSyncedLocalVersion: 2,
        localVersion: 2,
      },
    });
  });

  it("不是本人的 / 不存在的 id 省略；重复 id 去重（归属靠查询里的 userId，不是靠 id 清单）；空数组回空对象且不查库", async () => {
    const mine = seed("我的", SIMPLE_GRAPH);
    const theirs = seed("他人的", SIMPLE_GRAPH, { userId: UID + 1 });

    const result = (await status([
      mine.id,
      mine.id,
      theirs.id,
      9999,
    ])) as Record<string, unknown>;

    expect(Object.keys(result)).toEqual([String(mine.id)]);
    expect(prismaStub.graphDefinition.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [mine.id, theirs.id, 9999] }, userId: UID },
      }),
    );
    vi.mocked(prismaStub.graphDefinition.findMany).mockClear();
    await expect(status([])).resolves.toEqual({});
    expect(prismaStub.graphDefinition.findMany).not.toHaveBeenCalled();
  });

  it("graphIds 不是数组：抛；不碰库、不到网络", async () => {
    await expect(status("1")).rejects.toThrow("graphIds");
    await expect(status(undefined)).rejects.toThrow("graphIds");
    expect(prismaStub.graphDefinition.findMany).not.toHaveBeenCalled();
    expect(remoteRequest).not.toHaveBeenCalled();
  });
});
