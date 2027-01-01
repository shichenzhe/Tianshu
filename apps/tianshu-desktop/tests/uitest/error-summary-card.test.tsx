// @vitest-environment jsdom
/**
 * 运行结果页的错误摘要卡 ErrorSummaryCard（DR 批2 Task 6；规格 DR32）：
 * - 失败 / 异常的运行才出（通过、运行中不出）；
 * - 标题「第 N 步 · 类别」（类别取运行行的 failureCategory，没有归类显示
 *   「未知原因」）、原因是第一步失败的 detail；没有失败步（运行级错误）时
 *   标题是「运行异常」、原因是 run.error；run.error 另在「错误信息」下的
 *   pre 里原样显示；
 * - 三个按钮：「让 AI 修复」（仅 failed 且用例在——回调 onHeal）、「在编辑器
 *   里看这一步」（链到 /module/ai/uitest/case/:id?edit=1&step=N，仅有失败步
 *   且用例在）、「复制错误信息」（标题 / 原因 / 运行级错误各一行拼进剪贴板，
 *   同一句只留第一次出现的；成功后文案换成「已复制」）；
 * - 原因的退路：失败步的 detail 为 null 时用 run.error，两者皆空不出原因行；
 *   run.error 是空串时不出「错误信息」区。
 * - AI 判定批 3（AJ20/AJ21，2027-01-01）：第四个按钮「AI 解释」——不在途时
 *   回调 onDiagnose、在途换「生成中…」并带 aria-disabled（入口守卫在
 *   use-diagnose，照批量条先例不用原生 disabled）；结论区 diagnosis 非空才
 *   渲染（页面透传 run.diagnosisText），标题行可收放、缺省展开。
 * MemoryRouter 供链接；useCopyText 用 vi.mock 换成记调用的桩（tests/ai
 * code-block 先例）；真实 i18n（zh-CN）据成品文案断言。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  UitestRunRow,
  UitestStepRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  ErrorSummaryCard,
  type ErrorSummaryCardProps,
} from "../../src-react/domains/ai/uitest/components/run-viewer/error-summary-card";
import "../../src-react/i18n";
import { makeRunRow, makeStepRow } from "./run-test-utils";

const FAILED_DETAIL = "元素未找到：登录按钮";
const RUN_ERROR = "页面在步骤之间失去了响应";
const NOOP = () => {};

/** useCopyText 的桩：copied 由用例拨、copyText 记调用 */
const copyState = vi.hoisted(() => ({
  copied: false,
  copyText: vi.fn<(text: string) => Promise<void>>(),
}));

vi.mock("../../src-react/domains/ai/chat/hooks/use-copy-text", () => ({
  useCopyText: () => ({
    copied: copyState.copied,
    copyText: copyState.copyText,
  }),
}));

function runRow(overrides: Partial<UitestRunRow> = {}): UitestRunRow {
  return makeRunRow({
    status: "failed",
    passedSteps: 2,
    failedSteps: 1,
    totalSteps: 5,
    durationMs: 1200,
    startedAt: "2026-12-20T03:04:05.000Z",
    finishedAt: "2026-12-20T03:04:06.200Z",
    failureCategory: "selector",
    ...overrides,
  });
}

function stepRow(overrides: Partial<UitestStepRow> = {}): UitestStepRow {
  return makeStepRow(2, {
    id: 31,
    action: "click",
    status: "failed",
    detail: FAILED_DETAIL,
    durationMs: 300,
    screenshotPath: "uitest/runs/1/step-2.png",
    startedAt: "2026-12-20T03:04:05.500Z",
    ...overrides,
  });
}

/** 第 3 步（顶层序号 2）失败——lib/run-viewer firstFailedStep 的形状 */
const FIRST_FAILED = { index: 2, row: stepRow() };

function renderCard(overrides: Partial<ErrorSummaryCardProps> = {}) {
  const props: ErrorSummaryCardProps = {
    run: runRow(),
    firstFailed: FIRST_FAILED,
    caseId: 12,
    onHeal: NOOP,
    // 批3（AJ20/AJ21）：AI 解释按钮与结论区的缺省——失败路径安静
    diagnosis: null,
    onDiagnose: NOOP,
    diagnosing: false,
    ...overrides,
  };
  return render(
    <MemoryRouter>
      <ErrorSummaryCard {...props} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  copyState.copyText.mockReset();
  copyState.copied = false;
});

afterEach(cleanup);

describe("ErrorSummaryCard（DR 批2 Task 6，DR32）", () => {
  it("失败的运行：标题「第 3 步 · 断言失败」（类别取 failureCategory）、原因是第一步失败的 detail", () => {
    renderCard({ run: runRow({ failureCategory: "assertion" }) });
    expect(screen.getByTestId("run-error-card")).toBeTruthy();
    expect(screen.getByTestId("run-error-title").textContent).toBe(
      "第 3 步 · 断言失败",
    );
    expect(screen.getByTestId("run-error-reason").textContent).toBe(
      FAILED_DETAIL,
    );
    // failed 运行没有运行级错误：不出「错误信息」区
    expect(screen.queryByTestId("run-error-raw")).toBeNull();
    expect(screen.queryByText("错误信息")).toBeNull();
  });

  it("「让 AI 修复」回调 onHeal；「在编辑器里看这一步」链到 /module/ai/uitest/case/12?edit=1&step=2；「复制错误信息」把标题、原因、运行级错误拼进 clipboard", () => {
    const onHeal = vi.fn();
    renderCard({
      run: runRow({ error: RUN_ERROR }),
      caseId: 12,
      onHeal,
    });
    const heal = screen.getByTestId("run-heal");
    expect(heal.textContent).toContain("让 AI 修复");
    fireEvent.click(heal);
    expect(onHeal).toHaveBeenCalledTimes(1);

    const editor = screen.getByTestId("run-open-in-editor");
    expect(editor.tagName).toBe("A");
    expect(editor.textContent).toBe("在编辑器里看这一步");
    // 标题数到 3（从 1 起），链接的 step 是顶层序号（从 0 起）
    expect(editor.getAttribute("href")).toBe(
      "/module/ai/uitest/case/12?edit=1&step=2",
    );

    const copy = screen.getByTestId("run-copy-error");
    expect(copy.textContent).toBe("复制错误信息");
    fireEvent.click(copy);
    expect(copyState.copyText).toHaveBeenCalledTimes(1);
    expect(copyState.copyText).toHaveBeenCalledWith(
      ["第 3 步 · 选择器未命中", FAILED_DETAIL, RUN_ERROR].join("\n"),
    );
  });

  it("运行级错误原样显示（run.error 进 pre）；没有失败步时标题是「运行异常」、原因是 run.error", () => {
    renderCard({
      run: runRow({
        status: "error",
        failureCategory: "navigation",
        error: RUN_ERROR,
      }),
      firstFailed: null,
    });
    expect(screen.getByTestId("run-error-title").textContent).toBe("运行异常");
    expect(screen.getByTestId("run-error-reason").textContent).toBe(RUN_ERROR);
    const raw = screen.getByTestId("run-error-raw");
    expect(raw.tagName).toBe("PRE");
    expect(raw.textContent).toBe(RUN_ERROR);
    expect(screen.getByText("错误信息").tagName).toBe("P");
    // 没有失败步就没有「这一步」可看
    expect(screen.queryByTestId("run-open-in-editor")).toBeNull();
  });

  it("异常（error）的运行：不出「让 AI 修复」；未知类别显示「未知原因」", () => {
    renderCard({
      run: runRow({ status: "error", failureCategory: null, error: RUN_ERROR }),
      firstFailed: FIRST_FAILED,
    });
    expect(screen.queryByTestId("run-heal")).toBeNull();
    expect(screen.getByTestId("run-error-title").textContent).toBe(
      "第 3 步 · 未知原因",
    );
    expect(screen.getByTestId("run-error-reason").textContent).toBe(
      FAILED_DETAIL,
    );
    // 运行级错误在下面原样显示
    expect(screen.getByTestId("run-error-raw").textContent).toBe(RUN_ERROR);
  });

  it("用例查不到（caseId 为 null）：不出「在编辑器里看这一步」与「让 AI 修复」", () => {
    renderCard({ caseId: null });
    expect(screen.queryByTestId("run-open-in-editor")).toBeNull();
    expect(screen.queryByTestId("run-heal")).toBeNull();
    // 其余照常：标题、原因、复制
    expect(screen.getByTestId("run-error-title").textContent).toBe(
      "第 3 步 · 选择器未命中",
    );
    expect(screen.getByTestId("run-copy-error").textContent).toBe(
      "复制错误信息",
    );
  });

  it("通过 / 运行中的运行不出卡片；复制成功后按钮文案换成「已复制」", () => {
    const { unmount } = renderCard({ run: runRow({ status: "passed" }) });
    expect(screen.queryByTestId("run-error-card")).toBeNull();
    unmount();
    renderCard({ run: runRow({ status: "running" }) });
    expect(screen.queryByTestId("run-error-card")).toBeNull();
    cleanup();

    copyState.copied = true;
    renderCard();
    expect(screen.getByTestId("run-copy-error").textContent).toBe("已复制");
  });

  it("原因与运行级错误是同一句时（错误步的 detail 就是运行级错误）：复制出去只出现一次", () => {
    renderCard({
      run: runRow({ status: "error", error: FAILED_DETAIL }),
      firstFailed: FIRST_FAILED,
    });
    // 卡片上两处照常显示：原因一行、下面的 pre
    expect(screen.getByTestId("run-error-reason").textContent).toBe(
      FAILED_DETAIL,
    );
    expect(screen.getByTestId("run-error-raw").textContent).toBe(FAILED_DETAIL);
    fireEvent.click(screen.getByTestId("run-copy-error"));
    expect(copyState.copyText).toHaveBeenCalledWith(
      ["第 3 步 · 选择器未命中", FAILED_DETAIL].join("\n"),
    );
  });

  it("run.error 是空串：不出「错误信息」区（没有带标题的空 pre）", () => {
    renderCard({ run: runRow({ error: "" }) });
    expect(screen.queryByTestId("run-error-raw")).toBeNull();
    expect(screen.queryByText("错误信息")).toBeNull();
    expect(screen.getByTestId("run-error-title").textContent).toBe(
      "第 3 步 · 选择器未命中",
    );
  });

  it("原因的退路：失败步的 detail 为 null 时用 run.error；两者皆空不出原因行", () => {
    renderCard({
      firstFailed: { index: 2, row: stepRow({ detail: null }) },
      run: runRow({ error: RUN_ERROR }),
    });
    expect(screen.getByTestId("run-error-reason").textContent).toBe(RUN_ERROR);
    cleanup();
    renderCard({
      firstFailed: { index: 2, row: stepRow({ detail: null }) },
      run: runRow({ error: null }),
    });
    expect(screen.queryByTestId("run-error-reason")).toBeNull();
    // 卡片其余部分照常
    expect(screen.getByTestId("run-error-title").textContent).toBe(
      "第 3 步 · 选择器未命中",
    );
    expect(screen.getByTestId("run-copy-error").textContent).toBe(
      "复制错误信息",
    );
  });

  it("批3（AJ20）：diagnosis 非空 → 结论区渲染「AI 诊断」标题与诊断文本；点标题收起、再点展开", () => {
    const diagnosis =
      "1. 登录按钮未出现在页面。2. 可能是路由守卫拦截了跳转。3. 建议检查跳转参数。";
    renderCard({ diagnosis });
    const block = screen.getByTestId("diagnosis-block");
    expect(block.textContent).toContain("AI 诊断");
    expect(block.textContent).toContain(diagnosis);
    const header = within(block).getByRole("button");
    // 缺省展开：复合可访问名（「收起 AI 诊断」——按钮可见文本只有
    // 「AI 诊断」，单听「收起」不知道收的是什么）+ aria-expanded 展开态
    expect(header.getAttribute("aria-label")).toBe("收起 AI 诊断");
    expect(header.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header);
    expect(block.textContent).not.toContain(diagnosis);
    expect(header.getAttribute("aria-label")).toBe("展开 AI 诊断");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    // 再点回来：文本重新在场
    fireEvent.click(header);
    expect(block.textContent).toContain(diagnosis);
  });

  it("批3（AJ21）：diagnosis 空或 null → 不渲染结论区（失败路径安静）", () => {
    renderCard();
    expect(screen.queryByTestId("diagnosis-block")).toBeNull();
    expect(screen.queryByText("AI 诊断")).toBeNull();
    cleanup();
    // 空串同 null：不出只有标题的空结论区
    renderCard({ diagnosis: "" });
    expect(screen.queryByTestId("diagnosis-block")).toBeNull();
    expect(screen.queryByText("AI 诊断")).toBeNull();
    // 卡片其余部分照常
    expect(screen.getByTestId("run-error-title").textContent).toBe(
      "第 3 步 · 选择器未命中",
    );
  });

  it("批3：diagnosing=true → 按钮换「生成中…」并带 aria-disabled；不在途时是「AI 解释」、点击回调 onDiagnose", () => {
    const onDiagnose = vi.fn();
    const { unmount } = renderCard({ onDiagnose });
    const button = screen.getByTestId("diagnose-button");
    expect(button.textContent).toContain("AI 解释");
    expect(button.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(button);
    expect(onDiagnose).toHaveBeenCalledTimes(1);
    unmount();

    renderCard({ onDiagnose, diagnosing: true });
    const busy = screen.getByTestId("diagnose-button");
    expect(busy.textContent).toContain("生成中…");
    expect(busy.textContent).not.toContain("AI 解释");
    expect(busy.getAttribute("aria-disabled")).toBe("true");
  });
});
