// @vitest-environment jsdom
/**
 * uitest 运行聚合渲染（uitest 二期 T5）：运行历史行展开 =
 * automationRun.uitestResultJson 聚合（五状态徽标/通过率/查看用例两岔——条目带
 * runId 进那次运行的结果页并带 state.caseId，没有 runId（case_missing / skipped）
 * 才跳用例；DR 批4 Task 16，裁定 B4-41）。
 * 防御性解析（T3 known boundary：64KB 截断可致非法 JSON）——失败降级
 * 文案不崩。api mock 骨架照 tests/ai/run-history-panel.test.tsx；真实
 * i18n（zh-CN）据文案断言（case-list.test.tsx 先例）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const taskRuns = vi.fn();
const navigateMock = vi.fn();
vi.mock("../../src-react/domains/ai/automation/api/automation.api", () => ({
  AutomationApi: { runs: (...a: unknown[]) => taskRuns(...a) },
  AUTOMATION_CHANGED_EVENT: "automation:tasks-changed",
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => navigateMock }));
vi.mock(
  "../../src-react/domains/ai/orchestration/components/GraphRunHistoryDialog",
  () => ({ default: () => <div data-testid="graph-history-stub" /> }),
);

import "../../src-react/i18n";
import RunHistoryPanel from "../../src-react/domains/ai/automation/components/RunHistoryPanel";
import {
  LOCAL_HOST_CAPS,
  useHostStore,
} from "../../src-react/domains/ai/host-routing/host.store";
import type { RunRecord } from "../../src-react/domains/ai/automation/api/automation.api";

/** RunRecord 最小形状 + uitest 聚合列 */
function run(over: Record<string, unknown>) {
  return {
    id: 1,
    taskId: 1,
    taskName: "夜间回归",
    attempt: 1,
    triggerType: "schedule",
    status: "success",
    durationMs: 100,
    startedAt: "2026-11-26T10:00:00Z",
    ...over,
  } as RunRecord;
}

/** 六项聚合夹具：两过一败一错一删一跳——通过率=2/4（执行项口径，
 * skipped/case_missing 不参与，R17） */
const AGGREGATE = JSON.stringify([
  {
    caseId: 1,
    caseName: "登录冒烟",
    runId: 11,
    status: "passed",
    passedSteps: 3,
    totalSteps: 3,
    durationMs: 900,
  },
  {
    caseId: 2,
    caseName: "表单校验",
    runId: 12,
    status: "passed",
    passedSteps: 2,
    totalSteps: 2,
  },
  {
    caseId: 3,
    caseName: "下单链路",
    runId: 13,
    status: "failed",
    passedSteps: 1,
    totalSteps: 4,
    durationMs: 1200,
  },
  { caseId: 4, caseName: "支付回调", runId: 14, status: "error" },
  { caseId: 5, caseName: "#5", status: "case_missing" },
  { caseId: 6, caseName: "已停用用例", status: "skipped" },
]);

function renderPanel() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RunHistoryPanel taskId={1} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: LOCAL_HOST_CAPS,
  });
});

afterEach(cleanup);

describe("RunHistoryPanel uitest 聚合渲染", () => {
  it("行展开聚合：五状态徽标/通过率 2/4/步骤与耗时摘要/查看用例两岔/再点收起", async () => {
    taskRuns.mockResolvedValue({
      total: 1,
      items: [run({ id: 21, status: "success", uitestResultJson: AGGREGATE })],
    });
    renderPanel();
    // 行主体状态文案可点开（聚合在场即可展开，不限于 failed）
    fireEvent.click(await screen.findByText("成功"));
    // 五状态徽标（zh 词条；两过一败一错一删一跳）
    expect((await screen.findAllByText("通过")).length).toBe(2);
    expect(screen.getByText("失败")).toBeTruthy();
    expect(screen.getByText("异常")).toBeTruthy();
    expect(screen.getByText("已删除")).toBeTruthy();
    expect(screen.getByText("已跳过")).toBeTruthy();
    // 通过率（执行项口径：passed 2 + failed 1 + error 1 = 4 项中 2 过）
    expect(screen.getByText("通过率")).toBeTruthy();
    expect(screen.getByText("2/4")).toBeTruthy();
    // 用例名与步骤/耗时摘要（uitest:run.stepsSummary 词条复用）
    expect(screen.getByText("登录冒烟")).toBeTruthy();
    expect(screen.getByText("3/3 步通过")).toBeTruthy();
    expect(screen.getByText("900ms")).toBeTruthy();
    // 查看用例的落点：条目带 runId → 那次运行的结果页（1 号条目 runId: 11），并带来路
    // 的用例 id——运行已被清理时，结果页的「不存在或已被清理」态靠它出「打开用例」
    fireEvent.click(screen.getAllByRole("button", { name: "查看用例" })[0]);
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/runs/11", {
        state: { caseId: 1 },
      }),
    );
    // 没有 runId（case_missing / skipped）才跳用例，且不带 state（目标就是用例页）：
    // 第 5 个（下标 4）是 case_missing、caseId 5
    fireEvent.click(screen.getAllByRole("button", { name: "查看用例" })[4]);
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/5"),
    );
    // 再点收起（toggle）
    fireEvent.click(screen.getByText("成功"));
    expect(screen.queryByText("通过率")).toBeNull();
  });

  it("聚合六项各渲染查看用例入口（case_missing/skipped 无 runId 同样可定位）", async () => {
    taskRuns.mockResolvedValue({
      total: 1,
      items: [run({ id: 22, status: "success", uitestResultJson: AGGREGATE })],
    });
    renderPanel();
    fireEvent.click(await screen.findByText("成功"));
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "查看用例" })).toHaveLength(
        6,
      ),
    );
  });

  it("非法 JSON 降级（T3 截断边界）：解析失败显示降级文案不崩", async () => {
    taskRuns.mockResolvedValue({
      total: 1,
      items: [
        run({ id: 23, status: "failed", uitestResultJson: '{"caseIds":[' }),
      ],
    });
    renderPanel();
    fireEvent.click(await screen.findByText("失败"));
    expect(await screen.findByText(/聚合结果解析失败/)).toBeTruthy();
    expect(screen.queryByText("通过率")).toBeNull();
  });

  it("prompt 任务运行（无聚合列）展开仍走既有错误详情，不渲染聚合", async () => {
    taskRuns.mockResolvedValue({
      total: 1,
      items: [run({ id: 24, status: "failed", error: "boom" })],
    });
    renderPanel();
    fireEvent.click(await screen.findByText("失败"));
    expect(await screen.findByText("boom")).toBeTruthy();
    expect(screen.queryByText("通过率")).toBeNull();
  });

  it("批异常 run（聚合空数组）展开显错误文案不渲染空盒（Minor 1）", async () => {
    // executeUitestTask 批前异常路径恒写 uitestResultJsonOf([])="[]"（T3
    // 已合并代码）——合法空数组原实现渲染空灰盒吞 run.error
    taskRuns.mockResolvedValue({
      total: 1,
      items: [
        run({
          id: 25,
          status: "failed",
          uitestResultJson: "[]",
          error: "uitest_batch_error",
        }),
      ],
    });
    renderPanel();
    fireEvent.click(await screen.findByText("失败"));
    expect(await screen.findByText("uitest_batch_error")).toBeTruthy();
    expect(screen.queryByText("通过率")).toBeNull();
  });
});
