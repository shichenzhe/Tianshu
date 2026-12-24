// 并行路由（2026-12-24 并行汇合与出错隔离设计，批次 1）：路由按节点记——
// 用例 1–3（用例 4 在 executor-interrupt.test.ts）。不起真模型：llm 走
// createChatModel 端口。后面两个任务的用例（失败转降级、失败收尾）也进
// 本文件，用到的东西到时再加——共享包的 ESLint 把没用到的变量当错误。
import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { GraphRunState } from "../graph-compiler";
import { graphNodeSchema } from "../graph-schema";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  runGraphToResult,
  testSingleNode,
  type GraphExecutorPorts,
  type GraphRow,
  type TraceEntry,
} from "./index";
import { singleNodeOutcome } from "./node-degrade";
import { defaultDeps, type GraphExecutorDeps } from "./node-support";

const fakeModel = {
  invoke: vi.fn(async () => ({ content: "你好，世界" })),
};

const failingModel = {
  invoke: vi.fn(async () => {
    throw new Error("boom");
  }),
};

interface FinishRecord {
  runId: number;
  status: string;
  graphTrace: string;
  error: string | null;
}

function makeParallelPorts(
  model: object = fakeModel,
  libraryRows: () => Promise<never[]> = async () => [],
) {
  const createdRuns: Array<Record<string, unknown>> = [];
  const finishedRuns: FinishRecord[] = [];
  // 改动 ①：nodeRecords 数组换成按键存放的表
  const rows = new Map<string, Record<string, unknown>>();
  /** (runId:nodeId) → 已落最大轮次（模拟真实库行计数：upsert 落行后
   * findNodeRounds 读数递增——环图重入逐轮 +1 的数据面直证） */
  const nodeRounds = new Map<string, number>();
  const pushes: Array<{
    runId: number;
    graphId: number;
    nodeId: string;
    status: string;
  }> = [];
  /** 推送面的先后次序：节点状态与运行收尾各记一笔（收尾在慢支路之后这类
   *  断言不再靠 sleep 猜时序） */
  const timeline: string[] = [];
  const finishEvents: Array<{
    runId: number;
    graphId: number;
    status: string;
    finalOutput?: string;
    error?: { code: string; formatted: string };
  }> = [];
  const ports: GraphExecutorPorts = {
    // 数据面：内存 run 库
    createRunRow: async (data) => {
      createdRuns.push({ ...data });
      return 9;
    },
    finishRunRow: async (p) => {
      finishedRuns.push({
        runId: p.runId,
        status: p.status,
        graphTrace: p.graphTrace,
        error: p.error,
      });
    },
    findNodeRounds: async (runId, nodeId) =>
      nodeRounds.get(`${runId}:${nodeId}`) ?? 0,
    upsertNodeRecord: async (data) => {
      // 改动 ②：按 (runId, nodeId, round) 存——与真库的唯一键同款。makePorts
      // 是追加，失败行被原地改写成成功行时量不出「恰有一行」
      rows.set(`${data.runId}:${data.nodeId}:${data.round}`, { ...data });
      const key = `${data.runId}:${data.nodeId}`;
      nodeRounds.set(key, Math.max(nodeRounds.get(key) ?? 0, data.round));
      return { id: rows.size };
    },
    findGraphRow: async () => null,
    loadModelRow: async () => ({
      id: 1,
      providerId: 2,
      modelId: "test-model",
      type: "llm",
    }),
    loadProviderRow: async () => ({
      type: "openai-compatible",
      baseUrl: "http://localhost:9",
      apiKey: "k",
      extraHeaders: null,
    }),
    listLibraryFileRows: async () => libraryRows(), // 改动 ③：慢支路的受控闸
    markTaskModelMissing: async () => {},
    // 推送面：no-op 记录
    pushNodeStatus: (payload) => {
      pushes.push(payload);
      timeline.push(`node:${payload.nodeId}:${payload.status}`);
    },
    notify: () => "shown",
    emitAutomationChanged: () => {},
    publishRunFinished: (payload) => {
      finishEvents.push(payload);
      timeline.push(`run:${payload.status}`);
    },
    // 路径面
    skillsDir: () => "/tmp/tianshu-core-parallel/skills",
    libraryDir: () => "/tmp/tianshu-core-parallel/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-parallel/workflow-assets",
    // 引擎面：fake 模型（deps seam 同款形态）
    createChatModel: () => model as unknown as BaseChatModel,
    toLangChainTools: () => [],
    openProviderSecrets: async (row) => ({
      apiKey: row.apiKey ?? undefined,
      extraHeaders: row.extraHeaders ?? undefined,
    }),
    signAcs3: () => ({ headers: {}, authorization: "" }),
    // 安全面
    commandGate: () => "allow",
    fileGate: () => "allow",
    normalizeWorkspacePath: (directoryPath) => directoryPath,
    loadSkills: () => [],
    // automation 面
    collectTools: async () => [],
    resolveAutomationPermissions: (accessMode) => ({
      fullAccess: () => accessMode === "full",
      isToolAllowed: async () => accessMode === "full",
      requestApproval: async () => accessMode === "full",
    }),
    rememberedToolOf: () => async () => false,
    advanceTask: async () => {},
    // 编排服务面（本组用例不触达）
    extractDocumentText: async () => ({ ok: true, text: "" }),
    upsertChunks: async () => {},
    searchChunks: async () => [],
    searchFts: async () => [],
    runDatabaseQuery: async () => ({}),
    formatDbResult: () => "",
    // 杂项
    log: { warn: () => {}, error: () => {}, info: () => {} },
  };
  // 改动 ④：返回值带上 rows 的读取口
  return {
    ports,
    finishedRuns,
    finishEvents,
    pushes,
    timeline,
    rows: () => [...rows.values()],
  };
}

const baseParams = {
  task: null,
  inputs: {},
  triggerType: "manual" as const,
  attempt: 1,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
};

/** 最小图行：固定带 start 节点，其余节点与连线原样进 graphJson。
 *  inputSchema 是输入变量声明——条件节点按输入变量的值选分支的用例要用 */
function graphOf(
  id: number,
  nodes: object[],
  edges: object[],
  inputSchema: object = {},
): GraphRow {
  return {
    id,
    userId: 1,
    version: 1,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    graphJson: JSON.stringify({
      version: 1,
      inputSchema,
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        ...nodes,
      ],
      edges,
    }),
  };
}
const edge = (from: string, to: string) => ({ from, to });
const branchEdge = (from: string, value: string, to: string) => ({
  from,
  to,
  condition: { type: "branch", value },
});
/** 输出固定文本的节点：merge 节点的模板就是输出 */
const echo = (id: string, text: string) => ({
  id,
  name: id,
  kind: "merge",
  template: text,
});
/** 条件节点：一个分支 yes，条件是 {{nodes.<source>.output}} 等于 value */
const condition = (id: string, source: string, value: string) => ({
  id,
  name: id,
  kind: "condition",
  branches: [
    {
      name: "yes",
      conditions: [
        { source: `{{nodes.${source}.output}}`, operator: "eq", value },
      ],
    },
  ],
});
/** 两个分支的条件节点：{{nodes.<source>.output}} 等于第一个值走 yes、等于第二个值走 no */
const twoWay = (
  id: string,
  source: string,
  yesValue: string,
  noValue: string,
) => ({
  id,
  name: id,
  kind: "condition",
  branches: [
    {
      name: "yes",
      conditions: [
        {
          source: `{{nodes.${source}.output}}`,
          operator: "eq",
          value: yesValue,
        },
      ],
    },
    {
      name: "no",
      conditions: [
        {
          source: `{{nodes.${source}.output}}`,
          operator: "eq",
          value: noValue,
        },
      ],
    },
  ],
});
/** 配了「输出默认值继续」的 llm 分支节点 */
const degradedBranch = (id: string) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "判断",
  outputMode: "branch",
  branchOptions: ["yes"],
  onError: "defaultValue",
  errorOutput: "",
});
function traceOf(finishedRuns: { graphTrace: string }[]): TraceEntry[] {
  return JSON.parse(finishedRuns[0].graphTrace);
}
const entryOf = (trace: TraceEntry[], id: string) =>
  trace.find((e) => e.id === id);
const statusOf = (trace: TraceEntry[], id: string) =>
  entryOf(trace, id)?.status;
/** 串成一条线：start → 第一个 → … → 最后一个 → END */
function chain(id: number, ...nodes: Array<{ id: string }>): GraphRow {
  const ids = ["start", ...nodes.map((node) => node.id)];
  return graphOf(id, nodes, [
    ...ids.slice(0, -1).map((from, at) => edge(from, ids[at + 1])),
    edge(ids[ids.length - 1], "END"),
  ]);
}
/** http 节点：URL 是公网字面 IP（不过 DNS），fetch 由用例打桩 */
const http = (id: string, extra: object = {}) => ({
  id,
  name: id,
  kind: "http",
  url: "https://93.184.216.1/x",
  ...extra,
});
const failingFetch = () =>
  vi.fn(async () => {
    throw new Error("ECONNREFUSED");
  });
/** 按路径分流的 fetch：/bad 恒失败；/tick 每调一次返回递增的序号 */
const countingFetch = () => {
  let ticks = 0;
  return vi.fn(async (url: string) => {
    if (String(url).includes("/bad")) throw new Error("ECONNREFUSED");
    ticks += 1;
    return { ok: true, text: async () => String(ticks) } as Response;
  });
};
/** 第一次请求失败、之后成功的 fetch：环图第一轮降级、第二轮正常 */
const flakyFetch = () =>
  vi
    .fn()
    .mockRejectedValueOnce(new Error("ECONNREFUSED"))
    .mockResolvedValue({
      ok: true,
      text: async () => "ok",
    } as Response);
/** 慢节点：卡在资料库检索的端口上，由用例放行 */
const slowNode = (id: string) => ({
  id,
  name: id,
  kind: "librarySearch",
  keywords: "天枢",
  maxResults: 5,
});
/** 等某个节点推出指定状态（状态推送是异步到达的） */
function pushedWith(
  pushes: Array<{ nodeId: string; status: string }>,
  nodeId: string,
  status: string,
) {
  return vi.waitFor(() =>
    expect(pushes.some((p) => p.nodeId === nodeId && p.status === status)).toBe(
      true,
    ),
  );
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** 受控闸：慢支路什么时候放行、放行成成功还是失败，由用例说了算 */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = rej;
  });
  return { promise, resolve, reject };
}
/** 一分二：fast 是请求失败的 http 节点，slow 卡在受控闸上 */
const forkGraph = (id: number) =>
  graphOf(
    id,
    [echo("a", "A"), http("fast"), slowNode("slow")],
    [
      edge("start", "a"),
      edge("a", "fast"),
      edge("a", "slow"),
      edge("fast", "END"),
      edge("slow", "END"),
    ],
  );
/** 一分二的慢支路配上默认值：它失败时转降级，以 errorOutput 作为输出 */
const forkGraphWithSlowDefault = (
  id: number,
  errorOutput: string,
): GraphRow => {
  const fork = forkGraph(id);
  const json = JSON.parse(fork.graphJson) as {
    nodes: Array<Record<string, unknown>>;
  };
  return {
    ...fork,
    graphJson: JSON.stringify({
      ...json,
      nodes: json.nodes.map((node) =>
        node.id === "slow"
          ? { ...node, onError: "defaultValue", errorOutput }
          : node,
      ),
    }),
  };
};
/** 让资料库检索的端口挂在闸上 */
const behindGate = (gate: ReturnType<typeof deferred>) => () =>
  gate.promise.then(() => []);
/** 勾了「等所有上游分支完成」的汇总节点 */
const join = (id: string, template: string) => ({
  ...echo(id, template),
  waitForAll: true,
});
/** 按输入变量 choice 的值走同名分支的条件节点 */
const chooser = (id: string, ...names: string[]) => ({
  id,
  name: id,
  kind: "condition",
  branches: names.map((name) => ({
    name,
    conditions: [{ source: "{{input.choice}}", operator: "eq", value: name }],
  })),
});
type Fixture = ReturnType<typeof makeParallelPorts>;
/** 某个节点的节点行 / 状态推送序列 */
const rowsOf = (fixture: Fixture, id: string) =>
  fixture.rows().filter((row) => row.nodeId === id);
const pushesOf = (fixture: Fixture, id: string) =>
  fixture.pushes.filter((p) => p.nodeId === id).map((p) => p.status);
/** 三条无条件支路，长短不一（1 / 2 / 3 跳），都连到 j；tails 是挂在 j 后面
 *  的普通节点（不传 = j 直连 END） */
const fanIn = (id: number, sink: object, tails: Array<{ id: string }> = []) =>
  graphOf(
    id,
    [
      echo("p", "P"),
      echo("q1", "Q1"),
      echo("q2", "Q"),
      echo("r1", "R1"),
      echo("r2", "R2"),
      echo("r3", "R"),
      sink,
      ...tails,
    ],
    [
      edge("start", "p"),
      edge("start", "q1"),
      edge("q1", "q2"),
      edge("start", "r1"),
      edge("r1", "r2"),
      edge("r2", "r3"),
      edge("p", "j"),
      edge("q2", "j"),
      edge("r3", "j"),
      ...(tails.length === 0
        ? [edge("j", "END")]
        : tails.flatMap((tail) => [edge("j", tail.id), edge(tail.id, "END")])),
    ],
  );
/** 让运行「看起来」饿死了一次：把编译产物的 invoke 包一层，在返回的终态上把
 *  某个等齐节点的「在等」次数抬到 9。真实图里凑不出稳定复现的饿死——它是
 *  判定有漏洞时的兜底，闸门与唤醒各自的用例在前面 */
function starvedState(joinId: string): GraphExecutorDeps {
  return {
    ...defaultDeps,
    compileStateGraph: (json, handlers, opts) => {
      const compiled = defaultDeps.compileStateGraph(json, handlers, opts);
      const invoke = compiled.graph.invoke.bind(compiled.graph);
      return {
        ...compiled,
        graph: {
          invoke: async (...args: Parameters<typeof invoke>) => {
            const state = (await invoke(...args)) as GraphRunState;
            return { ...state, joinWait: { ...state.joinWait, [joinId]: 9 } };
          },
        } as unknown as typeof compiled.graph,
      };
    },
  };
}
/** a 支 2 跳到汇合点；c 支第 3 跳才决定走 b（再 1 跳到汇合点）还是 x */
const lateDecision = (
  id: number,
  sink: object,
  decider: object = chooser("c", "b", "x"),
) =>
  graphOf(
    id,
    [
      echo("a1", "A1"),
      echo("a2", "A"),
      echo("c1", "C1"),
      echo("c2", "C2"),
      decider,
      echo("b", "B"),
      echo("x", "X"),
      sink,
    ],
    [
      edge("start", "a1"),
      edge("a1", "a2"),
      edge("a2", "j"),
      edge("start", "c1"),
      edge("c1", "c2"),
      edge("c2", "c"),
      branchEdge("c", "b", "b"),
      branchEdge("c", "x", "x"),
      edge("b", "j"),
      edge("j", "END"),
      edge("x", "END"),
    ],
    { choice: "string" },
  );
/** 条件边直连汇合点：c 走 b 进 j，走 x 去别处 */
const directToJoin = (id: number, sink: object) =>
  graphOf(
    id,
    [
      echo("a1", "A1"),
      echo("a2", "A"),
      echo("c1", "C1"),
      echo("c2", "C2"),
      chooser("c", "b", "x"),
      echo("x", "X"),
      sink,
    ],
    [
      edge("start", "a1"),
      edge("a1", "a2"),
      edge("a2", "j"),
      edge("start", "c1"),
      edge("c1", "c2"),
      edge("c2", "c"),
      branchEdge("c", "b", "j"),
      branchEdge("c", "x", "x"),
      edge("j", "END"),
      edge("x", "END"),
    ],
    { choice: "string" },
  );
/** 两个决定者（都在第 2 跳决定）各有一条条件边直连汇合点，另一边去别处；
 *  汇合点后面挂一个普通节点 k（它空转时不该把 k 带起来） */
const bothDirect = (id: number, sink: object) =>
  graphOf(
    id,
    [
      echo("c1", "C1"),
      chooser("c", "x", "b"),
      echo("e1", "E1"),
      chooser("e", "x", "f"),
      echo("x", "X"),
      echo("z", "Z"),
      sink,
      echo("k", "K"),
    ],
    [
      edge("start", "c1"),
      edge("c1", "c"),
      branchEdge("c", "x", "x"),
      branchEdge("c", "b", "j"),
      edge("start", "e1"),
      edge("e1", "e"),
      branchEdge("e", "x", "z"),
      branchEdge("e", "f", "j"),
      edge("j", "k"),
      edge("k", "END"),
      edge("x", "END"),
      edge("z", "END"),
    ],
    { choice: "string" },
  );
/** a 支 1 跳到汇合点；c、e 两个条件节点都在第 2 跳决定（同一步），各有一条经普通节点到汇合点的边。e 的两个分支名由用例给 */
const twoDeciders = (
  id: number,
  sink: object,
  eLabels: [string, string] = ["x", "f"],
) =>
  graphOf(
    id,
    [
      echo("a", "A"),
      echo("c1", "C1"),
      chooser("c", "x", "b"),
      echo("b", "B"),
      echo("x", "X"),
      echo("e1", "E1"),
      chooser("e", ...eLabels),
      echo("f", "F"),
      echo("z", "Z"),
      sink,
    ],
    [
      edge("start", "a"),
      edge("a", "j"),
      edge("start", "c1"),
      edge("c1", "c"),
      branchEdge("c", "x", "x"),
      branchEdge("c", "b", "b"),
      edge("b", "j"),
      edge("start", "e1"),
      edge("e1", "e"),
      branchEdge("e", eLabels[0], "z"),
      branchEdge("e", eLabels[1], "f"),
      edge("f", "j"),
      edge("j", "END"),
      edge("x", "END"),
      edge("z", "END"),
    ],
    { choice: "string" },
  );
/** 菱形：条件节点的两条边各经一个普通节点到汇合点 */
const diamond = (id: number, sink: object) =>
  graphOf(
    id,
    [chooser("c", "b1", "b2"), echo("b1", "B1"), echo("b2", "B2"), sink],
    [
      edge("start", "c"),
      branchEdge("c", "b1", "b1"),
      branchEdge("c", "b2", "b2"),
      edge("b1", "j"),
      edge("b2", "j"),
      edge("j", "END"),
    ],
    { choice: "string" },
  );
/** 两级汇合：q 支 1 跳到 j；q2 支到上游汇合点 k；c 支第 2 跳决定 p1（进 k）还是 x */
const nested = (id: number, sink: object) =>
  graphOf(
    id,
    [
      echo("q", "Q"),
      echo("q2", "Q2"),
      echo("c1", "C1"),
      chooser("c", "x", "p1"),
      echo("p1", "P1"),
      echo("x", "X"),
      join("k", "K+{{nodes.q2.output}}"),
      sink,
    ],
    [
      edge("start", "q"),
      edge("q", "j"),
      edge("start", "q2"),
      edge("q2", "k"),
      edge("start", "c1"),
      edge("c1", "c"),
      branchEdge("c", "p1", "p1"),
      branchEdge("c", "x", "x"),
      edge("p1", "k"),
      edge("k", "j"),
      edge("j", "END"),
      edge("x", "END"),
    ],
    { choice: "string" },
  );
afterEach(() => {
  resetGraphExecutor();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("路由按节点记（设计 §5.2）", () => {
  it("用例 1：两条并行支路各带一个条件节点 → 各走各的分支，不再抛 InvalidUpdateError", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        11,
        [
          echo("a", "A"),
          condition("c1", "a", "A"),
          condition("c2", "a", "A"),
          echo("x1", "X1"),
          echo("x2", "X2"),
        ],
        [
          edge("start", "a"),
          edge("a", "c1"),
          edge("a", "c2"),
          branchEdge("c1", "yes", "x1"),
          branchEdge("c2", "yes", "x2"),
          edge("x1", "END"),
          edge("x2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(
      trace.filter((e) => e.status === "success").map((e) => e.id),
    ).toEqual(expect.arrayContaining(["a", "c1", "c2", "x1", "x2"]));
    expect(trace.some((e) => e.status === "skipped")).toBe(false);
  });

  it("用例 2：先执行的分支节点留下路由值，后面一个分支节点降级不写路由 → 落到结束，不被旧值误路由", async () => {
    const { ports, finishedRuns } = makeParallelPorts(failingModel);
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        12,
        [
          echo("a", "A"),
          condition("b1", "a", "A"),
          echo("d1", "D1"),
          echo("d2", "D2"),
          degradedBranch("b2"),
          echo("y1", "Y1"),
          echo("y2", "Y2"),
        ],
        [
          edge("start", "a"),
          edge("a", "b1"),
          edge("a", "d1"),
          edge("d1", "d2"),
          edge("d2", "b2"),
          branchEdge("b1", "yes", "y1"),
          branchEdge("b2", "yes", "y2"),
          edge("y1", "END"),
          edge("y2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(statusOf(trace, "y1")).toBe("success");
    expect(statusOf(trace, "y2")).toBe("skipped");
    expect(entryOf(trace, "b2")).toMatchObject({
      status: "success",
      fallback: { code: expect.any(String) },
    });
  });

  it("用例 3：条件节点没命中又没配兜底 → 落到结束", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        13,
        [echo("a", "A"), condition("c", "a", "Z"), echo("y", "Y")],
        [
          edge("start", "a"),
          edge("a", "c"),
          branchEdge("c", "yes", "y"),
          edge("y", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    expect(statusOf(traceOf(finishedRuns), "y")).toBe("skipped");
  });
});

describe("失败转降级（设计 §6.2 / §6.3）", () => {
  it("用例 18：http 节点配默认值、请求失败 → 输出默认值继续，trace 带 fallback，推送 degraded，节点行恰有一行且是成功行", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, pushes, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        14,
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
        echo("sink", "拿到 {{nodes.req.output}}"),
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(entryOf(trace, "req")).toMatchObject({
      status: "success",
      outputPreview: "兜底",
      fallback: { code: "http_request_failed" },
    });
    expect(entryOf(trace, "sink")).toMatchObject({
      status: "success",
      outputPreview: "拿到 兜底",
    });
    expect(
      pushes.filter((p) => p.nodeId === "req").map((p) => p.status),
    ).toEqual(["running", "degraded"]);
    const reqRows = rows().filter((row) => row.nodeId === "req");
    expect(reqRows).toHaveLength(1);
    expect(reqRows[0]).toMatchObject({
      status: "success",
      output: "兜底",
      round: 1,
      errorJson: null,
      input: "GET https://93.184.216.1/x",
    });
    expect(JSON.parse(reqRows[0].fallbackJson as string)).toMatchObject({
      code: "http_request_failed",
    });
  });

  it("用例 22：单节点测试：http 节点配默认值、请求失败 → ok，带默认值与 fallback", async () => {
    vi.stubGlobal("fetch", failingFetch());
    installGraphExecutor(makeParallelPorts().ports);
    const result = await testSingleNode({
      node: graphNodeSchema.parse(
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
      ),
      inputs: {},
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(result).toEqual({
      ok: true,
      output: "兜底",
      fallback: {
        code: "http_request_failed",
        message: expect.stringContaining("请求失败"),
      },
    });
  });

  it("并行两个节点同一步都降级：各改各的行，trace 两条都是带 fallback 的 success", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, pushes, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        17,
        [
          echo("a", "A"),
          http("r1", { onError: "defaultValue", errorOutput: "一" }),
          http("r2", { onError: "defaultValue", errorOutput: "二" }),
        ],
        [
          edge("start", "a"),
          edge("a", "r1"),
          edge("a", "r2"),
          edge("r1", "END"),
          edge("r2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(trace.filter((e) => e.status === "failed")).toHaveLength(0);
    for (const id of ["r1", "r2"]) {
      expect(entryOf(trace, id)).toMatchObject({
        status: "success",
        fallback: { code: "http_request_failed" },
      });
      expect(
        pushes.filter((p) => p.nodeId === id).map((p) => p.status),
      ).toEqual(["running", "degraded"]);
      const own = rows().filter((row) => row.nodeId === id);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ status: "success", round: 1 });
    }
  });

  it("环里靠「不命中」收口：条件节点第二轮没命中又没配兜底 → 落到结束，不再沿上一轮的路由转到递归上限", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const { ports, finishedRuns, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        30,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          condition("check", "work", "兜底"),
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          branchEdge("check", "yes", "work"),
        ],
      ),
    });
    expect(status).toBe("success");
    expect(traceOf(finishedRuns).map((e) => [e.id, e.status])).toEqual([
      ["work", "success"],
      ["check", "success"],
      ["work", "success"],
      ["check", "success"],
    ]);
    expect(
      rows()
        .filter((row) => row.nodeId === "work")
        .map((row) => row.round),
    ).toEqual([1, 2]);
  });

  /** 这里钉的是 fallback 收口：每轮都写路由，不靠「不命中」落到结束
   *  （那条路由由上面一条用例钉） */
  it("环图：同一个节点第一轮降级、第二轮正常 → 第二轮不沿用第一轮的失败记录，两轮各一行", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const { ports, finishedRuns, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        18,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          { ...condition("check", "work", "兜底"), fallback: "done" },
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          branchEdge("check", "yes", "work"),
          branchEdge("check", "done", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const workEntries = traceOf(finishedRuns).filter((e) => e.id === "work");
    expect(workEntries.map((e) => e.status)).toEqual(["success", "success"]);
    expect(workEntries[0].fallback).toBeDefined();
    expect(workEntries[1].fallback).toBeUndefined();
    const workRows = rows().filter((row) => row.nodeId === "work");
    expect(workRows.map((row) => row.round)).toEqual([1, 2]);
    expect(workRows[0]).toMatchObject({
      status: "success",
      fallbackJson: expect.stringContaining("http_request_failed"),
    });
    expect(workRows[1]).toMatchObject({
      status: "success",
      fallbackJson: null,
    });
  });

  /** 环：bad → tick → check（tick 的输出是 "2" 才出口，否则经兜底回 bad）——
   *  bad 两轮都失败、都降级 */
  it("环图：同一个节点两轮都降级 → 两轮各一行、都是带 fallback 的成功行，trace 两条都带 fallback", async () => {
    vi.stubGlobal("fetch", countingFetch());
    const { ports, finishedRuns, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        55,
        [
          http("bad", {
            url: "https://93.184.216.1/bad",
            onError: "defaultValue",
            errorOutput: "兜底",
          }),
          http("tick", { url: "https://93.184.216.1/tick" }),
          { ...condition("check", "tick", "2"), fallback: "bad" },
        ],
        [
          edge("start", "bad"),
          edge("bad", "tick"),
          edge("tick", "check"),
          branchEdge("check", "yes", "END"),
          branchEdge("check", "bad", "bad"),
        ],
      ),
    });
    expect(status).toBe("success");
    const badEntries = traceOf(finishedRuns).filter((e) => e.id === "bad");
    expect(badEntries.map((e) => e.status)).toEqual(["success", "success"]);
    expect(badEntries.map((e) => e.fallback?.code)).toEqual([
      "http_request_failed",
      "http_request_failed",
    ]);
    const badRows = rows().filter((row) => row.nodeId === "bad");
    expect(badRows.map((row) => row.round)).toEqual([1, 2]);
    expect(badRows.map((row) => [row.status, row.errorJson])).toEqual([
      ["success", null],
      ["success", null],
    ]);
    expect(
      badRows.every((row) =>
        String(row.fallbackJson).includes("http_request_failed"),
      ),
    ).toBe(true);
  });

  it("配了默认值但默认值留空 → 输出空串照常继续", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        19,
        http("req", { onError: "defaultValue" }),
        echo("sink", "拿到[{{nodes.req.output}}]"),
      ),
    });
    expect(status).toBe("success");
    expect(entryOf(traceOf(finishedRuns), "sink")?.outputPreview).toBe(
      "拿到[]",
    );
  });

  it("配置类错误同样降级：模板变量未定义 → 输出默认值，fallback 是 template_ref_missing", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        25,
        http("req", {
          url: "https://93.184.216.1/{{nodes.nope.output}}",
          onError: "defaultValue",
          errorOutput: "兜底",
        }),
      ),
    });
    expect(status).toBe("success");
    expect(entryOf(traceOf(finishedRuns), "req")?.fallback?.code).toBe(
      "template_ref_missing",
    );
  });

  it("用例 19：缺省 abort → 运行失败，后续节点不执行", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, pushes } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(15, http("req"), echo("sink", "S")),
    });
    expect(status).toBe("failed");
    const trace = traceOf(finishedRuns);
    expect(entryOf(trace, "req")).toMatchObject({
      status: "failed",
      error: { code: "http_request_failed" },
    });
    expect(statusOf(trace, "sink")).toBe("skipped");
    expect(
      pushes.filter((p) => p.nodeId === "req").map((p) => p.status),
    ).toEqual(["running", "failed"]);
  });

  it("用例 20：运行被中止时不降级", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, finishEvents } = makeParallelPorts();
    installGraphExecutor(ports);
    const controller = new AbortController();
    controller.abort(new Error("USER_CANCELLED"));
    const status = await executeGraphRun({
      ...baseParams,
      abort: controller.signal,
      graph: chain(
        16,
        http("req", { onError: "defaultValue", errorOutput: "不应出现" }),
      ),
    });
    expect(status).toBe("failed");
    expect(finishEvents[0].error?.code).toBe("user_aborted");
    const req = entryOf(traceOf(finishedRuns), "req");
    expect(req).toMatchObject({ status: "failed" });
    expect(req?.fallback).toBeUndefined();
  });

  /** 用例 18 的反面：失败行写成了，改写成成功行的那一次落库抛错。改写
   *  要先于摘条——摘了条再抛，这个节点会被补成「跳过」、画布停在 running */
  it("用例 18 的反面：失败行写成功、改写时落库抛错 → 按节点失败收尾：推 failed、trace 留 failed、行仍是失败行、运行错误带节点归属", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, finishEvents, pushes, rows } =
      makeParallelPorts();
    // 只让「把 req 的失败行改写成成功行」那一次落库抛错
    const upsert = ports.upsertNodeRecord;
    ports.upsertNodeRecord = async (data) => {
      if (data.nodeId === "req" && data.status === "success") {
        throw new Error("SQLITE_FULL: database or disk is full");
      }
      return upsert(data);
    };
    const logged: unknown[][] = [];
    ports.log = { ...ports.log, error: (...args) => logged.push(args) };
    installGraphExecutor(ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: chain(
        26,
        echo("a", "A"),
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
      ),
    });
    expect(result.status).toBe("failed");
    expect(
      pushes.filter((p) => p.nodeId === "req").map((p) => p.status),
    ).toEqual(["running", "failed"]);
    expect(finishEvents[0].error).toMatchObject({
      code: "http_request_failed",
      formatted: expect.stringMatching(/^node:req /),
    });
    expect(statusOf(traceOf(finishedRuns), "req")).toBe("failed");
    expect(rows().filter((row) => row.nodeId === "req")).toMatchObject([
      { status: "failed" },
    ]);
    expect(result.nodeOutputs).toEqual({ a: "A" });
    // 落库错误不丢：改写失败那一次记了日志（恰一条），带着落库抛出的错误
    expect(
      logged.filter((args) =>
        args.some(
          (arg) => arg instanceof Error && arg.message.includes("SQLITE_FULL"),
        ),
      ),
    ).toHaveLength(1);
  });

  /** 改写沿用失败那一刻的开始时间与输入（定位标记是来源），不是改写时的 */
  it("失败行改写成成功行：沿用失败那一刻的开始时间与输入，不是改写时的", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await sleep(15);
        throw new Error("ECONNREFUSED");
      }),
    );
    const { ports } = makeParallelPorts();
    const written: Array<Record<string, unknown>> = [];
    const upsert = ports.upsertNodeRecord;
    ports.upsertNodeRecord = async (data) => {
      written.push({ ...data });
      return upsert(data);
    };
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        28,
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
      ),
    });
    expect(status).toBe("success");
    expect(written.map((row) => row.status)).toEqual(["failed", "success"]);
    expect(written[1]).toMatchObject({
      startedAt: written[0].startedAt,
      round: 1,
      input: written[0].input,
    });
    expect(written[1].durationMs as number).toBeGreaterThanOrEqual(15);
  });
});

describe("失败收尾（设计 §6.4）", () => {
  it("用例 23：三节点图，第三个失败 → nodeOutputs 带前两个节点的完整输出", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports } = makeParallelPorts();
    installGraphExecutor(ports);
    const long = `${"长".repeat(300)}（完）`;
    const result = await runGraphToResult({
      ...baseParams,
      graph: chain(20, echo("n1", long), echo("n2", "N2"), http("n3")),
    });
    expect(result.status).toBe("failed");
    expect(result.nodeOutputs).toEqual({ n1: long, n2: "N2" });
  });

  it("用例 24：并行两支，一支先失败、另一支慢 → 慢的那支结束后才收尾；它的 trace 是 success、节点行在、输出在 nodeOutputs 里", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, pushes, rows, timeline } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const run = runGraphToResult({ ...baseParams, graph: forkGraph(21) });
    await pushedWith(pushes, "fast", "failed");
    gate.resolve();
    const result = await run;
    expect(result.status).toBe("failed");
    // 收尾在慢支路之后：时间线上它的 success 先于运行的 failed
    expect(timeline.indexOf("node:slow:success")).not.toBe(-1);
    expect(timeline.indexOf("node:slow:success")).toBeLessThan(
      timeline.indexOf("run:failed"),
    );
    expect(statusOf(traceOf(finishedRuns), "slow")).toBe("success");
    expect(rows().filter((row) => row.nodeId === "slow")).toMatchObject([
      { status: "success" },
    ]);
    expect(result.nodeOutputs).toEqual({ a: "A", slow: "" });
  });

  it("用例 25：等待期间两支都失败 → 运行的 error 是第一个失败的节点，trace 里两个失败都在", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, finishEvents, pushes } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const run = runGraphToResult({ ...baseParams, graph: forkGraph(22) });
    await pushedWith(pushes, "fast", "failed");
    gate.reject(new Error("disk down"));
    const result = await run;
    expect(result.status).toBe("failed");
    expect(finishEvents[0].error?.code).toBe("http_request_failed");
    const trace = traceOf(finishedRuns);
    expect(entryOf(trace, "fast")).toMatchObject({ status: "failed" });
    expect(entryOf(trace, "slow")).toMatchObject({ status: "failed" });
  });

  /** 慢的那支是在「一支已失败、等在途节点」期间降级的：它的默认值要进
   *  失败收尾带回的 nodeOutputs */
  it("并行两支，一支先失败、另一支降级 → 运行失败，nodeOutputs 带降级那支的默认值", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, pushes } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const run = runGraphToResult({
      ...baseParams,
      graph: forkGraphWithSlowDefault(27, "慢的默认值"),
    });
    await pushedWith(pushes, "fast", "failed");
    gate.reject(new Error("disk down"));
    const result = await run;
    expect(result.status).toBe("failed");
    expect(result.nodeOutputs).toEqual({ a: "A", slow: "慢的默认值" });
    expect(entryOf(traceOf(finishedRuns), "slow")).toMatchObject({
      status: "success",
      fallback: { code: expect.any(String) },
    });
    expect(
      pushes.filter((p) => p.nodeId === "slow").map((p) => p.status),
    ).toEqual(["running", "degraded"]);
  });

  it("等在途节点期间用户中断 → 立刻收尾为 user_aborted；之后才结束的节点不改写这次运行", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, finishEvents, pushes } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const controller = new AbortController();
    const run = runGraphToResult({
      ...baseParams,
      abort: controller.signal,
      graph: forkGraph(23),
    });
    await pushedWith(pushes, "fast", "failed");
    controller.abort(new Error("USER_CANCELLED"));
    // 放行前就收尾 → 拿到结果对象；1500ms 还没收尾 → null
    const outcome = await Promise.race([run, sleep(1500).then(() => null)]);
    expect(outcome).not.toBeNull();
    // 收尾时只有 a 正常返回过
    expect(outcome?.nodeOutputs).toEqual({ a: "A" });
    expect(finishEvents[0]).toMatchObject({
      status: "failed",
      error: { code: "user_aborted" },
    });
    const finalized = finishedRuns[0].graphTrace;
    // 放行慢支路并等它跑完——别让它挂到下一个用例里
    gate.resolve();
    await pushedWith(pushes, "slow", "success");
    expect(finishedRuns).toHaveLength(1);
    expect(finishedRuns[0].graphTrace).toBe(finalized);
    // 迟到的节点不改写已经交出去的结果
    expect(outcome?.nodeOutputs).toEqual({ a: "A" });
  });

  it("同一步两个节点都失败 → 运行错误归到第一个失败的节点", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishEvents } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        24,
        [echo("a", "A"), http("f1"), http("f2")],
        [
          edge("start", "a"),
          edge("a", "f1"),
          edge("a", "f2"),
          edge("f1", "END"),
          edge("f2", "END"),
        ],
      ),
    });
    expect(status).toBe("failed");
    expect(finishEvents[0].error).toMatchObject({
      code: "http_request_failed",
      formatted: expect.stringMatching(/^node:f1 /),
    });
  });

  it("等在途节点结束后，运行的中止信号上不留监听器", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, pushes } = makeParallelPorts(fakeModel, behindGate(gate));
    installGraphExecutor(ports);
    const controller = new AbortController();
    const run = runGraphToResult({
      ...baseParams,
      abort: controller.signal,
      graph: forkGraph(54),
    });
    await pushedWith(pushes, "fast", "failed");
    gate.resolve();
    expect((await run).status).toBe("failed");
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });
});

describe("汇合等齐：闸门（设计 §5.4）", () => {
  it("用例 5：三条无条件支路长短不一 → 汇合节点只执行一次，三支输出都在；跳过不留痕、不推状态、不写节点行", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: fanIn(
        31,
        join(
          "j",
          "汇总 {{nodes.p.output}}+{{nodes.q2.output}}+{{nodes.r3.output}}",
        ),
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "汇总 P+Q+R" });
    expect(rowsOf(fixture, "j")).toMatchObject([
      { status: "success", round: 1 },
    ]);
    expect(pushesOf(fixture, "j")).toEqual(["running", "success"]);
    expect(
      traceOf(fixture.finishedRuns).filter((e) => e.id === "j"),
    ).toHaveLength(1);
  });

  it("用例 15：没勾 waitForAll → 汇合节点被触发三次，与改动前一致", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: fanIn(32, echo("j", "J")),
    });
    expect(status).toBe("success");
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2, 3]);
  });

  it("用例 11：start 是汇合点的直接上游 → 不算必等", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        33,
        [echo("a1", "A1"), echo("a2", "A"), join("j", "{{nodes.a2.output}}")],
        [
          edge("start", "a1"),
          edge("start", "j"),
          edge("a1", "a2"),
          edge("a2", "j"),
          edge("j", "END"),
        ],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("Review Focus 3：只有一条入边的节点勾了等齐 → 照常执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: chain(34, echo("a", "A"), join("j", "{{nodes.a.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("Review Focus 2：环上的等齐节点绕过了保存期校验（老数据、导入的图）→ 运行入口同样拦下：报 waitForAllOnCycle，一个节点都不执行", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        35,
        [
          echo("seed", "S"),
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          { ...condition("check", "work", "兜底"), waitForAll: true },
        ],
        [
          edge("start", "seed"),
          edge("start", "work"),
          edge("work", "check"),
          edge("seed", "check"),
          branchEdge("check", "yes", "work"),
        ],
      ),
    });
    expect(status).toBe("failed");
    expect(fixture.finishEvents[0].error).toMatchObject({
      code: "graph_invalid",
      formatted: expect.stringContaining("waitForAllOnCycle"),
    });
    expect(fixture.rows()).toEqual([]);
  });

  it("环下游的等齐节点（自身不在环上）→ 不提前执行，每轮被环侧的节点再触发一次、照常执行，不判饿死", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        39,
        [
          echo("seed", "S"),
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          condition("check", "work", "兜底"),
          join("j", "{{nodes.seed.output}}+{{nodes.check.output}}"),
        ],
        [
          edge("start", "seed"),
          edge("start", "work"),
          edge("seed", "j"),
          edge("work", "check"),
          edge("check", "j"),
          branchEdge("check", "yes", "work"),
          edge("j", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(fixture.finishedRuns);
    const joins = trace.filter((e) => e.id === "j");
    expect(joins.map((e) => e.status)).toEqual(["success", "success"]);
    // 第一次执行在环侧的 check 第一轮之后——没有因为 seed 到了就提前跑
    const firstCheck = trace.indexOf(entryOf(trace, "check")!);
    const firstJoin = trace.indexOf(joins[0]);
    expect(firstCheck).not.toBe(-1);
    expect(firstJoin).not.toBe(-1);
    expect(firstCheck).toBeLessThan(firstJoin);
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2]);
  });
});

describe("汇合等齐：跳过的节点不触发下游（设计 §5.4）", () => {
  it("用例 5 加下游：汇合后面挂一个普通节点 → 汇合执行一次，下游只在它之后执行一次、拿到它的输出", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: fanIn(36, join("j", "汇总 P+Q+R"), [
        echo("k", "之后 {{nodes.j.output}}"),
      ]),
    });
    expect(result).toMatchObject({
      status: "success",
      output: "之后 汇总 P+Q+R",
    });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "k")).toMatchObject([{ round: 1 }]);
    expect(pushesOf(fixture, "k")).toEqual(["running", "success"]);
    const trace = traceOf(fixture.finishedRuns);
    const atJoin = trace.indexOf(entryOf(trace, "j")!);
    const atDownstream = trace.indexOf(entryOf(trace, "k")!);
    expect(atJoin).not.toBe(-1);
    expect(atDownstream).not.toBe(-1);
    expect(atJoin).toBeLessThan(atDownstream);
  });

  it("汇合后面挂两个下游 → 两个都只在它之后各执行一次，输出都在 nodeOutputs 里", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: fanIn(37, join("j", "J"), [
        echo("k1", "一{{nodes.j.output}}"),
        echo("k2", "二{{nodes.j.output}}"),
      ]),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "k1")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "k2")).toMatchObject([{ round: 1 }]);
    expect(result.nodeOutputs).toEqual({
      p: "P",
      q1: "Q1",
      q2: "Q",
      r1: "R1",
      r2: "R2",
      r3: "R",
      j: "J",
      k1: "一J",
      k2: "二J",
    });
  });

  it("条件节点自己勾了等齐（两条支路到齐才路由）→ 执行一次、按它的分支走", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        38,
        [
          echo("a1", "A1"),
          echo("a2", "A"),
          echo("c1", "C1"),
          echo("c2", "C2"),
          { ...condition("cj", "a2", "A"), waitForAll: true },
          echo("y", "Y"),
        ],
        [
          edge("start", "a1"),
          edge("a1", "a2"),
          edge("a2", "cj"),
          edge("start", "c1"),
          edge("c1", "c2"),
          edge("c2", "cj"),
          branchEdge("cj", "yes", "y"),
          edge("y", "END"),
        ],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "Y" });
    expect(rowsOf(fixture, "cj")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "y")).toMatchObject([{ round: 1 }]);
  });

  it("环下游的等齐节点：第二轮被提前触发而跳过 → 下游不跟着多跑，等它真执行了才带下游走第二轮", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        56,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          twoWay("check", "work", "兜底", "ok"),
          echo("fix", "X"),
          join("j", "汇总 {{nodes.work.output}}"),
          echo("k", "之后 {{nodes.j.output}}"),
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          edge("check", "j"),
          branchEdge("check", "yes", "work"),
          branchEdge("check", "no", "fix"),
          edge("fix", "j"),
          edge("j", "k"),
          edge("k", "END"),
        ],
      ),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2]);
    expect(rowsOf(fixture, "k").map((row) => row.round)).toEqual([1, 2]);
    expect(
      traceOf(fixture.finishedRuns)
        .filter((e) => e.id === "k")
        .map((e) => e.outputPreview),
    ).toEqual(["之后 汇总 兜底", "之后 汇总 ok"]);
  });

  it("环上游的等齐条件节点：第二轮被跳过时不沿上一轮的路由往下走（守现状——跳过的那次执行也清掉了自己的路由）", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        57,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          twoWay("check", "work", "兜底", "ok"),
          echo("fix", "X"),
          { ...twoWay("cj", "work", "兜底", "ok"), waitForAll: true },
          echo("a", "A"),
          echo("b", "B"),
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          edge("check", "cj"),
          branchEdge("check", "yes", "work"),
          branchEdge("check", "no", "fix"),
          edge("fix", "cj"),
          branchEdge("cj", "yes", "a"),
          branchEdge("cj", "no", "b"),
          edge("a", "END"),
          edge("b", "END"),
        ],
      ),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "cj").map((row) => row.round)).toEqual([1, 2]);
    expect(rowsOf(fixture, "a").map((row) => row.round)).toEqual([1]);
    expect(rowsOf(fixture, "b").map((row) => row.round)).toEqual([1]);
  });
});

describe("汇合等齐：唤醒（设计 §5.5）", () => {
  it("用例 6：条件分支比另一支晚决定、走了另一边 → 汇合节点被唤醒，执行一次、带着先到的那支", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: lateDecision(41, join("j", "汇总 {{nodes.a2.output}}")),
    });
    expect(result.status).toBe("success");
    // 整次运行的 output 取轨迹里最后一个成功节点；这里「另一边」的 x 与被唤醒的 j
    // 同一步执行，谁后落轨迹看时序——断言汇合节点自己的输出
    expect(result.nodeOutputs.j).toBe("汇总 A");
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
    expect(pushesOf(fixture, "j")).toEqual(["running", "success"]);
    const trace = traceOf(fixture.finishedRuns);
    const atDecision = trace.indexOf(entryOf(trace, "c")!);
    const atJoin = trace.indexOf(entryOf(trace, "j")!);
    expect(atDecision).not.toBe(-1);
    expect(atJoin).not.toBe(-1);
    expect(atDecision).toBeLessThan(atJoin);
  });

  it("用例 6b：条件分支晚决定、走了通向汇合点的那边 → 汇合节点跳过后等它跑完，带着两支执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: lateDecision(
        42,
        join("j", "{{nodes.a2.output}}+{{nodes.b.output}}"),
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "A+B" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("Review Focus 1：汇合节点的模板引用了被条件跳过的那一支 → 执行时报模板变量未定义、指名节点", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: lateDecision(
        43,
        join("j", "{{nodes.a2.output}}+{{nodes.b.output}}"),
      ),
    });
    expect(result.status).toBe("failed");
    expect(fixture.finishEvents[0].error).toMatchObject({
      code: "template_ref_missing",
      formatted: expect.stringMatching(/^node:j /),
    });
    // 错误正文点出缺的是哪个引用（GraphTemplateError 的 varName）
    expect(fixture.finishEvents[0].error?.formatted).toContain(
      "nodes.b.output",
    );
    expect(rowsOf(fixture, "j")).toMatchObject([{ status: "failed" }]);
  });

  it("用例 12：分支类节点配了默认值并降级 → 下游汇合节点被唤醒，只按到达的入边执行一次，不误判饿死", async () => {
    const fixture = makeParallelPorts(failingModel);
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: lateDecision(44, join("j", "汇总 {{nodes.a2.output}}"), {
        ...degradedBranch("c"),
        branchOptions: ["b", "x"],
      }),
    });
    expect(result).toMatchObject({ status: "success", output: "汇总 A" });
    expect(entryOf(traceOf(fixture.finishedRuns), "c")).toMatchObject({
      status: "success",
      fallback: { code: expect.any(String) },
    });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 7：条件边直连汇合点，走了汇合点那边 → 跳过后被这条边触发，执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: directToJoin(45, join("j", "{{nodes.a2.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 7：条件边直连汇合点，走了另一边 → 跳过后被唤醒，带着先到的那支执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: directToJoin(46, join("j", "{{nodes.a2.output}}")),
    });
    expect(result.status).toBe("success");
    expect(result.nodeOutputs.j).toBe("A");
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 7：两个决定者都走了别的边 → 汇合点只被唤醒、没有任何上游到达 → 空转：不执行、不留痕、不算饿死，也不把下游带起来", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: bothDirect(47, join("j", "J")),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "j")).toEqual([]);
    expect(pushesOf(fixture, "j")).toEqual([]);
    expect(statusOf(traceOf(fixture.finishedRuns), "j")).toBe("skipped");
    expect(rowsOf(fixture, "k")).toEqual([]);
    expect(statusOf(traceOf(fixture.finishedRuns), "k")).toBe("skipped");
  });

  it("用例 8：菱形（两条条件路径互斥）→ 执行一次，只带走到的那条", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b1" },
      graph: diamond(48, join("j", "{{nodes.b1.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "B1" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
    expect(statusOf(traceOf(fixture.finishedRuns), "b2")).toBe("skipped");
  });

  it("用例 9：两个条件节点同一步各判死一条必等入边 → 两次唤醒，汇合节点执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: twoDeciders(49, join("j", "{{nodes.a.output}}")),
    });
    expect(result.status).toBe("success");
    expect(result.nodeOutputs.j).toBe("A");
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("两个条件节点同一步决定、一个照走一个判死 → 汇合节点先被唤醒、因还有必等的入边再跳过，照走的那支到了才执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: twoDeciders(
        50,
        join("j", "{{nodes.a.output}}+{{nodes.b.output}}"),
        ["b", "f"],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "A+B" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 10：上游汇合点的一支被豁免 → 它先跳过、被唤醒后带着到达的输入执行，下游汇合节点不死等", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: nested(51, join("j", "J+{{nodes.q.output}}+{{nodes.k.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "J+Q+K+Q2" });
    expect(rowsOf(fixture, "k")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });
});

describe("终审回归：汇合等齐的判定漏洞", () => {
  /** 内层扇入 k：p1、p2 两条并行支路各在一个决定者后面 → 外层等齐 j；
   *  j 的另一条入边是 1 跳的 a（与两个决定者同一步到达 j） */
  function innerFanIn(id: number, kJoins: boolean): GraphRow {
    const k = kJoins
      ? join("k", "K:{{nodes.p1.output}}+{{nodes.p2.output}}")
      : echo("k", "K:{{nodes.p1.output}}+{{nodes.p2.output}}");
    return graphOf(
      id,
      [
        echo("a", "A"),
        echo("c1", "C1"),
        chooser("d1", "yes", "no"),
        echo("c2", "C2"),
        chooser("d2", "yes", "no"),
        echo("p1", "P1"),
        echo("p2", "P2"),
        k,
        join("j", "J:{{nodes.a.output}}"),
      ],
      [
        edge("start", "a"),
        edge("a", "j"),
        edge("start", "c1"),
        edge("c1", "d1"),
        branchEdge("d1", "yes", "p1"),
        branchEdge("d1", "no", "END"),
        edge("start", "c2"),
        edge("c2", "d2"),
        branchEdge("d2", "yes", "p2"),
        branchEdge("d2", "no", "END"),
        edge("p1", "k"),
        edge("p2", "k"),
        edge("k", "j"),
        edge("j", "END"),
      ],
      { choice: "string" },
    );
  }

  it("两个同一步的决定者各判死内层汇合的一条支路 → 内层整个不到达，外层等齐节点带着另一条入边执行一次，不判饿死", async () => {
    for (const [id, kJoins] of [
      [901, false],
      [902, true],
    ] as const) {
      const fixture = makeParallelPorts();
      installGraphExecutor(fixture.ports);
      const result = await runGraphToResult({
        ...baseParams,
        inputs: { choice: "no" },
        graph: innerFanIn(id, kJoins),
      });
      expect(result.status, `kJoins=${kJoins}`).toBe("success");
      expect(rowsOf(fixture, "j")).toMatchObject([{ status: "success" }]);
      expect(rowsOf(fixture, "k")).toEqual([]);
      expect(statusOf(traceOf(fixture.finishedRuns), "j")).toBe("success");
    }
  });

  /** 环下游的等齐 j：s、d1 每轮随 work 并行；d1 第二轮才通向 d2；d2 判死 u */
  function loopDownstream(id: number): GraphRow {
    return graphOf(
      id,
      [
        http("work", { url: "https://93.184.216.1/tick" }),
        echo("s", "S"),
        twoWay("d1", "work", "2", "1"),
        twoWay("d2", "work", "1", "2"),
        twoWay("chk", "work", "2", "1"),
        echo("u", "U"),
        join("j", "J:{{nodes.s.output}}"),
      ],
      [
        edge("start", "work"),
        edge("work", "s"),
        edge("work", "d1"),
        edge("work", "chk"),
        edge("s", "j"),
        branchEdge("d1", "yes", "d2"),
        branchEdge("d1", "no", "END"),
        branchEdge("d2", "yes", "u"),
        branchEdge("d2", "no", "END"),
        edge("u", "j"),
        branchEdge("chk", "no", "work"),
        branchEdge("chk", "yes", "END"),
        edge("j", "END"),
      ],
    );
  }

  it("环下游的等齐节点：最后一轮新通向的决定者判死了它刚等上的那条入边 → 不判饿死，两轮各执行一次", async () => {
    vi.stubGlobal("fetch", countingFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: loopDownstream(910),
    });
    expect(result.status).toBe("success");
    expect(
      traceOf(fixture.finishedRuns).some(
        (e) => e.error?.code === "join_starved",
      ),
    ).toBe(false);
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2]);
  });

  /** 按 work 的输出走的条件节点：每个「输出值 → 分支名」一条分支（countingFetch
   *  的 /tick 每请求一次给一个递增的序号，所以每轮 work 的输出都不同） */
  const byWork = (id: string, routes: Array<[string, string]>) => ({
    id,
    name: id,
    kind: "condition",
    branches: routes.map(([value, name]) => ({
      name,
      conditions: [{ source: "{{nodes.work.output}}", operator: "eq", value }],
    })),
  });
  /** 三轮的出口：work 的输出是 1、2 时回 work，是 3 时去结束 */
  const threeRounds = () =>
    byWork("chk", [
      ["1", "again"],
      ["2", "again2"],
      ["3", "done"],
    ]);
  const loopEdges = (): object[] => [
    branchEdge("chk", "again", "work"),
    branchEdge("chk", "again2", "work"),
    branchEdge("chk", "done", "END"),
  ];

  /** 环里每轮：work → s / c1 → c / chk；s → j；c 走 yes 经 m 到 j、走 no 去结束。
   *  c 按输入每轮都走 no（与上一轮相同的决定），而且比 j 的另一条入边 s
   *  晚一步决定 */
  function reDecidingLoop(id: number): GraphRow {
    return graphOf(
      id,
      [
        http("work", { url: "https://93.184.216.1/tick" }),
        echo("s", "S"),
        echo("c1", "C1"),
        chooser("c", "no", "yes"),
        echo("m", "M"),
        threeRounds(),
        join("j", "J:{{nodes.s.output}}"),
      ],
      [
        edge("start", "work"),
        edge("work", "s"),
        edge("work", "c1"),
        edge("work", "chk"),
        edge("s", "j"),
        edge("c1", "c"),
        branchEdge("c", "yes", "m"),
        branchEdge("c", "no", "END"),
        edge("m", "j"),
        ...loopEdges(),
        edge("j", "END"),
      ],
      { choice: "string" },
    );
  }

  it("环里的条件节点比等齐节点的另一条入边晚一步重新决定、决定与上一轮相同 → 不多唤醒：等齐节点每轮各执行一次", async () => {
    vi.stubGlobal("fetch", countingFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "no" },
      graph: reDecidingLoop(931),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "work").map((row) => row.round)).toEqual([1, 2, 3]);
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2, 3]);
  });

  /** 上面那张环下游图（loopDownstream）的三轮版：d1 第 2、3 轮都通向 d2，d2
   *  两轮都判死 u——第二轮是新决定，第三轮是与上一轮相同的决定 */
  function loopDownstreamThreeRounds(id: number): GraphRow {
    return graphOf(
      id,
      [
        http("work", { url: "https://93.184.216.1/tick" }),
        echo("s", "S"),
        byWork("d1", [
          ["1", "end"],
          ["2", "to-d2"],
          ["3", "to-d2-again"],
        ]),
        byWork("d2", [
          ["1", "to-u"],
          ["2", "end"],
          ["3", "end-again"],
        ]),
        threeRounds(),
        echo("u", "U"),
        join("j", "J:{{nodes.s.output}}"),
      ],
      [
        edge("start", "work"),
        edge("work", "s"),
        edge("work", "d1"),
        edge("work", "chk"),
        edge("s", "j"),
        branchEdge("d1", "to-d2", "d2"),
        branchEdge("d1", "to-d2-again", "d2"),
        branchEdge("d1", "end", "END"),
        branchEdge("d2", "to-u", "u"),
        branchEdge("d2", "end", "END"),
        branchEdge("d2", "end-again", "END"),
        edge("u", "j"),
        ...loopEdges(),
        edge("j", "END"),
      ],
    );
  }

  it("环下游的等齐节点跑三轮：中间一轮新通向的决定者判死了它刚等上的入边、下一轮重复同样的决定 → 每轮各执行一次，不多也不少", async () => {
    vi.stubGlobal("fetch", countingFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: loopDownstreamThreeRounds(932),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "work").map((row) => row.round)).toEqual([1, 2, 3]);
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2, 3]);
  });

  it("start 节点勾了等齐（JSON 手填）→ 没有入边就没有可等的，整张图照常执行", async () => {
    const row = graphOf(
      921,
      [echo("a", "A")],
      [edge("start", "a"), edge("a", "END")],
    );
    const json = JSON.parse(row.graphJson) as {
      nodes: Array<Record<string, unknown>>;
    };
    json.nodes[0].waitForAll = true;
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: { ...row, graphJson: JSON.stringify(json) },
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "a")).toMatchObject([{ status: "success" }]);
  });
});

describe("汇合等齐：兜底（设计 §5.6）", () => {
  it("用例 13：汇合节点跳过后一直没被处理 → 运行按失败收尾：join_starved，trace 上它是 failed，运行错误点名列出它", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult(
      { ...baseParams, graph: fanIn(52, join("j", "J")) },
      starvedState("j"),
    );
    expect(result).toMatchObject({ status: "failed", output: "" });
    expect(fixture.finishedRuns[0]).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/^join_starved: .*j/),
    });
    expect(fixture.finishEvents[0].error).toMatchObject({
      code: "join_starved",
      formatted: expect.stringContaining("j"),
    });
    const trace = traceOf(fixture.finishedRuns);
    expect(trace[trace.length - 1]).toMatchObject({
      id: "j",
      status: "failed",
      error: { code: "join_starved" },
    });
    expect(result.nodeOutputs).toMatchObject({ p: "P", r3: "R" });
  });

  it("Review Focus 4：一条支路失败中止了运行 → 没执行的汇合节点不判饿死，运行错误仍是那个节点的", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const fixture = makeParallelPorts(fakeModel, behindGate(gate));
    installGraphExecutor(fixture.ports);
    const run = runGraphToResult({
      ...baseParams,
      graph: graphOf(
        53,
        [echo("a", "A"), http("fast"), slowNode("slow"), join("j", "汇总")],
        [
          edge("start", "a"),
          edge("a", "fast"),
          edge("a", "slow"),
          edge("fast", "j"),
          edge("slow", "j"),
          edge("j", "END"),
        ],
      ),
    });
    await pushedWith(fixture.pushes, "fast", "failed");
    gate.resolve();
    const result = await run;
    expect(result.status).toBe("failed");
    expect(fixture.finishEvents[0].error?.code).toBe("http_request_failed");
    expect(rowsOf(fixture, "j")).toEqual([]);
    expect(pushesOf(fixture, "j")).toEqual([]);
    const trace = traceOf(fixture.finishedRuns);
    expect(trace.some((e) => e.error?.code === "join_starved")).toBe(false);
    expect(statusOf(trace, "j")).toBe("skipped");
  });
});

describe("单节点测试的结果", () => {
  it("循环节点有失败的项：结果带上死信 errorOutput", () => {
    const outcome = singleNodeOutcome(
      "loop",
      { nodes: { loop: { output: "汇总", errorOutput: "第 2 项失败: boom" } } },
      [],
    );
    expect(outcome).toEqual({
      ok: true,
      output: "汇总",
      errorOutput: "第 2 项失败: boom",
    });
  });

  it("没有死信：结果不带 errorOutput 这个键", () => {
    const outcome = singleNodeOutcome(
      "n",
      { nodes: { n: { output: "ok" } } },
      [],
    );
    expect(outcome).toEqual({ ok: true, output: "ok" });
  });
});
