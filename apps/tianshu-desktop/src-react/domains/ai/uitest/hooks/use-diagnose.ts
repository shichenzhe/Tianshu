// src-react/domains/ai/uitest/hooks/use-diagnose.ts
/**
 * 「AI 解释」诊断触发的页面级编排（uitest AI 判定批 3，AJ18/AJ20/AJ21）：
 * - 入口守卫照 use-run-launcher：在途集合放 ref（Set<number>，键 runId），
 *   同一拍连点两次只发起一次；diagnosingIds 是渲染用的镜像（state 只为让
 *   持有者重渲染）。完成后的再次点击天然允许（AJ21 重复生成覆盖——诊断
 *   属于那次 run，不建新行）。
 * - 成功只失效该 run 的详情查询（["uitest","run",runId]——runGet 的键）：
 *   重取带新 diagnosisText 上屏，单一数据源，不做本地 override。
 * - 失败 toast 明示原因（AJ21）：{ok:false} 的文案是服务端拼好的 error 原
 *   文，toast 直显（免 try/catch）；网络层异常（invoke 拒绝）toast 兜底文
 *   案——common 命名空间没有 operationFailed 键（实况核对），用
 *   uitest:list.actionFailed（同页「重新运行」失败的同一先例），消息经
 *   mapIpcError 去壳映射。
 */
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi } from "../api/uitest.api";

/** 发起「AI 解释」诊断（页面接线：运行结果页错误摘要卡的按钮） */
export function useDiagnose(caseId: number) {
  const queryClient = useQueryClient();
  const { t } = useTranslation(["uitest"]);
  // 在途集合（入口守卫的判据）与渲染用的镜像：state 只为让持有者重渲染
  const inFlight = useRef(new Set<number>()).current;
  const [diagnosingIds, setDiagnosingIds] = useState<readonly number[]>([]);

  const diagnose = useCallback(
    async (runId: number): Promise<void> => {
      if (inFlight.has(runId)) return;
      inFlight.add(runId);
      setDiagnosingIds([...inFlight]);
      try {
        const result = await UitestApi.aiDiagnose(runId, caseId);
        if (result.ok) {
          await queryClient.invalidateQueries({
            queryKey: ["uitest", "run", runId],
          });
        } else {
          toast.error(result.error);
        }
      } catch (cause) {
        toast.error(
          t("uitest:list.actionFailed", { message: mapIpcError(cause) }),
        );
      } finally {
        inFlight.delete(runId);
        setDiagnosingIds([...inFlight]);
      }
    },
    [caseId, inFlight, queryClient, t],
  );

  return { diagnose, diagnosingIds };
}
