// @vitest-environment jsdom
/**
 * RunDetail 运行详情回归（uitest T12）：
 * - 头部通过率/状态徽标/触发来源/耗时与 run.error 原文；
 * - 步骤结果时间线三态（passed 绿点/failed 红点/skipped 灰点）+
 *   kind/action 摘要 + detail 文本 + durationMs；
 * - 失败步 screenshotPath → readScreenshot 回落 base64 拼 data URL
 *   `<img>`；点击放大 Dialog；读取失败给占位文案；
 * - 「让 AI 修复」仅 failed run 显示：点击写 sessionStorage
 *   `uitest-heal-prompt` 并跳 `/module/ai/new`；prompt 含用例名/
 *   caseId/失败步 detail/截图路径与 uitest_save_case 指示；
 * - 步骤快照过长时 prompt 收作失败步 ±2 窗口（含省略提示）。
 * api mock：UitestApi.readScreenshot；MemoryRouter + navigate mock，
 * 真实 i18n（zh-CN）据文案断言。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestRunDetail,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { readScreenshot: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import RunDetail from "../../src-react/domains/ai/uitest/components/RunDetail";

const STEPS_JSON = JSON.stringify([
  { kind: "goto", url: "/login" },
  {
    kind: "act",
    action: "click",
    locators: [{ by: "role", role: "button", name: "登录" }],
  },
  {
    kind: "expect",
    matcher: "visible",
    locators: [{ by: "text", text: "欢迎" }],
  },
]);

const CASE_ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson: STEPS_JSON,
  tagsJson: null,
  enabled: true,
  storageStateRelPath: null,
  createdBySessionId: null,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
  lastRunAt: null,
};

function stepRow(
  p: Partial<UitestStepRow> & Pick<UitestStepRow, "stepIndex" | "status">,
): UitestStepRow {
  return {
    id: p.stepIndex + 1,
    runId: 1,
    stepKind: "act",
    action: null,
    detail: null,
    durationMs: 120,
    screenshotPath: null,
    startedAt: "2026-11-26T00:00:00.000Z",
    ...p,
  };
}

/** failed run 三态步骤：passed / failed（带截图）/ skipped */
function failedDetail(): UitestRunDetail {
  return {
    run: {
      id: 1,
      caseId: 12,
      triggerType: "replay",
      status: "failed",
      passedSteps: 1,
      failedSteps: 1,
      totalSteps: 3,
      durationMs: 1200,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: "元素未找到：登录按钮",
      startedAt: "2026-11-26T00:00:00.000Z",
      finishedAt: "2026-11-26T00:00:01.200Z",
    },
    steps: [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({
        stepIndex: 1,
        status: "failed",
        stepKind: "act",
        action: "click",
        detail: "元素未找到：登录按钮",
        durationMs: 300,
        screenshotPath: "uitest/runs/1/step-1.png",
      }),
      stepRow({
        stepIndex: 2,
        status: "skipped",
        stepKind: "expect",
        durationMs: 0,
      }),
    ],
  };
}

function passedDetail(): UitestRunDetail {
  return {
    run: {
      id: 2,
      caseId: 12,
      triggerType: "replay",
      status: "passed",
      passedSteps: 3,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: 800,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: null,
      startedAt: "2026-11-26T01:00:00.000Z",
      finishedAt: "2026-11-26T01:00:00.800Z",
    },
    steps: [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({ stepIndex: 1, status: "passed", stepKind: "act" }),
      stepRow({ stepIndex: 2, status: "passed", stepKind: "expect" }),
    ],
  };
}

function renderDetail(detail: UitestRunDetail) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <RunDetail detail={detail} caseRow={CASE_ROW} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  navigateMock.mockReset();
  vi.mocked(UitestApi.readScreenshot).mockReset().mockResolvedValue("QUJD");
});

afterEach(cleanup);

describe("RunDetail 头部与步骤结果时间线", () => {
  it("头部：通过率 / 状态 / 触发来源 / 耗时 / 错误原文", () => {
    renderDetail(failedDetail());
    expect(screen.getByTestId("run-detail-header").textContent).toContain(
      "1/3 步通过",
    );
    expect(screen.getByTestId("run-detail-header").textContent).toContain(
      "失败",
    );
    expect(screen.getByTestId("run-detail-header").textContent).toContain(
      "重放",
    );
    expect(screen.getByTestId("run-detail-header").textContent).toContain(
      "1.2s",
    );
    // 错误原文同时出现在 run.error 区块与失败步骤 detail
    expect(screen.getAllByText("元素未找到：登录按钮").length).toBeGreaterThan(
      0,
    );
  });

  it("三态步骤行：色点 / kind 摘要 / detail / durationMs", () => {
    renderDetail(failedDetail());
    const rows = screen.getAllByTestId("run-step-row");
    expect(rows).toHaveLength(3);
    // passed 绿点
    expect(
      rows[0].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("emerald");
    // failed 红点 + action/detail/耗时
    expect(
      rows[1].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("destructive");
    expect(rows[1].textContent).toContain("click");
    expect(rows[1].textContent).toContain("元素未找到：登录按钮");
    expect(rows[1].textContent).toContain("300ms");
    expect(rows[1].textContent).toContain("失败");
    // skipped 灰点
    expect(
      rows[2].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("muted");
    expect(rows[2].textContent).toContain("跳过");
  });
});

describe("RunDetail 失败截图预览", () => {
  it("screenshotPath → readScreenshot → data URL img", async () => {
    renderDetail(failedDetail());
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      1,
      "uitest/runs/1/step-1.png",
    );
    const img = (await screen.findByTestId("run-step-shot")).querySelector(
      "img",
    );
    expect(img?.getAttribute("src")).toBe("data:image/jpeg;base64,QUJD");
  });

  it("点击缩略图弹出放大 Dialog", async () => {
    renderDetail(failedDetail());
    fireEvent.click(await screen.findByTestId("run-step-shot"));
    expect(await screen.findByText("失败截图")).toBeTruthy();
  });

  it("读取失败：占位文案不空白", async () => {
    vi.mocked(UitestApi.readScreenshot).mockRejectedValue(
      new Error("read failed"),
    );
    renderDetail(failedDetail());
    expect(await screen.findByText("截图加载失败")).toBeTruthy();
  });
});

describe("RunDetail 让 AI 修复", () => {
  it("failed run：点击写 sessionStorage 并跳新任务页", () => {
    renderDetail(failedDetail());
    fireEvent.click(screen.getByRole("button", { name: "让 AI 修复" }));
    const prompt = sessionStorage.getItem("uitest-heal-prompt");
    expect(prompt).not.toBeNull();
    expect(prompt).toContain("登录冒烟");
    expect(prompt).toContain("caseId=12");
    expect(prompt).toContain("元素未找到：登录按钮");
    expect(prompt).toContain("uitest/runs/1/step-1.png");
    expect(prompt).toContain("uitest_save_case");
    expect(navigateMock).toHaveBeenCalledWith("/module/ai/new");
  });

  it("passed run：不显示修复按钮", () => {
    renderDetail(passedDetail());
    expect(screen.queryByRole("button", { name: "让 AI 修复" })).toBeNull();
  });

  it("步骤快照过长：prompt 收作失败步窗口并注明省略", () => {
    const longSteps = Array.from({ length: 30 }, (_, i) => ({
      kind: "goto",
      url: `/page-${i}-${"x".repeat(80)}`,
    }));
    const detail = failedDetail();
    detail.run.stepsSnapshotJson = JSON.stringify(longSteps);
    detail.steps = [
      stepRow({ stepIndex: 10, status: "failed", stepKind: "goto" }),
    ];
    renderDetail(detail);
    fireEvent.click(screen.getByRole("button", { name: "让 AI 修复" }));
    const prompt = sessionStorage.getItem("uitest-heal-prompt") ?? "";
    expect(prompt).toContain("仅展示");
    expect(prompt.length).toBeLessThan(1900);
  });
});
