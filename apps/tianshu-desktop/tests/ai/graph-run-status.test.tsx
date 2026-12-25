// @vitest-environment jsdom
/**
 * 图运行的状态徽标与「含降级节点」标记（工作流列表第 1 批 Task 3，从运行记录弹窗
 * 抽出）：五个状态各出自己的文案；成功是弹窗沿用至今的绿色、挂起是主题色描边；
 * title 原样透传、不传就没有这个属性。真实 i18n（zh-CN）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "../../src-react/i18n";
import { runStatusKey } from "../../src-react/domains/ai/automation/lib/run-display";
import {
  DegradedMarker,
  GraphRunStatusBadge,
} from "../../src-react/domains/ai/orchestration/components/graph-run-status";

afterEach(cleanup);

describe("runStatusKey", () => {
  it("状态名首字母大写拼出徽标文案键", () => {
    expect(runStatusKey("success")).toBe("chat:automation.runs.statusSuccess");
    expect(runStatusKey("interrupted")).toBe(
      "chat:automation.runs.statusInterrupted",
    );
  });
});

describe("GraphRunStatusBadge", () => {
  it("五个状态各出自己的文案", () => {
    render(
      <>
        <GraphRunStatusBadge status="success" />
        <GraphRunStatusBadge status="failed" />
        <GraphRunStatusBadge status="skipped" />
        <GraphRunStatusBadge status="running" />
        <GraphRunStatusBadge status="interrupted" />
      </>,
    );
    for (const text of ["成功", "失败", "已跳过", "运行中", "已挂起"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it("成功是绿色徽标、挂起是主题色描边，其余走徽标基件的变体", () => {
    render(
      <>
        <GraphRunStatusBadge status="success" />
        <GraphRunStatusBadge status="failed" />
        <GraphRunStatusBadge status="interrupted" />
        <GraphRunStatusBadge status="running" />
      </>,
    );
    expect(screen.getByText("成功").className).toContain("bg-emerald-100");
    expect(screen.getByText("失败").className).toContain("bg-destructive");
    expect(screen.getByText("已挂起").className).toContain(
      "border-primary-active/40",
    );
    expect(screen.getByText("运行中").className).toContain("text-foreground");
  });

  it("title 原样透传；不传就没有这个属性", () => {
    render(
      <>
        <GraphRunStatusBadge status="failed" title="node:a x: y" />
        <GraphRunStatusBadge status="running" />
      </>,
    );
    expect(screen.getByText("失败").getAttribute("title")).toBe("node:a x: y");
    expect(screen.getByText("运行中").hasAttribute("title")).toBe(false);
  });
});

describe("DegradedMarker", () => {
  it("文案「含降级节点」、降级色，悬停文字由调用方给", () => {
    render(<DegradedMarker title="抓取 ×2：http_500: 服务端错误" />);
    const marker = screen.getByText("含降级节点");
    expect(marker.getAttribute("title")).toBe("抓取 ×2：http_500: 服务端错误");
    expect(marker.className).toContain("text-degraded");
  });
});
