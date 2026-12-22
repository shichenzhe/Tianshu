// @vitest-environment jsdom
/**
 * uitest 共用状态小组件（DR 批1 Task 9）：StatusPill / LastRunsBar / StatChips /
 * EmptyState。真实 i18n（zh-CN）据文案断言；仓库未装 jest-dom，断言直读 DOM。
 * 这几个组件不基于 Radix，不需要 Dialog 那套交互桩。
 */
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import type { UitestRunStatus } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { EmptyState } from "../../src-react/domains/ai/uitest/components/empty-state";
import { LastRunsBar } from "../../src-react/domains/ai/uitest/components/last-runs-bar";
import { StatChips } from "../../src-react/domains/ai/uitest/components/stat-chips";
import {
  StatusPill,
  type StatusPillStatus,
} from "../../src-react/domains/ai/uitest/components/status-pill";

afterEach(cleanup);

const ALL_STATUSES: readonly StatusPillStatus[] = [
  "passed",
  "failed",
  "error",
  "running",
  "never",
  "skipped",
  "flaky",
];

describe("StatusPill", () => {
  it("StatusPill：七种状态的文案与配色", () => {
    const pillByStatus = {} as Record<StatusPillStatus, HTMLElement>;
    for (const status of ALL_STATUSES) {
      const { container } = render(<StatusPill status={status} />);
      pillByStatus[status] = container.firstElementChild as HTMLElement;
    }
    expect(pillByStatus.passed!.className).toContain("emerald");
    expect(pillByStatus.failed!.className).toContain("destructive");
    expect(pillByStatus.error!.className).toContain("destructive");
    expect(pillByStatus.running!.querySelector("svg")).not.toBeNull();
    expect(pillByStatus.running!.className).toContain("bg-primary");
    expect(pillByStatus.never!.className).toContain("bg-secondary");
    expect(pillByStatus.skipped!.className).toContain("bg-secondary");
    expect(pillByStatus.flaky!.className).toContain("amber");
    // 文案：通过 / 失败 / 异常 / 运行中 / 未运行 / 已跳过 / 不稳定
    const expectedText: Record<StatusPillStatus, string> = {
      passed: "通过",
      failed: "失败",
      error: "异常",
      running: "运行中",
      never: "未运行",
      skipped: "已跳过",
      flaky: "不稳定",
    };
    for (const status of ALL_STATUSES) {
      expect(pillByStatus[status]!.textContent, status).toBe(
        expectedText[status],
      );
    }
  });

  it("运行中的转圈图标带 animate-spin，其余状态不带", () => {
    const { container: running } = render(<StatusPill status="running" />);
    expect(
      running.firstElementChild!.querySelector("svg")!.getAttribute("class"),
    ).toContain("animate-spin");
    const { container: passed } = render(<StatusPill status="passed" />);
    expect(passed.firstElementChild!.querySelector("svg")).toBeNull();
  });

  it("状态色只用先例里的 emerald / amber 与主题变量，不写死色系", () => {
    for (const status of ALL_STATUSES) {
      const { container } = render(<StatusPill status={status} />);
      expect(container.firstElementChild!.className, status).not.toMatch(
        /\b(?:bg|text|border)-(?:blue|red|green|yellow|orange|indigo|purple|pink)-\d/,
      );
    }
  });
});

describe("LastRunsBar", () => {
  it("LastRunsBar：十个格子，左旧右新，通过绿、失败红、异常红、没有灰；aria-label 汇总（失败含异常）", () => {
    // 入参与 caseRunStats 同向（新到旧）：最新的「异常」排第一个
    render(<LastRunsBar statuses={["error", "failed", "passed"]} />);
    const cells = screen.getAllByTestId("last-runs-cell");
    expect(cells).toHaveLength(10);
    expect(cells[0]!.className).toContain("bg-secondary"); // 最旧七格是空的
    expect(cells[7]!.className).toContain("emerald");
    expect(cells[8]!.className).toContain("destructive");
    expect(cells[9]!.className).toContain("destructive"); // 最新的「异常」在最右
    // 两个红格读作「2 次失败」——异常并入失败，与统计条同口径
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "近 3 次：1 次通过，2 次失败",
    );
  });

  it('钉住入参方向：["failed", "passed"] 是 failed 最新——passed 在左、failed 在最右', () => {
    render(<LastRunsBar statuses={["failed", "passed"]} />);
    const cells = screen.getAllByTestId("last-runs-cell");
    expect(cells[8]!.className).toContain("emerald"); // 最旧的 passed
    expect(cells[9]!.className).toContain("destructive"); // 最新的 failed
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "近 2 次：1 次通过，1 次失败",
    );
  });

  it("没有运行记录：十格全灰；超过十个只留最近的十个", () => {
    const { container: empty } = render(<LastRunsBar statuses={[]} />);
    const emptyCells = empty.querySelectorAll("[data-testid='last-runs-cell']");
    expect(emptyCells).toHaveLength(10);
    for (const cell of emptyCells) {
      expect(cell.className).toContain("bg-secondary");
    }
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "近 0 次：0 次通过，0 次失败",
    );

    cleanup();
    // 新到旧：最新的十个在前，最旧的两个 error 在末尾、不显示
    const twelve: UitestRunStatus[] = [
      "passed",
      "passed",
      "passed",
      "passed",
      "passed",
      "failed",
      "passed",
      "passed",
      "passed",
      "passed",
      "error",
      "error",
    ];
    render(<LastRunsBar statuses={twelve} />);
    const cells = screen.getAllByTestId("last-runs-cell");
    expect(cells).toHaveLength(10);
    // 第一格是通过绿（最旧的 error 不显示），第五格是那条失败
    expect(cells[0]!.className).toContain("emerald");
    expect(cells[4]!.className).toContain("destructive");
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "近 10 次：9 次通过，1 次失败",
    );
  });

  it("格子自身对读屏器隐藏（汇总只在容器的 aria-label 上出现一次）", () => {
    render(<LastRunsBar statuses={["passed"]} />);
    for (const cell of screen.getAllByTestId("last-runs-cell")) {
      expect(cell.getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("StatChips", () => {
  it("StatChips：点一项回调它的 key；点已点亮的回调 null", () => {
    const onChange = vi.fn();
    render(
      <StatChips
        chips={[
          { key: "all", label: "全部", count: 3 },
          { key: "failed", label: "失败", count: 1 },
        ]}
        active="failed"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /全部/ }));
    expect(onChange).toHaveBeenLastCalledWith("all");
    fireEvent.click(screen.getByRole("button", { name: /失败/ }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("每格带 data-testid=chip-<key>，文案是「标签 计数」，点亮的那格 aria-pressed", () => {
    render(
      <StatChips
        chips={[
          { key: "all", label: "全部", count: 3 },
          { key: "failed", label: "失败", count: 1 },
        ]}
        active="failed"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("chip-all").textContent).toBe("全部 3");
    expect(screen.getByTestId("chip-failed").textContent).toBe("失败 1");
    expect(screen.getByTestId("chip-all").getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.getByTestId("chip-failed").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});

describe("EmptyState", () => {
  it("图标、标题、说明、操作区各就位", () => {
    render(
      <EmptyState
        icon={<span data-testid="empty-icon" />}
        title="还没有用例"
        description="也可以在对话里让 AI 录制生成"
        actions={<button type="button">新建用例</button>}
      />,
    );
    expect(screen.getByTestId("empty-icon")).toBeTruthy();
    expect(screen.getByText("还没有用例")).toBeTruthy();
    expect(screen.getByText("也可以在对话里让 AI 录制生成")).toBeTruthy();
    expect(screen.getByRole("button", { name: "新建用例" })).toBeTruthy();
  });

  it("说明与操作区可省略：省略时不渲染空壳，标题照常", () => {
    const icon: ReactNode = <span data-testid="empty-icon" />;
    const { container } = render(<EmptyState icon={icon} title="筛选无结果" />);
    expect(screen.getByText("筛选无结果")).toBeTruthy();
    expect(screen.getByTestId("empty-icon")).toBeTruthy();
    expect(container.querySelector("button")).toBeNull();
  });
});
