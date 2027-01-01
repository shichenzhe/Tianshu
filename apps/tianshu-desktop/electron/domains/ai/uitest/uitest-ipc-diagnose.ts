/**
 * uitest:aiDiagnose 通道（AJ18，spec 2026-12-31-uitest-llm-judgment §5.3，
 * 批 3）：失败 run 一键「AI 解释」。独立小文件（overview / case-detail 的
 * 末尾转调先例——uitest-ipc.ts 保持薄转调不加 handler 代码），本文件只做
 * 通道面：
 * - 归属校验走 getRunWithSteps（run→case→userId 内含，非本人与不存在
 *   同报 null，不泄露存在性）；
 * - caseId 入参防串（run.caseId 不符同报——runId+caseId 组合探不出
 *   存在性）；
 * - running 拒绝（AJ21 按钮只在失败 run 出，主进程防御性再拦）；
 * - per-run 在途（Set<number>）、模型解析缺省候选链、失败步 ±2 窗口与
 *   三段式 prompt、成功落列 testRun.diagnosisText / 失败不落列都在
 *   uitest-diagnose.ts 编排（单测见 tests/ai/uitest-diagnose.test.ts）。
 * 出参判别联合（AJ18）：业务拒绝一律 {ok:false, error}——渲染层 toast
 * 直显文案免 try/catch（setBaseline 先例）。不 import uitest-ipc.ts
 * （重装配模块互引成环，uitest-ipc-batch 先例）。
 */
import { handleUser } from "../../../commons/ipc-user";
import { requireIntId } from "./ipc-args";
import UitestRepo from "./uitest.repo";
import { diagnoseRun } from "./uitest-diagnose";

/** 注册失败诊断通道（registerUitestIpc 末尾调一次）。handler 与其余通道
 *  一样写成 async：入参校验抛出的错以 rejected Promise 交回调用方（真实
 *  handleUser 的包装本来也是 async） */
export function registerUitestDiagnoseIpc(): void {
  handleUser(
    "uitest:aiDiagnose",
    async (
      _event,
      userId,
      runId: unknown,
      caseId: unknown,
    ): Promise<
      { ok: true; diagnosis: string } | { ok: false; error: string }
    > => {
      const rid = requireIntId(runId, "runId");
      const cid = requireIntId(caseId, "caseId");
      // 归属内含（run→case→userId）：非本人与不存在同报 null
      const detail = await UitestRepo.getRunWithSteps(rid, userId);
      if (detail === null || detail.run.caseId !== cid) {
        return { ok: false as const, error: "运行不存在或无权访问" };
      }
      // AJ21：诊断只对已收口的 run——running 拒绝（按钮只在失败 run 出，
      // 这里是主进程防御性再拦）
      if (detail.run.status === "running") {
        return { ok: false as const, error: "运行尚未结束，结束后再试" };
      }
      return diagnoseRun(userId, { run: detail.run, steps: detail.steps });
    },
  );
}
