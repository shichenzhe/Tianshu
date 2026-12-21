/**
 * 用例详情页的地址与查询键纯函数库（DR 批3 Task 7，lib/case-detail-route.ts；
 * 规格 DR5、DR78，裁定 B3-5、B3-15、B3-22）：?tab= / ?edit= / ?step= / ?page=
 * 四个参数的读与写，以及详情页与各标签页取数用的查询键。
 * - 读：缺的、不认识的取值一律回落缺省、不抛（URL 可以被手改；页码有上界
 *   MAX_RUNS_PAGE，与运行记录页同一把尺；?step=N 的规则单份在
 *   lib/run-viewer 的 parseStepParam）。
 * - 写：等于缺省值的键不写，键序固定 tab、edit、step、page（地址稳定，测试
 *   与链接才好比）。
 * - 键：取数方与失效方共用一份——详情键挂在 ["uitest","cases"] 前缀下，列表侧
 *   的前缀失效顺带盖到详情页（B3-5）；版本列表键以 CASE_VERSIONS_KEY_PREFIX
 *   开头，用例写操作之后按前缀失效。
 */
import { describe, expect, it } from "vitest";
import { MAX_RUNS_PAGE } from "../../src-react/domains/ai/uitest/lib/run-list";
import {
  CASE_DETAIL_TABS,
  CASE_PATH,
  CASE_VERSIONS_KEY_PREFIX,
  CASES_PATH,
  caseDetailKey,
  caseHarKey,
  caseRunsKey,
  caseVersionKey,
  caseVersionsKey,
  parseCaseDetailQuery,
  toCasePath,
} from "../../src-react/domains/ai/uitest/lib/case-detail-route";

const query = (search: string) =>
  parseCaseDetailQuery(new URLSearchParams(search));

describe("parseCaseDetailQuery（DR5：URL → 页面查询，坏参数一律容忍）", () => {
  it("没有参数：steps 标签、非编辑态、没选中步、第 1 页", () => {
    expect(query("")).toEqual({
      tab: "steps",
      edit: false,
      step: null,
      page: 1,
    });
  });

  it("四个参数都给：tab=runs&page=3&step=2&edit=1", () => {
    expect(query("tab=runs&page=3&step=2&edit=1")).toEqual({
      tab: "runs",
      edit: true,
      step: 2,
      page: 3,
    });
  });

  it("四个标签页的取值都认；次序是 steps、runs、config、versions", () => {
    expect(CASE_DETAIL_TABS).toEqual(["steps", "runs", "config", "versions"]);
    for (const tab of CASE_DETAIL_TABS) {
      expect(query(`tab=${tab}`).tab).toBe(tab);
    }
  });

  it("坏 tab（不认识的取值）回落 steps", () => {
    expect(query("tab=nope").tab).toBe("steps");
    expect(query("tab=Steps").tab).toBe("steps");
  });

  it("坏 step：-1、abc、1.5 都当没给（null），不抛", () => {
    for (const bad of ["-1", "abc", "1.5"]) {
      expect(query(`step=${bad}`).step).toBeNull();
    }
  });

  it("step=0 是合法选中（第 1 步，从 0 起）", () => {
    expect(query("step=0").step).toBe(0);
  });

  it("坏 page：0 与 -2 回第 1 页；不是数字也回第 1 页", () => {
    expect(query("page=0").page).toBe(1);
    expect(query("page=-2").page).toBe(1);
    expect(query("page=abc").page).toBe(1);
  });

  it("page 超过 MAX_RUNS_PAGE 回第 1 页；恰为 MAX_RUNS_PAGE 还认", () => {
    expect(query(`page=${MAX_RUNS_PAGE + 1}`).page).toBe(1);
    expect(query(`page=${MAX_RUNS_PAGE}`).page).toBe(MAX_RUNS_PAGE);
  });

  it("edit 只认 1：edit=0、edit=true 都不算编辑态", () => {
    expect(query("edit=1").edit).toBe(true);
    expect(query("edit=0").edit).toBe(false);
    expect(query("edit=true").edit).toBe(false);
  });
});

describe("toCasePath（页面查询 → 地址，parseCaseDetailQuery 的逆）", () => {
  it("不带参数：地址是 /module/ai/uitest/case/<id>，没有查询串", () => {
    expect(toCasePath(9)).toBe("/module/ai/uitest/case/9");
    expect(toCasePath(9, {})).toBe("/module/ai/uitest/case/9");
  });

  it("给了的键按 tab、edit、step、page 的固定次序写", () => {
    expect(toCasePath(9, { tab: "config", step: 2 })).toBe(
      "/module/ai/uitest/case/9?tab=config&step=2",
    );
    expect(
      toCasePath(9, { page: 3, edit: true, step: 1, tab: "versions" }),
    ).toBe("/module/ai/uitest/case/9?tab=versions&edit=1&step=1&page=3");
  });

  it("等于缺省值的键不写：tab=steps、page=1", () => {
    expect(toCasePath(9, { tab: "steps", page: 1 })).toBe(
      "/module/ai/uitest/case/9",
    );
  });

  it("step=0 是有效选中，照写", () => {
    expect(toCasePath(9, { edit: true, step: 0 })).toBe(
      "/module/ai/uitest/case/9?edit=1&step=0",
    );
  });

  it("写出去的地址读回来是同一组参数（往返）", () => {
    const path = toCasePath(9, {
      tab: "runs",
      edit: true,
      step: 2,
      page: 3,
    });
    expect(query(path.slice(path.indexOf("?") + 1))).toEqual({
      tab: "runs",
      edit: true,
      step: 2,
      page: 3,
    });
  });
});

describe("路径常量与查询键（DR78：取数方与失效方共用一份）", () => {
  it("路径常量", () => {
    expect(CASES_PATH).toBe("/module/ai/uitest/cases");
    expect(CASE_PATH).toBe("/module/ai/uitest/case");
  });

  it("六个键的字面量", () => {
    expect(caseDetailKey(9)).toEqual(["uitest", "cases", "detail", 9]);
    expect([...CASE_VERSIONS_KEY_PREFIX]).toEqual(["uitest", "versions"]);
    expect(caseVersionsKey(9)).toEqual(["uitest", "versions", 9]);
    expect(caseVersionKey(9, 2)).toEqual(["uitest", "version", 9, 2]);
    expect(caseRunsKey(9, 3)).toEqual(["uitest", "runs", "case", 9, 3]);
    expect(caseHarKey(9)).toEqual(["uitest", "har", 9]);
  });

  it('详情键挂在用例列表前缀之下（B3-5）：按 ["uitest","cases"] 前缀失效会盖到它', () => {
    expect(caseDetailKey(9).slice(0, 2)).toEqual(["uitest", "cases"]);
  });

  it("版本列表键以 CASE_VERSIONS_KEY_PREFIX 开头：用例写操作之后按前缀失效会盖到它", () => {
    expect(
      caseVersionsKey(9).slice(0, CASE_VERSIONS_KEY_PREFIX.length),
    ).toEqual([...CASE_VERSIONS_KEY_PREFIX]);
  });

  it('用例的运行记录键挂在 ["uitest","runs"] 之下：runStarted 的全局前缀失效会盖到它', () => {
    expect(caseRunsKey(9, 3).slice(0, 2)).toEqual(["uitest", "runs"]);
  });
});
