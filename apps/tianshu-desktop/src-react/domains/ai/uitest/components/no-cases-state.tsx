// src-react/domains/ai/uitest/components/no-cases-state.tsx
/**
 * 「一个用例都没有」的引导空态（DR 批1 Task 13，规格 DR27）：DR 批4 Task 7 从
 * views/CaseListView.tsx 原样搬出——用例页（目录范围里一个用例都没有）与概览页（一个
 * 工作空间都没有、或当前工作空间一个用例都没有，DR3、裁定 B4-21）共用。
 * - 「新建用例」：没有工作空间时禁用（对话框拿不到工作空间）；对话框由调用方挂。
 * - 「刷新」：远程 / 他处新建的用例靠它手动拉回来（工具条随表格缺席）；fetching
 *   时图标转圈。
 * - 「去新建任务」：链接到新建任务页——在对话里让 AI 录制生成。
 * 样式沿用旧用例页空态（empty-state：居中竖排、弱化图标与说明）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { FlaskConical, Link2, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyState } from "./empty-state";
import { HOVER_CLASS } from "./runs-classes";

export function NoCasesState({
  canCreate,
  fetching,
  onRefresh,
  onCreate,
}: {
  canCreate: boolean;
  fetching: boolean;
  onRefresh: () => void;
  onCreate: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <EmptyState
      icon={<FlaskConical className="h-12 w-12" aria-hidden="true" />}
      title={t("uitest:list.emptyTitle")}
      description={t("uitest:list.emptyHint")}
      actions={
        <>
          <Button onClick={onCreate} disabled={!canCreate}>
            <Plus aria-hidden="true" />
            {t("uitest:list.createButton")}
          </Button>
          <Button variant="outline" className={HOVER_CLASS} onClick={onRefresh}>
            {/* 在途转圈：远程 / 他处新建的用例靠它手动拉回来 */}
            <RefreshCw
              className={cn(fetching && "animate-spin")}
              aria-hidden="true"
            />
            {t("uitest:list.refreshButton")}
          </Button>
          <Button asChild variant="link">
            <Link to="/module/ai/new">
              <Link2 aria-hidden="true" />
              {t("uitest:list.goNewTask")}
            </Link>
          </Button>
        </>
      }
    />
  );
}
