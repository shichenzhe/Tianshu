// 节点公共出错策略（2026-12-24 并行汇合与出错隔离设计 §6.1，批次 1）：
// onError / errorOutput 从 llm 专属上提到全部节点类型，缺省仍是 abort
import { describe, expect, it } from "vitest";

import { graphNodeSchema } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import type { GraphNode } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import * as model from "../../src-react/domains/ai/orchestration/lib/graph-editor-model";

/** union 各支的 object shape。http 支被 z.preprocess 包裹，没有 shape，
 *  先经 out / innerType 解包（同 graph-templates.test.ts 的对账用例） */
function shapesOfUnion(): Array<Record<string, unknown>> {
  return graphNodeSchema.options.map((member) => {
    let schema = member as unknown as {
      shape?: Record<string, unknown>;
      out?: unknown;
      innerType?: unknown;
    };
    while (!schema.shape && (schema.out ?? schema.innerType)) {
      schema = (schema.out ?? schema.innerType) as typeof schema;
    }
    return schema.shape as Record<string, unknown>;
  });
}

/** 全部「新建节点」工厂：FACTORY 注册表（Record<NodeKind, …>——新 kind 漏
 *  登记在编译期就会报错，不必再手抄清单） */
const factories: Array<(id: string) => GraphNode> = Object.values(
  model.FACTORY,
);

describe("节点公共出错策略", () => {
  it("每个节点类型的 schema 都带 onError / errorOutput", () => {
    const shapes = shapesOfUnion();
    expect(shapes.length).toBeGreaterThan(20);
    for (const shape of shapes) {
      expect(Object.keys(shape)).toEqual(
        expect.arrayContaining(["onError", "errorOutput"]),
      );
    }
  });

  it("没写 onError 的节点解析后是 abort；写了 defaultValue 与 errorOutput 原样保留", () => {
    const raw = {
      ...model.newCodeNode("c1"),
      name: "收集",
      script: "return 1;",
    } as Record<string, unknown>;
    delete raw.onError;
    expect(graphNodeSchema.parse(raw)).toMatchObject({ onError: "abort" });
    expect(
      graphNodeSchema.parse({
        ...raw,
        onError: "defaultValue",
        errorOutput: "兜底",
      }),
    ).toMatchObject({ onError: "defaultValue", errorOutput: "兜底" });
  });

  it("每种新建节点缺省 abort；前四个键固定为 id / name / onError / kind", () => {
    for (const make of factories) {
      const node = make("node-9") as Record<string, unknown>;
      expect(node, make.name).toMatchObject({ onError: "abort" });
      expect(Object.keys(node).slice(0, 4), make.name).toEqual([
        "id",
        "name",
        "onError",
        "kind",
      ]);
    }
  });
});
