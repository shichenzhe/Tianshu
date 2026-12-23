// src-react/domains/ai/uitest/components/load-states.tsx
/**
 * 「读取中」与「出错且没有数据（带重试）」两个整块状态的基件（DR 批4 Task 7 修复轮 1；
 * 复杂度约束「重复两次及以上就抽函数」）：运行记录页（RunsView、用例详情的运行记录
 * 标签页、概览「最近运行」卡）与概览页两处的非就绪态此前逐字相同、只差 testid 与
 * 文案键——收成这一份，日后改样式 / 结构只改这里，不会改一处漏一处。
 * - LoadingState：转圈 + 一句话（居中一行）。
 * - LoadErrorState：警示图标 + 标题句 + 原因（error 为 null 时不出）+「重试」。
 * 运行记录页与概览页的非就绪态共用；域内的 testid 与文案键由包装给
 * （components/runs-states 的 RunsLoading / RunsLoadError、components/overview/
 * overview-states 的 OverviewLoading / OverviewLoadError）——包装只负责自己的 testid、
 * 文案键与导出名，调用点与测试不认基件。
 * DR 批4 修复波 S-1 起另有三页直接用基件（不另包，调用点自己给 testid 与文案键）：
 * 运行结果页（RunView：run-view-loading / run-view-error / run-view-retry）、用例详情页
 * （CaseDetailView：case-detail-loading / case-detail-error / case-detail-retry）、用例页
 * （CaseListView：cases-loading / cases-error / cases-retry）——此前三页各有一份同形的
 * 私有件。用例页与详情页的出错态原因原拼在标题里（文案键带 {{message}}），S-1 起
 * 交给这里的原因行、标题键不带原因；带原因的那句留给 toast（list.loadFailedWithReason）。
 * 「重试」是公共文案 common:retry，基件自己取；其余文案键由调用方给、都带命名空间
 * （这里挂 common 只是写法上给出缺省命名空间）。原因经 mapIpcError；悬停串引 HOVER_CLASS。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { HOVER_CLASS } from "./ui-classes";

export function LoadingState({
  testId,
  messageKey,
}: {
  /** 根节点的 data-testid（调用方域内） */
  testId: string;
  /** 那一句话的文案键（调用方域内，带命名空间） */
  messageKey: string;
}): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <div
      data-testid={testId}
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t(messageKey)}
    </div>
  );
}

export function LoadErrorState({
  testId,
  retryTestId,
  titleKey,
  error,
  onRetry,
}: {
  /** 根节点的 data-testid（调用方域内） */
  testId: string;
  /** 「重试」按钮的 data-testid（调用方域内） */
  retryTestId: string;
  /** 标题句的文案键（调用方域内，带命名空间） */
  titleKey: string;
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <div
      data-testid={testId}
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">{t(titleKey)}</p>
      {error !== null && (
        <p className="text-xs text-muted-foreground">{mapIpcError(error)}</p>
      )}
      <Button
        data-testid={retryTestId}
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}
