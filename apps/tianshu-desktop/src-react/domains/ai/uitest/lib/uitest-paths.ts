// src-react/domains/ai/uitest/lib/uitest-paths.ts
/**
 * UI 测试模块的路径常量（DR 批4 Task 6）。目前只放模块根 UITEST_PATH——概览页
 * 的地址（DR48）：壳的标签与各测试引它，不各写字面量。模块里没有「根常量」是
 * 现状：CASES_PATH / CASE_PATH 在 case-detail-route.ts、RUNS_PATH 在 run-list.ts，
 * 各在各的文件，本批不搬家。
 */

/** 模块根（概览页；`?days=30` 是时间范围，近 7 天不写参数） */
export const UITEST_PATH = "/module/ai/uitest";
