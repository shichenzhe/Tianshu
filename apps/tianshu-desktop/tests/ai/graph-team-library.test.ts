/**
 * 工作流团队共享的主进程纯函数（设计 2026-12-28-graph-team-library-design.md：
 * §6.1 闭包解析 / §6.4.3 引用重写 / §6.6 内嵌密钥 / §6.7 重绑清单 / §8 L5）。
 * 夹具是最小合法图（照 graph-schema.test.ts 的形态：version / inputSchema /
 * nodes / edges），构造时即过 validateGraph——夹具不合法直接抛，不让「夹具
 * 本身坏了」伪装成被测行为的失败；只有「未知 kind」这类故意不合法的输入走
 * rawGraph 绕过体检。校验用真实现（@tianshu/core/graph-schema 子路径）。
 */
import { describe, expect, it, vi } from "vitest";
import { validateGraph } from "@tianshu/core/graph-schema";
import {
  SECRET_FIELD_PATHS,
  SENSITIVE_HEADER_KEY_PATTERN,
  resolveGraphClosure,
  rewriteGraphRefs,
  scanEmbeddedSecrets,
  scanRebindNeeded,
  type ClosureGraphRecord,
  type RebindHit,
  type RebindLookup,
  type SecretFieldRule,
} from "../../electron/domains/ai/orchestration/graph-team-library";

// ─── 夹具：节点（字段齐全，照 graph-schema 的节点形状）───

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

const iterate = (id: string, graphId: number, name = id): Raw => ({
  id,
  name,
  onError: "abort",
  kind: "iterate",
  loopMode: "array",
  itemsSource: "a\nb",
  graphId,
  itemVariable: "item",
  carryInitial: "",
  maxItems: 100,
  concurrency: 1,
  onItemError: "abort",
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

const email = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "email",
  host: "smtp.example.test",
  port: 465,
  secure: true,
  username: "",
  password: "",
  from: "a@example.test",
  to: "b@example.test",
  subject: "s",
  body: "b",
  retries: 0,
  ...extra,
});

const notify = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "notify",
  title: "t",
  body: "",
  webhookProvider: "none",
  webhookUrl: "",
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

const intent = (id: string): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "intent",
  modelId: 7,
  querySource: "{{input.q}}",
  intents: [{ name: "a", description: "" }],
  timeoutMs: 60_000,
});

const vectorize = (id: string): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "vectorize",
  collection: "c",
  sourceName: "s",
  text: "t",
  modelId: 7,
  timeoutMs: 120_000,
  chunkSize: 500,
  chunkOverlap: 100,
});

const vectorSearch = (id: string): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "vectorSearch",
  collection: "",
  searchQuery: "q",
  modelId: 7,
  timeoutMs: 120_000,
  topK: 5,
});

const hybridSearch = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "hybridSearch",
  searchQuery: "q",
  mode: "hybrid",
  topK: 5,
  modelId: 7,
  timeoutMs: 120_000,
  ...extra,
});

const rerank = (id: string): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "rerank",
  query: "q",
  sourceNodeId: "src",
  modelId: 7,
  topN: 5,
});

const imageGen = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: "abort",
  kind: "imageGen",
  protocol: "openai",
  modelId: 7,
  prompt: "p",
  size: "1024x1024",
  randomizeSeed: true,
  timeoutMs: 300_000,
  ...extra,
});

// ─── 夹具：图 ───

function chainEdges(nodes: Raw[]): Raw[] {
  const ids = nodes.map((node) => node.id);
  const hops = ids.slice(0, -1).map((from, i) => ({ from, to: ids[i + 1] }));
  return [...hops, { from: ids[ids.length - 1], to: "END" }];
}

/** 最小合法图：节点缺省串成一条链、末节点连 END（首节点即唯一入口）；
 *  构造即过 validateGraph，不合法直接抛 */
function graphJson(nodes: Raw[], edges?: Raw[], extra: Raw = {}): string {
  const graph = {
    version: 1,
    inputSchema: {},
    ...extra,
    nodes,
    edges: edges ?? chainEdges(nodes),
  };
  const result = validateGraph(graph);
  if (!result.ok) {
    throw new Error(`夹具不是合法图: ${JSON.stringify(result.issues)}`);
  }
  return JSON.stringify(graph);
}

/** 故意不合法的图（未知 kind 等），绕过夹具体检——扫描类函数吃裸数据 */
function rawGraph(nodes: Raw[]): string {
  return JSON.stringify({ version: 1, inputSchema: {}, nodes, edges: [] });
}

function isRaw(value: unknown): value is Raw {
  return typeof value === "object" && value !== null;
}

/** 按点路径填值（auth.password）：中途缺的对象补出来 */
function setPath(target: Raw, path: string, value: unknown): Raw {
  const [head, ...rest] = path.split(".");
  if (rest.length === 0) {
    return { ...target, [head]: value };
  }
  const inner = isRaw(target[head]) ? target[head] : {};
  return { ...target, [head]: setPath(inner, rest.join("."), value) };
}

type LooseNode = { id: string; kind?: string; graphId?: number };

const nodesOf = (json: string): LooseNode[] =>
  (JSON.parse(json) as { nodes: LooseNode[] }).nodes;

// ─── resolveGraphClosure ───

const row = (
  id: number,
  name: string,
  graphJson: string,
  description: string | null = null,
): ClosureGraphRecord => ({ id, name, description, graphJson });

/** 按 id 查得到的取数替身；不在清单里的 id 回 null（= 本地已删） */
function fetchOf(rows: ClosureGraphRecord[]) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return vi.fn(async (id: number) => byId.get(id) ?? null);
}

/** 链 A→B→C：A 引 B、B 引 C、C 没有子图节点；B 带说明（描述可空） */
const CHAIN = [
  row(1, "A", graphJson([subflow("call-b", 2, "调 B")])),
  row(2, "B", graphJson([subflow("call-c", 3, "调 C")]), "B 的说明"),
  row(3, "C", graphJson([llm("c")])),
];

/** A 的三个子图节点：x1 / x2 指向同一个已不在本地的图 9，to-c 指向在本地的 C */
const GRAPH_WITH_MISSING = graphJson([
  subflow("x1", 9, "子图X"),
  subflow("x2", 9, "子图X备用"),
  subflow("to-c", 3, "调 C"),
]);

describe("resolveGraphClosure", () => {
  it("链 A→B→C：三份按发现序（根在前），引用边带 nodeId / 本地 id / 被引图名", async () => {
    const result = await resolveGraphClosure(1, fetchOf(CHAIN));
    expect(result.cycle).toBe(false);
    expect(result.missing).toEqual([]);
    expect(result.entries.map((e) => [e.localId, e.name])).toEqual([
      [1, "A"],
      [2, "B"],
      [3, "C"],
    ]);
    expect(result.entries.map((e) => e.refs)).toEqual([
      [{ nodeId: "call-b", localRefId: 2, refName: "B" }],
      [{ nodeId: "call-c", localRefId: 3, refName: "C" }],
      [],
    ]);
  });

  it("图原文与描述原样透传（发布载荷用落库的那一串，不重新序列化）", async () => {
    const result = await resolveGraphClosure(1, fetchOf(CHAIN));
    expect(result.entries.map((e) => e.graphJson)).toEqual(
      CHAIN.map((r) => r.graphJson),
    );
    expect(result.entries.map((e) => e.description)).toEqual([
      null,
      "B 的说明",
      null,
    ]);
  });

  it("菱形 A→B、A→C、C→B 不是环：B 只收一份、次序 A B C，每个本地 id 至多取数一次", async () => {
    const fetch = fetchOf([
      row(1, "A", graphJson([subflow("to-b", 2), subflow("to-c", 3)])),
      row(2, "B", graphJson([llm("b")])),
      row(3, "C", graphJson([subflow("to-b-again", 2)])),
    ]);
    const result = await resolveGraphClosure(1, fetch);
    expect(result.cycle).toBe(false);
    expect(result.entries.map((e) => e.localId)).toEqual([1, 2, 3]);
    expect(result.entries[2].refs).toEqual([
      { nodeId: "to-b-again", localRefId: 2, refName: "B" },
    ]);
    expect(fetch.mock.calls.map((call) => call[0]).sort()).toEqual([1, 2, 3]);
  });

  it("环 A→B→A：cycle=true", async () => {
    const fetch = fetchOf([
      row(1, "A", graphJson([subflow("call-b", 2)])),
      row(2, "B", graphJson([subflow("call-a", 1)])),
    ]);
    const result = await resolveGraphClosure(1, fetch);
    expect(result.cycle).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it("自引用 A→A 同样算环", async () => {
    const fetch = fetchOf([row(1, "A", graphJson([subflow("me", 1)]))]);
    expect((await resolveGraphClosure(1, fetch)).cycle).toBe(true);
  });

  it("发现环后不中断：环外的成员与缺失照常收齐（编排口按 cycle 优先阻断）", async () => {
    const fetch = fetchOf([
      row(
        1,
        "A",
        graphJson([
          subflow("call-b", 2),
          subflow("to-c", 3),
          subflow("x", 9, "子图X"),
        ]),
      ),
      row(2, "B", graphJson([subflow("call-a", 1)])),
      row(3, "C", graphJson([llm("c")])),
    ]);
    const result = await resolveGraphClosure(1, fetch);
    expect(result.cycle).toBe(true);
    expect(result.entries.map((e) => e.localId)).toEqual([1, 2, 3]);
    expect(result.missing).toEqual(["子图X"]);
  });

  it("被引图本地已删：missing 带名、同一缺失 id 只记一次、其余分支照常走完", async () => {
    const fetch = fetchOf([
      row(1, "A", GRAPH_WITH_MISSING),
      row(3, "C", graphJson([llm("c")])),
    ]);
    const result = await resolveGraphClosure(1, fetch);
    expect(result.missing).toEqual(["子图X"]);
    expect(result.cycle).toBe(false);
    expect(result.entries.map((e) => e.localId)).toEqual([1, 3]);
    // 缺失目标的引用边仍留在 A 上，名字无从得知 → 空串（报错由 missing 负责）
    expect(result.entries[0].refs).toEqual([
      { nodeId: "x1", localRefId: 9, refName: "" },
      { nodeId: "x2", localRefId: 9, refName: "" },
      { nodeId: "to-c", localRefId: 3, refName: "C" },
    ]);
  });

  it("经缺失图的菱形（A→X、A→C、C→X）：X 只记一次；两个不同的缺失图各记一条", async () => {
    const fetch = fetchOf([
      row(
        1,
        "A",
        graphJson([
          subflow("x", 9, "子图X"),
          subflow("to-c", 3),
          subflow("y", 8, "子图Y"),
        ]),
      ),
      row(3, "C", graphJson([subflow("x-again", 9, "子图X")])),
    ]);
    const result = await resolveGraphClosure(1, fetch);
    expect(result.missing).toEqual(["子图X", "子图Y"]);
    expect(result.entries.map((e) => e.localId)).toEqual([1, 3]);
  });

  it("根图自己不在本地：没有闭包成员，missing 用 #id 指认", async () => {
    expect(await resolveGraphClosure(1, fetchOf([]))).toEqual({
      entries: [],
      missing: ["#1"],
      cycle: false,
    });
  });

  it("subflow 与 iterate 两种节点都算引用边，按节点顺序", async () => {
    const fetch = fetchOf([
      row(1, "A", graphJson([subflow("s", 2), iterate("i", 3)])),
      row(2, "B", graphJson([llm("b")])),
      row(3, "C", graphJson([llm("c")])),
    ]);
    const result = await resolveGraphClosure(1, fetch);
    expect(result.entries[0].refs).toEqual([
      { nodeId: "s", localRefId: 2, refName: "B" },
      { nodeId: "i", localRefId: 3, refName: "C" },
    ]);
  });

  it("graphJson 不是合法 JSON → 抛 GRAPH_LIB_CLOSURE_INVALID_GRAPH，消息带图 id", async () => {
    const fetch = fetchOf([
      row(1, "A", graphJson([subflow("call-b", 2)])),
      row(2, "B", "{not json"),
    ]);
    await expect(resolveGraphClosure(1, fetch)).rejects.toThrow(
      /GRAPH_LIB_CLOSURE_INVALID_GRAPH/,
    );
    await expect(resolveGraphClosure(1, fetch)).rejects.toThrow(/graph 2/);
  });

  it("graphJson 过不了 validateGraph（落库图恒合法）→ 同码抛", async () => {
    const broken = JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [subflow("bad", 0)],
      edges: [],
    });
    const fetch = fetchOf([
      row(1, "A", graphJson([subflow("call-b", 2)])),
      row(2, "B", broken),
    ]);
    await expect(resolveGraphClosure(1, fetch)).rejects.toThrow(
      /GRAPH_LIB_CLOSURE_INVALID_GRAPH.*graph 2/,
    );
  });

  it("取数自己抛错：原样上抛", async () => {
    const fetch = vi.fn(async () => {
      throw new Error("db down");
    });
    await expect(resolveGraphClosure(1, fetch)).rejects.toThrow("db down");
  });
});

// ─── rewriteGraphRefs ───

const ORIGINAL = () =>
  graphJson(
    [subflow("n1", 11), subflow("n2", 22), llm("n3")],
    [
      { from: "n1", to: "n2" },
      { from: "n2", to: "n3" },
      { from: "n3", to: "END" },
    ],
    {
      inputSchema: { q: { type: "string", required: true } },
      endPosition: { x: 9, y: 9 },
    },
  );

const REFS = [
  { nodeId: "n1", refCentralId: "cx", refName: "X" },
  { nodeId: "n2", refCentralId: "cy", refName: "Y" },
];

/** 中心 id → 本地 id 的映射替身；不在映射里的回 null */
const resolveOf = (map: Record<string, number>) =>
  vi.fn((centralId: string) => map[centralId] ?? null);

const idPairsOf = (json: string) => nodesOf(json).map((n) => [n.id, n.graphId]);

describe("rewriteGraphRefs", () => {
  it("两条引用边各指对目标：n1.graphId=101、n2.graphId=202，其余逐值不变，重写后仍是合法图", () => {
    const out = rewriteGraphRefs(
      ORIGINAL(),
      REFS,
      resolveOf({ cx: 101, cy: 202 }),
    );
    expect(out.unresolved).toEqual([]);
    expect(validateGraph(JSON.parse(out.graphJson)).ok).toBe(true);
    expect(idPairsOf(out.graphJson)).toEqual([
      ["n1", 101],
      ["n2", 202],
      ["n3", undefined],
    ]);
    // 把两处 graphId 还原后与原图逐值相同（输入 / 连线 / 布局元数据都在）
    const after = JSON.parse(out.graphJson);
    after.nodes[0].graphId = 11;
    after.nodes[1].graphId = 22;
    expect(after).toEqual(JSON.parse(ORIGINAL()));
  });

  it("resolve 收到的是边上的 refCentralId（字符串）", () => {
    const resolve = resolveOf({ cx: 101, cy: 202 });
    rewriteGraphRefs(ORIGINAL(), REFS, resolve);
    expect(resolve.mock.calls).toEqual([["cx"], ["cy"]]);
  });

  it("目标不在本地（resolve 回 null）→ unresolved 用引用名指认，其余边照常重写", () => {
    const out = rewriteGraphRefs(ORIGINAL(), REFS, resolveOf({ cx: 101 }));
    expect(out.unresolved).toEqual(["Y"]);
    expect(idPairsOf(out.graphJson)).toEqual([
      ["n1", 101],
      ["n2", 22],
      ["n3", undefined],
    ]);
  });

  it("边上没带引用名 → 用中心 id 指认", () => {
    const out = rewriteGraphRefs(
      ORIGINAL(),
      [{ nodeId: "n1", refCentralId: "cx" }],
      resolveOf({}),
    );
    expect(out.unresolved).toEqual(["cx"]);
  });

  it("坏边：nodeId 不在图里 → unresolved 带引用名与节点 id，图不动", () => {
    const out = rewriteGraphRefs(
      ORIGINAL(),
      [{ nodeId: "ghost", refCentralId: "cx", refName: "X" }],
      resolveOf({ cx: 101 }),
    );
    expect(out.unresolved).toEqual(["X (ghost)"]);
    expect(JSON.parse(out.graphJson)).toEqual(JSON.parse(ORIGINAL()));
  });

  it("坏边：nodeId 指向的不是 subflow / iterate 节点 → unresolved，那个节点不动", () => {
    const out = rewriteGraphRefs(
      ORIGINAL(),
      [{ nodeId: "n3", refCentralId: "cx", refName: "X" }],
      resolveOf({ cx: 101 }),
    );
    expect(out.unresolved).toEqual(["X (n3)"]);
    expect(JSON.parse(out.graphJson)).toEqual(JSON.parse(ORIGINAL()));
  });

  it("iterate 节点同样重写", () => {
    const out = rewriteGraphRefs(
      graphJson([iterate("loop", 33)]),
      [{ nodeId: "loop", refCentralId: "cz", refName: "Z" }],
      resolveOf({ cz: 303 }),
    );
    expect(out.unresolved).toEqual([]);
    expect(idPairsOf(out.graphJson)).toEqual([["loop", 303]]);
  });

  it("没有引用边的 subflow 节点原样留着、不报（编排口保证每个引用节点都有边）", () => {
    const out = rewriteGraphRefs(ORIGINAL(), [REFS[0]], resolveOf({ cx: 101 }));
    expect(out.unresolved).toEqual([]);
    expect(idPairsOf(out.graphJson)).toEqual([
      ["n1", 101],
      ["n2", 22],
      ["n3", undefined],
    ]);
  });

  it("引用边清单为空：序列化等价、零 unresolved", () => {
    const out = rewriteGraphRefs(ORIGINAL(), [], resolveOf({}));
    expect(out.unresolved).toEqual([]);
    expect(JSON.parse(out.graphJson)).toEqual(JSON.parse(ORIGINAL()));
  });

  it("graphJson 不是合法 JSON → 抛 GRAPH_LIB_REWRITE_INVALID_GRAPH", () => {
    expect(() => rewriteGraphRefs("{not json", REFS, resolveOf({}))).toThrow(
      /GRAPH_LIB_REWRITE_INVALID_GRAPH/,
    );
  });
});

// ─── scanEmbeddedSecrets ───

const secretPathsOf = (json: string) =>
  scanEmbeddedSecrets(json).map((hit) => hit.fieldPath);

/** 四类节点各带密钥的混合图（节点名用中文，核 nodeName 透传） */
const MIXED_SECRETS = graphJson([
  http("call-api", {
    name: "调用接口",
    auth: { type: "basic", user: "u", password: "pw" },
    headers: [{ key: "X-API-Key", value: "k" }],
  }),
  email("send-mail", { name: "发邮件", password: "mail-pw" }),
  notify("notify", {
    name: "通知",
    webhookUrl: "https://hook.example.test/x",
  }),
  database("query-db", {
    name: "查库",
    host: "10.0.0.1",
    username: "u",
    password: "db-pw",
  }),
]);

describe("scanEmbeddedSecrets", () => {
  it("清单常量：头名正则逐字、（kind, path）不重复、每条都带非空标签", () => {
    expect(SENSITIVE_HEADER_KEY_PATTERN.source).toBe(
      "authorization|api[-_]?key|token|secret|cookie|password|passwd",
    );
    expect(SENSITIVE_HEADER_KEY_PATTERN.flags).toContain("i");
    const keys = SECRET_FIELD_PATHS.map(
      (rule) => `${rule.nodeKind}:${rule.path}`,
    );
    expect(new Set(keys).size).toBe(SECRET_FIELD_PATHS.length);
    for (const rule of SECRET_FIELD_PATHS) {
      expect(rule.label.length).toBeGreaterThan(0);
    }
  });

  it("清单每条规则都接到了取值：字段非空即命中，fieldPath 与清单 path 一致", () => {
    for (const rule of SECRET_FIELD_PATHS) {
      const hits = scanEmbeddedSecrets(graphJson([nodeHitting(rule)]));
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ nodeName: "n", nodeKind: rule.nodeKind });
      if (rule.path === "headers[].value") {
        expect(hits[0].fieldPath).toMatch(/^headers\[\d+\]\.value$/);
      } else {
        expect(hits[0].fieldPath).toBe(rule.path);
      }
    }
  });

  it.each<[string, string, Raw]>([
    ["basic", "auth.password", { type: "basic", user: "u", password: "pw" }],
    ["bearer", "auth.token", { type: "bearer", token: "t" }],
    ["header", "auth.value", { type: "header", name: "X-Auth", value: "v" }],
    [
      "acs3",
      "auth.accessKeySecret",
      {
        type: "acs3",
        accessKeyId: "ak",
        accessKeySecret: "sk",
        headerPrefix: "x-acs-",
        algorithm: "ACS3-HMAC-SHA256",
      },
    ],
  ])("http auth %s：恰一条，fieldPath=%s", (_variant, fieldPath, auth) => {
    const hits = scanEmbeddedSecrets(
      graphJson([http("call", { name: "调用 XX", auth })]),
    );
    expect(hits).toEqual([
      { nodeName: "调用 XX", nodeKind: "http", fieldPath },
    ]);
  });

  it("headers[]：Authorization / X-API-Key 命中（路径带下标），Content-Type 不命中", () => {
    const json = graphJson([
      http("h", {
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Authorization", value: "Bearer abc" },
          { key: "X-API-Key", value: "k" },
        ],
      }),
    ]);
    expect(secretPathsOf(json)).toEqual([
      "headers[1].value",
      "headers[2].value",
    ]);
  });

  it.each([
    "Authorization",
    "X-API-Key",
    "api_key",
    "apikey",
    "X-Auth-Token",
    "Cookie",
    "X-Secret",
    "password",
    "passwd",
  ])("敏感头名 %s 命中", (key) => {
    const json = graphJson([http("h", { headers: [{ key, value: "v" }] })]);
    expect(secretPathsOf(json)).toEqual(["headers[0].value"]);
  });

  it.each(["Content-Type", "Accept", "X-Request-Id", "User-Agent"])(
    "普通头名 %s 不命中",
    (key) => {
      const json = graphJson([http("h", { headers: [{ key, value: "v" }] })]);
      expect(secretPathsOf(json)).toEqual([]);
    },
  );

  it("敏感头名的值为空串不命中；auth 为 none 的节点不因 auth 命中", () => {
    const json = graphJson([
      http("h1", { headers: [{ key: "Authorization", value: "" }] }),
      http("h2"),
    ]);
    expect(secretPathsOf(json)).toEqual([]);
  });

  it("email.password / notify.webhookUrl / database 直配 host·username·password 命中", () => {
    const json = graphJson([
      email("mail", { password: "mail-pw" }),
      notify("hook", { webhookUrl: "https://hook.example.test/x" }),
      database("db", { host: "10.0.0.1", username: "u", password: "db-pw" }),
    ]);
    expect(secretPathsOf(json)).toEqual([
      "password",
      "webhookUrl",
      "host",
      "username",
      "password",
    ]);
  });

  it("database 走 dataSourceId 路径（连接参数在元库）→ 不算直配、零命中", () => {
    expect(
      secretPathsOf(graphJson([database("db", { dataSourceId: 5 })])),
    ).toEqual([]);
    // 引用优先、两者并存（schema 注释）：挂了 dataSourceId 之后残留的直配字段
    // 也不扫——裁定「只有 dataSourceId 缺席才算直配」
    const leftover = database("db", {
      dataSourceId: 5,
      host: "h",
      username: "u",
      password: "p",
    });
    expect(secretPathsOf(graphJson([leftover]))).toEqual([]);
  });

  it("空串不算：四种鉴权的值 / 敏感头的值 / email 密码 / webhook 地址 / 直配三字段全空 → 零命中", () => {
    const json = graphJson([
      http("h1", { auth: { type: "basic", user: "u", password: "" } }),
      http("h2", { auth: { type: "bearer", token: "" } }),
      http("h3", { auth: { type: "header", name: "X-Auth", value: "" } }),
      http("h4", { headers: [{ key: "Authorization", value: "" }] }),
      email("mail"),
      notify("hook"),
      database("db"),
    ]);
    expect(scanEmbeddedSecrets(json)).toEqual([]);
  });

  it("llm 节点任何字段都不算密钥", () => {
    const json = graphJson([
      llm("ask", { systemPrompt: "s", temperature: 0.2, maxTokens: 4096 }),
    ]);
    expect(scanEmbeddedSecrets(json)).toEqual([]);
  });

  it("未知 kind（或没有 kind）的节点即便带着密码样字段也不误报", () => {
    const looksSecret = {
      name: "mystery",
      auth: { type: "basic", user: "u", password: "pw" },
      password: "pw",
      host: "h",
      username: "u",
      webhookUrl: "https://hook.example.test/x",
      headers: [{ key: "Authorization", value: "Bearer x" }],
    };
    const json = rawGraph([
      { id: "m1", kind: "mystery", ...looksSecret },
      { id: "m2", ...looksSecret },
    ]);
    expect(scanEmbeddedSecrets(json)).toEqual([]);
  });

  it("auth 换过类型后残留的旧凭据字段非空，照样命中（存进 JSON 的就会被发布出去）", () => {
    const json = graphJson([
      http("h", { auth: { type: "bearer", token: "t", password: "leftover" } }),
    ]);
    expect(secretPathsOf(json)).toEqual(["auth.password", "auth.token"]);
  });

  it("每条命中带节点名与 kind；同一节点多条按清单次序（auth 在 headers 前）", () => {
    expect(scanEmbeddedSecrets(MIXED_SECRETS)).toEqual([
      { nodeName: "调用接口", nodeKind: "http", fieldPath: "auth.password" },
      { nodeName: "调用接口", nodeKind: "http", fieldPath: "headers[0].value" },
      { nodeName: "发邮件", nodeKind: "email", fieldPath: "password" },
      { nodeName: "通知", nodeKind: "notify", fieldPath: "webhookUrl" },
      { nodeName: "查库", nodeKind: "database", fieldPath: "host" },
      { nodeName: "查库", nodeKind: "database", fieldPath: "username" },
      { nodeName: "查库", nodeKind: "database", fieldPath: "password" },
    ]);
  });

  it("节点数组里混进非对象项：跳过不炸", () => {
    const json = JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [null, "x", email("mail", { password: "pw" })],
      edges: [],
    });
    expect(secretPathsOf(json)).toEqual(["password"]);
  });

  it("不是合法 JSON / 顶层不是带 nodes 数组的对象 → 抛 GRAPH_LIB_SCAN_INVALID_GRAPH（扫描不了就不放行）", () => {
    expect(() => scanEmbeddedSecrets("{not json")).toThrow(
      /GRAPH_LIB_SCAN_INVALID_GRAPH/,
    );
    expect(() => scanEmbeddedSecrets("{}")).toThrow(
      /GRAPH_LIB_SCAN_INVALID_GRAPH/,
    );
    expect(() => scanEmbeddedSecrets("null")).toThrow(
      /GRAPH_LIB_SCAN_INVALID_GRAPH/,
    );
  });
});

/** 各 kind 的裸节点（没有 kind 的清单规则进来时这里会炸——提示补夹具） */
const BARE_NODES: Record<string, (id: string) => Raw> = {
  http,
  email,
  notify,
  database,
};

/** 让清单里的某条规则命中：同 kind 的裸节点上把 path 指到的字段填上非空值
 *  （数组条目规则 headers[].value → 一条 Authorization 头） */
function nodeHitting(rule: SecretFieldRule): Raw {
  const base = BARE_NODES[rule.nodeKind]("n");
  if (rule.path === "headers[].value") {
    return { ...base, headers: [{ key: "Authorization", value: "v" }] };
  }
  return setPath(base, rule.path, "v");
}

// ─── scanRebindNeeded ───

const lookupOf = (over: Partial<RebindLookup> = {}): RebindLookup => ({
  hasModel: () => false,
  hasProvider: () => false,
  hasDataSource: () => false,
  ...over,
});

const hitOf = (
  nodeName: string,
  nodeKind: string,
  kind: RebindHit["kind"],
  refId: number | null,
  hit: boolean,
): RebindHit => ({ nodeName, nodeKind, kind, refId, hit });

describe("scanRebindNeeded", () => {
  it("llm.modelId：本地有同号 → hit=true；本地没有 → hit=false", () => {
    const json = graphJson([llm("ask", { modelId: 7 })]);
    const expected = hitOf("ask", "llm", "model", 7, true);
    expect(
      scanRebindNeeded(json, lookupOf({ hasModel: (id) => id === 7 })),
    ).toEqual([expected]);
    expect(scanRebindNeeded(json, lookupOf())).toEqual([
      { ...expected, hit: false },
    ]);
  });

  it.each<[string, Raw[], RebindHit[]]>([
    ["intent", [intent("n")], [hitOf("n", "intent", "model", 7, true)]],
    [
      "vectorize",
      [vectorize("n")],
      [hitOf("n", "vectorize", "model", 7, true)],
    ],
    [
      "vectorSearch",
      [vectorSearch("n")],
      [hitOf("n", "vectorSearch", "model", 7, true)],
    ],
    [
      "hybridSearch",
      [hybridSearch("n")],
      [hitOf("n", "hybridSearch", "model", 7, true)],
    ],
    [
      "rerank",
      [hybridSearch("src"), rerank("n")],
      [
        hitOf("src", "hybridSearch", "model", 7, true),
        hitOf("n", "rerank", "model", 7, true),
      ],
    ],
  ])("%s 节点的 modelId 进重绑清单", (_kind, nodes, expected) => {
    expect(
      scanRebindNeeded(graphJson(nodes), lookupOf({ hasModel: () => true })),
    ).toEqual(expected);
  });

  it("hybridSearch 关键词模式（没有 modelId）→ 不进清单", () => {
    const json = graphJson([
      hybridSearch("kw", { mode: "keyword", modelId: undefined }),
    ]);
    expect(scanRebindNeeded(json, lookupOf({ hasModel: () => true }))).toEqual(
      [],
    );
  });

  it("imageGen 带 modelId + providerId → 两条（模型在前、服务商在后），各查各的表", () => {
    const json = graphJson([imageGen("img", { modelId: 7, providerId: 3 })]);
    const hasModel = vi.fn(() => true);
    const hasProvider = vi.fn(() => false);
    const hasDataSource = vi.fn(() => true);
    expect(
      scanRebindNeeded(json, { hasModel, hasProvider, hasDataSource }),
    ).toEqual([
      hitOf("img", "imageGen", "model", 7, true),
      hitOf("img", "imageGen", "provider", 3, false),
    ]);
    expect(hasModel.mock.calls).toEqual([[7]]);
    expect(hasProvider.mock.calls).toEqual([[3]]);
    expect(hasDataSource).not.toHaveBeenCalled();
  });

  it("database 挂 dataSourceId → dataSource 一条（本地命中与否）；直配连接（没有 dataSourceId）→ 不进清单", () => {
    const json = graphJson([database("db", { dataSourceId: 5 })]);
    expect(
      scanRebindNeeded(json, lookupOf({ hasDataSource: (id) => id === 5 })),
    ).toEqual([hitOf("db", "database", "dataSource", 5, true)]);
    expect(scanRebindNeeded(json, lookupOf())).toEqual([
      hitOf("db", "database", "dataSource", 5, false),
    ]);
    expect(scanRebindNeeded(graphJson([database("db")]), lookupOf())).toEqual(
      [],
    );
  });

  it.each<[string, string]>([
    ["Windows 盘符（反斜杠）", "C:\\data\\a.bin"],
    ["Windows 盘符（正斜杠）", "D:/x/y.bin"],
    ["UNC", "\\\\server\\share\\f.bin"],
    ["POSIX", "/tmp/a.bin"],
    ["绝对路径模板", "/data/{{input.name}}.bin"],
  ])(
    "http binary 请求体是本机绝对路径：%s → localPath 一条（refId=null、hit=false）",
    (_label, body) => {
      const json = graphJson([http("upload", { bodyType: "binary", body })]);
      expect(
        scanRebindNeeded(json, lookupOf({ hasModel: () => true })),
      ).toEqual([hitOf("upload", "http", "localPath", null, false)]);
    },
  );

  it.each<[string, string]>([
    ["工作空间相对路径", "attachments/a.bin"],
    ["点开头的相对路径", "./a.bin"],
    ["上级目录", "../x/a.bin"],
    ["纯模板", "{{input.path}}"],
    ["模板开头的路径", "{{input.dir}}/a.bin"],
    ["空串", ""],
  ])("http binary 请求体不是本机绝对路径：%s → 不进清单", (_label, body) => {
    const json = graphJson([http("upload", { bodyType: "binary", body })]);
    expect(scanRebindNeeded(json, lookupOf())).toEqual([]);
  });

  it("非二进制请求体不当作路径；没填 body 的 binary 也不算", () => {
    const json = graphJson([
      http("j", { bodyType: "json", body: "/etc/passwd" }),
      http("b", { bodyType: "binary" }),
    ]);
    expect(scanRebindNeeded(json, lookupOf())).toEqual([]);
  });

  it("未知 kind 的节点即便带 modelId / providerId / dataSourceId 也不进清单", () => {
    const json = rawGraph([
      {
        id: "m",
        name: "mystery",
        kind: "mystery",
        modelId: 7,
        providerId: 3,
        dataSourceId: 5,
      },
    ]);
    expect(scanRebindNeeded(json, lookupOf({ hasModel: () => true }))).toEqual(
      [],
    );
  });

  it("清单按节点顺序排列，一个节点可以有多条", () => {
    const json = graphJson([
      llm("first", { modelId: 1 }),
      imageGen("second", { modelId: 2, providerId: 3 }),
      database("third", { dataSourceId: 4 }),
    ]);
    expect(
      scanRebindNeeded(json, lookupOf({ hasProvider: () => true })),
    ).toEqual([
      hitOf("first", "llm", "model", 1, false),
      hitOf("second", "imageGen", "model", 2, false),
      hitOf("second", "imageGen", "provider", 3, true),
      hitOf("third", "database", "dataSource", 4, false),
    ]);
  });

  it("不是合法 JSON → 抛 GRAPH_LIB_SCAN_INVALID_GRAPH", () => {
    expect(() => scanRebindNeeded("{not json", lookupOf())).toThrow(
      /GRAPH_LIB_SCAN_INVALID_GRAPH/,
    );
  });
});
