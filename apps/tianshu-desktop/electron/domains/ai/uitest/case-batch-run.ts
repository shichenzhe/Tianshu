// electron/domains/ai/uitest/case-batch-run.ts
/**
 * 批量运行的纯逻辑（DR 批1 Task 8，DR23/DR69）：按入参顺序在主进程里逐个
 * 重放（顺序、不并发——多个同时跑太吃资源），每个用例开跑与跑完各推一条
 * 进度事件，整批结束推 done；可以停止（「跑完手里这个再停」，余下的记
 * skipped）；同一时间只允许一个手动批量（已有在跑就报错）。它与手动单跑、
 * 定时回归、会话里的验证运行之间不加互斥——现状这几类本来就能同时进行。
 * 零 Electron 依赖：重放与事件推送都靠注入（vitest 直测），IPC 与日志在
 * 通道层（uitest-ipc-batch.ts）。
 * - 单个用例的重放抛错不拖累后面的：收进它的结果行（status "error"，文案
 *   取异常消息），finished 事件不带 runId——没有建出运行行可指。归属拒绝
 *   （用例不存在或无权访问）也走这条路：replayCase 按 userId 查不到就抛。
 * - 去重保序：同一个用例在一次批量里只跑一次（在首次出现的位置）。
 */

/** 一个用例在批量里的结局。skipped 只来自停止：轮到它之前整批已被停，
 *  它没有开跑 */
export interface BatchRunItem {
  caseId: number;
  status: "passed" | "failed" | "error" | "skipped";
  /** failed / error 的原因；通过的不带这个键 */
  error?: string;
}

/** 事件 uitest:batchProgress 的载荷（DR69）。started / finished 的 index 是
 *  这个用例在全量里的序号（从 1 起）；done 的 index 等于 total。 */
export interface BatchProgressEvent {
  phase: "started" | "finished" | "done";
  index: number;
  total: number;
  caseId?: number;
  runId?: number;
  status?: BatchRunItem["status"];
  cancelled?: boolean;
}

/** 单个用例重放的返回摘要（replayCase 返回值的结构子集——由通道层注入，
 *  本模块不 import 装配模块） */
export interface BatchReplayResult {
  id: number;
  status: "passed" | "failed" | "error";
  error: string | null;
}

/** runCasesInBatch 的注入面：重放一个用例、推一条进度事件 */
interface BatchRunDeps {
  replay: (caseId: number) => Promise<BatchReplayResult>;
  emit: (event: BatchProgressEvent) => void;
}

const BATCH_IN_PROGRESS = "已有批量运行在进行中";

/** 当前批量（DR23：同一时间只允许一个手动批量）。取消标志挂在批对象上，
 *  整批结束整个对象丢弃——上一批被停过不会带进下一批 */
let currentBatch: { cancelled: boolean } | null = null;

export function isCaseBatchRunning(): boolean {
  return currentBatch !== null;
}

/** 停止当前批量：没有批量在跑返回 false；有则置标志返回 true——手里那个
 *  用例照跑完，从下一个起不再开跑 */
export function cancelCaseBatch(): boolean {
  if (currentBatch === null) return false;
  currentBatch.cancelled = true;
  return true;
}

/** 异常的消息文本（非 Error 取 String）——uitest-ipc.ts / uitest-tools.ts
 *  同款的文件内私有副本：本模块零依赖，不为此 import 装配模块 */
function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** 重放的结局：正常返回取摘要（runId 可指）；抛错收成 error 结果行（文案
 *  取异常消息，没有运行行可指）——不让整批中断 */
async function replayOne(
  caseId: number,
  deps: BatchRunDeps,
): Promise<{ item: BatchRunItem; runId?: number }> {
  try {
    const summary = await deps.replay(caseId);
    return {
      runId: summary.id,
      item: {
        caseId,
        status: summary.status,
        ...(summary.error !== null ? { error: summary.error } : {}),
      },
    };
  } catch (cause) {
    return { item: { caseId, status: "error", error: describeCause(cause) } };
  }
}

/** 跑一个用例：推 started → 重放 → 推 finished */
async function runOneCase(
  caseId: number,
  index: number,
  total: number,
  deps: BatchRunDeps,
): Promise<BatchRunItem> {
  deps.emit({ phase: "started", index, total, caseId });
  const { item, runId } = await replayOne(caseId, deps);
  deps.emit({
    phase: "finished",
    index,
    total,
    caseId,
    ...(runId !== undefined ? { runId } : {}),
    status: item.status,
  });
  return item;
}

/** 没开跑的用例的结果行（停止后余下的） */
function skipped(caseId: number): BatchRunItem {
  return { caseId, status: "skipped" };
}

/**
 * 按顺序逐个重放，整批结束推 done；返回每个用例的结果行（与去重后的
 * 入参同序）。userId 本批不参与逻辑——归属在注入的 replay 里按它查用例，
 * 日志在通道层记；留在签名上供调用方对齐。
 */
export async function runCasesInBatch(
  userId: number,
  caseIds: number[],
  deps: {
    replay: (caseId: number) => Promise<BatchReplayResult>;
    emit: (event: BatchProgressEvent) => void;
  },
): Promise<BatchRunItem[]> {
  if (currentBatch !== null) throw new Error(BATCH_IN_PROGRESS);
  const batch = { cancelled: false };
  currentBatch = batch;
  const ids = [...new Set(caseIds)];
  const items: BatchRunItem[] = [];
  try {
    for (const [i, caseId] of ids.entries()) {
      // 开跑前看停止标志：上一个用例跑的时候被停 → 从这个起（含）都记
      // skipped，不再开跑、不发事件
      if (batch.cancelled) {
        items.push(...ids.slice(i).map(skipped));
        break;
      }
      items.push(await runOneCase(caseId, i + 1, ids.length, deps));
    }
    return items;
  } finally {
    // 先还槽位再推 done：done 的接收方若立刻发起下一批，不会撞上还没让出
    // 的槽位；emit 抛错（不该发生——广播面自己吞错）时槽位也已经还回去。
    // index 与 total 都取全量个数（停止时跳过的用例也算在内）
    currentBatch = null;
    deps.emit({
      phase: "done",
      index: ids.length,
      total: ids.length,
      cancelled: batch.cancelled,
    });
  }
}
