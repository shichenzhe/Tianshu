// 工作流版本历史（2026-12-27，方案 A：完整快照表）任务 2：两版的对比与摘要——
// 纯函数，用手搭的图直接测（不经 schema 校验：对比只看字段，不跑图）。
// 条目的形状用 toStrictEqual 钉住：节点 added 只带 after、removed 只带 before，
// 连线 changed 两头都带；字段的 before / after 两个键恒在（缺的一侧是 undefined）
import { describe, expect, it } from "vitest";
import type {
  GraphEdge,
  GraphJson,
  GraphNode,
  LlmNode,
  StartNode,
} from "./graph-schema";
import {
  canonicalJsonValue,
  diffGraphVersions,
  summarizeGraphVersionDiff,
  type GraphVersionContent,
  type GraphVersionDiff,
} from "./graph-version-diff";

/** 一条最小 LLM 节点（带齐 schema 的必填项）；extra 覆盖或追加字段 */
function llm(id: string, extra: Partial<LlmNode> = {}): LlmNode {
  return {
    id,
    name: id,
    kind: "llm",
    onError: "abort",
    modelId: 1,
    prompt: "p",
    tools: false,
    outputMode: "text",
    timeoutMs: 180_000,
    retries: 0,
    ...extra,
  };
}
const start: StartNode = {
  id: "start",
  name: "开始",
  kind: "start",
  onError: "abort",
  variables: [],
};

/** 一条连线；port 是分支端口的值（condition.value），不传就是无条件 */
const edge = (from: string, to: string, port?: string): GraphEdge =>
  port === undefined
    ? { from, to }
    : { from, to, condition: { type: "branch", value: port } };

/** 一份图：输入变量缺省空，连线显式给（想清楚哪些叶子连了 END） */
function graph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  extra: Partial<Pick<GraphJson, "inputSchema" | "endPosition">> = {},
): GraphJson {
  return { version: 1, inputSchema: {}, nodes, edges, ...extra };
}

/** 一版的内容：名称、描述与图 */
function version(
  graphJson: GraphJson,
  name = "流程",
  description: string | null = null,
): GraphVersionContent {
  return { name, description, graph: graphJson };
}

/** 某一种 op 的条目数 */
const count = (entries: ReadonlyArray<{ op: string }>, op: string): number =>
  entries.filter((entry) => entry.op === op).length;

const NO_DIFF = { graph: [], nodes: [], edges: [] };

describe("diffGraphVersions / summarizeGraphVersionDiff（工作流版本历史任务 2）", () => {
  it("加节点 / 删节点 / 改节点（一个字段、多个字段）/ 改 id（= 删一个加一个）", () => {
    const a = llm("a");
    // 上一版的 b：有 temperature、没有 position；键序是 modelId 在 prompt 前
    const b = llm("b", { temperature: 0.5 });
    const c = llm("c");
    const y = llm("y");
    const x = llm("x");
    const d = llm("d");
    // 这一版的 b：prompt 与 modelId 都改了、加了 position、去了 temperature；
    // 键序换成 prompt 在 modelId 前
    const bNext: LlmNode = {
      id: "b",
      name: "b",
      kind: "llm",
      onError: "abort",
      prompt: "q",
      modelId: 2,
      tools: false,
      outputMode: "text",
      timeoutMs: 180_000,
      retries: 0,
      position: { x: 10, y: 20 },
    };
    const prev = version(
      graph(
        [start, a, b, c, y],
        [
          edge("start", "a"),
          edge("a", "b"),
          edge("b", "c"),
          edge("c", "END"),
          edge("a", "y"),
          edge("y", "END"),
        ],
      ),
    );
    const next = version(
      graph(
        [start, llm("a", { name: "甲" }), x, bNext, d],
        [
          edge("start", "a"),
          edge("a", "x"),
          edge("x", "b"),
          edge("b", "d"),
          edge("d", "END"),
        ],
      ),
    );
    const diff = diffGraphVersions(prev, next);
    // op 序列：这一版里的修改与新增在前（a、x、b、d），上一版里的删除跟在后面（c、y）
    expect(diff?.nodes.map((entry) => entry.op)).toEqual([
      "changed",
      "added",
      "changed",
      "added",
      "removed",
      "removed",
    ]);
    expect(diff?.nodes).toStrictEqual([
      // 改一个字段（name）；changed 的 name 取这一版的节点名
      {
        op: "changed",
        id: "a",
        name: "甲",
        fields: [{ field: "name", before: "a", after: "甲" }],
      },
      // 加节点
      { op: "added", after: x },
      // 改多个字段：字段名次序照这一版的键序（prompt 在 modelId 前），
      // 只留在上一版里的 temperature 跟在后面
      {
        op: "changed",
        id: "b",
        name: "b",
        fields: [
          { field: "prompt", before: "p", after: "q" },
          { field: "modelId", before: 1, after: 2 },
          { field: "position", before: undefined, after: { x: 10, y: 20 } },
          { field: "temperature", before: 0.5, after: undefined },
        ],
      },
      // 改 id（c → d）：删一个、加一个
      { op: "added", after: d },
      { op: "removed", before: c },
      // 删节点
      { op: "removed", before: y },
    ]);

    // 只换了节点次序：nodes 为空（连线没动，edges 也为空）
    const nodes = [start, a, b];
    const edges = [edge("start", "a"), edge("a", "b"), edge("b", "END")];
    expect(
      diffGraphVersions(
        version(graph(nodes, edges)),
        version(graph([b, start, a], edges)),
      ),
    ).toStrictEqual(NO_DIFF);
  });

  it("加连线 / 删连线 / 条件变化", () => {
    const nodes = [start, llm("a"), llm("b"), llm("c"), llm("d")];
    const prev = version(
      graph(nodes, [
        edge("start", "a"),
        edge("a", "END"),
        edge("a", "b", "yes"),
        edge("b", "END"),
        edge("c", "d", "yes"),
        edge("c", "d", "x"),
        edge("d", "END"),
      ]),
    );
    const next = version(
      graph(nodes, [
        edge("start", "a"),
        edge("start", "b"),
        edge("a", "b", "no"),
        edge("b", "END"),
        edge("c", "d", "no"),
        edge("d", "END", "no"),
      ]),
    );
    const diff = diffGraphVersions(prev, next);
    expect(diff?.nodes).toStrictEqual([]);
    // 次序：这一版里的新增与修改在前（start→b、a→b、c→d、d→END），
    // 上一版里的删除跟在后面（a→END、c→d 的 x）
    expect(diff?.edges).toStrictEqual([
      // 加连线（这份夹具里节点的名字与 id 同名，start 的名字是「开始」）
      {
        op: "added",
        from: "start",
        to: "b",
        fromName: "开始",
        toName: "b",
        after: edge("start", "b"),
      },
      // 条件变化：分支值 yes → no
      {
        op: "changed",
        from: "a",
        to: "b",
        fromName: "a",
        toName: "b",
        before: edge("a", "b", "yes"),
        after: edge("a", "b", "no"),
      },
      // 同一对起终点两条被删（yes、x）、一条被加（no）：一条 changed 加一条 removed
      {
        op: "changed",
        from: "c",
        to: "d",
        fromName: "c",
        toName: "d",
        before: edge("c", "d", "yes"),
        after: edge("c", "d", "no"),
      },
      // 没有条件（空端口）→ 有条件：也是一删一加，配成 changed
      {
        op: "changed",
        from: "d",
        to: "END",
        fromName: "d",
        toName: "END",
        before: edge("d", "END"),
        after: edge("d", "END", "no"),
      },
      // 删连线
      {
        op: "removed",
        from: "a",
        to: "END",
        fromName: "a",
        toName: "END",
        before: edge("a", "END"),
      },
      {
        op: "removed",
        from: "c",
        to: "d",
        fromName: "c",
        toName: "d",
        before: edge("c", "d", "x"),
      },
    ]);

    // a → b 的分支值由 yes 改成 no：恰是一条 changed，
    // before 是被删的那条（yes）、after 是新加的那条（no）
    const abNodes = [start, llm("a"), llm("b")];
    const rerouted = diffGraphVersions(
      version(
        graph(abNodes, [
          edge("start", "a"),
          edge("a", "b", "yes"),
          edge("b", "END"),
        ]),
      ),
      version(
        graph(abNodes, [
          edge("start", "a"),
          edge("a", "b", "no"),
          edge("b", "END"),
        ]),
      ),
    );
    expect(rerouted?.edges).toHaveLength(1);
    expect(rerouted?.edges[0]?.op).toBe("changed");
    expect(rerouted?.edges[0]?.before?.condition?.value).toBe("yes");
    expect(rerouted?.edges[0]?.after?.condition?.value).toBe("no");

    // 同一对起终点两条被删、一条被加：恰是一条 changed 加一条 removed
    const cdNodes = [start, llm("c"), llm("d")];
    const split = diffGraphVersions(
      version(
        graph(cdNodes, [
          edge("start", "c"),
          edge("c", "d", "yes"),
          edge("c", "d", "x"),
          edge("d", "END"),
        ]),
      ),
      version(
        graph(cdNodes, [
          edge("start", "c"),
          edge("c", "d", "no"),
          edge("d", "END"),
        ]),
      ),
    );
    expect(split?.edges.map((entry) => entry.op)).toEqual([
      "changed",
      "removed",
    ]);
  });

  it("图信息：名称、描述、输入变量、END 节点位置各自的变化；描述的 null 与空串等价", () => {
    const nodes = [start, llm("a")];
    const edges = [edge("start", "a"), edge("a", "END")];
    const base = version(graph(nodes, edges), "日报", "每天跑");
    expect(diffGraphVersions(base, base)).toStrictEqual(NO_DIFF);

    // 各自的变化：只动一样就只出这一条（节点与连线照比，没有条目）
    expect(diffGraphVersions(base, { ...base, name: "周报" })).toStrictEqual({
      graph: [{ field: "name", before: "日报", after: "周报" }],
      nodes: [],
      edges: [],
    });
    expect(
      diffGraphVersions(base, { ...base, description: "每个工作日跑" })?.graph,
    ).toStrictEqual([
      { field: "description", before: "每天跑", after: "每个工作日跑" },
    ]);
    const inputs: GraphJson["inputSchema"] = {
      q: "string",
      n: { type: "number", required: true },
    };
    expect(
      diffGraphVersions(base, {
        ...base,
        graph: graph(nodes, edges, { inputSchema: inputs }),
      })?.graph,
    ).toStrictEqual([{ field: "inputSchema", before: {}, after: inputs }]);
    const end = { x: 1, y: 2 };
    expect(
      diffGraphVersions(base, {
        ...base,
        graph: graph(nodes, edges, { endPosition: end }),
      })?.graph,
    ).toStrictEqual([{ field: "endPosition", before: undefined, after: end }]);

    // 四样都变了：次序固定 name、description、inputSchema、endPosition
    const everything = {
      name: "周报",
      description: "",
      graph: graph(nodes, edges, {
        inputSchema: { q: "string" },
        endPosition: end,
      }),
    };
    expect(diffGraphVersions(base, everything)?.graph).toStrictEqual([
      { field: "name", before: "日报", after: "周报" },
      { field: "description", before: "每天跑", after: "" },
      { field: "inputSchema", before: {}, after: { q: "string" } },
      { field: "endPosition", before: undefined, after: end },
    ]);

    // 描述的 null 与空串等价：两个方向都不算变
    const noDesc = version(graph(nodes, edges), "日报");
    expect(
      diffGraphVersions(noDesc, { ...noDesc, description: "" })?.graph,
    ).toStrictEqual([]);
    expect(
      diffGraphVersions({ ...noDesc, description: "" }, noDesc)?.graph,
    ).toStrictEqual([]);
    // 清空描述（非空 → null）才算变，before / after 原样给
    expect(
      diffGraphVersions(
        { ...noDesc, description: "说明" },
        { ...noDesc, description: null },
      )?.graph,
    ).toStrictEqual([{ field: "description", before: "说明", after: null }]);

    // 缺键与 undefined 等价：显式写了 endPosition: undefined 与没写一样
    const explicitUndefined: GraphJson = {
      ...graph(nodes, edges),
      endPosition: undefined,
    };
    expect(
      diffGraphVersions(base, { ...base, graph: explicitUndefined }),
    ).toStrictEqual(NO_DIFF);
  });

  it("两版只差序列化细节时没有差异", () => {
    // 同一份图的两份 JSON 文本：键序（含嵌套的输入变量、END 位置）与节点 / 连线
    // 次序都不同；上一版没有补 END 连线（a 是断头的叶子），这一版补了
    const prevText =
      '{"version":1,"inputSchema":{"b":"string","a":{"type":"number","description":"d"}},' +
      '"nodes":[{"id":"start","name":"开始","kind":"start","onError":"abort","variables":[]},' +
      '{"id":"a","name":"a","kind":"llm","onError":"abort","modelId":1,"prompt":"p","tools":false,' +
      '"outputMode":"text","timeoutMs":180000,"retries":0}],' +
      '"edges":[{"from":"start","to":"a"}],"endPosition":{"y":2,"x":1}}';
    const nextText =
      '{"endPosition":{"x":1,"y":2},"edges":[{"from":"a","to":"END"},{"from":"start","to":"a"}],' +
      '"nodes":[{"tools":false,"id":"a","retries":0,"name":"a","timeoutMs":180000,"kind":"llm",' +
      '"outputMode":"text","modelId":1,"prompt":"p","onError":"abort"},' +
      '{"variables":[],"id":"start","name":"开始","onError":"abort","kind":"start"}],' +
      '"inputSchema":{"a":{"description":"d","type":"number"},"b":"string"},"version":1}';
    const diff = diffGraphVersions(
      version(JSON.parse(prevText) as GraphJson),
      version(JSON.parse(nextText) as GraphJson),
    );
    expect(diff).toStrictEqual(NO_DIFF);

    // 上一版没有开始节点（归一后补 start 与 start→a），这一版带着：同样没有差异
    const a = llm("a");
    const withStart = version(
      graph([start, a], [edge("start", "a"), edge("a", "END")]),
    );
    expect(diffGraphVersions(version(graph([a], [])), withStart)).toStrictEqual(
      NO_DIFF,
    );

    // 镜像：这一版也过 normalizeGraph——上一版带 a→END、这一版的 a 悬空（没连
    // END），归一后补上，同样没有差异（只归一上一版的话 a→END 会算成被删）
    expect(
      diffGraphVersions(
        withStart,
        version(graph([start, a], [edge("start", "a")])),
      ),
    ).toStrictEqual(NO_DIFF);
  });

  it("连线两端带节点名字：新增看这一版、删除看上一版、条件变化先这一版；END、空名与解析不到回退 id", () => {
    // 编辑器手建的节点 id 是 node-<n>，用户认得的是名字
    const node = (id: string, name: string) => llm(id, { name });
    const prev = version(
      graph(
        [
          start,
          node("node-1", "写稿"),
          node("node-2", "审稿"),
          node("node-3", "发布"),
        ],
        [
          edge("start", "node-1"),
          edge("node-1", "node-2", "yes"),
          edge("node-2", "node-3"),
          edge("node-3", "END"),
          edge("node-1", "END", "no"),
        ],
      ),
    );
    // node-2 在这一版改了名；node-3 连同它的两条连线一起被删；node-4 新加；
    // node-5 新加、名字是空串
    const next = version(
      graph(
        [
          start,
          node("node-1", "写稿"),
          node("node-2", "复核"),
          node("node-4", "归档"),
          node("node-5", ""),
        ],
        [
          edge("start", "node-1"),
          edge("node-1", "node-2", "no"),
          edge("node-2", "node-4"),
          edge("node-4", "END"),
          edge("node-5", "END"),
        ],
      ),
    );
    expect(diffGraphVersions(prev, next)?.edges).toStrictEqual([
      // 条件变化：两端都从这一版解析——node-2 显示它新的名字
      {
        op: "changed",
        from: "node-1",
        to: "node-2",
        fromName: "写稿",
        toName: "复核",
        before: edge("node-1", "node-2", "yes"),
        after: edge("node-1", "node-2", "no"),
      },
      // 新增：从这一版解析
      {
        op: "added",
        from: "node-2",
        to: "node-4",
        fromName: "复核",
        toName: "归档",
        after: edge("node-2", "node-4"),
      },
      // 终点是 END：显示 END
      {
        op: "added",
        from: "node-4",
        to: "END",
        fromName: "归档",
        toName: "END",
        after: edge("node-4", "END"),
      },
      // 名字是空串：回退成 id
      {
        op: "added",
        from: "node-5",
        to: "END",
        fromName: "node-5",
        toName: "END",
        after: edge("node-5", "END"),
      },
      // 删除：从上一版解析——node-3 已经不在这一版里，名字只有上一版有；
      // node-2 显示它在上一版的名字
      {
        op: "removed",
        from: "node-2",
        to: "node-3",
        fromName: "审稿",
        toName: "发布",
        before: edge("node-2", "node-3"),
      },
      {
        op: "removed",
        from: "node-3",
        to: "END",
        fromName: "发布",
        toName: "END",
        before: edge("node-3", "END"),
      },
      {
        op: "removed",
        from: "node-1",
        to: "END",
        fromName: "写稿",
        toName: "END",
        before: edge("node-1", "END", "no"),
      },
    ]);

    // 条件变化的连线先看这一份、取不到再看上一份：b 已不在这一版的图里，名字
    // 只剩上一版有；解析不到（两份图里都没有这个 id）回退成 id
    const dangling = diffGraphVersions(
      version(
        graph(
          [start, node("a", "甲"), node("b", "乙")],
          [edge("start", "a"), edge("a", "b", "yes"), edge("b", "END")],
        ),
      ),
      version(
        graph(
          [start, node("a", "甲")],
          [edge("start", "a"), edge("a", "b", "no"), edge("a", "ghost")],
        ),
      ),
    );
    expect(
      dangling?.edges.map(({ op, fromName, toName }) => [op, fromName, toName]),
    ).toStrictEqual([
      ["changed", "甲", "乙"],
      ["added", "甲", "ghost"],
      ["removed", "乙", "END"],
    ]);
  });

  it("第 1 版返回 null；摘要的计数与差异条目数一致", () => {
    const prev = version(
      graph(
        [start, llm("a"), llm("b"), llm("c")],
        [
          edge("start", "a"),
          edge("a", "b", "yes"),
          edge("a", "c", "no"),
          edge("b", "END"),
          edge("c", "END"),
        ],
      ),
    );
    // 节点：加 2（d、e）、删 1（c）、改 1（a 的 prompt）；连线：改 1（a→b 的分支值
    // yes → no）——两个新节点各带进新连线（a→d、d→END、e→END），被删的 c 带走
    // 它的两条（a→c、c→END），所以连线是加 3、删 2、改 1；另改了名称
    const next = version(
      graph(
        [start, llm("a", { prompt: "q" }), llm("b"), llm("d"), llm("e")],
        [
          edge("start", "a"),
          edge("a", "b", "no"),
          edge("a", "d"),
          edge("b", "END"),
          edge("d", "END"),
          edge("e", "END"),
        ],
      ),
      "改名",
    );
    expect(diffGraphVersions(null, next)).toBeNull();

    const diff = diffGraphVersions(prev, next);
    if (diff === null) throw new Error("有上一版时不该返回 null");
    const summary = summarizeGraphVersionDiff(diff);
    // 逐项等于对应条目数
    expect(summary).toStrictEqual({
      nodesAdded: count(diff.nodes, "added"),
      nodesRemoved: count(diff.nodes, "removed"),
      nodesChanged: count(diff.nodes, "changed"),
      edgesAdded: count(diff.edges, "added"),
      edgesRemoved: count(diff.edges, "removed"),
      edgesChanged: count(diff.edges, "changed"),
      graphChanged: true,
    });
    expect(summary).toStrictEqual({
      nodesAdded: 2,
      nodesRemoved: 1,
      nodesChanged: 1,
      edgesAdded: 3,
      edgesRemoved: 2,
      edgesChanged: 1,
      graphChanged: true,
    });

    // 加 2 节点、删 1 节点、改 1 节点，加 1 连线、删 1 连线、改 1 连线，改名称：
    // 两份图比不出「加 2 节点只多 1 条连线」（每个新节点至少带进一条新连线），
    // 这份差异手搭——摘要逐项等于各 op 的条目数
    const handBuilt: GraphVersionDiff = {
      graph: [{ field: "name", before: "日报", after: "周报" }],
      nodes: [
        { op: "added", after: llm("d") },
        {
          op: "changed",
          id: "a",
          name: "a",
          fields: [{ field: "prompt", before: "p", after: "q" }],
        },
        { op: "added", after: llm("e") },
        { op: "removed", before: llm("c") },
      ],
      edges: [
        { op: "removed", from: "a", to: "c", before: edge("a", "c", "no") },
        { op: "added", from: "a", to: "d", after: edge("a", "d") },
        {
          op: "changed",
          from: "a",
          to: "b",
          before: edge("a", "b", "yes"),
          after: edge("a", "b", "no"),
        },
      ],
    };
    expect(summarizeGraphVersionDiff(handBuilt)).toStrictEqual({
      nodesAdded: 2,
      nodesRemoved: 1,
      nodesChanged: 1,
      edgesAdded: 1,
      edgesRemoved: 1,
      edgesChanged: 1,
      graphChanged: true,
    });

    // 全空的差异：计数全零、graphChanged 为假
    expect(
      summarizeGraphVersionDiff({ graph: [], nodes: [], edges: [] }),
    ).toStrictEqual({
      nodesAdded: 0,
      nodesRemoved: 0,
      nodesChanged: 0,
      edgesAdded: 0,
      edgesRemoved: 0,
      edgesChanged: 0,
      graphChanged: false,
    });
  });

  it("canonicalJsonValue：键序无关、数组保序、undefined 丢弃", () => {
    // 键按字典序（嵌套的对象也一样）、无空白
    expect(canonicalJsonValue({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(
      '{"a":[2,{"c":4,"d":3}],"b":1}',
    );
    // 键序无关：键序不同的两个值规范形相同
    expect(canonicalJsonValue({ a: [2, { c: 4, d: 3 }], b: 1 })).toBe(
      '{"a":[2,{"c":4,"d":3}],"b":1}',
    );
    // 数组保序：不排
    expect(canonicalJsonValue([3, 1, 2])).toBe("[3,1,2]");
    // undefined 丢弃：值为 undefined 的键不出（null 与空串照留）
    expect(canonicalJsonValue({ a: undefined, b: null, c: "" })).toBe(
      '{"b":null,"c":""}',
    );
    // 顶层 undefined 没有 JSON 形态：给字符串 undefined——与任何 JSON 值都不撞
    // （字符串 "undefined" 的规范形带引号），也不与 null 相同
    expect(canonicalJsonValue(undefined)).toBe("undefined");
    expect(canonicalJsonValue("undefined")).toBe('"undefined"');
    expect(canonicalJsonValue(null)).toBe("null");
  });
});
