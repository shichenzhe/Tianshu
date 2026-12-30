/**
 * 中心工作流库遥控 store（2026-12-30 移动端接入批）：中心列表 + 拉取编排
 * 的结局分支（可预期结局照桌面编排口口径：pulled 刷新无头端图列表、覆盖
 * 闸回弹确认、detach 刷新、阻断映射文案）。状态行表接线在
 * logic/team-library-status.ts（core 子路径单份判定）。
 */
import { create } from "zustand";
import type {
  GraphLibraryEntry,
  GraphLibraryPullRebindHit,
} from "@tianshu/protocol";
import { pulledCounts } from "@tianshu/core/dist/graph-team-library";

import {
  graphLibraryList,
  graphLibraryPull,
} from "../transport/graph-library-api";
import { useOrchestrationStore } from "./orchestration.store";

/** 拉取动作的结局（screen 按臂分流 UI） */
export type PullActionOutcome =
  | { kind: "pulled"; created: number; updated: number }
  | { kind: "needOverwriteConfirm"; names: string[] }
  | { kind: "detached" }
  | { kind: "blocked"; code: string; names: string[] }
  | { kind: "localChanged" }
  | { kind: "error"; message: string };

/** 最近一次拉取的重绑清单（screen 展示后 clearRebind 收） */
export interface RebindInfo {
  centralName: string;
  hits: GraphLibraryPullRebindHit[];
}

interface TeamLibraryState {
  entries: GraphLibraryEntry[];
  loading: boolean;
  /** 拉取在途的 centralId（null = 无在途；单飞——同屏不可并发拉取） */
  pullingId: string | null;
  lastRebind: RebindInfo | null;
  loadList(): Promise<void>;
  /** 拉取入口（confirmOverwrite 只在用户确认覆盖后带） */
  pull(
    entry: Pick<GraphLibraryEntry, "id" | "name" | "version">,
    confirmOverwrite?: boolean,
  ): Promise<PullActionOutcome>;
  clearRebind(): void;
}

export const useTeamLibraryStore = create<TeamLibraryState>((set, get) => {
  let listSeq = 0; // 时序令牌：迟到的旧响应不覆写新拉取结果

  async function fetchList(): Promise<void> {
    const token = ++listSeq;
    set({ loading: true });
    const r = await graphLibraryList();
    if (token !== listSeq) return;
    if (!r.ok) {
      set({ loading: false }); // 业务错/网络错：保守不动旧表（orchestration 同款）
      return;
    }
    set({ entries: r.data, loading: false });
  }

  return {
    entries: [],
    loading: false,
    pullingId: null,
    lastRebind: null,

    loadList: () => fetchList(),

    pull: async (entry, confirmOverwrite) => {
      if (get().pullingId !== null) {
        return { kind: "error", message: "" };
      }
      set({ pullingId: entry.id });
      const r = await graphLibraryPull({
        centralId: entry.id,
        ...(confirmOverwrite ? { confirmOverwrite: true } : {}),
      });
      set({ pullingId: null });
      if (!r.ok) {
        return { kind: "error", message: r.message };
      }
      const data = r.data;
      if (data.outcome === "pulled") {
        const counts = pulledCounts(data.pulled);
        set({
          lastRebind:
            data.rebind.length > 0
              ? { centralName: entry.name, hits: data.rebind }
              : null,
        });
        void useOrchestrationStore.getState().loadGraphs();
        return {
          kind: "pulled",
          created: counts.created,
          updated: counts.updated,
        };
      }
      if (data.outcome === "needOverwriteConfirm") {
        return { kind: "needOverwriteConfirm", names: data.names };
      }
      if (data.outcome === "detached") {
        void useOrchestrationStore.getState().loadGraphs();
        return { kind: "detached" };
      }
      if (data.outcome === "localChanged") {
        return { kind: "localChanged" };
      }
      return { kind: "blocked", code: data.code, names: data.names };
    },

    clearRebind: () => set({ lastRebind: null }),
  };
});
