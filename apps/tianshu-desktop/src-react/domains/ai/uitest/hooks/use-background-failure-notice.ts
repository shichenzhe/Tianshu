// src-react/domains/ai/uitest/hooks/use-background-failure-notice.ts
/**
 * 已有数据时后台重拉失败的提示（DR 批4 Task 12 收成一份，台账 P3-92）：用例页
 * （useCaseTable 的 backgroundError，文案 uitest:list.loadFailed）与运行记录页
 * （目录列表的重取失败，文案 uitest:runs.folderLoadFailed）共用——首次加载就失败
 * 的查询进出错态由页面自己管，不在这里。
 * 依赖取「原因 + 该查询第几次失败」：同一原因连着失败两次也各提示一次（点「刷新」
 * 失败不能像没反应）。
 */
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { BackgroundFailure } from "./use-case-table";

/** @param notice 后台重拉失败的原因与次数；没有这样的失败则 null
 *  @param messageKey 文案键（带 {{message}} 插值） */
export function useBackgroundFailureNotice(
  notice: BackgroundFailure | null,
  messageKey: string,
): void {
  const { t } = useTranslation(["uitest"]);
  const message = notice?.message ?? null;
  const attempt = notice?.attempt ?? 0;
  useEffect(() => {
    if (message !== null) {
      toast.error(t(messageKey, { message }));
    }
  }, [message, attempt, messageKey, t]);
}
