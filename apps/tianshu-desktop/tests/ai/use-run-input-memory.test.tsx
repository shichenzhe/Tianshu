// @vitest-environment jsdom
/**
 * useRunInputMemory（工作流列表第 3 批）：抽屉的表单态 + 输入记忆的规则——打开时带出上次
 * 输入（冷缓存 / 热缓存 / 用户先动过就不带）、载入预设、动过即清选中项、存与删预设、
 * 载入某次运行的输入。API 与提示替身，真实 i18n（zh-CN）。
 * 第 3 批终审修复另有一组：默认值是执行日的日期字段——带出上次输入与载入预设时取
 * 当天，「用相同输入再跑一次」载入那次的日期。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  runPresetsGet: vi.fn(),
  runPresetsSave: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: api,
  }),
);
vi.mock("sonner", () => ({ toast }));

import "../../src-react/i18n";
import type {
  RunPreset,
  RunPresetsValue,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { runPresetsQueryKey } from "../../src-react/domains/ai/orchestration/hooks/use-run-presets";
import {
  LAST_INPUT_KEY,
  PRESET_DELETE_ACTION,
  PRESET_SAVE_ACTION,
  useRunInputMemory,
} from "../../src-react/domains/ai/orchestration/hooks/use-run-input-memory";
import { PRESET_LIMIT } from "../../src-react/domains/ai/orchestration/lib/run-presets";

/** 声明了一个必填变量 q 的图 */
const GRAPH = JSON.stringify({
  inputSchema: { q: { type: "string", required: true } },
});
const preset = (id: string, q: string, workspaceId = 3): RunPreset => ({
  id,
  name: id,
  inputs: { q },
  workspaceId,
});
const LAST = { inputs: { q: "上次" }, workspaceId: 5 };
/** 保存时库里照单全收：返回带这份清单的值 */
const acceptList = () =>
  api.runPresetsSave.mockImplementation(
    async (_id: number, presets: RunPreset[]): Promise<RunPresetsValue> => ({
      lastInput: null,
      presets,
    }),
  );

function setup(value: RunPresetsValue, warm = false, graphJson = GRAPH) {
  api.runPresetsGet.mockResolvedValue(value);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (warm) {
    client.setQueryData(runPresetsQueryKey(7), value);
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useRunInputMemory(7, graphJson), { wrapper });
}

const form = (result: { current: ReturnType<typeof useRunInputMemory> }) =>
  result.current.form;
const memory = (result: { current: ReturnType<typeof useRunInputMemory> }) =>
  result.current.memory;

// 提示的调用次数逐条用例各自断言——每条开始前清一遍
beforeEach(() => {
  vi.clearAllMocks();
  api.runPresetsSave.mockReset();
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("打开时带出上次输入", () => {
  it("缓存冷：上次输入到了、用户没动过表单 → 带出值与工作空间，选中项是上次输入", async () => {
    const { result } = setup({ lastInput: LAST, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.q).toBe("上次");
    expect(form(result).workspaceId).toBe(5);
    expect(memory(result).activeKey).toBe(LAST_INPUT_KEY);
  });

  it("用户先动过表单：慢到的上次输入不盖掉用户的输入", async () => {
    const { result } = setup({ lastInput: LAST, presets: [] });
    act(() => form(result).onValuesChange({ q: "我的" }));
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.q).toBe("我的");
    expect(form(result).workspaceId).toBeNull();
    expect(memory(result).activeKey).toBe("");
  });

  it("缓存热：首次渲染的表单就是上次输入", () => {
    const { result } = setup({ lastInput: LAST, presets: [] }, true);
    expect(form(result).values.q).toBe("上次");
    expect(form(result).workspaceId).toBe(5);
  });

  it("没有上次输入：缺省值、工作空间从空起、选中项为空", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.q).toBe("");
    expect(form(result).workspaceId).toBeNull();
    expect(memory(result).hasLastInput).toBe(false);
    expect(memory(result).activeKey).toBe("");
  });

  // —— 以下是实现者加的（不在简报里）：带出跟着上次输入走——缓存热但已旧时（挂载就
  // ready、带的是旧的；抽屉关着的时候在别处跑过一次），后台重取带回的新那份也带；用户
  // 选了预设、或载入了某次运行的输入之后就不带。简报的 setup 给缓存与重取的是同一份
  // 值，这里要分开给 ——

  /** 缓存里是旧值、后台重取带回新值 */
  function setupStale(cached: RunPresetsValue, fresh: RunPresetsValue) {
    api.runPresetsGet.mockResolvedValue(fresh);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(runPresetsQueryKey(7), cached);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const rendered = renderHook(() => useRunInputMemory(7, GRAPH), {
      wrapper,
    });
    return { ...rendered, client };
  }

  /** 等挂载时那次后台重取落定——它的回包会盖掉随后塞进缓存的值 */
  const refetchSettled = (client: QueryClient) =>
    waitFor(() =>
      expect(client.getQueryState(runPresetsQueryKey(7))?.fetchStatus).toBe(
        "idle",
      ),
    );

  /** 往缓存里放一份新的（发起运行后主进程记了新的上次输入） */
  const cacheChangesTo = (client: QueryClient, value: RunPresetsValue) =>
    act(() => client.setQueryData(runPresetsQueryKey(7), value));

  const FRESH = {
    inputs: { q: "刚跑的" },
    workspaceId: 6,
  };

  it("缓存热但已旧（旧的没有）：后台重取带回的上次输入，用户没动过表单也带出", async () => {
    const { result } = setupStale(
      { lastInput: null, presets: [] },
      { lastInput: LAST, presets: [] },
    );
    expect(form(result).values.q).toBe("");
    await waitFor(() => expect(memory(result).hasLastInput).toBe(true));
    expect(form(result).values.q).toBe("上次");
    expect(form(result).workspaceId).toBe(5);
    expect(memory(result).activeKey).toBe(LAST_INPUT_KEY);
  });

  it("缓存热且旧（旧的有、新到的更新）：旧的带过之后，新到的也跟着带（用户没动过、选中的还是上次输入）", async () => {
    const { result } = setupStale(
      { lastInput: LAST, presets: [] },
      { lastInput: FRESH, presets: [] },
    );
    // 缓存热：首帧就是旧的那份
    expect(form(result).values.q).toBe("上次");
    await waitFor(() =>
      expect(form(result).workspaceId).toBe(FRESH.workspaceId),
    );
    expect(form(result).values.q).toBe("刚跑的");
    expect(memory(result).activeKey).toBe(LAST_INPUT_KEY);
  });

  it("用户选了预设之后缓存再变：不带（不盖掉用户选的）", async () => {
    const mounted = { lastInput: LAST, presets: [preset("p_a", "甲")] };
    const { result, client } = setupStale(mounted, mounted);
    await refetchSettled(client);
    act(() => memory(result).pick("p_a"));
    expect(form(result).values.q).toBe("甲");
    cacheChangesTo(client, {
      lastInput: FRESH,
      presets: [preset("p_a", "甲"), preset("p_b", "乙")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(2));
    expect(form(result).values.q).toBe("甲");
    expect(memory(result).activeKey).toBe("p_a");
  });

  it("载入某次运行的输入之后缓存再变：不带", async () => {
    const mounted = { lastInput: LAST, presets: [] };
    const { result, client } = setupStale(mounted, mounted);
    await refetchSettled(client);
    act(() => memory(result).loadInputs({ q: "那次" }, 6));
    cacheChangesTo(client, {
      lastInput: { inputs: { q: "刚跑的" }, workspaceId: 3 },
      presets: [preset("p_new", "新")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    expect(form(result).values.q).toBe("那次");
    expect(form(result).workspaceId).toBe(6);
  });
});

describe("载入与动过即清", () => {
  it("选一个预设：载入它的输入与工作空间；之后用户改了变量，选中项清空", async () => {
    const { result } = setup({
      lastInput: null,
      presets: [preset("p_a", "甲")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => memory(result).pick("p_a"));
    expect(form(result).values.q).toBe("甲");
    expect(form(result).workspaceId).toBe(3);
    expect(memory(result).activeKey).toBe("p_a");
    act(() => form(result).onValuesChange({ q: "改" }));
    expect(memory(result).activeKey).toBe("");
  });

  it("载入某次运行的输入：值与工作空间换过去，选中项为空", async () => {
    const { result } = setup({ lastInput: LAST, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() => memory(result).loadInputs({ q: "那次" }, 6));
    expect(form(result).values.q).toBe("那次");
    expect(form(result).workspaceId).toBe(6);
    expect(memory(result).activeKey).toBe("");
  });
});

describe("执行日的日期字段（默认值 today；第 3 批终审修复）", () => {
  /** q 之外另声明一个默认值是执行日的日期字段 */
  const DATE_GRAPH = JSON.stringify({
    inputSchema: {
      q: { type: "string", required: true },
      spent_at: { type: "date", required: false, default: "today" },
    },
  });
  const STORED_DATE = "2026-12-25";
  /** 「今天」定成与存下的日期不同的另一天。只定系统时间、不开假定时器——React Query
   *  的通知走真定时器，waitFor 才等得到 */
  const NOW = new Date("2026-12-27T04:00:00Z");
  const localDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate(),
    ).padStart(2, "0")}`;

  beforeEach(() => {
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("带出上次输入：日期字段取当天，不带成上一次运行那天的日期；其余字段照带", async () => {
    const { result } = setup(
      {
        lastInput: {
          inputs: { q: "上次", spent_at: STORED_DATE },
          workspaceId: 3,
        },
        presets: [],
      },
      false,
      DATE_GRAPH,
    );
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.spent_at).toBe(localDate(NOW));
    expect(form(result).values.q).toBe("上次");
    expect(form(result).workspaceId).toBe(3);
  });

  it("载入预设：日期字段同样取当天（预设里存的日期不回填）", async () => {
    const { result } = setup(
      {
        lastInput: null,
        presets: [
          {
            id: "p_a",
            name: "甲",
            inputs: { q: "甲", spent_at: STORED_DATE },
            workspaceId: 3,
          },
        ],
      },
      false,
      DATE_GRAPH,
    );
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => memory(result).pick("p_a"));
    expect(form(result).values.spent_at).toBe(localDate(NOW));
    expect(form(result).values.q).toBe("甲");
  });

  it("「用相同输入再跑一次」：载入的是那次的日期", async () => {
    const { result } = setup(
      { lastInput: null, presets: [] },
      false,
      DATE_GRAPH,
    );
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() =>
      memory(result).loadInputs({ q: "那次", spent_at: STORED_DATE }, 3),
    );
    expect(form(result).values.spent_at).toBe(STORED_DATE);
    expect(form(result).values.q).toBe("那次");
  });
});

describe("预设的两个对话框", () => {
  it("选「存为预设」打开存对话框，closeDialog 关上", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() => memory(result).pick(PRESET_SAVE_ACTION));
    expect(memory(result).dialog).toBe("save");
    act(() => memory(result).closeDialog());
    expect(memory(result).dialog).toBeNull();
  });

  it("选「删除当前预设」：选中项是预设才打开确认，否则不动", async () => {
    const { result } = setup({
      lastInput: null,
      presets: [preset("p_a", "甲")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => memory(result).pick(PRESET_DELETE_ACTION));
    expect(memory(result).dialog).toBeNull();
    act(() => memory(result).pick("p_a"));
    act(() => memory(result).pick(PRESET_DELETE_ACTION));
    expect(memory(result).dialog).toBe("delete");
  });
});

describe("存为预设", () => {
  it("带上送载荷与选中的工作空间调保存；成功提示、对话框关上、选中新预设", async () => {
    const { result } = setup({
      lastInput: null,
      presets: [preset("p_a", "甲")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => form(result).onValuesChange({ q: "本次" }));
    act(() => form(result).onWorkspaceIdChange(4));
    act(() => memory(result).pick(PRESET_SAVE_ACTION));
    acceptList();
    let ok = false;
    await act(async () => {
      ok = await memory(result).savePreset("冒烟");
    });
    expect(ok).toBe(true);
    expect(api.runPresetsSave).toHaveBeenCalledTimes(1);
    const [graphId, list] = api.runPresetsSave.mock.calls[0]! as [
      number,
      RunPreset[],
    ];
    expect(graphId).toBe(7);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({
      name: "冒烟",
      inputs: { q: "本次" },
      workspaceId: 4,
    });
    expect(list[1]!.id).toMatch(/^p_[0-9a-f]{12}$/);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("冒烟"));
    expect(memory(result).dialog).toBeNull();
    expect(memory(result).activeKey).toBe(list[1]!.id);
    expect(memory(result).presets).toHaveLength(2);
  });

  it("失败：错误提示、对话框还开着", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() => form(result).onWorkspaceIdChange(4));
    act(() => memory(result).pick(PRESET_SAVE_ACTION));
    api.runPresetsSave.mockRejectedValue(new Error("GRAPH_PRESET_INVALID"));
    let ok = true;
    await act(async () => {
      ok = await memory(result).savePreset("冒烟");
    });
    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(memory(result).dialog).toBe("save");
  });

  it("工作空间还没选：不调保存，提示先选工作空间", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    let ok = true;
    await act(async () => {
      ok = await memory(result).savePreset("冒烟");
    });
    expect(ok).toBe(false);
    expect(api.runPresetsSave).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.any(String));
  });
});

describe("删除当前预设", () => {
  it("去掉当前预设后保存；成功提示、选中项清空、对话框关上", async () => {
    const { result } = setup({
      lastInput: null,
      presets: [preset("p_a", "甲"), preset("p_b", "乙")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(2));
    act(() => memory(result).pick("p_a"));
    act(() => memory(result).pick(PRESET_DELETE_ACTION));
    acceptList();
    let ok = false;
    await act(async () => {
      ok = await memory(result).deleteActive();
    });
    expect(ok).toBe(true);
    expect(api.runPresetsSave.mock.calls[0]![1]).toEqual([preset("p_b", "乙")]);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("p_a"));
    expect(memory(result).activeKey).toBe("");
    expect(memory(result).dialog).toBeNull();
    expect(memory(result).presets).toHaveLength(1);
  });
});

describe("可用性与上限", () => {
  it("远程主机：下拉不出、不取数", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    const { result } = setup({ lastInput: LAST, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(false));
    expect(api.runPresetsGet).not.toHaveBeenCalled();
    expect(form(result).values.q).toBe("");
  });

  it("预设满 20 组：limitReached", async () => {
    const full = Array.from({ length: PRESET_LIMIT }, (_, i) =>
      preset(`p_${i}`, "满"),
    );
    const { result } = setup({ lastInput: null, presets: full });
    await waitFor(() =>
      expect(memory(result).presets).toHaveLength(PRESET_LIMIT),
    );
    expect(memory(result).limitReached).toBe(true);
  });

  it("19 组：还没满", async () => {
    const { result } = setup({
      lastInput: null,
      presets: Array.from({ length: PRESET_LIMIT - 1 }, (_, i) =>
        preset(`p_${i}`, "差一组"),
      ),
    });
    await waitFor(() =>
      expect(memory(result).presets).toHaveLength(PRESET_LIMIT - 1),
    );
    expect(memory(result).limitReached).toBe(false);
  });
});
