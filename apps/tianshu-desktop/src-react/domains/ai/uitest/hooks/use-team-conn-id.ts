// src-react/domains/ai/uitest/hooks/use-team-conn-id.ts
/**
 * 发布 / 同步的目标连接（DR 批3 Task 10：自 views/CaseListView 原样搬出，用例页
 * 与用例详情页共用；R72 同源口径）：已配置 memberAk 且已连接者取首个；无则
 * 发布面 toast 连接提示（团队 tab 面板独立判定，本地面互不影响）。
 * 查询键 ["server","connections"] 与主机页同一份，共享缓存。
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import ServerApi from "@/domains/ai/server/api/server.api";

export function useTeamConnId(): string | null {
  const connsQuery = useQuery({
    queryKey: ["server", "connections"],
    queryFn: () => ServerApi.listConnections(),
  });
  return useMemo(() => {
    const usable = (connsQuery.data?.connections ?? []).filter(
      (c) =>
        typeof c.memberAk === "string" &&
        c.memberAk.length > 0 &&
        c.state === "connected",
    );
    return usable.length > 0 ? usable[0].id : null;
  }, [connsQuery.data]);
}
