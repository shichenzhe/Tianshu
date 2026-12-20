// src-react/domains/ai/uitest/hooks/invalidate-after-case-write.ts
/**
 * 用例写操作之后的缓存失效（DR 批2 终审修复 R-b3；终审 C-M3）：运行记录页的行
 * （caseName / folderId）是主进程 JOIN 用例行的当前值，删用例还会级联删它的运行
 * 行——改名、移目录、删除之后只失效 ["uitest","cases"] 的话，全局 staleTime（30
 * 秒）内切到「运行」标签，列表还是 fresh、不重取：旧用例名 / 旧目录名，或已删用例
 * 的幽灵行（点进去是「这次运行不存在或已被清理」）。优先级、启停不进运行列表，
 * 用不着。
 * - ["uitest","cases"]：不带 workspaceId 的前缀键，新旧列表查询都命中（此前各处
 *   就是这么写的，原样保留）。
 * - ["uitest","runs","list"]：运行记录页的列表查询——键前缀取 lib/run-list 的
 *   RUNS_LIST_KEY_PREFIX，与取数方同一份。
 * 各写操作成功后 await 它（等重取落定再做收尾，照原来 await invalidateQueries
 * 的次序）。
 */
import type { QueryClient } from "@tanstack/react-query";
import { RUNS_LIST_KEY_PREFIX } from "../lib/run-list";

export async function invalidateAfterCaseWrite(
  queryClient: QueryClient,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] }),
    queryClient.invalidateQueries({ queryKey: [...RUNS_LIST_KEY_PREFIX] }),
  ]);
}
