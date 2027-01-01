// @vitest-environment jsdom
/**
 * 截图标签 ScreenshotTab（DR 批2 Task 5；规格 DR31，裁定 R-20、R-27）：
 * - 非视觉步：失败截图一张（readScreenshot → png data URL、点击放大 Dialog、
 *   读取失败占位文案）——读图件是 run-viewer/run-image 的 RunImage；
 * - 视觉步：默认只显示「实际」一张，切「基线」「差异」各只加载那一张
 *   （R-20）；开「并排」后有几张图摆几张；diff 率徽标与「设为新基线」
 *   （gating / 成功失效基线缓存 / 业务拒绝 toast 照三期 R29①）；AI 复核
 *   三态徽标与 reason 条（AI 判定批 2，AJ17：已复核——reviewStatus 三态
 *   之一——的步才渲染，reason 非空才出 reason 条，未复核的步零复核元素
 *   ——运行页保持安静）；
 * - 没有截图的步（DR31；DR 批3 Task 14 / DR73）按三种出：运行中——「运行结束后
 *   可以查看这一步的截图」（不说成结论：内存行没有图，跑完落库才有；终审修复波
 *   V-05：只对跑完会有图的步说——开了「每步截图」、失败的步落整页图、视觉步恒有
 *   实际图；缺省开关关着的通过步不说这句空话，直接出跑完的那种空态；复审补修
 *   S-1 / S-2：截图步自己落图也算会有图、被跳过的步永远不会有图——不许诺也
 *   不劝开）；跑完、
 *   知道用例没开「每步截图」（stepScreenshotsOn 为 false）——「这一步没有截图」
 *   + 劝开的那一句 +「打开配置」（落在用例详情页的配置标签页）；跑完、开了或
 *   不知道开关（true / 不给——号召性的提示不先出再撤）——只有「这一步没有
 *   截图」与「打开用例」（这一步本来就没有图，不劝）；用例已删除（caseMissing，
 *   终审修复波 V-07）两个去处都是死链——不出链接；
 * - 读图件 RunImage 只有一种形态：放大显示（DR31「当前步的截图放大显示，可
 *   点开全屏」）。
 * 标「迁自 N」的用例来自 run-detail.test.tsx 第 N 行。本批的形态有意变了
 * 的一处：视觉步不再默认三图并排——迁过来的用例先点 run-view-side-by-side
 * 再断言三张图。
 * api mock 只留 readScreenshot / setBaseline；sonner toast mock；真实 i18n
 * （zh-CN）据成品文案断言。夹具 group 用 Task 4 的 groupRunSteps 造。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestTrace } from "@tianshu/core/uitest/runner";
import type {
  UitestRunStatus,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  groupRunSteps,
  type StepGroup,
} from "../../src-react/domains/ai/uitest/lib/run-viewer";
import {
  DEFAULT_SHOT_VIEW,
  ScreenshotTab,
  type ScreenshotTabProps,
  type ShotView,
} from "../../src-react/domains/ai/uitest/components/run-viewer/screenshot-tab";
import { RunViewer } from "../../src-react/domains/ai/uitest/components/run-viewer/run-viewer";
import { RunImage } from "../../src-react/domains/ai/uitest/components/run-viewer/run-image";
import "../../src-react/i18n";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { readScreenshot: vi.fn(), setBaseline: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const CASE_ID = 12;
/** 视觉步夹具的 run（runId 3）三张图的相对路径 */
const BASELINE = "uitest/baselines/12/step-1.png";
const ACTUAL = "uitest/runs/3/step-1.png";
const DIFF = "uitest/runs/3/step-1-diff.png";

let nextId = 1;

/** 步骤结果行夹具（Task 4 run-viewer.test 的 row 同形）：缺省通过、无截图 */
function row(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow {
  return {
    id: nextId++,
    runId: 1,
    stepIndex,
    stepKind: "act",
    action: null,
    status: "passed",
    detail: null,
    durationMs: 120,
    screenshotPath: null,
    diffImageRelPath: null,
    startedAt: "2026-11-26T00:00:00.000Z",
    ...overrides,
  };
}

const STEPS = [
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
    args: {},
  },
] satisfies readonly UitestStep[];

const VISUAL_STEPS = [
  { kind: "goto", url: "/login" },
  { kind: "expect", matcher: "screenshot", args: {} },
] satisfies readonly UitestStep[];

/** failed run（runId 1）的失败步：act click 带失败截图，非视觉 */
function failedGroup(): StepGroup {
  const rows = [
    row(0, { stepKind: "goto" }),
    row(1, {
      status: "failed",
      action: "click",
      detail: "元素未找到：登录按钮",
      durationMs: 300,
      screenshotPath: "uitest/runs/1/step-1.png",
    }),
    row(2, { status: "skipped", stepKind: "expect", durationMs: 0 }),
  ];
  return groupRunSteps(rows, STEPS)[1]!;
}

/** 视觉步（runId 3）：failed 带 diff 率文案 / 实际 / 差异图，passed 是捕获 */
function visualGroup(
  status: "failed" | "passed" | "running",
  overrides: Partial<UitestStepRow> = {},
): StepGroup {
  const rows = [
    row(0, { runId: 3, stepKind: "goto" }),
    row(1, {
      runId: 3,
      stepKind: "expect",
      status: status === "running" ? "passed" : status,
      detail: status === "failed" ? "视觉基线不一致：diff 25% > 阈 2%" : null,
      screenshotPath: ACTUAL,
      diffImageRelPath: status === "failed" ? DIFF : null,
      ...overrides,
    }),
  ];
  return groupRunSteps(rows, VISUAL_STEPS)[1]!;
}

/** 带看图状态的挂载壳：看图状态由调用方持有（RunViewer 就是这么用的——
 *  切到别的标签再回来不丢），这里用一个持状态的包装代替 */
type HarnessProps = Omit<ScreenshotTabProps, "view" | "onViewChange">;

function ShotViewHarness(props: HarnessProps) {
  const [view, setView] = useState<ShotView>(DEFAULT_SHOT_VIEW);
  return <ScreenshotTab {...props} view={view} onViewChange={setView} />;
}

/** 挂截图标签；extra 给用例是否打开了「每步截图」——三态：true 开 / false
 *  没开 / 不给 = 不知道（缺省）——与用例是否已删除（caseMissing，V-07） */
function renderTab(
  group: StepGroup,
  runStatus: UitestRunStatus = "failed",
  extra: Pick<ScreenshotTabProps, "stepScreenshotsOn" | "caseMissing"> = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const runId = group.rows[0]!.runId;
  const view = (current: StepGroup, status: UitestRunStatus) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ShotViewHarness
          runId={runId}
          caseId={CASE_ID}
          runStatus={status}
          group={current}
          {...extra}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const utils = render(view(group, runStatus));
  return {
    client,
    unmount: utils.unmount,
    rerenderTab: (next: StepGroup) => utils.rerender(view(next, runStatus)),
  };
}

/** readScreenshot 被叫过的相对路径（按调用序） */
const readPaths = () =>
  vi.mocked(UitestApi.readScreenshot).mock.calls.map(([, relPath]) => relPath);

beforeEach(() => {
  nextId = 1;
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(UitestApi.readScreenshot).mockReset().mockResolvedValue("QUJD");
  vi.mocked(UitestApi.setBaseline).mockReset().mockResolvedValue({ ok: true });
});

afterEach(cleanup);

describe("ScreenshotTab 非视觉步的失败截图（迁自 344 / 356 / 362）", () => {
  it("screenshotPath → readScreenshot → data URL img", async () => {
    renderTab(failedGroup());
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      1,
      "uitest/runs/1/step-1.png",
    );
    const shot = await screen.findByTestId("run-step-shot");
    const img = shot.querySelector("img");
    expect(img?.getAttribute("src")).toBe("data:image/png;base64,QUJD");
    expect(img?.getAttribute("alt")).toBe("失败截图");
    // 非视觉步不走视觉块
    expect(screen.queryByTestId("run-step-visual")).toBeNull();
    expect(screen.queryByTestId("run-view-side-by-side")).toBeNull();
  });

  it("点击图片弹出放大 Dialog", async () => {
    renderTab(failedGroup());
    fireEvent.click(await screen.findByTestId("run-step-shot"));
    expect(await screen.findByText("失败截图")).toBeTruthy();
  });

  it("读取失败：占位文案不空白", async () => {
    vi.mocked(UitestApi.readScreenshot).mockRejectedValue(
      new Error("read failed"),
    );
    renderTab(failedGroup());
    expect(await screen.findByText("截图加载失败")).toBeTruthy();
    expect(screen.queryByTestId("run-step-shot")).toBeNull();
  });
});

describe("ScreenshotTab 视觉步（迁自 600 / 625 / 632 / 641 / 653 / 660 / 668 / 674）", () => {
  it("视觉步三图并排：先开「并排」，基线/实际/diff 三 img + readScreenshot 三路相对路径", async () => {
    renderTab(visualGroup("failed"));
    fireEvent.click(screen.getByTestId("run-view-side-by-side"));
    expect(readPaths()).toHaveLength(3);
    expect(readPaths()).toEqual(
      expect.arrayContaining([BASELINE, ACTUAL, DIFF]),
    );
    for (const key of ["baseline", "actual", "diff"]) {
      const slot = await screen.findByTestId(`run-step-${key}`);
      expect(slot.querySelector("img"), key).not.toBeNull();
    }
  });

  it("diff 率徽标：detail 文案解析 25%", () => {
    renderTab(visualGroup("failed"));
    expect(screen.getByTestId("run-step-diff-badge").textContent).toContain(
      "25%",
    );
    expect(screen.getByTestId("run-step-diff-badge").textContent).toBe(
      "视觉差异 25%",
    );
  });

  it("设为新基线按钮：terminal + 有 actual 可见；点击调 IPC（runId+stepIndex）+ 成功 toast", async () => {
    const { client } = renderTab(visualGroup("failed"));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(screen.getByTestId("run-step-set-baseline"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(UitestApi.setBaseline).toHaveBeenCalledWith(3, 1);
    expect(toast.success).toHaveBeenCalledWith("已设为新基线");
    expect(toast.error).not.toHaveBeenCalled();
    // 基线图已覆盖：失效基线那一张的缓存
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["uitest", "screenshot", 3, BASELINE],
    });
  });

  it("业务拒绝（ok:false）→ toast.error 携主进程 error 文案", async () => {
    vi.mocked(UitestApi.setBaseline).mockResolvedValue({
      ok: false,
      error: "仅视觉断言步（expect matcher:screenshot）可设为基线",
    });
    renderTab(visualGroup("failed"));
    fireEvent.click(screen.getByTestId("run-step-set-baseline"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain("仅视觉断言步");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("gating：run running → 按钮不渲染（须 run terminal）", () => {
    renderTab(visualGroup("running"), "running");
    expect(screen.queryByTestId("run-step-set-baseline")).toBeNull();
    // 视觉块照常（观察信息面）
    expect(screen.getByTestId("run-step-visual")).toBeTruthy();
  });

  it("gating：无 actual（screenshotPath null）→ 按钮不渲染且不读实际图", () => {
    renderTab(
      visualGroup("failed", { screenshotPath: null, diffImageRelPath: null }),
    );
    expect(screen.queryByTestId("run-step-set-baseline")).toBeNull();
    expect(screen.queryByTestId("run-step-actual")).toBeNull();
    // 这一步一张图都没有（没有 diff）：走「这一步没有截图」的空态，什么都不读
    expect(screen.getByTestId("run-view-no-screenshot")).toBeTruthy();
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
  });

  it("非视觉步（act 失败）不渲染视觉块与按钮（快照 matcher 判定）", () => {
    renderTab(failedGroup());
    expect(screen.queryByTestId("run-step-visual")).toBeNull();
    expect(screen.queryByTestId("run-step-set-baseline")).toBeNull();
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      1,
      "uitest/runs/1/step-1.png",
    );
  });

  it("捕获通过步（已捕获基线）：开「并排」后基线+实际两图、无 diff 图与徽标、按钮可用", async () => {
    renderTab(visualGroup("passed"), "passed");
    fireEvent.click(screen.getByTestId("run-view-side-by-side"));
    expect(await screen.findByTestId("run-step-baseline")).toBeTruthy();
    expect(screen.getByTestId("run-step-actual")).toBeTruthy();
    expect(screen.queryByTestId("run-step-diff")).toBeNull();
    expect(screen.queryByTestId("run-step-diff-badge")).toBeNull();
    expect(screen.getByTestId("run-step-set-baseline")).toBeTruthy();
  });
});

describe("ScreenshotTab 视觉步的 AI 复核三态徽标与 reason 条（AI 判定批 2，AJ17）", () => {
  it("已复核的步：徽标出三态文案（agrees），图行下出「AI 复核」前缀的 reason 条", () => {
    renderTab(
      visualGroup("failed", {
        reviewStatus: "agrees",
        reviewText: "两张图左上角的文字都不同，但每次刷新都在变",
      }),
    );
    expect(screen.getByTestId("run-step-review-badge").textContent).toBe(
      "AI 复核：疑似真实回归",
    );
    expect(screen.getByTestId("run-step-review-text").textContent).toBe(
      "AI 复核：两张图左上角的文字都不同，但每次刷新都在变",
    );
  });

  it("三态文案各自上屏（disagrees / undetermined）；reason 非空才出 reason 条", () => {
    const { unmount } = renderTab(
      visualGroup("failed", { reviewStatus: "disagrees" }),
    );
    expect(screen.getByTestId("run-step-review-badge").textContent).toBe(
      "AI 复核：疑似动态内容误报",
    );
    // 这条只有状态没有 reason——不出 reason 条
    expect(screen.queryByTestId("run-step-review-text")).toBeNull();
    unmount();
    renderTab(visualGroup("failed", { reviewStatus: "undetermined" }));
    expect(screen.getByTestId("run-step-review-badge").textContent).toBe(
      "AI 复核：无法判断",
    );
  });

  it("AJ17 运行页安静：未复核（缺字段 / 显式 null）的步不出任何复核元素", () => {
    const { unmount } = renderTab(visualGroup("failed"));
    expect(screen.queryByTestId("run-step-review-badge")).toBeNull();
    expect(screen.queryByTestId("run-step-review-text")).toBeNull();
    unmount();
    renderTab(visualGroup("failed", { reviewStatus: null, reviewText: null }));
    expect(screen.queryByTestId("run-step-review-badge")).toBeNull();
    expect(screen.queryByTestId("run-step-review-text")).toBeNull();
  });

  it("reviewText 空串：徽标照常、不出悬空的「AI 复核：」前缀 reason 条（终审 M1）", () => {
    // 合法 JSON 但 reason 非字符串等路径会落 ""（uitest-ai-model 的
    // parseVisionVerdict）——空串不出 reason 条，防悬空前缀
    renderTab(
      visualGroup("failed", { reviewStatus: "undetermined", reviewText: "" }),
    );
    expect(screen.getByTestId("run-step-review-badge").textContent).toBe(
      "AI 复核：无法判断",
    );
    expect(screen.queryByTestId("run-step-review-text")).toBeNull();
  });
});

describe("ScreenshotTab 单图 / 并排与空态（R-20、R-27）", () => {
  it("视觉步默认显示「实际」一张；切到「基线」「差异」各只加载那一张（R-20）", async () => {
    const { unmount } = renderTab(visualGroup("failed"));
    // 默认：恰读实际图一张
    expect(readPaths()).toEqual([ACTUAL]);
    expect(
      (await screen.findByTestId("run-step-actual")).querySelector("img"),
    ).not.toBeNull();
    expect(screen.queryByTestId("run-step-baseline")).toBeNull();
    expect(screen.queryByTestId("run-step-diff")).toBeNull();
    const pressed = (key: string) =>
      screen.getByTestId(`run-view-mode-${key}`).getAttribute("aria-pressed");
    expect(pressed("actual")).toBe("true");
    expect(pressed("baseline")).toBe("false");
    // 切「基线」：第 2 次调用是基线路径，画面换成基线一张
    fireEvent.click(screen.getByTestId("run-view-mode-baseline"));
    expect(readPaths()).toEqual([ACTUAL, BASELINE]);
    expect(await screen.findByTestId("run-step-baseline")).toBeTruthy();
    expect(screen.queryByTestId("run-step-actual")).toBeNull();
    expect(pressed("baseline")).toBe("true");
    expect(pressed("actual")).toBe("false");
    // 切「差异」：只多读差异图，画面换成差异一张
    fireEvent.click(screen.getByTestId("run-view-mode-diff"));
    expect(readPaths()).toEqual([ACTUAL, BASELINE, DIFF]);
    expect(await screen.findByTestId("run-step-diff")).toBeTruthy();
    expect(screen.queryByTestId("run-step-baseline")).toBeNull();
    expect(pressed("diff")).toBe("true");
    // 没有 diffImageRelPath 的步（捕获通过）不出「差异」
    unmount();
    renderTab(visualGroup("passed"), "passed");
    expect(screen.queryByTestId("run-view-mode-diff")).toBeNull();
    expect(screen.getByTestId("run-view-mode-actual").textContent).toBe("实际");
    expect(screen.getByTestId("run-view-mode-baseline").textContent).toBe(
      "基线",
    );
  });

  it("选中的步换了：单图模式留在原来那个；新的步没有那一图时回落到默认的「实际」", async () => {
    const { rerenderTab } = renderTab(visualGroup("failed"));
    fireEvent.click(screen.getByTestId("run-view-mode-diff"));
    await screen.findByTestId("run-step-diff");
    // 换到没有差异图的视觉步：「差异」出不了，回落到默认的「实际」
    rerenderTab(
      visualGroup("failed", { detail: null, diffImageRelPath: null }),
    );
    expect(await screen.findByTestId("run-step-actual")).toBeTruthy();
    expect(screen.queryByTestId("run-step-diff")).toBeNull();
    expect(screen.queryByTestId("run-view-mode-diff")).toBeNull();
    expect(
      screen.getByTestId("run-view-mode-actual").getAttribute("aria-pressed"),
    ).toBe("true");
    // 选了「基线」再换步：留在基线，不跳回实际
    fireEvent.click(screen.getByTestId("run-view-mode-baseline"));
    await screen.findByTestId("run-step-baseline");
    rerenderTab(
      visualGroup("failed", { detail: null, diffImageRelPath: null }),
    );
    expect(await screen.findByTestId("run-step-baseline")).toBeTruthy();
    expect(screen.queryByTestId("run-step-actual")).toBeNull();
    expect(
      screen.getByTestId("run-view-mode-baseline").getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("没有截图的步（跑完、用例没开「每步截图」）：「这一步没有截图」+ 劝开的那一句 +「打开配置」——落在用例详情页的配置标签页（DR31 / DR73；DR 批3 Task 14）", () => {
    const group = groupRunSteps([row(0, { stepKind: "goto" })], STEPS)[0]!;
    renderTab(group, "failed", { stepScreenshotsOn: false });
    expect(screen.queryByTestId("run-step-shot")).toBeNull();
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).toContain(
      "在用例的配置里打开「每步截图」，以后每一步都会留图。",
    );
    // 去处是配置标签页（打开就能看见开关）
    const link = within(empty).getByRole("link", { name: "打开配置" });
    expect(link.getAttribute("href")).toBe(
      "/module/ai/uitest/case/12?tab=config",
    );
    // 同一个去处只给一个入口：不再并列「打开用例」
    expect(within(empty).queryByRole("link", { name: "打开用例" })).toBeNull();
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
    // 不给 stepScreenshotsOn = 不知道用例的开关：不劝开——空态同批 2（号召性的
    // 提示不先出再撤）
    cleanup();
    renderTab(group);
    const unknown = screen.getByTestId("run-view-no-screenshot");
    expect(unknown.textContent).toContain("这一步没有截图");
    expect(unknown.textContent).not.toContain("每步截图");
    expect(
      within(unknown).queryByRole("link", { name: "打开配置" }),
    ).toBeNull();
    expect(
      within(unknown)
        .getByRole("link", { name: "打开用例" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/12");
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
  });

  it("没有截图的步（跑完、用例开了「每步截图」）：只有「这一步没有截图」与「打开用例」，不出劝开的那一句", () => {
    const group = groupRunSteps([row(0, { stepKind: "goto" })], STEPS)[0]!;
    renderTab(group, "passed", { stepScreenshotsOn: true });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    expect(within(empty).queryByRole("link", { name: "打开配置" })).toBeNull();
    // 链接指向用例页（不带 ?tab=config）
    const link = within(empty).getByRole("link", { name: "打开用例" });
    expect(link.getAttribute("href")).toBe("/module/ai/uitest/case/12");
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
  });

  it("没有截图的步（运行中）：「运行结束后可以查看这一步的截图」——不说成「没有截图」的结论，也不劝开开关（内存行没有图，开关开着也一样）", () => {
    const group = groupRunSteps([row(0, { stepKind: "goto" })], STEPS)[0]!;
    renderTab(group, "running", { stepScreenshotsOn: true });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("运行结束后可以查看这一步的截图");
    expect(empty.textContent).not.toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    expect(within(empty).queryByRole("link", { name: "打开配置" })).toBeNull();
    expect(
      within(empty)
        .getByRole("link", { name: "打开用例" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/12");
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
  });

  it("没有截图的步（运行中、用例没开「每步截图」、通过的步）：不出「运行结束后可以查看」——跑完也不会有图；直接出跑完的那种空态（劝开 +「打开配置」）（终审修复波 V-05）", () => {
    const group = groupRunSteps([row(0, { stepKind: "goto" })], STEPS)[0]!;
    renderTab(group, "running", { stepScreenshotsOn: false });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).not.toContain("运行结束后可以查看这一步的截图");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).toContain(
      "在用例的配置里打开「每步截图」，以后每一步都会留图。",
    );
    expect(
      within(empty)
        .getByRole("link", { name: "打开配置" })
        .getAttribute("href"),
    ).toBe("/module/ai/uitest/case/12?tab=config");
    expect(UitestApi.readScreenshot).not.toHaveBeenCalled();
  });

  it("没有截图的步（运行中、用例没开「每步截图」、失败的步）：跑完整页图兜底会有——照说「运行结束后可以查看」（终审修复波 V-05）", () => {
    const rows = [
      row(0, { stepKind: "goto" }),
      row(1, {
        status: "failed",
        action: "click",
        detail: "元素未找到：登录",
      }),
    ];
    const group = groupRunSteps(rows, STEPS)[1]!;
    renderTab(group, "running", { stepScreenshotsOn: false });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("运行结束后可以查看这一步的截图");
    expect(empty.textContent).not.toContain("这一步没有截图");
    expect(within(empty).queryByRole("link", { name: "打开配置" })).toBeNull();
  });

  it("截图步（kind: screenshot）自己落图、不看开关：运行中开关关着也照说「结束后可看」、不劝开（复审补修 S-1）", () => {
    const group = groupRunSteps(
      [row(0, { stepKind: "screenshot" })],
      [{ kind: "screenshot" }],
    )[0]!;
    renderTab(group, "running", { stepScreenshotsOn: false });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("运行结束后可以查看这一步的截图");
    expect(empty.textContent).not.toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    expect(within(empty).queryByRole("link", { name: "打开配置" })).toBeNull();
  });

  it("被跳过的步永远不会有图（DR74）：运行中不许诺「结束后可看」、也不劝开（开了也不会有图）；跑完的空态同样不劝开、不出「打开配置」（复审补修 S-2）", () => {
    const group = groupRunSteps(
      [row(0, { stepKind: "goto", status: "skipped", durationMs: 0 })],
      STEPS,
    )[0]!;
    // 开关开着：跳过的步也不补图
    renderTab(group, "running", { stepScreenshotsOn: true });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).not.toContain("运行结束后可以查看这一步的截图");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).not.toContain("每步截图");
    cleanup();
    // 跑完、开关关着：平时会劝开——跳过的步不劝（开了也不会有图），去处仍是「打开用例」
    renderTab(group, "failed", { stepScreenshotsOn: false });
    const finished = screen.getByTestId("run-view-no-screenshot");
    expect(finished.textContent).toContain("这一步没有截图");
    expect(finished.textContent).not.toContain("每步截图");
    expect(
      within(finished).queryByRole("link", { name: "打开配置" }),
    ).toBeNull();
    expect(
      within(finished).getByRole("link", { name: "打开用例" }),
    ).toBeTruthy();
    cleanup();
    // 视觉步被跳过同理（isVisualStepRow 命中也不算会有图）
    const visualSkipped = groupRunSteps(
      [
        row(0, { runId: 3, stepKind: "goto" }),
        row(1, {
          runId: 3,
          stepKind: "expect",
          status: "skipped",
          durationMs: 0,
        }),
      ],
      VISUAL_STEPS,
    )[1]!;
    expect(visualSkipped.rows[0]!.status).toBe("skipped");
    renderTab(visualSkipped, "running", { stepScreenshotsOn: true });
    expect(
      screen.getByTestId("run-view-no-screenshot").textContent,
    ).not.toContain("运行结束后可以查看这一步的截图");
  });

  it("没有截图的步（跑完、用例已删除 caseMissing）：两个去处都是死链——不出链接（终审修复波 V-07）", () => {
    const group = groupRunSteps([row(0, { stepKind: "goto" })], STEPS)[0]!;
    renderTab(group, "failed", { stepScreenshotsOn: false, caseMissing: true });
    const empty = screen.getByTestId("run-view-no-screenshot");
    expect(empty.textContent).toContain("这一步没有截图");
    expect(empty.textContent).toContain("每步截图");
    expect(within(empty).queryByRole("link")).toBeNull();
  });

  it("并排开关：打开后有几张图摆几张（基线 + 实际 = 2 张），关掉回到单图", async () => {
    renderTab(visualGroup("passed"), "passed");
    expect(readPaths()).toEqual([ACTUAL]);
    const toggle = screen.getByTestId("run-view-side-by-side");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(readPaths()).toHaveLength(2);
    expect(readPaths()).toEqual(expect.arrayContaining([ACTUAL, BASELINE]));
    expect(
      (await screen.findByTestId("run-step-baseline")).querySelector("img"),
    ).not.toBeNull();
    expect(
      screen.getByTestId("run-step-actual").querySelector("img"),
    ).not.toBeNull();
    // 并排时每张图带自己的标签（alt / 放大标题沿用三期文案）
    expect(
      screen
        .getByTestId("run-step-baseline")
        .querySelector("img")
        ?.getAttribute("alt"),
    ).toBe("基线");
    expect(
      screen
        .getByTestId("run-step-actual")
        .querySelector("img")
        ?.getAttribute("alt"),
    ).toBe("实际");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("run-step-baseline")).toBeNull();
    expect(
      screen.getByTestId("run-step-actual").querySelector("img"),
    ).not.toBeNull();
  });
});

describe("查看器里的截图点击放大（DR31）", () => {
  it("非视觉步的截图点击弹出放大对话框（图等比缩放在 90% 视口的框里）", async () => {
    renderTab(failedGroup());
    const shot = await screen.findByTestId("run-step-shot");
    expect(shot.tagName).toBe("BUTTON");
    fireEvent.click(shot);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("失败截图");
    expect(dialog.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,QUJD",
    );
  });

  it("视觉步并排时三张图都在；点哪张都能放大", async () => {
    renderTab(visualGroup("failed"));
    await screen.findByTestId("run-step-actual");
    fireEvent.click(screen.getByTestId("run-view-side-by-side"));
    await screen.findByTestId("run-step-diff");
    expect(screen.getAllByRole("img")).toHaveLength(3);
    for (const key of ["baseline", "actual", "diff"]) {
      expect(
        screen.getByTestId(`run-step-${key}`).querySelector("img"),
        key,
      ).not.toBeNull();
    }
    fireEvent.click(screen.getByTestId("run-step-diff"));
    expect((await screen.findByRole("dialog")).textContent).toContain("差异");
  });
});

describe("RunImage", () => {
  function renderImage() {
    return render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <RunImage
          runId={1}
          relPath="uitest/runs/1/step-1.png"
          label="失败截图"
          testId="run-step-shot"
        />
      </QueryClientProvider>,
    );
  }

  it("读图：readScreenshot → data URL img；点击弹出放大对话框", async () => {
    renderImage();
    const shot = await screen.findByTestId("run-step-shot");
    expect(UitestApi.readScreenshot).toHaveBeenCalledWith(
      1,
      "uitest/runs/1/step-1.png",
    );
    expect(shot.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,QUJD",
    );
    fireEvent.click(shot);
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "失败截图",
    );
  });

  it("读取失败：占位文案照常、没有图", async () => {
    vi.mocked(UitestApi.readScreenshot).mockRejectedValue(
      new Error("read failed"),
    );
    renderImage();
    expect(await screen.findByText("截图加载失败")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("看图状态跨标签保持（由 RunViewer 持有，评审修复轮 1）", () => {
  it("切到「网络」再回「截图」：并排开关与看图模式都保持", async () => {
    const rows = [
      row(0, { runId: 3, stepKind: "goto" }),
      row(1, {
        runId: 3,
        stepKind: "expect",
        status: "failed",
        detail: "视觉基线不一致：diff 25% > 阈 2%",
        screenshotPath: ACTUAL,
        diffImageRelPath: DIFF,
      }),
    ];
    const group = groupRunSteps(rows, VISUAL_STEPS)[1]!;
    // 有 trace 才出得了「网络」标签（里面配不上步不要紧——这里只看截图标签）
    const trace: UitestTrace = {
      version: 1,
      runId: 3,
      caseId: CASE_ID,
      finishedAt: 9,
      steps: [],
      network: [],
      networkBuffered: 0,
    };
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <RunViewer
            runId={3}
            caseId={CASE_ID}
            steps={rows}
            group={group}
            trace={trace}
            traceState="ready"
            runStatus="failed"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const pressed = (testId: string) =>
      screen.getByTestId(testId).getAttribute("aria-pressed");
    await screen.findByTestId("run-step-actual");
    fireEvent.click(screen.getByTestId("run-view-side-by-side"));
    fireEvent.click(screen.getByTestId("run-view-mode-baseline"));
    expect(pressed("run-view-side-by-side")).toBe("true");
    expect(pressed("run-view-mode-baseline")).toBe("true");
    // 去网络看一眼（截图标签被卸下）
    fireEvent.click(screen.getByTestId("run-view-tab-network"));
    expect(screen.queryByTestId("run-step-visual")).toBeNull();
    // 回来：并排还开着、仍看基线——两张图都在
    fireEvent.click(screen.getByTestId("run-view-tab-screenshot"));
    expect(await screen.findByTestId("run-step-baseline")).toBeTruthy();
    expect(pressed("run-view-side-by-side")).toBe("true");
    expect(pressed("run-view-mode-baseline")).toBe("true");
    expect(screen.getByTestId("run-step-actual")).toBeTruthy();
  });
});
