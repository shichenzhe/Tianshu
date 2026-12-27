// A1 批 Task 1（2026-11-25）：compileStateGraph 编译口透传单测——
// checkpointer/interruptBefore/interruptAfter 仅已定义键落 compile 参数
// 对象；全空/opts 缺席即无参 compile（未接 checkpointer 的路径与透传前
// 逐字节一致）。spy 挂 StateGraph.prototype.compile：langgraph compile 期
// 仅 validate 中断节点名（不存在则抛），checkpointer 不在 compile 期校验
// ——真 MemorySaver 挂上后带 thread_id invoke 全程跑通直证。
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemorySaver, END, StateGraph } from "@langchain/langgraph";
import { normalizeGraph, validateGraph, type GraphJson } from "./graph-schema";
import {
  compileStateGraph,
  withNodeRoute,
  type GraphRunState,
  type NodeHandler,
} from "./graph-compiler";

/** 测试图经生产路径构造（parseGraphJson 同款 validateGraph，含跨节点校验）：
 *  z.infer 输出类型带 default 字段，字面量直配不可行，校验构造零 cast。
 *  夹具不合规即抛——是测试自己的图坏了，不是被测代码的问题 */
function fixtureGraphOf(json: unknown): GraphJson {
  const validated = validateGraph(json);
  if (!validated.ok) {
    throw new Error(
      `test fixture graph invalid: ${validated.issues.map((i) => i.code).join("; ")}`,
    );
  }
  return validated.value;
}

const twoNodeJson: GraphJson = fixtureGraphOf({
  version: 1,
  inputSchema: { topic: "string" },
  nodes: [
    { id: "start", name: "开始", kind: "start", variables: [] },
    {
      id: "llm",
      name: "生成",
      kind: "llm",
      modelId: 1,
      prompt: "就 {{input.topic}} 写一句问候",
      tools: false,
      outputMode: "text",
    },
  ],
  edges: [
    { from: "start", to: "llm" },
    { from: "llm", to: "END" },
  ],
});

const handlers: Record<string, NodeHandler> = {
  start: async () => ({ nodes: {} }),
  llm: async () => ({ nodes: { llm: { output: "你好，世界" } } }),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("compileStateGraph 编译口透传（A1 批 Task 1）", () => {
  it("checkpointer 透传：真 MemorySaver 落 compile 参数，带 thread_id invoke 跑通", async () => {
    const compileSpy = vi.spyOn(StateGraph.prototype, "compile");
    const saver = new MemorySaver();
    const compiled = compileStateGraph(twoNodeJson, handlers, {
      checkpointer: saver,
    });

    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(compileSpy).toHaveBeenCalledWith({ checkpointer: saver });
    // 真 saver 挂上后图照常可跑（thread_id 沿 executor 既有注入形态）
    const result = await compiled.graph.invoke(
      { inputs: { topic: "天枢" }, nodes: {} },
      {
        ...compiled.config,
        configurable: { thread_id: "graph-5-run-9" },
      },
    );
    const nodes = (
      result as {
        nodes?: Record<string, { output?: string }>;
      }
    ).nodes;
    expect(nodes?.llm?.output).toBe("你好，世界");
  });

  it("interruptBefore/After 透传：真实节点 id 过 compile 期 validate", () => {
    const compileSpy = vi.spyOn(StateGraph.prototype, "compile");
    compileStateGraph(twoNodeJson, handlers, {
      interruptBefore: ["llm"],
      interruptAfter: ["llm"],
    });

    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(compileSpy).toHaveBeenCalledWith({
      interruptBefore: ["llm"],
      interruptAfter: ["llm"],
    });
  });

  it("opts 缺席：compile 无参调用（行为与透传前逐字节一致）", () => {
    const compileSpy = vi.spyOn(StateGraph.prototype, "compile");
    compileStateGraph(twoNodeJson, handlers);

    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(compileSpy).toHaveBeenCalledWith();
  });

  it("空对象 opts：同缺席，无参 compile", () => {
    const compileSpy = vi.spyOn(StateGraph.prototype, "compile");
    compileStateGraph(twoNodeJson, handlers, {});

    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(compileSpy).toHaveBeenCalledWith();
  });

  it("部分键：仅已定义键落 compile 参数", () => {
    const compileSpy = vi.spyOn(StateGraph.prototype, "compile");
    compileStateGraph(twoNodeJson, handlers, { interruptAfter: ["llm"] });

    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(compileSpy).toHaveBeenCalledWith({ interruptAfter: ["llm"] });
  });
});

describe("llm 节点 maxTokens（GLM thinking 吃满 SDK 缺省 4096 的显式出口）", () => {
  const buildGraph = (maxTokens: number | undefined) =>
    validateGraph({
      version: 1,
      inputSchema: {},
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        {
          id: "llm",
          name: "生成",
          kind: "llm",
          modelId: 1,
          prompt: "写一句问候",
          temperature: 0.7,
          ...(maxTokens !== undefined ? { maxTokens } : {}),
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [
        { from: "start", to: "llm" },
        { from: "llm", to: "END" },
      ],
    });

  it("合法值过校验且 normalizeGraph 保真", () => {
    const validated = buildGraph(8192);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const llm = validated.value.nodes.find((n) => n.id === "llm") as {
      maxTokens?: number;
      temperature?: number;
    };
    expect(llm.maxTokens).toBe(8192);
    expect(llm.temperature).toBe(0.7);
    const normalized = validateGraph(
      JSON.parse(JSON.stringify(normalizeGraph(validated.value))),
    );
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    const normalizedLlm = normalized.value.nodes.find(
      (n) => n.id === "llm",
    ) as {
      maxTokens?: number;
    };
    expect(normalizedLlm.maxTokens).toBe(8192);
  });

  it("缺席合法（optional——存量图零迁移）", () => {
    const validated = buildGraph(undefined);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const llm = validated.value.nodes.find((n) => n.id === "llm") as {
      maxTokens?: number;
    };
    expect(llm.maxTokens).toBeUndefined();
  });

  it("非法值拒绝：0 / 负数 / 非整数 / 超上限", () => {
    for (const bad of [0, -1, 1.5, 1_000_001]) {
      const validated = buildGraph(bad);
      expect(validated.ok).toBe(false);
    }
  });
});

describe("withNodeRoute（并行汇合批 2）", () => {
  it("有条件出边的节点没写路由 → 把自己的键清成 undefined", () => {
    expect(withNodeRoute("c", {}, true)).toStrictEqual({
      nodeRoutes: { c: undefined },
    });
  });

  it("没有条件出边的节点没写路由 → 原样返回，不多写 nodeRoutes", () => {
    expect(withNodeRoute("a", { nodes: {} })).toStrictEqual({ nodes: {} });
  });
});

/** start → c（条件，只有分支值 a → b 一条映射）→ b → END */
const branchJson: GraphJson = fixtureGraphOf({
  version: 1,
  inputSchema: { choice: "string" },
  nodes: [
    { id: "start", name: "开始", kind: "start", variables: [] },
    {
      id: "c",
      name: "条件",
      kind: "condition",
      branches: [
        {
          name: "a",
          conditions: [
            { source: "{{input.choice}}", operator: "eq", value: "a" },
          ],
        },
      ],
    },
    {
      id: "b",
      name: "生成",
      kind: "llm",
      modelId: 1,
      prompt: "p",
      outputMode: "text",
    },
  ],
  edges: [
    { from: "start", to: "c" },
    { from: "c", to: "b", condition: { type: "branch", value: "a" } },
    { from: "b", to: "END" },
  ],
});

describe("条件边路由：未映射的分支值撞原型属性名", () => {
  const noOp: NodeHandler = async () => ({ nodes: {} });

  /** 条件边登记的路由函数不导出：经 addConditionalEdges 的桩取出（同文件
   *  compile 口桩的做法）。pathMap 里只有兜底键与分支值 a 两个自有键 */
  const routeOf = () => {
    const addSpy = vi.spyOn(StateGraph.prototype, "addConditionalEdges");
    compileStateGraph(branchJson, { start: noOp, c: noOp, b: noOp });
    const [call] = addSpy.mock.calls;
    const router = call[1] as (state: GraphRunState) => string | string[];
    const pathMap = call[2] as Record<string, string>;
    return (route: string) => {
      const key = router({ inputs: {}, nodes: {}, nodeRoutes: { c: route } });
      // 图里没有等齐的汇合点：路由函数只返回单个键（不带唤醒键）
      if (typeof key !== "string") {
        throw new Error(`路由函数应返回单个键，收到 ${JSON.stringify(key)}`);
      }
      return { key, pathMap };
    };
  };

  it("未映射的分支值叫 toString / constructor：按兜底走（与未映射的普通值同结果）", () => {
    const route = routeOf();
    // 普通对象拿 `pathMap[route] !== undefined` 判「映射了」时，继承属性
    // （Object.prototype.toString 等）算命中——返回的键会被 langgraph 拿去
    // 查目标，查到的是个函数，整图炸掉
    for (const value of ["toString", "constructor"]) {
      const { key, pathMap } = route(value);
      expect(key, `route=${value}`).toBe("__fallback__");
      expect(pathMap[key]).toBe(END);
    }
    // 对照：未映射的普通值同样兜底；映射了的分支值照常走自己那条边
    expect(route("zzz").key).toBe("__fallback__");
    expect(route("a").key).toBe("a");
  });
});
