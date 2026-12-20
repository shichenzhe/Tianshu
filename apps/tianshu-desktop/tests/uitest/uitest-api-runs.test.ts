// @vitest-environment jsdom
/**
 * UitestApi 运行面封装层直测（DR 批2 Task 4 评审修复轮 1）：经
 * window.ipcRenderer.invoke 的桩直接驱动 UitestApi。旧详情页的测试都整体 mock 了
 * api 模块，封装层自己的回归（日期归一、通道名、实参）此前抓不到——尤其
 * toRunDates 是这次抽出来、改了既有 runGet 路径（toRunRow）的。
 * - runListAll：行上两个日期的两种 wire 形状（结构化克隆到达为 Date 实例、JSON
 *   中转为字符串——带时区的字符串归一到 UTC）一律归一成 ISO 字符串；运行中的
 *   finishedAt 保持 null；total / counts 与其余列原样；invoke 的实参是
 *   ("uitest:runListAll", input)，末尾一个是 lib/ipc 的 invoke 统一追加的登录
 *   token（未登录缺省空串）。
 * - runGet：run 行与步骤行的日期归一不变（钉住 toRunDates 没改坏既有路径）；
 *   通道回 null 时返回 null。
 * - runPrune：入参原样透传、出参原样返回；两个薄封装失败原样上抛。
 * invoke 桩照 batch-run-store.test 的写法（vi.stubGlobal("ipcRenderer", …)——
 * jsdom 环境下 window 就是全局对象）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UitestApi,
  type UitestRunListInput,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

const invokeMock = vi.fn();

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal("ipcRenderer", { invoke: invokeMock });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const INPUT: UitestRunListInput = {
  workspaceId: 7,
  status: "failed",
  search: "登录",
  offset: 50,
  limit: 50,
};

const PASSED_DATES = {
  startedAt: new Date("2026-12-20T10:00:00.000Z"),
  finishedAt: new Date("2026-12-20T10:00:00.800Z"),
};

/** 通道回的运行列表行（线上形状 RunListRow：运行列去掉 sessionId /
 *  stepsSnapshotJson，带用例名与目录；两个日期可能是 Date 或字符串） */
function wireRow(
  id: number,
  dates: { startedAt: Date | string; finishedAt: Date | string | null },
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    caseId: 12,
    triggerType: "replay",
    status: "passed",
    passedSteps: 3,
    failedSteps: 0,
    totalSteps: 3,
    durationMs: 800,
    error: null,
    startedAt: dates.startedAt,
    finishedAt: dates.finishedAt,
    failureCategory: null,
    datasetIndex: null,
    attempt: null,
    caseName: "登录冒烟",
    folderId: 3,
    ...overrides,
  };
}

describe("UitestApi.runListAll（DR 批2 Task 4，评审修复轮 1）", () => {
  it('invoke 的实参是 ("uitest:runListAll", input)（末尾是 invoke 追加的 token）；total / counts 与其余列原样透传', async () => {
    invokeMock.mockResolvedValue({
      rows: [wireRow(1, PASSED_DATES)],
      total: 41,
      counts: { passed: 30, failed: 10, error: 1, running: 0 },
    });
    const page = await UitestApi.runListAll(INPUT);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock.mock.calls[0]).toEqual(["uitest:runListAll", INPUT, ""]);
    expect(page.total).toBe(41);
    expect(page.counts).toEqual({
      passed: 30,
      failed: 10,
      error: 1,
      running: 0,
    });
    // 除两个日期之外的列一个不少、一个不改
    expect(page.rows).toEqual([
      wireRow(1, {
        startedAt: "2026-12-20T10:00:00.000Z",
        finishedAt: "2026-12-20T10:00:00.800Z",
      }),
    ]);
    expect(page.rows[0]).not.toHaveProperty("sessionId");
    expect(page.rows[0]).not.toHaveProperty("stepsSnapshotJson");
  });

  it("行上的 Date 实例与字符串两种 wire 形状都归一成 ISO 字符串（带时区的字符串归一到 UTC）；运行中的 finishedAt 保持 null", async () => {
    invokeMock.mockResolvedValue({
      rows: [
        wireRow(1, PASSED_DATES),
        wireRow(
          2,
          {
            startedAt: "2026-12-20T11:00:00+08:00",
            finishedAt: "2026-12-20T11:00:02.500+08:00",
          },
          {
            status: "failed",
            passedSteps: 2,
            failedSteps: 1,
            error: "元素未找到：登录按钮",
            failureCategory: "selector",
          },
        ),
        wireRow(
          3,
          { startedAt: new Date("2026-12-20T12:00:00.000Z"), finishedAt: null },
          { status: "running", passedSteps: 0, durationMs: null },
        ),
      ],
      total: 3,
      counts: { passed: 1, failed: 1, error: 0, running: 1 },
    });
    const page = await UitestApi.runListAll(INPUT);
    expect(
      page.rows.map((r) => [r.id, r.startedAt, r.finishedAt, r.status]),
    ).toEqual([
      [1, "2026-12-20T10:00:00.000Z", "2026-12-20T10:00:00.800Z", "passed"],
      [2, "2026-12-20T03:00:00.000Z", "2026-12-20T03:00:02.500Z", "failed"],
      [3, "2026-12-20T12:00:00.000Z", null, "running"],
    ]);
    expect(page.rows[1].failureCategory).toBe("selector");
    expect(page.rows[2].durationMs).toBeNull();
  });
});

describe("UitestApi.runGet：toRunDates 抽出后既有路径的日期归一不变", () => {
  it("run 行的 startedAt / finishedAt 与步骤行的 startedAt 都归一成 ISO 字符串；其余列原样", async () => {
    invokeMock.mockResolvedValue({
      run: {
        id: 9,
        caseId: 12,
        triggerType: "replay",
        status: "failed",
        passedSteps: 1,
        failedSteps: 1,
        totalSteps: 3,
        durationMs: 1200,
        sessionId: null,
        stepsSnapshotJson: "[]",
        error: "元素未找到：登录按钮",
        startedAt: new Date("2026-12-19T01:00:00.000Z"),
        finishedAt: "2026-12-19T09:00:01.200+08:00",
        failureCategory: "selector",
        datasetIndex: null,
        attempt: null,
      },
      steps: [
        {
          id: 101,
          runId: 9,
          stepIndex: 0,
          stepKind: "goto",
          action: null,
          status: "passed",
          detail: null,
          durationMs: 120,
          screenshotPath: null,
          diffImageRelPath: null,
          startedAt: new Date("2026-12-19T01:00:00.000Z"),
        },
        {
          id: 102,
          runId: 9,
          stepIndex: 1,
          stepKind: "act",
          action: "click",
          status: "failed",
          detail: "元素未找到：登录按钮",
          durationMs: 300,
          screenshotPath: "uitest/runs/9/step-1.png",
          diffImageRelPath: null,
          startedAt: "2026-12-19T09:00:00.120+08:00",
        },
      ],
    });
    const detail = await UitestApi.runGet(9);
    expect(invokeMock).toHaveBeenCalledWith("uitest:runGet", 9, "");
    expect(detail?.run.startedAt).toBe("2026-12-19T01:00:00.000Z");
    expect(detail?.run.finishedAt).toBe("2026-12-19T01:00:01.200Z");
    expect(detail?.steps.map((step) => step.startedAt)).toEqual([
      "2026-12-19T01:00:00.000Z",
      "2026-12-19T01:00:00.120Z",
    ]);
    // 运行详情的两个大列照旧带回来（列表才不带）
    expect(detail?.run.stepsSnapshotJson).toBe("[]");
    expect(detail?.run.sessionId).toBeNull();
    expect(detail?.steps[1].screenshotPath).toBe("uitest/runs/9/step-1.png");
  });

  it("通道回 null（不存在或非本人）→ 返回 null", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await UitestApi.runGet(10)).toBeNull();
  });
});

describe("两个薄封装：入参透传、出参原样、失败原样上抛", () => {
  it("runPrune：入参原样透传，{ count, bytes } 原样返回", async () => {
    invokeMock.mockResolvedValue({ count: 12, bytes: 3_456_789 });
    const input = { workspaceId: 7, beforeDays: 90, dryRun: true };
    await expect(UitestApi.runPrune(input)).resolves.toEqual({
      count: 12,
      bytes: 3_456_789,
    });
    expect(invokeMock).toHaveBeenCalledWith("uitest:runPrune", input, "");
  });

  it("主进程拒绝（坏入参的中文文案）不被封装层吞掉、不改写", async () => {
    invokeMock.mockRejectedValue(new Error("limit 必须为 1–200 的整数"));
    await expect(UitestApi.runListAll(INPUT)).rejects.toThrow(
      "limit 必须为 1–200 的整数",
    );
    invokeMock.mockRejectedValue(new Error("beforeDays 必须为 30 / 90 / 180"));
    await expect(
      UitestApi.runPrune({ workspaceId: 7, beforeDays: 45, dryRun: false }),
    ).rejects.toThrow("beforeDays 必须为 30 / 90 / 180");
  });
});
