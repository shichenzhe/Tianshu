/**
 * chat 流式状态（仅流式期间的临时缓冲，持久化数据走 React Query）
 */

import { create } from "zustand";
import type {
  ChatStreamChunk,
  ResumableTurnInfo,
  RestoredApprovalItem,
} from "../../api/chat.api";

/** 单个工具调用的流式状态（与 chat.api ChatStatusResult.tools.map 值同构） */
export interface ToolStreamState {
  toolName: string;
  args?: unknown;
  /** 主进程透传的字符串（含 tool-update 前瞬态 ""），渲染层不做枚举收窄 */
  state: string;
  output?: string;
  argSummary?: string;
}

/** 流式工具集合：order 保序，map 按 toolCallId 索引 */
export interface ToolStreamMap {
  order: string[];
  map: Record<string, ToolStreamState>;
}

/** memberUpdate chunk 收窄类型（members 切片路由载荷） */
export type MemberUpdateChunk = Extract<
  ChatStreamChunk,
  { type: "member-update" }
>;

/**
 * 单次成员调度的流式进度（A2 批 Task 2）：memberUpdate chunk 按
 * memberId#round 双键路由的落点——running 卡渲染源（MessageList liveMessage
 * 组 memberReport 块），finish 后由落库消息块顶替
 */
export interface MemberStreamState {
  memberId: string;
  memberName: string;
  round: number;
  /** 任务描述（首个携带 task 的 chunk 首见锁定） */
  task: string;
  /** 渐进正文（phase text 增量拼接） */
  content: string;
  /** 工具步骤行（phase tool 追加） */
  steps: string[];
  state: "running" | "done";
}

/** 流式成员集合：order 保序，map 按 memberId#round 键索引 */
export interface MemberStreamMap {
  order: string[];
  map: Record<string, MemberStreamState>;
}

export interface StreamContent {
  text: string;
  thinking: string;
  tools: ToolStreamMap;
  /** 成员流式进度（A2 批 Task 2）：主进程快照不携带（status 恢复无此面），
   *  memberUpdate 到达时惰性创建 */
  members?: MemberStreamMap;
}

/** 空 tools 集合（startStream / 兜底创建用） */
const emptyTools = (): ToolStreamMap => ({ order: [], map: {} });

/** 空 members 集合（applyMemberUpdate 兜底创建用） */
const emptyMembers = (): MemberStreamMap => ({ order: [], map: {} });

/** memberUpdate 路由键：memberId#round（同成员串行两轮分卡） */
export const memberStreamKey = (memberId: string, round: number): string =>
  `${memberId}#${round}`;

/** 去除 patch 中的 undefined 值：迟到的 tool-update 缺省 args/output 不得抹掉已有值 */
function definedPatch(
  patch: Partial<ToolStreamState> & { toolName: string },
): Partial<ToolStreamState> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<ToolStreamState>;
}

interface ChatStore {
  streams: Record<number, StreamContent>;
  isStreaming: Record<number, boolean>;
  /** 重启恢复的待审审批（A1 批 Task 5）：会话维度，status 拉取覆写 */
  restoredApprovals: Record<number, RestoredApprovalItem[]>;
  /**
   * 中断可恢复轮（A2 批 Task 4）：会话维度，status 拉取覆写——
   * startStream/finishStream 清（流式中与流收尾不渲染继续按钮，收尾由
   * endStream 重拉自愈）、resetAll 随主机切换整体清空
   */
  resumableTurn: Record<number, ResumableTurnInfo | null>;
  startStream: (sessionId: number) => void;
  setStreamContent: (sessionId: number, content: StreamContent) => void;
  setRestoredApprovals: (
    sessionId: number,
    items: RestoredApprovalItem[],
  ) => void;
  /** 决议乐观出队（行删除由主进程收口，status 重拉自愈） */
  dismissRestoredApproval: (sessionId: number, toolCallId: string) => void;
  /** 恢复标记覆写（status 重拉单源；null = 无可恢复轮） */
  setResumableTurn: (sessionId: number, turn: ResumableTurnInfo | null) => void;
  appendDelta: (
    sessionId: number,
    kind: "text" | "thinking",
    delta: string,
  ) => void;
  /** 工具 chunk 合入：新 toolCallId 追加 order，patch 浅合并（与主进程快照语义一致） */
  updateTool: (
    sessionId: number,
    toolCallId: string,
    patch: Partial<ToolStreamState> & { toolName: string },
  ) => void;
  /** memberUpdate chunk 合入（A2 批 Task 2）：memberId#round 键路由——
   *  phase text 追 content / phase tool 追 steps / task 首见锁定 / done 翻转 */
  applyMemberUpdate: (sessionId: number, chunk: MemberUpdateChunk) => void;
  finishStream: (sessionId: number) => void;
  /** 主机切换复位（HD-T4）：流式缓冲按主机无意义，整体清空 */
  resetAll: () => void;
}

export const useChatStore = create<ChatStore>((set) => ({
  streams: {},
  isStreaming: {},
  restoredApprovals: {},
  resumableTurn: {},
  startStream: (sessionId) =>
    set((state) => ({
      isStreaming: { ...state.isStreaming, [sessionId]: true },
      streams: {
        ...state.streams,
        [sessionId]: { text: "", thinking: "", tools: emptyTools() },
      },
      // 流式启动即无恢复态（A2 批 Task 4）：继续按钮随流式消失
      resumableTurn: omitKey(state.resumableTurn, sessionId),
    })),
  // 以主进程快照整体覆盖（切回会话恢复半截内容，含 tools agent 进度），并标记为流式中
  setStreamContent: (sessionId, content) =>
    set((state) => ({
      streams: { ...state.streams, [sessionId]: content },
      isStreaming: { ...state.isStreaming, [sessionId]: true },
    })),
  // A1 批 Task 5：重启恢复待审（status 拉取覆写——主进程协调器单源）
  setRestoredApprovals: (sessionId, items) =>
    set((state) => ({
      restoredApprovals: { ...state.restoredApprovals, [sessionId]: items },
    })),
  // A2 批 Task 4：恢复标记覆写（status 拉取单源）
  setResumableTurn: (sessionId, turn) =>
    set((state) => ({
      resumableTurn: { ...state.resumableTurn, [sessionId]: turn },
    })),
  dismissRestoredApproval: (sessionId, toolCallId) =>
    set((state) => {
      const items = state.restoredApprovals[sessionId];
      if (!items) {
        return state;
      }
      return {
        restoredApprovals: {
          ...state.restoredApprovals,
          [sessionId]: items.filter((item) => item.toolCallId !== toolCallId),
        },
      };
    }),
  appendDelta: (sessionId, kind, delta) =>
    set((state) => {
      const current = state.streams[sessionId] ?? {
        text: "",
        thinking: "",
        tools: emptyTools(),
      };
      return {
        streams: {
          ...state.streams,
          [sessionId]: {
            ...current,
            [kind]: current[kind] + delta,
          },
        },
      };
    }),
  updateTool: (sessionId, toolCallId, patch) =>
    set((state) => {
      const current = state.streams[sessionId] ?? {
        text: "",
        thinking: "",
        tools: emptyTools(),
      };
      const existing = current.tools.map[toolCallId];
      // 与主进程 applyToolChunk 同构：新条目兜底 state 为 ""（审批请求可先于 tool-update）
      const merged: ToolStreamState = {
        ...(existing ?? { toolName: patch.toolName, state: "" }),
        ...definedPatch(patch),
      };
      return {
        streams: {
          ...state.streams,
          [sessionId]: {
            ...current,
            tools: {
              order: existing
                ? current.tools.order
                : [...current.tools.order, toolCallId],
              map: { ...current.tools.map, [toolCallId]: merged },
            },
          },
        },
      };
    }),
  applyMemberUpdate: (sessionId, chunk) =>
    set((state) => {
      const current = state.streams[sessionId] ?? {
        text: "",
        thinking: "",
        tools: emptyTools(),
      };
      const members = current.members ?? emptyMembers();
      const key = memberStreamKey(chunk.memberId, chunk.round);
      const existing = members.map[key];
      // 与 updateTool 同构：新键追加 order，已有条目浅合并演进
      const next: MemberStreamState = existing
        ? {
            ...existing,
            task: existing.task || chunk.task || "",
            content:
              chunk.phase === "text"
                ? existing.content + chunk.text
                : existing.content,
            steps:
              chunk.phase === "tool"
                ? [...existing.steps, chunk.text]
                : existing.steps,
            state: chunk.done ? "done" : existing.state,
          }
        : {
            memberId: chunk.memberId,
            memberName: chunk.memberName,
            round: chunk.round,
            task: chunk.task ?? "",
            content: chunk.phase === "text" ? chunk.text : "",
            steps: chunk.phase === "tool" ? [chunk.text] : [],
            state: chunk.done ? "done" : "running",
          };
      return {
        streams: {
          ...state.streams,
          [sessionId]: {
            ...current,
            members: {
              order: existing ? members.order : [...members.order, key],
              map: { ...members.map, [key]: next },
            },
          },
        },
      };
    }),
  finishStream: (sessionId) =>
    set((state) => {
      const streams = { ...state.streams };
      const isStreaming = { ...state.isStreaming };
      delete streams[sessionId];
      delete isStreaming[sessionId];
      // 恢复标记随流收尾清（endStream 重拉自愈——A2 批 Task 4）
      const resumableTurn = { ...state.resumableTurn };
      delete resumableTurn[sessionId];
      return { streams, isStreaming, resumableTurn };
    }),
  // 主机切换复位（HD-T4）：流式缓冲与恢复待审按主机无意义，整体清空
  resetAll: () =>
    set({
      streams: {},
      isStreaming: {},
      restoredApprovals: {},
      resumableTurn: {},
    }),
}));

/** 记录键删除（startStream 清恢复标记用——undefined 键与缺席键语义一致） */
function omitKey<T extends object>(record: T, key: number): T {
  const next = { ...record };
  delete (next as Record<number, unknown>)[key];
  return next;
}
