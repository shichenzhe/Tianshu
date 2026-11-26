/**
 * uitest.repo 单测（v2 三表仓储，spec §3）：用例 CRUD/归属校验/级联删除、
 * createRun→recordStepResult→finishRun 时序字段、运行查询（lastRunOfCase
 * R10 heal 判定）、markOrphanRunsError（R12 启动清扫）、截图落盘。
 * prisma 经 vi.mock（commons/prisma-client）stub——session-repo 先例；
 * electron 经 vi.mock（commons/paths→data-root-config 的 app 依赖）——
 * file-write 先例；截图落盘根经 rootDir 参数注入 mkdtemp（skill-installer
 * skillsRoot 注入先例）。相对路径恒正斜杠形状（落库/预览 IPC 消费口径）。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prismaStub = vi.hoisted(() => ({
  testCase: {
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
  testRun: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  testStepResult: {
    findMany: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  // $transaction 回调形态（automation.repo deleteTasks 同款）：tx 即 stub 本体
  $transaction: vi.fn(),
}));

vi.mock("electron", () => ({
  // commons/paths→data-root-config 仅用 getPath/isPackaged（file-write 先例）
  app: { getPath: vi.fn(() => "/tmp"), isPackaged: false },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import UitestRepo, {
  type TestCaseRow,
  type TestRunRow,
} from "../../electron/domains/ai/uitest/uitest.repo";

prismaStub.$transaction.mockImplementation(
  async (fn: (tx: typeof prismaStub) => Promise<unknown>) => fn(prismaStub),
);

/** 测试用户 id（v12 起所有查询/归属校验维度） */
const UID = 3;

function makeCaseRow(overrides: Partial<TestCaseRow> = {}): TestCaseRow {
  return {
    id: 1,
    userId: UID,
    workspaceId: 7,
    name: "登录冒烟",
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    createdBySessionId: null,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-02T00:00:00Z"),
    lastRunAt: null,
    ...overrides,
  };
}

function makeRunRow(overrides: Partial<TestRunRow> = {}): TestRunRow {
  return {
    id: 11,
    caseId: 1,
    triggerType: "replay",
    status: "running",
    passedSteps: 0,
    failedSteps: 0,
    totalSteps: 0,
    durationMs: null,
    sessionId: null,
    stepsSnapshotJson: "[]",
    error: null,
    startedAt: new Date("2026-11-03T00:00:00Z"),
    finishedAt: null,
    ...overrides,
  };
}

// 调用记录逐测清零（实现保留——$transaction 注入不重置）；返回值由各测
// 自行 mockResolvedValue 覆盖，上一测的残留不会跨测生效
beforeEach(() => {
  vi.clearAllMocks();
});

const createdDirs: string[] = [];
function makeTmpRoot(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tianshu-uitest-"));
  createdDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("用例 CRUD", () => {
  it("listCases：按 userId+workspaceId 过滤、updatedAt 倒序", async () => {
    prismaStub.testCase.findMany.mockResolvedValue([makeCaseRow()]);
    const rows = await UitestRepo.listCases(UID, 7);
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7 },
      orderBy: { updatedAt: "desc" },
    });
    expect(rows).toHaveLength(1);
  });

  it("createCase：可选字段缺省归一 null，enabled 走列默认不显式写", async () => {
    const row = makeCaseRow();
    prismaStub.testCase.create.mockResolvedValue(row);
    const created = await UitestRepo.createCase({
      userId: UID,
      workspaceId: 7,
      name: "登录冒烟",
      stepsJson: "[]",
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        workspaceId: 7,
        name: "登录冒烟",
        description: null,
        baseUrl: null,
        stepsJson: "[]",
        tagsJson: null,
      },
    });
    expect(created).toBe(row);
  });

  it("updateCase：归属校验后 patch 原样转发（仅给出的键）", async () => {
    const updated = makeCaseRow({ name: "改名" });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1 });
    prismaStub.testCase.update.mockResolvedValue(updated);
    const row = await UitestRepo.updateCase(1, UID, {
      name: "改名",
      enabled: false,
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
      select: { id: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { name: "改名", enabled: false },
    });
    expect(row).toBe(updated);
  });

  it("updateCase：他人/不存在用例 → throw（不泄露存在性）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(UitestRepo.updateCase(99, UID, { name: "x" })).rejects.toThrow(
      "uitest case 99 not found",
    );
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("getCase：findFirst {id,userId} 直通；查无返回 null", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(makeCaseRow())
      .mockResolvedValueOnce(null);
    await expect(UitestRepo.getCase(1, UID)).resolves.toMatchObject({ id: 1 });
    await expect(UitestRepo.getCase(2, UID)).resolves.toBeNull();
    expect(prismaStub.testCase.findFirst).toHaveBeenLastCalledWith({
      where: { id: 2, userId: UID },
    });
  });

  it("deleteCase：级联删运行与步骤结果（应用层级联，SQLite 无外键）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1 });
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const count = await UitestRepo.deleteCase(1, UID);
    expect(count).toBe(1);
    expect(prismaStub.testStepResult.deleteMany).toHaveBeenCalledWith({
      where: { runId: { in: [11, 12] } },
    });
    expect(prismaStub.testRun.deleteMany).toHaveBeenCalledWith({
      where: { caseId: 1 },
    });
    expect(prismaStub.testCase.deleteMany).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
    });
  });

  it("deleteCase：非本人/不存在 → 0 且不级联", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(UitestRepo.deleteCase(99, UID)).resolves.toBe(0);
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
    expect(prismaStub.testCase.deleteMany).not.toHaveBeenCalled();
  });
});

describe("运行时序 createRun→recordStepResult→finishRun", () => {
  it("createRun：初态 running、快照落库、只回 id", async () => {
    prismaStub.testRun.create.mockResolvedValue({ id: 11 });
    const run = await UitestRepo.createRun({
      caseId: 1,
      triggerType: "replay",
      stepsSnapshotJson: '[{"kind":"goto","url":"/"}]',
    });
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: {
        caseId: 1,
        triggerType: "replay",
        stepsSnapshotJson: '[{"kind":"goto","url":"/"}]',
        status: "running",
      },
      select: { id: true },
    });
    expect(run).toEqual({ id: 11 });
  });

  it("createRun：可选 sessionId 落库（ai/heal 会话溯源，T8 裁定增补），缺省不写键", async () => {
    prismaStub.testRun.create.mockResolvedValue({ id: 13 });
    await UitestRepo.createRun({
      caseId: 1,
      triggerType: "ai",
      stepsSnapshotJson: "[]",
      sessionId: 5,
    });
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: {
        caseId: 1,
        triggerType: "ai",
        stepsSnapshotJson: "[]",
        sessionId: 5,
        status: "running",
      },
      select: { id: true },
    });
    await UitestRepo.createRun({
      caseId: 1,
      triggerType: "replay",
      stepsSnapshotJson: "[]",
    });
    expect(prismaStub.testRun.create).toHaveBeenLastCalledWith({
      data: {
        caseId: 1,
        triggerType: "replay",
        stepsSnapshotJson: "[]",
        status: "running",
      },
      select: { id: true },
    });
  });

  it("recordStepResult：可选字段缺省归一 null、必填字段直传", async () => {
    prismaStub.testStepResult.create.mockResolvedValue({});
    await UitestRepo.recordStepResult(11, {
      stepIndex: 2,
      stepKind: "expect",
      status: "failed",
      detail: "text 不包含",
      durationMs: 1200,
    });
    expect(prismaStub.testStepResult.create).toHaveBeenCalledWith({
      data: {
        runId: 11,
        stepIndex: 2,
        stepKind: "expect",
        action: null,
        status: "failed",
        detail: "text 不包含",
        durationMs: 1200,
        screenshotPath: null,
      },
    });
    await UitestRepo.recordStepResult(11, {
      stepIndex: 0,
      stepKind: "act",
      action: "click",
      status: "passed",
      durationMs: 30,
      screenshotPath: "uitest/runs/11/step-0.png",
    });
    expect(prismaStub.testStepResult.create).toHaveBeenLastCalledWith({
      data: {
        runId: 11,
        stepIndex: 0,
        stepKind: "act",
        action: "click",
        status: "passed",
        detail: null,
        durationMs: 30,
        screenshotPath: "uitest/runs/11/step-0.png",
      },
    });
  });

  it("finishRun：终态字段+finishedAt 落库（error 缺省 null），并同步用例 lastRunAt", async () => {
    prismaStub.testRun.update.mockResolvedValue(
      makeRunRow({ id: 11, caseId: 1 }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await UitestRepo.finishRun(11, {
      status: "failed",
      passedSteps: 2,
      failedSteps: 1,
      totalSteps: 3,
      durationMs: 4500,
      error: "步骤 3 断言失败",
    });
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 11 },
      data: {
        status: "failed",
        passedSteps: 2,
        failedSteps: 1,
        totalSteps: 3,
        durationMs: 4500,
        error: "步骤 3 断言失败",
        finishedAt: expect.any(Date),
      },
      select: { caseId: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { lastRunAt: expect.any(Date) },
    });
    // 全绿收口：error 缺省归一 null
    await UitestRepo.finishRun(11, {
      status: "passed",
      passedSteps: 3,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: 3000,
    });
    expect(prismaStub.testRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ error: null }),
      }),
    );
  });
});

describe("运行查询", () => {
  it("listRuns：id 倒序；limit 注入 take，缺省不带 take 键", async () => {
    prismaStub.testRun.findMany.mockResolvedValue([]);
    await UitestRepo.listRuns(1);
    expect(prismaStub.testRun.findMany).toHaveBeenCalledWith({
      where: { caseId: 1 },
      orderBy: { id: "desc" },
    });
    await UitestRepo.listRuns(1, 5);
    expect(prismaStub.testRun.findMany).toHaveBeenLastCalledWith({
      where: { caseId: 1 },
      orderBy: { id: "desc" },
      take: 5,
    });
  });

  it("listRuns：slim=true 注入 omit 剔除 stepsSnapshotJson 大列，缺省不带 omit 键", async () => {
    prismaStub.testRun.findMany.mockResolvedValue([]);
    await UitestRepo.listRuns(1, 1, true);
    expect(prismaStub.testRun.findMany).toHaveBeenCalledWith({
      where: { caseId: 1 },
      orderBy: { id: "desc" },
      take: 1,
      omit: { stepsSnapshotJson: true },
    });
    // 缺省 slim：findMany 参数无 omit 键（行为不变，全列返回）
    await UitestRepo.listRuns(1);
    expect(prismaStub.testRun.findMany).toHaveBeenLastCalledWith({
      where: { caseId: 1 },
      orderBy: { id: "desc" },
    });
  });

  it("getRunWithSteps：归属校验经 case（run 无 userId 列），steps 按 stepIndex 升序", async () => {
    const run = makeRunRow({ id: 11, caseId: 1 });
    prismaStub.testRun.findUnique.mockResolvedValue(run);
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const got = await UitestRepo.getRunWithSteps(11, UID);
    expect(prismaStub.testRun.findUnique).toHaveBeenCalledWith({
      where: { id: 11 },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
      select: { id: true },
    });
    expect(prismaStub.testStepResult.findMany).toHaveBeenCalledWith({
      where: { runId: 11 },
      orderBy: [{ stepIndex: "asc" }, { id: "asc" }],
    });
    expect(got).toEqual({ run, steps: [] });
  });

  it("getRunWithSteps：run 不存在或非本人 → null（不泄露存在性）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValueOnce(null);
    await expect(UitestRepo.getRunWithSteps(404, UID)).resolves.toBeNull();
    prismaStub.testRun.findUnique.mockResolvedValueOnce(
      makeRunRow({ caseId: 2 }),
    );
    prismaStub.testCase.findFirst.mockResolvedValueOnce(null);
    await expect(UitestRepo.getRunWithSteps(11, UID)).resolves.toBeNull();
    expect(prismaStub.testStepResult.findMany).not.toHaveBeenCalled();
  });

  it("lastRunOfCase：id 倒序取最新（R10 heal 判定依据）", async () => {
    const latest = makeRunRow({ id: 12, status: "failed" });
    prismaStub.testRun.findFirst.mockResolvedValue(latest);
    await expect(UitestRepo.lastRunOfCase(1)).resolves.toBe(latest);
    expect(prismaStub.testRun.findFirst).toHaveBeenCalledWith({
      where: { caseId: 1 },
      orderBy: { id: "desc" },
    });
    prismaStub.testRun.findFirst.mockResolvedValue(null);
    await expect(UitestRepo.lastRunOfCase(9)).resolves.toBeNull();
  });

  it("markOrphanRunsError：遗留 running 批量标 error('应用中断')，返回受影响行数（R12）", async () => {
    prismaStub.testRun.updateMany.mockResolvedValue({ count: 2 });
    await expect(UitestRepo.markOrphanRunsError()).resolves.toBe(2);
    expect(prismaStub.testRun.updateMany).toHaveBeenCalledWith({
      where: { status: "running" },
      data: { status: "error", error: "应用中断" },
    });
  });
});

describe("截图落盘（rootDir 注入）", () => {
  it("saveStepScreenshot：写 <root>/uitest/runs/<id>/step-<n>.png，返回正斜杠相对路径", async () => {
    const root = makeTmpRoot();
    const data = Buffer.from("png-bytes");
    const rel = await UitestRepo.saveStepScreenshot(12, 3, data, root);
    expect(rel).toBe("uitest/runs/12/step-3.png");
    const abs = path.join(root, "uitest", "runs", "12", "step-3.png");
    expect(existsSync(abs)).toBe(true);
    expect(readFileSync(abs)).toEqual(data);
  });

  it("saveSessionScreenshot：写 <root>/uitest/session/<id>/shot-<ts>.png（ts 毫秒时间戳）", async () => {
    const root = makeTmpRoot();
    const data = Buffer.from("shot");
    const before = Date.now();
    const rel = await UitestRepo.saveSessionScreenshot(5, data, root);
    const after = Date.now();
    expect(rel).toMatch(/^uitest\/session\/5\/shot-\d{13}\.png$/);
    const ts = Number(rel.match(/shot-(\d{13})\.png/)![1]);
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
    expect(
      readFileSync(
        path.join(root, "uitest", "session", "5", path.basename(rel)),
      ),
    ).toEqual(data);
  });
});
