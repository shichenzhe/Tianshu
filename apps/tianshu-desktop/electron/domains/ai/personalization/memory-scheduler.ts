/**
 * 记忆定时器（spec §5.2）：30s tick 决策 + 启动补跑（>24h 延迟 90s）。
 * 在途互斥走 memory-inflight 共享模块（与 memory.service 手动触发共用，
 * 定时与手动不并发）；退出时 stop 统一 abort 在途请求；失败静默记日志
 * 并将原因持久化 memoryLastError 供设置页展示（修订 A），等下一轮
 * （I1：失败后 10 分钟内不再尝试）。90s 补跑评估无论结果均消费
 * 补跑标志（M4），未满足 24h 时不再阻塞夜间窗口分支。provider/model
 * 查询面由外部注入（repo 构造器注册 IPC，此处二次 new 会因重复注册抛错，
 * 故复用 Application 已建实例）。
 */
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { setAppOption } from "../../app-settings/option-store";
import {
  compileMemory,
  fetchRecentConversation,
  resolveMemoryModel,
  type MemoryModelContext,
  type MemoryModelRow,
  type ProviderRuntimeSource,
} from "./memory-compiler";
import { loadPersonalization } from "./personalization.repo";
import {
  persistPersonalizationOption,
  readMemoryCompileText,
} from "./memory-file";
import {
  PERSONALIZATION_LIMITS,
  memoryLastErrorKeyFor,
  memoryLastCompiledAtKeyFor,
  memoryProfileKeyFor,
} from "./personalization.config";
import { abortInflight, acquire, isInflight, release } from "./memory-inflight";

const TICK_MS = 30_000;
const CATCHUP_DELAY_MS = 90_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 失败退避（I1）：编译失败后距下次尝试的最小间隔 */
export const RETRY_BACKOFF_MS = 10 * 60 * 1000;

export interface MemoryTickState {
  enabled: boolean;
  inflight: boolean;
  lastCompiledAt: string;
  catchUpPending: boolean;
  /** 上次尝试（含失败）的 epoch ms；0/缺省 = 从未尝试（I1 失败退避） */
  lastAttemptAt?: number;
}

export type MemoryTickDecision = "compile" | "catchUp" | "noop";

/** scheduler 依赖注入面（tickMs 测试可注入；repo 为 Application 已建实例） */
export interface MemorySchedulerDeps {
  providerRepo: ProviderRuntimeSource;
  modelRepo: {
    getById(id: number): Promise<MemoryModelRow | null>;
    /** v12 隔离：个性化记忆为本机全局，兜底模型从全体用户启用池解析 */
    listAllEnabledAnyUser(): Promise<MemoryModelRow[]>;
  };
  tickMs?: number;
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** 决策纯函数（注入时钟可测） */
export function decideMemoryTick(
  state: MemoryTickState,
  now: Date,
): MemoryTickDecision {
  if (!state.enabled || state.inflight) {
    return "noop";
  }
  // I1 失败退避：距上次尝试 <10 分钟 → noop（窗口内与补跑路径均拦截）
  const lastAttemptAt = state.lastAttemptAt ?? 0;
  if (lastAttemptAt > 0 && now.getTime() - lastAttemptAt < RETRY_BACKOFF_MS) {
    return "noop";
  }
  if (state.catchUpPending) {
    const last = state.lastCompiledAt ? new Date(state.lastCompiledAt) : null;
    const overdue = last === null || now.getTime() - last.getTime() > DAY_MS;
    return overdue ? "catchUp" : "noop";
  }
  const hour = now.getHours();
  if (hour < 2 || hour >= 4) {
    return "noop";
  }
  const last = state.lastCompiledAt ? new Date(state.lastCompiledAt) : null;
  return last && isSameLocalDay(last, now) ? "noop" : "compile";
}

export default class MemoryScheduler {
  private timer: NodeJS.Timeout | null = null;
  private catchUpTimer: NodeJS.Timeout | null = null;
  private catchUpPending = false;
  /** I1 失败退避起点（批9 per-user：某用户失败不封锁其余用户的当轮整理） */
  private lastAttemptAt = new Map<number, number>();

  constructor(private deps: MemorySchedulerDeps) {}

  start(): void {
    // 启动补跑（spec §5.2）：90s 计时到点挂补跑标志并评估一轮；评估后
    // 无论结果均消费标志（M4）——未满 24h 时不再阻塞夜间窗口分支，
    // 等 02:00-04:00 窗口触发
    this.catchUpTimer = setTimeout(() => {
      this.catchUpPending = true;
      void this.tick().finally(() => {
        this.catchUpPending = false;
      });
    }, CATCHUP_DELAY_MS);
    this.timer = setInterval(
      () => void this.tick(),
      this.deps.tickMs ?? TICK_MS,
    );
    Log.info("记忆调度器已启动");
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.catchUpTimer) {
      clearTimeout(this.catchUpTimer);
      this.catchUpTimer = null;
    }
    // 共享在途槽统一 abort（含 service 手动触发的在途，spec §5.2 退出语义）
    abortInflight();
  }

  private async loadState(userId: number): Promise<MemoryTickState> {
    const config = await loadPersonalization(userId);
    return {
      enabled: config.memoryEnabled,
      inflight: isInflight(),
      lastCompiledAt: config.memoryLastCompiledAt,
      catchUpPending: this.catchUpPending,
      lastAttemptAt: this.lastAttemptAt.get(userId),
    };
  }

  /**
   * 批9 P2.1 per-user 迭代：画像按 `personalization.<userId>.*` 命名空间
   * 拆行后，夜间窗口逐用户决策并整理（id 升序；素材按该用户会话过滤，
   * A 的对话不进 B 的画像）。单用户失败记录该用户失败原因后继续其余
   * 用户（退避按用户独立计数——A 失败不封锁 B 的当轮整理）。user 表空
   * （全新库未注册）→ 无整理对象，静默空转。
   */
  private async tick(): Promise<void> {
    try {
      const users = await prisma.user.findMany({
        select: { id: true },
        orderBy: { id: "asc" },
      });
      for (const user of users) {
        const decision = decideMemoryTick(
          await this.loadState(user.id),
          new Date(),
        );
        if (decision === "noop") {
          continue;
        }
        await this.run(user.id);
      }
    } catch (error) {
      Log.warn("记忆定时 tick 异常", error);
    }
  }

  /** 执行一次整理（共享 inflight 互斥；失败记录退避起点）。catchUp 标志
   *  不在此消费——per-user 迭代须贯穿整轮（start 的 finally 在整轮
   *  tick 结束后统一消费，M4 语义不变） */
  private async run(userId: number): Promise<void> {
    const abort = acquire();
    if (!abort) {
      return;
    }
    try {
      await this.compileOnce(userId, abort.signal);
    } catch (error) {
      this.lastAttemptAt.set(userId, Date.now()); // I1：10 分钟退避起点
      await this.recordError(userId, error); // 失败可观测（修订 A）
      Log.warn("记忆整理失败（10 分钟后重试）", error);
    } finally {
      release(abort);
    }
  }

  /** 失败原因写入该用户 memoryLastError（限长 200）供设置页展示；写失败仅记日志 */
  private async recordError(userId: number, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    const reason = `记忆整理失败：${message}`.slice(
      0,
      PERSONALIZATION_LIMITS.memoryLastError,
    );
    try {
      await setAppOption(prisma.option, memoryLastErrorKeyFor(userId), reason);
    } catch (saveError) {
      Log.warn("写入 memoryLastError 失败", saveError);
    }
  }

  private async compileOnce(
    userId: number,
    signal: AbortSignal,
  ): Promise<void> {
    const currentMemory = await this.currentMemoryOf(userId);
    const material = await fetchRecentConversation(prisma, 7, 30000, userId);
    const model = material === "" ? null : await this.resolveModel();
    if (model === null) {
      // 无对话材料 / 无可用模型：静默跳过（spec §5.3，不更新 LastCompiledAt）
      return;
    }
    const memory = await compileMemory({
      currentMemory,
      material,
      instructionMode: false,
      model,
      signal,
    });
    await this.persist(userId, memory);
  }

  /** 整理输入用的当前记忆（RM34）：记忆文件全文（带整理输入安全帽）；文件缺席
   *  回落生效副本 */
  private async currentMemoryOf(userId: number): Promise<string> {
    const config = await loadPersonalization(userId);
    return readMemoryCompileText(userId, config.memoryProfile);
  }

  private resolveModel(): Promise<MemoryModelContext | null> {
    // 兜底模型池保持「全体用户启用模型」（listAllEnabledAnyUser，v12
    // 裁定沿用）：整理是本机后台行为，模型池按机器级取用与开关/强指定
    // 的 app 级语义一致——「每用户独立候选池」的多用户语义挂账（单机
    // 多账号下他账号配置的模型可被借用；候选序仍有设置页强指定与
    // workspace 默认模型在前，日常路径不受影响）
    return resolveMemoryModel(this.deps.providerRepo, this.deps.modelRepo, () =>
      this.deps.modelRepo.listAllEnabledAnyUser(),
    );
  }

  private async persist(userId: number, memory: string): Promise<void> {
    // MF（RM14）：画像落记忆文件（真源）+ 影子行
    await persistPersonalizationOption(memoryProfileKeyFor(userId), memory);
    await setAppOption(
      prisma.option,
      memoryLastCompiledAtKeyFor(userId),
      new Date().toISOString(),
    );
    // 成功清除失败标记（修订 A）；无材料/无模型早退不写不清
    // （跳过不算失败）
    await setAppOption(prisma.option, memoryLastErrorKeyFor(userId), "");
  }
}
