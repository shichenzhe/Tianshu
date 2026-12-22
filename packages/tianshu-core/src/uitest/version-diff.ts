/**
 * DR 批 3 Task 2（2026-12-21，DR63）：用例两个版本的逐条对照与摘要——版本
 * 历史读取时现算，不落库（DR64 的瘦身行只带摘要）。零依赖（schema 只取
 * 类型，编译后不留运行时导入）：桌面主进程与渲染层都按子路径
 * @tianshu/core/uitest/version-diff 值导入（主进程出 caseVersions 每行的
 * 变化摘要；渲染层版本历史页现算版本对照）——barrel（index.ts）那一行导出
 * 目前没有消费者，留着只为与其余模块一致。
 * - 步骤：顶层按序列化文本求最长公共子序列配成 same；没对上的段落里按位置
 *   配成 changed，多出来的上一版是 removed、这一版是 added。循环 / 分支的子步
 *   不递归，整步算一个单位（块内差异看步骤详情）。
 * - 步骤不经 schema 校验——旧快照按当时的样子显示；任一侧的 stepsJson 不是
 *   对象数组时 steps 为空、stepsUnparsable 置位（元信息与配置照比）。
 * - 标签按解析后的数组排序了比（只是换了顺序不算变）；配置两侧解析成对象
 *   后按键比（解析不了的当 {}，null 与 "{}" 等价）。
 */
import type { UitestStep } from "./schema";

/** 一版的内容（testCaseVersion 行的六个内容字段，或用例行的同名字段） */
export interface CaseVersionContent {
  name: string;
  baseUrl: string | null;
  description: string | null;
  tagsJson: string;
  stepsJson: string;
  configJson: string | null;
}
export type StepDiffOp = "same" | "added" | "removed" | "changed";
export interface StepDiffEntry {
  op: StepDiffOp;
  /** 这一条在上一版里的顶层序号；added 没有 */
  beforeIndex?: number;
  /** 这一条在这一版里的顶层序号；removed 没有 */
  afterIndex?: number;
  /** 上一版的这一步（same / removed / changed 有）；不经 schema 校验——旧快照按当时的样子显示 */
  before?: UitestStep;
  /** 这一版的这一步（same / added / changed 有） */
  after?: UitestStep;
}
export type VersionMetaField = "name" | "baseUrl" | "description" | "tags";
export interface CaseVersionDiff {
  /** 按显示次序排好的对照条目 */
  steps: StepDiffEntry[];
  meta: VersionMetaField[];
  /** 变了的配置顶层键，按键名排序 */
  configKeys: string[];
  /** 任一侧的 stepsJson 不是对象数组：steps 为空，界面据此说明 */
  stepsUnparsable: boolean;
}
export interface CaseVersionSummary {
  stepsAdded: number;
  stepsRemoved: number;
  stepsChanged: number;
  meta: VersionMetaField[];
  configKeys: string[];
}

/** 游标对：[上一版下标, 这一版下标] */
type Cursor = [number, number];

/** JSON 文本解析；失败回 undefined（合法 JSON 解不出 undefined，可作失败标记） */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** stepsJson → 步骤数组；不是对象数组回 null（不校验，旧快照按当时的样子给） */
function parseSteps(text: string): UitestStep[] | null {
  const parsed = parseJson(text);
  if (!Array.isArray(parsed) || !parsed.every(isRecord)) return null;
  return parsed as UitestStep[];
}

/** tagsJson → 排序后的标签数组；解析不出数组回 null */
function sortedTags(text: string): unknown[] | null {
  const parsed = parseJson(text);
  return Array.isArray(parsed) ? parsed.slice().sort() : null;
}

/** 两个标签集是否相同：都解析得出就比排序后的数组，否则退回比原文（坏数据宁可多报） */
function sameTags(prev: string, next: string): boolean {
  const a = sortedTags(prev);
  const b = sortedTags(next);
  return a !== null && b !== null
    ? JSON.stringify(a) === JSON.stringify(b)
    : prev === next;
}

/** configJson → 顶层键值表；null 与解析不了的当 {} */
function configRecord(text: string | null): Record<string, unknown> {
  const parsed = text === null ? null : parseJson(text);
  return isRecord(parsed) ? parsed : {};
}

/** 变了的配置顶层键（值不同或一侧没有），按键名排序 */
function diffConfigKeys(prev: string | null, next: string | null): string[] {
  const a = configRecord(prev);
  const b = configRecord(next);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys]
    .filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]))
    .sort();
}

/** 变了的元信息字段，按显示次序（name / baseUrl / description / tags） */
function diffMeta(
  prev: CaseVersionContent,
  next: CaseVersionContent,
): VersionMetaField[] {
  const checks = [
    ["name", prev.name !== next.name],
    ["baseUrl", prev.baseUrl !== next.baseUrl],
    ["description", prev.description !== next.description],
    ["tags", !sameTags(prev.tagsJson, next.tagsJson)],
  ] as const;
  return checks.filter(([, changed]) => changed).map(([field]) => field);
}

/** 步骤的比对键——序列化文本（子步不递归，整步一个单位） */
const stepTexts = (steps: readonly UitestStep[]): string[] =>
  steps.map((step) => JSON.stringify(step));

/** 最长公共子序列的配对（算法体照 DR 批 3 计划原文）；多解时先推进上一版 */
function lcsPairs(
  a: readonly string[],
  b: readonly string[],
): Array<[number, number]> {
  const n = a.length,
    m = b.length;
  // dp[i][j] = a[i..] 与 b[j..] 的最长公共子序列长度
  const dp = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const pairs: Array<[number, number]> = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** 没对上的段落（游标 from（含）到匹配点 to（不含））：前 min(段长) 对按位置
 *  配成 changed，其后上一版剩的是 removed、这一版剩的是 added */
function unmatchedEntries(
  prevSteps: readonly UitestStep[],
  nextSteps: readonly UitestStep[],
  from: Cursor,
  to: Cursor,
): StepDiffEntry[] {
  const paired = Math.min(to[0] - from[0], to[1] - from[1]);
  const entries: StepDiffEntry[] = [];
  for (let k = 0; k < paired; k++) {
    const i = from[0] + k,
      j = from[1] + k;
    entries.push({
      op: "changed",
      beforeIndex: i,
      afterIndex: j,
      before: prevSteps[i],
      after: nextSteps[j],
    });
  }
  for (let i = from[0] + paired; i < to[0]; i++)
    entries.push({ op: "removed", beforeIndex: i, before: prevSteps[i] });
  for (let j = from[1] + paired; j < to[1]; j++)
    entries.push({ op: "added", afterIndex: j, after: nextSteps[j] });
  return entries;
}

/** 以匹配对为界逐段走：每段先出没对上的（changed → removed → added），再出
 *  这一对 same；末尾补 [n, m] 作收尾的界 */
function diffSteps(
  prevSteps: readonly UitestStep[],
  nextSteps: readonly UitestStep[],
): StepDiffEntry[] {
  const bounds: Cursor[] = lcsPairs(stepTexts(prevSteps), stepTexts(nextSteps));
  bounds.push([prevSteps.length, nextSteps.length]);
  const entries: StepDiffEntry[] = [];
  let cursor: Cursor = [0, 0];
  for (const [i, j] of bounds) {
    entries.push(...unmatchedEntries(prevSteps, nextSteps, cursor, [i, j]));
    if (i < prevSteps.length && j < nextSteps.length) {
      entries.push({
        op: "same",
        beforeIndex: i,
        afterIndex: j,
        before: prevSteps[i],
        after: nextSteps[j],
      });
    }
    cursor = [i + 1, j + 1];
  }
  return entries;
}

export function diffCaseVersions(
  prev: CaseVersionContent,
  next: CaseVersionContent,
): CaseVersionDiff {
  const prevSteps = parseSteps(prev.stepsJson);
  const nextSteps = parseSteps(next.stepsJson);
  const parsable = prevSteps !== null && nextSteps !== null;
  return {
    steps: parsable ? diffSteps(prevSteps, nextSteps) : [],
    meta: diffMeta(prev, next),
    configKeys: diffConfigKeys(prev.configJson, next.configJson),
    stepsUnparsable: !parsable,
  };
}

export function summarizeVersionDiff(
  diff: CaseVersionDiff,
): CaseVersionSummary {
  const count = (op: StepDiffOp): number =>
    diff.steps.filter((entry) => entry.op === op).length;
  return {
    stepsAdded: count("added"),
    stepsRemoved: count("removed"),
    stepsChanged: count("changed"),
    meta: diff.meta,
    configKeys: diff.configKeys,
  };
}
