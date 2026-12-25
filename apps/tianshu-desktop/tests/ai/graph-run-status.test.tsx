// @vitest-environment jsdom
/**
 * 图运行的状态徽标与降级小标记（工作流列表第 1 批 Task 3，从运行记录弹窗
 * 抽出）：五个状态各出自己的文案；成功是弹窗沿用至今的绿色、挂起是主题色描边，
 * 其余走徽标基件的变体（映射单份在 run-display，这里钉一次）；title 原样
 * 透传（成功态也透传）、不传就没有这个属性；小标记的文案有运行级 / 节点级
 * 两个层级。真实 i18n（zh-CN）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "../../src-react/i18n";
import {
  runBadgeVariant,
  runStatusKey,
} from "../../src-react/domains/ai/automation/lib/run-display";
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

describe("runBadgeVariant", () => {
  it("状态 → 徽标变体：失败 destructive、已跳过 secondary、其余 outline", () => {
    expect(runBadgeVariant("failed")).toBe("destructive");
    expect(runBadgeVariant("skipped")).toBe("secondary");
    expect(runBadgeVariant("running")).toBe("outline");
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
        <GraphRunStatusBadge status="skipped" />
        <GraphRunStatusBadge status="interrupted" />
        <GraphRunStatusBadge status="running" />
      </>,
    );
    expect(screen.getByText("成功").className).toContain("bg-emerald-100");
    expect(screen.getByText("失败").className).toContain("bg-destructive");
    expect(screen.getByText("已跳过").className).toContain("bg-secondary");
    expect(screen.getByText("已挂起").className).toContain(
      "border-primary-active/40",
    );
    expect(screen.getByText("运行中").className).toContain("text-foreground");
  });

  it("title 原样透传（成功态也透传）；不传就没有这个属性", () => {
    render(
      <>
        <GraphRunStatusBadge status="failed" title="node:a x: y" />
        <GraphRunStatusBadge status="running" />
        <GraphRunStatusBadge status="success" title="最近一次成功" />
        <GraphRunStatusBadge status="success" />
      </>,
    );
    expect(screen.getByText("失败").getAttribute("title")).toBe("node:a x: y");
    expect(screen.getByText("运行中").hasAttribute("title")).toBe(false);
    const [successWithTitle, successWithoutTitle] = screen.getAllByText("成功");
    expect(successWithTitle.getAttribute("title")).toBe("最近一次成功");
    expect(successWithoutTitle.hasAttribute("title")).toBe(false);
  });
});

describe("DegradedMarker", () => {
  it("文案「含降级节点」、降级色，悬停文字由调用方给", () => {
    render(<DegradedMarker title="抓取 ×2：http_500: 服务端错误" />);
    const marker = screen.getByText("含降级节点");
    expect(marker.getAttribute("title")).toBe("抓取 ×2：http_500: 服务端错误");
    expect(marker.className).toContain("text-degraded");
  });

  it("文案有两个层级：不传 label 是运行级的「含降级节点」，传了就用传进来的", () => {
    render(
      <>
        <DegradedMarker title="抓取 ×2：http_500: 服务端错误" />
        <DegradedMarker title="抓取：http_500: 服务端错误" label="降级继续" />
      </>,
    );
    expect(screen.getByText("含降级节点")).toBeTruthy();
    const nodeLevel = screen.getByText("降级继续");
    expect(nodeLevel.getAttribute("title")).toBe("抓取：http_500: 服务端错误");
    expect(nodeLevel.className).toContain("text-degraded");
  });
});
