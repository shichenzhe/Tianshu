// @vitest-environment jsdom
/**
 * CaseDetailView 重放观察主路径（R21 review Important 1）：视图层订阅
 * uitest:runStarted——payload.caseId 匹配当前用例时立即 setExpandedRunId
 * 自动展开该 run 详情（RunDetail 观察区随之挂载收帧，不再等 runCase
 * 完成后才展开）；caseId 不匹配忽略；卸载 off。
 * 三期 Task 1：另订阅 uitest:runFinished（完成事件，与 observe 解耦，
 * 手动与 automation observe 双路径）——caseId 匹配 → 失效该 run 详情
 * 单数键 ["uitest","run",runId] refetch（幂等补充：既有 handleReplay
 * 完成失效与 liveRunIdRef catch 路径保留不动；统一收口 automation
 * observe 完成面——事件驱动，无 handleReplay 在场也刷新）；followup
 * T1 minor①：同失效运行历史复数键 ["uitest","runs",caseId]——否则
 * observe 场景运行列表行徽标滞留 running；不匹配忽略；卸载 off。
 * 此前缺口：「打开用例页 → 点重放」全程无展开行，runStarted/帧广播零
 * 消费者，实时观察在主路径不可见。
 * api mock：UitestApi（caseGet/runList/runGet/caseUpdate/runCase 等）；
 * MemoryRouter + Routes 注 useParams caseId；ipc 事件桩照 run-detail.test
 * （window.ipcRenderer on/off 数组注册表）；真实 i18n（zh-CN）。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestRunDetail,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseList: vi.fn(),
    caseCreate: vi.fn(),
    caseUpdate: vi.fn(),
    caseDelete: vi.fn(),
    caseGet: vi.fn(),
    runCase: vi.fn(),
    runList: vi.fn(),
    runGet: vi.fn(),
    readScreenshot: vi.fn(),
  },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { useUitestStore } from "../../src-react/domains/ai/uitest/store/uitest.store";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";
import CaseDetailView from "../../src-react/domains/ai/uitest/views/CaseDetailView";

// —— ipc 事件桩：数组注册表（run-detail.test 先例） ——
type Handler = (event: unknown, ...args: unknown[]) => void;
const listeners = new Map<string, Handler[]>();
const offSpies: Array<ReturnType<typeof vi.fn>> = [];

vi.stubGlobal("ipcRenderer", {
  on: (channel: string, handler: Handler) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(handler);
    listeners.set(channel, arr);
    const off = vi.fn(() => {
      const cur = listeners.get(channel) ?? [];
      listeners.set(
        channel,
        cur.filter((h) => h !== handler),
      );
    });
    offSpies.push(off);
    return off as () => void;
  },
});

/** 触发主进程事件广播（payload 取 args[0]） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

const CASE_ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson: "[]",
  tagsJson: null,
  enabled: true,
  storageStateRelPath: null,
  createdBySessionId: null,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
  lastRunAt: null,
};

const RUN_ROW_BASE = {
  caseId: 12,
  triggerType: "replay" as const,
  passedSteps: 1,
  failedSteps: 0,
  totalSteps: 1,
  durationMs: 120,
  sessionId: null,
  stepsSnapshotJson: "[]",
  error: null,
  startedAt: "2026-11-26T00:00:00.000Z",
};

/** 运行中的 run 行（真实链路：runStarted 时视图刷新 runs 列表，含
 *  running 行——fixture 直接建模刷新后的列表） */
const RUN_ROW_RUNNING = {
  id: 9,
  ...RUN_ROW_BASE,
  status: "running" as const,
  finishedAt: null,
};

const RUNNING_DETAIL: UitestRunDetail = {
  run: { ...RUN_ROW_RUNNING },
  steps: [],
};

/** 终态详情（完成/中断后 runGet 应 refetch 到的形状——running 徽标 /
 *  空 steps 的滞留态的反面） */
const FAILED_DETAIL: UitestRunDetail = {
  run: {
    ...RUN_ROW_RUNNING,
    status: "failed",
    passedSteps: 0,
    failedSteps: 1,
    error: "元素未找到：登录按钮",
    finishedAt: "2026-11-26T00:00:02.000Z",
  },
  steps: [],
};

const ERROR_DETAIL: UitestRunDetail = {
  run: {
    ...RUN_ROW_RUNNING,
    status: "error",
    error: "重放中断: launch timeout",
    finishedAt: "2026-11-26T00:00:02.000Z",
  },
  steps: [],
};

/** 页头宿主替身：渲染 usePageHeaderStore 槽位（重放按钮注册在顶栏，
 *  不在 CaseDetailView 自身 DOM——真实由 TopBar PageHeaderHost 渲染） */
function HeaderHost() {
  const slot = usePageHeaderStore((s) => s.slot);
  return <>{slot?.trailing}</>;
}

function renderCaseView() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={["/module/ai/uitest/case/12"]}>
        <Routes>
          <Route
            path="/module/ai/uitest/case/:id"
            element={<CaseDetailView />}
          />
        </Routes>
        <HeaderHost />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listeners.clear();
  offSpies.length = 0;
  useUitestStore.getState().reset();
  vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(CASE_ROW);
  vi.mocked(UitestApi.runList)
    .mockReset()
    .mockResolvedValue([
      RUN_ROW_RUNNING,
      {
        id: 1,
        ...RUN_ROW_BASE,
        status: "failed" as const,
        finishedAt: "2026-11-26T00:00:01.000Z",
      },
    ]);
  vi.mocked(UitestApi.runGet)
    .mockReset()
    .mockImplementation(async (runId: number) =>
      runId === 9 ? RUNNING_DETAIL : null,
    );
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.runCase).mockReset();
});

afterEach(cleanup);

describe("CaseDetailView runStarted 自动展开（重放观察主路径）", () => {
  it("初始无展开行（runGet 未调用），视图订阅 runStarted", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
  });

  it("runStarted（caseId 匹配）→ 立即展开该 run（runGet 拉详情并渲染）", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledWith(9),
    );
    // 展开的运行详情渲染（RunDetail 观察区随之挂载，实时收 runId 帧）
    expect(await screen.findByTestId("run-detail-header")).toBeTruthy();
  });

  it("caseId 不匹配的 runStarted 忽略（不展开）", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    act(() => emit("uitest:runStarted", { runId: 5, caseId: 999 }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalledWith(5);
    expect(screen.queryByTestId("run-detail-header")).toBeNull();
  });

  it("卸载 off：runStarted/runFinished 监听器均移除", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    expect(listeners.get("uitest:runFinished")).toHaveLength(1);
    unmount();
    expect((listeners.get("uitest:runStarted") ?? []).length).toBe(0);
    expect((listeners.get("uitest:runFinished") ?? []).length).toBe(0);
    // 两订阅各一个 off（runStarted + runFinished）
    expect(offSpies).toHaveLength(2);
    expect(offSpies[0]).toHaveBeenCalled();
    expect(offSpies[1]).toHaveBeenCalled();
  });
});

/** 完成链路失效单数键（fix round 2 回归钉）：自动展开的详情查询键
 *  ["uitest","run",runId] 无人失效时，展开区在重放完成后永远渲染
 *  running 徽标 + 空步骤（refetchOnWindowFocus:false + staleTime 下
 *  永不 refetch）——「让 AI 修复」与失败截图不出现 */
describe("CaseDetailView 重放完成失效 run 详情键", () => {
  it("重放完成 → 详情键失效 refetch：failed 徽标 + 「让 AI 修复」出现", async () => {
    let detail: UitestRunDetail = RUNNING_DETAIL;
    vi.mocked(UitestApi.runGet)
      .mockReset()
      .mockImplementation(async (runId: number) =>
        runId === 9 ? detail : null,
      );
    vi.mocked(UitestApi.runCase).mockResolvedValue({
      id: 9,
      status: "failed",
      passedSteps: 0,
      failedSteps: 1,
      totalSteps: 1,
      error: "元素未找到：登录按钮",
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByTestId("run-detail-header");
    // 重放完成：runGet 数据源切终态后触发完成链路
    detail = FAILED_DETAIL;
    fireEvent.click(screen.getByRole("button", { name: "重放" }));
    expect(
      await screen.findByRole("button", { name: "让 AI 修复" }),
    ).toBeTruthy();
  });

  it("重放中断（runCase reject）→ 展开详情同样失效 refetch（error 徽标，不滞留 running）", async () => {
    let detail: UitestRunDetail = RUNNING_DETAIL;
    vi.mocked(UitestApi.runGet)
      .mockReset()
      .mockImplementation(async (runId: number) =>
        runId === 9 ? detail : null,
      );
    vi.mocked(UitestApi.runCase).mockRejectedValue(new Error("launch timeout"));
    renderCaseView();
    await screen.findByText("登录冒烟");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByTestId("run-detail-header");
    detail = ERROR_DETAIL;
    fireEvent.click(screen.getByRole("button", { name: "重放" }));
    // 初始 fetch 1 次 + 失效 refetch 1 次
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledTimes(2),
    );
    expect(await screen.findByText("异常")).toBeTruthy();
  });
});

/** 三期 Task 1：runFinished 完成事件订阅失效（幂等补充）——automation
 *  observe 场景无 handleReplay 在场，完成面统一由事件驱动：caseId 匹配
 *  当前用例 → 失效该 run 详情单数键 + 运行历史复数键（followup T1
 *  minor①，行徽标滞留 running 缺口）refetch；不匹配忽略；卸载 off。 */
describe("CaseDetailView runFinished 完成事件订阅（三期 Task 1）", () => {
  it("匹配 runFinished → run 详情单数键失效 refetch（failed 徽标 + 「让 AI 修复」出现）", async () => {
    let detail: UitestRunDetail = RUNNING_DETAIL;
    vi.mocked(UitestApi.runGet)
      .mockReset()
      .mockImplementation(async (runId: number) =>
        runId === 9 ? detail : null,
      );
    renderCaseView();
    await screen.findByText("登录冒烟");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByTestId("run-detail-header");
    expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledTimes(1);
    // automation observe 完成面：无 handleReplay/runCase 在场——完成事件
    // 单独驱动详情刷新（runGet 数据源切终态后失效 refetch 到终态）
    detail = FAILED_DETAIL;
    act(() =>
      emit("uitest:runFinished", {
        runId: 9,
        caseId: 12,
        status: "failed",
      }),
    );
    expect(
      await screen.findByRole("button", { name: "让 AI 修复" }),
    ).toBeTruthy();
    // 初始 fetch 1 次 + 事件失效 refetch 1 次
    expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledTimes(2);
    // 运行历史复数键 ["uitest","runs",caseId] 同步失效 refetch（挂载 1 次
    // + runStarted 刷新 1 次 + runFinished 失效 1 次）——automation
    // observe 场景运行列表行徽标滞留 running 的缺口钉（followup T1 minor①）
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runList)).toHaveBeenCalledTimes(3),
    );
  });

  it("caseId 不匹配的 runFinished 忽略（详情不 refetch）", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByTestId("run-detail-header");
    expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledTimes(1);
    act(() =>
      emit("uitest:runFinished", {
        runId: 9,
        caseId: 999,
        status: "passed",
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    // 无失效：runGet 仍只初始 1 次（若缺 caseId 守卫会误失效 ["uitest","run",9]）；
    // 运行历史复数键同样不失效（挂载 1 次 + runStarted 刷新 1 次 = 2，
    // 不因 runFinished 再增）
    expect(vi.mocked(UitestApi.runGet)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(UitestApi.runList)).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "让 AI 修复" })).toBeNull();
  });

  it("卸载 off：runFinished 监听器移除", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:runFinished")).toHaveLength(1);
    unmount();
    expect((listeners.get("uitest:runFinished") ?? []).length).toBe(0);
  });
});
