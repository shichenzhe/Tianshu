// src-react/domains/ai/uitest/hooks/use-folder-list.ts
/**
 * 目录列表查询（DR 批1 终审修复，必修项 g）：目录树（useCaseTable）、新建 /
 * 复制用例对话框、详情页（信息条的目录名与编辑态信息表单的目录下拉——DR 批3
 * 起恒取）共用同一份查询定义——键字面量与 queryFn 此前逐字重复，取数方与失效方
 * （目录树的写操作）各写各的容易漂。
 * - folderListQueryOptions(workspaceId)：键 ["uitest","folders",workspaceId]
 *   与 queryFn；失效方拿它的 queryKey。
 * - useFolderList(workspaceId, { enabled })：启用条件各处不同（对话框开着才
 *   取、目录树恒取），由调用方给；workspaceId 还没解析出来时不取——键里带
 *   undefined，不拿 0 去建键。
 * - folderNamesOf(folders)：目录 id → 名称的表——用例表格、运行记录页、概览的
 *   「最近运行」三处同一份拼法（DR 批4 修复波 B-8，此前三处各写一份）。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { UitestApi, type UitestFolderRow } from "../api/uitest.api";

/** 目录列表的查询键与取数（取数方与失效方共用） */
export function folderListQueryOptions(workspaceId: number | undefined) {
  return {
    queryKey: ["uitest", "folders", workspaceId] as const,
    // workspaceId 未解析时查询不启用（enabled 由调用方给），queryFn 不会跑
    queryFn: () => UitestApi.folderList(workspaceId as number),
  };
}

export function useFolderList(
  workspaceId: number | undefined,
  { enabled }: { enabled: boolean },
): UseQueryResult<UitestFolderRow[]> {
  return useQuery({
    ...folderListQueryOptions(workspaceId),
    enabled: enabled && workspaceId !== undefined,
  });
}

/** 目录 id → 名称的表（调用方拿到的是目录查询的 data；还没到时 undefined，
 *  回空表） */
export function folderNamesOf(
  folders: readonly UitestFolderRow[] | undefined,
): ReadonlyMap<number, string> {
  return new Map((folders ?? []).map((folder) => [folder.id, folder.name]));
}
