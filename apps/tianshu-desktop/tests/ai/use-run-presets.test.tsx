// @vitest-environment jsdom
/**
 * useRunPresets（工作流列表第 3 批）：取某个图的上次输入与预设、保存预设清单；远程主机
 * 与读取失败都是 unavailable。API 整体替身。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  runPresetsGet: vi.fn(),
  runPresetsSave: vi.fn(),
}));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: api,
  }),
);

import type {
  RunPreset,
  RunPresetsValue,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import {
  runPresetsQueryKey,
  useRunPresets,
} from "../../src-react/domains/ai/orchestration/hooks/use-run-presets";

const preset = (id: string): RunPreset => ({
  id,
  name: id,
  inputs: { q: "x" },
  workspaceId: 3,
});
const VALUE: RunPresetsValue = {
  lastInput: { inputs: { q: "上次" }, workspaceId: 3 },
  presets: [preset("p_a")],
};
const NONE: RunPresetsValue = { lastInput: null, presets: [] };

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(() => useRunPresets(7), { wrapper });
  return { ...rendered, client };
}

beforeEach(() => {
  api.runPresetsGet.mockReset();
  api.runPresetsGet.mockResolvedValue(VALUE);
  api.runPresetsSave.mockReset();
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("useRunPresets", () => {
  it("本地主机：先 loading，到了是 ready，给出上次输入与预设", async () => {
    const { result } = setup();
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(api.runPresetsGet).toHaveBeenCalledWith(7);
    expect(result.current.presets).toEqual(VALUE);
  });

  it("远程主机：不取数、unavailable、预设是空", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(api.runPresetsGet).not.toHaveBeenCalled();
    expect(result.current.presets).toEqual(NONE);
  });

  it("读取失败：unavailable、预设是空（不弹提示）", async () => {
    api.runPresetsGet.mockRejectedValue(new Error("库坏了"));
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(result.current.presets).toEqual(NONE);
  });

  it("savePresets：调保存，缓存换成落库后的值，返回预设清单", async () => {
    const { result, client } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const next = [preset("p_a"), preset("p_b")];
    const saved: RunPresetsValue = { ...VALUE, presets: next };
    api.runPresetsSave.mockResolvedValue(saved);
    let returned: RunPreset[] = [];
    await act(async () => {
      returned = await result.current.savePresets(next);
    });
    expect(api.runPresetsSave).toHaveBeenCalledWith(7, next);
    expect(returned).toEqual(next);
    expect(client.getQueryData(runPresetsQueryKey(7))).toEqual(saved);
    // React Query 的通知经 setTimeout(0) 调度，act 结束时重渲染还没发生
    await waitFor(() => {
      expect(result.current.presets.presets).toHaveLength(2);
    });
  });

  it("savePresets 失败：向上抛，缓存不动", async () => {
    const { result, client } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    api.runPresetsSave.mockRejectedValue(new Error("GRAPH_PRESET_INVALID"));
    await expect(result.current.savePresets([preset("p_c")])).rejects.toThrow(
      "GRAPH_PRESET_INVALID",
    );
    expect(client.getQueryData(runPresetsQueryKey(7))).toEqual(VALUE);
  });
});
