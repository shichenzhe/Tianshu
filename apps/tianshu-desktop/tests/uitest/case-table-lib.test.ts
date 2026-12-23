/**
 * 用例表格纯函数库（DR 批1 Task 9，lib/case-table.ts；规格 DR10、DR14–DR17）：
 * 目录范围、筛选、排序、统计条计数与目录树组装。Review Focus 3 / 5 钉在此：
 * 用例的目录已不存在时落在「未分组」不丢；搜索去首尾空格、不分大小写。
 * isPublished / toPriority 两个判定（表格徽标、两个「仅」筛选、下拉初值
 * 共用；DR 批1 终审修复 B16 收进这里）另有直测。
 */
import { describe, expect, it } from "vitest";
import type {
  UitestCaseRow,
  UitestCaseRunStat,
  UitestFolderRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  DEFAULT_CASE_LIST_QUERY,
  toCaseFilter,
} from "../../src-react/domains/ai/uitest/lib/case-list-route";
import {
  DEFAULT_CASE_SORT,
  PRIORITY_OPTIONS,
  allTags,
  buildFolderTree,
  caseTags,
  filterCases,
  folderAndDescendantIds,
  isPublished,
  matchesChip,
  scopeCases,
  sortCases,
  summarizeCases,
  toPriority,
  type CaseFilter,
} from "../../src-react/domains/ai/uitest/lib/case-table";

// 空筛选夹具（DR 批4 修复波 C1-3：源码里的 EMPTY_CASE_FILTER 已删，筛选随地址走，
// 空筛选 = 缺省视图折算出来的那一份；使用方展开后覆盖，不要就地改它的数组）
const NO_FILTER: CaseFilter = toCaseFilter(DEFAULT_CASE_LIST_QUERY);

// 纯 .ts 测试不引 case-table-test-utils（那边带 Radix 交互桩与 DOM 工具）：
// 这里自带一份 folder() 夹具，与它的同名导出逐字相同
function folder(id: number, parentId: number, name: string): UitestFolderRow {
  return {
    id,
    userId: 1,
    workspaceId: 7,
    parentId,
    name,
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
  };
}

function row(
  id: number,
  folderId: number | null,
  overrides: Partial<UitestCaseRow> = {},
): UitestCaseRow {
  return {
    id,
    userId: 1,
    workspaceId: 7,
    name: `用例 ${id}`,
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastRunAt: null,
    folderId,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    ...overrides,
  };
}

const ids = (rows: UitestCaseRow[]) => rows.map((r) => r.id);
const NO_STATS: ReadonlyMap<number, UitestCaseRunStat> = new Map();

describe("scopeCases", () => {
  it("scopeCases：选中目录含子目录；「未分组」含目录已不存在的用例", () => {
    const folders = [
      folder(1, 0, "A"),
      folder(2, 1, "A1"),
      folder(3, 2, "A1a"),
    ];
    const rows = [row(1, 1), row(2, 2), row(3, 3), row(4, null), row(5, 99)];
    expect(ids(scopeCases(rows, folders, 1))).toEqual([1, 2, 3]);
    expect(ids(scopeCases(rows, folders, "none"))).toEqual([4, 5]);
    expect(ids(scopeCases(rows, folders, "all"))).toEqual([1, 2, 3, 4, 5]);
  });

  it("返回新数组，不改入参；选中子目录不含兄弟目录与上级", () => {
    const folders = [folder(1, 0, "A"), folder(2, 1, "A1"), folder(3, 1, "A2")];
    const rows = [row(1, 1), row(2, 2), row(3, 3)];
    const all = scopeCases(rows, folders, "all");
    expect(all).not.toBe(rows);
    expect(ids(all)).toEqual([1, 2, 3]);
    expect(ids(scopeCases(rows, folders, 2))).toEqual([2]);
  });
});

describe("filterCases", () => {
  it("filterCases：搜索去首尾空格、不分大小写，匹配名称/入口地址/标签/描述", () => {
    const rows = [
      row(1, null, {
        name: "Login 冒烟",
        baseUrl: "https://a.test",
        tagsJson: '["Smoke"]',
        description: "登录后检查",
      }),
      row(2, null, { name: "表单", baseUrl: "https://b.test" }),
    ];
    expect(
      ids(filterCases(rows, { ...NO_FILTER, search: "  login " })),
    ).toEqual([1]);
    expect(ids(filterCases(rows, { ...NO_FILTER, search: "A.TEST" }))).toEqual([
      1,
    ]);
    expect(ids(filterCases(rows, { ...NO_FILTER, search: "smoke" }))).toEqual([
      1,
    ]);
    expect(ids(filterCases(rows, { ...NO_FILTER, search: "检查" }))).toEqual([
      1,
    ]);
  });

  it("filterCases：优先级、标签、仅团队只读、仅私有四个条件", () => {
    const rows = [
      row(1, null, { priority: 0, tagsJson: '["冒烟"]' }),
      row(2, null, { priority: null, centralId: "c-1", tagsJson: '["回归"]' }),
      row(3, null, { priority: 2 }),
    ];
    expect(
      ids(filterCases(rows, { ...NO_FILTER, priorities: [0, 2] })),
    ).toEqual([1, 3]);
    expect(ids(filterCases(rows, { ...NO_FILTER, tags: ["回归"] }))).toEqual([
      2,
    ]);
    expect(ids(filterCases(rows, { ...NO_FILTER, onlyTeam: true }))).toEqual([
      2,
    ]);
    expect(ids(filterCases(rows, { ...NO_FILTER, onlyPrivate: true }))).toEqual(
      [1, 3],
    );
  });

  it("空筛选放过全部行；空搜索串匹配一切（含字段全空的行）", () => {
    const rows = [row(1, null), row(2, 3, { priority: 1 })];
    expect(ids(filterCases(rows, NO_FILTER))).toEqual([1, 2]);
    expect(ids(filterCases(rows, { ...NO_FILTER, search: "   " }))).toEqual([
      1, 2,
    ]);
  });

  it("多个条件同时给时取交集", () => {
    const rows = [
      row(1, null, { name: "登录冒烟", priority: 0, tagsJson: '["冒烟"]' }),
      row(2, null, { name: "登录回归", priority: 1, tagsJson: '["冒烟"]' }),
      row(3, null, { name: "下单冒烟", priority: 0, tagsJson: '["冒烟"]' }),
    ];
    expect(
      ids(
        filterCases(rows, {
          ...NO_FILTER,
          search: "登录",
          priorities: [0],
        }),
      ),
    ).toEqual([1]);
  });

  it("标签多选命中任一（带所选标签里的任意一个就留）；行里的标签去首尾空格后比对，坏 JSON 当没有标签", () => {
    const rows = [
      row(1, null, { tagsJson: '["冒烟", "回归"]' }),
      row(2, null, { tagsJson: '["回归"]' }),
      row(3, null, { tagsJson: '[" 回归 "]' }),
      row(4, null, { tagsJson: "not json" }),
      row(5, null, { tagsJson: '["支付"]' }),
    ];
    // 与同页的优先级多选同为「命中任一」：勾了「冒烟」「回归」，带其中任何一个的都留
    expect(
      ids(filterCases(rows, { ...NO_FILTER, tags: ["冒烟", "回归"] })),
    ).toEqual([1, 2, 3]);
    expect(ids(filterCases(rows, { ...NO_FILTER, tags: ["回归"] }))).toEqual([
      1, 2, 3,
    ]);
    expect(ids(filterCases(rows, { ...NO_FILTER, tags: ["冒烟"] }))).toEqual([
      1,
    ]);
  });
});

describe("sortCases：名称、优先级（P0 在前、未设置最后）、步骤数、最近结果（失败在前、未运行最后）、最近运行（新的在前）；空值恒在最后", () => {
  it("名称：降序 Z→A、升序 A→Z", () => {
    const rows = [
      row(1, null, { name: "b" }),
      row(2, null, { name: "a" }),
      row(3, null, { name: "c" }),
    ];
    expect(
      ids(sortCases(rows, { key: "name", dir: "desc" }, NO_STATS)),
    ).toEqual([3, 1, 2]);
    expect(ids(sortCases(rows, { key: "name", dir: "asc" }, NO_STATS))).toEqual(
      [2, 1, 3],
    );
  });

  it("优先级：P0 在前、未设置最后；升序翻转非空部分，未设置仍在最后", () => {
    const rows = [
      row(1, null, { priority: 2 }),
      row(2, null, { priority: null }),
      row(3, null, { priority: 0 }),
      row(4, null),
      row(5, null, { priority: 1 }),
    ];
    expect(
      ids(sortCases(rows, { key: "priority", dir: "desc" }, NO_STATS)),
    ).toEqual([3, 5, 1, 2, 4]);
    expect(
      ids(sortCases(rows, { key: "priority", dir: "asc" }, NO_STATS)),
    ).toEqual([1, 5, 3, 2, 4]);
  });

  it("步骤数：多的在前；解析不了的 stepsJson 计 0 步", () => {
    const rows = [
      row(1, null),
      row(2, null, {
        stepsJson: '[{"kind":"goto","url":"/a"},{"kind":"goto","url":"/b"}]',
      }),
      row(3, null, { stepsJson: '[{"kind":"goto","url":"/c"}]' }),
      row(4, null, { stepsJson: "{ bad json" }),
    ];
    expect(
      ids(sortCases(rows, { key: "steps", dir: "desc" }, NO_STATS)),
    ).toEqual([2, 3, 1, 4]);
    expect(
      ids(sortCases(rows, { key: "steps", dir: "asc" }, NO_STATS)),
    ).toEqual([1, 4, 3, 2]);
  });

  it("最近结果：失败与异常在前、未运行最后；升序翻转，未运行仍在最后", () => {
    const rows = [
      row(1, null, { lastRunStatus: "passed" }),
      row(2, null, { lastRunStatus: null }),
      row(3, null, { lastRunStatus: "failed" }),
      row(4, null, { lastRunStatus: "error" }),
      row(5, null),
      row(6, null, { lastRunStatus: "passed" }),
    ];
    expect(
      ids(sortCases(rows, { key: "lastStatus", dir: "desc" }, NO_STATS)),
    ).toEqual([3, 4, 1, 6, 2, 5]);
    // 升序：通过的组翻到前面；失败与异常同属「没通过」一组，组内保持入参先后
    expect(
      ids(sortCases(rows, { key: "lastStatus", dir: "asc" }, NO_STATS)),
    ).toEqual([1, 6, 3, 4, 2, 5]);
  });

  it("最近运行：新的在前；从未运行的最后，升序也如此", () => {
    const rows = [
      row(1, null, { lastRunAt: "2026-12-01T00:00:00.000Z" }),
      row(2, null, { lastRunAt: null }),
      row(3, null, { lastRunAt: "2026-12-03T00:00:00.000Z" }),
      row(4, null, { lastRunAt: "2026-12-02T00:00:00.000Z" }),
    ];
    expect(
      ids(sortCases(rows, { key: "lastRunAt", dir: "desc" }, NO_STATS)),
    ).toEqual([3, 4, 1, 2]);
    expect(
      ids(sortCases(rows, { key: "lastRunAt", dir: "asc" }, NO_STATS)),
    ).toEqual([1, 4, 3, 2]);
  });

  it("default（缺省）：沿用入参顺序（最近编辑在前），方向不起作用；排序不改动入参数组", () => {
    const rows = [row(2, null), row(1, null), row(3, null)];
    expect(DEFAULT_CASE_SORT).toEqual({ key: "default", dir: "desc" });
    expect(ids(sortCases(rows, DEFAULT_CASE_SORT, NO_STATS))).toEqual([
      2, 1, 3,
    ]);
    expect(
      ids(sortCases(rows, { key: "default", dir: "asc" }, NO_STATS)),
    ).toEqual([2, 1, 3]);
    expect(ids(sortCases(rows, { key: "name", dir: "asc" }, NO_STATS))).toEqual(
      [1, 2, 3],
    );
    expect(ids(rows)).toEqual([2, 1, 3]);
  });

  it("PRIORITY_OPTIONS 是 P0–P3", () => {
    expect(PRIORITY_OPTIONS).toEqual([0, 1, 2, 3]);
  });
});

describe("summarizeCases / matchesChip", () => {
  it("summarizeCases / matchesChip：通过、失败含异常、运行中、未运行、不稳定", () => {
    const rows = [
      row(1, null, { lastRunStatus: "passed" }),
      row(2, null, { lastRunStatus: "failed" }),
      row(3, null, { lastRunStatus: "error" }),
      row(4, null),
      row(5, null, { lastRunStatus: "passed" }),
    ];
    const stats = new Map<number, UitestCaseRunStat>([
      [
        5,
        {
          caseId: 5,
          statuses: ["passed", "failed"],
          lastDurationMs: null,
          flaky: true,
        },
      ],
    ]);
    expect(summarizeCases(rows, stats, [1])).toEqual({
      total: 5,
      passed: 2,
      failed: 2,
      running: 1,
      never: 1,
      flaky: 1,
    });
    expect(
      ids(rows.filter((r) => matchesChip(r, "failed", stats, [1]))),
    ).toEqual([2, 3]);
    expect(
      ids(rows.filter((r) => matchesChip(r, "never", stats, [1]))),
    ).toEqual([4]);
    expect(
      ids(rows.filter((r) => matchesChip(r, "flaky", stats, [1]))),
    ).toEqual([5]);
  });

  it("每个计数等于点同一格后留下的行数（计数与过滤同源）", () => {
    const rows = [
      row(1, null, { lastRunStatus: "passed" }),
      row(2, null, { lastRunStatus: "failed" }),
      // 从未跑完、此刻第一次在跑：按最近一次跑完的运行算仍是「未运行」，同时算「运行中」
      row(3, null),
      row(4, null, { lastRunStatus: "passed" }),
    ];
    const stats = new Map<number, UitestCaseRunStat>([
      [
        2,
        {
          caseId: 2,
          statuses: ["failed", "passed"],
          lastDurationMs: 900,
          flaky: true,
        },
      ],
    ]);
    const runningCaseIds = [1, 3];
    const summary = summarizeCases(rows, stats, runningCaseIds);
    expect(summary).toEqual({
      total: 4,
      passed: 2,
      failed: 1,
      running: 2,
      never: 1,
      flaky: 1,
    });
    for (const chip of [
      "all",
      "passed",
      "failed",
      "running",
      "never",
      "flaky",
    ] as const) {
      const matched = rows.filter((r) =>
        matchesChip(r, chip, stats, runningCaseIds),
      );
      expect(matched.length, chip).toBe(
        chip === "all" ? summary.total : summary[chip],
      );
    }
    expect(
      ids(rows.filter((r) => matchesChip(r, "running", stats, runningCaseIds))),
    ).toEqual([1, 3]);
  });
});

describe("buildFolderTree / folderAndDescendantIds / allTags", () => {
  it("buildFolderTree / folderAndDescendantIds / allTags", () => {
    const folders = [
      folder(2, 1, "B"),
      folder(1, 0, "A"),
      folder(3, 0, "C"),
      folder(4, 1, "A2"),
      folder(5, 99, "孤儿"),
    ];
    const tree = buildFolderTree(folders);
    // 父目录不存在的目录当根处理：「孤儿」的上级 99 不在列表里，所以它也是根。
    // 中英文名的先后随系统排序规则而变，这里只断言根的集合（名称排序见下一条）
    expect(tree.map((n) => n.folder.id).sort()).toEqual([1, 3, 5]);
    const a = tree.find((n) => n.folder.id === 1)!;
    expect(a.children.map((n) => n.folder.id)).toEqual([4, 2]); // 同级按名称：A2 在 B 前
    expect(folderAndDescendantIds(folders, 1)).toEqual([1, 2, 4]); // 含自身
    expect(
      allTags([
        row(1, null, { tagsJson: '["b","a"]' }),
        row(2, null, { tagsJson: '["a"," c "]' }),
      ]),
    ).toEqual(["a", "b", "c"]);
  });

  it("根与同级都按名称排序", () => {
    const tree = buildFolderTree([
      folder(1, 0, "z"),
      folder(2, 0, "m"),
      folder(3, 1, "b"),
      folder(4, 1, "a"),
    ]);
    expect(tree.map((n) => n.folder.id)).toEqual([2, 1]);
    expect(tree[1]!.children.map((n) => n.folder.id)).toEqual([4, 3]);
  });

  it("成环的目录（数据异常）每个都当根露出，不死循环；folderAndDescendantIds 沿环只走一次", () => {
    const folders = [folder(1, 2, "A"), folder(2, 1, "B"), folder(3, 0, "C")];
    const tree = buildFolderTree(folders);
    expect(tree.map((n) => n.folder.id)).toEqual([1, 2, 3]);
    expect(tree.every((n) => n.children.length === 0)).toBe(true);
    expect(folderAndDescendantIds(folders, 1)).toEqual([1, 2]);
  });

  it("上级指向自己的目录当根；空列表得空树", () => {
    expect(
      buildFolderTree([folder(1, 1, "A")]).map((n) => n.folder.id),
    ).toEqual([1]);
    expect(buildFolderTree([])).toEqual([]);
    expect(folderAndDescendantIds([], 7)).toEqual([7]);
  });

  it("allTags：坏 JSON、非字符串项与空标签都不进结果", () => {
    expect(
      allTags([
        row(1, null, { tagsJson: "not json" }),
        row(2, null, { tagsJson: '["a", 3, null, " ", ""]' }),
        row(3, null, { tagsJson: null }),
      ]),
    ).toEqual(["a"]);
  });
});

describe("isPublished / toPriority / caseTags（表格徽标、两个「仅」筛选、搜索与下拉共用的判定）", () => {
  it("isPublished：centralId 非空串才算已发布；null 与空串都算未发布——两个「仅」筛选与它同口径", () => {
    const rows = [
      row(1, null, { centralId: "c-1" }),
      row(2, null, { centralId: "" }),
      row(3, null, { centralId: null }),
    ];
    expect(rows.map((r) => isPublished(r))).toEqual([true, false, false]);
    expect(ids(filterCases(rows, { ...NO_FILTER, onlyTeam: true }))).toEqual([
      1,
    ]);
    expect(ids(filterCases(rows, { ...NO_FILTER, onlyPrivate: true }))).toEqual(
      [2, 3],
    );
  });

  it("toPriority：行上的优先级列（number | null）→ 下拉取值；0–3 之外（未设置、异常值）都当未设置", () => {
    const values: Array<number | null> = [0, 1, 2, 3, null, 4, -1];
    expect(values.map((value) => toPriority(value))).toEqual([
      0,
      1,
      2,
      3,
      null,
      null,
      null,
    ]);
  });

  it("caseTags：去首尾空格、去空项、去重（重复标签只出一个徽标）；坏 JSON 当没有标签", () => {
    expect(
      caseTags(row(1, null, { tagsJson: '["冒烟", " 冒烟 ", " 核心", ""]' })),
    ).toEqual(["冒烟", "核心"]);
    expect(caseTags(row(2, null, { tagsJson: "not json" }))).toEqual([]);
    expect(caseTags(row(3, null, { tagsJson: null }))).toEqual([]);
  });
});
