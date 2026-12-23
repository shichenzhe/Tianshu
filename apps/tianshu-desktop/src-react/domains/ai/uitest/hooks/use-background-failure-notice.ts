// src-react/domains/ai/uitest/hooks/use-background-failure-notice.ts
/**
 * 已有数据时后台重拉失败的提示（DR 批4 Task 12 收成一份，台账 P3-92）：用例页
 * （useCaseTable 的 backgroundError，文案 uitest:list.loadFailedWithReason——带原因；
 * 出错态的标题 list.loadFailed 自 DR 批4 修复波 S-1 起不带原因，原因由基件
 * load-states 的原因行出）、概览页
 * （useOverview 的 backgroundError，文案 uitest:overview.refetchFailed）与运行
 * 记录页（目录列表的重取失败，文案 uitest:runs.folderLoadFailed）共用——首次加载
 * 就失败的查询进出错态由页面自己管，不在这里。
 * 依赖取「原因 + 该查询第几次失败」：同一原因连着失败两次也各提示一次（点「刷新」
 * 失败不能像没反应）。这个形状（BackgroundFailure）定义在这里：产出它的 hook
 * （useCaseTable / useOverview）与消费它的这里是同一份，共用 hook 不反过来依赖
 * 页面 hook 的类型（DR 批4 修复波 C2-4）。
 */
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

/** 已有数据时的后台重拉失败（不进出错态）：原因与这是该查询第几次失败——
 *  页面按它提示，同一原因连着失败两次也各提示一次（点「刷新」失败不能像
 *  没反应） */
export interface BackgroundFailure {
  message: string;
  attempt: number;
}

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
