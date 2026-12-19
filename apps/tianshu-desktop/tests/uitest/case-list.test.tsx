// @vitest-environment jsdom
/**
 * CaseListView 列表回归（uitest T11）：行渲染（名称/入口地址/标签）、
 * 最近结果徽标色类（passed 绿 emerald / failed 红 destructive / 未运行
 * 灰 bg-secondary）、行内重放按钮存在（aria-label「运行」）。
 * api mock：UitestApi（caseList 按通道返回 fixture、runList 按用例
 * 分流最近一次 run）+ WorkspaceApi.list；MemoryRouter + QueryClient
 * 内渲染（assets-pane.test 先例），真实 i18n（zh-CN）据文案断言。
 * 抖动徽章 >200 降级（批 7 散点收尾）：201 行零 flakeSummary 调用、
 * 恰 200 行照常发起（上限与两端 zod max(200) 同源）。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestRunRow,
  UitestRunStatus,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";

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
    flakeSummary: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import CaseListView from "../../src-react/domains/ai/uitest/views/CaseListView";

function caseRow(
  p: Partial<UitestCaseRow> & Pick<UitestCaseRow, "id" | "name">,
): UitestCaseRow {
  return {
    userId: 1,
    workspaceId: 7,
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    ...p,
  };
}

function runRow(id: number, status: UitestRunStatus): UitestRunRow {
  return {
    id,
    caseId: 0,
    triggerType: "replay",
    status,
    passedSteps: 1,
    failedSteps: 0,
    totalSteps: 1,
    durationMs: 120,
    sessionId: null,
    stepsSnapshotJson: "[]",
    error: null,
    startedAt: "2026-11-26T00:00:00.000Z",
    finishedAt: "2026-11-26T00:00:01.000Z",
    failureCategory: null,
    datasetIndex: null,
    attempt: null,
  };
}

const CASES: UitestCaseRow[] = [
  caseRow({
    id: 1,
    name: "登录冒烟",
    baseUrl: "https://a.test",
    tagsJson: '["冒烟"]',
  }),
  caseRow({ id: 2, name: "表单校验", baseUrl: "https://b.test" }),
  caseRow({ id: 3, name: "新录制用例", baseUrl: "https://c.test" }),
];

function renderList() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <CaseListView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(UitestApi.caseList).mockReset().mockResolvedValue(CASES);
  vi.mocked(UitestApi.runList)
    .mockReset()
    .mockImplementation(async (id) => {
      if (id === 1) return [runRow(11, "passed")];
      if (id === 2) return [runRow(12, "failed")];
      return [];
    });
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset();
  vi.mocked(UitestApi.flakeSummary).mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe("CaseListView 行渲染与徽标", () => {
  it("行渲染：名称 / 入口地址 / 标签", async () => {
    renderList();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(screen.getByText("https://a.test")).toBeTruthy();
    expect(screen.getByText("冒烟")).toBeTruthy();
    expect(screen.getByText("表单校验")).toBeTruthy();
  });

  it("最近结果徽标色类：passed 绿 / failed 红 / 未运行 灰", async () => {
    renderList();
    // 徽标挂在每行独立的 runList(id,1) 查询上，晚于行渲染完成
    expect((await screen.findByText("通过")).className).toContain("emerald");
    expect(screen.getByText("失败").className).toContain("destructive");
    expect(screen.getByText("未运行").className).toContain("bg-secondary");
    // 徽标查询走 slim：只取最近一条 + 主进程剔除步骤快照大列
    expect(vi.mocked(UitestApi.runList)).toHaveBeenCalledWith(1, {
      limit: 1,
      slim: true,
    });
  });

  it("行内重放按钮存在（每行一个，aria-label 运行）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    expect(screen.getAllByRole("button", { name: "运行" })).toHaveLength(3);
  });
});

describe("CaseListView 行内重放省流（R18，review Important 2）", () => {
  it("行内重放 runCase 显式 observe:false（列表页零消费者不空转产帧）", async () => {
    vi.mocked(UitestApi.runCase).mockResolvedValue({
      id: 99,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    renderList();
    const buttons = await screen.findAllByRole("button", { name: "运行" });
    fireEvent.click(buttons[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledWith(1, {
        observe: false,
      }),
    );
  });
});

describe("CaseListView 空态刷新（P2-7）", () => {
  it("空列表态渲染「刷新」按钮 → 点击再拉 caseList（不在工具栏缺席空转）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([]);
    renderList();
    expect(
      await screen.findByText("暂无用例，可在对话中让成员录制生成"),
    ).toBeTruthy();
    const before = vi.mocked(UitestApi.caseList).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseList).mock.calls.length).toBeGreaterThan(
        before,
      ),
    );
  });

  it("刷新在途 fetching 反馈：按钮图标 animate-spin（TeamLibraryPanel 先例同款，P2 终审修 2）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([]);
    renderList();
    await screen.findByText("暂无用例，可在对话中让成员录制生成");
    // 再拉挂起（不 resolve）：isFetching 置位窗口被钉住便于断言
    vi.mocked(UitestApi.caseList).mockImplementation(
      () => new Promise<UitestCaseRow[]>(() => {}),
    );
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    // svg 的 className 是 SVGAnimatedString（非字符串）——经 class 属性断言
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "刷新" })
          .querySelector("svg")
          ?.getAttribute("class"),
      ).toContain("animate-spin"),
    );
  });
});

describe("CaseListView 抖动徽章 >200 降级（批 7 散点收尾）", () => {
  /** 批量行集（id 1..n）：flakeSummary 查询以行数分界——201 零调用、
   *  200 照常（200 上限与本地 uitest:flakeSummary / server flake-summary
   *  两端 zod max(200) 同源） */
  function bulkCases(n: number): UitestCaseRow[] {
    return Array.from({ length: n }, (_, i) =>
      caseRow({ id: i + 1, name: `批量用例${i + 1}` }),
    );
  }

  it("201 行 → flakeSummary 零调用（大列表徽章整体缺席——跳过查询比静默 catch 诚实）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue(bulkCases(201));
    renderList();
    expect(await screen.findByText("批量用例1")).toBeTruthy();
    expect(UitestApi.flakeSummary).not.toHaveBeenCalled();
  });

  it("恰 200 行 → 照常发起聚合（边界含端点 200）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue(bulkCases(200));
    renderList();
    expect(await screen.findByText("批量用例1")).toBeTruthy();
    await waitFor(() =>
      expect(UitestApi.flakeSummary).toHaveBeenCalledTimes(1),
    );
  });
});
