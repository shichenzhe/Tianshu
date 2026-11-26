// @vitest-environment jsdom
/**
 * MemberReportCard 三态渲染（A2 批 Task 2）：running 展开卡渐进内容 +
 * 工具步骤行 + 运行态文案（i18n）；done 默认折叠；error 态标注。
 * setup 同 summary-card.test.tsx（i18n 直返 key）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
      i18n: { language: "zh-CN" },
    }),
  };
});

import MemberReportCard from "../../src-react/domains/ai/chat/components/MemberReportCard";
import type { MemberReportPanelItem } from "../../src-react/domains/ai/chat/lib/group-blocks";

afterEach(cleanup);

const item = (
  over: Partial<MemberReportPanelItem> = {},
): MemberReportPanelItem => ({
  memberName: "顾大局",
  task: "评估宏观",
  content: "宏观结论正文",
  round: 1,
  ...over,
});

describe("MemberReportCard 三态渲染（A2 批 Task 2）", () => {
  it("running 态：卡展开、渐进内容与工具步骤行同显、运行态文案走 t()", () => {
    const { container } = render(
      <MemberReportCard
        item={item({
          state: "running",
          steps: ["read → a.txt", 'library_search → {"query":"利率"}'],
          content: "正在分析 A1A2…",
        })}
      />,
    );
    expect(container.querySelector("details")?.hasAttribute("open")).toBe(true);
    expect(screen.getByText("正在分析 A1A2…")).toBeTruthy();
    expect(screen.getByText("read → a.txt")).toBeTruthy();
    expect(screen.getByText('library_search → {"query":"利率"}')).toBeTruthy();
    expect(screen.getByText("chat:memberReport.running")).toBeTruthy();
  });

  it("running 态空步骤不出步骤区（纯文本成员）", () => {
    render(
      <MemberReportCard
        item={item({ state: "running", steps: [], content: "直接作答" })}
      />,
    );
    expect(screen.getByText("直接作答")).toBeTruthy();
    expect(screen.queryByTestId("member-report-steps")).toBeNull();
  });

  it("done 态（含老块无 state 字段）：默认折叠、无运行态文案", () => {
    for (const state of ["done", undefined] as const) {
      cleanup();
      const { container } = render(<MemberReportCard item={item({ state })} />);
      expect(container.querySelector("details")?.hasAttribute("open")).toBe(
        false,
      );
      expect(screen.queryByText("chat:memberReport.running")).toBeNull();
      expect(screen.getByText("宏观结论正文")).toBeTruthy();
    }
  });

  it("error 态：destructive 标注（防御路径，无生产产源）", () => {
    render(<MemberReportCard item={item({ state: "error" })} />);
    expect(screen.getByText("chat:memberReport.error")).toBeTruthy();
  });

  it("标题沿用成员名/轮次插值；任务摘要展示", () => {
    render(<MemberReportCard item={item()} />);
    expect(
      screen.getByText("chat:memberReport.title", { exact: false }),
    ).toBeTruthy();
    expect(screen.getByText("→ 评估宏观")).toBeTruthy();
  });
});
