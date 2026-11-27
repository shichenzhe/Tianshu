// @vitest-environment jsdom
/**
 * CaseDetailView 重放观察主路径（R21 review Important 1）：视图层订阅
 * uitest:runStarted——payload.caseId 匹配当前用例时立即 setExpandedRunId
 * 自动展开该 run 详情（RunDetail 观察区随之挂载收帧，不再等 runCase
 * 完成后才展开）；caseId 不匹配忽略；卸载 off。
 * 此前缺口：「打开用例页 → 点重放」全程无展开行，runStarted/帧广播零
 * 消费者，实时观察在主路径不可见。
 * api mock：UitestApi（caseGet/runList/runGet/caseUpdate/runCase 等）；
 * MemoryRouter + Routes 注 useParams caseId；ipc 事件桩照 run-detail.test
 * （window.ipcRenderer on/off 数组注册表）；真实 i18n（zh-CN）。
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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

  it("卸载 off：runStarted 监听器移除", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    unmount();
    expect((listeners.get("uitest:runStarted") ?? []).length).toBe(0);
    expect(offSpies).toHaveLength(1);
    expect(offSpies[0]).toHaveBeenCalled();
  });
});
