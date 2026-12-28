// src-react/domains/ai/uitest/hooks/use-team-conn-id.ts
/**
 * 发布 / 同步的目标连接（DR 批3 Task 10：自 views/CaseListView 原样搬出，用例页
 * 与用例详情页共用；R72 同源口径）：已配置 memberAk 且已连接者取首个；无则
 * 发布面 toast 连接提示（团队 tab 面板独立判定，本地面互不影响）。
 * 查询键 ["server","connections"] 与主机页同一份，共享缓存。
 * 工作流团队共享批（2026-12-28 Task 7）起选取规则抽成 firstTeamConnection 导出——
 * 编排域的 hooks/use-graph-team-conn 复用同一口径（还要读该连接的能力清单）。
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import ServerApi, {
  type ConnectionView,
} from "@/domains/ai/server/api/server.api";

/** 团队面的目标连接：已配置成员身份且已连接者取首个；没有回 null */
export function firstTeamConnection(
  connections: readonly ConnectionView[] | undefined,
): ConnectionView | null {
  const usable = (connections ?? []).filter(
    (c) =>
      typeof c.memberAk === "string" &&
      c.memberAk.length > 0 &&
      c.state === "connected",
  );
  return usable.length > 0 ? usable[0] : null;
}

export function useTeamConnId(): string | null {
  const connsQuery = useQuery({
    queryKey: ["server", "connections"],
    queryFn: () => ServerApi.listConnections(),
  });
  return useMemo(
    () => firstTeamConnection(connsQuery.data?.connections)?.id ?? null,
    [connsQuery.data],
  );
}
