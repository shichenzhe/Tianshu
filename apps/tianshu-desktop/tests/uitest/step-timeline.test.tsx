// @vitest-environment jsdom
/**
 * StepTimeline 六 kind 渲染回归（uitest T11）：
 * - goto 显示 url；act 显示 action + 定位摘要（`role:button "提交"` 风格，
 *   多 hint 链与 label/text 两种 by 各验一条）；
 * - expect 显示 matcher 与「非」取反标记；extract 显示 name + schemaHint；
 * - wait 显示条件要点（url 分支）；screenshot 显示 note；
 * - 非法 steps JSON → 错误态文案（不静默空白）；
 * - results 叠加（运行详情态）：行尾步骤状态（通过/失败）与 detail 文本。
 * 真实 i18n（zh-CN fallback，browser-panel-tab.test 先例）据文案断言。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../src-react/i18n";
import StepTimeline from "../../src-react/domains/ai/uitest/components/StepTimeline";
import type { UitestStepRow } from "../../src-react/domains/ai/uitest/api/uitest.api";

const STEPS_JSON = JSON.stringify([
  { kind: "goto", url: "https://example.com/login" },
  {
    kind: "act",
    action: "click",
    locators: [{ by: "role", role: "button", name: "提交" }],
  },
  {
    kind: "act",
    action: "fill",
    locators: [{ by: "label", label: "用户名" }],
    value: "admin",
  },
  {
    kind: "expect",
    matcher: "visible",
    locators: [{ by: "text", text: "成功" }],
    args: {},
    not: true,
  },
  { kind: "extract", name: "pageTitle", schemaHint: "string" },
  { kind: "wait", for: "url", url: "/done" },
  { kind: "screenshot", note: "提交后留档" },
]);

function stepResult(
  p: Partial<UitestStepRow> & Pick<UitestStepRow, "stepIndex" | "status">,
): UitestStepRow {
  return {
    id: p.stepIndex + 1,
    runId: 1,
    stepKind: "act",
    action: null,
    detail: null,
    durationMs: 10,
    screenshotPath: null,
    diffImageRelPath: null,
    startedAt: "2026-11-26T00:00:00.000Z",
    ...p,
  };
}

const RESULTS: UitestStepRow[] = [
  stepResult({ stepIndex: 0, status: "passed" }),
  stepResult({ stepIndex: 1, status: "failed", detail: "元素未找到" }),
];

afterEach(cleanup);

describe("StepTimeline 六 kind 摘要渲染", () => {
  it("goto 显示 url", () => {
    render(<StepTimeline stepsJson={STEPS_JSON} />);
    expect(screen.getAllByTestId("step-row")[0].textContent).toContain(
      "https://example.com/login",
    );
  });

  it("act 显示 action + 定位摘要（role/label 两种 by）", () => {
    render(<StepTimeline stepsJson={STEPS_JSON} />);
    const rows = screen.getAllByTestId("step-row");
    expect(rows[1].textContent).toContain("click");
    expect(rows[1].textContent).toContain('role:button "提交"');
    expect(rows[2].textContent).toContain("fill");
    expect(rows[2].textContent).toContain('label:"用户名"');
  });

  it("expect 显示 matcher 与「非」取反标记", () => {
    render(<StepTimeline stepsJson={STEPS_JSON} />);
    const row = screen.getAllByTestId("step-row")[3];
    expect(row.textContent).toContain("visible");
    expect(row.textContent).toContain("非");
  });

  it("extract/wait/screenshot 各自要点（name+schemaHint / 条件 / note）", () => {
    render(<StepTimeline stepsJson={STEPS_JSON} />);
    const rows = screen.getAllByTestId("step-row");
    expect(rows[4].textContent).toContain("pageTitle");
    expect(rows[4].textContent).toContain("string");
    expect(rows[5].textContent).toContain("/done");
    expect(rows[6].textContent).toContain("提交后留档");
  });
});

describe("StepTimeline 边界与运行结果叠加", () => {
  it("非法 steps JSON：错误态文案，不静默空白", () => {
    render(<StepTimeline stepsJson="{bad json" />);
    expect(screen.getByTestId("step-timeline-error").textContent).toContain(
      "步骤解析失败",
    );
    expect(screen.queryAllByTestId("step-row")).toHaveLength(0);
  });

  it("results 传入：行尾状态（通过/失败）与 detail 文本", () => {
    render(<StepTimeline stepsJson={STEPS_JSON} results={RESULTS} />);
    const rows = screen.getAllByTestId("step-row");
    expect(rows[0].textContent).toContain("通过");
    expect(rows[1].textContent).toContain("失败");
    expect(rows[1].textContent).toContain("元素未找到");
    // 无对应结果的行不显示状态尾巴
    expect(rows[3].textContent).not.toContain("通过");
  });

  it("error 步骤行：异常文案 + CircleX 图标 + detail 红（wire 枚举补 error，原缺 key 映射 undefined 不渲染）", () => {
    render(
      <StepTimeline
        stepsJson={STEPS_JSON}
        results={[
          stepResult({ stepIndex: 0, status: "passed" }),
          stepResult({ stepIndex: 1, status: "error", detail: "浏览器崩溃" }),
        ]}
      />,
    );
    const rows = screen.getAllByTestId("step-row");
    expect(rows[1].textContent).toContain("异常");
    // detail 随 error 显红（同 failed 口径）
    expect(rows[1].querySelector(".text-destructive")?.textContent).toContain(
      "浏览器崩溃",
    );
  });
});
