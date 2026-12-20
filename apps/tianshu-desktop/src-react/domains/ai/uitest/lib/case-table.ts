// src-react/domains/ai/uitest/lib/case-table.ts
/**
 * 用例表格纯函数库（DR 批1 Task 9；规格 2026-12-19 DR10、DR14–DR17）：
 * 目录范围、筛选、排序、统计条计数与目录树组装。目录树、工具条和
 * useCaseTable 共用这一份判定——「选中目录显示哪些行」「统计条每格的计数」
 * 「点某一格后留下哪些行」都从这里出，计数与过滤才不会对不上。
 * 零 React 依赖；一律不改入参（需要变序的返回新数组）。
 * 目录或上级目录已经不存在（另一个窗口删了，或数据异常）时按「不丢、不崩」
 * 处理：用例落到「未分组」，目录当根露出——Review Focus 3。
 */
import type {
  UitestCaseRow,
  UitestCaseRunStat,
  UitestFolderRow,
  UitestPriority,
  UitestRunStatus,
} from "../api/uitest.api";
import { countSteps, parseCaseTags } from "./display";

/** 目录树的选中项："all" = 全部用例，"none" = 未分组，数字 = 该目录（含子目录） */
export type FolderScope = "all" | "none" | number;

/** 统计条的各格（DR14） */
export type HealthChip =
  "all" | "passed" | "failed" | "running" | "never" | "flaky";

/** 工具条筛选条件（DR15）；空数组 / false / 空串表示该条件不生效。
 *  priorities 与 tags 都是多选、都是命中任一 */
export interface CaseFilter {
  search: string;
  priorities: UitestPriority[];
  tags: string[];
  onlyTeam: boolean;
  onlyPrivate: boolean;
}

/** 空筛选（工具条初值；使用方展开后覆盖，不要就地改它的数组） */
export const EMPTY_CASE_FILTER: CaseFilter = {
  search: "",
  priorities: [],
  tags: [],
  onlyTeam: false,
  onlyPrivate: false,
};

/** 排序键；default = 沿用主进程给的顺序（最近编辑在前，DR17） */
export type CaseSortKey =
  "default" | "name" | "priority" | "steps" | "lastStatus" | "lastRunAt";

export interface CaseSort {
  key: CaseSortKey;
  dir: "asc" | "desc";
}

/** 缺省排序（DR17）：最近编辑在前 */
export const DEFAULT_CASE_SORT: CaseSort = { key: "default", dir: "desc" };

/** 目录树节点（buildFolderTree 的产物） */
export interface FolderNode {
  folder: UitestFolderRow;
  children: FolderNode[];
}

/** 统计条计数（DR14）。passed / failed / never 按最近一次跑完的运行算，
 *  running 与 flaky 是叠加在行上的另外两维——五者不互斥，合计不必等于 total */
export interface CaseSummary {
  total: number;
  passed: number;
  failed: number;
  running: number;
  never: number;
  flaky: number;
}

/** 优先级下拉的取值（P0–P3） */
export const PRIORITY_OPTIONS: readonly UitestPriority[] = [0, 1, 2, 3];

/** 已发布 / 已拉取行（centralId 非空串）：只读缓存——R69 repo 拦编辑 / 删除，
 *  UI 双层移除入口。表格的「团队只读」徽标、批量条的归属拆分与「仅团队
 *  只读 / 仅私有」两个筛选共用这一个判定；空串按未发布算（与主进程仓储
 *  的真值判定同口径） */
export function isPublished(row: UitestCaseRow): boolean {
  return typeof row.centralId === "string" && row.centralId !== "";
}

/** 行上的优先级列（testCase.priority，number | null）→ UitestPriority：
 *  0–3 之外（未设置、异常值）都当未设置。表格的优先级格、「优先级…」
 *  对话框的下拉初值与旧详情页的编辑表单共用 */
export function toPriority(value: number | null): UitestPriority | null {
  return PRIORITY_OPTIONS.find((priority) => priority === value) ?? null;
}

/** 行的标签：去首尾空格、去空项、去重；tagsJson 不是合法的字符串数组时
 *  为空。筛选（搜索 / 标签）、标签选项与表格的标签徽标共用——几处看到的是
 *  同一批标签；去重让重复的标签只出一个徽标（tagsToJson 与 AI 写入的
 *  tagsJson 都不保证不重复，重复 key 在 React 里会告警） */
export function caseTags(row: UitestCaseRow): string[] {
  const tags = parseCaseTags(row.tagsJson)
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
  return [...new Set(tags)];
}

/** 这一行是否落在「未分组」：没有目录，或者目录已经不在目录列表里 */
function isUngrouped(
  row: UitestCaseRow,
  folderIds: ReadonlySet<number>,
): boolean {
  return row.folderId === null || !folderIds.has(row.folderId);
}

/** 某目录及其全部子孙目录的 id（含自身），广度优先——scopeCases 的判定源 */
export function folderAndDescendantIds(
  folders: UitestFolderRow[],
  folderId: number,
): number[] {
  const childrenByParent = new Map<number, number[]>();
  for (const folder of folders) {
    const siblings = childrenByParent.get(folder.parentId) ?? [];
    siblings.push(folder.id);
    childrenByParent.set(folder.parentId, siblings);
  }
  // 手写游标遍历：结果数组边走边长，同时充当「已见过」标记——目录成环
  // （数据异常）时同一个目录只进一次，不会死循环
  const ids = [folderId];
  for (let i = 0; i < ids.length; i += 1) {
    for (const child of childrenByParent.get(ids[i]!) ?? []) {
      if (!ids.includes(child)) ids.push(child);
    }
  }
  return ids;
}

/** 目录范围内的行：选中目录含其全部子目录；「未分组」收没有目录的行与
 * 目录已不存在的行 */
export function scopeCases(
  cases: UitestCaseRow[],
  folders: UitestFolderRow[],
  scope: FolderScope,
): UitestCaseRow[] {
  if (scope === "all") return [...cases];
  if (scope === "none") {
    const folderIds = new Set(folders.map((folder) => folder.id));
    return cases.filter((row) => isUngrouped(row, folderIds));
  }
  const ids = new Set(folderAndDescendantIds(folders, scope));
  return cases.filter((row) => row.folderId !== null && ids.has(row.folderId));
}

/** 行是否满足全部筛选条件（DR15）：搜索命中名称 / 入口地址 / 标签 / 描述
 *  （已去首尾空格、不分大小写）；优先级命中任一所选；标签也命中任一所选
 *  （同页的优先级多选同为命中任一——两个多选项语义一致）；仅团队只读 /
 *  仅私有按 isPublished 判（两个「仅」互斥，工具条勾一个自动取消另一个）。
 *  条件之间取交集 */
function matchesFilter(
  row: UitestCaseRow,
  filter: CaseFilter,
  needle: string,
  priorities: ReadonlySet<number>,
): boolean {
  const tags = caseTags(row);
  const haystack = [row.name, row.baseUrl ?? "", ...tags, row.description ?? ""]
    .join("\n")
    .toLowerCase();
  const published = isPublished(row);
  return (
    haystack.includes(needle) &&
    (filter.priorities.length === 0 ||
      (row.priority !== null && priorities.has(row.priority))) &&
    (filter.tags.length === 0 ||
      filter.tags.some((tag) => tags.includes(tag))) &&
    (!filter.onlyTeam || published) &&
    (!filter.onlyPrivate || !published)
  );
}

/** 按工具条条件筛行（DR15）：条件之间取交集；输入即过滤，在这里对已加载的
 *  行做，不发请求 */
export function filterCases(
  cases: UitestCaseRow[],
  filter: CaseFilter,
): UitestCaseRow[] {
  const needle = filter.search.trim().toLowerCase();
  const priorities = new Set<number>(filter.priorities);
  return cases.filter((row) => matchesFilter(row, filter, needle, priorities));
}

type SortableKey = Exclude<CaseSortKey, "default">;

/** 最近结果的优先序（DR17：失败、异常在前）。running 类型上在场但主进程
 *  只往 lastRunStatus 写终态——排在失败之后、通过之前，仅为穷举 */
const LAST_STATUS_RANK: Record<UitestRunStatus, number> = {
  failed: 0,
  error: 0,
  running: 1,
  passed: 2,
};

/** 按步骤排序时每行的步骤数（比较器现解析的话，500 行约 4500 次比较要
 *  解析约 9000 次 stepsJson——DR 批1 终审修复：先按行算好一次） */
type StepCounts = ReadonlyMap<UitestCaseRow, number>;

const NO_STEP_COUNTS: StepCounts = new Map();

function countStepsOf(cases: UitestCaseRow[]): StepCounts {
  return new Map(cases.map((row) => [row, countSteps(row.stepsJson)]));
}

/** 降序方向的比较器（负数 = a 在前）。降序是每个键「要紧的在前」：名称
 *  Z→A、P0 在前、步骤多的在前、失败在前、新的在前。只有步骤键读第三个
 *  参数（调用方预先算好的步骤数） */
const DESC_COMPARATORS: Record<
  SortableKey,
  (a: UitestCaseRow, b: UitestCaseRow, stepCounts: StepCounts) => number
> = {
  name: (a, b) => b.name.localeCompare(a.name),
  priority: (a, b) => a.priority! - b.priority!,
  steps: (a, b, stepCounts) => stepCounts.get(b)! - stepCounts.get(a)!,
  lastStatus: (a, b) =>
    LAST_STATUS_RANK[a.lastRunStatus!] - LAST_STATUS_RANK[b.lastRunStatus!],
  lastRunAt: (a, b) => Date.parse(b.lastRunAt!) - Date.parse(a.lastRunAt!),
};

/** 该键下这一行算不算空值（未设置优先级 / 未运行 / 从未运行）。名称与步骤数
 *  恒有值 */
function isEmptyFor(key: SortableKey, row: UitestCaseRow): boolean {
  if (key === "priority") return row.priority === null;
  if (key === "lastStatus") return row.lastRunStatus === null;
  if (key === "lastRunAt") return row.lastRunAt === null;
  return false;
}

/** 排序（DR17）：降序是各键「要紧的在前」，升序把非空部分翻转；空值恒在
 *  最后，两个方向都是。default 沿用入参顺序、方向不起作用（那是主进程的
 *  「最近编辑在前」）。同值的行保持入参先后（稳定排序）。
 *  _statsById 是调用方手里的运行统计，接口上与 summarizeCases / matchesChip
 *  对齐；现有排序键都读行自身的列，暂不取用它（下划线前缀 = 占位不用） */
export function sortCases(
  cases: UitestCaseRow[],
  sort: CaseSort,
  _statsById: ReadonlyMap<number, UitestCaseRunStat>,
): UitestCaseRow[] {
  if (sort.key === "default") return [...cases];
  const key: SortableKey = sort.key;
  const compare = DESC_COMPARATORS[key];
  const sign = sort.dir === "desc" ? 1 : -1;
  const stepCounts = key === "steps" ? countStepsOf(cases) : NO_STEP_COUNTS;
  return [...cases].sort((a, b) => {
    const emptyA = isEmptyFor(key, a);
    const emptyB = isEmptyFor(key, b);
    if (emptyA !== emptyB) return emptyA ? 1 : -1;
    if (emptyA) return 0;
    return compare(a, b, stepCounts) * sign;
  });
}

/** 行是否属于统计条的某一格（DR14）。通过 / 失败 / 未运行按最近一次跑完的
 *  运行算，失败含异常；运行中与不稳定叠在其上——所以一个从未跑完、此刻
 *  第一次在跑的用例同时算「未运行」和「运行中」，与行里「未运行」徽标
 *  旁边转圈是同一回事 */
export function matchesChip(
  row: UitestCaseRow,
  chip: HealthChip,
  statsById: ReadonlyMap<number, UitestCaseRunStat>,
  runningCaseIds: readonly number[],
): boolean {
  switch (chip) {
    case "all":
      return true;
    case "passed":
      return row.lastRunStatus === "passed";
    case "failed":
      return row.lastRunStatus === "failed" || row.lastRunStatus === "error";
    case "running":
      return runningCaseIds.includes(row.id);
    case "never":
      return row.lastRunStatus === null;
    case "flaky":
      return statsById.get(row.id)?.flaky === true;
  }
}

const CHIP_FIELDS = [
  ["passed", "passed"],
  ["failed", "failed"],
  ["running", "running"],
  ["never", "never"],
  ["flaky", "flaky"],
] as const;

/** 统计条计数（DR14）：每格数的是 matchesChip 判为属于这一格的行——计数与
 *  点那一格后留下的行数同源 */
export function summarizeCases(
  cases: UitestCaseRow[],
  statsById: ReadonlyMap<number, UitestCaseRunStat>,
  runningCaseIds: readonly number[],
): CaseSummary {
  const summary: CaseSummary = {
    total: cases.length,
    passed: 0,
    failed: 0,
    running: 0,
    never: 0,
    flaky: 0,
  };
  for (const row of cases) {
    for (const [field, chip] of CHIP_FIELDS) {
      if (matchesChip(row, chip, statsById, runningCaseIds)) {
        summary[field] += 1;
      }
    }
  }
  return summary;
}

/** 当前用例标签的并集（标签筛选的选项，DR15）：去重、去首尾空格后按名称排序 */
export function allTags(cases: UitestCaseRow[]): string[] {
  const tags = new Set<string>();
  for (const row of cases) {
    for (const tag of caseTags(row)) tags.add(tag);
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}

/** 沿上级链往上走会不会绕回自己（目录成环——数据异常） */
function onCycleThrough(
  folder: UitestFolderRow,
  byId: ReadonlyMap<number, FolderNode>,
): boolean {
  const seen = new Set<number>();
  let parentId = folder.parentId;
  while (true) {
    if (parentId === folder.id) return true;
    if (parentId === 0 || seen.has(parentId)) return false;
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (parent === undefined) return false;
    parentId = parent.folder.parentId;
  }
}

/** 平铺的目录行 → 嵌套树（DR10）：根与同级都按名称排序。上级不在列表里
 *  （0，或已经不存在）的目录当根处理；成环时环里每个目录各成一个根——
 *  两种异常都不丢目录、不死循环 */
export function buildFolderTree(folders: UitestFolderRow[]): FolderNode[] {
  const byId = new Map<number, FolderNode>();
  for (const folder of folders) {
    byId.set(folder.id, { folder, children: [] });
  }
  const roots: FolderNode[] = [];
  for (const node of byId.values()) {
    const parent = byId.get(node.folder.parentId);
    if (parent === undefined || onCycleThrough(node.folder, byId)) {
      roots.push(node);
    } else {
      parent.children.push(node);
    }
  }
  const sortTree = (nodes: FolderNode[]): void => {
    nodes.sort((a, b) => a.folder.name.localeCompare(b.folder.name));
    for (const node of nodes) sortTree(node.children);
  };
  sortTree(roots);
  return roots;
}
