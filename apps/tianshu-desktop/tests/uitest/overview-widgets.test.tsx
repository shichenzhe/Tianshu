// @vitest-environment jsdom
/**
 * 概览小件直测（DR 批4 Task 6；规格 DR49、DR50）：区块卡、指标卡、每天运行图、
 * 失败原因图、时间范围下拉——纯展示件，各自渲染一次据 DOM 断言。文案是真实
 * i18n（zh-CN），顺带证明 overview.* 的键登记了（en-US 的键集合由
 * uitest-i18n-keys.test 守）。仓库未装 jest-dom，断言直读 DOM；Radix 桩与
 * selectOption 出自 case-table-test-utils。
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  afterEach,
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../src-react/i18n";
import { DailyChart } from "../../src-react/domains/ai/uitest/components/overview/daily-chart";
import { MetricCard } from "../../src-react/domains/ai/uitest/components/overview/metric-card";
import { OverviewRange } from "../../src-react/domains/ai/uitest/components/overview/overview-range";
import { ReasonChart } from "../../src-react/domains/ai/uitest/components/overview/reason-chart";
import { SectionCard } from "../../src-react/domains/ai/uitest/components/overview/section-card";
import { makeOverview } from "./overview-test-utils";
import {
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(cleanup);

describe("DailyChart：每天运行（DR50）", () => {
  it("七天：汇总句给读屏、七根柱、每根带提示、末根标「今天」；没有运行的那天只有一根底线", () => {
    render(<DailyChart daily={makeOverview().activity.daily} days={7} />);
    const chart = screen.getByRole("img");
    expect(chart.getAttribute("aria-label")).toBe(
      "近 7 天共 5 次运行：通过 3，失败 2，异常 0",
    );
    const bars = screen.getAllByTestId("overview-day-bar");
    expect(bars).toHaveLength(7);
    expect(bars[0].getAttribute("title")).toBe("12-16：通过 1，失败 1，异常 0");
    expect(within(bars[0]).getAllByTestId("overview-seg-passed")).toHaveLength(
      1,
    );
    expect(within(bars[0]).getAllByTestId("overview-seg-failed")).toHaveLength(
      1,
    );
    expect(bars[0].getAttribute("aria-hidden")).toBe("true");
    // 12-18 没有运行：一根 2px 的底线，没有段
    expect(within(bars[2]).getAllByTestId("overview-day-empty")).toHaveLength(
      1,
    );
    expect(within(bars[2]).getByTestId("overview-day-empty").style.height).toBe(
      "2px",
    );
    expect(within(bars[2]).queryByTestId("overview-seg-passed")).toBeNull();
    expect(within(bars[2]).queryByTestId("overview-seg-failed")).toBeNull();
    const labels = screen.getAllByTestId("overview-day-label");
    expect(labels).toHaveLength(7);
    expect(labels[0].textContent).toBe("12-16");
    expect(labels[6].textContent).toBe("今天");
  });

  it("一根柱都没有：出一句「这段时间还没有运行」、不画柱；汇总句仍是 0", () => {
    const daily = makeOverview().activity.daily.map((d) => ({
      ...d,
      passed: 0,
      failed: 0,
      error: 0,
    }));
    render(<DailyChart daily={daily} days={7} />);
    expect(screen.getByText("这段时间还没有运行")).toBeTruthy();
    expect(screen.queryByTestId("overview-day-bar")).toBeNull();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "近 7 天共 0 次运行：通过 0，失败 0，异常 0",
    );
  });

  it("三十天：日期每 5 根标一个、末根「今天」、首根是 MM-DD", () => {
    const daily = Array.from({ length: 30 }, (_, i) => {
      const date = new Date(2026, 10, 23 + i);
      const mm = String(date.getMonth() + 1).padStart(2, "0");
      const dd = String(date.getDate()).padStart(2, "0");
      return {
        date: `${date.getFullYear()}-${mm}-${dd}`,
        passed: i,
        failed: 0,
        error: 0,
      };
    });
    render(<DailyChart daily={daily} days={30} />);
    expect(screen.getAllByTestId("overview-day-bar")).toHaveLength(30);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "近 30 天共 435 次运行：通过 435，失败 0，异常 0",
    );
    const labels = screen.getAllByTestId("overview-day-label");
    expect(labels).toHaveLength(7);
    expect(labels[0].textContent).toBe("11-23");
    expect(labels[6].textContent).toBe("今天");
  });

  it("只有异常的一天也画得出：异常并进失败段", () => {
    const daily = [
      { date: "2026-12-21", passed: 0, failed: 0, error: 3 },
      { date: "2026-12-22", passed: 3, failed: 0, error: 0 },
    ];
    render(<DailyChart daily={daily} days={7} />);
    const [errorDay, passedDay] = screen.getAllByTestId("overview-day-bar");
    expect(errorDay.getAttribute("title")).toBe(
      "12-21：通过 0，失败 0，异常 3",
    );
    expect(within(errorDay).getAllByTestId("overview-seg-failed")).toHaveLength(
      1,
    );
    expect(within(errorDay).queryByTestId("overview-seg-passed")).toBeNull();
    expect(
      within(passedDay).getAllByTestId("overview-seg-passed"),
    ).toHaveLength(1);
    expect(within(passedDay).queryByTestId("overview-seg-failed")).toBeNull();
  });
});

describe("ReasonChart：失败原因（DR50）", () => {
  it("条长按最大值归一、文案走失败类别键与次数", () => {
    render(
      <ReasonChart
        reasons={[
          { category: "timeout", count: 5 },
          { category: "assertion", count: 3 },
          { category: "unknown", count: 3 },
        ]}
      />,
    );
    const rows = screen.getAllByTestId("overview-reason-row");
    expect(rows).toHaveLength(3);
    const fills = screen.getAllByTestId("overview-reason-fill");
    expect(fills.map((fill) => fill.style.width)).toEqual([
      "100%",
      "60%",
      "60%",
    ]);
    expect(within(rows[0]).getByText("超时")).toBeTruthy();
    expect(within(rows[0]).getByText("5 次")).toBeTruthy();
    expect(within(rows[1]).getByText("断言失败")).toBeTruthy();
    expect(within(rows[1]).getByText("3 次")).toBeTruthy();
    expect(within(rows[2]).getByText("未知原因")).toBeTruthy();
    expect(within(rows[2]).getByText("3 次")).toBeTruthy();
  });

  it("一个都没有：出一句「这段时间没有失败的运行」、不画行", () => {
    render(<ReasonChart reasons={[]} />);
    expect(screen.getByText("这段时间没有失败的运行")).toBeTruthy();
    expect(screen.queryByTestId("overview-reason-row")).toBeNull();
  });
});

describe("MetricCard：标签、值、说明与三种色调（DR49）", () => {
  it("缺省 muted；good 与 bad 换说明的颜色", () => {
    render(
      <>
        <MetricCard
          label="不稳定的用例"
          value="1"
          hint="近 10 次里时过时不过"
          testId="metric-flaky"
        />
        <MetricCard
          label="通过率"
          value="60%"
          hint="较前 7 天 +60 个百分点"
          hintTone="good"
          testId="metric-pass-rate"
        />
        <MetricCard
          label="失败的用例"
          value="6"
          hint="其中 2 个连续失败 3 次以上"
          hintTone="bad"
          testId="metric-failing"
        />
      </>,
    );
    const cards = ["metric-flaky", "metric-pass-rate", "metric-failing"].map(
      (id) => within(screen.getByTestId(id)),
    );
    expect(
      cards.map((card) => card.getByTestId("metric-hint").className),
    ).toEqual([
      expect.stringContaining("text-muted-foreground"),
      expect.stringContaining("text-emerald-600"),
      expect.stringContaining("text-destructive"),
    ]);
    expect(cards[0].getByText("不稳定的用例")).toBeTruthy();
    expect(cards[0].getByText("1")).toBeTruthy();
    expect(cards[0].getByText("近 10 次里时过时不过")).toBeTruthy();
    expect(cards[2].getByText("6")).toBeTruthy();
    expect(cards[2].getByText("其中 2 个连续失败 3 次以上")).toBeTruthy();
  });
});

describe("SectionCard：标题、右侧操作区、testId", () => {
  it("标题是一个标题元素；action 渲染在标题行右侧；根节点带 data-testid", () => {
    render(
      <SectionCard
        title="每天运行"
        action={<button type="button">查看全部</button>}
        testId="overview-daily"
      >
        <p>内容</p>
      </SectionCard>,
    );
    const root = screen.getByTestId("overview-daily");
    expect(root.tagName).toBe("SECTION");
    expect(
      within(root).getByRole("heading", { name: "每天运行" }),
    ).toBeTruthy();
    expect(within(root).getByRole("button", { name: "查看全部" })).toBeTruthy();
    expect(within(root).getByText("内容")).toBeTruthy();
  });

  it("不给 action 时标题行右侧没有东西", () => {
    render(
      <SectionCard title="失败原因" testId="overview-reasons">
        <p>内容</p>
      </SectionCard>,
    );
    const root = screen.getByTestId("overview-reasons");
    expect(within(root).queryByRole("button")).toBeNull();
    expect(within(root).getByText("失败原因")).toBeTruthy();
  });
});

describe("OverviewRange：时间范围下拉（DR48）", () => {
  it("触发器显示当前范围；切到近 30 天回传 30", async () => {
    const onChange = vi.fn();
    render(<OverviewRange days={7} onChange={onChange} />);
    const trigger = screen.getByTestId("overview-range");
    expect(trigger.textContent).toContain("近 7 天");
    expect(trigger.getAttribute("aria-label")).toBe("时间范围");
    await selectOption(trigger, "近 30 天");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(30);
  });
});
