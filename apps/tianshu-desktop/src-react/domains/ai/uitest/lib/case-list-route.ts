// src-react/domains/ai/uitest/lib/case-list-route.ts
/**
 * 用例页地址的纯函数库（DR 批4 Task 12；规格 2026-12-19 DR2、DR14–DR17、DR21，
 * 裁定 B4-29 / B4-30）：用例页（/module/ai/uitest/cases）的视图状态放在 URL 查询
 * 参数里——刷新、深链接、从详情页返回都保持（批 1 的「从详情页返回时筛选被重置」
 * 随之消失，台账 P3-82）。运行记录页的 lib/run-list 是镜像先例。
 * - 七个键：folder（目录范围：none = 未分组，十进制正整数 = 目录 id，「全部用例」
 *   不写）、status（统计条）、q（搜索词，去首尾空格）、priority（逗号分隔的 0–3，
 *   升序去重）、tag（可重复，一个标签一个键）、team / private（为真才写 1）、
 *   sort（<key>.<dir>，等于缺省排序不写）。
 * - parseCaseListQuery / toCaseListSearchParams 互逆：等于缺省值的键不写，键序固定
 *   （地址稳定，测试与链接才好比）；读回来对不认识的取值一律回落缺省、不抛（URL
 *   可以被手改）。目录 id 严格按十进制正整数认——Number() 会把 1e3、0x10 也吃进去。
 * - 已选不进地址（DR21）：目录范围、筛选、统计条一变就清空已选，进了地址也没有
 *   可恢复的东西。写入一律 replace 是页面层的事（hooks/use-case-list-view）。
 * - nextSort：点一次可排序表头之后的排序（B4-30，台账 P3-79）——换一列取它的起始
 *   方向；同一列三态循环：起始方向 → 另一个方向 → 回缺省排序。
 * 零 React 依赖；一律不改入参。
 */
import type { UitestPriority } from "../api/uitest.api";
import {
  DEFAULT_CASE_SORT,
  PRIORITY_OPTIONS,
  type CaseFilter,
  type CaseSort,
  type CaseSortKey,
  type FolderScope,
  type HealthChip,
} from "./case-table";

/** 用例页的视图状态（URL 查询参数的形状） */
export interface CaseListQuery {
  scope: FolderScope;
  chip: HealthChip;
  search: string;
  priorities: UitestPriority[];
  tags: string[];
  onlyTeam: boolean;
  onlyPrivate: boolean;
  sort: CaseSort;
}

/** 缺省视图：全部用例、统计条「全部」、没有筛选、缺省排序 */
export const DEFAULT_CASE_LIST_QUERY: CaseListQuery = {
  scope: "all",
  chip: "all",
  search: "",
  priorities: [],
  tags: [],
  onlyTeam: false,
  onlyPrivate: false,
  sort: DEFAULT_CASE_SORT,
};

/** 统计条取值全集（解析 URL 时的白名单） */
const HEALTH_CHIPS: readonly HealthChip[] = [
  "all",
  "passed",
  "failed",
  "running",
  "never",
  "flaky",
];

const SORT_KEYS: readonly CaseSortKey[] = [
  "default",
  "name",
  "priority",
  "steps",
  "lastStatus",
  "lastRunAt",
];

const SORT_DIRS: readonly CaseSort["dir"][] = ["asc", "desc"];

/** 目录 id：十进制正整数（严格——Number() 会把 1e3、0x10 也吃进去） */
const FOLDER_ID_PATTERN = /^[1-9]\d*$/;

/** 换到一列时的起始方向 */
const FIRST_CLICK_DIR: Record<CaseSortKey, CaseSort["dir"]> = {
  default: "desc",
  name: "asc",
  priority: "desc",
  steps: "desc",
  lastStatus: "desc",
  lastRunAt: "desc",
};

/** 取值在值集里才认，不认识的回落到 fallback（URL 可以被手改——不认识的取值不当
 *  筛选用，也不抛） */
function pick<T extends string, F>(
  raw: string,
  allowed: readonly T[],
  fallback: F,
): T | F {
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** 目录范围：none = 未分组；十进制正整数 = 目录 id；其余（含缺的）回落「全部用例」 */
function parseScope(raw: string | null): FolderScope {
  if (raw === "none") return "none";
  return raw !== null && FOLDER_ID_PATTERN.test(raw) ? Number(raw) : "all";
}

/** 逗号分隔的优先级：只认 0–3，去重升序（按 PRIORITY_OPTIONS 的次序筛出来就是） */
function parsePriorities(raw: string | null): UitestPriority[] {
  const items = (raw ?? "").split(",");
  return PRIORITY_OPTIONS.filter((priority) =>
    items.includes(String(priority)),
  );
}

/** 标签：去首尾空格、丢空项、同名合并，保持出现顺序（读与写共用） */
function normalizeTags(tags: Iterable<string>): string[] {
  const result: string[] = [];
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (trimmed !== "" && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

/** 排序：<key>.<dir>；键或方向不合法的回落缺省 */
function parseSort(raw: string | null): CaseSort {
  if (raw === null) return DEFAULT_CASE_SORT;
  const dot = raw.indexOf(".");
  const key = pick(raw.slice(0, dot), SORT_KEYS, null);
  const dir = pick(raw.slice(dot + 1), SORT_DIRS, null);
  return key !== null && dir !== null ? { key, dir } : DEFAULT_CASE_SORT;
}

function isDefaultSort(sort: CaseSort): boolean {
  return (
    sort.key === DEFAULT_CASE_SORT.key && sort.dir === DEFAULT_CASE_SORT.dir
  );
}

/** URL 查询参数 → 视图状态：缺的、不认识的取值一律回落缺省 */
export function parseCaseListQuery(params: URLSearchParams): CaseListQuery {
  return {
    scope: parseScope(params.get("folder")),
    chip: pick(params.get("status") ?? "", HEALTH_CHIPS, "all"),
    search: (params.get("q") ?? "").trim(),
    priorities: parsePriorities(params.get("priority")),
    tags: normalizeTags(params.getAll("tag")),
    onlyTeam: params.get("team") === "1",
    onlyPrivate: params.get("private") === "1",
    sort: parseSort(params.get("sort")),
  };
}

/** 视图状态 → URL 查询参数（parseCaseListQuery 的逆）：等于缺省值的键不写；键序
 *  固定 folder、status、q、priority、tag、team、private、sort */
export function toCaseListSearchParams(query: CaseListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.scope !== DEFAULT_CASE_LIST_QUERY.scope) {
    params.set("folder", String(query.scope));
  }
  if (query.chip !== DEFAULT_CASE_LIST_QUERY.chip) {
    params.set("status", query.chip);
  }
  const search = query.search.trim();
  if (search !== "") params.set("q", search);
  const priorities = [...new Set(query.priorities)].sort((a, b) => a - b);
  if (priorities.length > 0) params.set("priority", priorities.join(","));
  for (const tag of normalizeTags(query.tags)) params.append("tag", tag);
  if (query.onlyTeam) params.set("team", "1");
  if (query.onlyPrivate) params.set("private", "1");
  if (!isDefaultSort(query.sort)) {
    params.set("sort", `${query.sort.key}.${query.sort.dir}`);
  }
  return params;
}

/** 视图状态 → 工具条筛选条件：搜索与四个筛选条件（搜索词去首尾空格） */
export function toCaseFilter(query: CaseListQuery): CaseFilter {
  return {
    search: query.search.trim(),
    priorities: query.priorities,
    tags: query.tags,
    onlyTeam: query.onlyTeam,
    onlyPrivate: query.onlyPrivate,
  };
}

/** 点一次可排序表头之后的排序：换一列取它的起始方向（名称 A→Z；其余是各自的
 *  「要紧的在前」——P0 在前、步骤多的在前、失败在前、新的在前）；同一列三态循环
 *  起始方向 → 另一个方向 → 回缺省排序。default 列不用特例：回缺省正好落在它自己
 *  身上，看上去就是升降来回切 */
export function nextSort(prev: CaseSort, key: CaseSortKey): CaseSort {
  if (prev.key !== key) return { key, dir: FIRST_CLICK_DIR[key] };
  if (prev.dir !== FIRST_CLICK_DIR[key]) return DEFAULT_CASE_SORT;
  return { key, dir: prev.dir === "desc" ? "asc" : "desc" };
}
