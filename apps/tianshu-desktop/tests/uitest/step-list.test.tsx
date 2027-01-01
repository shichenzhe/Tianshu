// @vitest-environment jsdom
/**
 * 用例详情页的步骤清单 StepList（DR 批3 Task 10；规格 DR42，裁定 B3-14）：
 * 按快照步骤排列（不从批 2 的 StepListPane 抽行渲染——那边按结果行分组）。
 * - 没有步骤：显示调用方给的 emptyText，没有行；
 * - 不叠加（groups=null）：每步一行——类型图标不在断言里（装饰）、序号从 1 起、
 *   类型徽标、一句话描述；句子里不带目标的步另出一列定位器；没有状态点、耗时与
 *   data-status；行里没有 button（onSelect=null 时不可点）；
 * - 叠加：每行行尾有状态点与耗时、带 data-status；onSelect 给了时整行是一个
 *   button，点第 N 行回调 N-1；失败或异常的步整行淡红底（bg-destructive/5）；
 *   这次运行没落结果行的步没有状态点、行尾只留耗时的「-」，且不可点；
 * - 块的子行：叠加时块下面出缩进的子行（汇总行除外），序号 N.1 / N.2，内容是
 *   类型徽标 + 动作 + 结果原文，不可点（里面没有 button）；不叠加时不出。
 * 夹具 groups 用 lib/run-viewer 的 groupRunSteps 造；真实 i18n（zh-CN）据成品
 * 文案断言；仓库未装 jest-dom，断言直读 DOM。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestStepRow } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  groupRunSteps,
  type StepGroup,
} from "../../src-react/domains/ai/uitest/lib/run-viewer";
import { StepList } from "../../src-react/domains/ai/uitest/components/step-list";
import "../../src-react/i18n";
import { makeStepRow } from "./run-test-utils";

let nextId = 1;

/** 步骤结果行夹具：缺省通过、无截图 */
function stepRow(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow {
  return makeStepRow(stepIndex, {
    id: nextId++,
    runId: 5,
    startedAt: "2026-12-21T03:04:05.000Z",
    ...overrides,
  });
}

const SNAPSHOT = [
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

/** 三步都通过的结果行 */
const PASSED_ROWS: UitestStepRow[] = [
  stepRow(0, { stepKind: "goto", durationMs: 80 }),
  stepRow(1, { action: "click", durationMs: 300 }),
  stepRow(2, { stepKind: "expect", durationMs: 45 }),
];

/** 第二步失败的结果行 */
const FAILED_ROWS: UitestStepRow[] = [
  stepRow(0, { stepKind: "goto" }),
  stepRow(1, {
    action: "click",
    status: "failed",
    detail: "元素未找到：登录按钮",
    durationMs: 300,
  }),
  stepRow(2, { stepKind: "expect", status: "skipped", durationMs: 0 }),
];

/** 第 2 步是循环块：块内两步、跑一轮——结果行是两条子行加末尾的汇总行 */
const LOOP_SNAPSHOT = [
  { kind: "goto", url: "/list" },
  {
    kind: "loop",
    count: 1,
    steps: [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: ".del" }],
      },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: ".ok" }],
      },
    ],
  },
  { kind: "screenshot" },
] satisfies readonly UitestStep[];

const LOOP_ROWS: UitestStepRow[] = [
  stepRow(0, { stepKind: "goto" }),
  stepRow(1, { action: "click", durationMs: 100 }),
  stepRow(1, { action: "click", durationMs: 80 }),
  stepRow(1, { stepKind: "loop", durationMs: 230 }),
  stepRow(2, { stepKind: "screenshot" }),
];

const NOOP = () => {};

function renderList(
  steps: readonly UitestStep[],
  overrides: {
    groups?: readonly StepGroup[] | null;
    onSelect?: ((index: number) => void) | null;
  } = {},
) {
  return render(
    <StepList
      steps={steps}
      groups={overrides.groups ?? null}
      onSelect={overrides.onSelect ?? null}
      emptyText="还没有步骤"
    />,
  );
}

const rowButton = (row: HTMLElement): HTMLElement =>
  within(row).getByRole("button");

afterEach(cleanup);

describe("StepList（DR 批3 Task 10，DR42）", () => {
  it("没有步骤：显示 emptyText，没有 step-row", () => {
    renderList([]);
    expect(screen.getByText("还没有步骤")).toBeTruthy();
    expect(screen.queryAllByTestId("step-row")).toHaveLength(0);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("三步、不叠加：三个 step-row；序号 1 / 2 / 3；没有状态点与耗时；行里没有 button", () => {
    renderList(SNAPSHOT);
    const rows = screen.getAllByTestId("step-row");
    expect(rows).toHaveLength(3);
    expect(
      rows.map((row) => within(row).getByTestId("step-number").textContent),
    ).toEqual(["1", "2", "3"]);
    // 清单是带名字的普通列表
    expect(screen.getByRole("list", { name: "用例步骤" })).toBeTruthy();
    // 不叠加：没有状态点、耗时、data-status，也没有子行
    expect(screen.queryAllByTestId("step-dot")).toHaveLength(0);
    expect(screen.queryAllByTestId("step-duration")).toHaveLength(0);
    expect(screen.queryAllByTestId("step-sub-row")).toHaveLength(0);
    for (const row of rows) {
      expect(row.hasAttribute("data-status")).toBe(false);
      // 行不可点：行里没有 button
      expect(within(row).queryByRole("button")).toBeNull();
    }
    // 类型徽标与一句话描述
    expect(
      rows.map((row) => within(row).getByTestId("step-kind").textContent),
    ).toEqual(["打开", "操作", "断言"]);
    expect(
      rows.map((row) => within(row).getByTestId("step-desc").textContent),
    ).toEqual(["打开 /login", "点击「登录」", "可见"]);
    // 定位器列只给句子里不带目标的步（断言）；动作的句子已写目标、不再加
    expect(within(rows[0]).queryByTestId("step-locator")).toBeNull();
    expect(within(rows[1]).queryByTestId("step-locator")).toBeNull();
    expect(within(rows[2]).getByTestId("step-locator").textContent).toBe(
      "欢迎",
    );
  });

  it("叠加通过的结果：每行尾部有状态点与耗时；onSelect 给了时行是 button", () => {
    renderList(SNAPSHOT, {
      groups: groupRunSteps(PASSED_ROWS, SNAPSHOT),
      onSelect: NOOP,
    });
    const rows = screen.getAllByTestId("step-row");
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual([
      "passed",
      "passed",
      "passed",
    ]);
    const buttons = rows.map(rowButton);
    // 整行是一个占满宽度、左对齐的按钮（键盘可达）
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
      expect(button.className).toContain("w-full");
      expect(button.className).toContain("text-left");
    }
    // 状态点在按钮里、行尾；读屏有一份状态文字，不只靠颜色
    for (const row of rows) {
      expect(within(row).getByTestId("step-dot").className).toContain(
        "bg-emerald-500",
      );
    }
    expect(
      rows.map((row) => within(row).getByTestId("step-sr-status").textContent),
    ).toEqual(["通过", "通过", "通过"]);
    expect(
      rows.map((row) => within(row).getByTestId("step-duration").textContent),
    ).toEqual(["80ms", "300ms", "45ms"]);
  });

  it("点行：点第 2 行 → onSelect(1)", () => {
    const onSelect = vi.fn();
    renderList(SNAPSHOT, {
      groups: groupRunSteps(PASSED_ROWS, SNAPSHOT),
      onSelect,
    });
    const rows = screen.getAllByTestId("step-row");
    fireEvent.click(rowButton(rows[1]));
    expect(onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.click(rowButton(rows[2]));
    expect(onSelect).toHaveBeenLastCalledWith(2);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("失败的步：data-status=failed，整行淡红底；异常同理", () => {
    renderList(SNAPSHOT, {
      groups: groupRunSteps(FAILED_ROWS, SNAPSHOT),
      onSelect: NOOP,
    });
    const rows = screen.getAllByTestId("step-row");
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual([
      "passed",
      "failed",
      "skipped",
    ]);
    expect(rows[1].className).toContain("bg-destructive/5");
    expect(rows[0].className).not.toContain("bg-destructive/5");
    expect(rows[2].className).not.toContain("bg-destructive/5");
    expect(within(rows[1]).getByTestId("step-dot").className).toContain(
      "bg-destructive",
    );
    expect(within(rows[1]).getByTestId("step-sr-status").textContent).toBe(
      "失败",
    );
    cleanup();
    renderList(SNAPSHOT, {
      groups: groupRunSteps(
        [
          FAILED_ROWS[0],
          { ...FAILED_ROWS[1], status: "error" },
          FAILED_ROWS[2],
        ],
        SNAPSHOT,
      ),
      onSelect: NOOP,
    });
    const errorRow = screen.getAllByTestId("step-row")[1];
    expect(errorRow.getAttribute("data-status")).toBe("error");
    expect(errorRow.className).toContain("bg-destructive/5");
    expect(within(errorRow).getByTestId("step-sr-status").textContent).toBe(
      "异常",
    );
  });

  it("叠加时这次运行没落结果行的步：没有 data-status 与状态点，行尾只留耗时的「-」（列不跳动）；不可点——没有 ?step=N 可去", () => {
    renderList(SNAPSHOT, {
      groups: groupRunSteps(PASSED_ROWS.slice(0, 2), SNAPSHOT),
      onSelect: NOOP,
    });
    const rows = screen.getAllByTestId("step-row");
    expect(rows).toHaveLength(3);
    expect(rows[2].hasAttribute("data-status")).toBe(false);
    expect(within(rows[2]).queryByTestId("step-dot")).toBeNull();
    expect(within(rows[2]).getByTestId("step-duration").textContent).toBe("-");
    // 有结果行的步照常可点，没结果行的那一步行里没有 button
    expect(within(rows[1]).getByRole("button")).toBeTruthy();
    expect(within(rows[2]).queryByRole("button")).toBeNull();
  });

  it("块的子行：父行后跟两个 step-sub-row（汇总行不算），序号 2.1 / 2.2，子行里没有 button", () => {
    renderList(LOOP_SNAPSHOT, {
      groups: groupRunSteps(LOOP_ROWS, LOOP_SNAPSHOT),
      onSelect: NOOP,
    });
    const rows = screen.getAllByTestId("step-row");
    expect(rows).toHaveLength(3);
    // 只有循环块那一行有子行，两条（末尾的汇总行不算）
    expect(screen.getAllByTestId("step-sub-row")).toHaveLength(2);
    const children = within(rows[1]).getAllByTestId("step-sub-row");
    expect(within(rows[0]).queryAllByTestId("step-sub-row")).toHaveLength(0);
    expect(within(rows[2]).queryAllByTestId("step-sub-row")).toHaveLength(0);
    expect(
      children.map(
        (child) => within(child).getByTestId("step-sub-number").textContent,
      ),
    ).toEqual(["2.1", "2.2"]);
    // 子行不可点：父行是按钮，子行里没有
    expect(rowButton(rows[1])).toBeTruthy();
    for (const child of children) {
      expect(within(child).queryByRole("button")).toBeNull();
    }
    // 内容照批 2 的子行：类型徽标 + 动作（没有一句话描述）
    expect(
      children.map(
        (child) => within(child).getByTestId("step-sub-kind").textContent,
      ),
    ).toEqual(["操作", "操作"]);
    expect(
      children.map(
        (child) => within(child).getByTestId("step-sub-action").textContent,
      ),
    ).toEqual(["click", "click"]);
    expect(screen.getAllByTestId("step-desc")).toHaveLength(3);
    // 父行的耗时取汇总行的 230ms
    expect(within(rows[1]).getByTestId("step-duration").textContent).toBe(
      "230ms",
    );
  });

  it("不叠加时块下面不出子行", () => {
    renderList(LOOP_SNAPSHOT);
    expect(screen.getAllByTestId("step-row")).toHaveLength(3);
    expect(screen.queryAllByTestId("step-sub-row")).toHaveLength(0);
  });

  // AI 判定批 4（AJ28，spec 2026-12-31-uitest-llm-judgment）：ai 断言行出
  // 「AI 断言」徽标（data-testid=step-ai）——capture 取当前这步（用例当前
  // 的步骤），行取叠加组里的末行（详情页的清单按快照步骤排——快照信源是
  // 主信源；行 detail 前缀是叠加运行结果带来的兜底信源）
  it("AJ28：ai 断言行出「AI 断言」徽标——当前步骤快照与叠加 detail 前缀两形态；非 ai 步不出", () => {
    const aiSteps: readonly UitestStep[] = [
      { kind: "goto", url: "/login" },
      {
        kind: "expect",
        matcher: "ai",
        args: { prompt: "页面显示登录成功" },
      },
    ];
    // 不叠加：当前步骤是 ai 断言 → 徽标（capture 信源）
    renderList(aiSteps);
    expect(
      within(screen.getAllByTestId("step-row")[1]!).queryByTestId("step-ai"),
    ).toBeTruthy();
    expect(
      within(screen.getAllByTestId("step-row")[0]!).queryByTestId("step-ai"),
    ).toBeNull();
    expect(
      within(screen.getAllByTestId("step-row")[1]!).getByTestId("step-ai")
        .textContent,
    ).toBe("AI 断言");
    cleanup();
    // 叠加：这一步有结果行（detail 带 [AI 断言] 前缀）→ 徽标照出
    //（双信源同构——快照与行 detail 都指名）
    const aiRows: UitestStepRow[] = [
      stepRow(0, { stepKind: "goto" }),
      stepRow(1, {
        stepKind: "expect",
        detail: "[AI 断言] 页面符合预期",
        durationMs: 45,
      }),
    ];
    renderList(aiSteps, {
      groups: groupRunSteps(aiRows, aiSteps),
      onSelect: () => {},
    });
    expect(
      within(screen.getAllByTestId("step-row")[1]!).queryByTestId("step-ai"),
    ).toBeTruthy();
    // 非 ai 断言行（别的 expect / 块）不出徽标
    cleanup();
    const plainRows: UitestStepRow[] = [
      stepRow(0, { stepKind: "goto" }),
      stepRow(1, { stepKind: "expect", detail: "文本不包含「退出」" }),
    ];
    renderList(SNAPSHOT, { groups: groupRunSteps(plainRows, SNAPSHOT) });
    expect(screen.queryAllByTestId("step-ai")).toHaveLength(0);
  });
});
