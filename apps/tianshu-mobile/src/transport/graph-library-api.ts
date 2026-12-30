/**
 * 中心工作流库 API（2026-12-30 移动端接入批）：graph-library/* 的移动端
 * 封装——list 浏览 + pull 编排（无头端拉取编排端点，outcome 判别联合回包）。
 * 消费契约照 graph-api.ts（wireRequest 判错 + 行级必填门禁防畸形 wire 行）。
 */
import {
  ENDPOINTS,
  type GraphLibraryEntry,
  type GraphLibraryPullResult,
} from "@tianshu/protocol";

import { wireRequest } from "./wire";
import type { ApiResult } from "./graph-api";

/** 中心条目行必填门禁：缺关键键的行整行丢弃（graph-api 同款防御口径） */
function isEntryRow(row: unknown): row is GraphLibraryEntry {
  if (typeof row !== "object" || row === null) return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    typeof r.name === "string" &&
    typeof r.version === "number" &&
    typeof r.refsJson === "string"
  );
}

/** 中心工作流列表（lastModifiedAt 倒序；不含 graphJson） */
export async function graphLibraryList(): Promise<
  ApiResult<GraphLibraryEntry[]>
> {
  const r = await wireRequest("GET", ENDPOINTS.graphLibrary.list);
  if (!r.ok) return r;
  const rows = Array.isArray(r.data) ? r.data.filter(isEntryRow) : [];
  return { ok: true, data: rows };
}

/** pull 回包形态门禁：outcome 在五臂集合内才认（臂内字段面信任我方 server，
 *  与 wireRequest 的 success 门禁同层级防御） */
const PULL_OUTCOMES = new Set([
  "pulled",
  "needOverwriteConfirm",
  "detached",
  "localChanged",
  "blocked",
]);

function isPullResult(data: unknown): data is GraphLibraryPullResult {
  return (
    typeof data === "object" &&
    data !== null &&
    typeof (data as { outcome?: unknown }).outcome === "string" &&
    PULL_OUTCOMES.has((data as { outcome: string }).outcome)
  );
}

/** 无头端拉取编排（confirmOverwrite 只在用户确认覆盖后带——服务端 P-62 覆盖闸） */
export async function graphLibraryPull(params: {
  centralId: string;
  confirmOverwrite?: boolean;
}): Promise<ApiResult<GraphLibraryPullResult>> {
  const r = await wireRequest("POST", ENDPOINTS.graphLibrary.pull, params);
  if (!r.ok) return r;
  return isPullResult(r.data)
    ? { ok: true, data: r.data }
    : { ok: false, code: "", message: "" };
}
