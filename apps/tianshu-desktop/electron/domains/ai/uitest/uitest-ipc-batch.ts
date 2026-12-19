// electron/domains/ai/uitest/uitest-ipc-batch.ts
/**
 * 批量运行两通道（DR 批1 Task 8，DR23/DR69）：uitest:runMany——按入参顺序
 * 在主进程里逐个重放，进度经事件 uitest:batchProgress 推送；uitest:
 * runManyCancel——停止（跑完手里这个再停）。顺序执行、停止与事件时序的
 * 状态机在 case-batch-run.ts（纯逻辑）；由 registerUitestIpc 末尾转调注册
 * ——Application 装配与 E2E 冒烟都只调 registerUitestIpc，通道集合对外仍是
 * 一个入口。本文件不 import uitest-ipc.ts（很重的装配模块，互引还会成环）
 * ——replayCase 由它在调用时注入，事件推送也由它给（sendScreencastFrame 面）。
 * - 入参走 ipc-args 的 requireCaseIds：非空整数数组、去重保序、上限 500
 *   （超过明确报错）；坏入参在占用批量槽位之前就被拒。
 * - 归属在注入的 replay 里按 userId 查用例：别人的 / 不存在的 id 抛错，
 *   被收进结果行（status "error"）、不建运行行，后面的用例照跑。
 * - 日志（userId 在本批只用于此）：开始一条、结束一条带结果分布。
 */
import { handleUser } from "../../../commons/ipc-user";
import Log from "../../../commons/Log";
import { requireCaseIds } from "./ipc-args";
import {
  cancelCaseBatch,
  runCasesInBatch,
  type BatchProgressEvent,
  type BatchReplayResult,
  type BatchRunItem,
} from "./case-batch-run";

/** 结束日志里的结果分布（通过 / 失败 / 异常 / 跳过各几个） */
function tally(items: BatchRunItem[]): string {
  const count = (status: BatchRunItem["status"]) =>
    items.filter((item) => item.status === status).length;
  return `通过 ${count("passed")}、失败 ${count("failed")}、异常 ${count("error")}、跳过 ${count("skipped")}`;
}

/** 注册批量运行两通道（registerUitestIpc 末尾调一次） */
export function registerUitestBatchIpc(deps: {
  replay: (userId: number, caseId: number) => Promise<BatchReplayResult>;
  emit: (event: BatchProgressEvent) => void;
}): void {
  handleUser(
    "uitest:runMany",
    async (_event, userId, input: { caseIds?: unknown }) => {
      // 校验先于占槽：坏入参被拒后不会留下一个「进行中」的批量
      const caseIds = requireCaseIds(input?.caseIds);
      Log.info(
        `uitest 批量运行开始（userId ${userId}，${caseIds.length} 个用例）`,
      );
      const items = await runCasesInBatch(userId, caseIds, {
        replay: (caseId) => deps.replay(userId, caseId),
        emit: deps.emit,
      });
      Log.info(`uitest 批量运行结束（userId ${userId}，${tally(items)}）`);
      return items;
    },
  );

  // 停止不校验发起者：批量是主进程里的单个槽位、不分用户（DR23——同一
  // 时间只许一个手动批量），停的就是当前这一个
  handleUser("uitest:runManyCancel", async () => ({
    cancelled: cancelCaseBatch(),
  }));
}
