/**
 * 被拦截草稿回填桥（挂账清偿批 3，2026-12-21；台账 P3-171 (17)、spec §5.10
 * 「提示被拦」的输入回填）：新任务页（落地页）发出的首条消息被
 * UserPromptSubmit hook 拦截时，页面已建会话并跳到会话视图，输入框不是
 * 发送方——主聊天视图「ChatInput 自己的发送失败分支回填」够不着。
 * dispatch 把原文按会话 id 登记在这里，该会话的 ChatInput 挂载或运行期
 * 订阅到即消费（读后即清——切走再切回不重复回填；用户已切到别的会话
 * 则留在表里，回到该会话时才回填，不串会话）。
 * 只回填文本：图片 / 文件 / 技能附件不回填（已知局限）。
 */
import { create } from "zustand";

interface BlockedDraftState {
  /** 会话 id → 待回填原文；消费即删键 */
  drafts: Record<number, string>;
  /** 登记待回填草稿（同会话重复登记以后到者为准） */
  setBlockedDraft: (sessionId: number, text: string) => void;
  /** 取走并清除该会话的待回填草稿；无则 null（二次消费得 null） */
  consumeBlockedDraft: (sessionId: number) => string | null;
}

export const useBlockedDraftStore = create<BlockedDraftState>((set, get) => ({
  drafts: {},
  setBlockedDraft: (sessionId, text) =>
    set((state) => ({
      drafts: { ...state.drafts, [sessionId]: text },
    })),
  consumeBlockedDraft: (sessionId) => {
    const { drafts } = get();
    const text = drafts[sessionId];
    if (text === undefined) {
      return null;
    }
    const next = { ...drafts };
    delete next[sessionId];
    set({ drafts: next });
    return text;
  },
}));
