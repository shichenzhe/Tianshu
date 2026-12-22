// src-react/domains/ai/uitest/components/overview/recent-runs-card.tsx
/**
 * 「最近运行」区块卡（DR 批4 Task 7；规格 DR52；裁定 B4-9）：概览页最下面一张卡。
 * - 直接调 uitest:runListAll 取最近十条（{ workspaceId, offset: 0, limit: 10 }），不给
 *   概览通道再加一项；查询键 ["uitest","runs","recent",workspaceId] 挂在 ["uitest","runs"]
 *   前缀下——uitest:runStarted 的全局失效盖得到，一开跑就出现在列表里（运行中的行）。
 * - 标题行右侧「查看全部」链接到运行记录页（RUNS_PATH）；点一行进这次运行的结果页
 *   （来路 state 带用例 id，与运行记录页的 openRun 同一款）。
 * - 三种非就绪形态 + 表格：读取中（运行记录页的 RunsLoading 同款：转圈 + 「正在读取
 *   运行记录…」）/ 首次读取失败（RunsLoadError，带重试；仪表盘其余部分照常在）/
 *   一条都没有（一句「还没有运行记录」）/ 表格（components/runs-table 的 RunTable，包在
 *   max-h-[30rem] 的 flex 列里——表头粘在框顶，十行不必把整页撑长）。有数据之后的
 *   重取失败：表格留在原处（这张卡不提示）。
 * - 目录名：useFolderList 拼成 id → 名称的表（运行记录页同款拼法）；目录读取失败时行
 *   的第二行按「未分组」显示（RunTable 的口径），这张卡不另提示。
 */
import { useMemo } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  UitestApi,
  type UitestFolderRow,
  type UitestRunListPage,
  type UitestRunListRow,
} from "../../api/uitest.api";
import { RUNS_PATH } from "../../lib/run-list";
import { useFolderList } from "../../hooks/use-folder-list";
import { RunTable } from "../runs-table";
import { RunsLoadError, RunsLoading } from "../runs-states";
import { SectionCard } from "./section-card";

/** 最近运行取几条（DR52） */
const RECENT_LIMIT = 10;

/** 最近十条（B4-9）：键挂在 ["uitest","runs"] 前缀下（runStarted 的全局失效盖得到） */
function useRecentRuns(workspaceId: number): UseQueryResult<UitestRunListPage> {
  return useQuery({
    queryKey: ["uitest", "runs", "recent", workspaceId],
    queryFn: () =>
      UitestApi.runListAll({ workspaceId, offset: 0, limit: RECENT_LIMIT }),
  });
}

/** 目录 id → 名称（运行记录页同款拼法） */
function folderNamesOf(
  folders: UitestFolderRow[] | undefined,
): ReadonlyMap<number, string> {
  return new Map(
    (folders ?? []).map((folder) => [folder.id, folder.name] as const),
  );
}

/** 三种非就绪形态，或表格 */
function RecentRunsBody({
  recent,
  folderNames,
  onOpen,
}: {
  recent: UseQueryResult<UitestRunListPage>;
  folderNames: ReadonlyMap<number, string>;
  onOpen: (row: UitestRunListRow) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const data = recent.data;
  if (data === undefined) {
    if (recent.isError) {
      return (
        <RunsLoadError
          error={recent.error}
          onRetry={() => void recent.refetch()}
        />
      );
    }
    return <RunsLoading />;
  }
  if (data.rows.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">{t("uitest:runs.empty")}</p>
    );
  }
  return (
    <div className="flex max-h-[30rem] flex-col">
      <RunTable rows={data.rows} folderNames={folderNames} onOpen={onOpen} />
    </div>
  );
}

export function RecentRunsCard({
  workspaceId,
}: {
  workspaceId: number;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  const recent = useRecentRuns(workspaceId);
  const folders = useFolderList(workspaceId, { enabled: true });
  const folderNames = useMemo(
    () => folderNamesOf(folders.data),
    [folders.data],
  );
  // 行点击：进这次运行的结果页，来路带上用例 id（运行记录页的 openRun 同一款）
  const openRun = (row: UitestRunListRow) =>
    navigate(`${RUNS_PATH}/${row.id}`, { state: { caseId: row.caseId } });
  return (
    <SectionCard
      title={t("uitest:overview.recentTitle")}
      testId="overview-recent"
      action={
        <Link
          data-testid="overview-view-all"
          to={RUNS_PATH}
          className="text-xs text-primary hover:underline"
        >
          {t("uitest:overview.viewAll")}
        </Link>
      }
    >
      <RecentRunsBody
        recent={recent}
        folderNames={folderNames}
        onOpen={openRun}
      />
    </SectionCard>
  );
}
