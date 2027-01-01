/**
 * executeUitestTask 接线单测（uitest 二期定时回归 Task 3，spec §3/§7）：
 * executeTask targetKind=uitest 分流——批纯函数接真实依赖面（UitestRepo/
 * replayCase 全注入 mock，spec §7「repo/host/Notification 全注入 mock」），
 * 断言分流命中与零 LLM（R3：model/provider 不查、runChatStream 不调）、
 * 聚合落库（uitestResultJson items JSON + 64KB 截断，照 graphJsonSnapshot
 * 先例）、通知触发与不触发（注入面 + 缺省 Electron Notification 闭包）、
 * 全缺硬停（照 graph_missing：任务 error+enabled=false，不通知不推进调度）、
 * replay 抛错不中断批、target 缺失批整体异常路径、R22 schedule/observe
 * 透传（heal 联动：schedule run 经 lastRunOfCase 可见性由 uitest-repo/
 * uitest-ipc 两侧单测钉住查询形状与落库值）。工程版批 6（EN14）：
 * option uitestBatchConcurrency 并发注入（clamp 1..4 缺省 2——经手动
 * 闸门重放观测串行/并行，不依赖耗时计时）。mock 三件套照
 * automation-runner.test.ts 先例。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const notificationShow = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
  // 缺省通知闭包消费面：构造即捕获入参，show 记调（不真弹）
  Notification: vi.fn(function NotificationFake() {
    return { show: notificationShow };
  }),
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    workspace: { findUnique: vi.fn() },
    model: { findUnique: vi.fn() },
    provider: { findUnique: vi.fn() },
    toolPermission: { findMany: vi.fn(async () => []) },
    project: { findUnique: vi.fn() },
    session: { create: vi.fn(), update: vi.fn() },
    message: { create: vi.fn() },
    automationRun: { create: vi.fn(), update: vi.fn() },
    automationTask: { update: vi.fn() },
    graphDefinition: { findUnique: vi.fn() },
    // 批并发度 option 行读取面（工程版批 6 EN14）：缺省无行（→并发缺省 2）
    option: { findFirst: vi.fn(async () => null) },
  },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../electron/domains/security/master-key", () => ({
  getMasterKey: async () => Buffer.alloc(32, 0xab),
  isMasterKeyDegraded: () => false,
  resetMasterKeyCacheForTest: () => {},
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: vi.fn(() => ({ invoke: vi.fn() })),
  }),
);
vi.mock("../../electron/domains/ai/chat/chat.service", () => ({
  runChatStream: vi.fn(),
}));
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));
vi.mock("../../electron/domains/ai/chat/workspace-files", () => ({
  resolveFilePath: (dir: string, rel: string) => `${dir}/${rel}`,
  readWorkspaceFile: vi.fn(),
}));
// graph 分流隔离（automation-runner.test 先例）：本文件只测 uitest 分流
vi.mock("../../electron/domains/ai/orchestration/graph-executor", () => ({
  executeGraphRun: vi.fn(async () => "success"),
}));
// uitest 执行链注入面（spec §7）：replayCase 与 UitestRepo 全 mock
vi.mock("../../electron/domains/ai/uitest/uitest-ipc", () => ({
  replayCase: vi.fn(),
}));
vi.mock("../../electron/domains/ai/uitest/uitest.repo", () => ({
  default: { getCase: vi.fn() },
}));

import { Notification } from "electron";
import prisma from "../../electron/commons/prisma-client";
import { runChatStream } from "../../electron/domains/ai/chat/chat.service";
import { replayCase } from "../../electron/domains/ai/uitest/uitest-ipc";
import UitestRepo from "../../electron/domains/ai/uitest/uitest.repo";
import {
  executeTask,
  resetUitestNotifyForTest,
  setUitestNotify,
} from "../../electron/domains/ai/automation/automation-runner";

/** 测试用户 id（任务归属；loadCase/replay 透传） */
const UID = 7;

/** uitest 任务行（automationTask 形状；uitestTargetJson 已落库态） */
function makeUitestTask(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 1,
    name: "回归批",
    prompt: "UI 测试回归：回归批",
    workspaceId: 9,
    modelId: 0,
    temperature: null,
    targetKind: "uitest",
    graphId: null,
    eventJson: null,
    userId: UID,
    scheduleJson: '{"mode":"periodic","kind":"daily","time":"09:00"}',
    scheduleText: "每天 09:00",
    startAt: null,
    endAt: null,
    missedPolicy: "skip",
    catchUpLimit: 1,
    accessMode: "default",
    enabled: true,
    status: "active",
    statusNote: null,
    lastRunAt: null,
    nextRunAt: null,
    templateSlug: null,
    projectId: null,
    uitestTargetJson: '{"caseIds":[11,12],"failFast":false,"observe":false}',
    createdAt: new Date("2026-11-27T00:00:00Z"),
    updatedAt: new Date("2026-11-27T00:00:00Z"),
    ...overrides,
  };
}

/** 用例表/重放表 stub（表缺条目=已删 null；重放表可放 Error=抛错；
 * 未列入重放表的用例缺省 passed，runId=1000+caseId 便于断言） */
function stubUitestChain(
  cases: Record<number, { name?: string; enabled?: boolean } | undefined>,
  replays: Record<number, { status?: string } | Error | undefined> = {},
) {
  vi.mocked(UitestRepo.getCase).mockImplementation(async (id: number) => {
    const entry = cases[id];
    if (!entry) return null;
    return {
      id,
      userId: UID,
      name: entry.name ?? `用例${id}`,
      enabled: entry.enabled ?? true,
      stepsJson: "[]",
    } as never;
  });
  vi.mocked(replayCase).mockImplementation(
    async (_uid: number, caseId: number) => {
      const entry = replays[caseId];
      if (entry instanceof Error) throw entry;
      return {
        id: 1000 + caseId,
        status: entry?.status ?? "passed",
        passedSteps: 3,
        failedSteps: 0,
        totalSteps: 3,
        error: null,
      } as never;
    },
  );
}

/** 共用前置：workspace 存在 + run create 建行桩 */
function stubTaskEnv() {
  vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
    id: 9,
    directoryPath: null,
  } as never);
  vi.mocked(prisma.automationRun.create).mockResolvedValue({ id: 1 } as never);
}

const scheduleOpts = {
  triggerType: "schedule" as const,
  attempt: 1,
  abort: new AbortController().signal,
};

beforeEach(() => {
  vi.clearAllMocks();
  resetUitestNotifyForTest();
  stubTaskEnv();
});

describe("executeTask targetKind=uitest 分流", () => {
  it("分流命中：批执行零 LLM（model/provider 不查、runChatStream 不调），run success", async () => {
    stubUitestChain({ 11: {}, 12: {} });
    const out = await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(out).toBe("success");
    expect(prisma.model.findUnique).not.toHaveBeenCalled();
    expect(prisma.provider.findUnique).not.toHaveBeenCalled();
    expect(runChatStream).not.toHaveBeenCalled();
    expect(replayCase).toHaveBeenCalledTimes(2);
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: expect.objectContaining({ status: "success" }),
      }),
    );
  });

  it("聚合落库：uitestResultJson=items JSON（caseName/status/runId/步数），error 恒 null（执行成功）", async () => {
    stubUitestChain({ 11: {}, 12: { name: "下单链路", enabled: false } }, {});
    await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "success",
          uitestResultJson: JSON.stringify([
            {
              caseId: 11,
              caseName: "用例11",
              runId: 1011,
              status: "passed",
              passedSteps: 3,
              totalSteps: 3,
            },
            { caseId: 12, caseName: "下单链路", status: "skipped" },
          ]),
          error: null,
          finishedAt: expect.any(Date),
          durationMs: expect.any(Number),
        }),
      }),
    );
  });

  it("超 64KB 截断（照 graphJsonSnapshot 裸截断先例：UTF-16 码元 slice）", async () => {
    stubUitestChain({ 11: { name: "名".repeat(70_000) } });
    await executeTask(makeUitestTask() as never, scheduleOpts);
    const data = vi.mocked(prisma.automationRun.update).mock.calls[0]?.[0]
      .data as Record<string, unknown>;
    expect(data.uitestResultJson).toHaveLength(64 * 1024);
  });

  it("R22/heal 联动与 observe 透传：replayCase 恒收 triggerType schedule 与 target.observe", async () => {
    stubUitestChain({ 11: {}, 12: {} });
    await executeTask(
      makeUitestTask({
        uitestTargetJson: '{"caseIds":[11,12],"observe":true}',
      }) as never,
      scheduleOpts,
    );
    // AJ15 裁定 7（批 2）：automation 定时批经 shim 显式关视觉复核——
    // aiReview: false 随 schedule 触发/observe 一起透传给 replayCase
    expect(replayCase).toHaveBeenCalledWith(UID, 11, {
      triggerType: "schedule",
      observe: true,
      aiReview: false,
    });
    expect(replayCase).toHaveBeenCalledWith(UID, 12, {
      triggerType: "schedule",
      observe: true,
      aiReview: false,
    });
  });

  it("EN2 varsOverride 调度透传（工程版批 1）：uitestTargetJson 携 varsOverride → replayCase opts 最上层覆盖层", async () => {
    stubUitestChain({ 11: {} });
    await executeTask(
      makeUitestTask({
        uitestTargetJson: '{"caseIds":[11],"varsOverride":{"env":"prod"}}',
      }) as never,
      scheduleOpts,
    );
    expect(replayCase).toHaveBeenCalledTimes(1);
    expect(replayCase).toHaveBeenCalledWith(UID, 11, {
      triggerType: "schedule",
      observe: false,
      varsOverride: { env: "prod" },
      // AJ15 裁定 7（批 2）：automation 路径恒带 aiReview: false
      aiReview: false,
    });
  });
});

describe("通知（注入面 + 缺省 Notification 闭包）", () => {
  it("批含 failed → 注入 notify 被调（任务名 + 通过率/首失败文案），run failed", async () => {
    const notify = vi.fn();
    setUitestNotify(notify);
    stubUitestChain({ 11: {}, 12: {} }, { 12: { status: "failed" } });
    const out = await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(out).toBe("failed");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("回归批", "通过 1/2，首失败：用例12");
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "failed", error: null }),
      }),
    );
  });

  it("全绿且无缺失 → 不通知", async () => {
    const notify = vi.fn();
    setUitestNotify(notify);
    stubUitestChain({ 11: {}, 12: {} });
    await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(notify).not.toHaveBeenCalled();
  });

  it("case_missing 计入通知不计批 status：缺失+通过 → notify 含缺失计数，run 仍 success", async () => {
    const notify = vi.fn();
    setUitestNotify(notify);
    stubUitestChain({ 11: undefined, 12: {} });
    const out = await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(out).toBe("success");
    expect(notify).toHaveBeenCalledWith("回归批", "通过 1/1，1 条用例已删除");
  });

  it("任务已停用（enabled=false）→ 不通知", async () => {
    const notify = vi.fn();
    setUitestNotify(notify);
    stubUitestChain({ 11: {} }, { 11: { status: "failed" } });
    await executeTask(
      makeUitestTask({ enabled: false }) as never,
      scheduleOpts,
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it("缺省闭包走 Electron Notification：构造 {title, body} 并 show（不注入时）", async () => {
    stubUitestChain({ 11: {} }, { 11: { status: "failed" } });
    await executeTask(
      makeUitestTask({ uitestTargetJson: '{"caseIds":[11]}' }) as never,
      scheduleOpts,
    );
    expect(Notification).toHaveBeenCalledWith({
      title: "回归批",
      body: "通过 0/1，首失败：用例11",
    });
    expect(notificationShow).toHaveBeenCalledTimes(1);
  });
});

describe("硬停与异常路径", () => {
  it("全缺硬停（照 graph_missing）：run failed+error case_missing_all+聚合落库，任务 error/enabled=false/statusNote，不通知不推进调度", async () => {
    const notify = vi.fn();
    setUitestNotify(notify);
    stubUitestChain({ 11: undefined, 12: undefined });
    const out = await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(out).toBe("failed");
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          error: "case_missing_all",
          uitestResultJson: JSON.stringify([
            { caseId: 11, caseName: "#11", status: "case_missing" },
            { caseId: 12, caseName: "#12", status: "case_missing" },
          ]),
        }),
      }),
    );
    expect(prisma.automationTask.update).toHaveBeenCalledTimes(1);
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: {
          status: "error",
          enabled: false,
          statusNote: "case_missing_all",
        },
      }),
    );
    expect(notify).not.toHaveBeenCalled();
    expect(replayCase).not.toHaveBeenCalled();
  });

  it("replay 抛错不中断批：error 项后后续用例照跑，批 failed 返回（executeTask 不抛出）；error 计通知（首 error 文案）", async () => {
    const notify = vi.fn();
    setUitestNotify(notify);
    stubUitestChain({ 11: {}, 12: {} }, { 11: new Error("browser crash") });
    const out = await executeTask(makeUitestTask() as never, scheduleOpts);
    expect(out).toBe("failed");
    expect(replayCase).toHaveBeenCalledTimes(2);
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          uitestResultJson: JSON.stringify([
            { caseId: 11, caseName: "用例11", status: "error" },
            {
              caseId: 12,
              caseName: "用例12",
              runId: 1012,
              status: "passed",
              passedSteps: 3,
              totalSteps: 3,
            },
          ]),
        }),
      }),
    );
    // error 批计通知（Minor 1 行为变更回归钉，与 batch.test 文案一致）
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("回归批", "通过 1/2，首 error：用例11");
  });

  it("target 缺失（uitestTargetJson=null）→ 批整体异常路径：run failed+uitest_batch_error，replay 不调，executeTask 不抛出", async () => {
    stubUitestChain({});
    const out = await executeTask(
      makeUitestTask({ uitestTargetJson: null }) as never,
      scheduleOpts,
    );
    expect(out).toBe("failed");
    expect(replayCase).not.toHaveBeenCalled();
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          error: "uitest_batch_error",
        }),
      }),
    );
    // 非硬停：照常规失败推进调度（重试扫描接管）
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastRunAt: expect.any(Date) }),
      }),
    );
  });

  it("手动触发（manual）→ run 照常收口，调度字段零推进（automationTask.update 不调）", async () => {
    stubUitestChain({ 11: {}, 12: {} });
    await executeTask(makeUitestTask() as never, {
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "success" }),
      }),
    );
    expect(prisma.automationTask.update).not.toHaveBeenCalled();
  });
});

/** 手动闸门重放替身（工程版批 6 EN14 并发注入可观测面）：记录启动序，
 *  对应 caseId 未 release 前 replay 挂起——并发度经「次例是否在首例
 *  收口前启动」观测（值 1 串行 / ≥2 并行），不依赖耗时计时（确定性） */
function stubGatedReplay() {
  const started: number[] = [];
  const releasers = new Map<number, () => void>();
  vi.mocked(replayCase).mockImplementation(
    async (_uid: number, caseId: number) => {
      started.push(caseId);
      await new Promise<void>((resolve) => releasers.set(caseId, resolve));
      return {
        id: 1000 + caseId,
        status: "passed",
        passedSteps: 3,
        failedSteps: 0,
        totalSteps: 3,
        error: null,
      } as never;
    },
  );
  return {
    started,
    release: (caseId: number) => releasers.get(caseId)?.(),
  };
}

/** 宏任务冲刷：让 worker 池微任务链（loadCase→replay 闸门注册）走完 */
function flushWorkers(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 并行断言：option 行 optionRow 生效下，两例均在任一收口前启动 */
async function assertConcurrentStart(optionRow: unknown): Promise<void> {
  stubUitestChain({ 11: {}, 12: {} });
  vi.mocked(prisma.option.findFirst).mockResolvedValue(optionRow as never);
  const { started, release } = stubGatedReplay();
  const done = executeTask(makeUitestTask() as never, scheduleOpts);
  await flushWorkers();
  expect(started).toEqual([11, 12]);
  release(11);
  release(12);
  await done;
}

describe("EN14 批 6：option uitestBatchConcurrency 批并发注入", () => {
  it('option 读取形状（type app + 平名键）+ 值 "1" → 串行注入：次例不启动直到首例收口', async () => {
    stubUitestChain({ 11: {}, 12: {} });
    vi.mocked(prisma.option.findFirst).mockResolvedValue({
      value: "1",
    } as never);
    const { started, release } = stubGatedReplay();
    const done = executeTask(makeUitestTask() as never, scheduleOpts);
    await flushWorkers();
    expect(prisma.option.findFirst).toHaveBeenCalledWith({
      where: { type: "app", name: "uitestBatchConcurrency" },
    });
    expect(started).toEqual([11]);
    release(11);
    await flushWorkers();
    expect(started).toEqual([11, 12]);
    release(12);
    expect(await done).toBe("success");
  });

  it("行缺席 → 缺省 2：两例并行启动（次例不等首例收口）", async () => {
    await assertConcurrentStart(null);
  });

  it('clamp 越上限：值 "9" → 4 仍并行；非整数 "2.7" → floor 2 并行', async () => {
    await assertConcurrentStart({ value: "9" });
    await assertConcurrentStart({ value: "2.7" });
  });

  it('clamp 越下限：值 "0" → 1 串行', async () => {
    stubUitestChain({ 11: {}, 12: {} });
    vi.mocked(prisma.option.findFirst).mockResolvedValue({
      value: "0",
    } as never);
    const { started, release } = stubGatedReplay();
    const done = executeTask(makeUitestTask() as never, scheduleOpts);
    await flushWorkers();
    expect(started).toEqual([11]);
    release(11);
    await flushWorkers();
    expect(started).toEqual([11, 12]);
    release(12);
    expect(await done).toBe("success");
  });

  it("非法值宽容回缺省 2：JSON 损坏 / 非 number 文本 / 空串 → 并行", async () => {
    await assertConcurrentStart({ value: "{bad" });
    await assertConcurrentStart({ value: "true" });
    await assertConcurrentStart({ value: "" });
  });

  it("option 读取抛错 → 吞错回缺省 2 并行（批执行不被配置面拖垮）", async () => {
    stubUitestChain({ 11: {}, 12: {} });
    vi.mocked(prisma.option.findFirst).mockRejectedValue(
      new Error("db down") as never,
    );
    const { started, release } = stubGatedReplay();
    const done = executeTask(makeUitestTask() as never, scheduleOpts);
    await flushWorkers();
    expect(started).toEqual([11, 12]);
    release(11);
    release(12);
    expect(await done).toBe("success");
  });
});
