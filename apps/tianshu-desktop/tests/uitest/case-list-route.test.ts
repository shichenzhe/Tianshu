/**
 * 用例页地址的纯函数库（DR 批4 Task 12，lib/case-list-route.ts；规格 DR2、DR14–DR17、
 * DR21，裁定 B4-29 / B4-30）：地址 /module/ai/uitest/cases 上七个键（folder / status /
 * q / priority / tag / team / private / sort）的读与写，以及点一次表头之后的排序。
 * - 读：缺的、不认识的取值一律回落缺省、不抛（URL 可以被手改）；目录 id 只认十进制
 *   正整数；搜索词与标签去首尾空格，空标签丢掉。
 * - 写：等于缺省值的键不写，键序固定（地址稳定，测试与链接才好比）；与读互逆。
 * - nextSort：换一列取它的起始方向；同一列三态循环——起始方向 → 另一个方向 → 回
 *   缺省排序（第三次点击回缺省，台账 P3-79）。
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_CASE_SORT } from "../../src-react/domains/ai/uitest/lib/case-table";
import {
  DEFAULT_CASE_LIST_QUERY,
  nextSort,
  parseCaseListQuery,
  toCaseFilter,
  toCaseListSearchParams,
  type CaseListQuery,
} from "../../src-react/domains/ai/uitest/lib/case-list-route";

const parse = (search: string) =>
  parseCaseListQuery(new URLSearchParams(search));

/** 七个键都带了的那一份（写回 / 往返 / toCaseFilter 共用）；写出去时搜索词去空格 */
const FULL: CaseListQuery = {
  scope: "none",
  chip: "failed",
  search: " 登录 ",
  priorities: [0, 2],
  tags: ["a", "b"],
  onlyTeam: true,
  onlyPrivate: false,
  sort: { key: "priority", dir: "desc" },
};

const FULL_ADDRESS =
  "folder=none&status=failed&q=%E7%99%BB%E5%BD%95&priority=0%2C2&tag=a&tag=b&team=1&sort=priority.desc";

describe("parseCaseListQuery（B4-29：地址 → 视图状态，坏值一律回落）", () => {
  it("空地址就是缺省", () => {
    expect(parseCaseListQuery(new URLSearchParams())).toEqual(
      DEFAULT_CASE_LIST_QUERY,
    );
    expect(DEFAULT_CASE_LIST_QUERY).toEqual({
      scope: "all",
      chip: "all",
      search: "",
      priorities: [],
      tags: [],
      onlyTeam: false,
      onlyPrivate: false,
      sort: DEFAULT_CASE_SORT,
    });
  });

  it("七个键逐个读", () => {
    expect(parse("folder=none").scope).toBe("none");
    expect(parse("folder=12").scope).toBe(12);
    expect(parse("status=flaky").chip).toBe("flaky");
    expect(parse("q=%20%E7%99%BB%E5%BD%95%20").search).toBe("登录");
    // 0–3 之外的丢弃，去重升序
    expect(parse("priority=2,0,2,9,x").priorities).toEqual([0, 2]);
    // 同名合并，保持出现顺序
    expect(parse("tag=a&tag=b&tag=a").tags).toEqual(["a", "b"]);
    expect(parse("team=1&private=1")).toMatchObject({
      onlyTeam: true,
      onlyPrivate: true,
    });
    expect(parse("sort=name.asc").sort).toEqual({ key: "name", dir: "asc" });
  });

  it("坏值回落：目录 id 只认十进制正整数（Number() 会把 1e3、0x10 也吃进去），其余回落缺省", () => {
    expect(parse("folder=abc").scope).toBe("all");
    expect(parse("folder=-3").scope).toBe("all");
    expect(parse("folder=0").scope).toBe("all");
    expect(parse("folder=1e3").scope).toBe("all");
    expect(parse("status=weird").chip).toBe("all");
    // 只有 1 算真
    expect(parse("team=yes").onlyTeam).toBe(false);
    expect(parse("sort=name.up").sort).toEqual(DEFAULT_CASE_SORT);
    expect(parse("sort=nope.desc").sort).toEqual(DEFAULT_CASE_SORT);
    expect(parse("sort=name").sort).toEqual(DEFAULT_CASE_SORT);
  });

  it("排序值里没有点一律回落缺省（DR 批4 修复波 C1-6）：不靠「截掉末字符后恰好不是合法键」的巧合——空串、只有键、只有方向都一样", () => {
    expect(parse("sort=").sort).toEqual(DEFAULT_CASE_SORT);
    expect(parse("sort=name").sort).toEqual(DEFAULT_CASE_SORT);
    expect(parse("sort=default").sort).toEqual(DEFAULT_CASE_SORT);
    expect(parse("sort=desc").sort).toEqual(DEFAULT_CASE_SORT);
    // 点在开头 / 结尾的同样不是 <key>.<dir>
    expect(parse("sort=.asc").sort).toEqual(DEFAULT_CASE_SORT);
    expect(parse("sort=name.").sort).toEqual(DEFAULT_CASE_SORT);
  });

  it("空的与带空格的标签（Review Focus 3 的 ?tag=）：空串丢掉——留着的话筛选在生效、按钮带着选中数、下拉里却没有可取消的那一项", () => {
    expect(parse("tag=&tag=%20a%20&tag=a").tags).toEqual(["a"]);
  });
});

describe("toCaseListSearchParams（B4-29：视图状态 → 地址，等于缺省的键不写）", () => {
  it("缺省视图写出空地址", () => {
    expect(toCaseListSearchParams(DEFAULT_CASE_LIST_QUERY).size).toBe(0);
  });

  it("等于缺省的键不写，其余逐键落；键序 folder、status、q、priority、tag、team、private、sort", () => {
    expect(toCaseListSearchParams(FULL).toString()).toBe(FULL_ADDRESS);
  });

  it("写出去的是规范形式：搜索词与标签去首尾空格、优先级升序去重、空标签不写", () => {
    const params = toCaseListSearchParams({
      ...FULL,
      scope: "all",
      chip: "all",
      search: "  ",
      priorities: [3, 0, 3],
      tags: [" b ", "", "a", "a"],
      onlyTeam: false,
      onlyPrivate: true,
      sort: DEFAULT_CASE_SORT,
    });
    expect(params.toString()).toBe("priority=0%2C3&tag=b&tag=a&private=1");
  });

  it("读写的往返：写出去的地址再读回来是同一个视图（搜索词以去空格后的为准）", () => {
    expect(parse(FULL_ADDRESS)).toEqual({ ...FULL, search: "登录" });
  });
});

describe("toCaseFilter（视图状态 → 工具条筛选条件）", () => {
  it("只取搜索与四个筛选条件；搜索词去首尾空格", () => {
    expect(toCaseFilter(FULL)).toEqual({
      search: "登录",
      priorities: [0, 2],
      tags: ["a", "b"],
      onlyTeam: true,
      onlyPrivate: false,
    });
  });
});

describe("nextSort（B4-30 / P3-79：同一列三态循环，第三次回缺省）", () => {
  /** 从缺省起点把同一列表头点几次，返回每一步之后的排序 */
  function clicks(key: Parameters<typeof nextSort>[1], times: number) {
    const result: CaseListQuery["sort"][] = [];
    let sort = DEFAULT_CASE_SORT;
    for (let i = 0; i < times; i += 1) {
      sort = nextSort(sort, key);
      result.push(sort);
    }
    return result;
  }

  it("其余列起始是降序：desc → asc → 缺省", () => {
    expect(clicks("priority", 3)).toEqual([
      { key: "priority", dir: "desc" },
      { key: "priority", dir: "asc" },
      DEFAULT_CASE_SORT,
    ]);
  });

  it("名称列从 A→Z 起：asc → desc → 缺省", () => {
    expect(clicks("name", 3)).toEqual([
      { key: "name", dir: "asc" },
      { key: "name", dir: "desc" },
      DEFAULT_CASE_SORT,
    ]);
  });

  it("default 列在升降之间来回（回缺省正好落在它自己身上）", () => {
    expect(clicks("default", 3)).toEqual([
      { key: "default", dir: "asc" },
      { key: "default", dir: "desc" },
      { key: "default", dir: "asc" },
    ]);
  });

  it("从别的列换过来取它的起始方向，不经过缺省", () => {
    expect(nextSort({ key: "name", dir: "desc" }, "steps")).toEqual({
      key: "steps",
      dir: "desc",
    });
  });

  it("回到缺省之后再点同一列：从头开始（起始方向）", () => {
    expect(
      nextSort(
        nextSort({ key: "priority", dir: "asc" }, "priority"),
        "priority",
      ),
    ).toEqual({ key: "priority", dir: "desc" });
  });
});
