// A1 批 Task 1（2026-11-25）：compileStateGraph 编译口透传单测——
// checkpointer/interruptBefore/interruptAfter 仅已定义键落 compile 参数
// 对象；全空/opts 缺席即无参 compile（未接 checkpointer 的路径与透传前
// 逐字节一致）。spy 挂 StateGraph.prototype.compile：langgraph compile 期
// 仅 validate 中断节点名（不存在则抛），checkpointer 不在 compile 期校验
// ——真 MemorySaver 挂上后带 thread_id invoke 全程跑通直证。
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemorySaver, StateGraph } from "@langchain/langgraph";
import { validateGraph, type GraphJson } from "./graph-schema";
import { compileStateGraph, type NodeHandler } from "./graph-compiler";

/** 测试图经生产路径构造（parseGraphJson 同款 validateGraph）：z.infer
 * 输出类型带 default 字段，字面量直配不可行，校验构造零 cast */
const twoNodeJson: GraphJson = (() => {
  const validated = validateGraph({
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
  if (!validated.ok) {
    throw new Error(
      `test fixture graph invalid: ${validated.issues.map((i) => i.code).join("; ")}`,
    );
  }
  return validated.value;
})();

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
