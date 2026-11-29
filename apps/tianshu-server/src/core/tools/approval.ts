/**
 * 审批协调器（自 mirror electron/domains/ai/agent/approval.ts 同构移植）：
 * write 工具挂起等待审批决议——服务端语境下决议由 session/approve 端点
 * （远程控制端应答）经 respond 注入。超时自动 deny（移动端 spec §4.3：
 * manual 模式应答方不在线时防永久挂死）；缺省 5 分钟，chat-runner 按
 * config approvalTimeoutMs 传值覆盖。挂起按会话维度隔离——会话收尾
 * 作废只及本会话，跨会话并发流互不影响（同 mirror 2026-10 修复）。
 * 持久化（A1 批 Task 5，消息级重建折中；同 mirror）：注入 persistence 时
 * request 落行、settle/voidAll 删行；重启后 restore() 扫未决行重建内存表
 * ——恢复行无活流等待者（resolve=null），决议经 onRestoredDecision 回调
 * 续跑（审批消费批 T3 起恢复面接线：决议先 preseedDecision 预注入本协调器
 * （一级+二级键）再续跑——续流内工具重触发审批即直通，决议跨中断传递；
 * server chat 无 checkpoint 面，续跑形态见 chat-runner.resumeRestoredApproval
 * 头注释）；恢复行不重挂超时（挂起审批重启不丢的字面语义——消亡路径只剩
 * 决议与会话新流收尾作废）。
 */
// 审批参数摘要单源（审批消费批 T1，mirror 同批）：@tianshu/core 纯函数，
// 协调器保持叶子模块（零宿主依赖——prisma/Logger 仍由适配器侧收口）
import { approvalArgsDigest } from '@tianshu/core';

type Resolver = (approved: boolean) => void;

/** 缺省审批挂起上限：5 分钟无应答自动拒绝 */
export const APPROVAL_TIMEOUT_MS = 300_000;

/** 挂起审批落库行（ApprovalPending 表；createdAt 由库端缺省） */
export interface ApprovalPendingMeta {
  toolCallId: string;
  sessionId: number;
  /** 会话归属用户（重启后续跑链 run 归属校验用；可空） */
  userId: number | null;
  toolName: string;
  argSummary: string;
  /** 挂起时会话最后一条 user 消息 id（锚定消息历史；可空） */
  messageId: number | null;
  /**
   * 审批参数摘要（审批消费批 T1）：sha256(toolName\n+JSON.stringify(args))
   * 截 16 hex，request 落行时计算——成员决议跨中断传递稳定键；旧行/缺席 null
   */
  argsDigest: string | null;
}

/** request 的落库上下文（sessionId/toolCallId/argSummary 由位参承载） */
export interface ApprovalRequestContext {
  userId?: number | null;
  toolName?: string;
  messageId?: number | null;
  /** 工具原始参数（落行时经 core approvalArgsDigest 算摘要；缺席=不落摘要） */
  args?: unknown;
}

/**
 * 持久化钩子（缺席 = 纯内存行为，与既有完全一致）。
 * 契约：实现自吞异常不 reject（落库失败降级为内存态——协调器保持
 * 零依赖叶子模块，日志与重试由适配器侧收口）
 */
export interface ApprovalPersistence {
  insert(meta: ApprovalPendingMeta): Promise<void>;
  remove(toolCallId: string): Promise<void>;
  list(): Promise<ApprovalPendingMeta[]>;
}

export interface ApprovalCoordinatorOptions {
  persistence?: ApprovalPersistence;
  /** 重启恢复行的决议回调：原流已死，决议以新输入续跑（消息级重建） */
  onRestoredDecision?: (meta: ApprovalPendingMeta, approved: boolean) => void;
}

/** 决议续跑指令前缀（落 user 消息行标明来源，[自动压缩] 先例） */
export const APPROVAL_RESUME_PREFIX = '[审批决议]';

/**
 * 决议续跑指令（消息级重建折中的核心语义；与 mirror 逐字同源——两仓模型
 * 可见指令同源，COMPACT_DIRECTIVE 先例）：决议 = 新用户输入，走既有 run
 * 链路续跑新流——原流的 agent 上下文经会话 message 历史自然延续（chat 本
 * 就逐 message 落库，重启丢失的只有未落库的当轮流）；被审批挡住的工具调用
 * 不原样恢复（全恢复 defer A2），指令明示模型按决议继续——批准时如仍需
 * 该操作由模型重新发起（重新触发审批门，语义诚实不越权）
 */
export function approvalResumeDirective(
  meta: Pick<ApprovalPendingMeta, 'toolName' | 'argSummary'>,
  approved: boolean,
): string {
  const action = `${meta.toolName}：${meta.argSummary}`;
  return approved
    ? `${APPROVAL_RESUME_PREFIX} 用户已批准应用重启前挂起的工具调用（${action}）。请基于以上对话继续完成用户的原始请求；如仍需该操作，请重新发起工具调用。`
    : `${APPROVAL_RESUME_PREFIX} 用户已拒绝应用重启前挂起的工具调用（${action}）。请勿执行该操作，以其他方式继续或向用户说明。`;
}

interface PendingEntry {
  /** 挂起所属会话（收尾作废按会话过滤） */
  sessionId: number;
  /** null = 重启恢复行：无活流等待者，决议走 onRestoredDecision */
  resolve: Resolver | null;
  timer: NodeJS.Timeout | null;
  meta: ApprovalPendingMeta;
  /** 落库 insert 在途标记（已 resolve 的）：settle 时链式补删防泄漏行 */
  insertDone: Promise<void> | null;
}

/** 预注入条目：一级（toolCallId）与二级（签名）双索引共享同一决议对象 */
interface PreseedEntry {
  sessionId: number;
  approved: boolean;
  /** 一级键（注册 toolCallId）：二级命中联动删除防残留误放行 */
  toolCallId: string;
  /**
   * 二级键 `${toolName}\n${argsDigest}`（挂 preseedsBySignature[sessionId]
   * 下）；null = 无摘要（T1 前旧行/缺席 args）——仅一级索引
   */
  secondaryKey: string | null;
}

export class ApprovalCoordinator {
  private pending = new Map<string, PendingEntry>();
  /**
   * 决议预注入注册表（A2 批 Task 4 裁定 2 重放+预注入）：恢复行决议
   * resume 原流时先在此登记（sessionId 随行——voidAll 按会话清，防未消费
   * 预注入泄漏误放行）；重放轮工具执行重触发审批时 request 命中即按预注入
   * 值立即 resolve（不重挂审批卡与超时定时器）。消费一次即失效（同 id 后续
   * 真实调用走正常挂起，不静默放行）。二级索引（审批消费批 T3 mirror，成员
   * 决议跨中断）：成员循环嵌在 dispatch 工具执行内的独立 runChatStream——
   * 恢复续跑轮成员重新生成新 toolCallId，一级必 miss。注册时按 (sessionId,
   * toolName, argsDigest)（T1 落行摘要）建第二索引，request 一级 miss 查
   * 二级——同会话同工具同参即命中同语义直通（异参异摘要不命中照常挂起）。
   * 一级/二级共享单条目：任一命中即整单消费（联动删另一索引，防残留误放行）；
   * 同签名后决议覆盖先决议（最近用户意图优先，测试钉）
   */
  private preseeds = new Map<string, PreseedEntry>();
  /** 二级索引：sessionId → (toolName\nargsDigest → 条目)——会话隔离复用 voidAll 口径 */
  private preseedsBySignature = new Map<number, Map<string, PreseedEntry>>();
  private readonly options?: ApprovalCoordinatorOptions;

  constructor(options?: ApprovalCoordinatorOptions) {
    this.options = options;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /**
   * 决议预注入（A2 批 Task 4；同 mirror）：恢复行决议路径在发起续跑前
   * 调用——登记 (toolCallId → approved)，重放轮 request 命中即直通。仅注册
   * 不校验挂起行在座：恢复行消费仍走 respond→settle 既有单一出口（settle
   * 先删行再回调 onRestoredDecision，预注入注册晚于行消费——二者协同而非
   * 重叠）；预注入值未消费时由会话轮收尾 voidAll 统一清（不跨轮泄漏）。
   * secondary（审批消费批 T3 mirror）：恢复行 toolName+argsDigest（T1 落行
   * 摘要）齐备时同建二级索引——成员循环重跑生成的新 toolCallId 一级 miss，
   * request 落到二级按签名命中同语义直通；摘要缺席仅一级（旧行为）
   */
  preseedDecision(
    toolCallId: string,
    approved: boolean,
    sessionId: number,
    secondary?: { toolName: string; argsDigest: string | null },
  ): void {
    const entry: PreseedEntry = {
      sessionId,
      approved,
      toolCallId,
      secondaryKey: null,
    };
    this.preseeds.set(toolCallId, entry);
    if (!secondary?.toolName || !secondary.argsDigest) {
      return;
    }
    const secondaryKey = `${secondary.toolName}\n${secondary.argsDigest}`;
    entry.secondaryKey = secondaryKey;
    const inner = this.innerOf(sessionId);
    // 同签名覆盖裁定（测试⑤钉）：后决议覆盖先决议——最近用户意图优先；
    // 被覆盖条目两索引同撤（决议单元原子性：不留半条旧决议直通）
    const existing = inner.get(secondaryKey);
    if (existing !== undefined && existing !== entry) {
      this.removePreseed(existing);
    }
    inner.set(secondaryKey, entry);
  }

  /** 二级索引内层（按会话取，缺席建空） */
  private innerOf(sessionId: number): Map<string, PreseedEntry> {
    let inner = this.preseedsBySignature.get(sessionId);
    if (!inner) {
      inner = new Map();
      this.preseedsBySignature.set(sessionId, inner);
    }
    return inner;
  }

  /** 预注入条目移除（守卫式——仅当索引仍指向该条目才删，覆盖竞态防误删） */
  private removePreseed(entry: PreseedEntry): void {
    if (this.preseeds.get(entry.toolCallId) === entry) {
      this.preseeds.delete(entry.toolCallId);
    }
    if (entry.secondaryKey !== null) {
      const inner = this.preseedsBySignature.get(entry.sessionId);
      if (inner?.get(entry.secondaryKey) === entry) {
        inner.delete(entry.secondaryKey);
      }
    }
  }

  /** 重启恢复行列表（移动端/控制端待审渲染用；活流条目不含——chunk 渲染） */
  listRestored(sessionId: number): ApprovalPendingMeta[] {
    const restored: ApprovalPendingMeta[] = [];
    for (const entry of this.pending.values()) {
      if (entry.resolve === null && entry.sessionId === sessionId) {
        restored.push(entry.meta);
      }
    }
    return restored;
  }

  request(
    sessionId: number,
    toolCallId: string,
    argSummary: string,
    timeoutMs: number = APPROVAL_TIMEOUT_MS,
    context?: ApprovalRequestContext,
  ): Promise<boolean> {
    // 预注入一级命中（A2 批 Task 4；同 mirror）：重放轮的审批重触发直通
    // ——立即按预注入值 resolve，消费一次即失效（不注册挂起、不落行、不挂
    // 超时）；联动撤二级（同决议整单消费，防残留误放行——T3 mirror）
    const preseeded = this.preseeds.get(toolCallId);
    if (preseeded !== undefined) {
      this.removePreseed(preseeded);
      return Promise.resolve(preseeded.approved);
    }
    // 摘要就近单算一次（二级查表与落行共用同一值——T1 落行语义不变）
    const argsDigest =
      context?.args === undefined
        ? null
        : approvalArgsDigest(context?.toolName ?? '', context.args);
    // 预注入二级命中（审批消费批 T3 mirror）：toolCallId 变化（成员循环
    // 重跑等不在主 checkpoint 内的工具重触发）时按 (sessionId, toolName,
    // argsDigest) 匹配同决议直通——同语义消费一次即失效；异参异摘要不命中
    // 照常挂起
    if (argsDigest !== null && (context?.toolName ?? '') !== '') {
      const secondaryKey = `${context?.toolName}\n${argsDigest}`;
      const bySignature = this.preseedsBySignature
        .get(sessionId)
        ?.get(secondaryKey);
      if (bySignature !== undefined) {
        this.removePreseed(bySignature);
        return Promise.resolve(bySignature.approved);
      }
    }
    const meta: ApprovalPendingMeta = {
      toolCallId,
      sessionId,
      userId: context?.userId ?? null,
      toolName: context?.toolName ?? '',
      argSummary,
      messageId: context?.messageId ?? null,
      argsDigest,
    };
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.settle(toolCallId, false), timeoutMs);
      // promise resolve 后不保活进程（远控长挂起场景不阻退出）
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      // 条目同步注册（respond 立即可命中）；落行异步 fire-and-forget，
      // 失败仅降级为不持久化（决议链不受影响）
      const entry: PendingEntry = {
        sessionId,
        resolve,
        timer,
        meta,
        insertDone: null,
      };
      this.pending.set(toolCallId, entry);
      const { persistence } = this.options ?? {};
      if (persistence) {
        // 契约：实现自吞异常不 reject（approval-store 适配收口日志）
        entry.insertDone = persistence.insert(meta);
      }
    });
  }

  respond(toolCallId: string, approved: boolean): boolean {
    return this.settle(toolCallId, approved);
  }

  /**
   * 重启恢复：扫未决行重建内存表（无超时、无活流等待者）。
   * 与活流同 toolCallId 冲突（理论不可达）时保活流、删孤儿行。
   */
  async restore(): Promise<ApprovalPendingMeta[]> {
    const { persistence } = this.options ?? {};
    if (!persistence) {
      return [];
    }
    const rows = await persistence.list();
    const restored: ApprovalPendingMeta[] = [];
    for (const meta of rows) {
      if (this.pending.has(meta.toolCallId)) {
        void persistence.remove(meta.toolCallId);
        continue;
      }
      this.pending.set(meta.toolCallId, {
        sessionId: meta.sessionId,
        resolve: null,
        timer: null,
        meta,
        insertDone: null,
      });
      restored.push(meta);
    }
    return restored;
  }

  /** 决议单一出口：命中即清定时器并出队（含删行），未命中返回 false */
  private settle(toolCallId: string, approved: boolean): boolean {
    const entry = this.pending.get(toolCallId);
    if (!entry) {
      return false;
    }
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
    }
    this.pending.delete(toolCallId);
    this.deleteRow(toolCallId, entry);
    if (entry.resolve !== null) {
      entry.resolve(approved);
    } else {
      // 恢复行决议：原流已死——交消息级续跑回调
      this.options?.onRestoredDecision?.(entry.meta, approved);
    }
    return true;
  }

  /** 删行：insert 在途时链式补删（先落行再删，防孤儿行跨重启残留） */
  private deleteRow(toolCallId: string, entry: PendingEntry): void {
    const { persistence } = this.options ?? {};
    if (!persistence) {
      return;
    }
    // 契约：remove 自吞异常不 reject（approval-store 适配收口日志）
    const remove = () => void persistence.remove(toolCallId);
    if (entry.insertDone !== null) {
      void entry.insertDone.then(remove);
    } else {
      remove();
    }
  }

  /** 会话收尾：作废该会话全部未决审批（resolve false），返回作废数量；
   *  同会话未消费预注入一并清（A2 批 Task 4；同 mirror——防跨轮泄漏误放行） */
  voidAll(sessionId: number): number {
    let count = 0;
    for (const [toolCallId, entry] of this.pending) {
      if (entry.sessionId !== sessionId) {
        continue;
      }
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
      }
      // 恢复行无 resolve（原流已死），静默出队
      entry.resolve?.(false);
      this.pending.delete(toolCallId);
      // 删行与 settle 同款逐条链式（review NF-2）：在途 insert 落行后再
      // 补删——防 voidAll 先行空删、insert 随后落行的孤儿行跨重启复活
      this.deleteRow(toolCallId, entry);
      count += 1;
    }
    for (const [toolCallId, preseed] of this.preseeds) {
      if (preseed.sessionId === sessionId) {
        this.preseeds.delete(toolCallId);
      }
    }
    // 二级索引残留同清（审批消费批 T3 mirror）：整会话签名索引一并撤（防
    // 未消费二级预注入跨轮泄漏误放行）
    this.preseedsBySignature.delete(sessionId);
    return count;
  }
}
