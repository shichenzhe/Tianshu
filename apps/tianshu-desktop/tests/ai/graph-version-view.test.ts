/**
 * 工作流版本历史的展示纯函数（lib/graph-version-view.ts）。真实 i18n（zh-CN）据成品
 * 文案断言，en-US 另取一个固定语言的 t 各断言一条——同时证明
 * chat:orchestration.versions.* 一组的键在两份语言文件里都登记了。
 * - 查询键挂在 ["orchestration"] 前缀下（图变更的失效会带着刷新）。
 * - 摘要一句话：节点三类 → 连线三类 → 图信息，只出非零的；各段用 summary.sep 连；
 *   全零出「没有变化」。图信息那一段只有「变没变」（GraphVersionSummary 的
 *   graphChanged 是布尔、不带变了哪些字段），所以 fields 位置出的是这一类的名字
 *   「图信息」；具体改了哪个字段在右栏差异的「图信息」一段里看。
 * - 带 {{n}} 的键不走复数形式（两份语言文件的键集合必须相同）：英文摘要是数中立的
 *   措辞（"Added {{n}} node(s)"，uitest 版本差异的先例）。
 * - 文案键：表里的 56 个键在 zh-CN 与 en-US 都是非空字符串，orchestration.versions
 *   下两份语言的键集合相同、且恰好是表里的那些键。
 */
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import i18n from "../../src-react/i18n";
import zh from "../../src-react/i18n/locales/zh-CN/chat.json";
import en from "../../src-react/i18n/locales/en-US/chat.json";
import { mapIpcError } from "../../src-react/domains/ai/chat/lib/error-message";
import type { GraphVersionSummary } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import {
  clipDiffValue,
  describeInputSchemaChange,
  describeVersionSummary,
  graphVersionKey,
  graphVersionsKey,
  mapRestoreError,
  shouldRefreshAfterRestoreError,
  versionSourceKey,
} from "../../src-react/domains/ai/orchestration/lib/graph-version-view";

const t: TFunction = i18n.getFixedT("zh-CN");

/** 全零摘要，按需覆盖 */
function summary(
  patch: Partial<GraphVersionSummary> = {},
): GraphVersionSummary {
  return {
    nodesAdded: 0,
    nodesRemoved: 0,
    nodesChanged: 0,
    edgesAdded: 0,
    edgesRemoved: 0,
    edgesChanged: 0,
    graphChanged: false,
    ...patch,
  };
}

/** Electron invoke 拒绝时渲染层拿到的 message（preload 的 invoke 直通不剥壳） */
const invokeRejected = (message: string) =>
  new Error(`Error invoking remote method 'x': Error: ${message}`);

describe("查询键", () => {
  it("两个查询键", () => {
    expect(graphVersionsKey(7)).toEqual(["orchestration", "versions", 7]);
    expect(graphVersionKey(7, 12)).toEqual(["orchestration", "version", 7, 12]);
  });
});

describe("文案 key 的拼接", () => {
  it("versionSourceKey：chat:orchestration.versions.source.<source>，五个来源都有译文", () => {
    expect(versionSourceKey("human")).toBe(
      "chat:orchestration.versions.source.human",
    );
    expect(
      (["human", "ai", "tool", "import", "rollback"] as const).map((source) =>
        t(versionSourceKey(source)),
      ),
    ).toEqual(["手工保存", "AI 编排", "对话中的助手", "导入", "恢复"]);
  });
});

describe("describeVersionSummary", () => {
  it("摘要一句话：只出非零的，次序是节点、连线、图信息；全零是「没有变化」", () => {
    // 只出非零的：没有删除节点那一段；图信息跟在最后
    expect(
      describeVersionSummary(
        t,
        summary({ nodesAdded: 2, nodesChanged: 1, graphChanged: true }),
      ),
    ).toBe("新增 2 个节点，修改 1 个节点，改了图信息");
    // 七类都有：节点（新增、删除、修改）→ 连线（新增、删除、条件变化）→ 图信息
    expect(
      describeVersionSummary(
        t,
        summary({
          nodesAdded: 2,
          nodesRemoved: 1,
          nodesChanged: 3,
          edgesAdded: 1,
          edgesRemoved: 2,
          edgesChanged: 4,
          graphChanged: true,
        }),
      ),
    ).toBe(
      "新增 2 个节点，删除 1 个节点，修改 3 个节点，新增 1 条连线，删除 2 条连线，4 条连线条件变化，改了图信息",
    );
    // 只有一段：句子不以分隔符开头
    expect(describeVersionSummary(t, summary({ edgesRemoved: 1 }))).toBe(
      "删除 1 条连线",
    );
    expect(describeVersionSummary(t, summary({ graphChanged: true }))).toBe(
      "改了图信息",
    );
    // 全零
    expect(describeVersionSummary(t, summary())).toBe("没有变化");
    // en-US 一条：分隔符是逗号加空格；数中立、句中不大写
    const enUs: TFunction = i18n.getFixedT("en-US");
    expect(
      describeVersionSummary(
        enUs,
        summary({ nodesAdded: 2, nodesChanged: 1, graphChanged: true }),
      ),
    ).toBe("Added 2 node(s), Changed 1 node(s), Edited graph info");
  });

  it("en-US 带 {{n}} 的键是数中立的措辞：1 与 2 都是 node(s)；连线三类；全零 No changes", () => {
    const enUs: TFunction = i18n.getFixedT("en-US");
    expect(describeVersionSummary(enUs, summary({ nodesAdded: 1 }))).toBe(
      "Added 1 node(s)",
    );
    expect(describeVersionSummary(enUs, summary({ nodesAdded: 2 }))).toBe(
      "Added 2 node(s)",
    );
    expect(describeVersionSummary(enUs, summary({ nodesRemoved: 1 }))).toBe(
      "Removed 1 node(s)",
    );
    expect(describeVersionSummary(enUs, summary({ nodesChanged: 1 }))).toBe(
      "Changed 1 node(s)",
    );
    expect(describeVersionSummary(enUs, summary({ edgesAdded: 1 }))).toBe(
      "Added 1 connection(s)",
    );
    expect(describeVersionSummary(enUs, summary({ edgesRemoved: 1 }))).toBe(
      "Removed 1 connection(s)",
    );
    expect(describeVersionSummary(enUs, summary({ edgesChanged: 1 }))).toBe(
      "Changed condition on 1 connection(s)",
    );
    expect(describeVersionSummary(enUs, summary())).toBe("No changes");
  });
});

describe("clipDiffValue", () => {
  it("clipDiffValue：短值原样；长值留首尾；没有内容的值（undefined / null / 空串）显示占位", () => {
    // 短值：单行 JSON（字符串带引号；对象不带空白；换行转义）
    expect(clipDiffValue(3)).toBe("3");
    expect(clipDiffValue("abc")).toBe('"abc"');
    expect(clipDiffValue({ b: 1, a: [1, 2] })).toBe('{"b":1,"a":[1,2]}');
    expect(clipDiffValue("两行\n文本")).toBe('"两行\\n文本"');
    // 长度恰好是上限：不截
    expect(clipDiffValue(12345, 5)).toBe("12345");
    // 长值：留首尾、中间省略号；上限奇数时首 ceil 尾 floor
    expect(clipDiffValue(123456, 5)).toBe("123…56");
    expect(clipDiffValue(["head", "tail"], 12)).toBe('["head…tail"]');
    expect(clipDiffValue(["head", "tail"], 10)).toBe('["hea…ail"]');
    expect(clipDiffValue("x".repeat(20), 10)).toBe('"xxxx…xxxx"');
    // 缺省上限 80 个字符：留首尾各 40
    const clipped = clipDiffValue("x".repeat(500));
    expect(clipped).toHaveLength(81);
    expect(clipped.startsWith('"xxxx')).toBe(true);
    expect(clipped.endsWith('xxxx"')).toBe(true);
    // 没有内容的值显示占位：描述从 null 变成有字时，改前那一头是「—」不是 null
    expect(clipDiffValue(undefined)).toBe("—");
    expect(clipDiffValue(null)).toBe("—");
    expect(clipDiffValue("")).toBe("—");
    expect(clipDiffValue(() => 1)).toBe("—");
  });

  it("截断不切在代理对中间：切点落在 emoji 上时退 / 进一个码元，两边都不剩半个", () => {
    const emoji = "😀";
    // 单独的代理码元（半个 emoji）
    const loneSurrogate =
      /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    // 显示文本是带引号的 JSON 串：首 40 尾 40。两个 emoji 分别摆在首尾两个切点上
    // （文本下标 39–40 与 61–62）——头部切点前一个码元是高代理，退一个；尾部切点上
    // 是低代理，进一个：emoji 整个不出现，结果里没有任何代理码元
    const onCut = clipDiffValue(
      "a".repeat(38) + emoji + "b".repeat(20) + emoji + "c".repeat(38),
    );
    expect(onCut).toBe(`"${"a".repeat(38)}…${"c".repeat(38)}"`);
    expect(loneSurrogate.test(onCut)).toBe(false);
    // 对照：emoji 不在切点上（各往里一个码元）时整段留着
    const inside = clipDiffValue(
      "a".repeat(37) + emoji + "b".repeat(20) + emoji + "c".repeat(37),
    );
    expect(inside).toBe(
      `"${"a".repeat(37)}${emoji}…${emoji}${"c".repeat(37)}"`,
    );
    expect(loneSurrogate.test(inside)).toBe(false);
  });
});

describe("describeInputSchemaChange", () => {
  it("describeInputSchemaChange：新增 / 删除 / 改动三组键", () => {
    expect(
      describeInputSchemaChange(
        {
          kept: { type: "string" },
          gone: { type: "number" },
          edited: { type: "string", required: true },
        },
        {
          kept: { type: "string" },
          added: { type: "boolean" },
          edited: { type: "string", required: false },
        },
      ),
    ).toEqual({ added: ["added"], removed: ["gone"], changed: ["edited"] });
  });

  it("规范形比：键序不同不算改；缺 required 与 required: true 算改（与 core 的差异同口径）", () => {
    expect(
      describeInputSchemaChange(
        { q: { type: "string", required: true } },
        { q: { required: true, type: "string" } },
      ),
    ).toEqual({ added: [], removed: [], changed: [] });
    expect(
      describeInputSchemaChange(
        { q: { type: "string" } },
        { q: { type: "string", required: true } },
      ),
    ).toEqual({ added: [], removed: [], changed: ["q"] });
    // 旧写法的字符串简写与对象写法规范形不同：算改
    expect(
      describeInputSchemaChange(
        { topic: "string" },
        { topic: { type: "string" } },
      ).changed,
    ).toEqual(["topic"]);
  });

  it("不是对象的 inputSchema 当空：全算新增 / 全算删除；三组照各自对象的键序", () => {
    expect(
      describeInputSchemaChange(undefined, { a: { type: "string" } }),
    ).toEqual({ added: ["a"], removed: [], changed: [] });
    expect(describeInputSchemaChange({ a: { type: "string" } }, null)).toEqual({
      added: [],
      removed: ["a"],
      changed: [],
    });
    expect(describeInputSchemaChange("legacy", [])).toEqual({
      added: [],
      removed: [],
      changed: [],
    });
    expect(
      describeInputSchemaChange(
        { z: { type: "string" }, a: { type: "number" } },
        { b: { type: "string" }, y: { type: "number" } },
      ),
    ).toEqual({ added: ["b", "y"], removed: ["z", "a"], changed: [] });
  });
});

describe("mapRestoreError / shouldRefreshAfterRestoreError", () => {
  it("mapRestoreError：冲突、校验不通过、版本已不在各一句，其余是通用映射", () => {
    // 冲突（去壳后匹配）：专用的那一句——保存冲突那句的结尾是「再次保存」，恢复撞上
    // 冲突后要做的是重新选择再恢复
    expect(mapRestoreError(invokeRejected("VERSION_CONFLICT"), t)).toBe(
      "工作流已在其他位置被修改，已为你重新加载最新版本，请重新选择要恢复的版本再试。",
    );
    // 快照过不了校验：只认前缀，错误码清单不进文案
    expect(mapRestoreError(new Error("GRAPH_VERSION_INVALID:schema"), t)).toBe(
      "这一版的内容按现在的规则校验不通过，恢复不了",
    );
    expect(
      mapRestoreError(
        invokeRejected("GRAPH_VERSION_INVALID:uniqueEntry,danglingEdge"),
        t,
      ),
    ).toBe("这一版的内容按现在的规则校验不通过，恢复不了");
    // 版本已不在
    expect(mapRestoreError(invokeRejected("GRAPH_VERSION_NOT_FOUND"), t)).toBe(
      "这一版已不在了，列表已刷新",
    );
    // 其余交 mapIpcError：归属校验失败的原样透传；业务码照 chat:errors 映射
    expect(mapRestoreError(new Error("graph 7 not found"), t)).toBe(
      "graph 7 not found",
    );
    expect(mapRestoreError(invokeRejected("SESSION_NOT_FOUND"), t)).toBe(
      mapIpcError(new Error("SESSION_NOT_FOUND")),
    );
    expect(mapRestoreError(new Error("SESSION_NOT_FOUND"), t)).not.toBe(
      "SESSION_NOT_FOUND",
    );
  });

  it("shouldRefreshAfterRestoreError：冲突与版本已不在为真", () => {
    expect(shouldRefreshAfterRestoreError(new Error("VERSION_CONFLICT"))).toBe(
      true,
    );
    expect(
      shouldRefreshAfterRestoreError(invokeRejected("GRAPH_VERSION_NOT_FOUND")),
    ).toBe(true);
    // 校验不通过、其余错误：不失效
    expect(
      shouldRefreshAfterRestoreError(new Error("GRAPH_VERSION_INVALID:schema")),
    ).toBe(false);
    expect(shouldRefreshAfterRestoreError(new Error("graph 7 not found"))).toBe(
      false,
    );
    expect(shouldRefreshAfterRestoreError(undefined)).toBe(false);
  });
});

/** 表里的 56 个键（点路径） */
const KEYS: readonly string[] = [
  "open",
  "title",
  "loading",
  "loadFailed",
  "empty",
  "versionLabel",
  "current",
  "noSummary",
  "first",
  "noCompare",
  "noPrevKept",
  "detailFailed",
  "versionGone",
  "restore",
  "restoreLatest",
  "restoreSaveFirst",
  "restoreTitle",
  "restoreBody",
  "restoreConfirm",
  "restored",
  "restoreInvalid",
  "restoreConflict",
  "changeRow",
  "edgeLine",
  "source.human",
  "source.ai",
  "source.tool",
  "source.import",
  "source.rollback",
  "summary.nodesAdded",
  "summary.nodesRemoved",
  "summary.nodesChanged",
  "summary.edgesAdded",
  "summary.edgesRemoved",
  "summary.edgesChanged",
  "summary.graph",
  "summary.none",
  "summary.sep",
  "summary.listSep",
  "field.name",
  "field.description",
  "field.inputSchema",
  "field.endPosition",
  "diff.graphTitle",
  "diff.nodesTitle",
  "diff.edgesTitle",
  "diff.added",
  "diff.removed",
  "diff.changed",
  "diff.edgeAdded",
  "diff.edgeRemoved",
  "diff.edgeChanged",
  "diff.inputsAdded",
  "diff.inputsRemoved",
  "diff.inputsChanged",
  "diff.none",
];

/** 叶子的点路径清单（每层按字典序），用来深比较两份语言文件的键集合 */
function flatten(tree: unknown, prefix = ""): string[] {
  if (tree === null || typeof tree !== "object") {
    return [prefix];
  }
  return Object.keys(tree)
    .sort()
    .flatMap((key) =>
      flatten(
        (tree as Record<string, unknown>)[key],
        prefix ? `${prefix}.${key}` : key,
      ),
    );
}

/** 按点路径取值 */
function at(tree: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      tree,
    );
}

describe("文案键", () => {
  it("文案键：表中每个键在 zh-CN 与 en-US 都是非空字符串，orchestration.versions 下两份语言的键集合相同", () => {
    const zhTree: unknown = (zh.orchestration as Record<string, unknown>)
      .versions;
    const enTree: unknown = (en.orchestration as Record<string, unknown>)
      .versions;
    // 深比较键集合：两份语言相同，且恰好是表里的那些键（不多不少）
    const zhKeys = flatten(zhTree);
    expect([...flatten(enTree)].sort()).toEqual([...zhKeys].sort());
    expect([...zhKeys].sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(typeof at(zhTree, key), `zh-CN ${key}`).toBe("string");
      expect(at(zhTree, key), `zh-CN ${key}`).not.toBe("");
      expect(typeof at(enTree, key), `en-US ${key}`).toBe("string");
      expect(at(enTree, key), `en-US ${key}`).not.toBe("");
    }
  });
});
