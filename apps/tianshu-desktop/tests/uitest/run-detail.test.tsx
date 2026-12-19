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
 * 二期 T4 重放实时观察区（runId 维度帧订阅）：
 * - runId 帧到达 → 区块挂载渲染 `<img>`（data:image/jpeg）；
 *   sessionId 帧（runId undefined）不渲染（Review Focus 5 二义隔离）；
 * - runStarted（caseId 匹配当前详情用例）→「运行中」实时区挂载
 *   （等待帧态），帧 runId 切到新 run；caseId 不匹配不挂载；
 * - 卸载双 off（screencastFrame/runStarted 两通道退订）。
 * 三期 Task 6 视觉步展开（R27/R29①）：
 * - 视觉步（快照 matcher=screenshot 判定）三图并排（基线/实际/差异），
 *   readScreenshot 三路调用（baselines 域/actual/diff 相对路径）；
 * - diff 率徽标（detail 文案解析）；
 * - 「设为新基线」gating（run terminal 且有 actual）+ 点击调 IPC +
 *   成功/业务拒绝 toast。
 * api mock：UitestApi.readScreenshot/setBaseline；sonner toast mock；
 * MemoryRouter + navigate mock，真实 i18n（zh-CN）据文案断言。
 * ipc 事件桩照 uitest-observe-tab.test（window.ipcRenderer on/off 数组注册表）。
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
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestRunDetail,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { readScreenshot: vi.fn(), setBaseline: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

// —— ipc 事件桩：数组注册表（uitest-observe-tab.test 先例） ——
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

/** 触发主进程事件广播（payload 取 args[0]，与帧/事件消费口径一致） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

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
  configJson: null,
  credentialId: null,
  centralId: null,
  tagsJson: null,
  enabled: true,
  storageStateRelPath: null,
  createdBySessionId: null,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
  lastRunAt: null,
  folderId: null,
  priority: null,
  lastRunId: null,
  lastRunStatus: null,
  version: 1,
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
    diffImageRelPath: null,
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
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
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
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({ stepIndex: 1, status: "passed", stepKind: "act" }),
      stepRow({ stepIndex: 2, status: "passed", stepKind: "expect" }),
    ],
  };
}

/** running run 详情（重放进行中——实时区「运行中」态的合法载体） */
function runningDetail(): UitestRunDetail {
  return {
    run: {
      id: 1,
      caseId: 12,
      triggerType: "replay",
      status: "running",
      passedSteps: 0,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: null,
      sessionId: null,
      stepsSnapshotJson: STEPS_JSON,
      error: null,
      startedAt: "2026-11-26T02:00:00.000Z",
      finishedAt: null,
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [],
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
  listeners.clear();
  offSpies.length = 0;
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(UitestApi.readScreenshot).mockReset().mockResolvedValue("QUJD");
  vi.mocked(UitestApi.setBaseline).mockReset().mockResolvedValue({ ok: true });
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

  it("error 步骤行：destructive 色点 + 异常文案 + detail 红（wire 枚举补 error）", () => {
    const detail = failedDetail();
    detail.steps = [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({
        stepIndex: 1,
        status: "error",
        stepKind: "act",
        action: "click",
        detail: "浏览器崩溃",
        durationMs: 50,
      }),
    ];
    renderDetail(detail);
    const rows = screen.getAllByTestId("run-step-row");
    // error 与 failed 同红系（RunStatusBadge 先例），文案区分「异常」
    expect(
      rows[1].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("destructive");
    expect(rows[1].textContent).toContain("异常");
    // detail 随 error 显红（同 failed 口径）
    expect(rows[1].querySelector(".text-destructive")?.textContent).toContain(
      "浏览器崩溃",
    );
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
    expect(img?.getAttribute("src")).toBe("data:image/png;base64,QUJD");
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

  it("快照里的上传内容被省略成哨兵，prompt 带回填说明", () => {
    const detail = failedDetail();
    detail.run.stepsSnapshotJson = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "act",
        action: "upload",
        locators: [{ by: "css", selector: "#files" }],
        files: [{ name: "a.csv", content: "L".repeat(201) }],
      },
    ]);
    detail.steps = [
      stepRow({ stepIndex: 1, status: "failed", stepKind: "act" }),
    ];
    renderDetail(detail);
    fireEvent.click(screen.getByRole("button", { name: "让 AI 修复" }));
    const prompt = sessionStorage.getItem("uitest-heal-prompt") ?? "";
    expect(prompt).toContain("<<content-omitted>>");
    expect(prompt).not.toContain("L".repeat(201));
    expect(prompt).toContain("已替换成 <<content-omitted>>");
  });
});

/** 二期 T4 重放实时观察区（runId 维度帧订阅；Review Focus 5 二义隔离） */
describe("RunDetail 重放观察区（runId 帧）", () => {
  it("无帧无 runStarted：观察区块不渲染（历史 run 静默）", () => {
    renderDetail(failedDetail());
    expect(screen.queryByTestId("run-observe")).toBeNull();
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
  });

  it("runId 帧到达 → 区块挂载，img src jpeg data URL + alt 专用词条", () => {
    renderDetail(failedDetail());
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(screen.getByTestId("run-observe")).toBeTruthy();
    const img = screen.getByTestId("run-observe-frame");
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,RUN1");
    expect(img.getAttribute("alt")).toBe("重放实时画面");
  });

  it("sessionId 帧（runId undefined）不渲染——帧维度二义隔离", () => {
    renderDetail(failedDetail());
    act(() =>
      emit("uitest:screencastFrame", { sessionId: 401, jpegBase64: "SESS" }),
    );
    expect(screen.queryByTestId("run-observe")).toBeNull();
    // 后续 runId 帧不受污染正常渲染
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN1",
    );
  });

  it("他 run 的 runId 帧不采纳（当前详情 runId 过滤）", () => {
    renderDetail(failedDetail());
    act(() => emit("uitest:screencastFrame", { runId: 99, jpegBase64: "OTH" }));
    expect(screen.queryByTestId("run-observe")).toBeNull();
  });

  it("新帧替换旧帧（单 img 恒最新）", () => {
    renderDetail(failedDetail());
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "OLD" }));
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "NEW" }));
    expect(screen.getAllByTestId("run-observe-frame")).toHaveLength(1);
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,NEW",
    );
  });
});

/** runStarted 实时区（caseId 匹配）：实时态仅运行中 run 合法——run 已
 *  terminal（经既有刷新链路到达）即隐藏/卸载实时区（review Minor 3
 *  「运行中」滞留守卫） */
describe("RunDetail runStarted 实时区（caseId 匹配 + terminal 守卫）", () => {
  it("runStarted（caseId 匹配）→「运行中」实时区挂载 + 等待帧态", () => {
    renderDetail(runningDetail());
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    expect(screen.getByTestId("run-observe")).toBeTruthy();
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
    expect(screen.getByText("等待帧…")).toBeTruthy();
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
  });

  it("run 状态 terminal（failed）→ runStarted 不挂实时区（浏览器启动失败不滞留）", () => {
    renderDetail(failedDetail());
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    expect(screen.queryByTestId("run-observe")).toBeNull();
    expect(screen.queryByTestId("run-observe-live")).toBeNull();
    expect(screen.queryByText("等待帧…")).toBeNull();
  });

  it("runStarted 切帧目标：新 runId 帧渲染（runId 切到新 run 的帧）", () => {
    renderDetail(runningDetail());
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    act(() => emit("uitest:screencastFrame", { runId: 9, jpegBase64: "RUN9" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN9",
    );
    // 运行中徽标仍在
    expect(screen.getByTestId("run-observe-live")).toBeTruthy();
  });

  it("caseId 不匹配的 runStarted 忽略（他用例重放不污染本详情）", () => {
    renderDetail(runningDetail());
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 999 }));
    expect(screen.queryByTestId("run-observe")).toBeNull();
    // 帧目标未切换：runId 9（他 case 的 run）帧不采纳
    act(() => emit("uitest:screencastFrame", { runId: 9, jpegBase64: "X" }));
    expect(screen.queryByTestId("run-observe")).toBeNull();
  });

  it("runStarted 帧目标切换后旧 runId 帧不再采纳", () => {
    renderDetail(runningDetail());
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    act(() => emit("uitest:screencastFrame", { runId: 9, jpegBase64: "RUN9" }));
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,RUN9",
    );
  });

  it("卸载双 off：screencastFrame/runStarted 两通道监听器移除", () => {
    const { unmount } = render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <RunDetail detail={failedDetail()} caseRow={CASE_ROW} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(listeners.get("uitest:screencastFrame")).toHaveLength(1);
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    unmount();
    expect((listeners.get("uitest:screencastFrame") ?? []).length).toBe(0);
    expect((listeners.get("uitest:runStarted") ?? []).length).toBe(0);
    expect(offSpies).toHaveLength(2);
    for (const off of offSpies) expect(off).toHaveBeenCalled();
  });
});

/** 三期 Task 6 视觉步 fixtures（R27/R29①）：快照含 expect matcher
 *  screenshot 步；失败步带 detail（diff 率文案）/screenshotPath/diffImageRelPath */
const VISUAL_STEPS_JSON = JSON.stringify([
  { kind: "goto", url: "/login" },
  { kind: "expect", matcher: "screenshot", args: {} },
]);

function visualDetail(
  status: "failed" | "passed" | "running",
  stepOverrides: Partial<UitestStepRow> = {},
): UitestRunDetail {
  return {
    run: {
      id: 3,
      caseId: 12,
      triggerType: "replay",
      status,
      passedSteps: status === "failed" ? 1 : 2,
      failedSteps: status === "failed" ? 1 : 0,
      totalSteps: 2,
      durationMs: 900,
      sessionId: null,
      stepsSnapshotJson: VISUAL_STEPS_JSON,
      error: null,
      startedAt: "2026-11-27T00:00:00.000Z",
      finishedAt: status === "running" ? null : "2026-11-27T00:00:00.900Z",
      failureCategory: null,
      datasetIndex: null,
      attempt: null,
    },
    steps: [
      stepRow({ stepIndex: 0, status: "passed", stepKind: "goto" }),
      stepRow({
        stepIndex: 1,
        stepKind: "expect",
        status: status === "running" ? "passed" : status,
        detail: status === "failed" ? "视觉基线不一致：diff 25% > 阈 2%" : null,
        screenshotPath: "uitest/runs/3/step-1.png",
        diffImageRelPath:
          status === "failed" ? "uitest/runs/3/step-1-diff.png" : null,
        ...stepOverrides,
      }),
    ],
  };
}

/** 三期 Task 6 视觉步展开（R27 三图 + R29① 设为新基线） */
describe("RunDetail 视觉步三图与设为新基线（三期 Task 6）", () => {
  it("视觉步三图并排：基线/实际/diff 三 img + readScreenshot 三路相对路径", async () => {
    renderDetail(visualDetail("failed"));
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      3,
      "uitest/baselines/12/step-1.png",
    );
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      3,
      "uitest/runs/3/step-1.png",
    );
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      3,
      "uitest/runs/3/step-1-diff.png",
    );
    expect(
      (await screen.findByTestId("run-step-baseline")).querySelector("img"),
    ).not.toBeNull();
    expect(
      screen.getByTestId("run-step-actual").querySelector("img"),
    ).not.toBeNull();
    expect(
      screen.getByTestId("run-step-diff").querySelector("img"),
    ).not.toBeNull();
  });

  it("diff 率徽标：detail 文案解析 25%", () => {
    renderDetail(visualDetail("failed"));
    expect(screen.getByTestId("run-step-diff-badge").textContent).toContain(
      "25%",
    );
  });

  it("设为新基线按钮：terminal + 有 actual 可见；点击调 IPC（runId+stepIndex）+ 成功 toast", async () => {
    vi.mocked(UitestApi.setBaseline).mockResolvedValue({ ok: true });
    renderDetail(visualDetail("failed"));
    fireEvent.click(screen.getByTestId("run-step-set-baseline"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(vi.mocked(UitestApi.setBaseline)).toHaveBeenCalledWith(3, 1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("业务拒绝（ok:false）→ toast.error 携主进程 error 文案", async () => {
    vi.mocked(UitestApi.setBaseline).mockResolvedValue({
      ok: false,
      error: "仅视觉断言步（expect matcher:screenshot）可设为基线",
    });
    renderDetail(visualDetail("failed"));
    fireEvent.click(screen.getByTestId("run-step-set-baseline"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain("仅视觉断言步");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("gating：run running → 按钮不渲染（须 run terminal）", () => {
    renderDetail(visualDetail("running"));
    expect(screen.queryByTestId("run-step-set-baseline")).toBeNull();
    // 三图照常展开（观察信息面）
    expect(screen.getByTestId("run-step-visual")).toBeTruthy();
  });

  it("gating：无 actual（screenshotPath null）→ 按钮不渲染且不读实际图", () => {
    renderDetail(
      visualDetail("failed", { screenshotPath: null, diffImageRelPath: null }),
    );
    expect(screen.queryByTestId("run-step-set-baseline")).toBeNull();
    expect(screen.queryByTestId("run-step-actual")).toBeNull();
  });

  it("非视觉步（act 失败）不渲染视觉块与按钮（快照 matcher 判定）", () => {
    renderDetail(failedDetail());
    expect(screen.queryByTestId("run-step-visual")).toBeNull();
    expect(screen.queryByTestId("run-step-set-baseline")).toBeNull();
  });

  it("捕获通过步（已捕获基线）：基线+实际两图、无 diff 图与徽标、按钮可用", async () => {
    renderDetail(visualDetail("passed"));
    expect(await screen.findByTestId("run-step-baseline")).toBeTruthy();
    expect(screen.getByTestId("run-step-actual")).toBeTruthy();
    expect(screen.queryByTestId("run-step-diff")).toBeNull();
    expect(screen.queryByTestId("run-step-diff-badge")).toBeNull();
    expect(screen.getByTestId("run-step-set-baseline")).toBeTruthy();
  });
});
