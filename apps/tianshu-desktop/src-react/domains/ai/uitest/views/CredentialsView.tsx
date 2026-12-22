// src-react/domains/ai/uitest/views/CredentialsView.tsx
/**
 * 凭据页（DR 批4 Task 10 重建，规格 DR53 / DR54；路由 /module/ai/uitest/credentials，
 * 在模块壳下。DR 批1 Task 10 起这里只是旧 CredentialPanel 的壳，批 4 把面板重做成
 * 表格——卡片 + 行内重命名的旧面板随之删除）：顶部一行说明 + 右侧「刷新」，下面是
 * 七列表格（components/credentials/credentials-table：名称、状态、大小、被这些用例
 * 使用、最后使用、更新时间、⋯）。安全口径（spec §4.3）不变：不回显凭据内容（只给
 * 字节数与加密标记）、不在这里重录、不导出。
 * - 取数：键 ["uitest","credentials"]——TeamVaultPanel、发布携带对话框、用例详情页
 *   共用这个键与 UitestCredentialRow 类型，重命名 / 删除成功后失效它，各处一起刷新。
 * - 四态（照运行记录页 RunsView 的形状）：读取中 / 出错且没有数据（「重试」重新
 *   取数）/ 空 / 就绪。出错只算首次读取就失败的查询；有数据之后的重取失败（比如点
 *   「刷新」时库锁着）表格留在原处、不进出错态——运行记录页对运行列表的同一口径。
 *   读取中与出错两个是 components/load-states 的基件（域内的 testid 与文案键在这里
 *   给）；空态沿用 EmptyState。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { UitestApi, type UitestCredentialRow } from "../api/uitest.api";
import { CredentialsTable } from "../components/credentials/credentials-table";
import { EmptyState } from "../components/empty-state";
import { LoadErrorState, LoadingState } from "../components/load-states";
import { HOVER_CLASS } from "../components/runs-classes";

export default function CredentialsView(): JSX.Element {
  const query = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
  });
  if (query.isPending) {
    return (
      <LoadingState
        testId="credentials-loading"
        messageKey="uitest:credentials.loading"
      />
    );
  }
  // 出错只算首次读取就失败的（没有数据可显示）；有数据之后的重取失败不打断表格
  if (query.isError && query.data === undefined) {
    return (
      <LoadErrorState
        testId="credentials-error"
        retryTestId="credentials-retry"
        titleKey="uitest:credentials.loadFailed"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const rows = query.data ?? [];
  if (rows.length === 0) return <NoCredentialsState />;
  return <CredentialsPane rows={rows} onRefresh={() => void query.refetch()} />;
}

/** 空态：一条凭据都没有 */
function NoCredentialsState(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="credentials-empty"
      className="flex min-h-0 flex-1 flex-col"
    >
      <EmptyState
        icon={<KeyRound className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:credentials.empty")}
      />
    </div>
  );
}

/** 就绪态：一行说明 + 右侧「刷新」，下面是表格 */
function CredentialsPane({
  rows,
  onRefresh,
}: {
  rows: UitestCredentialRow[];
  onRefresh: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="credentials"
      className="flex min-h-0 flex-1 flex-col gap-3 p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-muted-foreground">
          {t("uitest:credentials.intro")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="credentials-refresh"
          className={cn("h-7 shrink-0", HOVER_CLASS)}
          onClick={onRefresh}
        >
          <RefreshCw className="mr-1 h-4 w-4" aria-hidden="true" />
          {t("uitest:credentials.refreshButton")}
        </Button>
      </div>
      <CredentialsTable rows={rows} />
    </div>
  );
}
