// tests/ai/create-workflow.test.ts
/**
 * workflow_write / workflow_read 工具单测（2026-10-29 工具名精简批次
 * 六件坍缩四件：create+update→workflow_write 二模式合一，list+get→
 * workflow_read 二合一；run_workflow/get_workflow_run 保留不变）：
 * graphJson 校验链（复用 validateGraph，结构化错误回传供模型自纠）+
 * session 反查 userId 落库 + 重名冲突 + 乐观锁版本冲突。纯 Node 内存
 * stub prisma（先例 create-skill.test.ts）。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
import {
  makeGetWorkflowRunTool,
  makeRunWorkflowTool,
  makeWorkflowReadTool,
  makeWorkflowWriteTool,
} from "../../electron/domains/ai/orchestration/create-workflow";
import { graphTestInflight } from "../../electron/domains/ai/orchestration/graph-inflight";
import { toolResultText } from "@tianshu/core";

/** 合法双节点图（llm 起步串行） */
const VALID_GRAPH = {
  version: 1,
  inputSchema: { topic: "string" },
  nodes: [
    {
      id: "gen",
      name: "gen",
      kind: "code",
      language: "bash",
      script: 'echo "{{input.topic}}"',
    },
  ],
  edges: [{ from: "gen", to: "END" }],
};

interface GraphRow {
  id: number;
  name: string;
  description: string | null;
  graphJson: string;
  userId: number;
  version: number;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** prisma 结构子集 stub：graphDefinition.create/findMany + session 反查 */
function createStubs() {
  const graphs: GraphRow[] = [];
  let nextId = 1;
  const graphDefinition = {
    async create(args: {
      data: Omit<
        GraphRow,
        "id" | "version" | "enabled" | "createdAt" | "updatedAt"
      >;
    }) {
      if (graphs.some((row) => row.name === args.data.name)) {
        throw new Error("UNIQUE constraint failed: graphDefinition.name");
      }
      const row: GraphRow = {
        ...args.data,
        id: nextId++,
        version: 1,
        enabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      graphs.push(row);
      return row;
    },
    async findMany() {
      return [...graphs];
    },
    async findFirst(args: { where: { id: number; userId: number } }) {
      return (
        graphs.find(
          (row) => row.id === args.where.id && row.userId === args.where.userId,
        ) ?? null
      );
    },
    async updateMany(args: {
      where: { id: number; userId: number; version: number };
      data: Record<string, unknown>;
    }) {
      const row = graphs.find(
        (item) =>
          item.id === args.where.id &&
          item.userId === args.where.userId &&
          item.version === args.where.version,
      );
      if (!row) {
        return { count: 0 };
      }
      Object.assign(row, args.data);
      return { count: 1 };
    },
  };
  const session = {
    async findUnique(args: { where: { id: number } }) {
      return args.where.id === 42 ? { id: 42, userId: 7 } : null;
    },
  };
  const workspace = {
    async findFirst(args: { where: { directoryPath: string } }) {
      return args.where.directoryPath === "/ws"
        ? { id: 9, directoryPath: "/ws" }
        : null;
    },
  };
  return { graphDefinition, session, workspace, graphs };
}

const CTX = {
  workspacePath: "/ws",
  sessionId: 42,
} as Parameters<ReturnType<typeof makeWorkflowWriteTool>["execute"]>[0];

describe("workflow_write 新建模式（无 id）", () => {
  it("合法图 → 落库（userId 经 session 反查）+ 成功回执含新图 id", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    const result = await tool.execute(CTX, {
      name: "demo-flow",
      description: "示例",
      graphJson: VALID_GRAPH,
    });
    expect(result).toContain("成功");
    expect(result).toContain("1");
    expect(stubs.graphs).toHaveLength(1);
    expect(stubs.graphs[0].userId).toBe(7);
    // 无 start 图落库前自动补齐：start 打头 + start→入口边（存量语义）
    const saved = JSON.parse(stubs.graphs[0].graphJson);
    expect(saved.nodes[0].id).toBe("start");
    expect(saved.nodes.map((n: { id: string }) => n.id)).toContain("gen");
    expect(saved.edges).toContainEqual({ from: "start", to: "gen" });
  });

  it("无 start 的图（技能生成省略）→ 落库自动补 start 节点与入口边", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    await tool.execute(CTX, { name: "no-start-flow", graphJson: VALID_GRAPH });
    const saved = JSON.parse(stubs.graphs[0].graphJson);
    expect(saved.nodes.some((n: { kind: string }) => n.kind === "start")).toBe(
      true,
    );
    expect(saved.edges).toContainEqual({ from: "start", to: "gen" });
  });

  it("非法图 → 回传结构化校验问题（供模型修正重试），不落库", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    // 双入口 + 悬空边 + 空 prompt：多类问题一次暴露
    const result = await tool.execute(CTX, {
      name: "bad-flow",
      graphJson: {
        version: 1,
        inputSchema: {},
        nodes: [
          {
            id: "a",
            name: "a",
            kind: "code",
            language: "bash",
            script: "echo 1",
          },
          {
            id: "b",
            name: "b",
            kind: "code",
            language: "bash",
            script: "echo 2",
          },
        ],
        edges: [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
          { from: "ghost", to: "a" },
        ],
      },
    });
    expect(result).toContain("校验未通过");
    // E1：图级错误码译中文一句话（不再回喂裸码）
    expect(result).toContain("入口不唯一");
    expect(result).toContain("不存在的节点");
    expect(stubs.graphs).toHaveLength(0);
  });

  it("新建缺 graphJson / 缺 name → 模式错误文案（不落库）", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    expect(toolResultText(await tool.execute(CTX, { name: "x" }))).toContain(
      "新建须提供 name 与 graphJson",
    );
    expect(
      toolResultText(await tool.execute(CTX, { graphJson: VALID_GRAPH })),
    ).toContain("新建须提供 name 与 graphJson");
    expect(stubs.graphs).toHaveLength(0);
  });

  it("session 不存在 → 明确错误（不落库）", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    const result = await tool.execute(
      { ...CTX, sessionId: 999 },
      { name: "x", graphJson: VALID_GRAPH },
    );
    expect(toolResultText(result)).toContain("错误");
    expect(stubs.graphs).toHaveLength(0);
  });

  it("重名 → 冲突提示引导换名", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    await tool.execute(CTX, {
      name: "dup",
      graphJson: VALID_GRAPH,
    });
    const second = await tool.execute(CTX, {
      name: "dup",
      graphJson: VALID_GRAPH,
    });
    expect(toolResultText(second)).toContain("已存在");
    expect(stubs.graphs).toHaveLength(1);
  });

  it("创建成功 → notify 恰一次（渲染层列表失效）；失败路径不 notify", async () => {
    const stubs = createStubs();
    const notify = vi.fn();
    const tool = makeWorkflowWriteTool({ ...stubs, notify } as never);
    await tool.execute(CTX, { name: "n-flow", graphJson: VALID_GRAPH });
    expect(notify).toHaveBeenCalledTimes(1);
    // 校验失败（不落库）与重名冲突（不落库）都不通知
    await tool.execute(CTX, {
      name: "bad",
      graphJson: { version: 1, inputSchema: {}, nodes: [], edges: [] },
    });
    await tool.execute(CTX, { name: "n-flow", graphJson: VALID_GRAPH });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("末节点不连 END → 落库补 start 入口边与叶子 END 边", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    await tool.execute(CTX, {
      name: "dangling-tail-flow",
      graphJson: {
        ...VALID_GRAPH,
        edges: [], // 零边图：gen 冒充入口过校验（bug 同根因），且是断头叶子
      },
    });
    const saved = JSON.parse(stubs.graphs[0].graphJson);
    expect(saved.edges).toContainEqual({ from: "start", to: "gen" });
    expect(saved.edges).toContainEqual({ from: "gen", to: "END" });
  });
});

describe("workflow_write 更新模式（带 id）", () => {
  it("携正确 version → 更新成功且 version+1", async () => {
    const stubs = createStubs();
    const create = makeWorkflowWriteTool(stubs as never);
    await create.execute(CTX, { name: "u-flow", graphJson: VALID_GRAPH });
    const update = makeWorkflowWriteTool(stubs as never);
    const result = await update.execute(CTX, {
      id: 1,
      version: 1,
      description: "改过的说明",
      graphJson: {
        ...VALID_GRAPH,
        nodes: [
          ...VALID_GRAPH.nodes,
          {
            id: "extra",
            name: "extra",
            kind: "notify",
            title: "done",
          },
        ],
        edges: [
          { from: "gen", to: "extra" },
          { from: "extra", to: "END" },
        ],
      },
    });
    expect(result).toContain("成功");
    expect(result).toContain("version=2");
    // update 路径同样补齐 start：gen+extra 2 业务节点 + start = 3
    const updated = JSON.parse(stubs.graphs[0].graphJson);
    expect(updated.nodes).toHaveLength(3);
    expect(updated.edges).toContainEqual({ from: "start", to: "gen" });
    expect(stubs.graphs[0].description).toBe("改过的说明");
  });

  it("版本冲突 → 回传当前 version 引导重取；非法图回传校验问题", async () => {
    const stubs = createStubs();
    const create = makeWorkflowWriteTool(stubs as never);
    await create.execute(CTX, { name: "c-flow", graphJson: VALID_GRAPH });
    const update = makeWorkflowWriteTool(stubs as never);
    const conflict = await update.execute(CTX, {
      id: 1,
      version: 5,
      name: "x",
    });
    expect(toolResultText(conflict)).toContain("版本冲突");
    expect(toolResultText(conflict)).toContain("version=1");
    const invalid = await update.execute(CTX, {
      id: 1,
      version: 1,
      graphJson: { version: 1, inputSchema: {}, nodes: [], edges: [] },
    });
    expect(invalid).toContain("校验未通过");
  });

  it("更新缺 version / 无可改字段 → 模式错误文案", async () => {
    const stubs = createStubs();
    const create = makeWorkflowWriteTool(stubs as never);
    await create.execute(CTX, { name: "m-flow", graphJson: VALID_GRAPH });
    const update = makeWorkflowWriteTool(stubs as never);
    expect(
      toolResultText(await update.execute(CTX, { id: 1, name: "x" })),
    ).toContain("更新须提供 version");
    expect(
      toolResultText(await update.execute(CTX, { id: 1, version: 1 })),
    ).toContain("至少提供一个待改字段");
  });

  it("更新成功 → notify 恰一次；版本冲突不 notify", async () => {
    const stubs = createStubs();
    const create = makeWorkflowWriteTool(stubs as never);
    await create.execute(CTX, { name: "un-flow", graphJson: VALID_GRAPH });
    const notify = vi.fn();
    const update = makeWorkflowWriteTool({ ...stubs, notify } as never);
    const ok = await update.execute(CTX, {
      id: 1,
      version: 1,
      name: "改名",
    });
    expect(ok).toContain("成功");
    expect(notify).toHaveBeenCalledTimes(1);
    const conflict = await update.execute(CTX, {
      id: 1,
      version: 9,
      name: "x",
    });
    expect(toolResultText(conflict)).toContain("版本冲突");
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe("workflow_write 落库后记一版（工作流版本历史批）", () => {
  it("创建成功 → onSaved 恰一次带 { id, userId }，且先于 notify；失败路径（校验不过、重名）不调", async () => {
    const stubs = createStubs();
    // 记一版悬着不兑现：广播要等它——广播会让界面来取版本列表，次序不能反
    let finishRecord: () => void = () => {};
    const onSaved = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRecord = resolve;
        }),
    );
    const notify = vi.fn();
    const tool = makeWorkflowWriteTool({
      ...stubs,
      notify,
      onSaved,
    } as never);
    const creating = tool.execute(CTX, {
      name: "v-flow",
      graphJson: VALID_GRAPH,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith({ id: 1, userId: 7 });
    expect(notify).not.toHaveBeenCalled();
    finishRecord();
    const created = await creating;
    expect(created).toContain("成功");
    expect(notify).toHaveBeenCalledTimes(1);
    // 校验不过（不落库）与重名冲突（不落库）都不记
    await tool.execute(CTX, {
      name: "bad",
      graphJson: { version: 1, inputSchema: {}, nodes: [], edges: [] },
    });
    await tool.execute(CTX, { name: "v-flow", graphJson: VALID_GRAPH });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("更新成功 → onSaved 恰一次，且先于 notify；版本冲突不调", async () => {
    const stubs = createStubs();
    await makeWorkflowWriteTool(stubs as never).execute(CTX, {
      name: "uv-flow",
      graphJson: VALID_GRAPH,
    });
    // 记一版悬着不兑现：广播要等它（与创建分支对称）——两条路径共用 afterGraphWritten
    let finishRecord: () => void = () => {};
    const onSaved = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRecord = resolve;
        }),
    );
    const notify = vi.fn();
    const update = makeWorkflowWriteTool({
      ...stubs,
      notify,
      onSaved,
    } as never);
    const updating = update.execute(CTX, { id: 1, version: 1, name: "改名" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith({ id: 1, userId: 7 });
    expect(notify).not.toHaveBeenCalled();
    finishRecord();
    const ok = await updating;
    expect(ok).toContain("成功");
    expect(notify).toHaveBeenCalledTimes(1);

    const conflict = await update.execute(CTX, {
      id: 1,
      version: 9,
      name: "x",
    });
    expect(toolResultText(conflict)).toContain("版本冲突");
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("没注入 onSaved：照常成功，不抛", async () => {
    const stubs = createStubs();
    const tool = makeWorkflowWriteTool(stubs as never);
    const created = await tool.execute(CTX, {
      name: "no-hook-flow",
      graphJson: VALID_GRAPH,
    });
    expect(created).toContain("成功");
    const updated = await tool.execute(CTX, {
      id: 1,
      version: 1,
      name: "改名",
    });
    expect(updated).toContain("成功");
  });
});

describe("workflow_read（无参=清单；id/name=详情）", () => {
  it("清单态：返回用户已有图清单（id/name——iterate/subflow 引用 graphId 用）", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "flow-a", graphJson: VALID_GRAPH });
    await write.execute(CTX, { name: "flow-b", graphJson: VALID_GRAPH });
    const read = makeWorkflowReadTool(stubs as never);
    const result = await read.execute(CTX, {});
    expect(result).toContain("flow-a");
    expect(result).toContain("flow-b");
    // 每行带 id 供 graphId 引用
    expect(result).toMatch(/id[:= ]1/);
  });

  it("清单态：无图 → 空清单提示", async () => {
    const stubs = createStubs();
    const read = makeWorkflowReadTool(stubs as never);
    const result = await read.execute(CTX, {});
    expect(result).toContain("暂无");
  });

  it("详情态：按 id 返回 version + graphJson；name 定位同效", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "g-flow", graphJson: VALID_GRAPH });
    const read = makeWorkflowReadTool(stubs as never);
    const byId = await read.execute(CTX, { id: 1 });
    expect(byId).toContain("version=1");
    expect(byId).toContain('"gen"');
    const byName = await read.execute(CTX, { name: "g-flow" });
    expect(byName).toContain("graphJson");
  });

  it("详情态：不存在 → 明确错误", async () => {
    const stubs = createStubs();
    const read = makeWorkflowReadTool(stubs as never);
    expect(toolResultText(await read.execute(CTX, { id: 99 }))).toContain(
      "不存在",
    );
  });
});

describe("run_workflow 工具（异步触发）", () => {
  it("触发即返回「已启动」，launch 恰好一次且不等待结果", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "r-flow", graphJson: VALID_GRAPH });
    const launch = vi.fn();
    const run = makeRunWorkflowTool({ ...stubs, launch } as never);
    const result = await run.execute(CTX, { id: 1, inputs: { topic: "x" } });
    expect(result).toContain("已启动");
    expect(result).toContain("get_workflow_run");
    expect(launch).toHaveBeenCalledTimes(1);
    const params = launch.mock.calls[0][0];
    expect(params.inputs).toEqual({ topic: "x" });
    expect(params.workspace).toEqual({ id: 9, directoryPath: "/ws" });
  });

  it("在途互斥 GRAPH_ALREADY_RUNNING 前置拦截", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "m-flow", graphJson: VALID_GRAPH });
    graphTestInflight.set(1, new AbortController());
    try {
      const launch = vi.fn();
      const run = makeRunWorkflowTool({ ...stubs, launch } as never);
      const result = await run.execute(CTX, { id: 1 });
      expect(toolResultText(result)).toContain("正在运行");
      expect(launch).not.toHaveBeenCalled();
    } finally {
      graphTestInflight.delete(1);
    }
  });

  it("图不存在 / 无 workspacePath / workspace 记录缺失 → 明确错误", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "w-flow", graphJson: VALID_GRAPH });
    const launch = vi.fn();
    const run = makeRunWorkflowTool({ ...stubs, launch } as never);
    expect(toolResultText(await run.execute(CTX, { id: 99 }))).toContain(
      "不存在",
    );
    expect(
      toolResultText(
        await run.execute({ ...CTX, workspacePath: "" }, { id: 1 }),
      ),
    ).toContain("未绑定工作空间");
    expect(
      toolResultText(
        await run.execute({ ...CTX, workspacePath: "/other" }, { id: 1 }),
      ),
    ).toContain("工作空间记录");
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("get_workflow_run 工具", () => {
  it("查最近一条 run：状态/耗时/终点输出预览", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "gr-flow", graphJson: VALID_GRAPH });
    const runs = {
      findFirst: vi.fn(async () => ({
        id: 9,
        status: "success",
        error: null,
        // graphTrace 真实形态（executor traceSuccess）：id/name/outputPreview，
        // 无 output 字段——get_workflow_run 须读 outputPreview
        graphTrace: JSON.stringify([
          { id: "a", name: "A", status: "success", outputPreview: "hello" },
          { id: "b", name: "B", status: "success", outputPreview: "world" },
        ]),
        startedAt: new Date("2026-10-08T10:00:00Z"),
        durationMs: 12300,
      })),
    };
    const tool = makeGetWorkflowRunTool({ ...stubs, runs } as never);
    const result = await tool.execute(CTX, { id: 1 });
    expect(result).toContain("success");
    expect(result).toContain("耗时: 12.3s");
    expect(result).toContain("world");
  });

  it("失败 run 带 error；无记录明示", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "gf-flow", graphJson: VALID_GRAPH });
    const runs = {
      findFirst: vi.fn(async () => ({
        id: 10,
        status: "failed",
        error: "llm_timeout: 模型调用超时",
        graphTrace: null,
        startedAt: new Date(),
        durationMs: null,
      })),
    };
    const tool = makeGetWorkflowRunTool({ ...stubs, runs } as never);
    const failed = await tool.execute(CTX, { id: 1 });
    expect(failed).toContain("llm_timeout");
    // 未结束（durationMs null）→ 耗时占位 -
    expect(failed).toContain("耗时: -");
    runs.findFirst.mockResolvedValue(null);
    expect(await tool.execute(CTX, { id: 1 })).toContain("暂无运行记录");
  });
});
describe("get_workflow_run 终点完整输出（demo 切片 2026-10-28）", () => {
  const traceOf = (nodes: Array<{ id: string; preview: string }>) =>
    JSON.stringify(
      nodes.map((n) => ({
        id: n.id,
        name: n.id,
        status: "success",
        outputPreview: n.preview,
      })),
    );

  const runRow = (graphTrace: string | null) => ({
    id: 21,
    status: "success",
    error: null,
    graphTrace,
    startedAt: new Date("2026-10-28T10:00:00Z"),
    durationMs: 800,
  });

  it("runNodes 注入时附「完整输出」段（终点 success 节点全量 output）", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "fo-flow", graphJson: VALID_GRAPH });
    const longJson =
      '[{"spent_at":"2026-10-28","category":"餐饮","amount":35,"note":"午饭"},{"spent_at":"2026-10-27","category":"交通","amount":12.5,"note":""}]';
    const runs = {
      findFirst: vi.fn(async () =>
        runRow(
          traceOf([
            { id: "select", preview: longJson.slice(0, 200) },
            { id: "build", preview: '{"title":"支出明细","columns":[]' },
          ]),
        ),
      ),
    };
    const runNodes = {
      findMany: vi.fn(async () => [
        { nodeId: "select", status: "success", output: longJson },
        { nodeId: "build", status: "success", output: '{"title":"支出明细"}' },
      ]),
    };
    const tool = makeGetWorkflowRunTool({ ...stubs, runs, runNodes } as never);
    const result = await tool.execute(CTX, { id: 1 });
    // 预览段照旧（最后一个 success 节点）
    expect(result).toContain('输出: {"title":"支出明细"');
    // 完整输出段：终点 build 节点的全量 output
    expect(result).toContain('完整输出: {"title":"支出明细"}');
    // 反查按 runId 查节点行（C3-b 环图逐轮新行——id desc 首个命中即
    // 最大 round 行，与旧「末轮覆盖」语义一致）
    expect(runNodes.findMany).toHaveBeenCalledWith({
      where: { runId: 21 },
      orderBy: { id: "desc" },
    });
  });

  it("runNodes 缺席（旧装配）回退仅预览，不附完整输出段", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "fo2-flow", graphJson: VALID_GRAPH });
    const runs = {
      findFirst: vi.fn(async () =>
        runRow(traceOf([{ id: "gen", preview: "hello" }])),
      ),
    };
    const tool = makeGetWorkflowRunTool({ ...stubs, runs } as never);
    const result = await tool.execute(CTX, { id: 1 });
    expect(result).toContain("输出: hello");
    expect(result).not.toContain("完整输出");
  });

  it("终点节点无详情行/输出为空 → 不附加；超长全量输出截断标注", async () => {
    const stubs = createStubs();
    const write = makeWorkflowWriteTool(stubs as never);
    await write.execute(CTX, { name: "fo3-flow", graphJson: VALID_GRAPH });
    const runs = {
      findFirst: vi.fn(async () =>
        runRow(traceOf([{ id: "gen", preview: "abc" }])),
      ),
    };
    // 行存在但 output 空 → 不附加
    const emptyNodes = {
      findMany: vi.fn(async () => [
        { nodeId: "gen", status: "success", output: null },
      ]),
    };
    const toolEmpty = makeGetWorkflowRunTool({
      ...stubs,
      runs,
      runNodes: emptyNodes,
    } as never);
    expect(await toolEmpty.execute(CTX, { id: 1 })).not.toContain("完整输出");
    // 超长（>4000）→ 截断标注
    const huge = "x".repeat(4500);
    const hugeNodes = {
      findMany: vi.fn(async () => [
        { nodeId: "gen", status: "success", output: huge },
      ]),
    };
    const toolHuge = makeGetWorkflowRunTool({
      ...stubs,
      runs,
      runNodes: hugeNodes,
    } as never);
    const result = await toolHuge.execute(CTX, { id: 1 });
    expect(result).toContain("完整输出: ");
    expect(result).toContain("（已截断）");
  });
});
