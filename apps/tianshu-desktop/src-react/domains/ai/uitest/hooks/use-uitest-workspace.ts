// src-react/domains/ai/uitest/hooks/use-uitest-workspace.ts
/**
 * 工作空间列表查询（DR 批2 Task 4）：用例页（useCaseTable）与运行记录页共用
 * 同一份查询定义——键 ["workspaces"] 与 queryFn 此前只在 use-case-table 里
 * 写着，运行记录页再取工作空间时两处各写各的容易漂。键与全仓其余消费方
 * （侧栏、各页的工作空间下拉）是同一个字面量，共享缓存：主进程
 * workspace:changed 事件对 ["workspaces"] 的失效（query-invalidate-events）
 * 盖得到。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  WorkspaceApi,
  type WorkspaceRecord,
} from "@/domains/ai/api/workspace.api";

/** 工作空间列表：当前工作空间照旧取列表首个（一个都没有时为空数组） */
export function useWorkspaceList(): UseQueryResult<WorkspaceRecord[]> {
  return useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
}
