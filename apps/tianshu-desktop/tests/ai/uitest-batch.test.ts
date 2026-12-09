/**
 * uitest-batch 纯函数单测（uitest 二期定时回归 Task 3，spec §3）：目标快照
 * 解析（zod：caseIds 非空整数数组 min 1、两布尔缺省 false、null/非法抛错）
 * 与批语义全矩阵——R20 缺失/停用（case_missing 不中断不计 status 计通知、
 * enabled=false skipped 不执行不通知）、全缺/空集硬停（case_missing_all）、
 * failFast 首 failed 后剩余 skipped（不再 replay，Review Focus 2）、批
 * status 只看执行项（R17）、notifyBody 通过率+首失败/首 error 名/缺失计数
 * （全绿必 null，error 项同计入通知）、replay 抛错 error 项不中断批、R22
 * schedule/observe 透传（heal 联动入参）。纯函数零依赖：loadCase/replay
 * 全注入（spec §7 测试策略）。
 * 工程版批 6（EN14/EN16 Task 2）追加：并发池行为（concurrency 缺省 1=
 * 现顺序行为、observe 钳制、failFast 领任务判定重定义、replay 抛错不中断
 * 批）与 failureHint 聚合（failed 项按摘要 error 分类、通知按类计数段）。
 */
import { describe, expect, it, vi } from "vitest";
import {
  parseUitestTarget,
  runUitestBatch,
  type UitestResultItem,
} from "../../electron/domains/ai/automation/uitest-batch";

/** 用例行（loadCase 返回形状：id/name/enabled/stepsJson） */
function makeCase(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `用例${id}`,
    enabled: true,
    stepsJson: "[]",
    ...overrides,
  };
}

/** 重放摘要（replay 返回形状；runId 便于断言聚合项取值） */
function makeReplay(overrides: Record<string, unknown> = {}) {
  return {
    id: 100,
    status: "passed",
    passedSteps: 3,
    failedSteps: 0,
    totalSteps: 3,
    durationMs: 120,
    error: null,
    ...overrides,
  };
}

/** 按用例表装配 loadCase/replay 注入（表缺条目=已删 null；replay 表可放
 * Error=抛错；未列入 replay 表的用例缺省 passed） */
function stubDeps(
  cases: Record<number, Record<string, unknown> | undefined>,
  replays: Record<number, Record<string, unknown> | Error | undefined> = {},
) {
  const loadCase = vi.fn(async (id: number) => {
    const entry = cases[id];
    return entry
      ? (makeCase(id, entry) as Awaited<ReturnType<typeof loadCase>>)
      : null;
  });
  const replay = vi.fn(async (_uid: number, caseId: number) => {
    const entry = replays[caseId];
    if (entry instanceof Error) throw entry;
    return makeReplay({ id: 1000 + caseId, ...entry }) as Awaited<
      ReturnType<typeof replay>
    >;
  });
  return { loadCase, replay };
}

describe("parseUitestTarget（zod 快照解析）", () => {
  it("最小合法快照：两布尔缺省 false", () => {
    expect(parseUitestTarget('{"caseIds":[1,2]}')).toEqual({
      caseIds: [1, 2],
      failFast: false,
      observe: false,
    });
  });

  it("显式布尔透传", () => {
    expect(
      parseUitestTarget('{"caseIds":[3],"failFast":true,"observe":true}'),
    ).toEqual({ caseIds: [3], failFast: true, observe: true });
  });

  it("null 抛错（列被清空的运行时兜底）", () => {
    expect(() => parseUitestTarget(null)).toThrow();
  });

  it("非法 JSON 抛错", () => {
    expect(() => parseUitestTarget("not-json")).toThrow();
  });

  it("caseIds 空数组抛错（min 1）", () => {
    expect(() => parseUitestTarget('{"caseIds":[]}')).toThrow();
  });

  it("caseIds 含非整数抛错（小数/字符串）", () => {
    expect(() => parseUitestTarget('{"caseIds":[1.5]}')).toThrow();
    expect(() => parseUitestTarget('{"caseIds":["1"]}')).toThrow();
  });

  it("caseIds 非数组抛错", () => {
    expect(() => parseUitestTarget('{"caseIds":1}')).toThrow();
  });
});

describe("runUitestBatch 批语义（R17/R20/R22/R23）", () => {
  it("全绿：执行项全 passed 带 runId/步数/durationMs，批 success，notifyBody null（全绿且无缺失必不通知）", async () => {
    const deps = stubDeps({ 11: {}, 12: {} });
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(items).toEqual([
      {
        caseId: 11,
        caseName: "用例11",
        runId: 1011,
        status: "passed",
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
      {
        caseId: 12,
        caseName: "用例12",
        runId: 1012,
        status: "passed",
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
    ] satisfies UitestResultItem[]);
    expect(outcome).toEqual({
      status: "success",
      hardStop: false,
      notifyBody: null,
    });
  });

  it("enabled=false → skipped 无 runId 不 replay，批 success 不通知（R20/Review Focus 3）", async () => {
    const deps = stubDeps({ 11: { enabled: false }, 12: {} });
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(items[0]).toEqual({
      caseId: 11,
      caseName: "用例11",
      status: "skipped",
    });
    expect(outcome.status).toBe("success");
    expect(outcome.notifyBody).toBeNull();
    expect(deps.replay).toHaveBeenCalledTimes(1);
    expect(deps.replay).toHaveBeenCalledWith(7, 12, {
      triggerType: "schedule",
      observe: false,
    });
  });

  it("已删 → case_missing 无 runId，不中断批；计入通知不计批 status（R20）", async () => {
    const deps = stubDeps({ 11: undefined, 12: {} });
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(items[0]).toEqual({
      caseId: 11,
      caseName: "#11",
      status: "case_missing",
    });
    expect(items[1].status).toBe("passed");
    expect(deps.replay).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe("success");
    expect(outcome.notifyBody).toBe("通过 1/1，1 条用例已删除");
  });

  it("全部已删 → failed + error case_missing_all + hardStop，notifyBody null（硬停不通知防轰炸）", async () => {
    const deps = stubDeps({ 11: undefined, 12: undefined });
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.status === "case_missing")).toBe(true);
    expect(outcome).toEqual({
      status: "failed",
      error: "case_missing_all",
      hardStop: true,
      notifyBody: null,
    });
    expect(deps.replay).not.toHaveBeenCalled();
  });

  it("空 caseIds → 同 case_missing_all 硬停（parse 面已拒，防运行时 DB 被改空）", async () => {
    const deps = stubDeps({});
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [], failFast: false, observe: false },
    });
    expect(items).toEqual([]);
    expect(outcome).toEqual({
      status: "failed",
      error: "case_missing_all",
      hardStop: true,
      notifyBody: null,
    });
  });

  it("replay 抛错 → error 项无 runId，批不中断后续用例照跑；error 计通知（首 error 段文案）", async () => {
    const deps = stubDeps(
      { 11: {}, 12: {} },
      { 11: new Error("browser crash") },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(items[0]).toEqual({
      caseId: 11,
      caseName: "用例11",
      status: "error",
    });
    expect(items[1].status).toBe("passed");
    expect(deps.replay).toHaveBeenCalledTimes(2);
    expect(outcome.status).toBe("failed");
    expect(outcome.error).toBeUndefined();
    expect(outcome.notifyBody).toBe("通过 1/2，首 error：用例11");
  });

  it("纯 error 批触发通知（Minor 1）：run failed 且 notifyBody 含首 error 用例名", async () => {
    const deps = stubDeps(
      { 11: {}, 12: {} },
      { 11: new Error("browser crash"), 12: new Error("browser crash") },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(items.every((item) => item.status === "error")).toBe(true);
    expect(outcome.status).toBe("failed");
    expect(outcome.notifyBody).toBe("通过 0/2，首 error：用例11");
  });

  it("failFast=true：首 failed 后剩余项 skipped 且不再 replay（Review Focus 2）", async () => {
    const deps = stubDeps(
      { 11: {}, 12: {}, 13: {} },
      { 11: { status: "failed", failedSteps: 1 } },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12, 13], failFast: true, observe: false },
    });
    expect(items).toEqual([
      {
        caseId: 11,
        caseName: "用例11",
        runId: 1011,
        status: "failed",
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
      { caseId: 12, caseName: "用例12", status: "skipped" },
      { caseId: 13, caseName: "用例13", status: "skipped" },
    ] satisfies UitestResultItem[]);
    expect(deps.replay).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe("failed");
    expect(outcome.notifyBody).toBe("通过 0/1，首失败：用例11");
  });

  it("failFast 短路项名字仍经 loadCase 解析（缺失兜底 #id、状态仍 skipped 非 case_missing）", async () => {
    const deps = stubDeps(
      { 11: {}, 12: undefined },
      { 11: { status: "failed" } },
    );
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: true, observe: false },
    });
    expect(items[1]).toEqual({
      caseId: 12,
      caseName: "#12",
      status: "skipped",
    });
    expect(deps.loadCase).toHaveBeenCalledTimes(2);
  });

  it("failFast 只认 failed 短路：case_missing 与 replay 抛错均不短路，后续用例照常执行", async () => {
    const deps = stubDeps(
      { 11: undefined, 12: {}, 13: {} },
      { 12: new Error("boom"), 13: { status: "failed" } },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12, 13], failFast: true, observe: false },
    });
    expect(items.map((i) => i.status)).toEqual([
      "case_missing",
      "error",
      "failed",
    ]);
    expect(deps.replay).toHaveBeenCalledTimes(2);
    expect(outcome.status).toBe("failed");
  });

  it("批 status 只看执行项：含 failed → failed；全 disabled → success 且不通知", async () => {
    const failedDeps = stubDeps(
      { 11: {}, 12: {} },
      { 12: { status: "failed" } },
    );
    const failed = await runUitestBatch(failedDeps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(failed.outcome.status).toBe("failed");
    expect(failed.outcome.notifyBody).toBe("通过 1/2，首失败：用例12");

    const disabledDeps = stubDeps({
      11: { enabled: false },
      12: { enabled: false },
    });
    const disabled = await runUitestBatch(disabledDeps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(disabled.outcome).toEqual({
      status: "success",
      hardStop: false,
      notifyBody: null,
    });
  });

  it("通知文案：失败+缺失并存 → 通过率+首失败名+缺失计数全段（通过率按执行项口径）", async () => {
    const deps = stubDeps(
      { 11: {}, 12: {}, 13: undefined },
      {
        12: { status: "failed" },
      },
    );
    const { outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12, 13], failFast: false, observe: false },
    });
    expect(outcome.notifyBody).toBe("通过 1/2，首失败：用例12，1 条用例已删除");
    expect(outcome.status).toBe("failed");
  });

  it("仅缺失无失败 → 文案无通过率段（执行项为零不产 0/0），批仍 success", async () => {
    const deps = stubDeps({ 11: undefined, 12: { enabled: false } });
    const { outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11, 12], failFast: false, observe: false },
    });
    expect(outcome.notifyBody).toBe("1 条用例已删除");
    expect(outcome.status).toBe("success");
  });

  it("R22/observe 透传：replay 恒收 triggerType schedule 与 target.observe（heal 联动入参）", async () => {
    const deps = stubDeps({ 11: {} });
    await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11], failFast: false, observe: true },
    });
    expect(deps.replay).toHaveBeenCalledWith(7, 11, {
      triggerType: "schedule",
      observe: true,
    });
  });

  it("durationMs：replay 返回 null/缺席 → 聚合项不带该键（replayCase T2 签名无此字段）", async () => {
    const deps = stubDeps({ 11: {} }, { 11: { durationMs: null } });
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [11], failFast: false, observe: false },
    });
    expect(items[0]).not.toHaveProperty("durationMs");
  });
});

describe("EN2 varsOverride 调度透传（工程版批 1 Task 12b）", () => {
  it("parseUitestTarget：合法字符串键值透传；缺席不带键；数组/数值值拒收（触发覆盖面只开 string——数组值属 configJson.vars 静态层）", () => {
    expect(
      parseUitestTarget('{"caseIds":[1],"varsOverride":{"env":"prod"}}'),
    ).toEqual({
      caseIds: [1],
      failFast: false,
      observe: false,
      varsOverride: { env: "prod" },
    });
    expect(parseUitestTarget('{"caseIds":[1]}').varsOverride).toBeUndefined();
    expect(() =>
      parseUitestTarget('{"caseIds":[1],"varsOverride":{"a":["x"]}}'),
    ).toThrow();
    expect(() =>
      parseUitestTarget('{"caseIds":[1],"varsOverride":{"a":1}}'),
    ).toThrow();
  });

  it("runUitestBatch：target.varsOverride 进 replay opts；缺席不带键（零回归）", async () => {
    const withVars = stubDeps({ 11: {} });
    await runUitestBatch(withVars, {
      userId: 7,
      target: {
        caseIds: [11],
        failFast: false,
        observe: false,
        varsOverride: { env: "staging" },
      },
    });
    expect(withVars.replay).toHaveBeenCalledWith(7, 11, {
      triggerType: "schedule",
      observe: false,
      varsOverride: { env: "staging" },
    });

    const noVars = stubDeps({ 11: {} });
    await runUitestBatch(noVars, {
      userId: 7,
      target: { caseIds: [11], failFast: false, observe: false },
    });
    expect(noVars.replay).toHaveBeenCalledWith(7, 11, {
      triggerType: "schedule",
      observe: false,
    });
  });
});

/** 并发池受控门（EN14 批 6）：replay 按用例挂起指定毫秒 + 在途计数——
 *  maxInFlight 读数供并发窗口断言（事件循环单线程，计数读写无竞态；
 *  delayMsByCase 缺省统一 defaultDelayMs） */
function gateDeps(
  cases: Record<number, Record<string, unknown> | undefined>,
  replays: Record<number, Record<string, unknown> | Error | undefined> = {},
  delayMsByCase: Record<number, number> = {},
  defaultDelayMs = 30,
) {
  let inFlight = 0;
  let maxInFlight = 0;
  const loadCase = vi.fn(async (id: number) => {
    const entry = cases[id];
    return entry
      ? (makeCase(id, entry) as Awaited<ReturnType<typeof loadCase>>)
      : null;
  });
  const replay = vi.fn(async (_uid: number, caseId: number) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) =>
      setTimeout(resolve, delayMsByCase[caseId] ?? defaultDelayMs),
    );
    inFlight -= 1;
    const entry = replays[caseId];
    if (entry instanceof Error) throw entry;
    return makeReplay({ id: 1000 + caseId, ...entry }) as Awaited<
      ReturnType<typeof replay>
    >;
  });
  return { loadCase, replay, maxInFlight: () => maxInFlight };
}

describe("runUitestBatch 并发池（EN14 批 6）", () => {
  it("concurrency=2 并发执行且输出按 caseIds 输入序稳定排列", async () => {
    const deps = gateDeps({ 21: {}, 22: {}, 23: {} });
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [21, 22, 23], failFast: false, observe: false },
      concurrency: 2,
    });
    // 稳定排序（裁定 1）：完成顺序无论如何交错，items 恒按输入序
    expect(items.map((i) => i.caseId)).toEqual([21, 22, 23]);
    expect(items.every((i) => i.status === "passed")).toBe(true);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    // 并发窗口：两 worker 同帧在途（30ms 挂起窗口内第二个 replay 必入场）
    expect(deps.maxInFlight()).toBeGreaterThanOrEqual(2);
    expect(outcome).toEqual({
      status: "success",
      hardStop: false,
      notifyBody: null,
    });
  });

  it("concurrency=1（缺省）为现顺序行为：逐个执行", async () => {
    const deps = gateDeps({ 21: {}, 22: {}, 23: {} });
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [21, 22, 23], failFast: false, observe: false },
    });
    expect(items.map((i) => i.caseId)).toEqual([21, 22, 23]);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    // 任意时刻仅 1 个 replay 在途（顺序语义零变化硬约束）
    expect(deps.maxInFlight()).toBe(1);
  });

  it("failFast 重定义：失败后未启动项 skipped、在途项跑完", async () => {
    // 31 快速失败（10ms）→ worker 领 33 时 failedSeen 已置 → skipped；
    // 32 慢（60ms）在途不中断 → passed 正常进聚合
    const deps = gateDeps(
      { 31: {}, 32: {}, 33: {} },
      { 31: { status: "failed", error: "expect 200 got 500" } },
      { 31: 10, 32: 60 },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [31, 32, 33], failFast: true, observe: false },
      concurrency: 2,
    });
    expect(items.map((i) => i.status)).toEqual(["failed", "passed", "skipped"]);
    // 33 不再 replay，但名字仍经 loadCase 解析（Review Focus 2 语义保留）
    expect(deps.replay).toHaveBeenCalledTimes(2);
    expect(deps.loadCase).toHaveBeenCalledWith(33);
    expect(outcome.status).toBe("failed");
  });

  it("case_missing 不触发 failFast", async () => {
    // 41 已删（快）→ 不置 failedSeen；42 失败慢（50ms）在途；43 由空出
    // worker 立即领走照常执行（领任务时刻 failedSeen 仍 false）
    const deps = gateDeps(
      { 41: undefined, 42: {}, 43: {} },
      { 42: { status: "failed" } },
      { 42: 50 },
    );
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [41, 42, 43], failFast: true, observe: false },
      concurrency: 2,
    });
    expect(items.map((i) => i.status)).toEqual([
      "case_missing",
      "failed",
      "passed",
    ]);
    expect(deps.replay).toHaveBeenCalledTimes(2);
  });

  it("observe=true 钳制 concurrency=1（裁定 3）", async () => {
    const deps = gateDeps({ 21: {}, 22: {}, 23: {} });
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [21, 22, 23], failFast: false, observe: true },
      concurrency: 4,
    });
    expect(items.map((i) => i.status)).toEqual(["passed", "passed", "passed"]);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    expect(deps.replay).toHaveBeenCalledWith(7, 21, {
      triggerType: "schedule",
      observe: true,
    });
    // 观察流单路语义：纯函数内钳制（宿主忘钳也保安全）
    expect(deps.maxInFlight()).toBe(1);
  });

  it("replay 抛错并发下不中断批：error 项落位", async () => {
    const deps = gateDeps(
      { 51: {}, 52: {}, 53: {} },
      { 52: new Error("browser crash") },
      { 52: 20 },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [51, 52, 53], failFast: false, observe: false },
      concurrency: 2,
    });
    expect(items.map((i) => i.status)).toEqual(["passed", "error", "passed"]);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    expect(outcome.status).toBe("failed");
    expect(outcome.notifyBody).toBe("通过 2/3，首 error：用例52");
  });
});

describe("failureHint 聚合（EN16 批 6）", () => {
  it("failed 项带 failureHint（摘要 error 分类）", async () => {
    const deps = stubDeps(
      { 61: {} },
      { 61: { status: "failed", error: "expect 200 got 500" } },
    );
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [61], failFast: false, observe: false },
    });
    expect(items[0].status).toBe("failed");
    expect(items[0].failureHint).toBe("assertion");
  });

  it("error 项不带 failureHint（无文本数据源）", async () => {
    const deps = stubDeps({ 62: {} }, { 62: new Error("browser crash") });
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [62], failFast: false, observe: false },
    });
    expect(items[0].status).toBe("error");
    expect(items[0]).not.toHaveProperty("failureHint");
  });

  it("passed 项不带 failureHint", async () => {
    const deps = stubDeps({ 63: {} });
    const { items } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [63], failFast: false, observe: false },
    });
    expect(items[0].status).toBe("passed");
    expect(items[0]).not.toHaveProperty("failureHint");
  });

  it("buildNotifyBody 按类聚合计数段：多类降序列举", async () => {
    const deps = stubDeps(
      { 71: {}, 72: {}, 73: {}, 74: {} },
      {
        72: { status: "failed", error: "Timeout 30000ms exceeded" },
        73: { status: "failed", error: "Navigation timed out" },
        74: { status: "failed", error: "net::ERR_CONNECTION_REFUSED" },
      },
    );
    const { outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [71, 72, 73, 74], failFast: false, observe: false },
    });
    // 聚合段居首失败段之后（裁定 8）：timeout(2) 降序在 network(1) 前
    expect(outcome.notifyBody).toBe(
      "通过 1/4，首失败：用例72，2 条疑因超时，1 条疑因网络异常",
    );
  });

  it("unknown 照列「疑因未知原因」", async () => {
    const deps = stubDeps(
      { 81: {} },
      { 81: { status: "failed", error: "某种全新错误形态" } },
    );
    const { outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [81], failFast: false, observe: false },
    });
    expect(outcome.notifyBody).toBe(
      "通过 0/1，首失败：用例81，1 条疑因未知原因",
    );
  });

  it("hardStop 恒 null 不受聚合影响", async () => {
    const deps = stubDeps({ 91: undefined, 92: undefined });
    const { outcome } = await runUitestBatch(deps, {
      userId: 7,
      target: { caseIds: [91, 92], failFast: false, observe: false },
      concurrency: 2,
    });
    expect(outcome.hardStop).toBe(true);
    expect(outcome.notifyBody).toBeNull();
  });
});
