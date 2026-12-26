/**
 * 某个图的上次输入与预设（工作流列表第 3 批，设计 §6）。查询键不放在 orchestration
 * 前缀下——app 级失效按那个前缀失效，每条运行开始 / 结束都会重取；预设只在保存与
 * 发起运行成功之后变（那两处自己失效这个键）。远程主机没有这个能力、读取失败也一样：
 * 一律 unavailable，调用方不出记忆类的控件，抽屉照常可运行。
 */
import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { GraphApi } from "../api/orchestration.api";
import type { RunPreset, RunPresetsValue } from "../api/orchestration.api";

export type RunPresetsStatus = "loading" | "ready" | "unavailable";

export interface RunPresetsState {
  status: RunPresetsStatus;
  presets: RunPresetsValue;
  savePresets(next: RunPreset[]): Promise<RunPreset[]>;
}

/** 不可用或未到时的空值（模块级常量，引用稳定） */
const NONE: RunPresetsValue = { lastInput: null, presets: [] };

export const runPresetsQueryKey = (graphId: number) =>
  ["graphRunPresets", graphId] as const;

/** 保存预设清单：落库后的值写回缓存并返回其 presets；失败向上抛 */
function useSavePresets(graphId: number) {
  const queryClient = useQueryClient();
  return useCallback(
    async (next: RunPreset[]) => {
      const saved = await GraphApi.runPresetsSave(graphId, next);
      queryClient.setQueryData(runPresetsQueryKey(graphId), saved);
      return saved.presets;
    },
    [graphId, queryClient],
  );
}

export function useRunPresets(graphId: number): RunPresetsState {
  const remote = useHostStore((s) => s.activeHost).kind === "remote";
  const query = useQuery({
    queryKey: runPresetsQueryKey(graphId),
    queryFn: () => GraphApi.runPresetsGet(graphId),
    enabled: !remote,
    retry: false,
  });
  const savePresets = useSavePresets(graphId);
  if (remote || query.isError) {
    return { status: "unavailable", presets: NONE, savePresets };
  }
  if (query.data === undefined) {
    return { status: "loading", presets: NONE, savePresets };
  }
  return { status: "ready", presets: query.data, savePresets };
}
