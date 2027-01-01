import { create } from "zustand";
import {
  ENDPOINTS,
  type ChatStreamChunk,
  type SessionReadResult,
} from "@tianshu/protocol";

import { activeTransport } from "./connections.store";
import { useSessionsStore } from "./sessions.store";
import { getNotifyPrefs } from "./notify.store";
import { notifyLocal } from "../lib/notify";
import { parseBlocks, type MessageBlock } from "../logic/blocks";
import { buildOptimisticUserMessage } from "../logic/optimistic-user-message";
import { describeChunkError } from "../logic/chunk-error";
import i18n from "../i18n";
import {
  applyRemoteChunk,
  failRemoteStream,
  idleRemoteStream,
  mergeRestoredApprovals,
  startRemoteStream,
  type RemoteStreamState,
} from "../logic/remote-stream";
import type { RestoredApprovalItem } from "@tianshu/protocol";
import type { TransportRequestResult } from "../transport/types";

/**
 * 会话流状态（T14）：history（getById 定稿，blocks 已 parse）+ live
 * （remote-stream 归并中的流式块）+ sending（send 202 受理至 finish/error
 * 收尾）。定稿语义取简：finish/error chunk 后重拉 getById 覆写 history、
 * live 重置——服务端消息行为唯一真值（桌面端 react-query invalidate 同构）。
 */

/** 渲染态消息（getById 消息行经 parseBlocks 后形态；blocks 为数组） */
export interface ChatMessage {
  id: number;
  role: "user" | "assistant" | "system";
  blocks: MessageBlock[];
  /** getById 消息行创建时间（ISO——微信范式时间分隔；旧被控端缺省 undefined） */
  createdAt?: string;
  /** 生成该条 assistant 消息的模型行 id（CU 批 wire 透传；user/旧端缺省
   *  undefined——B5 消息元信息「模型名」展示数据源） */
  modelId?: number;
  /** 生成耗时毫秒（durationMs 批 wire 透传；user 行/旧端缺省 undefined
   *  ——消息元信息「耗时」展示数据源） */
  durationMs?: number;
}

/** 过界 chunk 的 reason（协议单源：ChatStreamChunk 的 round-end 一型） */
type RoundEndReason = Extract<ChatStreamChunk, { type: "round-end" }>["reason"];

export interface SessionStreamState {
  history: ChatMessage[];
  live: RemoteStreamState;
  /** send 202 受理后 true；finish/error chunk、session.error、受理失败 false */
  sending: boolean;
  /** 在途乐观用户消息的负 id（会话压缩战线清欠批 4，ST8）：startSend 受理前
   *  置位，sending 变假的每条路径清空。压缩过界（round-end compaction——用户
   *  消息尚未落库，重拉会把它抹掉）据此决定不重拉；只是「本端这次发送的在途
   *  乐观消息」的记号，不做内容比对 */
  optimisticId: number | null;
  /** 懒换气泡的标记（终审修复波 B2，ST8 的移动端补全）：过界要重拉时 live
   *  不立即清空——首轮的 assistant 行要等重拉回来才进 history，立即清空会让
   *  首轮回答在屏幕上消失一个网络往返（重拉失败则要到终态后才回来）。
   *  true = 「live 里是已经落库的上一轮，等重拉回来再换」。两条收口：重拉
   *  成功随 history 一起原子地换（loadHistory）；下一轮的首个非终态 chunk
   *  先到就先换（swapStaleBubble）——迟到的重拉回来时标记已清、不再动 live。
   *  不变量：!sending ⇒ roundEndPending === false（终态 chunk、session.error、
   *  断线、受理失败回滚、重拉失败各收尾路径一律复位） */
  roundEndPending: boolean;
  /** loadHistory 请求进行中（首屏 loading 态） */
  loading: boolean;
  /** 拉取失败（仅在尚无可渲染历史时展示） */
  loadError: boolean;
  /** 最近一轮流错误文案（"" = 网络层无信息，UI 兜底文案）；下次 startSend 清 */
  error: string | null;
  /** getById 的 session.title（页面标题） */
  sessionTitle: string | null;
  /** getById 的 session.workspaceId（LT-T4 文件引用——files/list 入参） */
  sessionWorkspaceId: number | null;
  /** getById 的 session.mode 三值收窄（MT-T3 模式胶囊初始态；缺省 agent） */
  sessionMode: "agent" | "ask" | "plan";
  /** getById 的 session.currentModelId（模型胶囊初始态——服务端记住的
   *  上次选择；选中即 session/update 写回，重进不再重选） */
  sessionModelId: number | null;
  /** A9 compact 批：getById 的 session.summary（压缩摘要——非空时会话页
   *  出压缩提示条；旧被控端无此字段 = null 不展示） */
  sessionSummary: string | null;
}

interface StreamState {
  bySession: Record<number, SessionStreamState>;
  /** getById 全量拉取：history 覆写；非 sending 态下 live 重置（定稿收口） */
  loadHistory(sessionId: number): Promise<void>;
  /** 乐观用户消息 + send 受理；返回是否受理成功（失败已回滚乐观消息）。
   *  MB-T1 images：选图 base64 暂存——发送时逐张 files/uploadImage 得
   *  imagePath 随 send 上行（单图失败跳过不阻断）；渲染侧 MessageImage
   *  经 image 端点回读，闭环零改 */
  startSend(
    sessionId: number,
    content: string,
    modelId?: number,
    images?: Array<{ name: string; base64: string }>,
    /** MT-T2：请求级专家覆盖（sessionSend 参数——写回会话当前值） */
    assistantId?: number,
    /** skill_ref 批：技能引用名单——落 SkillRefBlock（被控端组装侧
     *  展开；省「手机拉全文再上行」双程流量） */
    skillRefs?: string[],
    /** file_ref 批：内容注入式文件引用（ask 回退 files.read 结果——
     *  path+内容随块落库，渲染零泄漏） */
    contentRefs?: Array<{ path: string; content: string }>,
  ): Promise<boolean>;
  /** 末条 assistant 原位重跑（MB-T3）：受理即置流态，chunk 链收口 */
  regenerate(sessionId: number): Promise<boolean>;
  /** 编辑重发（LT-T2）：改写 user 消息 + 截断其后 + 原位重跑——本地
   *  history 先行乐观（改写该 user 轮文本、截断其后），失败回滚置错 */
  editAndResend(
    sessionId: number,
    messageId: number,
    content: string,
  ): Promise<boolean>;
  /** message.chunk 事件分发（finish/error 收尾并触发定稿重拉；round-end
   *  过界只换气泡、不解锁发送——ST8） */
  applyChunk(sessionId: number, chunk: ChatStreamChunk): void;
  /** session.error 事件：置错收尾（不重拉——被拒轮次服务端不落库） */
  applySessionError(sessionId: number, message: string): void;
  /** 断线收口（fix1）：transport 掉线后 finish/error chunk 无期，置错解锁 */
  handleTransportDown(sessionId: number, message: string): void;
  /** 中止当前流：请求即发不等回包（finish chunk 兜底解锁 sending） */
  abort(sessionId: number): void;
  /** 卸载清理：退场即弃（流未收尾时再进按 getById 重建） */
  clear(sessionId: number): void;
}

/** wire 消息行（getById messages[]：blocks 为协议 JSON 字符串） */
type WireMessage = {
  id?: unknown;
  role?: unknown;
  blocks?: unknown;
  createdAt?: unknown;
  modelId?: unknown;
  durationMs?: unknown;
};

/** wire 判别：id/role/blocks 齐备才收，blocks 字符串 parseBlocks 容错 */
function toChatMessages(rows: unknown): ChatMessage[] {
  if (!Array.isArray(rows)) return [];
  const out: ChatMessage[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const m = row as WireMessage;
    if (
      typeof m.id !== "number" ||
      (m.role !== "user" && m.role !== "assistant" && m.role !== "system") ||
      typeof m.blocks !== "string"
    ) {
      continue;
    }
    out.push({
      id: m.id,
      role: m.role,
      blocks: parseBlocks(m.blocks),
      ...(typeof m.createdAt === "string" ? { createdAt: m.createdAt } : {}),
      ...(typeof m.modelId === "number" ? { modelId: m.modelId } : {}),
      ...(typeof m.durationMs === "number" ? { durationMs: m.durationMs } : {}),
    });
  }
  return out;
}

/** wire 判别结果：null message = 网络层异常/无信息（调用方 UI 兜底文案） */
type WireOk = { ok: true; data: unknown } | { ok: false; message: string };

/** 统一请求出口（sessions.store 同款契约：HTTP 200 亦可能业务错，判 body.success） */
async function request(path: string, body: unknown): Promise<WireOk> {
  const transport = activeTransport();
  if (!transport) return { ok: false, message: "" };
  try {
    const result: TransportRequestResult = await transport.request(
      "POST",
      path,
      body,
    );
    if (typeof result.body !== "object" || result.body === null) {
      return { ok: false, message: "" };
    }
    const b = result.body as {
      success?: unknown;
      data?: unknown;
      message?: unknown;
    };
    if (b.success !== true) {
      return {
        ok: false,
        message: typeof b.message === "string" ? b.message : "",
      };
    }
    return { ok: true, data: b.data ?? null };
  } catch {
    return { ok: false, message: "" }; // 网络层异常：流未受理，由调用方回滚
  }
}

function blankSession(): SessionStreamState {
  return {
    history: [],
    live: idleRemoteStream(),
    sending: false,
    optimisticId: null,
    roundEndPending: false,
    loading: false,
    loadError: false,
    error: null,
    sessionTitle: null,
    sessionWorkspaceId: null,
    sessionMode: "agent",
    sessionModelId: null,
    sessionSummary: null,
  };
}

/**
 * 懒换气泡（终审修复波 B2）：过界要重拉时 live 不立即清空，挂
 * roundEndPending 等重拉回来再换（语义见 SessionStreamState.roundEndPending）。
 * 三个小函数各管一条收口路径，调用方只取一份局部覆写。
 */

/** 重拉成功时对 live 的处置（loadHistory 成功路径）：sending 中不重置流态
 *  （挂载期竞态：send 先于首拉返回，乐观消息 / chunk 流以本地为准）——只有
 *  懒换气泡挂着的那一拉把 live 换成新的一份；非发送态照旧收口（定稿重拉） */
function liveAfterReload(
  entry: SessionStreamState,
): Partial<SessionStreamState> {
  if (!entry.sending) {
    return {
      live: idleRemoteStream(),
      sending: false,
      optimisticId: null,
      roundEndPending: false,
    };
  }
  return entry.roundEndPending
    ? { live: startRemoteStream(), roundEndPending: false }
    : {};
}

/** 重拉失败时放弃懒换（loadHistory 失败路径）：标记在就立即换成新的一份
 *  （回到改动前的形态——首轮内容到终态后的定稿重拉才回来；下一轮的 chunk
 *  不会与它并成一段），标记复位；没挂标记的失败不碰流态 */
function giveUpLazySwap(
  entry: SessionStreamState | undefined,
): Partial<SessionStreamState> {
  return entry?.roundEndPending
    ? { live: startRemoteStream(), roundEndPending: false }
    : {};
}

/** 下一轮的非终态 chunk 先于重拉到达（applyChunk）：标记挂着就先把 live 换
 *  成新的一份再归并这个 chunk——上一轮的尾部不残留、不与下一轮并成一段；
 *  标记一并清掉，迟到的重拉回来时不再动 live。没挂标记原样返回 */
function swapStaleBubble(entry: SessionStreamState): SessionStreamState {
  if (!entry.roundEndPending) return entry;
  return { ...entry, live: startRemoteStream(), roundEndPending: false };
}

/**
 * 已读上报去重（终审修复波 B5，裁定 P-10）：每会话上次上报的最大真实消息
 *  id。当时服务端 markSessionRead 无条件广播 session.updated、会话页收到即重拉、
 *  重拉成功即上报——会话页打开期间因此是一个持续的请求循环（只按读码确认）。
 *  两端宿主自 2027-01-01 补充修复（RD）起只在游标推进时才广播——连旧宿主也
 *  受下面这条去重保护。服务端游标单调：同一个 id 重报在服务端是空操作、只多出
 *  一个事件，所以
 *  maxRealId 没有超过上次上报的 id 就不报。上报请求发出即记（在途窗口里同
 *  id 的重拉也不重复报）；请求失败回退——服务端游标没推进，下次重拉照报
 *  （既有「read 失败下次重报」口径不变）；条目被 clear 时一并清掉，重进会话
 *  按真值重新上报
 */
const reportedRead = new Map<number, number>();

/** 这次拉取要不要上报已读：没超过上次上报的 id 不报；报则登记 */
function claimSessionRead(sessionId: number, maxRealId: number): boolean {
  if (maxRealId <= (reportedRead.get(sessionId) ?? 0)) return false;
  reportedRead.set(sessionId, maxRealId);
  return true;
}

/** 上报失败回退登记：仍是这次上报的 id 才回退（在途期间已被更大的 id
 *  覆盖则不动） */
function releaseSessionRead(sessionId: number, messageId: number): void {
  if (reportedRead.get(sessionId) === messageId) {
    reportedRead.delete(sessionId);
  }
}

/** loadHistory 时序令牌：迟到的旧响应/清理后响应不得覆写（按会话隔离） */
const historySeq = new Map<number, number>();

/** P1 未读角标批：已读上报——成功 loadHistory 后由调用方以真实消息 max(id)
 *  触发（路由跳转/mount 盲报不可：空历史无真实 id、请求可能失败、须以
 *  拉到的真值消息 id 为准）。失败静默不改本地已读（下次 loadHistory 重报）；
 *  成功响应经迟到旧响应过滤后同步会话列表角标（服务端 read 后亦发
 *  session.updated，双通道同口径幂等）。
 *  迟到旧响应判定基线取 store 现 history 的 max(id)——并发在途 read 响应
 *  乱序到达时，旧游标响应不得回滚已读角标（服务端单调推进只保证库内游标
 *  不回退，不保证响应到达序）；history 已清（会话卸载）则不过滤 */
async function reportSessionRead(
  sessionId: number,
  messageId: number,
): Promise<void> {
  const r = await request(ENDPOINTS.session.read, { sessionId, messageId });
  if (!r.ok) {
    // 上报没到服务端：回退登记，下次 loadHistory 重报（B5）
    releaseSessionRead(sessionId, messageId);
    return;
  }
  const d = (r.data ?? {}) as Partial<SessionReadResult> | null;
  if (
    typeof d?.sessionId !== "number" ||
    typeof d.lastReadMessageId !== "number" ||
    typeof d.unreadCount !== "number"
  ) {
    return;
  }
  const history = useStreamStore.getState().bySession[sessionId]?.history;
  if (history) {
    const knownMax = history.reduce((m, x) => Math.max(m, x.id), 0);
    if (d.lastReadMessageId < knownMax) return;
  }
  useSessionsStore.getState().applyRead(d.sessionId, d.unreadCount);
}

function bumpSeq(sessionId: number): number {
  const token = (historySeq.get(sessionId) ?? 0) + 1;
  historySeq.set(sessionId, token);
  return token;
}

/**
 * session/status 补队（审批消费批 Task 4）：重启恢复的挂起审批行拉回并
 * 合流进 approvals（挂载 loadHistory / 断线重连 server.connected→loadHistory /
 * 定稿重拉统一入口）。fire-and-forget 不阻塞 history 定稿；失败静默——
 * 老被控端无端点（接口不存在 404）按协议空清单降级。恢复行 wire 恰三字段
 * （toolCallId/toolName/argSummary），畸形行丢弃；去重合流见
 * mergeRestoredApprovals（键 toolCallId）。条目已被 clear（卸载）时迟到
 * 响应不复活；在途期间开启新一轮 loadHistory（重连/定稿重拉）时旧轮
 * 响应经时序令牌门丢弃（M-1 核销，2026-12-01）。
 */
async function refreshRestoredApprovals(sessionId: number): Promise<void> {
  // M-1 时序令牌门：发起时快照 loadHistory 轮次（historySeq，本函数唯一
  // 发起点即其成功路径），响应到达校验仍是当前轮——断线重连窗口的迟到
  // 旧轮响应丢弃，不与新轮流交错合流（幂等+toolCallId 去重面不动）
  const token = historySeq.get(sessionId) ?? 0;
  const r = await request(ENDPOINTS.session.status, { sessionId });
  if ((historySeq.get(sessionId) ?? 0) !== token) return;
  if (!r.ok) return;
  const d = (r.data ?? {}) as { pendingApprovals?: unknown } | null;
  const raw = d?.pendingApprovals;
  const rows: RestoredApprovalItem[] = [];
  if (Array.isArray(raw)) {
    for (const row of raw) {
      if (typeof row !== "object" || row === null) continue;
      const c = row as Partial<RestoredApprovalItem>;
      if (typeof c.toolCallId !== "string" || c.toolCallId === "") continue;
      if (typeof c.toolName !== "string") continue;
      rows.push({
        toolCallId: c.toolCallId,
        toolName: c.toolName,
        argSummary: typeof c.argSummary === "string" ? c.argSummary : "",
      });
    }
  }
  const entry = useStreamStore.getState().bySession[sessionId];
  if (!entry) return; // 已卸载清理：不复活条目
  useStreamStore.setState((s) => {
    const cur = s.bySession[sessionId];
    if (!cur) return s;
    return {
      bySession: {
        ...s.bySession,
        [sessionId]: {
          ...cur,
          live: mergeRestoredApprovals(cur.live, rows),
        },
      },
    };
  });
}

export const useStreamStore = create<StreamState>((set, get) => {
  /** 局部覆写单会话条目（entry 缺席按 blank 起底） */
  function patch(sessionId: number, part: Partial<SessionStreamState>): void {
    set((s) => ({
      bySession: {
        ...s.bySession,
        [sessionId]: { ...(s.bySession[sessionId] ?? blankSession()), ...part },
      },
    }));
  }

  /**
   * 过界（会话压缩战线清欠批 4，ST8）：一次发送里的一轮到头了、后面还有轮次
   * ——非终态。live 换成新的一份（下一个气泡：上一轮的尾部不残留）、sending
   * 不动（停止键在、发送不可用）。continuation（这一轮的 assistant 行已落库）
   * 或本会话没有在途乐观消息时重拉 history；压缩过界且乐观消息在途时不重拉
   * ——用户消息尚未落库，重拉会把它抹掉（压缩指令行 / 摘要行留到终态后的
   * 定稿重拉）。sending 为假（外部流 / 收尾后迟到）忽略。
   * 懒换气泡（终审修复波 B2）：要重拉的那一支不立即清 live——挂
   * roundEndPending 等重拉回来随 history 一起换，首轮回答不在屏幕上消失
   * 一个网络往返；不重拉的那一支没有「等重拉」可言，照旧立即清
   */
  function crossRoundEnd(
    sessionId: number,
    entry: SessionStreamState,
    reason: RoundEndReason,
  ): void {
    if (!entry.sending) return;
    if (reason !== "continuation" && entry.optimisticId != null) {
      patch(sessionId, { live: startRemoteStream() });
      return;
    }
    patch(sessionId, { roundEndPending: true });
    void get().loadHistory(sessionId);
  }

  return {
    bySession: {},

    loadHistory: async (sessionId) => {
      const token = bumpSeq(sessionId);
      patch(sessionId, { loading: true, loadError: false });
      const r = await request(ENDPOINTS.session.getById, { id: sessionId });
      if ((historySeq.get(sessionId) ?? 0) !== token) return;
      if (!r.ok) {
        // 已有可渲染历史不闪错（下拉/重进场景）；空表才标记失败供重试；
        // 懒换气泡挂着的那一拉失败即放弃懒换（B2）
        const cur = get().bySession[sessionId];
        const had = (cur?.history.length ?? 0) > 0;
        patch(sessionId, {
          loading: false,
          loadError: !had,
          ...giveUpLazySwap(cur),
        });
        return;
      }
      const d = (r.data ?? {}) as { session?: unknown; messages?: unknown };
      const sess =
        typeof d.session === "object" && d.session !== null
          ? (d.session as { title?: unknown })
          : null;
      const prev = get().bySession[sessionId] ?? blankSession();
      const messages = toChatMessages(d.messages);
      patch(sessionId, {
        loading: false,
        loadError: false,
        history: messages,
        sessionTitle:
          sess && typeof sess.title === "string" ? sess.title : null,
        sessionWorkspaceId:
          sess &&
          typeof (sess as { workspaceId?: unknown }).workspaceId === "number"
            ? (sess as { workspaceId: number }).workspaceId
            : null,
        sessionMode:
          (sess as { mode?: unknown } | null)?.mode === "ask" ||
          (sess as { mode?: unknown } | null)?.mode === "plan"
            ? (sess as { mode: "ask" | "plan" }).mode
            : "agent",
        sessionModelId:
          sess != null &&
          typeof (sess as { currentModelId?: unknown }).currentModelId ===
            "number"
            ? (sess as { currentModelId: number }).currentModelId
            : null,
        sessionSummary:
          sess != null &&
          typeof (sess as { summary?: unknown }).summary === "string"
            ? ((sess as { summary: string }).summary ?? null)
            : null,
        // sending 中不重置流态（挂载期竞态守卫）；懒换气泡挂着的那一拉在这里
        // 随 history 一起原子地把 live 换成新的一份（B2）；定稿重拉（sending
        // 已 false）自然收口 live——见 liveAfterReload
        ...liveAfterReload(prev),
      });
      // P1 未读角标批：成功拉取后以真实消息 max(id) 上报已读（乐观负 id
      //  不参与；空历史无真实 id 不报）——停留期间 finish 定稿重拉覆盖新
      //  消息即由此清角标。同一 max 不重报（B5：服务端对每次上报都广播
      //  session.updated、页面收到即重拉——不去重就是一个持续的请求循环）
      const maxRealId = messages.reduce(
        (m, x) => (x.id > 0 ? Math.max(m, x.id) : m),
        0,
      );
      if (maxRealId > 0 && claimSessionRead(sessionId, maxRealId)) {
        void reportSessionRead(sessionId, maxRealId);
      }
      // 审批消费批 Task 4：补拉重启恢复的挂起审批行（时序令牌校验后
      // 才发起——被丢弃的旧响应不产生补队请求；fire-and-forget 不阻塞）
      void refreshRestoredApprovals(sessionId);
    },

    startSend: async (
      sessionId,
      content,
      modelId,
      images,
      assistantId,
      skillRefs,
      contentRefs,
    ) => {
      // MB-T1：发送时上传（选图仅暂存——弃发不浪费）。图片引用不正常
      // （任一上传失败/回包畸形）即阻断发送（裁定 2026-10-21：明确图片
      // 正常才发文本，不剔图发纯文）——置错返回 false，调用方保留输入
      // 与暂存图供删图重试
      const imagePaths: string[] = [];
      let uploadFailed = 0;
      let firstReason = "";
      for (const image of images ?? []) {
        const up = await request(ENDPOINTS.files.uploadImage, image);
        if (up.ok) {
          const path = (up.data as { imagePath?: unknown } | null)?.imagePath;
          if (typeof path === "string") {
            imagePaths.push(path);
            continue;
          }
        }
        uploadFailed += 1;
        // 失败原因透传（业务错 message 非空——「图片超过 3MB 上限」等；
        // 网络层/超时为空，调用方兜底文案）——真机定位上传失败必需
        if (firstReason === "" && !up.ok && up.message !== "") {
          firstReason = up.message;
        }
      }
      if (uploadFailed > 0) {
        const detail = firstReason !== "" ? `：${firstReason}` : "";
        set((s) => ({
          bySession: {
            ...s.bySession,
            [sessionId]: {
              ...(s.bySession[sessionId] ?? blankSession()),
              error: `${i18n.t("chat:imageUploadFailed", { count: uploadFailed })}${detail}`,
            },
          },
        }));
        return false;
      }
      const optimistic = buildOptimisticUserMessage(
        sessionId,
        content,
        skillRefs,
        contentRefs,
      );
      const entry = get().bySession[sessionId] ?? blankSession();
      set((s) => ({
        bySession: {
          ...s.bySession,
          [sessionId]: {
            ...entry,
            history: [
              ...entry.history,
              {
                id: optimistic.id,
                role: optimistic.role,
                blocks: parseBlocks(optimistic.blocks),
              },
            ],
            live: startRemoteStream(),
            sending: true,
            optimisticId: optimistic.id,
            roundEndPending: false,
            error: null,
          },
        },
      }));
      const r = await request(ENDPOINTS.session.send, {
        sessionId,
        content,
        ...(modelId != null ? { modelId } : {}),
        ...(assistantId != null ? { assistantId } : {}),
        ...(imagePaths.length > 0 ? { images: imagePaths } : {}),
        ...(skillRefs != null && skillRefs.length > 0 ? { skillRefs } : {}),
        ...(contentRefs != null && contentRefs.length > 0
          ? { contentRefs }
          : {}),
      });
      if (r.ok) return true;
      // 受理失败回滚：乐观消息撤回、流态置错、解锁（errorMessage 仅测试消费，UI 错误面走 entry.error）
      const after = get().bySession[sessionId];
      if (after) {
        set((s) => ({
          bySession: {
            ...s.bySession,
            [sessionId]: {
              ...after,
              history: after.history.filter((m) => m.id !== optimistic.id),
              live: failRemoteStream(after.live, r.message),
              sending: false,
              optimisticId: null,
              roundEndPending: false,
              error: r.message,
            },
          },
        }));
      }
      return false;
    },

    applyChunk: (sessionId, chunk) => {
      const entry = get().bySession[sessionId];
      if (!entry) return; // 未打开会话（含已 clear）：迟到 chunk 丢弃
      // 过界（ST8）：非终态——只换气泡（或懒换）、不解锁发送；sending 为假忽略
      if (chunk.type === "round-end") {
        crossRoundEnd(sessionId, entry, chunk.reason);
        return;
      }
      const terminal = chunk.type === "finish" || chunk.type === "error";
      // 懒换气泡的后半段（B2）：非终态 chunk 到达时标记挂着就先把 live 换成
      // 新的一份再归并（swapStaleBubble）；终态只复位标记、不动 live——首轮
      // 内容留到终态后的定稿重拉收口（!sending ⇒ roundEndPending === false）
      const base = terminal
        ? { ...entry, roundEndPending: false }
        : swapStaleBubble(entry);
      // 新审批（队列中尚无同 toolCallId）→ 后台本地通知（M3）；同 id 重发
      // 仅刷新摘要（enqueueApproval 语义），不重复打扰。live.active 门
      // （M4）：idle 条目（未发送/流已收尾）上的迟到审批 chunk 不通知
      // ——与 UI 展示对齐（applyRemoteChunk 对 inactive 流本就忽略）
      if (
        chunk.type === "approval-request" &&
        base.live.active &&
        !base.live.approvals.some((a) => a.toolCallId === chunk.toolCallId)
      ) {
        const prefs = getNotifyPrefs();
        if (prefs.enabled && prefs.approvals) {
          notifyLocal({
            title: i18n.t("notify:approvalTitle"),
            body: `${chunk.toolName}`,
          });
        }
      }
      set((s) => ({
        bySession: {
          ...s.bySession,
          [sessionId]: {
            ...base,
            live: applyRemoteChunk(base.live, chunk),
            sending: terminal ? false : base.sending,
            optimisticId: terminal ? null : base.optimisticId,
            // error 收尾：error chunk 置文案（白名单错码映射 i18n——
            // describeChunkError，desktop mapIpcError 同族；未知码原文透传）、
            // finish 清残留（前轮失败不再悬挂）
            error:
              chunk.type === "error"
                ? describeChunkError(chunk, i18n.t)
                : chunk.type === "finish"
                  ? null
                  : entry.error,
          },
        },
      }));
      if (terminal) {
        void get().loadHistory(sessionId); // 定稿重拉：history 覆写 + live 重置
      }
    },

    applySessionError: (sessionId, message) => {
      const entry = get().bySession[sessionId];
      if (!entry) return;
      set((s) => ({
        bySession: {
          ...s.bySession,
          [sessionId]: {
            ...entry,
            // 乐观消息是假的：CONCURRENT_REQUEST/SESSION_NOT_FOUND/ARCHIVED
            // 均在用户消息落库前抛（chat.service send 时序——守卫先于
            // appendMessage），被拒轮次滤除（与 startSend 回滚对齐）
            history: entry.history.filter((m) => m.id >= 0),
            live: failRemoteStream(entry.live, message),
            sending: false,
            optimisticId: null,
            roundEndPending: false,
            error: message,
          },
        },
      }));
    },

    handleTransportDown: (sessionId, message) => {
      const entry = get().bySession[sessionId];
      // 非发送态无锁可解：不覆写既有 error/live（防无关掉线污染展示）
      if (!entry || !entry.sending) return;
      set((s) => ({
        bySession: {
          ...s.bySession,
          [sessionId]: {
            ...entry,
            // 乐观消息保留：send 已 202 受理、用户消息大概率已落库，
            // 重连（server.connected → loadHistory）重拉对齐真值
            live: failRemoteStream(entry.live, message),
            sending: false,
            optimisticId: null,
            roundEndPending: false,
            error: message,
          },
        },
      }));
    },

    abort: (sessionId) => {
      const transport = activeTransport();
      if (!transport) return;
      void transport
        .request("POST", ENDPOINTS.session.abort, { sessionId })
        .catch(() => {
          /* 静默：finish chunk 兜底解锁 sending（chat.stop 受理即视为已中止） */
        });
    },

    editAndResend: async (sessionId, messageId, content) => {
      // LT-T2：乐观改写（该 user 轮 text 换新文、截断其后），受理失败
      // 回滚（loadHistory 定稿重拉兜底——error 置位提示）
      const before = get().bySession[sessionId];
      const snapshot = before ? before.history.map((m) => ({ ...m })) : null;
      set((s) => {
        const cur = s.bySession[sessionId];
        if (!cur) return s;
        const idx = cur.history.findIndex((m) => m.id === messageId);
        if (idx === -1) return s;
        const rewritten = cur.history.slice(0, idx + 1).map((m, i) =>
          i === idx
            ? {
                ...m,
                blocks: [{ type: "text", text: content }] as MessageBlock[],
              }
            : m,
        );
        return {
          bySession: {
            ...s.bySession,
            [sessionId]: {
              ...cur,
              history: rewritten,
              live: startRemoteStream(),
              sending: true,
              // 这条流不是 startSend 发起的：没有在途乐观消息（B4——上一条
              // 发送若还挂着登记，sending 中发起编辑重发会把它带进新流）
              optimisticId: null,
              roundEndPending: false,
              error: null,
            },
          },
        };
      });
      const r = await request(ENDPOINTS.session.editAndResend, {
        sessionId,
        messageId,
        content,
      });
      if (r.ok) return true;
      set((s) => {
        const cur = s.bySession[sessionId];
        if (!cur) return s;
        return {
          bySession: {
            ...s.bySession,
            [sessionId]: {
              ...cur,
              history: snapshot ?? cur.history,
              live: idleRemoteStream(),
              sending: false,
              optimisticId: null,
              roundEndPending: false,
              error: r.message !== "" ? r.message : null,
            },
          },
        };
      });
      return false;
    },

    regenerate: async (sessionId) => {
      // MB-T3：受理即置流态（末条 assistant 原位重跑——messageId 缺省
      // 语义）；finish/error chunk 既有链收口 + 定稿重拉
      const entry = get().bySession[sessionId];
      if (entry?.sending) return false;
      set((s) => {
        const cur = s.bySession[sessionId];
        if (!cur) return s;
        return {
          bySession: {
            ...s.bySession,
            [sessionId]: {
              ...cur,
              live: startRemoteStream(),
              sending: true,
              // 这条流不是 startSend 发起的：没有在途乐观消息（B4——不悬挂
              // 旧的登记，store 面「!sending ⇒ optimisticId === null」自洽）
              optimisticId: null,
              roundEndPending: false,
              error: null,
            },
          },
        };
      });
      const r = await request(ENDPOINTS.session.regenerate, { sessionId });
      if (r.ok) return true;
      // 受理失败回滚流态并置错
      set((s) => {
        const cur = s.bySession[sessionId];
        if (!cur) return s;
        return {
          bySession: {
            ...s.bySession,
            [sessionId]: {
              ...cur,
              live: idleRemoteStream(),
              sending: false,
              optimisticId: null,
              roundEndPending: false,
              error: r.message !== "" ? r.message : null,
            },
          },
        };
      });
      return false;
    },

    clear: (sessionId) => {
      bumpSeq(sessionId); // 在途 loadHistory 迟到响应作废
      reportedRead.delete(sessionId); // 重进会话按真值重新上报已读（B5）
      set((s) => {
        const bySession = { ...s.bySession };
        delete bySession[sessionId];
        return { bySession };
      });
    },
  };
});
