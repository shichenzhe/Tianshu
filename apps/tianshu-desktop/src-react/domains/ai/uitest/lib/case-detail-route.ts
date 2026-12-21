// src-react/domains/ai/uitest/lib/case-detail-route.ts
/**
 * 用例详情页的地址与查询键纯函数库（DR 批3 Task 7；规格 2026-12-19 DR5、DR78，
 * 裁定 B3-5、B3-15、B3-22）：页面状态放 URL 查询参数（tab / edit / step / page）
 * ——进了编辑态、选中某一步、翻到某页之后刷新、分享地址、从运行结果页的
 * 「修复这一步」跳回来（?edit=1&step=N）都靠它；查询键由取数方与失效方共用
 * 一份，别各写各的。
 * - parseCaseDetailQuery / toCasePath 互逆：等于缺省值的键不写（tab 缺省
 *   steps、page 缺省 1）；读回来对不认识的取值一律回落缺省、不抛（URL 可以
 *   被手改）。
 * - ?step=N 是选中的顶层步（从 0 起）：规则单份在 lib/run-viewer 的
 *   parseStepParam（与运行结果页同一把尺）；页码上界与运行记录页同一个
 *   MAX_RUNS_PAGE（lib/run-list）。
 * - 键（DR78）：用例 ["uitest","cases","detail",caseId] 挂在用例列表前缀之下
 *   ——列表侧改目录 / 优先级 / 启停 / 发布之后的 ["uitest","cases"] 前缀失效
 *   顺带盖到详情页（B3-5）；版本列表 ["uitest","versions",caseId] 以
 *   CASE_VERSIONS_KEY_PREFIX 开头，用例写操作之后按前缀失效
 *   （hooks/invalidate-after-case-write）；某一版 ["uitest","version",caseId,v]
 *   不在这个前缀下——版本行写入后不再改写（保存、回滚产生的都是新的一版）；
 *   用例的运行记录 ["uitest","runs","case",caseId,page] 挂在 ["uitest","runs"]
 *   之下（runStarted 的全局前缀失效盖得到）；HAR 文件 ["uitest","har",caseId]。
 * - CASES_PATH 是用例页的路由路径：详情页「返回」的兜底去处（B3-18）。
 * 零 React 依赖；一律不改入参。
 */
import { MAX_RUNS_PAGE } from "./run-list";
import { parseStepParam } from "./run-viewer";

/** 用例页（用例库）的路由路径：详情页「返回」的兜底去处（B3-18） */
export const CASES_PATH = "/module/ai/uitest/cases";

/** 用例详情页的路由路径前缀：后接 /<caseId>（地址经 toCasePath 拼） */
export const CASE_PATH = "/module/ai/uitest/case";

/** 详情页的四个标签页（顶栏分段） */
export type CaseDetailTab = "steps" | "runs" | "config" | "versions";

/** 标签页取值全集，按显示次序（解析 URL 时的白名单；标签栏按它画） */
export const CASE_DETAIL_TABS: readonly CaseDetailTab[] = [
  "steps",
  "runs",
  "config",
  "versions",
];

/** 缺省标签页 */
const DEFAULT_TAB: CaseDetailTab = "steps";

/** 缺省页码（运行记录标签页，从 1 起） */
const DEFAULT_PAGE = 1;

/** 页面查询：URL 查询参数解析后的形状 */
export interface CaseDetailQuery {
  tab: CaseDetailTab;
  /** 是否进编辑态（?edit=1） */
  edit: boolean;
  /** 选中的顶层步（?step=N，从 0 起）；没给、或不是非负安全整数为 null */
  step: number | null;
  /** 运行记录标签页的页码，从 1 起 */
  page: number;
}

/** 页面地址上可以带的参数：等于缺省值的键不写（tab 缺省 steps、page 缺省 1） */
export interface CaseDetailParams {
  tab?: CaseDetailTab;
  edit?: true;
  step?: number;
  page?: number;
}

/** 页码：只认十进制非负整数字符串、不小于 1 且不超过 MAX_RUNS_PAGE，其余回到
 *  第 1 页（与 lib/run-list 的 parsePage 同一把尺——那边的没有导出） */
function parsePage(raw: string | null): number {
  const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_RUNS_PAGE
    ? n
    : DEFAULT_PAGE;
}

/** URL 查询参数 → 页面查询：缺的、不认识的取值一律回落缺省 */
export function parseCaseDetailQuery(params: URLSearchParams): CaseDetailQuery {
  const rawTab = params.get("tab");
  return {
    tab: CASE_DETAIL_TABS.find((tab) => tab === rawTab) ?? DEFAULT_TAB,
    edit: params.get("edit") === "1",
    step: parseStepParam(params.get("step")),
    page: parsePage(params.get("page")),
  };
}

/** 页面查询 → 详情页地址（parseCaseDetailQuery 的逆）：键序固定 tab、edit、
 *  step、page；等于缺省值的键不写 */
export function toCasePath(caseId: number, params?: CaseDetailParams): string {
  const search = new URLSearchParams();
  if (params?.tab !== undefined && params.tab !== DEFAULT_TAB) {
    search.set("tab", params.tab);
  }
  if (params?.edit === true) search.set("edit", "1");
  if (params?.step !== undefined) search.set("step", String(params.step));
  if (params?.page !== undefined && params.page !== DEFAULT_PAGE) {
    search.set("page", String(params.page));
  }
  const query = search.toString();
  return query === ""
    ? `${CASE_PATH}/${caseId}`
    : `${CASE_PATH}/${caseId}?${query}`;
}

/** 用例详情（caseGet）的查询键：挂在 ["uitest","cases"] 前缀之下（B3-5） */
export function caseDetailKey(caseId: number): readonly unknown[] {
  return ["uitest", "cases", "detail", caseId];
}

/** 版本列表查询键的前缀：用例写操作之后按它失效
 *  （hooks/invalidate-after-case-write） */
export const CASE_VERSIONS_KEY_PREFIX: readonly string[] = [
  "uitest",
  "versions",
];

/** 版本历史列表（caseVersions）的查询键 */
export function caseVersionsKey(caseId: number): readonly unknown[] {
  return [...CASE_VERSIONS_KEY_PREFIX, caseId];
}

/** 某一版整行（caseVersionGet）的查询键 */
export function caseVersionKey(
  caseId: number,
  version: number,
): readonly unknown[] {
  return ["uitest", "version", caseId, version];
}

/** 用例的运行记录（runListAll 带 caseId——运行记录标签页的第 page 页）的
 *  查询键：挂在 ["uitest","runs"] 之下 */
export function caseRunsKey(caseId: number, page: number): readonly unknown[] {
  return ["uitest", "runs", "case", caseId, page];
}

/** 该用例已录的 HAR 文件（harList）的查询键 */
export function caseHarKey(caseId: number): readonly unknown[] {
  return ["uitest", "har", caseId];
}
