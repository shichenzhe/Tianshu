// src-react/domains/ai/uitest/components/overview/overview-states.tsx
/**
 * 概览页的两个非就绪态（DR 批4 Task 7；规格 DR3；裁定 B4-21）：照运行记录页的
 * RunsLoading / RunsLoadError（components/runs-states.tsx）的同款——
 * - 读取中 overview-loading：「正在读取概览…」（工作空间未到，或启用中的概览查询未到）；
 * - 出错且没有数据 overview-error（原因 + 「重试」）：只算首次读取就失败的查询。
 * 另外两个形态不在这一页自己的件里：一个用例都没有 → 用例页的引导空态
 * （components/no-cases-state.tsx）；就绪 → views/OverviewView 的 OverviewPane。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { HOVER_CLASS } from "../runs-classes";

export function OverviewLoading(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="overview-loading"
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t("uitest:overview.loading")}
    </div>
  );
}

export function OverviewLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="overview-error"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">
        {t("uitest:overview.loadFailed")}
      </p>
      {error !== null && (
        <p className="text-xs text-muted-foreground">{mapIpcError(error)}</p>
      )}
      <Button
        data-testid="overview-retry"
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}
