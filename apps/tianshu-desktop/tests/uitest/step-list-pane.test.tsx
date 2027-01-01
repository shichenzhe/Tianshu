// @vitest-environment jsdom
/**
 * 运行结果页左栏的步骤清单 StepListPane（DR 批2 Task 6；规格 DR30，裁定
 * R-11、R-12）：
 * - 头部：四态计数、进度条（role=progressbar + aria-valuenow + aria-label）、
 *   三个筛选按钮（aria-pressed 与点击回调）；
 * - 父行（占满宽度、左对齐的按钮，选中的带 aria-current="true"）：色点 /
 *   序号 / 类型徽标 / 一句话描述 / 耗时 / 状态文字；失败或异常时下面一行红字
 *   原因；断言的目标在灰色后缀里（「可见 · 查询」），动作的句子已带目标、
 *   不再加；
 * - 块：子行缩进、序号 N.1 / N.2，不生成一句话描述（R-12：类型徽标 + 动作 +
 *   结果原文）；每条子行都有一份读屏可读的状态（跳过的子行是看得见的灰色
 *   「已跳过」，其余是 sr-only），不只靠色点；块类型（loop / branch）的子行
 *   把 detail（「共 2 轮」「命中 then 分支」）当正文显示——那是这一轮的结论，
 *   不是只有徽标的空行；通过的块父行取汇总行的状态与耗时；没有汇总行的
 *   失败块父行红、原因取第一条失败子行（Review Focus 1 的渲染一半）——默认
 *   选谁由调用方给，这里只照 props 画 aria-current；
 * - 类型徽标：已知 kind 一律走文案，结果行带了未知 kind 才显示原值，空串
 *   不画空壳；
 * - 点父行或子行都回调父步的序号；快照解析不出时类型徽标退回结果行的
 *   stepKind、描述为空；清单为空按筛选给一行说明。
 * - 运行中（DR 批3 Task 14；DR30 订正）：步骤结果行陆续到位（主进程每出一
 *   条广播 uitest:stepFinished，全局失效刷新运行键）——已出结果的步出现在清
 *   单里，进度条照出、画的是已出结果的占比，一条都没有时空态说「运行中——
 *   步骤结果会陆续出现」。
 * 标「迁自 N」的用例来自 run-detail.test.tsx 第 N 行。真实 i18n（zh-CN）据
 * 成品文案断言；清单里没有链接，不需要路由。夹具 groups 用 Task 4 的
 * groupRunSteps 造。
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
  stepCounts,
  stepProgress,
  type StepGroup,
} from "../../src-react/domains/ai/uitest/lib/run-viewer";
import {
  StepListPane,
  type StepListPaneProps,
} from "../../src-react/domains/ai/uitest/components/run-viewer/step-list-pane";
import "../../src-react/i18n";
import { makeStepRow } from "./run-test-utils";

const FAILED_DETAIL = "元素未找到：登录按钮";

const NOOP = () => {};

let nextId = 1;

/** 步骤结果行夹具：缺省通过、无截图 */
function stepRow(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow {
  return makeStepRow(stepIndex, { id: nextId++, runId: 5, ...overrides });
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

/** 三态结果行：通过 / 失败（带原因）/ 跳过 */
const ROWS: UitestStepRow[] = [
  stepRow(0, { stepKind: "goto" }),
  stepRow(1, {
    action: "click",
    status: "failed",
    detail: FAILED_DETAIL,
    durationMs: 300,
  }),
  stepRow(2, { stepKind: "expect", status: "skipped", durationMs: 0 }),
];
const GROUPS = groupRunSteps(ROWS, SNAPSHOT);

const LOOP_SNAPSHOT = [
  {
    kind: "loop",
    count: 2,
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
] satisfies readonly UitestStep[];

/** 通过的循环块：两条子行 + 末尾的汇总行（块类型、通过、耗时 230） */
const PASSED_LOOP_ROWS: UitestStepRow[] = [
  stepRow(0, { action: "click", durationMs: 100 }),
  stepRow(0, { action: "click", durationMs: 80 }),
  stepRow(0, { stepKind: "loop", durationMs: 230 }),
];

const BRANCH_SNAPSHOT = [
  {
    kind: "branch",
    condition: { left: "${level}", op: "eq", right: "vip" },
    then: [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: ".vip" }],
      },
    ],
    else: [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: ".normal" }],
      },
    ],
  },
] satisfies readonly UitestStep[];

/** 失败的分支块：第一条子行失败、第二条跳过——没有汇总行 */
const FAILED_BRANCH_ROWS: UitestStepRow[] = [
  stepRow(0, {
    action: "click",
    status: "failed",
    detail: "元素未找到：.vip",
    durationMs: 100,
  }),
  stepRow(0, { action: "click", status: "skipped", durationMs: 0 }),
];

/** 两层嵌套（schema 深度上限 2 的合法形态）：外层循环跑 2 轮，每轮里一个
 *  内层循环（2 轮、每轮一步）加一个分支（then 里一步） */
const NESTED_SNAPSHOT = [
  {
    kind: "loop",
    count: 2,
    steps: [
      {
        kind: "loop",
        count: 2,
        steps: [
          {
            kind: "act",
            action: "click",
            locators: [{ by: "css", selector: ".row" }],
          },
        ],
      },
      {
        kind: "branch",
        condition: { left: "${vip}", op: "eq", right: "1" },
        then: [
          {
            kind: "act",
            action: "check",
            locators: [{ by: "css", selector: ".badge" }],
          },
        ],
      },
    ],
  },
] satisfies readonly UitestStep[];

/** 两层嵌套平铺落表的结果行（EN3：子步与父步同 stepIndex）：每跑完一轮
 *  外层，落内层的两步、内层循环的汇总行、分支的一步、分支的汇总行；最后是
 *  外层自己的汇总行。汇总行的 detail 照 core runner 的原文 */
function nestedRows(): UitestStepRow[] {
  const round = (): UitestStepRow[] => [
    stepRow(0, { action: "click" }),
    stepRow(0, { action: "click" }),
    stepRow(0, { stepKind: "loop", detail: "共 2 轮", durationMs: 240 }),
    stepRow(0, { action: "check", durationMs: 30 }),
    stepRow(0, {
      stepKind: "branch",
      detail: "命中 then 分支",
      durationMs: 50,
    }),
  ];
  return [
    ...round(),
    ...round(),
    stepRow(0, { stepKind: "loop", detail: "共 2 轮", durationMs: 900 }),
  ];
}

function paneProps(
  groups: StepGroup[],
  overrides: Partial<StepListPaneProps> = {},
): StepListPaneProps {
  return {
    groups,
    counts: { passed: 0, failed: 0, error: 0, skipped: 0 },
    progress: 0,
    running: false,
    filter: "all",
    onFilterChange: NOOP,
    selected: null,
    onSelect: NOOP,
    ...overrides,
  };
}

const renderPane = (
  groups: StepGroup[],
  overrides?: Partial<StepListPaneProps>,
) => render(<StepListPane {...paneProps(groups, overrides)} />);

/** 父行的本体（li 的第一个孩子——那个按钮）：色点 / 徽标 / 描述 / 原因 /
 *  耗时都在它里面；块步的子行列表排在它后面 */
const parentButtonOf = (row: HTMLElement): HTMLElement =>
  row.firstElementChild as HTMLElement;

const dotClassOf = (scope: HTMLElement): string | null | undefined =>
  scope.querySelector('[data-testid="run-step-dot"]')?.className;

const kindOf = (scope: HTMLElement): string | null =>
  within(scope).queryByTestId("run-step-kind")?.textContent ?? null;

/** 子行里只给读屏的状态文字（sr-only）的成品文案，按子行次序 */
const srStatuses = (): Array<string | null> =>
  screen
    .getAllByTestId("run-step-child")
    .map(
      (child) =>
        within(child).queryByTestId("run-step-child-sr-status")?.textContent ??
        null,
    );

afterEach(cleanup);

describe("StepListPane（DR 批2 Task 6，DR30）", () => {
  it("三态步骤行：色点 / kind 徽标 / detail / durationMs（迁自 293）", () => {
    renderPane(GROUPS);
    const rows = screen.getAllByTestId("run-step-row");
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.getAttribute("data-step-index"))).toEqual([
      "0",
      "1",
      "2",
    ]);
    // 清单本体是带名字的普通列表（不是 listbox）；普通步只有父行，自己那一行
    // 不再画成子行
    expect(
      screen.getByRole("list", { name: "步骤" }).querySelectorAll("li").length,
    ).toBe(3);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByTestId("run-step-child")).toBeNull();
    // 父行的本体是占满宽度、左对齐的按钮
    const first = parentButtonOf(rows[0]);
    expect(first.tagName).toBe("BUTTON");
    expect(first.getAttribute("type")).toBe("button");
    expect(first.className).toContain("w-full");
    expect(first.className).toContain("text-left");
    // passed 绿点
    expect(
      rows[0].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("emerald");
    // failed 红点 + 一句话描述 / 原因 / 耗时
    expect(
      rows[1].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("destructive");
    expect(rows[1].textContent).toContain("点击「登录」");
    expect(rows[1].textContent).toContain("元素未找到：登录按钮");
    expect(rows[1].textContent).toContain("300ms");
    expect(rows[1].textContent).toContain("失败");
    // skipped 灰点
    expect(
      rows[2].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("muted");
    expect(rows[2].textContent).toContain("跳过");
    // 各槽位：类型徽标走 kind 文案、描述是一句话、原因一行、耗时
    expect(
      within(parentButtonOf(rows[0])).getByTestId("run-step-desc").textContent,
    ).toBe("打开 /login");
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-desc").textContent,
    ).toBe("点击「登录」");
    expect(kindOf(parentButtonOf(rows[1]))).toBe("操作");
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-reason")
        .textContent,
    ).toBe("元素未找到：登录按钮");
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-reason").className,
    ).toContain("text-destructive");
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-duration")
        .textContent,
    ).toBe("300ms");
    expect(kindOf(parentButtonOf(rows[2]))).toBe("断言");
  });

  it("error 步骤行：destructive 色点 + 异常文案 + detail 红（迁自 316）", () => {
    renderPane(
      groupRunSteps(
        [
          stepRow(0, { stepKind: "goto" }),
          stepRow(1, {
            action: "click",
            status: "error",
            detail: "浏览器崩溃",
            durationMs: 50,
          }),
        ],
        SNAPSHOT,
      ),
    );
    const rows = screen.getAllByTestId("run-step-row");
    expect(rows).toHaveLength(2);
    // error 与 failed 同红系（RunStatusBadge 先例），文案区分「异常」
    expect(
      rows[1].querySelector('[data-testid="run-step-dot"]')?.className,
    ).toContain("destructive");
    expect(rows[1].textContent).toContain("异常");
    // detail 随 error 显红（同 failed 口径）
    expect(rows[1].querySelector(".text-destructive")?.textContent).toContain(
      "浏览器崩溃",
    );
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-reason")
        .textContent,
    ).toBe("浏览器崩溃");
  });

  it("通过的循环块：父行绿、下面缩进的子行带 N.1 / N.2 序号、父行耗时取汇总行、没有原因", () => {
    renderPane(groupRunSteps(PASSED_LOOP_ROWS, LOOP_SNAPSHOT));
    const parents = screen.getAllByTestId("run-step-row");
    expect(parents).toHaveLength(1);
    // 子行在同一个 li 里，两条（汇总行不算子行）
    const children = within(parents[0]).getAllByTestId("run-step-child");
    expect(children).toHaveLength(2);
    expect(
      children.map((child) => child.getAttribute("data-child-index")),
    ).toEqual(["1", "2"]);
    expect(children[0].textContent).toContain("1.1");
    expect(children[1].textContent).toContain("1.2");
    expect(
      children.every((child) => !child.textContent?.includes("loop")),
    ).toBe(true);
    // 缩进落在子行的按钮上
    expect(within(children[0]).getByRole("button").className).toContain("pl-6");
    // 通过的子行没有看得见的状态文字；状态另有一份只给读屏的（不只靠颜色）
    expect(screen.queryByTestId("run-step-child-status")).toBeNull();
    expect(srStatuses()).toEqual(["通过", "通过"]);
    expect(
      screen
        .getAllByTestId("run-step-child-sr-status")
        .every((node) => node.className.includes("sr-only")),
    ).toBe(true);
    // 父行：绿点、循环的一句话、耗时取汇总行的 230ms（不是子行之和 180）、
    // 没有原因
    const option = parentButtonOf(parents[0]);
    expect(dotClassOf(option)).toContain("emerald");
    expect(kindOf(option)).toBe("循环");
    expect(within(option).getByTestId("run-step-desc").textContent).toBe(
      "循环 2 次",
    );
    expect(within(option).getByTestId("run-step-duration").textContent).toBe(
      "230ms",
    );
    expect(within(option).getByTestId("run-step-status").textContent).toBe(
      "通过",
    );
    expect(screen.queryByTestId("run-step-reason")).toBeNull();
  });

  it("两层嵌套（合法深度）：内层汇总行把结论「共 2 轮」当正文显示，不是只有徽标的空行；分支汇总行同理", () => {
    renderPane(groupRunSteps(nestedRows(), NESTED_SNAPSHOT));
    const children = screen.getAllByTestId("run-step-child");
    // 十条子行：外层自己的汇总行不算
    expect(children).toHaveLength(10);
    // 第 1.3 行是内层循环的汇总行：没有动作，结论与序号、徽标同在正文一行
    const conclusion = within(children[2]).getByTestId(
      "run-step-child-conclusion",
    );
    expect(conclusion.textContent).toBe("共 2 轮");
    expect(conclusion.className).toContain("text-foreground");
    expect(conclusion.className).not.toContain("text-destructive");
    expect(
      within(children[2]).getByTestId("run-step-child-kind").textContent,
    ).toBe("循环");
    expect(
      within(children[2]).queryByTestId("run-step-child-detail"),
    ).toBeNull();
    // 第 1.5 行是分支的汇总行
    expect(
      within(children[4]).getByTestId("run-step-child-conclusion").textContent,
    ).toBe("命中 then 分支");
    expect(
      within(children[4]).getByTestId("run-step-child-kind").textContent,
    ).toBe("分支");
    // 每跑完一轮外层各留一条内层汇总行；外层自己的那条是父行的（耗时 900ms）
    expect(
      children.filter((child) => child.textContent?.includes("共 2 轮")),
    ).toHaveLength(2);
    expect(screen.getByTestId("run-step-duration").textContent).toBe("900ms");
    // 普通子行照旧：没有结论，结果原文另起一行（这里没有）
    expect(
      within(children[0]).queryByTestId("run-step-child-conclusion"),
    ).toBeNull();
  });

  it("块类型的子行失败时（如 loop over 求值失败）：结论照当正文、显红", () => {
    const DETAIL = "loop over「rows」不是已定义的字符串数组";
    renderPane(
      groupRunSteps(
        [
          stepRow(0, { action: "click" }),
          stepRow(0, { stepKind: "loop", status: "failed", detail: DETAIL }),
        ],
        NESTED_SNAPSHOT,
      ),
    );
    // 没有汇总行：父行红、原因取这条失败子行
    expect(screen.getByTestId("run-step-reason").textContent).toBe(DETAIL);
    expect(screen.getByTestId("run-step-status").textContent).toBe("失败");
    const conclusion = within(
      screen.getAllByTestId("run-step-child")[1],
    ).getByTestId("run-step-child-conclusion");
    expect(conclusion.textContent).toBe(DETAIL);
    expect(conclusion.className).toContain("text-destructive");
  });

  it("失败的分支块：没有汇总行——父行红、原因取第一条失败子行；默认选中由调用方给（Review Focus 1）", () => {
    const groups = groupRunSteps(FAILED_BRANCH_ROWS, BRANCH_SNAPSHOT);
    const { rerender } = renderPane(groups, { selected: 0 });
    expect(screen.getAllByTestId("run-step-row")).toHaveLength(1);
    // 没有汇总行：两条结果行都是子行
    expect(screen.getAllByTestId("run-step-child")).toHaveLength(2);
    const option = parentButtonOf(screen.getByTestId("run-step-row"));
    expect(dotClassOf(option)).toContain("destructive");
    expect(screen.getByTestId("run-step-reason").textContent).toBe(
      "元素未找到：.vip",
    );
    expect(screen.getByTestId("run-step-status").textContent).toBe("失败");
    // 耗时是叶子行之和（没有汇总行可取）
    expect(screen.getByTestId("run-step-duration").textContent).toBe("100ms");
    expect(screen.getByTestId("run-step-desc").textContent).toBe(
      "分支：${level} eq vip",
    );
    // 选谁由调用方定：清单只照 props 画——选中的父行带 aria-current="true"
    expect(option.getAttribute("aria-current")).toBe("true");
    rerender(<StepListPane {...paneProps(groups, { selected: 7 })} />);
    // 未选中的不带这个属性（也没有 listbox 的 aria-selected）
    const unselected = parentButtonOf(screen.getByTestId("run-step-row"));
    expect(unselected.hasAttribute("aria-current")).toBe(false);
    expect(unselected.getAttribute("aria-selected")).toBeNull();
  });

  it("头部：四态计数、进度条 aria-valuenow、三个筛选按钮的 aria-pressed 与点击回调", () => {
    const onFilterChange = vi.fn();
    const { rerender } = renderPane(GROUPS, {
      counts: { passed: 4, failed: 1, error: 0, skipped: 1 },
      progress: 100,
      filter: "problems",
      onFilterChange,
    });
    expect(
      Array.from(screen.getByTestId("run-steps-counts").children).map(
        (segment) => segment.textContent,
      ),
    ).toEqual(["通过 4", "失败 1", "异常 0", "已跳过 1"]);
    const bar = screen.getByTestId("run-steps-progress");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("100");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    // 进度条有可访问的名字
    expect(bar.getAttribute("aria-label")).toBe("执行进度");
    const filters = ["all", "problems", "skipped"].map((key) =>
      screen.getByTestId(`run-steps-filter-${key}`),
    );
    expect(filters.map((button) => button.textContent)).toEqual([
      "全部",
      "失败和异常",
      "跳过",
    ]);
    expect(
      filters.map((button) => button.getAttribute("aria-pressed")),
    ).toEqual(["false", "true", "false"]);
    fireEvent.click(filters[0]);
    fireEvent.click(filters[2]);
    expect(onFilterChange.mock.calls).toEqual([["all"], ["skipped"]]);
    // 进度由调用方给：换成 40 就画 40
    rerender(<StepListPane {...paneProps(GROUPS, { progress: 40 })} />);
    const next = screen.getByTestId("run-steps-progress");
    expect(next.getAttribute("aria-valuenow")).toBe("40");
    expect((next.firstElementChild as HTMLElement).style.width).toBe("40%");
  });

  it("清单为空：筛选「全部」时说这次运行没有步骤结果，筛选后为空说没有符合筛选的步骤", () => {
    const { rerender } = renderPane([], { filter: "all", progress: 0 });
    expect(screen.queryByRole("list", { name: "步骤" })).toBeNull();
    expect(screen.queryByTestId("run-step-row")).toBeNull();
    expect(screen.getByTestId("run-steps-empty").textContent).toBe(
      "这次运行没有步骤结果",
    );
    // 头部照常
    expect(screen.getByTestId("run-steps-progress").getAttribute("role")).toBe(
      "progressbar",
    );
    for (const filter of ["problems", "skipped"] as const) {
      rerender(<StepListPane {...paneProps([], { filter })} />);
      expect(screen.getByTestId("run-steps-empty").textContent).toBe(
        "没有符合筛选的步骤",
      );
    }
  });

  it("运行中的空态：清单为空时说「运行中——步骤结果会陆续出现」（结果行陆续到位，此刻一条都没有），不说「没有步骤结果」；筛选不是「全部」时仍是筛选筛空了的那句", () => {
    // 跟到一个刚开始的运行：第一条结果还没出，清单必然是空的
    const { rerender } = renderPane([], { running: true, progress: 0 });
    expect(screen.getByTestId("run-steps-empty").textContent).toBe(
      "运行中——步骤结果会陆续出现",
    );
    expect(screen.getByTestId("run-steps-empty").textContent).not.toContain(
      "没有步骤结果",
    );
    // 筛选不是「全部」：仍是「筛选筛空了」的那句
    for (const filter of ["problems", "skipped"] as const) {
      rerender(<StepListPane {...paneProps([], { running: true, filter })} />);
      expect(screen.getByTestId("run-steps-empty").textContent).toBe(
        "没有符合筛选的步骤",
      );
    }
    // 结束后（仍是空的——如运行级错误、没有步骤结果行）：回到「没有步骤结果」
    rerender(<StepListPane {...paneProps([], { running: false })} />);
    expect(screen.getByTestId("run-steps-empty").textContent).toBe(
      "这次运行没有步骤结果",
    );
  });

  it("运行中已有结果（DR 批3 Task 14）：已出结果的步出现在清单里，进度条画的是已出结果的占比", () => {
    // 四步的用例跑完两步（页面按 stepProgress(groups, totalSteps) 算进度）
    const partial = groupRunSteps(ROWS.slice(0, 2), SNAPSHOT);
    expect(partial).toHaveLength(2);
    renderPane(partial, {
      running: true,
      progress: stepProgress(partial, 4),
      counts: stepCounts(partial),
    });
    expect(screen.getAllByTestId("run-step-row")).toHaveLength(2);
    expect(screen.queryByTestId("run-steps-empty")).toBeNull();
    const bar = screen.getByTestId("run-steps-progress");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("50%");
  });

  it("运行中进度条照出（数据没到时是 0，不再以 running 藏起来）；结束后出；四态计数两种状态下都在", () => {
    const { rerender } = renderPane([], { running: true });
    const bar = screen.getByTestId("run-steps-progress");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    const countTexts = () =>
      Array.from(screen.getByTestId("run-steps-counts").children).map(
        (segment) => segment.textContent,
      );
    expect(countTexts()).toEqual(["通过 0", "失败 0", "异常 0", "已跳过 0"]);
    rerender(
      <StepListPane
        {...paneProps(GROUPS, {
          running: false,
          progress: 100,
          counts: { passed: 1, failed: 1, error: 0, skipped: 1 },
        })}
      />,
    );
    const next = screen.getByTestId("run-steps-progress");
    expect(next.getAttribute("role")).toBe("progressbar");
    expect(next.getAttribute("aria-valuenow")).toBe("100");
    expect(countTexts()).toEqual(["通过 1", "失败 1", "异常 0", "已跳过 1"]);
  });

  it("点击父行或子行都回调父步的序号", () => {
    const onSelect = vi.fn();
    const groups = groupRunSteps(
      [...FAILED_BRANCH_ROWS, stepRow(1, { stepKind: "goto" })],
      [...BRANCH_SNAPSHOT, { kind: "goto", url: "/home" }],
    );
    renderPane(groups, { onSelect });
    const [branchRow, gotoRow] = screen.getAllByTestId("run-step-row");
    fireEvent.click(parentButtonOf(branchRow));
    expect(onSelect).toHaveBeenLastCalledWith(0);
    fireEvent.click(
      within(screen.getAllByTestId("run-step-child")[1]).getByRole("button"),
    );
    expect(onSelect).toHaveBeenLastCalledWith(0);
    fireEvent.click(parentButtonOf(gotoRow));
    expect(onSelect).toHaveBeenLastCalledWith(1);
    expect(onSelect).toHaveBeenCalledTimes(3);
  });

  it("子行不生成一句话描述（R-12）：显示类型徽标 + 动作 + 结果原文，不出现快照里父步的描述", () => {
    renderPane(groupRunSteps(FAILED_BRANCH_ROWS, BRANCH_SNAPSHOT));
    const children = screen.getAllByTestId("run-step-child");
    // 描述只有父行那一句（快照里分支的一句话）；子行不跟着写
    expect(screen.getAllByTestId("run-step-desc")).toHaveLength(1);
    expect(screen.getByTestId("run-step-desc").textContent).toBe(
      "分支：${level} eq vip",
    );
    expect(
      children.every((child) => !child.textContent?.includes("分支")),
    ).toBe(true);
    // 第一条子行：类型徽标（结果行的 stepKind，已知 kind 走文案）+ 动作 +
    // 结果原文（失败红字）
    expect(
      within(children[0]).getByTestId("run-step-child-kind").textContent,
    ).toBe("操作");
    expect(
      within(children[0]).getByTestId("run-step-child-action").textContent,
    ).toBe("click");
    const detail = within(children[0]).getByTestId("run-step-child-detail");
    expect(detail.textContent).toBe("元素未找到：.vip");
    expect(detail.className).toContain("text-destructive");
    // 失败的子行：没有看得见的状态文字（红字结果原文已经是），读屏有一份
    expect(
      within(children[0]).queryByTestId("run-step-child-status"),
    ).toBeNull();
    expect(
      within(children[0]).getByTestId("run-step-child-sr-status").textContent,
    ).toBe("失败");
    // 第二条子行跳过：灰点、看得见的灰色「已跳过」（不再叠一份读屏的）、
    // 没有结果原文
    expect(dotClassOf(children[1])).toContain("muted");
    expect(
      within(children[1]).queryByTestId("run-step-child-detail"),
    ).toBeNull();
    const skipped = within(children[1]).getByTestId("run-step-child-status");
    expect(skipped.textContent).toBe("已跳过");
    expect(skipped.className).toContain("text-muted-foreground");
    expect(
      within(children[1]).queryByTestId("run-step-child-sr-status"),
    ).toBeNull();
  });

  it("子行的 stepKind 是空串：徽标没有文案就不画空壳", () => {
    renderPane(
      groupRunSteps(
        [
          stepRow(0, { action: "click" }),
          stepRow(0, { stepKind: "" }),
          stepRow(0, { stepKind: "loop" }),
        ],
        LOOP_SNAPSHOT,
      ),
    );
    const children = screen.getAllByTestId("run-step-child");
    expect(children).toHaveLength(2);
    expect(within(children[1]).queryByTestId("run-step-child-kind")).toBeNull();
    // 行的其余部分照常
    expect(children[1].textContent).toContain("1.2");
    expect(
      within(children[0]).getByTestId("run-step-child-kind").textContent,
    ).toBe("操作");
  });

  it("快照解析不出：类型徽标退回结果行的 stepKind，描述为空", () => {
    renderPane(groupRunSteps(ROWS, []));
    const rows = screen.getAllByTestId("run-step-row");
    expect(rows).toHaveLength(3);
    // 退回的是结果行的 stepKind——已知 kind 照样走文案，与有快照时同一句
    expect(rows.map((row) => kindOf(parentButtonOf(row)))).toEqual([
      "打开",
      "操作",
      "断言",
    ]);
    expect(screen.queryByTestId("run-step-desc")).toBeNull();
    expect(screen.queryByTestId("run-step-locator")).toBeNull();
    // 结果行上有的照常：原因、耗时、状态
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-reason")
        .textContent,
    ).toBe("元素未找到：登录按钮");
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-duration")
        .textContent,
    ).toBe("300ms");
    expect(
      within(parentButtonOf(rows[1])).getByTestId("run-step-status")
        .textContent,
    ).toBe("失败");
    // 结果行的 stepKind 是空串：徽标没有文案就不画空壳
    cleanup();
    renderPane(groupRunSteps([stepRow(0, { stepKind: "" })], []));
    expect(screen.getAllByTestId("run-step-row")).toHaveLength(1);
    expect(screen.queryByTestId("run-step-kind")).toBeNull();
  });

  it("类型徽标的文案：已知 kind 走文案（子行与快照解析不出的父行同一份），结果行带了未知 kind 才显示原值", () => {
    // 子行对不上快照，只能靠结果行的 stepKind：已知 kind 照样翻译
    renderPane(groupRunSteps(FAILED_BRANCH_ROWS, BRANCH_SNAPSHOT));
    expect(
      screen
        .getAllByTestId("run-step-child")
        .map(
          (child) =>
            within(child).getByTestId("run-step-child-kind").textContent,
        ),
    ).toEqual(["操作", "操作"]);
    cleanup();
    // 未知 kind（结果行带了 schema 里没有的值）：子行与父行都显示原值；
    // 同一份结果里已知的那个（循环汇总行）照常翻译
    renderPane(
      groupRunSteps(
        [
          stepRow(0, { stepKind: "legacy", action: "click" }),
          stepRow(0, { stepKind: "loop" }),
          stepRow(1, { stepKind: "mystery" }),
        ],
        [],
      ),
    );
    const [loopRow, mysteryRow] = screen.getAllByTestId("run-step-row");
    expect(
      within(screen.getByTestId("run-step-child")).getByTestId(
        "run-step-child-kind",
      ).textContent,
    ).toBe("legacy");
    expect(kindOf(parentButtonOf(loopRow))).toBe("循环");
    expect(kindOf(parentButtonOf(mysteryRow))).toBe("mystery");
  });

  it("断言的目标放在描述后的灰色后缀里；动作的句子已带目标、不再加后缀", () => {
    // 显式注解（不用 satisfies）：五个成员形状各异，字面量联合会被 TS 归一
    // 出带 undefined 的可选键，传不进 groupRunSteps
    const snapshot: readonly UitestStep[] = [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "role", role: "button", name: "登录" }],
      },
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "role", role: "button", name: "查询" }],
        args: {},
      },
      { kind: "expect", matcher: "url", args: { contains: "/home" } },
      {
        kind: "act",
        action: "press",
        locators: [{ by: "role", role: "textbox", name: "搜索框" }],
        value: "Enter",
      },
      {
        kind: "extract",
        name: "title",
        schemaHint: "string",
        locators: [{ by: "css", selector: "h1" }],
      },
    ];
    renderPane(
      groupRunSteps(
        snapshot.map((step, index) =>
          stepRow(index, { stepKind: step.kind, durationMs: 0 }),
        ),
        snapshot,
      ),
    );
    const options = screen.getAllByTestId("run-step-row").map(parentButtonOf);
    // 动作（click）：句子已写目标
    expect(within(options[0]).getByTestId("run-step-desc").textContent).toBe(
      "点击「登录」",
    );
    expect(within(options[0]).queryByTestId("run-step-locator")).toBeNull();
    // 断言：句子里不带目标，目标在灰色后缀里
    expect(within(options[1]).getByTestId("run-step-desc").textContent).toBe(
      "可见",
    );
    const suffix = within(options[1]).getByTestId("run-step-locator");
    expect(suffix.textContent).toBe(" · 查询");
    expect(suffix.className).toContain("text-muted-foreground");
    // 没有定位链的断言（url）没有后缀
    expect(within(options[2]).queryByTestId("run-step-locator")).toBeNull();
    // press / 抽取的句子也不写目标，同样补后缀
    expect(within(options[3]).getByTestId("run-step-locator").textContent).toBe(
      " · 搜索框",
    );
    expect(within(options[4]).getByTestId("run-step-locator").textContent).toBe(
      " · h1",
    );
  });

  // AI 判定批 4（AJ28，spec 2026-12-31-uitest-llm-judgment）：ai 断言行在
  // 类型徽标后并列出「AI 断言」徽标（data-testid=run-step-ai）——判据单份
  // 在 lib/run-viewer 的 isAiAssertStep（双信源：快照 matcher=ai 首选 +
  // detail 的 [AI 断言] 前缀兜底，isVisualStepRow 同构）
  it("AJ28：ai 断言行出「AI 断言」徽标——快照 matcher 与 detail 前缀兜底两形态；非 ai 步不出", () => {
    const aiSnapshot: readonly UitestStep[] = [
      { kind: "goto", url: "/login" },
      {
        kind: "expect",
        matcher: "ai",
        args: { prompt: "页面显示登录成功" },
      },
    ];
    // 快照信源：快照说这步是 ai 断言 → 父行出徽标（detail 也可以没有前缀）
    const aiGroups = groupRunSteps(
      [
        stepRow(0, { stepKind: "goto" }),
        stepRow(1, { stepKind: "expect", detail: null, durationMs: 45 }),
      ],
      aiSnapshot,
    );
    renderPane(aiGroups);
    expect(
      within(screen.getAllByTestId("run-step-row")[1]!).queryByTestId(
        "run-step-ai",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getAllByTestId("run-step-row")[1]!).getByTestId(
        "run-step-ai",
      ).textContent,
    ).toBe("AI 断言");
    expect(
      within(screen.getAllByTestId("run-step-row")[0]!).queryByTestId(
        "run-step-ai",
      ),
    ).toBeNull();
    cleanup();
    // detail 兜底：快照解析不出（capture undefined——解析失败 / 越界）时
    // 行 detail 的前缀生效
    const fallbackGroups = groupRunSteps(
      [stepRow(1, { stepKind: "expect", detail: "[AI 断言] 页面符合预期" })],
      [],
    );
    renderPane(fallbackGroups);
    expect(
      within(screen.getAllByTestId("run-step-row")[0]!).getByTestId(
        "run-step-ai",
      ).textContent,
    ).toBe("AI 断言");
    // 非 ai 断言的失败行不出徽标（detail 无前缀）
    cleanup();
    renderPane(
      groupRunSteps(
        [stepRow(0, { stepKind: "expect", detail: FAILED_DETAIL })],
        [],
      ),
    );
    expect(screen.queryAllByTestId("run-step-ai")).toHaveLength(0);
  });
});
